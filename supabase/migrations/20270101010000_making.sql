-- Stage 5: printing, assembling, and what goes wrong.
--
-- Everything still ends up as rows in the log. A "batch" ties together the rows saved in one go,
-- such as a flower, a bud and a switch going out and a finished clicker coming in.

insert into public.holders (kind, key, name, can_give, can_receive) values
  ('outside', 'assembled', 'Assembled', true, true),
  ('outside', 'wasted', 'Failed or wasted', false, true);
update public.holders set can_receive = true where key = 'printed'; -- Filament goes in, parts come out.

------------------------------------------------------------------- tables

create table public.recipe_parts (
  type_key     text not null references public.product_types (key),
  category_key text not null references public.categories (key),
  quantity     int  not null default 1 check (quantity between 1 and 100),
  primary key (type_key, category_key)
);
comment on table public.recipe_parts is 'What goes into one finished clicker or spinner.';
insert into public.recipe_parts (type_key, category_key) values
  ('clicker', 'flowers'), ('clicker', 'buds'), ('clicker', 'switches'), ('spinner', 'flowers'), ('spinner', 'buds');

create table public.part_sizes (
  category_key text not null references public.categories (key),
  type_key     text not null references public.product_types (key),
  grams        numeric(6, 2) check (grams > 0),
  minutes      numeric(6, 1) check (minutes > 0),
  primary key (category_key, type_key)
);
comment on table public.part_sizes is 'Filament and print time for one part. Empty until an admin fills it in.';
insert into public.part_sizes (category_key, type_key) values
  ('flowers', 'clicker'), ('buds', 'clicker'), ('flowers', 'spinner'), ('buds', 'spinner');

create table public.batches (
  id        uuid primary key,
  kind      text not null check (kind in ('printed', 'assembled', 'problem')),
  holder_id uuid not null references public.holders (id),
  logged_by uuid not null references public.people (id),
  logged_at timestamptz not null default now(),
  reason    text check (reason in ('print', 'broken')),
  note      text not null default '' check (char_length(note) <= 200),
  photo     text unique,
  details   jsonb not null,
  check ((kind = 'problem') = (photo is not null)),
  check ((kind = 'problem') = (reason is not null))
);
comment on table public.batches is
  'One save of printing, assembling or a problem. Its ID is the request_id of its rows in the log.';
comment on column public.batches.details is 'Exactly what was sent, so pressing Save twice can be told apart from a new entry.';
create index batches_problems on public.batches (logged_at desc) where kind = 'problem';

create table public.weighings (
  id          bigint generated always as identity primary key,
  item_id     uuid   not null references public.items (id),
  holder_id   uuid   not null references public.holders (id),
  expected    int    not null,
  counted     int    not null,
  movement_id bigint unique references public.movements (id),
  logged_by   uuid   not null references public.people (id),
  logged_at   timestamptz not null default now()
);
comment on table public.weighings is 'Each time a spool was weighed: what the log expected, and what was really there.';
create index weighings_when on public.weighings (logged_at desc);

create trigger log_is_permanent before update or delete on public.weighings
  for each row execute function private.log_is_permanent();
create trigger log_is_permanent before update or delete on public.batches
  for each row execute function private.log_is_permanent();

------------------------------------------------------------------- what the app reads

create or replace view public.history with (security_invoker = true) as
  select m.id, m.logged_at, m.quantity, m.note, m.reverses, m.logged_by,
         exists (select 1 from public.movements r where r.reverses = m.id) as reversed,
         m.item_id, i.name as item_name, i.theme, i.type_key, i.category_key, c.unit,
         m.from_holder, f.name as from_name, m.to_holder, t.name as to_name, p.name as logged_by_name,
         concat_ws(' ', i.name, i.theme, i.type_key, c.name, i.brand, i.material, i.color,
                   f.name, t.name, p.name, m.note) as search_text,
         b.kind as batch, b.photo
  from public.movements m
  join public.items i on i.id = m.item_id
  join public.categories c on c.key = i.category_key
  join public.holder_list f on f.id = m.from_holder
  join public.holder_list t on t.id = m.to_holder
  join public.people p on p.id = m.logged_by
  left join public.batches b on b.id = m.request_id;

create view public.weigh_ins with (security_invoker = true) as
  select w.id, w.logged_at, w.expected, w.counted, w.expected - w.counted as missing,
         w.item_id, i.name as item_name, h.name as holder_name, p.name as logged_by_name
  from public.weighings w
  join public.items i on i.id = w.item_id
  join public.holder_list h on h.id = w.holder_id
  join public.people p on p.id = w.logged_by
  where not exists (select 1 from public.movements r where r.reverses = w.movement_id);
comment on view public.weigh_ins is 'Weighings that weren''t undone, with how much was missing.';

------------------------------------------------------------------- helpers

-- Volunteers log what they do themselves. Admins can log for anyone.
create function private.check_maker(holder uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission('stock.manage') and not (
    private.has_permission('stock.add')
    and exists (select 1 from public.holders where id = holder and person_id = private.current_person())
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.holders where id = holder and kind <> 'outside') then
    raise exception 'BAD_MOVE';
  end if;
end;
$$;

-- False means this exact batch is already saved, because the first answer got lost on the way.
create function private.start_batch(request uuid, new_kind text, holder uuid, sent jsonb, words text, why text default null, picture text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if request is null then raise exception 'BAD_MOVE'; end if;
  insert into public.batches (id, kind, holder_id, logged_by, details, note, reason, photo)
  values (request, new_kind, holder, private.current_person(), sent, btrim(coalesce(words, '')), why, picture)
  on conflict (id) do nothing;
  if found then return true; end if;
  if not exists (
    select 1 from public.batches
    where id = request and kind = new_kind and holder_id = holder and logged_by = private.current_person() and details = sent
  ) then
    raise exception 'ALREADY_SAVED';
  end if;
  return false;
end;
$$;

------------------------------------------------------------------- printing

-- prints is a list like
--   [{"things": [{"item": "<id>", "quantity": 5}], "spools": ["<id>"], "own": false}]
-- Each entry is what came off one filament. A second spool is used once the first runs out.
create function public.log_prints(request uuid, holder uuid, prints jsonb, reason text default '')
returns int
language plpgsql security definer set search_path = '' as $$
declare
  me      uuid := private.current_person();
  printed uuid := (select id from public.holders where key = 'printed');
  job     jsonb;
  thing   record;
  spool   uuid;
  need    int;
  weight  numeric;
  known   boolean;
  own     boolean;
  take    int;
  used    jsonb := '{}';
  words   text := btrim(coalesce(reason, ''));
  saved   int := 0;
begin
  perform private.check_maker(holder);
  if jsonb_typeof(prints) is distinct from 'array' or jsonb_array_length(prints) not between 1 and 100 then
    raise exception 'BAD_MOVE';
  end if;
  if not private.start_batch(request, 'printed', holder, prints, words) then return 0; end if;

  -- Always in the same order, so two saves can't block each other.
  perform private.lock_item(id) from (
    select (t ->> 'item')::uuid as id from jsonb_array_elements(prints) p, jsonb_array_elements(p -> 'things') t
    union select s::uuid from jsonb_array_elements(prints) p, jsonb_array_elements_text(coalesce(p -> 'spools', '[]')) s
    order by 1
  ) every;

  for job in select value from jsonb_array_elements(prints) loop
    own := coalesce((job ->> 'own')::boolean, false);
    weight := 0;
    known := false;
    for thing in
      select (t ->> 'item')::uuid as item, (t ->> 'quantity')::int as quantity, c.printed, s.grams
      from jsonb_array_elements(job -> 'things') t
      left join public.items i on i.id = (t ->> 'item')::uuid and i.active
      left join public.categories c on c.key = i.category_key
      left join public.part_sizes s on s.category_key = i.category_key and s.type_key = i.type_key
    loop
      if thing.printed is distinct from true then raise exception 'BAD_MOVE'; end if;
      insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
      values (thing.item, thing.quantity, printed, holder, me,
              left(concat_ws(': ', case when own then 'Own filament' end, nullif(words, '')), 200), request);
      saved := saved + 1;
      if thing.grams is not null then
        weight := weight + thing.grams * thing.quantity;
        known := true;
      end if;
    end loop;

    if known and not own then
      need := greatest(round(weight), 1);
      if jsonb_array_length(coalesce(job -> 'spools', '[]')) = 0 then raise exception 'SPOOL_NEEDED'; end if;
      for spool in select distinct_id::uuid from jsonb_array_elements_text(job -> 'spools') as distinct_id loop
        if not exists (select 1 from public.items i join public.categories c on c.key = i.category_key
                       where i.id = spool and c.unit = 'grams') then
          raise exception 'BAD_MOVE';
        end if;
        take := least(need, private.count_held(spool, holder) - coalesce((used ->> spool::text)::int, 0));
        if take > 0 then
          used := used || jsonb_build_object(spool::text, coalesce((used ->> spool::text)::int, 0) + take);
          need := need - take;
        end if;
      end loop;
      if need > 0 then raise exception 'SPOOL_SHORT' using detail = need::text; end if;
    end if;
  end loop;
  if saved = 0 then raise exception 'BAD_MOVE'; end if;

  insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
  select key::uuid, value::int, holder, printed, me, words, request from jsonb_each_text(used);
  return saved;
end;
$$;
comment on function public.log_prints(uuid, uuid, jsonb, text) is
  'Adds printed parts and takes their filament off the spools, all or nothing.';

------------------------------------------------------------------- assembling

create function public.assemble(request uuid, holder uuid, parts uuid[], amount int, reason text default '')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me       uuid := private.current_person();
  bench    uuid := (select id from public.holders where key = 'assembled');
  words    text := btrim(coalesce(reason, ''));
  made     text;
  flower   public.items;
  bud      public.items;
  switch   public.items;
  finished uuid;
  part     record;
begin
  perform private.check_maker(holder);
  if amount is null or amount not between 1 and 100000 then raise exception 'BAD_MOVE'; end if;
  if not private.start_batch(request, 'assembled', holder, jsonb_build_object('parts', to_jsonb(parts), 'amount', amount), words) then
    return null;
  end if;

  select * into flower from public.items where id = any (parts) and category_key = 'flowers' and active;
  select * into bud    from public.items where id = any (parts) and category_key = 'buds' and active;
  select * into switch from public.items where id = any (parts) and category_key = 'switches' and active;
  made := flower.type_key;
  -- Exactly what the recipe asks for, and nothing from the other type.
  if made is null or (
    select array_agg(i.category_key order by i.category_key) from unnest(parts) p left join public.items i on i.id = p and i.active
    where coalesce(i.type_key, made) = made
  ) is distinct from (
    select array_agg(category_key order by category_key) from public.recipe_parts where type_key = made
  ) or cardinality(parts) <> (select count(*) from public.recipe_parts where type_key = made) then
    raise exception 'BAD_MOVE';
  end if;

  -- The first of a new color mix gets its own item.
  insert into public.items (category_key, type_key, name, theme, color, swatch, bud_color, bud_swatch, switch_color)
  select 'finished', made, flower.color, flower.theme, flower.color, flower.swatch, bud.color, bud.swatch, coalesce(switch.color, '')
  where not exists (
    select 1 from public.items where category_key = 'finished' and active and type_key = made and lower(theme) = lower(flower.theme)
      and lower(color) = lower(flower.color) and lower(bud_color) = lower(bud.color) and lower(switch_color) = lower(coalesce(switch.color, ''))
  )
  on conflict do nothing;
  select id into finished from public.items
  where category_key = 'finished' and active and type_key = made and lower(theme) = lower(flower.theme)
    and lower(color) = lower(flower.color) and lower(bud_color) = lower(bud.color) and lower(switch_color) = lower(coalesce(switch.color, ''))
  order by created_at, id limit 1;

  perform private.lock_item(id) from (select unnest(parts || finished) as id order by 1) every;
  for part in
    select i.id, i.name, r.quantity * amount as needed
    from public.items i join public.recipe_parts r on r.type_key = made and r.category_key = i.category_key
    where i.id = any (parts) order by i.id
  loop
    if private.count_held(part.id, holder) < part.needed then
      raise exception 'NOT_ENOUGH' using detail = private.count_held(part.id, holder)::text, hint = part.name;
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (part.id, part.needed, holder, bench, me, words, request);
  end loop;
  insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
  values (finished, amount, bench, holder, me, words, request);
  return finished;
end;
$$;
comment on function public.assemble(uuid, uuid, uuid[], int, text) is
  'Uses up parts and adds the finished clickers or spinners, all or nothing.';

------------------------------------------------------------------- problems, with a photo

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proof', 'proof', false, 2097152, array['image/jpeg']);
-- Each person has a folder named after their login. Photos can't be replaced or deleted from the app.
create policy "Members add their own proof" on storage.objects for insert to authenticated
  with check (bucket_id = 'proof' and (storage.foldername(name))[1] = (select auth.uid())::text
              and (select private.has_permission('stock.add')));
create policy "Members see their own proof, and admins see all" on storage.objects for select to authenticated
  using (bucket_id = 'proof' and (select private.is_active_member())
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.has_permission('stock.manage'))));

-- why is "print" for wasted filament, or "broken" for stuck or broken pieces.
create function public.log_problem(request uuid, holder uuid, why text, things jsonb, picture text, reason text default '')
returns int
language plpgsql security definer set search_path = '' as $$
declare
  me    uuid := private.current_person();
  gone  uuid := (select id from public.holders where key = case why when 'print' then 'wasted' else 'lost' end);
  thing record;
  saved int := 0;
begin
  perform private.check_maker(holder);
  if why is null or why not in ('print', 'broken') or jsonb_typeof(things) is distinct from 'array'
     or jsonb_array_length(things) not between 1 and 200 then
    raise exception 'BAD_MOVE';
  end if;
  if not exists (
    select 1 from storage.objects where bucket_id = 'proof' and name = picture and (storage.foldername(name))[1] = auth.uid()::text
  ) then
    raise exception 'PHOTO_NEEDED';
  end if;
  if not private.start_batch(request, 'problem', holder, things, reason, why, picture) then return 0; end if;
  for thing in
    select (t ->> 'item')::uuid as item, (t ->> 'quantity')::int as quantity, i.name, c.unit
    from jsonb_array_elements(things) t
    left join public.items i on i.id = (t ->> 'item')::uuid
    left join public.categories c on c.key = i.category_key
    order by 1
  loop
    if thing.unit is null or (thing.unit = 'grams') <> (why = 'print') then raise exception 'BAD_MOVE'; end if;
    perform private.lock_item(thing.item);
    if private.count_held(thing.item, holder) < thing.quantity then
      raise exception 'NOT_ENOUGH' using detail = private.count_held(thing.item, holder)::text, hint = thing.name;
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (thing.item, thing.quantity, holder, gone, me, btrim(coalesce(reason, '')), request);
    saved := saved + 1;
  end loop;
  return saved;
end;
$$;
comment on function public.log_problem(uuid, uuid, text, jsonb, text, text) is
  'Takes failed prints or broken pieces out of stock. Needs a photo that was just uploaded.';

------------------------------------------------------------------- undoing a whole batch

create or replace function public.reverse_movement(movement bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me     uuid := private.current_person();
  old    public.movements;
  every  public.movements;
  batch  uuid;
  new_id bigint;
begin
  select * into old from public.movements where id = movement;
  if me is null or not (private.has_permission('stock.manage') or old.logged_by is not distinct from me) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  -- Half a batch would leave the counts wrong, so everything saved together is undone together.
  select id into batch from public.batches where id = old.request_id;
  for every in
    select * from public.movements where id = old.id or (batch is not null and request_id = batch) order by item_id
  loop
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, reverses)
    values (every.item_id, every.quantity, every.to_holder, every.from_holder, me, every.id)
    returning id into new_id;
  end loop;
  return new_id;
end;
$$;
comment on function public.reverse_movement(bigint) is
  'Undoes a movement, and anything saved in the same batch, with opposite ones. Admins, or whoever logged it. Works once.';

------------------------------------------------------------------- weighing keeps what was expected

create or replace function public.set_count(item uuid, holder uuid, counted int, reason text default '')
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me      uuid := private.current_person();
  manager boolean := private.has_permission('stock.manage');
  weighed boolean;
  mine    boolean;
  held    bigint;
  other   uuid;
  full_g  int;
  logged  bigint;
begin
  if me is null then raise exception 'NOT_ALLOWED' using errcode = '42501'; end if;
  if counted is null or counted < 0 then raise exception 'BAD_COUNT'; end if;
  select c.unit = 'grams', i.full_amount into weighed, full_g
  from public.items i join public.categories c on c.key = i.category_key where i.id = item;
  select person_id is not distinct from me into mine
  from public.holders where id = holder and kind <> 'outside';
  if weighed is null or mine is null then raise exception 'BAD_MOVE'; end if;

  perform private.lock_item(item);
  held := private.count_held(item, holder);
  if not manager and not (weighed and mine and counted <= greatest(full_g, held)) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if counted = held then
    if weighed then
      insert into public.weighings (item_id, holder_id, expected, counted, logged_by) values (item, holder, held, counted, me);
    end if;
    return 0;
  end if;

  select id into other from public.holders
  where key = case when weighed and counted < held then 'used' else 'correction' end;
  if counted < held then
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
    values (item, held - counted, holder, other, me, btrim(coalesce(reason, '')))
    returning id into logged;
  else
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
    values (item, counted - held, other, holder, me, btrim(coalesce(reason, '')))
    returning id into logged;
  end if;
  if weighed then
    insert into public.weighings (item_id, holder_id, expected, counted, movement_id, logged_by)
    values (item, holder, held, counted, logged, me);
  end if;
  return counted - held;
end;
$$;
comment on function public.set_count(uuid, uuid, int, text) is
  'Logs the difference between the log and what someone counted or weighed. Weighings also keep both numbers.';

------------------------------------------------------------------- new stock is only what we didn't make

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
    -- Things we make ourselves come from printing or assembling, never from "New stock".
    and not exists (
      select 1 from public.items i join public.categories c on c.key = i.category_key
      where i.id = item and (c.printed or c.key = 'finished')
    )
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note)
  values (item, amount, giver, receiver, private.current_person(), btrim(coalesce(reason, '')))
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.log_new_stock(request uuid, source text, holder uuid, things jsonb, reason text default '')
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
  select id into origin from public.holders where key = source and key = 'delivery';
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
    select (x ->> 'item')::uuid as item, (x ->> 'quantity')::int as quantity, c.unit, c.printed, c.key as category
    from jsonb_array_elements(things) x
    left join public.items i on i.id = (x ->> 'item')::uuid and i.active
    left join public.categories c on c.key = i.category_key
    order by 1
  loop
    if thing.unit is distinct from 'pieces' or 
       (not private.has_permission('stock.manage') and (thing.printed or thing.category = 'finished')) then
      raise exception 'BAD_MOVE';
    end if;
    insert into public.movements (item_id, quantity, from_holder, to_holder, logged_by, note, request_id)
    values (thing.item, thing.quantity, origin, holder, me, btrim(coalesce(reason, '')), request);
    saved := saved + 1;
  end loop;
  return saved;
end;
$$;

------------------------------------------------------------------- who can do what

alter table public.recipe_parts enable row level security;
alter table public.part_sizes   enable row level security;
alter table public.batches      enable row level security;
alter table public.weighings    enable row level security;
revoke all on public.recipe_parts, public.part_sizes, public.batches, public.weighings, public.weigh_ins from anon, authenticated;
grant select on public.recipe_parts, public.part_sizes, public.batches, public.weighings, public.weigh_ins to authenticated;
grant update (grams, minutes) on public.part_sizes to authenticated;

-- The two rules below ask who is reading.
grant execute on function private.current_person() to authenticated;

create policy "Active members see recipes" on public.recipe_parts
  for select to authenticated using ((select private.is_active_member()));
create policy "Active members see part sizes" on public.part_sizes
  for select to authenticated using ((select private.is_active_member()));
create policy "Stock managers edit part sizes" on public.part_sizes for update to authenticated
  using ((select private.has_permission('stock.manage'))) with check ((select private.has_permission('stock.manage')));
create policy "People see their own batches, and admins see all" on public.batches for select to authenticated
  using ((select private.has_permission('stock.manage')) or logged_by = (select private.current_person()));
create policy "People see their own weighings, and admins see all" on public.weighings for select to authenticated
  using ((select private.has_permission('stock.manage')) or logged_by = (select private.current_person()));

revoke execute on function public.log_prints(uuid, uuid, jsonb, text), public.assemble(uuid, uuid, uuid[], int, text),
  public.log_problem(uuid, uuid, text, jsonb, text, text) from public, anon;
grant execute on function public.log_prints(uuid, uuid, jsonb, text), public.assemble(uuid, uuid, uuid[], int, text),
  public.log_problem(uuid, uuid, text, jsonb, text, text) to authenticated;
