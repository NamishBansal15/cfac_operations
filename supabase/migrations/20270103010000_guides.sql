-- Stage 7: the clicker course, and print files.

insert into public.role_permissions (role_key, permission) values ('admin', 'guides.manage');
insert into public.settings (key, value, name, sort) values
  ('course_required', 0, 'Volunteers finish the course before logging clickers (1 is yes, 0 is no)', 90);

create table public.course_steps (
  id     uuid primary key default gen_random_uuid(),
  sort   int  not null default 0,
  title  text not null check (title = btrim(title) and char_length(title) between 1 and 80),
  body   text not null default '' check (char_length(body) <= 4000),
  video  text not null default '' check (video = '' or video ~ '^https://[^\s]+$'),
  active boolean not null default true
);
create table public.quiz_questions (
  id       uuid primary key default gen_random_uuid(),
  sort     int  not null default 0,
  question text not null check (char_length(btrim(question)) between 1 and 300),
  choices  text[] not null check (cardinality(choices) between 2 and 6),
  answer   int  not null check (answer between 1 and cardinality(choices)),
  active   boolean not null default true
);
comment on column public.quiz_questions.answer is 'Which choice is right, counting from 1. The app can''t read this column.';
create table public.course_progress (
  person_id   uuid primary key references public.people (id),
  quiz_at     timestamptz,
  photo       text,
  status      text not null default 'learning' check (status in ('learning', 'waiting', 'approved', 'again')),
  note        text not null default '' check (char_length(note) <= 300),
  reviewed_by uuid references public.people (id),
  changed_at  timestamptz not null default now()
);
comment on table public.course_progress is 'Where each person is in the clicker course. An admin approves a photo of their first one.';

create table public.print_files (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  printer_id uuid not null references public.printers (id),
  path       text not null unique,
  note       text not null default '' check (char_length(note) <= 300),
  active     boolean not null default true,
  added_at   timestamptz not null default now()
);
create index print_files_printer on public.print_files (printer_id);

------------------------------------------------------------------- the course

-- answers is like {"<question id>": 2}. Returns the questions that were wrong. None means passed.
create function public.take_quiz(answers jsonb) returns setof uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.current_person();
begin
  if me is null then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
  return query select q.id from public.quiz_questions q
    where q.active and (answers ->> q.id::text) is distinct from q.answer::text order by q.sort, q.id;
  if not found then
    insert into public.course_progress (person_id, quiz_at) values (me, now())
    on conflict (person_id) do update set quiz_at = coalesce(public.course_progress.quiz_at, now());
  end if;
end;
$$;

create function public.send_first_clicker(picture text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me    uuid := private.current_person();
  doer  text := (select name from public.people where id = me);
begin
  if me is null then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
  if picture is null or not exists (
    select 1 from storage.objects where bucket_id = 'proof' and name = picture and (storage.foldername(name))[1] = auth.uid()::text
  ) then raise exception 'PHOTO_NEEDED'; end if;
  update public.course_progress set photo = picture, status = 'waiting', note = '', reviewed_by = null, changed_at = now()
  where person_id = me and quiz_at is not null and status <> 'approved' and photo is distinct from picture;
  if not found then
    if exists (select 1 from public.course_progress where person_id = me and photo = picture) then return; end if;
    raise exception 'QUIZ_FIRST';
  end if;
  insert into public.outbox (subject, body) values (doer || ' finished the clicker course',
    doer || ' sent a photo of their first clicker. Open Guides in the app to approve it.');
end;
$$;

create function public.review_first_clicker(person uuid, good boolean, words text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require('guides.manage');
  update public.course_progress set status = case when good then 'approved' else 'again' end, note = btrim(coalesce(words, '')),
    reviewed_by = private.current_person(), changed_at = now()
  where person_id = person and status = 'waiting';
  if not found then raise exception 'BAD_TASKS'; end if;
  insert into public.outbox (person_id, subject, body) values (person,
    case when good then 'You can make clickers now' else 'Try your first clicker again' end,
    case when good then 'Your first clicker was approved. Nice work!' else 'An admin looked at your first clicker and asked for another try.' end
    || case when btrim(coalesce(words, '')) = '' then '' else E'\n\n' || btrim(words) end);
end;
$$;

create function public.quiz_answers() returns table (id uuid, answer int)
language sql stable security definer set search_path = '' as $$
  select q.id, q.answer from public.quiz_questions q where private.has_permission('guides.manage');
$$;

-- When the switch is on, volunteers need an approved first clicker before logging assembled ones.
create function private.course_first() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.settings where key = 'course_required' and value > 0)
     and not private.has_permission('guides.manage')
     and not exists (select 1 from public.course_progress where person_id = new.logged_by and status = 'approved')
     and exists (select 1 from public.items where id::text in (select jsonb_array_elements_text(new.details -> 'parts')) and type_key = 'clicker') then
    raise exception 'COURSE_FIRST';
  end if;
  return new;
end;
$$;
create trigger course_first before insert on public.batches
  for each row when (new.kind = 'assembled') execute function private.course_first();

------------------------------------------------------------------- print files are stored privately

insert into storage.buckets (id, name, public, file_size_limit) values ('prints', 'prints', false, 52428800);
create policy "Guide managers add print files" on storage.objects for insert to authenticated
  with check (bucket_id = 'prints' and (select private.has_permission('guides.manage')));
create policy "Guide managers remove print files" on storage.objects for delete to authenticated
  using (bucket_id = 'prints' and (select private.has_permission('guides.manage')));
create policy "Members download print files" on storage.objects for select to authenticated
  using (bucket_id = 'prints' and (select private.is_active_member()));

------------------------------------------------------------------- what the app reads

alter table public.course_steps    enable row level security;
alter table public.quiz_questions  enable row level security;
alter table public.course_progress enable row level security;
alter table public.print_files     enable row level security;
revoke all on public.course_steps, public.quiz_questions, public.course_progress, public.print_files from anon, authenticated;
grant select, insert (sort, title, body, video), update (sort, title, body, video, active) on public.course_steps to authenticated;
grant select (id, sort, question, choices, active), insert (sort, question, choices, answer), update (sort, question, choices, answer, active)
  on public.quiz_questions to authenticated;
grant select on public.course_progress to authenticated;
grant select, insert (name, printer_id, path, note), update (name, printer_id, note, active) on public.print_files to authenticated;

create policy "Members see the course" on public.course_steps for select to authenticated using ((select private.is_active_member()));
create policy "Guide managers add steps" on public.course_steps for insert to authenticated with check ((select private.has_permission('guides.manage')));
create policy "Guide managers edit steps" on public.course_steps for update to authenticated
  using ((select private.has_permission('guides.manage'))) with check ((select private.has_permission('guides.manage')));
create policy "Members see the quiz" on public.quiz_questions for select to authenticated using ((select private.is_active_member()));
create policy "Guide managers add questions" on public.quiz_questions for insert to authenticated with check ((select private.has_permission('guides.manage')));
create policy "Guide managers edit questions" on public.quiz_questions for update to authenticated
  using ((select private.has_permission('guides.manage'))) with check ((select private.has_permission('guides.manage')));
create policy "Guide managers see everyone's progress, others see theirs" on public.course_progress for select to authenticated
  using ((select private.has_permission('guides.manage')) or person_id = (select private.current_person()));
create policy "Members see print files" on public.print_files for select to authenticated using ((select private.is_active_member()));
create policy "Guide managers list print files" on public.print_files for insert to authenticated with check ((select private.has_permission('guides.manage')));
create policy "Guide managers edit print files" on public.print_files for update to authenticated
  using ((select private.has_permission('guides.manage'))) with check ((select private.has_permission('guides.manage')));

revoke execute on function public.take_quiz(jsonb), public.send_first_clicker(text), public.review_first_clicker(uuid, boolean, text),
  public.quiz_answers() from public, anon, authenticated;
grant execute on function public.take_quiz(jsonb), public.send_first_clicker(text), public.review_first_clicker(uuid, boolean, text),
  public.quiz_answers() to authenticated;
