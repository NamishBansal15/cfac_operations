-- Volunteers can add stock that they have themselves.
insert into public.role_permissions (role_key, permission) values ('admin', 'stock.add'), ('volunteer', 'stock.add');

create or replace function public.log_movement(item uuid, amount int, giver uuid, receiver uuid, reason text default '')
returns bigint
language plpgsql security definer set search_path = '' as $$
declare new_id bigint;
begin
  -- Someone with only "stock.add" can log new stock that they have themselves, and nothing else.
  if not private.has_permission('stock.manage') and not (
    private.has_permission('stock.add')
    and exists (select 1 from public.holders where id = giver and key = 'delivery')
    and exists (select 1 from public.holders where id = receiver and person_id = private.current_person())
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
  values (item, amount, giver, receiver, private.current_person(), btrim(coalesce(reason, '')))
  returning id into new_id;
  return new_id;
end;
$$;
comment on function public.log_movement(uuid, int, uuid, uuid, text) is
  'Adds one row to the log. Admins, or anyone with "stock.add" for new stock they have themselves.';

create or replace function public.add_item(details jsonb, holder uuid default null, amount int default null, source text default 'start')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id   uuid;
  origin   uuid;
  category text := details ->> 'category_key';
  new_name text := btrim(details ->> 'new_category');
begin
  -- A new spool is how filament gets added, so "stock.add" covers a spool they have themselves.
  -- Other new items change the shared list, so they need "stock.manage".
  if not private.has_permission('stock.manage') and not (
    private.has_permission('stock.add')
    and coalesce(new_name, '') = '' and coalesce(amount, 0) > 0
    and exists (select 1 from public.categories where key = category and unit = 'grams')
    and exists (select 1 from public.holders where id = holder and person_id = private.current_person())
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
comment on function public.add_item(jsonb, uuid, int, text) is
  'Adds an item and its first stock together. Admins, or anyone with "stock.add" for a spool they have themselves.';
