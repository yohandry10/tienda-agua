begin;

create schema if not exists sales_private;
revoke all on schema sales_private from public;
grant usage on schema sales_private to authenticated;

create type public.staff_role as enum ('admin', 'operator');
create type public.sales_channel as enum ('whatsapp', 'phone', 'web', 'store', 'other');
create type public.sales_payment as enum ('cash', 'yape', 'plin', 'transfer', 'other', 'unspecified');
create type public.summary_mode as enum ('additional', 'target');

create table public.profiles (
  id uuid primary key references auth.users(id),
  name text not null check (length(trim(name)) between 1 and 100),
  role public.staff_role not null,
  active boolean not null default true
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 100),
  price_cents integer check (price_cents between 0 and 99999999),
  is_jug boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null,
  day date generated always as ((occurred_at at time zone 'America/Lima')::date) stored,
  channel public.sales_channel not null,
  payment public.sales_payment not null,
  customer text check (length(customer) <= 100),
  district text check (length(district) <= 80),
  notes text check (length(notes) <= 500),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text
);

create table public.sale_items (
  sale_id uuid not null references public.sales(id),
  product_id uuid not null references public.products(id),
  product_name text not null,
  is_jug boolean not null,
  quantity integer not null check (quantity between 1 and 10000),
  unit_cents integer not null check (unit_cents between 0 and 99999999),
  primary key (sale_id, product_id)
);

create table public.daily_sales_adjustments (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  channel public.sales_channel not null,
  mode public.summary_mode not null,
  orders integer not null check (orders between 0 and 1000000),
  jugs integer not null check (jugs between 0 and 1000000),
  amount_cents bigint not null check (amount_cents between 0 and 9999999999999),
  notes text check (length(notes) <= 500),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (day, channel)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references public.profiles(id),
  entity text not null,
  entity_id uuid not null,
  action text not null,
  before_data jsonb,
  after_data jsonb,
  occurred_at timestamptz not null default now()
);

create table sales_private.requests (
  id uuid primary key,
  actor uuid not null,
  action text not null,
  payload jsonb not null,
  result uuid not null
);
alter table sales_private.requests enable row level security;

create index sales_day_channel_idx on public.sales(day, channel);
create index sales_author_idx on public.sales(created_by);
create index sale_items_product_idx on public.sale_items(product_id);
create index audit_entity_idx on public.audit_logs(entity_id, occurred_at);

create function sales_private.role() returns public.staff_role
language sql stable security definer set search_path = ''
as $$ select p.role from public.profiles p where p.id = auth.uid() and p.active $$;

revoke execute on function sales_private.role() from public;
grant execute on function sales_private.role() to authenticated;

alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.daily_sales_adjustments enable row level security;
alter table public.audit_logs enable row level security;

create policy profiles_read on public.profiles for select to authenticated
  using ((select sales_private.role()) is not null);
create policy products_read on public.products for select to authenticated
  using ((select sales_private.role()) is not null);
create policy sales_read on public.sales for select to authenticated
  using ((select sales_private.role()) is not null and (voided_at is null or (select sales_private.role()) = 'admin'));
create policy items_read on public.sale_items for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id));
create policy daily_read on public.daily_sales_adjustments for select to authenticated
  using ((select sales_private.role()) is not null);
create policy audit_read on public.audit_logs for select to authenticated
  using ((select sales_private.role()) = 'admin');

revoke all on public.profiles, public.products, public.sales, public.sale_items,
  public.daily_sales_adjustments, public.audit_logs from public, anon, authenticated;
grant select on public.profiles, public.products, public.sales, public.sale_items,
  public.daily_sales_adjustments, public.audit_logs to authenticated;

create view public.ledger with (security_invoker = true) as
with individual as (
  select s.*, i.items, i.amount_cents, i.jugs
  from public.sales s
  cross join lateral (
    select jsonb_agg(to_jsonb(si) - 'sale_id' order by si.product_name) as items,
      sum(si.quantity::bigint * si.unit_cents) as amount_cents,
      coalesce(sum(si.quantity) filter (where si.is_jug), 0) as jugs
    from public.sale_items si where si.sale_id = s.id
  ) i
), counted as (
  select day, channel, count(*) as orders, sum(jugs) as jugs, sum(amount_cents) as amount_cents
  from individual where voided_at is null group by day, channel
)
select id, 'sale'::text as kind, day, channel, occurred_at, payment, customer, district,
  notes, created_by, updated_at, voided_at, void_reason, items, 1::bigint as orders, jugs, amount_cents,
  null::public.summary_mode as mode, null::bigint as entered_orders, null::bigint as entered_jugs,
  null::bigint as entered_cents, false as discrepancy
from individual
union all
select d.id, 'summary', d.day, d.channel, null, null, null, null, d.notes, d.created_by, d.updated_at, null, null, '[]',
  case when d.mode = 'target' then greatest(0, d.orders - coalesce(c.orders, 0)) else d.orders end,
  case when d.mode = 'target' then greatest(0, d.jugs - coalesce(c.jugs, 0)) else d.jugs end,
  case when d.mode = 'target' then greatest(0, d.amount_cents - coalesce(c.amount_cents, 0)) else d.amount_cents end,
  d.mode, d.orders, d.jugs, d.amount_cents,
  d.mode = 'target' and (d.orders < coalesce(c.orders, 0) or d.jugs < coalesce(c.jugs, 0) or d.amount_cents < coalesce(c.amount_cents, 0))
from public.daily_sales_adjustments d left join counted c using (day, channel);

revoke all on public.ledger from public, anon, authenticated;
grant select on public.ledger to authenticated;

create function sales_private.lock_day(p_day date, p_channel public.sales_channel) returns void
language sql set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended('vaiyo day ' || p_day || ' ' || p_channel, 0)) $$;

create function sales_private.sale_snapshot(p_id uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select to_jsonb(s) || jsonb_build_object('items', coalesce(
    (select jsonb_agg(to_jsonb(i) order by i.product_id) from public.sale_items i where i.sale_id = s.id), '[]'::jsonb))
  from public.sales s where s.id = p_id
$$;

create function public.change_ledger(p_request uuid, p_action text, p_data jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_role public.staff_role := sales_private.role();
  existing sales_private.requests;
  target uuid := nullif(p_data->>'id', '')::uuid;
  expected timestamptz := nullif(p_data->>'version', '')::timestamptz;
  chosen_day date;
  chosen_channel public.sales_channel;
  chosen_mode public.summary_mode;
  chosen_time timestamptz;
  sale public.sales;
  adjustment public.daily_sales_adjustments;
  product public.products;
  item jsonb;
  product_ids uuid[] := '{}';
  entries jsonb := '[]';
  cents integer;
  new_qty integer;
  new_orders integer;
  new_jugs integer;
  new_cents bigint;
  total_orders bigint;
  total_jugs bigint;
  total_cents bigint;
  before_data jsonb;
  after_data jsonb;
  entity text;
  reason text;
begin
  if actor_role is null then raise exception 'Acceso no autorizado' using errcode = '42501'; end if;
  if p_request is null or jsonb_typeof(p_data) is distinct from 'object' then
    raise exception 'Solicitud inválida';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into existing from sales_private.requests where id = p_request;
  if found then
    if existing.actor <> actor or existing.action <> p_action or existing.payload <> p_data then
      raise exception 'Esta solicitud ya se utilizó con otros datos';
    end if;
    return existing.result;
  end if;

  if p_action in ('sale', 'void') then
    entity := 'sale';
    if target is not null then
      if actor_role <> 'admin' then raise exception 'Solo el administrador puede corregir ventas' using errcode = '42501'; end if;
      select * into sale from public.sales where id = target for update;
      if not found or sale.voided_at is not null or sale.updated_at is distinct from expected then
        raise exception 'La venta cambió. Vuelve a abrirla antes de intentar otra vez';
      end if;
      before_data := sales_private.sale_snapshot(target);
    end if;

    if p_action = 'void' then
      reason := trim(p_data->>'reason');
      if target is null or reason is null or length(reason) not between 1 and 250 then
        raise exception 'Escribe el motivo de anulación';
      end if;
      perform sales_private.lock_day(sale.day, sale.channel);
      update public.sales set voided_at = clock_timestamp(), void_reason = reason,
        updated_at = clock_timestamp() where id = target;
    else
      chosen_day := (p_data->>'day')::date;
      chosen_channel := (p_data->>'channel')::public.sales_channel;
      if chosen_day is null or chosen_channel is null
          or chosen_day > (now() at time zone 'America/Lima')::date
          or chosen_day < date '2000-01-01'
          or coalesce(p_data->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'Verifica la fecha y la hora';
      end if;
      chosen_time := (chosen_day + (p_data->>'time')::time) at time zone 'America/Lima';
      if jsonb_typeof(p_data->'items') is distinct from 'array' then raise exception 'Agrega un producto'; end if;
      if jsonb_array_length(p_data->'items') not between 1 and 30 then raise exception 'Agrega entre 1 y 30 productos'; end if;
      if target is not null and (sale.day, sale.channel) < (chosen_day, chosen_channel) then
        perform sales_private.lock_day(sale.day, sale.channel);
      end if;
      perform sales_private.lock_day(chosen_day, chosen_channel);
      if target is not null and (sale.day, sale.channel) > (chosen_day, chosen_channel) then
        perform sales_private.lock_day(sale.day, sale.channel);
      end if;

      for item in select value from jsonb_array_elements(p_data->'items') loop
        select * into product from public.products where id = (item->>'product_id')::uuid;
        if not found then raise exception 'El producto no existe'; end if;
        if product.id = any(product_ids) then raise exception 'Agrupa las unidades del mismo producto'; end if;
        product_ids := array_append(product_ids, product.id);
        new_qty := (item->>'quantity')::integer;
        if new_qty is null or new_qty not between 1 and 10000 then raise exception 'Verifica la cantidad'; end if;
        cents := null;
        if target is not null then
          select unit_cents, product_name, is_jug into cents, product.name, product.is_jug
          from public.sale_items where sale_id = target and product_id = product.id;
          if not found then
            select * into product from public.products where id = (item->>'product_id')::uuid;
          end if;
        end if;
        if cents is null and not product.active then raise exception 'El producto está inactivo'; end if;
        cents := coalesce(cents, product.price_cents);
        if actor_role = 'admin' then cents := coalesce((item->>'unit_cents')::integer, cents); end if;
        if cents is null or cents not between 0 and 99999999 then raise exception 'Configura el precio del producto'; end if;
        if actor_role = 'operator' and (item->>'unit_cents')::integer is distinct from cents then
          raise exception 'El precio cambió. Actualiza el panel y vuelve a revisar el total';
        end if;
        entries := entries || jsonb_build_array(jsonb_build_object('product_id', product.id, 'product_name', product.name,
          'is_jug', product.is_jug, 'quantity', new_qty, 'unit_cents', cents));
      end loop;

      if target is null then
        insert into public.sales(occurred_at, channel, payment, customer, district, notes, created_by)
        values (chosen_time, chosen_channel, coalesce((p_data->>'payment')::public.sales_payment, 'unspecified'),
          nullif(trim(p_data->>'customer'), ''), nullif(trim(p_data->>'district'), ''), nullif(trim(p_data->>'notes'), ''), actor)
        returning id into target;
      else
        update public.sales set occurred_at = chosen_time, channel = chosen_channel,
          payment = coalesce((p_data->>'payment')::public.sales_payment, 'unspecified'),
          customer = nullif(trim(p_data->>'customer'), ''), district = nullif(trim(p_data->>'district'), ''),
          notes = nullif(trim(p_data->>'notes'), ''), updated_at = clock_timestamp() where id = target;
        delete from public.sale_items where sale_id = target;
      end if;
      insert into public.sale_items
        select target, i.product_id, i.product_name, i.is_jug, i.quantity, i.unit_cents
        from jsonb_to_recordset(entries) as i(product_id uuid, product_name text, is_jug boolean, quantity integer, unit_cents integer);
    end if;
    after_data := sales_private.sale_snapshot(target);

  elsif p_action = 'summary' then
    entity := 'summary';
    chosen_day := (p_data->>'day')::date;
    chosen_channel := (p_data->>'channel')::public.sales_channel;
    chosen_mode := (p_data->>'mode')::public.summary_mode;
    new_orders := (p_data->>'orders')::integer;
    new_jugs := (p_data->>'jugs')::integer;
    new_cents := (p_data->>'amount_cents')::bigint;
    if chosen_day is null or chosen_channel is null or chosen_mode is null
        or chosen_day > (now() at time zone 'America/Lima')::date or chosen_day < date '2000-01-01' then
      raise exception 'Verifica la fecha, el canal y el tipo de resumen';
    end if;
    perform sales_private.lock_day(chosen_day, chosen_channel);
    select * into adjustment from public.daily_sales_adjustments
      where day = chosen_day and channel = chosen_channel for update;
    if found then
      if actor_role <> 'admin' then raise exception 'Solo el administrador puede corregir el resumen' using errcode = '42501'; end if;
      if adjustment.id is distinct from target or adjustment.updated_at is distinct from expected then
        raise exception 'El resumen cambió. Vuelve a abrirlo antes de intentar otra vez';
      end if;
      before_data := to_jsonb(adjustment);
    elsif target is not null then
      raise exception 'El resumen ya no está disponible';
    end if;
    if chosen_mode = 'target' then
      select count(*), coalesce(sum(l.jugs), 0), coalesce(sum(l.amount_cents), 0)
        into total_orders, total_jugs, total_cents
        from public.ledger l where l.kind = 'sale' and l.day = chosen_day and l.channel = chosen_channel and l.voided_at is null;
      if new_orders < total_orders or new_jugs < total_jugs or new_cents < total_cents then
        raise exception 'El total del día es menor que las ventas individuales registradas';
      end if;
    end if;
    if target is null then
      insert into public.daily_sales_adjustments(day, channel, mode, orders, jugs, amount_cents, notes, created_by)
      values (chosen_day, chosen_channel, chosen_mode, new_orders, new_jugs, new_cents, nullif(trim(p_data->>'notes'), ''), actor)
      returning * into adjustment;
    else
      update public.daily_sales_adjustments set mode = chosen_mode, orders = new_orders, jugs = new_jugs,
        amount_cents = new_cents, notes = nullif(trim(p_data->>'notes'), ''), updated_at = clock_timestamp()
        where id = target returning * into adjustment;
    end if;
    target := adjustment.id;
    after_data := to_jsonb(adjustment);

  elsif p_action = 'product' then
    entity := 'product';
    if actor_role <> 'admin' then raise exception 'Solo el administrador puede configurar productos' using errcode = '42501'; end if;
    if target is null then
      insert into public.products(name, price_cents, is_jug, active)
      values (trim(p_data->>'name'), (p_data->>'price_cents')::integer,
        coalesce((p_data->>'is_jug')::boolean, false), coalesce((p_data->>'active')::boolean, true)) returning * into product;
    else
      select * into product from public.products where id = target for update;
      if not found or product.updated_at is distinct from expected then raise exception 'El producto cambió. Actualiza la lista'; end if;
      before_data := to_jsonb(product);
      update public.products set name = trim(p_data->>'name'), price_cents = (p_data->>'price_cents')::integer,
        is_jug = (p_data->>'is_jug')::boolean, active = (p_data->>'active')::boolean, updated_at = clock_timestamp()
        where id = target returning * into product;
    end if;
    target := product.id;
    after_data := to_jsonb(product);
  else
    raise exception 'Acción inválida';
  end if;

  insert into public.audit_logs(actor, entity, entity_id, action, before_data, after_data)
    values (actor, entity, target, p_action, before_data, after_data);
  insert into sales_private.requests values (p_request, actor, p_action, p_data, target);
  return target;
end;
$$;

revoke execute on function public.change_ledger(uuid,text,jsonb) from public, anon;
grant execute on function public.change_ledger(uuid,text,jsonb) to authenticated;

create function public.set_staff(p_email text, p_name text, p_role public.staff_role, p_active boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  person uuid;
  before_profile jsonb;
  saved public.profiles;
begin
  if sales_private.role() is distinct from 'admin' then
    raise exception 'Solo el administrador puede gestionar usuarios' using errcode = '42501';
  end if;
  select id into person from auth.users where lower(email) = lower(trim(p_email));
  if person is null then raise exception 'Crea primero el usuario en Supabase Auth'; end if;
  if person = actor and (p_role is distinct from 'admin' or p_active is distinct from true) then
    raise exception 'Conserva el acceso de tu propia cuenta';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('vaiyo users', 0));
  select to_jsonb(p) into before_profile from public.profiles p where p.id = person;
  insert into public.profiles(id, name, role, active) values (person, trim(p_name), p_role, p_active)
    on conflict (id) do update set name = excluded.name, role = excluded.role, active = excluded.active
    returning * into saved;
  insert into public.audit_logs(actor, entity, entity_id, action, before_data, after_data)
    values(actor, 'staff', person, 'staff', before_profile, to_jsonb(saved));
  return person;
end;
$$;

revoke execute on function public.set_staff(text,text,public.staff_role,boolean) from public, anon;
grant execute on function public.set_staff(text,text,public.staff_role,boolean) to authenticated;

insert into public.products(name, is_jug) values
  ('Bidón de 20 L', true), ('Caja de 20 L', false), ('Botella de 500 ml', false), ('Pack de 15 botellas', false);

commit;
