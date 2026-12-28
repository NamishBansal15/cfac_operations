-- For the volunteer Home page: log several new things at once, as printed or received.

insert into public.holders (kind, key, name, can_give, can_receive) values ('outside', 'printed', 'Printed', true, false);

alter table public.categories add column printed boolean not null default false;
comment on column public.categories.printed is 'Whether the team prints these, so they show under "I printed something".';
update public.categories set printed = true where key in ('flowers', 'buds');

-- things is a list like [{"item": "<id>", "quantity": 5}]. New filament is a new spool, so it uses add_item().
create function public.log_new_stock(request uuid, source text, holder uuid, things jsonb, reason text default '')
returns int
language plpgsql security definer set search_path = '' as $$
declare
  me     uuid := private.current_person();
  origin uuid;
  thing  record;
  saved  int := 0;
begin
  if not private.has_permission('stock.manage') and not (
    private.has_permission('stock.add')
    and exists (select 1 from public.holders where id = holder and person_id = me)
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  select id into origin from public.holders where key = source and key in ('printed', 'delivery');
  if origin is null or request is null or jsonb_typeof(things) is distinct from 'array'
     or jsonb_array_length(things) not between 1 and 200 then
    raise exception 'BAD_MOVE';
  end if;

  -- Works like hand_over(): the same request again means the first answer got lost.
  perform pg_advisory_xact_lock(hashtextextended('request:' || request::text, 0));
  if exists (select 1 from public.movements where request_id = request) then
    if exists (
      select 1
      from (select * from public.movements where request_id = request) m
      full join (select (x ->> 'item')::uuid as item, (x ->> 'quantity')::int as quantity
                 from jsonb_array_elements(things) x) w on w.item = m.item_id
      where m.id is null or w.item is null or m.logged_by <> me or m.from_holder <> origin
         or m.to_holder <> holder or m.quantity is distinct from w.quantity
    ) then
      raise exception 'ALREADY_SAVED';
    end if;
    return 0;
  end if;

  for thing in
    select (x ->> 'item')::uuid as item, (x ->> 'quantity')::int as quantity, c.unit, c.printed
    from jsonb_array_elements(things) x
    left join public.items i on i.id = (x ->> 'item')::uuid and i.active
    left join public.categories c on c.key = i.category_key
    order by 1
  loop
    if thing.unit is distinct from 'pieces' or (source = 'printed' and not thing.printed) then
      raise exception 'BAD_MOVE';
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (thing.item, thing.quantity, origin, holder, me, btrim(coalesce(reason, '')), request);
    saved := saved + 1;
  end loop;
  return saved;
end;
$$;
comment on function public.log_new_stock(uuid, text, uuid, jsonb, text) is
  'Logs things someone printed or received, all or nothing. With only "stock.add", just for themselves.';
revoke execute on function public.log_new_stock(uuid, text, uuid, jsonb, text) from public, anon;
grant execute on function public.log_new_stock(uuid, text, uuid, jsonb, text) to authenticated;
