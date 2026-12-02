begin;

create function public.sale_receipt(p_request uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  receipt uuid;
begin
  if sales_private.role() is null then
    raise exception 'Acceso no autorizado' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select result into receipt from sales_private.requests
    where id = p_request and actor = auth.uid() and action = 'sale';
  return receipt;
end;
$$;

revoke execute on function public.sale_receipt(uuid) from public, anon;
grant execute on function public.sale_receipt(uuid) to authenticated;

commit;
