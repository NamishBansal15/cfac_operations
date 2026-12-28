-- Stage 3: handing things over. A hand-over is ordinary movements with a person on both sides.

alter table public.movements add column request_id uuid;
comment on column public.movements.request_id is
  'Shared by everything saved in one hand-over, so pressing Save twice can''t log it twice.';
create unique index movements_request on public.movements (request_id, item_id) where request_id is not null;

-- As before, plus: nothing new goes to someone who has been deactivated. Fixing their count and
-- undoing a mistake are still allowed.
create or replace function private.check_movement() returns trigger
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
  if new.reverses is null and giver.key is distinct from 'correction' and receiver.person_id is not null then
    -- "for share" makes a deactivation happening right now wait until this is saved, or the reverse.
    perform 1 from public.people where id = receiver.person_id and active for share;
    if not found then raise exception 'NOT_ACTIVE'; end if;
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

-- things is a list like [{"item": "<id>", "quantity": 5}]. Filament always moves as a whole spool,
-- with whatever is left on it, so its quantity is ignored.
create function public.hand_over(request uuid, giver uuid, receiver uuid, things jsonb, reason text default '')
returns int
language plpgsql security definer set search_path = '' as $$
declare
  me      uuid := private.current_person();
  manager boolean := private.has_permission('stock.manage');
  f       public.holders;
  t       public.holders;
  thing   record;
  held    bigint;
  saved   int := 0;
begin
  select * into f from public.holders where id = giver and kind <> 'outside';
  select * into t from public.holders where id = receiver and kind <> 'outside';
  if me is null then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
  if f.id is null or t.id is null or f.id = t.id then raise exception 'BAD_MOVE'; end if;
  if not manager then
    if me is distinct from f.person_id and me is distinct from t.person_id then
      raise exception 'NOT_ALLOWED' using errcode = '42501';
    end if;
    -- Sorting out what someone left behind is an admin's job.
    if exists (select 1 from public.people where id = f.person_id and not active) then
      raise exception 'NOT_ALLOWED' using errcode = '42501';
    end if;
  end if;
  if request is null or jsonb_typeof(things) is distinct from 'array'
     or jsonb_array_length(things) not between 1 and 200 then
    raise exception 'BAD_MOVE';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('request:' || request::text, 0));
  if exists (select 1 from public.movements where request_id = request) then
    -- The same hand-over again means the first answer got lost. Anything else is a different one.
    if exists (
      select 1
      from (select * from public.movements where request_id = request) m
      full join (select (x ->> 'item')::uuid as item, (x ->> 'quantity')::int as quantity
                 from jsonb_array_elements(things) x) w on w.item = m.item_id
      left join public.items i on i.id = m.item_id
      left join public.categories c on c.key = i.category_key
      where m.id is null or w.item is null or m.logged_by <> me
         or m.from_holder <> giver or m.to_holder <> receiver
         or (c.unit <> 'grams' and m.quantity is distinct from w.quantity)
    ) then
      raise exception 'ALREADY_SAVED';
    end if;
    return 0;
  end if;

  -- Always in the same order, so two hand-overs of the same items can't block each other.
  for thing in
    select (x ->> 'item')::uuid as item, (x ->> 'quantity')::int as quantity, i.name, c.unit
    from jsonb_array_elements(things) x
    left join public.items i on i.id = (x ->> 'item')::uuid
    left join public.categories c on c.key = i.category_key
    order by 1
  loop
    if thing.name is null then raise exception 'BAD_MOVE'; end if;
    perform private.lock_item(thing.item);
    held := private.count_held(thing.item, giver);
    if thing.unit = 'grams' then thing.quantity := greatest(held, 1); end if;
    if held < thing.quantity then
      raise exception 'NOT_ENOUGH' using detail = held::text, hint = thing.name;
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (thing.item, thing.quantity, giver, receiver, me, btrim(coalesce(reason, '')), request);
    saved := saved + 1;
  end loop;
  return saved;
end;
$$;
comment on function public.hand_over(uuid, uuid, uuid, jsonb, text) is
  'Moves things between two people, all or nothing. A volunteer must be one of the two.';
revoke execute on function public.hand_over(uuid, uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.hand_over(uuid, uuid, uuid, jsonb, text) to authenticated;
