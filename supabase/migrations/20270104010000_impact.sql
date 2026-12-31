-- Stage 8: impact and volunteer hours.

insert into public.role_permissions (role_key, permission) values ('admin', 'hours.manage');
insert into public.settings (key, value, name, sort) values
  ('print_setup_minutes', 10, 'Hands-on minutes counted each time someone logs prints', 50),
  ('before_donated', 0, 'Donated before this app, added to the impact total', 60);

create table public.hours (
  id          uuid primary key,
  person_id   uuid not null references public.people (id),
  batch_id    uuid unique references public.batches (id),
  day         date not null,
  minutes     int  not null check (minutes between 1 and 6000),
  what        text not null check (what = btrim(what) and char_length(what) between 1 and 200),
  status      text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected')),
  reviewed_by uuid references public.people (id),
  logged_at   timestamptz not null default now()
);
create index hours_person on public.hours (person_id, day desc);
comment on table public.hours is
  'Volunteer time. Printing and assembling add it by themselves, and people add the rest. It counts once an admin approves it.';

-- Hands-on time only: assembling, and setting up prints. Not the hours a printer runs alone.
create function private.add_making_hours(b public.batches) returns void
language plpgsql security definer set search_path = '' as $$
declare
  doer uuid := (select person_id from public.holders where id = b.holder_id);
  time numeric;
begin
  if doer is null or b.kind not in ('printed', 'assembled') then return; end if;
  select case b.kind when 'printed' then value else value * (b.details ->> 'amount')::int end into time
  from public.settings where key = case b.kind when 'printed' then 'print_setup_minutes' else 'assembly_minutes' end;
  if round(coalesce(time, 0)) < 1 then return; end if;
  insert into public.hours (id, person_id, batch_id, day, minutes, what)
  values (b.id, doer, b.id, (b.logged_at at time zone 'America/New_York')::date, least(round(time), 6000),
          case b.kind when 'printed' then 'Printed parts' else 'Assembled ' || (b.details ->> 'amount') end);
end;
$$;
create function private.making_takes_time() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.add_making_hours(new);
  return new;
end;
$$;
create trigger making_takes_time after insert on public.batches for each row execute function private.making_takes_time();
-- What was logged before hours existed.
select private.add_making_hours(b) from public.batches b;

create function public.log_hours(request uuid, day date, minutes int, what text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.current_person();
begin
  if me is null then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
  if day is null or day > current_date + 1 or minutes is null or minutes not between 1 and 1440 then raise exception 'BAD_MOVE'; end if;
  insert into public.hours (id, person_id, day, minutes, what) values (request, me, day, minutes, btrim(what)) on conflict (id) do nothing;
end;
$$;
create function public.review_hours(ids uuid[], good boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require('hours.manage');
  update public.hours set status = case when good then 'approved' else 'rejected' end, reviewed_by = private.current_person() where id = any (ids);
  get diagnostics n = row_count;
  return n;
end;
$$;

create view public.hour_list with (security_invoker = true) as
  select h.id, h.person_id, p.name as person_name, h.day, h.minutes, h.what, h.status, h.batch_id is not null as automatic, h.logged_at
  from public.hours h join public.people p on p.id = h.person_id
  where h.batch_id is null or not private.batch_undone(h.batch_id);

------------------------------------------------------------------- totals everyone on the team may see

create function public.impact() returns jsonb
language sql stable security definer set search_path = '' as $$
  with moved as (
    select m.quantity, h.key, b.kind, coalesce(d.happened_on, (m.logged_at at time zone 'America/New_York')::date) as day
    from public.movements m
    join public.items i on i.id = m.item_id and i.category_key = 'finished'
    join public.holders h on h.id in (m.from_holder, m.to_holder) and h.key in ('donated', 'assembled')
    left join public.batches b on b.id = m.request_id
    left join public.deliveries d on d.id = m.request_id
    where m.reverses is null and not exists (select 1 from public.movements r where r.reverses = m.id)
  ), months as (
    select to_char(date_trunc('month', current_date) - make_interval(months => n), 'YYYY-MM') as month from generate_series(0, 11) n
  )
  select case when private.is_active_member() then jsonb_build_object(
    'made', (select coalesce(sum(quantity), 0) from moved where key = 'assembled'),
    'donated', (select coalesce(sum(quantity), 0) from moved where key = 'donated') + (select value::int from public.settings where key = 'before_donated'),
    'places', (select count(distinct lower(for_whom)) from public.deliveries where kind = 'donated' and not private.batch_undone(id)),
    'minutes', (select coalesce(sum(minutes), 0) from public.hours h
                where status = 'approved' and (batch_id is null or not private.batch_undone(batch_id))),
    'months', (select jsonb_agg(jsonb_build_object('month', month, 'donated',
                 (select coalesce(sum(quantity), 0) from moved where key = 'donated' and to_char(day, 'YYYY-MM') = month)) order by month) from months)
  ) end;
$$;

create view public.delivery_list with (security_invoker = true) as
  select d.id, d.kind, d.for_whom, d.happened_on, d.assignment_id,
         (select coalesce(sum(m.quantity), 0)::int from public.movements m where m.request_id = d.id) as quantity
  from public.deliveries d where not private.batch_undone(d.id);

alter table public.hours enable row level security;
revoke all on public.hours, public.hour_list, public.delivery_list from anon, authenticated;
grant select on public.hours, public.hour_list, public.delivery_list to authenticated;
create policy "Hour managers see everyone's hours, others see theirs" on public.hours for select to authenticated
  using ((select private.has_permission('hours.manage')) or person_id = (select private.current_person()));

revoke execute on function public.log_hours(uuid, date, int, text), public.review_hours(uuid[], boolean), public.impact() from public, anon, authenticated;
grant execute on function public.log_hours(uuid, date, int, text), public.review_hours(uuid[], boolean), public.impact() to authenticated;
