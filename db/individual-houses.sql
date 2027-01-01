-- Individual houses (2027-01-01). Safe to run more than once.
-- A house customer stays on the "Other" area (so delivery days and the customer
-- app work as before) and is marked home_type = 'house'. other_area_name holds
-- the area ("Nungambakkam"), address_line the rest of the address.
-- Run on DEV first; live must have this BEFORE the admin code is merged.

alter table public.customers add column if not exists home_type text;
alter table public.customers drop constraint if exists customers_home_type_check;
alter table public.customers add constraint customers_home_type_check check (home_type = 'house');
comment on column public.customers.home_type is
  'house = an individual house; null = an apartment or not sorted yet. Cleared when the customer leaves the Other area.';

-- Moving to a listed apartment (admin or customer app) or deleting the
-- customer ends the house marking, whichever function did it.
-- SECURITY DEFINER because a signed-in admin may not execute _is_other_area.
create or replace function public._customers_home_type() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.home_type is not null
     and (new.deleted_at is not null or not public._is_other_area(new.delivery_area_id)) then
    new.home_type := null;
  end if;
  return new;
end $$;
revoke execute on function public._customers_home_type() from public, anon, authenticated;
drop trigger if exists customers_home_type on public.customers;
create trigger customers_home_type before insert or update on public.customers
  for each row execute function public._customers_home_type();

-- Same function as before, with home_type added to each row.
create or replace function public.admin_other_area_customers(p_search text default null::text)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare w text := lower(btrim(coalesce(p_search,'')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'flat',c.flat,
            'other_area_name',c.other_area_name,'address_line',c.address_line,'home_type',c.home_type,
            'open_orders',(select count(*) from public.orders o where o.customer_id=c.id and o.status in ('confirmed','preparing')))
          order by c.name)
     from public.customers c
    where c.deleted_at is null and public._is_other_area(c.delivery_area_id)
      and (w = '' or lower(coalesce(c.other_area_name,'')||' '||coalesce(c.address_line,'')) like '%'||w||'%')), '[]'::jsonb);
end $function$;
