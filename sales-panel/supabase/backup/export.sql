select replace(encode(convert_to(jsonb_build_object(
  'format', 1,
  'exported_at', now(),
  'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email) order by u.id), '[]')
    from auth.users u join public.profiles p on p.id = u.id),
  'profiles', (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from public.profiles p),
  'products', (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from public.products p),
  'sales', (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from public.sales s),
  'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.sale_id, i.product_id), '[]') from public.sale_items i),
  'summaries', (select coalesce(jsonb_agg(to_jsonb(d) order by d.id), '[]') from public.daily_sales_adjustments d),
  'audit', (select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]') from public.audit_logs a),
  'requests', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]') from sales_private.requests r)
)::text, 'UTF8'), 'base64'), chr(10), '') as respaldo;
