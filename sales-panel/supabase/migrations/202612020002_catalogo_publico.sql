begin;

-- Precios de referencia del catálogo comercial. Conserva precios ya configurados.
update public.products set price_cents = 3000, updated_at = now()
  where name = 'Bidón de 20 L' and price_cents is null;
update public.products set price_cents = 2400, updated_at = now()
  where name = 'Caja de 20 L' and price_cents is null;
update public.products set price_cents = 3000, updated_at = now()
  where name = 'Pack de 15 botellas' and price_cents is null;
update public.products set active = false, updated_at = now()
  where name = 'Botella de 500 ml' and price_cents is null;
insert into public.products(name, price_cents, is_jug)
  values('Recarga de 20 L', 1600, false) on conflict (name) do nothing;

commit;
