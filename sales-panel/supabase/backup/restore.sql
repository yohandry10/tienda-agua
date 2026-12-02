-- psql requiere la variable backup en base64. Usar únicamente en un destino vacío.
begin;
create temp table vaiyo_backup on commit drop as
  select convert_from(decode(:'backup','base64'),'UTF8')::jsonb as doc;

create temp table vaiyo_account_map on commit drop as
  select (a->>'id')::uuid as original, u.id as target
  from vaiyo_backup b cross join jsonb_array_elements(b.doc->'accounts') as a
    join auth.users u on lower(u.email) = lower(a->>'email');

do $$
begin
  if (select doc->>'format' from vaiyo_backup) is distinct from '1' then
    raise exception 'Formato de respaldo incompatible';
  end if;
  if (select jsonb_array_length(doc->'accounts') from vaiyo_backup) <> (select count(*) from vaiyo_account_map) then
    raise exception 'Recrea en Auth las cuentas autorizadas con los mismos correos';
  end if;
  if exists(select from public.sales) or exists(select from public.daily_sales_adjustments)
    or exists(select from public.profiles) or exists(select from public.audit_logs) or exists(select from sales_private.requests) then
    raise exception 'Se requiere un proyecto destino sin operación de ventas';
  end if;
end $$;

delete from public.products;
insert into public.products
  select p.* from vaiyo_backup b cross join jsonb_populate_recordset(null::public.products, b.doc->'products') p;
insert into public.profiles(id,name,role,active)
  select m.target,p.name,p.role,p.active
  from vaiyo_backup b cross join jsonb_populate_recordset(null::public.profiles, b.doc->'profiles') p
    join vaiyo_account_map m on m.original = p.id;
insert into public.sales(id,occurred_at,channel,payment,customer,district,notes,created_by,created_at,updated_at,voided_at,void_reason)
  select s.id,s.occurred_at,s.channel,s.payment,s.customer,s.district,s.notes,m.target,s.created_at,s.updated_at,s.voided_at,s.void_reason
  from vaiyo_backup b cross join jsonb_populate_recordset(null::public.sales, b.doc->'sales') s
    join vaiyo_account_map m on m.original = s.created_by;
insert into public.sale_items
  select i.* from vaiyo_backup b cross join jsonb_populate_recordset(null::public.sale_items, b.doc->'items') i;
insert into public.daily_sales_adjustments(id,day,channel,mode,orders,jugs,amount_cents,notes,created_by,created_at,updated_at)
  select d.id,d.day,d.channel,d.mode,d.orders,d.jugs,d.amount_cents,d.notes,m.target,d.created_at,d.updated_at
  from vaiyo_backup b cross join jsonb_populate_recordset(null::public.daily_sales_adjustments, b.doc->'summaries') d
    join vaiyo_account_map m on m.original = d.created_by;
insert into public.audit_logs(id,actor,entity,entity_id,action,before_data,after_data,occurred_at)
  select a.id,m.target,a.entity,a.entity_id,a.action,a.before_data,a.after_data,a.occurred_at
  from vaiyo_backup b cross join jsonb_populate_recordset(null::public.audit_logs, b.doc->'audit') a
    join vaiyo_account_map m on m.original = a.actor;
insert into sales_private.requests(id,actor,action,payload,result)
  select r.id,m.target,r.action,r.payload,r.result
  from vaiyo_backup b cross join jsonb_populate_recordset(null::sales_private.requests, b.doc->'requests') r
    join vaiyo_account_map m on m.original = r.actor;
commit;
