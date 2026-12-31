-- Stage 9: sales. Only people with sales.manage ever see money.

insert into public.role_permissions (role_key, permission) values ('admin', 'sales.manage');
insert into public.settings (key, value, name, sort) values
  ('price_clicker', 0, 'Usual price of a clicker, in dollars', 70),
  ('price_spinner', 0, 'Usual price of a spinner, in dollars', 80);

create table public.sales (
  id          uuid primary key references public.batches (id),
  event       text not null check (event = btrim(event) and char_length(event) between 1 and 80),
  paid_by     text not null check (paid_by in ('cash', 'hcb')),
  cents       int  not null check (cents between 0 and 10000000),
  happened_on date not null,
  undone_at   timestamptz
);
create index sales_when on public.sales (happened_on desc);
comment on table public.sales is 'Money taken, in cents. What was sold is in the log, under the same ID.';

-- things is a list like [{"item": "<id>", "quantity": 2}]. An empty list records money only.
create function public.sell(request uuid, event text, paid_by text, cents int, day date, holder uuid, things jsonb, reason text default '')
returns int
language plpgsql security definer set search_path = '' as $$
declare
  me    uuid := private.current_person();
  gone  uuid := (select id from public.holders where key = 'sold');
  thing record;
  saved int := 0;
begin
  perform private.require('sales.manage');
  if day is null or day > current_date + 1 or jsonb_typeof(things) is distinct from 'array' or jsonb_array_length(things) > 100
     or (jsonb_array_length(things) = 0 and coalesce(cents, 0) = 0)
     or not exists (select 1 from public.holders where id = holder and kind <> 'outside') then
    raise exception 'BAD_MOVE';
  end if;
  if not private.start_batch(request, 'sold', holder,
       jsonb_build_object('things', things, 'cents', cents, 'paid_by', paid_by, 'event', btrim(event)), reason) then return 0; end if;
  insert into public.sales (id, event, paid_by, cents, happened_on) values (request, btrim(event), paid_by, cents, day);
  for thing in
    select (x ->> 'item')::uuid as item, (x ->> 'quantity')::int as quantity, i.name, i.category_key
    from jsonb_array_elements(things) x left join public.items i on i.id = (x ->> 'item')::uuid order by 1
  loop
    if thing.category_key is distinct from 'finished' then raise exception 'BAD_MOVE'; end if;
    perform private.lock_item(thing.item);
    if private.count_held(thing.item, holder) < thing.quantity then
      raise exception 'NOT_ENOUGH' using detail = private.count_held(thing.item, holder)::text, hint = thing.name;
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (thing.item, thing.quantity, holder, gone, me, btrim(event), request);
    saved := saved + thing.quantity;
  end loop;
  return saved;
end;
$$;
comment on function public.sell(uuid, text, text, int, date, uuid, jsonb, text) is 'Takes sold things out of stock and records the money, all or nothing.';

create function public.undo_sale(sale uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require('sales.manage');
  perform 1 from public.sales where id = sale and undone_at is null for update;
  if not found or private.batch_undone(sale) then raise exception 'BAD_TASKS'; end if;
  update public.sales set undone_at = now() where id = sale;
  if exists (select 1 from public.movements where request_id = sale) then
    perform public.reverse_movement((select min(id) from public.movements where request_id = sale));
  end if;
end;
$$;

create view public.sale_list with (security_invoker = true) as
  select s.id, s.event, s.paid_by, s.cents, s.happened_on, b.logged_at, p.name as logged_by_name,
         (select coalesce(sum(m.quantity), 0)::int from public.movements m where m.request_id = s.id) as quantity
  from public.sales s join public.batches b on b.id = s.id join public.people p on p.id = b.logged_by
  where s.undone_at is null and not private.batch_undone(s.id);

alter table public.sales enable row level security;
revoke all on public.sales, public.sale_list from anon, authenticated;
grant select on public.sales, public.sale_list to authenticated;
create policy "Sales managers see sales" on public.sales for select to authenticated using ((select private.has_permission('sales.manage')));
revoke execute on function public.sell(uuid, text, text, int, date, uuid, jsonb, text), public.undo_sale(uuid) from public, anon, authenticated;
grant execute on function public.sell(uuid, text, text, int, date, uuid, jsonb, text), public.undo_sale(uuid) to authenticated;
