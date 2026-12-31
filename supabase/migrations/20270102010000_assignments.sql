-- Stage 6: assignments.
--
-- An assignment is what's needed and who it's for. It has one task per person. Progress isn't stored:
-- it's added up from the work logged on each task, which comes from assembling.

insert into public.role_permissions (role_key, permission) values ('admin', 'tasks.manage');

------------------------------------------------------------------- settings and printers

create table public.settings (
  key   text primary key,
  value numeric(8, 2) not null check (value >= 0),
  name  text not null,
  sort  int not null
);
comment on table public.settings is 'Numbers admins can change, used for deadlines.';
insert into public.settings (key, value, name, sort) values
  ('buffer_days', 2, 'Extra days added to every deadline', 10),
  ('print_hours', 4, 'Hours a day someone can print, unless their profile says otherwise', 20),
  ('assembly_minutes', 5, 'Minutes to assemble one', 30),
  ('assembly_hours', 1, 'Hours a day someone can assemble', 40);

create table public.printers (
  id     uuid primary key default gen_random_uuid(),
  name   text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  active boolean not null default true
);
create unique index printers_name on public.printers (lower(name));
comment on table public.printers is 'Printer models the team has.';

create table public.person_printers (
  person_id  uuid not null references public.people (id),
  printer_id uuid not null references public.printers (id),
  primary key (person_id, printer_id)
);
comment on table public.person_printers is 'Who has which printer.';
alter table public.people add column print_hours numeric(3, 1) check (print_hours > 0 and print_hours <= 24);
comment on column public.people.print_hours is 'Hours a day they can print. Empty means the usual number in settings.';

------------------------------------------------------------------- assignments

create table public.assignments (
  id           uuid primary key,
  type_key     text not null references public.product_types (key),
  flower_id    uuid not null references public.items (id),
  bud_id       uuid not null references public.items (id),
  switch_id    uuid references public.items (id),
  quantity     int  not null check (quantity between 1 and 100000),
  for_whom     text not null check (for_whom = btrim(for_whom) and char_length(for_whom) between 1 and 80),
  needed_by    date,
  note         text not null default '' check (char_length(note) <= 500),
  created_by   uuid not null references public.people (id),
  created_at   timestamptz not null default now(),
  cancelled_at timestamptz
);
create table public.tasks (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id),
  person_id     uuid not null references public.people (id),
  quantity      int  not null check (quantity between 1 and 100000),
  due_on        date not null,
  print_minutes int  not null default 0 check (print_minutes >= 0),
  hand_minutes  int  not null default 0 check (hand_minutes >= 0),
  status        text not null default 'assigned' check (status in ('assigned', 'declined', 'cancelled')),
  reason        text not null default '' check (char_length(reason) <= 200),
  created_at    timestamptz not null default now()
);
create index tasks_assignment on public.tasks (assignment_id);
create index tasks_person on public.tasks (person_id) where status = 'assigned';
create table public.task_work (
  id        uuid primary key,
  task_id   uuid not null references public.tasks (id),
  batch_id  uuid references public.batches (id),
  quantity  int  not null check (quantity > 0),
  logged_by uuid not null references public.people (id),
  logged_at timestamptz not null default now(),
  undone_at timestamptz
);
create index task_work_task on public.task_work (task_id);
comment on table public.task_work is
  'Finished pieces counted toward a task. With a batch, they were assembled for it. Without, they were already in stock.';

-- Things can now go out from several people at once, so a batch may hold an item once per giver.
drop index public.movements_request;
create unique index movements_request on public.movements (request_id, item_id, from_holder) where request_id is not null;

alter table public.batches drop constraint batches_kind_check;
alter table public.batches add constraint batches_kind_check check (kind in ('printed', 'assembled', 'problem', 'delivered', 'sold'));
create table public.deliveries (
  id            uuid primary key references public.batches (id),
  assignment_id uuid references public.assignments (id),
  kind          text not null check (kind in ('donated', 'sold')),
  for_whom      text not null check (for_whom = btrim(for_whom) and char_length(for_whom) between 1 and 80),
  happened_on   date not null
);
create index deliveries_assignment on public.deliveries (assignment_id);
comment on table public.deliveries is 'Who finished things went to. The amounts are in the log.';

------------------------------------------------------------------- emails wait here until they're sent

create table public.outbox (
  id         bigint generated always as identity primary key,
  person_id  uuid references public.people (id),
  subject    text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  tried_at   timestamptz,
  tries      int not null default 0,
  sent_at    timestamptz
);
comment on table public.outbox is
  'Emails to send. No person means the team''s own address. Nobody can read this from the app.';
create index outbox_waiting on public.outbox (id) where sent_at is null;

------------------------------------------------------------------- helpers

create function private.batch_undone(batch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.movements m join public.movements r on r.reverses = m.id where m.request_id = batch
  );
$$;
create function private.task_done(task uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity), 0)::int from public.task_work
  where task_id = task and undone_at is null and (batch_id is null or not private.batch_undone(batch_id));
$$;
create function private.has_task_in(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tasks where assignment_id = assignment and person_id = private.current_person());
$$;
create function private.is_delivered(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.deliveries d where d.assignment_id = assignment and not private.batch_undone(d.id));
$$;
create function private.finished_item(a public.assignments) returns uuid
language sql stable security definer set search_path = '' as $$
  select i.id
  from public.items i
  join public.items f on f.id = a.flower_id
  join public.items b on b.id = a.bud_id
  left join public.items s on s.id = a.switch_id
  where i.category_key = 'finished' and i.active and i.type_key = a.type_key and lower(i.theme) = lower(f.theme)
    and lower(i.color) = lower(f.color) and lower(i.bud_color) = lower(b.color) and lower(i.switch_color) = lower(coalesce(s.color, ''))
  order by i.created_at, i.id limit 1;
$$;
create function private.describe(a public.assignments, amount int) returns text
language sql stable security definer set search_path = '' as $$
  select amount || ' ' || a.type_key || case when amount = 1 then '' else 's' end || ' for ' || a.for_whom
    || ' (' || concat_ws(', ', f.name || ' flower', b.name || ' bud', s.name || ' switch') || ')'
  from public.items f, public.items b left join public.items s on s.id = a.switch_id
  where f.id = a.flower_id and b.id = a.bud_id;
$$;
create function private.require(permission text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(permission) then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
end;
$$;

-- Tells the team's address and whoever made the assignment, once each.
create function private.tell_admins(a public.assignments, title text, words text) returns void
language sql security definer set search_path = '' as $$
  insert into public.outbox (person_id, subject, body) values (null, title, words), (a.created_by, title, words);
$$;

-- Adds tasks to an assignment, and tells the people who got them.
create function private.place_tasks(a public.assignments, split jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  one record;
begin
  if jsonb_typeof(split) is distinct from 'array' or jsonb_array_length(split) not between 1 and 50 then
    raise exception 'BAD_TASKS';
  end if;
  for one in
    select (x ->> 'person')::uuid as person, (x ->> 'quantity')::int as quantity, (x ->> 'due_on')::date as due_on,
           coalesce((x ->> 'print_minutes')::int, 0) as print_minutes, coalesce((x ->> 'hand_minutes')::int, 0) as hand_minutes
    from jsonb_array_elements(split) x
  loop
    perform 1 from public.people where id = one.person and active for share;
    if not found then raise exception 'NOT_ACTIVE'; end if;
    if one.quantity is null or one.quantity < 1 or one.due_on is null or one.due_on < current_date - 1 then raise exception 'BAD_TASKS'; end if;
    insert into public.tasks (assignment_id, person_id, quantity, due_on, print_minutes, hand_minutes)
    values (a.id, one.person, one.quantity, one.due_on, one.print_minutes, one.hand_minutes);
    insert into public.outbox (person_id, subject, body) values (
      one.person, 'New assignment: ' || one.quantity || ' ' || a.type_key || case when one.quantity = 1 then '' else 's' end,
      'You have a new assignment: ' || private.describe(a, one.quantity) || '.' || E'\n\nPlease finish by '
      || to_char(one.due_on, 'FMDay, FMMonth FMDD') || '.' || case when a.note = '' then '' else E'\n\nNote: ' || a.note end
      || E'\n\nOpen the app to log your progress, or to say you can''t do it.');
  end loop;
end;
$$;

------------------------------------------------------------------- what admins do

create function public.create_assignment(request uuid, details jsonb, split jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a     public.assignments;
  parts uuid[];
begin
  perform private.require('tasks.manage');
  a.type_key := details ->> 'type';
  a.flower_id := (details ->> 'flower')::uuid;
  a.bud_id := (details ->> 'bud')::uuid;
  a.switch_id := (details ->> 'switch')::uuid;
  parts := array_remove(array[a.flower_id, a.bud_id, a.switch_id], null);
  if (select array_agg(i.category_key order by i.category_key) from public.items i
      where i.id = any (parts) and i.active and coalesce(i.type_key, a.type_key) = a.type_key)
     is distinct from (select array_agg(category_key order by category_key) from public.recipe_parts where type_key = a.type_key) then
    raise exception 'BAD_MOVE';
  end if;
  insert into public.assignments (id, type_key, flower_id, bud_id, switch_id, quantity, for_whom, needed_by, note, created_by)
  values (request, a.type_key, a.flower_id, a.bud_id, a.switch_id, (details ->> 'quantity')::int, btrim(details ->> 'for_whom'),
          (details ->> 'needed_by')::date, btrim(coalesce(details ->> 'note', '')), private.current_person())
  on conflict (id) do nothing
  returning * into a;
  if a.id is null then return request; end if; -- Already saved. The first answer got lost.
  if (select sum((x ->> 'quantity')::int) from jsonb_array_elements(split) x) is distinct from a.quantity then
    raise exception 'BAD_TASKS';
  end if;
  perform private.place_tasks(a, split);
  return a.id;
end;
$$;

-- Hands out what nobody is doing, because someone declined or was taken off.
create function public.add_tasks(assignment uuid, split jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a     public.assignments;
  taken int;
begin
  perform private.require('tasks.manage');
  select * into a from public.assignments where id = assignment and cancelled_at is null for update;
  if a.id is null then raise exception 'BAD_TASKS'; end if;
  select coalesce(sum(case when status = 'assigned' then quantity else private.task_done(id) end), 0) into taken
  from public.tasks where assignment_id = a.id;
  if taken + (select sum((x ->> 'quantity')::int) from jsonb_array_elements(split) x) > a.quantity then
    raise exception 'BAD_TASKS';
  end if;
  perform private.place_tasks(a, split);
end;
$$;

create function public.change_task(task uuid, new_due date default null, take_off boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks;
  a public.assignments;
begin
  perform private.require('tasks.manage');
  select * into t from public.tasks where id = task and status = 'assigned' for update;
  if t.id is null then raise exception 'BAD_TASKS'; end if;
  select * into a from public.assignments where id = t.assignment_id;
  update public.tasks set status = case when take_off then 'cancelled' else status end, due_on = coalesce(new_due, due_on) where id = t.id;
  insert into public.outbox (person_id, subject, body)
  select t.person_id, case when take_off then 'You’re off an assignment' else 'New deadline for an assignment' end,
         private.describe(a, t.quantity) || case when take_off then E'\n\nYou don’t need to do this one anymore.'
           else E'\n\nThe new deadline is ' || to_char(new_due, 'FMDay, FMMonth FMDD') || '.' end
  where take_off or new_due is distinct from t.due_on;
end;
$$;

create function public.cancel_assignment(assignment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.assignments;
begin
  perform private.require('tasks.manage');
  update public.assignments set cancelled_at = now() where id = assignment and cancelled_at is null returning * into a;
  if a.id is null or private.is_delivered(a.id) then raise exception 'BAD_TASKS'; end if;
  insert into public.outbox (person_id, subject, body)
  select person_id, 'An assignment was cancelled', private.describe(a, quantity) || E'\n\nYou don’t need to do this one anymore.'
  from public.tasks where assignment_id = a.id and status = 'assigned' and private.task_done(id) < quantity;
  update public.tasks set status = 'cancelled' where assignment_id = a.id and status = 'assigned';
end;
$$;

------------------------------------------------------------------- what the person doing it does

-- The task, locked, if the caller may work on it.
create function private.open_task(task uuid) returns public.tasks
language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = task for update;
  if t.id is null or not (t.person_id is not distinct from private.current_person() or private.has_permission('tasks.manage')) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if t.status <> 'assigned' then raise exception 'TASK_CLOSED'; end if;
  return t;
end;
$$;

create function private.count_work(t public.tasks, request uuid, batch uuid, amount int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a    public.assignments;
  doer text;
  done int;
begin
  if amount is null or amount < 1 or private.task_done(t.id) + amount > t.quantity then raise exception 'TOO_MANY'; end if;
  insert into public.task_work (id, task_id, batch_id, quantity, logged_by) values (request, t.id, batch, amount, private.current_person());
  if private.task_done(t.id) = t.quantity then
    select * into a from public.assignments where id = t.assignment_id;
    select name into doer from public.people where id = t.person_id;
    select sum(private.task_done(id)) into done from public.tasks where assignment_id = a.id;
    perform private.tell_admins(a, doer || ' finished an assignment', doer || ' finished ' || private.describe(a, t.quantity) || '.' || E'\n\n'
      || case when done >= a.quantity then 'That’s everything for this one. It’s ready to deliver.' else done || ' of ' || a.quantity || ' are done so far.' end);
  end if;
end;
$$;

create function public.work_on_task(request uuid, task uuid, amount int, reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks;
  a public.assignments;
begin
  if exists (select 1 from public.task_work w where w.id = request and w.task_id = task and w.logged_by = private.current_person()) then return; end if;
  t := private.open_task(task);
  if exists (select 1 from public.task_work w where w.id = request) then return; end if;
  select * into a from public.assignments where id = t.assignment_id;
  if private.task_done(t.id) + amount > t.quantity then raise exception 'TOO_MANY'; end if;
  perform public.assemble(request, (select id from public.holders where person_id = t.person_id),
                          array_remove(array[a.flower_id, a.bud_id, a.switch_id], null), amount, reason);
  perform private.count_work(t, request, request, amount);
end;
$$;
comment on function public.work_on_task(uuid, uuid, int, text) is 'Assembles for a task: uses the parts, adds the finished ones, counts the progress.';

-- For finished ones they already had. Ones made for another assignment don't count again.
create function public.use_finished(request uuid, task uuid, amount int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t      public.tasks;
  a      public.assignments;
  item   uuid;
  spoken int;
begin
  t := private.open_task(task);
  if exists (select 1 from public.task_work w where w.id = request) then return; end if;
  select * into a from public.assignments where id = t.assignment_id;
  item := private.finished_item(a);
  if item is null then raise exception 'NOT_ENOUGH' using detail = '0'; end if;
  perform private.lock_item(item);
  select coalesce(sum(private.task_done(o.id)), 0) into spoken
  from public.tasks o join public.assignments b on b.id = o.assignment_id
  where o.person_id = t.person_id and b.cancelled_at is null and not private.is_delivered(b.id) and private.finished_item(b) = item;
  if private.count_held(item, (select id from public.holders where person_id = t.person_id)) - spoken < amount then
    raise exception 'NOT_ENOUGH' using detail = greatest(private.count_held(item, (select id from public.holders where person_id = t.person_id)) - spoken, 0)::text;
  end if;
  perform private.count_work(t, request, null, amount);
end;
$$;

create function public.undo_work(work uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare w public.task_work;
begin
  select * into w from public.task_work where id = work for update;
  if w.id is null or not (w.logged_by is not distinct from private.current_person() or private.has_permission('tasks.manage')) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if w.batch_id is null then update public.task_work set undone_at = now() where id = w.id and undone_at is null;
  else perform public.reverse_movement((select min(id) from public.movements where request_id = w.batch_id));
  end if;
end;
$$;

create function public.decline_task(task uuid, why text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  t    public.tasks;
  a    public.assignments;
  doer text;
begin
  t := private.open_task(task);
  if private.task_done(t.id) >= t.quantity then raise exception 'TASK_CLOSED'; end if;
  update public.tasks set status = 'declined', reason = btrim(coalesce(why, '')) where id = t.id;
  select * into a from public.assignments where id = t.assignment_id;
  select name into doer from public.people where id = t.person_id;
  perform private.tell_admins(a, doer || ' can’t do an assignment', doer || ' can’t do ' || private.describe(a, t.quantity - private.task_done(t.id)) || '.'
    || case when btrim(coalesce(why, '')) = '' then '' else E'\n\nWhy: ' || btrim(why) end || E'\n\nOpen Assignments in the app to give it to someone else.');
end;
$$;

------------------------------------------------------------------- things going out

-- things is a list like [{"holder": "<id>", "item": "<id>", "quantity": 5}].
create function public.deliver(request uuid, how text, whom text, day date, things jsonb, assignment uuid default null, reason text default '')
returns int
language plpgsql security definer set search_path = '' as $$
declare
  me    uuid := private.current_person();
  gone  uuid := (select id from public.holders where key = how and key in ('donated', 'sold'));
  a     public.assignments;
  thing record;
  saved int := 0;
begin
  perform private.require('stock.manage');
  if gone is null or day is null or day > current_date + 1 or jsonb_typeof(things) is distinct from 'array'
     or jsonb_array_length(things) not between 1 and 200 then
    raise exception 'BAD_MOVE';
  end if;
  if not private.start_batch(request, 'delivered', (select id from public.holders where person_id = me),
                             jsonb_build_object('how', how, 'whom', btrim(whom), 'things', things), reason) then return 0; end if;
  if assignment is not null then
    select * into a from public.assignments where id = assignment and cancelled_at is null for update;
    if a.id is null or private.is_delivered(a.id) then raise exception 'BAD_MOVE'; end if;
    if exists (select 1 from jsonb_array_elements(things) x where (x ->> 'item')::uuid is distinct from private.finished_item(a)) then
      raise exception 'BAD_MOVE';
    end if;
  end if;
  insert into public.deliveries (id, assignment_id, kind, for_whom, happened_on) values (request, assignment, how, btrim(whom), day);
  for thing in
    select (x ->> 'item')::uuid as item, (x ->> 'holder')::uuid as holder, (x ->> 'quantity')::int as quantity, i.name, i.category_key
    from jsonb_array_elements(things) x left join public.items i on i.id = (x ->> 'item')::uuid
    order by 1, 2
  loop
    if thing.category_key is distinct from 'finished' then raise exception 'BAD_MOVE'; end if;
    perform private.lock_item(thing.item);
    if private.count_held(thing.item, thing.holder) < thing.quantity then
      raise exception 'NOT_ENOUGH' using detail = private.count_held(thing.item, thing.holder)::text, hint = thing.name;
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (thing.item, thing.quantity, thing.holder, gone, me, left(btrim(whom), 200), request);
    saved := saved + 1;
  end loop;
  return saved;
end;
$$;
comment on function public.deliver(uuid, text, text, date, jsonb, uuid, text) is
  'Takes finished things out and records who they went to, all or nothing.';

------------------------------------------------------------------- emails, only for the server

create function public.claim_emails() returns table (id bigint, address text, subject text, body text)
language sql security definer set search_path = '' as $$
  -- Two senders never get the same email. One that failed waits a little, and gives up after five tries.
  with ready as (
    select o.id from public.outbox o
    where o.sent_at is null and o.tries < 5 and o.created_at > now() - interval '2 days'
      and (o.tried_at is null or o.tried_at < now() - interval '2 minutes')
    order by o.id limit 20 for update skip locked
  ), mine as (
    update public.outbox o set tried_at = now(), tries = o.tries + 1 from ready where o.id = ready.id returning o.*
  )
  select m.id, u.email::text, m.subject, m.body
  from mine m left join public.people p on p.id = m.person_id left join auth.users u on u.id = p.user_id
  where m.person_id is null or (p.active and u.email is not null);
$$;
create function public.email_sent(email bigint) returns void
language sql security definer set search_path = '' as $$
  update public.outbox set sent_at = now() where id = email;
$$;
create function public.emails_stuck() returns int
language sql stable security definer set search_path = '' as $$
  select case when private.has_permission('tasks.manage') then (
    select count(*)::int from public.outbox
    where sent_at is null and created_at > now() - interval '14 days' and created_at < now() - interval '2 minutes') end;
$$;
comment on function public.emails_stuck() is 'How many recent emails haven''t gone out. Admins only.';

------------------------------------------------------------------- what the app reads

alter table public.settings        enable row level security;
alter table public.printers        enable row level security;
alter table public.person_printers enable row level security;
alter table public.assignments     enable row level security;
alter table public.tasks           enable row level security;
alter table public.task_work       enable row level security;
alter table public.deliveries      enable row level security;
alter table public.outbox          enable row level security;

create view public.task_list with (security_invoker = true) as
  select t.id, t.assignment_id, t.person_id, p.name as person_name, t.quantity, t.due_on, t.print_minutes, t.hand_minutes,
         t.status, t.reason, t.created_at, private.task_done(t.id) as done,
         a.type_key, a.flower_id, a.bud_id, a.switch_id, a.for_whom, a.note, a.quantity as whole, a.needed_by, a.cancelled_at,
         a.created_at as asked_at, private.is_delivered(a.id) as delivered,
         f.name as flower, f.theme, b.name as bud, s.name as switch
  from public.tasks t
  join public.assignments a on a.id = t.assignment_id
  join public.people p on p.id = t.person_id
  join public.items f on f.id = a.flower_id
  join public.items b on b.id = a.bud_id
  left join public.items s on s.id = a.switch_id;

revoke all on public.settings, public.printers, public.person_printers, public.assignments, public.tasks, public.task_work,
  public.deliveries, public.outbox, public.task_list from anon, authenticated;
grant select on public.settings, public.printers, public.person_printers, public.assignments, public.tasks, public.task_work,
  public.deliveries, public.task_list to authenticated;
grant update (value) on public.settings to authenticated;
grant insert (name), update (name, active) on public.printers to authenticated;
grant insert, delete on public.person_printers to authenticated;
grant update (print_hours) on public.people to authenticated;
grant execute on function private.task_done(uuid), private.has_task_in(uuid), private.is_delivered(uuid), private.batch_undone(uuid) to authenticated;

create policy "Active members see settings" on public.settings for select to authenticated using ((select private.is_active_member()));
create policy "Task managers edit settings" on public.settings for update to authenticated
  using ((select private.has_permission('tasks.manage'))) with check ((select private.has_permission('tasks.manage')));
create policy "Active members see printers" on public.printers for select to authenticated using ((select private.is_active_member()));
create policy "Stock managers add printers" on public.printers for insert to authenticated with check ((select private.has_permission('stock.manage')));
create policy "Stock managers edit printers" on public.printers for update to authenticated
  using ((select private.has_permission('stock.manage'))) with check ((select private.has_permission('stock.manage')));
create policy "Active members see who has a printer" on public.person_printers for select to authenticated using ((select private.is_active_member()));
create policy "People managers add someone's printer" on public.person_printers for insert to authenticated with check ((select private.has_permission('people.manage')));
create policy "People managers remove someone's printer" on public.person_printers for delete to authenticated using ((select private.has_permission('people.manage')));
create policy "Task managers see all assignments, others see theirs" on public.assignments for select to authenticated
  using ((select private.has_permission('tasks.manage')) or ((select private.is_active_member()) and private.has_task_in(id)));
create policy "Task managers see all tasks, others see theirs" on public.tasks for select to authenticated
  using ((select private.has_permission('tasks.manage')) or person_id = (select private.current_person()));
create policy "Work is visible with its task" on public.task_work for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy "Stock managers see deliveries" on public.deliveries for select to authenticated using ((select private.has_permission('stock.manage')));

revoke execute on function public.create_assignment(uuid, jsonb, jsonb), public.add_tasks(uuid, jsonb), public.change_task(uuid, date, boolean),
  public.cancel_assignment(uuid), public.work_on_task(uuid, uuid, int, text), public.use_finished(uuid, uuid, int), public.undo_work(uuid),
  public.decline_task(uuid, text), public.deliver(uuid, text, text, date, jsonb, uuid, text), public.emails_stuck(),
  public.claim_emails(), public.email_sent(bigint) from public, anon, authenticated;
grant execute on function public.create_assignment(uuid, jsonb, jsonb), public.add_tasks(uuid, jsonb), public.change_task(uuid, date, boolean),
  public.cancel_assignment(uuid), public.work_on_task(uuid, uuid, int, text), public.use_finished(uuid, uuid, int), public.undo_work(uuid),
  public.decline_task(uuid, text), public.deliver(uuid, text, text, date, jsonb, uuid, text), public.emails_stuck() to authenticated;
grant execute on function public.claim_emails(), public.email_sent(bigint) to service_role;
