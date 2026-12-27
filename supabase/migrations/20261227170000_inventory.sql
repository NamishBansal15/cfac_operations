-- Stage 2: inventory.
--
-- Counts are never stored. Every change is one row in "movements", and a count is the sum of
-- what came in minus what went out, like a bank statement.

insert into public.role_permissions (role_key, permission) values ('admin', 'stock.manage');

------------------------------------------------------------------- tables

create table public.categories (
  key    text primary key check (key ~ '^[a-z][a-z0-9_]*$'),
  name   text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  unit   text not null check (unit in ('pieces', 'grams')),
  low_at int check (low_at >= 0),
  sort   int  not null default 100
);
create unique index categories_name on public.categories (lower(name));
comment on column public.categories.low_at is 'The low-stock level suggested for new items.';
comment on table public.categories is 'Kinds of stock. The unit says whether they are counted or weighed.';

create table public.product_types (
  key  text primary key check (key ~ '^[a-z][a-z_]*$'),
  name text not null unique
);
comment on table public.product_types is 'Clicker or spinner. Parts of different types can''t be mixed.';

create table public.items (
  id           uuid primary key default gen_random_uuid(),
  category_key text not null references public.categories (key),
  type_key     text references public.product_types (key),
  name         text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  theme        text not null default '' check (char_length(theme) <= 40),
  color        text not null default '' check (char_length(color) <= 40),
  bud_color    text not null default '' check (char_length(bud_color) <= 40),
  switch_color text not null default '' check (char_length(switch_color) <= 40),
  brand        text not null default '' check (char_length(brand) <= 40),
  material     text not null default '' check (char_length(material) <= 40),
  swatch       text check (swatch ~ '^#[0-9a-f]{6}$'),
  bud_swatch   text check (bud_swatch ~ '^#[0-9a-f]{6}$'),
  full_amount  int check (full_amount between 1 and 1000000),
  low_at       int check (low_at between 0 and 1000000),
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
comment on table public.items is 'Each thing we count. A filament spool is its own item.';
comment on column public.items.full_amount is 'For filament: how many grams a full spool holds.';
comment on column public.items.low_at is 'Low when the total is this or less. Empty means no warning.';

-- Stops the same part being added twice. Two identical spools are fine.
create unique index items_no_duplicates on public.items
  (category_key, coalesce(type_key, ''), lower(theme), lower(name), lower(color), lower(bud_color), lower(switch_color))
  where category_key <> 'filament' and active;

create table public.holders (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('person', 'place', 'outside')),
  person_id   uuid unique references public.people (id),
  key         text unique,
  name        text,
  can_give    boolean not null default true,
  can_receive boolean not null default true,
  check ((kind = 'person') = (person_id is not null)),
  check ((kind = 'outside') = (key is not null)),
  check (kind = 'person' or name is not null)
);
comment on table public.holders is
  'Where stock can be: a person, a place, or "outside" for stock arriving or leaving for good.';

create table public.movements (
  id          bigint generated always as identity primary key,
  item_id     uuid not null references public.items (id),
  quantity    int  not null check (quantity between 1 and 1000000),
  from_holder uuid not null references public.holders (id),
  to_holder   uuid not null references public.holders (id),
  logged_by   uuid not null references public.people (id),
  logged_at   timestamptz not null default now(),
  note        text not null default '' check (char_length(note) <= 200),
  reverses    bigint unique references public.movements (id),
  check (from_holder <> to_holder)
);
comment on table public.movements is 'The log. Rows are never changed or deleted. Mistakes get a reversing row.';

create index movements_out  on public.movements (item_id, from_holder);
create index movements_in   on public.movements (item_id, to_holder);
create index movements_from on public.movements (from_holder, id desc);
create index movements_to   on public.movements (to_holder, id desc);
create index movements_when on public.movements (logged_at desc);

insert into public.categories (key, name, unit, low_at, sort) values
  ('finished', 'Finished', 'pieces', null, 10),
  ('flowers',  'Flowers',  'pieces', 10,   20),
  ('buds',     'Buds',     'pieces', 10,   30),
  ('switches', 'Switches', 'pieces', 10,   40),
  ('filament', 'Filament', 'grams',  null, 50),
  ('supplies', 'Supplies', 'pieces', null, 60);

insert into public.product_types (key, name) values ('clicker', 'Clicker'), ('spinner', 'Spinner');

insert into public.holders (kind, key, name, can_give, can_receive) values
  ('outside', 'delivery',   'New stock',      true,  false),
  ('outside', 'start',      'Starting count', true,  false),
  ('outside', 'correction', 'Count fixed',    true,  true),
  ('outside', 'used',       'Used',           false, true),
  ('outside', 'donated',    'Donated',        false, true),
  ('outside', 'sold',       'Sold',           false, true),
  ('outside', 'lost',       'Lost or broken', false, true);

------------------------------------------------------------------- every person can hold stock

create function private.add_person_holder() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.holders (kind, person_id) values ('person', new.id);
  return new;
end;
$$;
create trigger add_person_holder after insert on public.people
  for each row execute function private.add_person_holder();
insert into public.holders (kind, person_id) select 'person', id from public.people;

------------------------------------------------------------------- rules the log always follows

create function private.current_person() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.people where user_id = (select auth.uid()) and active;
$$;

create function private.count_held(item uuid, holder uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(quantity) from public.movements where item_id = item and to_holder = holder), 0)
       - coalesce((select sum(quantity) from public.movements where item_id = item and from_holder = holder), 0);
$$;

-- Anyone changing the same item waits their turn, so two saves can't both spend the same stock.
create function private.lock_item(item uuid) returns void
language sql volatile security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('item:' || item::text, 0));
$$;

-- Runs on every new row however it was added, so nothing can skip it.
create function private.check_movement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  giver    public.holders;
  receiver public.holders;
  held     bigint;
begin
  perform private.lock_item(new.item_id);
  select * into giver    from public.holders where id = new.from_holder;
  select * into receiver from public.holders where id = new.to_holder;

  if giver.kind = 'outside' and receiver.kind = 'outside' then
    raise exception 'BAD_MOVE';
  end if;
  -- A reversal runs backwards, so "Donated" may give stock back then, and only then.
  if new.reverses is null and not (giver.can_give and receiver.can_receive) then
    raise exception 'BAD_MOVE';
  end if;
  if new.reverses is not null and not exists (
    select 1 from public.movements m
    where m.id = new.reverses and m.reverses is null and m.item_id = new.item_id
      and m.quantity = new.quantity and m.from_holder = new.to_holder and m.to_holder = new.from_holder
  ) then
    raise exception 'BAD_REVERSAL';
  end if;
  if giver.kind <> 'outside' then
    held := private.count_held(new.item_id, new.from_holder);
    if held < new.quantity then
      raise exception 'NOT_ENOUGH' using detail = held::text;
    end if;
  end if;
  return new;
end;
$$;
create trigger check_movement before insert on public.movements
  for each row execute function private.check_movement();

create function private.log_is_permanent() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'LOG_IS_PERMANENT' using hint = 'Reverse the movement instead.';
end;
$$;
create trigger log_is_permanent before update or delete on public.movements
  for each row execute function private.log_is_permanent();
create trigger log_is_never_emptied before truncate on public.movements
  for each statement execute function private.log_is_permanent();

-- An item can only be hidden once nobody has any, and its category decides its unit, so that stays.
create function private.check_item_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.active and not new.active then
    perform private.lock_item(new.id);
    if exists (
      select 1 from public.holders h
      where h.kind <> 'outside' and private.count_held(new.id, h.id) <> 0
    ) then
      raise exception 'STILL_IN_STOCK';
    end if;
  end if;
  return new;
end;
$$;
create trigger check_item_change before update on public.items
  for each row execute function private.check_item_change();

------------------------------------------------------------------- what the app reads

-- "security_invoker" makes these follow the reader's own access rules.
create view public.holder_list with (security_invoker = true) as
  select h.id, h.kind, h.key, coalesce(p.name, h.name) as name, h.person_id,
         h.can_give, h.can_receive, coalesce(p.active, true) as active
  from public.holders h left join public.people p on p.id = h.person_id;

create view public.holdings with (security_invoker = true) as
  select m.item_id, m.holder_id, sum(m.change)::bigint as quantity
  from (
    select item_id, to_holder as holder_id, quantity::bigint as change from public.movements
    union all
    select item_id, from_holder, -quantity::bigint from public.movements
  ) m
  join public.holders h on h.id = m.holder_id and h.kind <> 'outside'
  group by m.item_id, m.holder_id
  having sum(m.change) <> 0;
comment on view public.holdings is 'Who has how many of what, added up from the log every time.';

create view public.history with (security_invoker = true) as
  select m.id, m.logged_at, m.quantity, m.note, m.reverses, m.logged_by,
         exists (select 1 from public.movements r where r.reverses = m.id) as reversed,
         m.item_id, i.name as item_name, i.theme, i.type_key, i.category_key, c.unit,
         m.from_holder, f.name as from_name, m.to_holder, t.name as to_name, p.name as logged_by_name,
         concat_ws(' ', i.name, i.theme, i.type_key, c.name, i.brand, i.material, i.color,
                   f.name, t.name, p.name, m.note) as search_text
  from public.movements m
  join public.items i on i.id = m.item_id
  join public.categories c on c.key = i.category_key
  join public.holder_list f on f.id = m.from_holder
  join public.holder_list t on t.id = m.to_holder
  join public.people p on p.id = m.logged_by;

------------------------------------------------------------------- what the app may do

create function public.log_movement(item uuid, amount int, giver uuid, receiver uuid, reason text default '')
returns bigint
language plpgsql security definer set search_path = '' as $$
declare new_id bigint;
begin
  if not private.has_permission('stock.manage') then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
  values (item, amount, giver, receiver, private.current_person(), btrim(coalesce(reason, '')))
  returning id into new_id;
  return new_id;
end;
$$;
comment on function public.log_movement(uuid, int, uuid, uuid, text) is 'Adds one row to the log. Admins only.';

-- "There are really this many." Logs the difference, never the count itself.
-- Filament going down is logged as used. A volunteer may do that for filament they hold.
create function public.set_count(item uuid, holder uuid, counted int, reason text default '')
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me      uuid := private.current_person();
  manager boolean := private.has_permission('stock.manage');
  weighed boolean;
  mine    boolean;
  held    bigint;
  other   uuid;
begin
  if me is null then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
  if counted is null or counted < 0 then raise exception 'BAD_COUNT'; end if;
  select c.unit = 'grams' into weighed
  from public.items i join public.categories c on c.key = i.category_key where i.id = item;
  select person_id is not distinct from me into mine
  from public.holders where id = holder and kind <> 'outside';
  if weighed is null or mine is null then raise exception 'BAD_MOVE'; end if;

  perform private.lock_item(item);
  held := private.count_held(item, holder);
  if not manager and not (weighed and mine and counted <= held) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if counted = held then return 0; end if;

  select id into other from public.holders
  where key = case when weighed and counted < held then 'used' else 'correction' end;
  if counted < held then
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
    values (item, held - counted, holder, other, me, btrim(coalesce(reason, '')));
  else
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
    values (item, counted - held, other, holder, me, btrim(coalesce(reason, '')));
  end if;
  return counted - held;
end;
$$;
comment on function public.set_count(uuid, uuid, int, text) is
  'Logs the difference between the log and what someone counted or weighed.';

create function public.reverse_movement(movement bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me     uuid := private.current_person();
  old    public.movements;
  new_id bigint;
begin
  select * into old from public.movements where id = movement;
  if me is null or not (private.has_permission('stock.manage') or old.logged_by is not distinct from me) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, reverses)
  values (old.item_id, old.quantity, old.to_holder, old.from_holder, me, old.id)
  returning id into new_id;
  return new_id;
end;
$$;
comment on function public.reverse_movement(bigint) is
  'Undoes a movement with an opposite one. Admins, or whoever logged it. Works once.';

-- Adds an item and, if given, its first stock. Saves both or neither.
create function public.add_item(details jsonb, holder uuid default null, amount int default null, source text default 'start')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id   uuid;
  origin   uuid;
  category text := details ->> 'category_key';
  new_name text := btrim(details ->> 'new_category');
begin
  if not private.has_permission('stock.manage') then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if new_name <> '' then
    insert into public.categories (key, name, unit)
    values ('c_' || substr(md5(lower(new_name)), 1, 12), new_name, 'pieces')
    on conflict do nothing;
    select key into category from public.categories where lower(name) = lower(new_name);
  end if;
  insert into public.items (category_key, type_key, name, theme, color, bud_color, switch_color,
                            brand, material, swatch, bud_swatch, full_amount, low_at)
  values (category, details ->> 'type_key', btrim(details ->> 'name'),
          btrim(coalesce(details ->> 'theme', '')), btrim(coalesce(details ->> 'color', '')),
          btrim(coalesce(details ->> 'bud_color', '')), btrim(coalesce(details ->> 'switch_color', '')),
          btrim(coalesce(details ->> 'brand', '')), btrim(coalesce(details ->> 'material', '')),
          details ->> 'swatch', details ->> 'bud_swatch',
          (details ->> 'full_amount')::int, (details ->> 'low_at')::int)
  returning id into new_id;

  if coalesce(amount, 0) <> 0 then
    select id into origin from public.holders where key = source and key in ('delivery', 'start');
    if origin is null then raise exception 'BAD_MOVE'; end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by)
    values (new_id, amount, origin, holder, private.current_person());
  end if;
  return new_id;
end;
$$;
comment on function public.add_item(jsonb, uuid, int, text) is 'Adds an item and its first stock together. Admins only.';

------------------------------------------------------------------- access

alter table public.categories    enable row level security;
alter table public.product_types enable row level security;
alter table public.items         enable row level security;
alter table public.holders       enable row level security;
alter table public.movements     enable row level security;

revoke all on public.categories, public.product_types, public.items, public.holders, public.movements,
  public.holder_list, public.holdings, public.history from anon, authenticated;
grant select on public.categories, public.product_types, public.items, public.holders, public.movements,
  public.holder_list, public.holdings, public.history to authenticated;
grant update (type_key, name, theme, color, bud_color, switch_color, brand, material, swatch, bud_swatch,
              full_amount, low_at, active) on public.items to authenticated;

create policy "Active members see categories" on public.categories
  for select to authenticated using ((select private.is_active_member()));
create policy "Active members see product types" on public.product_types
  for select to authenticated using ((select private.is_active_member()));
create policy "Active members see items" on public.items
  for select to authenticated using ((select private.is_active_member()));
create policy "Active members see holders" on public.holders
  for select to authenticated using ((select private.is_active_member()));
create policy "Active members see the log" on public.movements
  for select to authenticated using ((select private.is_active_member()));
create policy "Stock managers edit items" on public.items
  for update to authenticated
  using ((select private.has_permission('stock.manage')))
  with check ((select private.has_permission('stock.manage')));

-- No insert, update or delete policy on movements. The functions above are the only way in.

revoke execute on function public.log_movement(uuid, int, uuid, uuid, text),
  public.set_count(uuid, uuid, int, text), public.reverse_movement(bigint),
  public.add_item(jsonb, uuid, int, text) from public, anon;
grant execute on function public.log_movement(uuid, int, uuid, uuid, text),
  public.set_count(uuid, uuid, int, text), public.reverse_movement(bigint),
  public.add_item(jsonb, uuid, int, text) to authenticated;
