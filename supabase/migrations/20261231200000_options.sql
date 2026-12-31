-- Admins decide which colors and filaments the app offers.
--
-- Items keep their own copy of a color's name and shade, so removing a color never touches stock.
-- Renaming one renames the items that have it.

create table public.colors (
  id     uuid primary key default gen_random_uuid(),
  kind   text not null check (kind in ('part', 'switch')),
  name   text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  swatch text not null check (swatch ~ '^#[0-9a-f]{6}$'),
  active boolean not null default true
);
create unique index colors_name on public.colors (kind, lower(name));
comment on table public.colors is 'Colors offered for flowers and buds ("part") and for switches.';

create table public.filaments (
  id       uuid primary key default gen_random_uuid(),
  brand    text not null check (brand = btrim(brand) and char_length(brand) between 1 and 25),
  material text not null check (material = btrim(material) and char_length(material) between 1 and 15),
  color    text not null check (color = btrim(color) and char_length(color) between 1 and 35),
  swatch   text not null check (swatch ~ '^#[0-9a-f]{6}$'),
  active   boolean not null default true
);
create unique index filaments_kind on public.filaments (lower(brand), lower(material), lower(color));
comment on table public.filaments is 'Every filament the team uses. Spools are chosen from this list.';

-- The two white buds looked the same, so the Winter one now says what makes it different.
update public.items set name = 'Glitter White', color = 'Glitter White'
where category_key = 'buds' and type_key = 'spinner' and theme = 'Winter' and name = 'White' and color = 'White' and active;

insert into public.colors (kind, name, swatch) values
  ('part', 'Blue', '#b4d4ff'), ('part', 'Purple', '#c9a3c8'), ('part', 'Pink', '#ffc2c2'), ('part', 'Red', '#d4453a'),
  ('part', 'Green', '#6fa56f'), ('part', 'White', '#ffffff'), ('part', 'Glitter White', '#ffffff'), ('part', 'Brown', '#8a5a3c'),
  ('part', 'Orange', '#f08a3c'), ('part', 'Tan', '#d9b98c'), ('part', 'Yellow', '#f4a00e'),
  ('switch', 'Blue', '#5b94e8'), ('switch', 'Red', '#d4453a'), ('switch', 'Brown', '#8a5a3c');
-- Anything already in stock stays on offer.
insert into public.colors (kind, name, swatch)
  select 'part', btrim(color), coalesce(swatch, '#cccccc') from public.items
  where category_key in ('flowers', 'buds', 'finished') and btrim(color) <> '' and active
  union all
  select 'part', btrim(bud_color), coalesce(bud_swatch, '#cccccc') from public.items
  where category_key = 'finished' and btrim(bud_color) <> '' and active
  union all
  select 'switch', btrim(color), coalesce(swatch, '#cccccc') from public.items
  where category_key = 'switches' and btrim(color) <> '' and active
on conflict do nothing;

insert into public.filaments (brand, material, color, swatch) values
  ('Protopasta', 'PLA', 'Glitter Blue', '#5b94e8'), ('Protopasta', 'PLA', 'Glitter White', '#ffffff'),
  ('Protopasta', 'PLA', 'Glitter Red', '#d4453a'), ('Protopasta', 'PLA', 'Glitter Green', '#6fa56f');
insert into public.filaments (brand, material, color, swatch)
  select brand, 'PLA', c.name, c.swatch from public.colors c, unnest(array['Bambu', 'Elegoo']) brand
  where c.kind = 'part' and c.name in ('Blue', 'Purple', 'Pink', 'Red', 'Green', 'White', 'Brown', 'Orange', 'Tan', 'Yellow');
insert into public.filaments (brand, material, color, swatch)
  select btrim(brand), btrim(material), btrim(color), coalesce(swatch, '#cccccc') from public.items
  where category_key = 'filament' and active and upper(material) <> 'PETG'
    and char_length(btrim(brand)) between 1 and 25 and char_length(btrim(material)) between 1 and 15
    and char_length(btrim(color)) between 1 and 35
on conflict do nothing;

------------------------------------------------------------------- renaming carries over to items

create function private.rename_color() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'part' then
    update public.items
    set name = case when name = old.name then new.name else name end, color = new.name, swatch = new.swatch
    where category_key in ('flowers', 'buds', 'finished') and color = old.name;
    update public.items set bud_color = new.name, bud_swatch = new.swatch
    where category_key = 'finished' and bud_color = old.name;
  else
    update public.items
    set name = case when name = old.name then new.name else name end, color = new.name, swatch = new.swatch
    where category_key = 'switches' and color = old.name;
    update public.items set switch_color = new.name where category_key = 'finished' and switch_color = old.name;
  end if;
  return new;
end;
$$;
create trigger rename_color after update on public.colors for each row
  when (old.name <> new.name or old.swatch <> new.swatch) execute function private.rename_color();

create function private.rename_filament() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.items
  set brand = new.brand, material = new.material, color = new.color, swatch = new.swatch,
      name = concat_ws(' ', new.brand, new.material, new.color)
  where category_key = 'filament' and brand = old.brand and material = old.material and color = old.color;
  return new;
end;
$$;
create trigger rename_filament after update on public.filaments for each row
  when ((old.brand, old.material, old.color, old.swatch) is distinct from (new.brand, new.material, new.color, new.swatch))
  execute function private.rename_filament();

------------------------------------------------------------------- who can do what

alter table public.colors enable row level security;
alter table public.filaments enable row level security;
revoke all on public.colors, public.filaments from anon, authenticated;
grant select on public.colors, public.filaments to authenticated;
grant insert (kind, name, swatch), update (name, swatch, active) on public.colors to authenticated;
grant insert (brand, material, color, swatch), update (brand, material, color, swatch, active) on public.filaments to authenticated;

create policy "Active members see colors" on public.colors
  for select to authenticated using ((select private.is_active_member()));
create policy "Active members see filaments" on public.filaments
  for select to authenticated using ((select private.is_active_member()));
create policy "Stock managers add colors" on public.colors
  for insert to authenticated with check ((select private.has_permission('stock.manage')));
create policy "Stock managers add filaments" on public.filaments
  for insert to authenticated with check ((select private.has_permission('stock.manage')));
create policy "Stock managers edit colors" on public.colors for update to authenticated
  using ((select private.has_permission('stock.manage'))) with check ((select private.has_permission('stock.manage')));
create policy "Stock managers edit filaments" on public.filaments for update to authenticated
  using ((select private.has_permission('stock.manage'))) with check ((select private.has_permission('stock.manage')));

create or replace function public.add_item(details jsonb, holder uuid default null, amount int default null, source text default 'start')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id   uuid;
  origin   uuid;
  category text := details ->> 'category_key';
  new_name text := btrim(details ->> 'new_category');
begin
  -- A new spool is how filament gets added, so "stock.add" covers a spool they have themselves,
  -- as long as it's a filament the team uses.
  -- Other new items change the shared list, so they need "stock.manage".
  if not private.has_permission('stock.manage') and not (
    private.has_permission('stock.add')
    and coalesce(new_name, '') = '' and coalesce(amount, 0) > 0
    and exists (select 1 from public.categories where key = category and unit = 'grams')
    and exists (select 1 from public.holders where id = holder and person_id = private.current_person())
    and exists (
      select 1 from public.filaments f
      where f.active and f.brand = details ->> 'brand' and f.material = details ->> 'material' and f.color = details ->> 'color'
    )
  ) then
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
