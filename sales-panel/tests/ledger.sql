begin;

insert into auth.users(id, email) values
 ('00000000-0000-4000-9000-000000000801','isolated-admin@example.invalid'),
 ('00000000-0000-4000-9000-000000000802','isolated-operator@example.invalid'),
 ('00000000-0000-4000-9000-000000000803','isolated-unassigned@example.invalid');

insert into public.profiles(id, name, role) values
 ('00000000-0000-4000-9000-000000000801','QA admin','admin'),
 ('00000000-0000-4000-9000-000000000802','QA operator','operator');

insert into public.products(id,name,price_cents,is_jug) values
 ('00000000-0000-4000-9000-000000000811','QA validación bidón',1000,true),
 ('00000000-0000-4000-9000-000000000812','QA validación botella',10,false);

set local role anon;
do $$
begin
  begin
    perform * from public.ledger;
    raise exception 'Anon pudo leer';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-9000-000000000803',true);
do $$
begin
  assert not exists (select from public.ledger), 'Un usuario sin perfil pudo leer';
  assert not exists (select from public.products), 'Un usuario sin perfil pudo leer precios';
  begin
    perform public.change_ledger(gen_random_uuid(),'sale','{}');
    raise exception 'Un usuario sin perfil pudo escribir';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-9000-000000000802',true);
do $$
declare
  request uuid := gen_random_uuid();
  first_id uuid;
  second_id uuid;
  payload jsonb := '{"day":"2026-11-29","time":"23:59","channel":"whatsapp","payment":"yape","items":[
    {"product_id":"00000000-0000-4000-9000-000000000811","quantity":10,"unit_cents":1000},
    {"product_id":"00000000-0000-4000-9000-000000000812","quantity":3,"unit_cents":10}]}';
begin
  first_id := public.change_ledger(request,'sale',payload);
  second_id := public.change_ledger(request,'sale',payload);
  assert first_id = second_id, 'Reintento no devolvió la misma venta';
  assert public.sale_receipt(request) = first_id, 'Falta comprobante autenticado de la venta';
  assert public.sale_receipt(gen_random_uuid()) is null, 'Solicitud inexistente con comprobante';
  assert (select amount_cents = 10030 and jugs = 10 and jsonb_array_length(items)=2
    and day = date '2026-11-29' and occurred_at = '2026-11-30 04:59:00+00'::timestamptz
    from public.ledger where id = first_id), 'Total, productos o zona incorrectos';
  assert (select count(*) = 1 from public.sales where day = '2026-11-29' and created_by = auth.uid()), 'Duplicado';
  begin
    perform public.change_ledger(request,'sale',payload || '{"time":"23:58"}');
    raise exception 'Reintento alterado aceptado';
  exception when raise_exception then
    assert sqlerrm like 'Esta solicitud%', sqlerrm;
  end;
  begin
    perform public.set_staff('isolated-operator@example.invalid','QA operator','admin',true);
    raise exception 'Operador elevó su rol';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set role='admin' where id=auth.uid();
    raise exception 'Operador modificó su rol directamente';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.change_ledger(gen_random_uuid(),'sale',
      jsonb_set(payload, '{items,1,product_id}', '"10000000-0000-4000-9000-000000000000"'));
    raise exception 'Venta inválida aceptada';
  exception when raise_exception then
    assert sqlerrm like 'El producto no existe%', sqlerrm;
  end;
  assert (select count(*) = 1 from public.sales where day = '2026-11-29' and created_by = auth.uid()), 'Escritura parcial';
  assert not exists (select from public.audit_logs), 'Operador pudo consultar auditoría';
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-9000-000000000801',true);
do $$
declare
  summary uuid;
  late uuid;
  sale_version timestamptz;
  first_version timestamptz;
  last_version timestamptz;
  product_version timestamptz;
  first_sale uuid;
  base jsonb := '{"day":"2026-11-29","channel":"whatsapp","mode":"target","orders":5,"jugs":25,"amount_cents":30000}';
  individual jsonb := '{"day":"2026-11-29","time":"10:00","channel":"whatsapp","items":[
       {"product_id":"00000000-0000-4000-9000-000000000811","quantity":5,"unit_cents":1000}]}';
begin
  select id into first_sale from public.sales where day='2026-11-29' and created_by='00000000-0000-4000-9000-000000000802';
  summary := public.change_ledger(gen_random_uuid(),'summary',base);
  assert (select amount_cents=19970 and occurred_at is null and items='[]' from public.ledger where id=summary), 'Ajuste inicial incorrecto';
  late := public.change_ledger(gen_random_uuid(),'sale',individual);
  assert (select amount_cents=14970 and orders=3 from public.ledger where id=summary), 'Doble contabilización posterior';
  select updated_at into sale_version from public.sales where id=late;
  perform public.change_ledger(gen_random_uuid(),'void',jsonb_build_object('id',late,'version',sale_version,'reason','QA'));
  assert (select amount_cents=19970 from public.ledger where id=summary), 'Anulación no ajustó consolidado';
  assert exists (select from public.audit_logs where entity_id=late and action='void' and before_data is not null), 'Falta auditoría de anulación';

  select updated_at into first_version from public.ledger where id=summary;
  last_version := first_version;
  perform public.change_ledger(gen_random_uuid(),'summary',base ||
    jsonb_build_object('id',summary,'version',last_version,'mode','additional','amount_cents',5000,'orders',1,'jugs',5));
  assert (select mode='additional' and amount_cents=5000 from public.ledger where id=summary), 'Cambio de modo incorrecto';
  begin
    perform public.change_ledger(gen_random_uuid(),'summary',base || jsonb_build_object('id',summary,'version',first_version));
    raise exception 'Versión anterior aceptada';
  exception when raise_exception then
    assert sqlerrm like 'El resumen cambió%', sqlerrm;
  end;
  select updated_at into last_version from public.ledger where id=summary;
  perform public.change_ledger(gen_random_uuid(),'summary',base || jsonb_build_object('id',summary,'version',last_version));
  assert (select mode='target' and amount_cents=19970 from public.ledger where id=summary), 'La corrección creó otro ajuste';

  begin
    perform public.change_ledger(gen_random_uuid(),'summary',base ||
      jsonb_build_object('id',summary,'version',(select updated_at from public.ledger where id=summary),'amount_cents',1));
    raise exception 'Total inferior aceptado';
  exception when raise_exception then
    assert sqlerrm like 'El total del día%', sqlerrm;
  end;

  perform public.change_ledger(gen_random_uuid(),'sale',jsonb_set(individual,'{items,0,quantity}','30'));
  assert (select discrepancy and amount_cents=0 from public.ledger where id=summary), 'No se señaló discrepancia';
  select updated_at into product_version from public.products where id='00000000-0000-4000-9000-000000000811';
  perform public.change_ledger(gen_random_uuid(),'product',jsonb_build_object('id','00000000-0000-4000-9000-000000000811',
    'version',product_version,'name','QA validación bidón','price_cents',2000,'is_jug',true,'active',true));
  assert (select amount_cents=10030 from public.ledger where id=first_sale), 'Cambió el precio histórico';
  select updated_at into sale_version from public.sales where id=first_sale;
  perform public.change_ledger(gen_random_uuid(),'sale',individual || jsonb_build_object('id',first_sale,'version',sale_version,
    'items','[{"product_id":"00000000-0000-4000-9000-000000000811","quantity":3}]'::jsonb));
  assert (select amount_cents=3000 and jugs=3 from public.ledger where id=first_sale), 'Corrección incorrecta';
  assert exists (select from public.audit_logs where entity_id=first_sale and action='sale' and before_data is not null), 'Falta auditoría de corrección';
end $$;

rollback;
select 'QA SQL aprobada. Registros de prueba revertidos.' as resultado;
