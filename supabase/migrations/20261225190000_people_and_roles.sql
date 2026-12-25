-- Stage 1: people, roles and permissions.
--
-- Two layers protect every table:
--   1. Grants: which kinds of action the app may attempt at all.
--   2. Row-level security: which rows this particular person may touch.
-- Nothing is granted to "anon" (someone who isn't signed in).

-- New tables and functions start private. Later migrations must grant access on purpose.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Helpers live here. The web API only exposes "public", so they can't be called directly.
create schema private;
grant usage on schema private to authenticated;

------------------------------------------------------------------- tables

create table public.roles (
  key         text primary key check (key ~ '^[a-z][a-z_]*$'),
  name        text not null unique,
  description text not null default ''
);
comment on table public.roles is 'The roles a person can have. A new role is a new row.';

create table public.role_permissions (
  role_key   text not null references public.roles (key),
  permission text not null check (permission ~ '^[a-z]+\.[a-z_]+$'),
  primary key (role_key, permission)
);
comment on table public.role_permissions is
  'What each role may do. Security rules check these rows, never a role name.';

create table public.people (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid unique references auth.users (id) on delete set null,
  name       text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  role_key   text not null default 'volunteer' references public.roles (key),
  skills     text[] not null default '{}' check (cardinality(skills) <= 20),
  equipment  text[] not null default '{}' check (cardinality(equipment) <= 20),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.people is
  'Everyone on the team. People are deactivated, never deleted, so history keeps their name.';
comment on column public.people.user_id is
  'The login for this person. Separate from id, so removing a login keeps the person.';

insert into public.roles (key, name, description) values
  ('admin',     'Admin',     'Runs the app: people, stock, orders and tasks.'),
  ('volunteer', 'Volunteer', 'Sees the team and stock, and logs their own work.');

insert into public.role_permissions (role_key, permission) values
  ('admin', 'people.manage');

------------------------------------------------------------------- who is asking?

-- "security definer" lets these read the tables without triggering the rules that call them.

create function private.is_active_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.people where user_id = (select auth.uid()) and active
  );
$$;

create function private.has_permission(wanted text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.people p
    join public.role_permissions rp on rp.role_key = p.role_key
    where p.user_id = (select auth.uid()) and p.active and rp.permission = wanted
  );
$$;

grant execute on function private.is_active_member(), private.has_permission(text) to authenticated;

------------------------------------------------------------------- row-level security

alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table public.people           enable row level security;

-- Clear anything a platform default may have granted, then allow only what is needed.
revoke all on public.roles, public.role_permissions, public.people from anon, authenticated;

grant select on public.roles, public.role_permissions, public.people to authenticated;
grant update (name, role_key, skills, equipment, active) on public.people to authenticated;

-- The reset-password function runs on the server with the secret key.
grant select on public.people to service_role;

create policy "Active members see roles" on public.roles
  for select to authenticated using ((select private.is_active_member()));

create policy "Active members see role permissions" on public.role_permissions
  for select to authenticated using ((select private.is_active_member()));

create policy "Active members see people" on public.people
  for select to authenticated using ((select private.is_active_member()));

create policy "People managers edit people" on public.people
  for update to authenticated
  using ((select private.has_permission('people.manage')))
  with check ((select private.has_permission('people.manage')));

-- There is no insert or delete policy. New people arrive only through approve_person() below.

------------------------------------------------------------------- never lose the last admin

-- Counts only admins who have signed in, because nobody else could rescue the team.
create function private.keep_one_people_manager() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was_manager boolean;
  is_manager  boolean;
begin
  select old.active and old.user_id is not null and exists (
    select 1 from public.role_permissions
    where role_key = old.role_key and permission = 'people.manage') into was_manager;
  select new.active and new.user_id is not null and exists (
    select 1 from public.role_permissions
    where role_key = new.role_key and permission = 'people.manage') into is_manager;

  if was_manager and not is_manager then
    -- One at a time, so two admins can't demote each other at the same moment.
    perform pg_advisory_xact_lock(hashtext('keep_one_people_manager'));
    if not exists (
      select 1
      from public.people p
      join public.role_permissions rp on rp.role_key = p.role_key
      join auth.users u on u.id = p.user_id
      where p.id <> new.id and p.active
        and rp.permission = 'people.manage'
        and u.last_sign_in_at is not null
    ) then
      raise exception 'LAST_ADMIN' using errcode = 'P0001',
        hint = 'Make someone else an admin first, and have them sign in once.';
    end if;
  end if;
  return new;
end;
$$;

create trigger keep_one_people_manager
  before update on public.people
  for each row execute function private.keep_one_people_manager();

------------------------------------------------------------------- functions the app may call

create function public.my_permissions() returns setof text
language sql stable security definer set search_path = '' as $$
  select rp.permission
  from public.people p
  join public.role_permissions rp on rp.role_key = p.role_key
  where p.user_id = (select auth.uid()) and p.active;
$$;
comment on function public.my_permissions() is 'What the signed-in person may do.';

create function public.my_access() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case when active then 'active' else 'deactivated' end
     from public.people where user_id = (select auth.uid())),
    'waiting');
$$;
comment on function public.my_access() is
  'Whether the signed-in person is active, deactivated, or waiting for approval.';

-- Emails stay in the login system. This is the only way the app can read other people's.
create function public.people_accounts()
returns table (person_id uuid, email text)
language sql stable security definer set search_path = '' as $$
  select p.id, u.email::text
  from public.people p
  join auth.users u on u.id = p.user_id
  where private.has_permission('people.manage');
$$;
comment on function public.people_accounts() is
  'Emails. Returns nothing unless the caller manages people.';

-- Anyone can make an account on the site. Until it is approved it has no row in people, so every
-- rule above treats it like a stranger.
create function public.people_waiting()
returns table (user_id uuid, name text, email text, asked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, left(btrim(coalesce(u.raw_user_meta_data ->> 'name', '')), 80), u.email::text, u.created_at
  from auth.users u
  where private.has_permission('people.manage')
    and not exists (select 1 from public.people p where p.user_id = u.id)
  order by u.created_at desc
  limit 50;
$$;
comment on function public.people_waiting() is
  'Accounts waiting for approval. Returns nothing unless the caller manages people.';

create function public.approve_person(waiting_user uuid, person_name text, person_role text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  if not private.has_permission('people.manage') then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  insert into public.people (user_id, name, role_key)
  values (waiting_user, btrim(person_name), person_role)
  returning id into new_id;
  return new_id;
end;
$$;
comment on function public.approve_person(uuid, text, text) is 'Lets a waiting account in, with a role.';

create function public.reject_person(waiting_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission('people.manage') then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  -- Only ever removes an account that was never approved.
  delete from auth.users u
  where u.id = waiting_user
    and not exists (select 1 from public.people p where p.user_id = u.id);
end;
$$;
comment on function public.reject_person(uuid) is 'Deletes an account that was never approved.';

revoke execute on function public.my_access(), public.my_permissions(), public.people_accounts(), public.people_waiting(),
  public.approve_person(uuid, text, text), public.reject_person(uuid) from public, anon;
grant execute on function public.my_access(), public.my_permissions(), public.people_accounts(), public.people_waiting(),
  public.approve_person(uuid, text, text), public.reject_person(uuid) to authenticated;
