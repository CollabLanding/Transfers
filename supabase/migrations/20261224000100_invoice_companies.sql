create table public.invoice_companies (
  name text primary key check (name = btrim(name) and char_length(name) between 1 and 100
    and lower(name) not in ('gps logistics', 'mx solutions')),
  driver_names text[] not null default '{}'
);
create unique index invoice_companies_name_ci on public.invoice_companies (lower(name));
alter table public.invoice_companies enable row level security;
revoke all on public.invoice_companies from anon, authenticated;
grant select, insert on public.invoice_companies to authenticated;
create policy invoice_company_read on public.invoice_companies for select to authenticated
  using ((select public.is_latest_board_session()) and (select transfers_private.current_access_role()) <> 'Driver'
    and (select transfers_private.has_permission('driver_reports')));
create policy invoice_company_add on public.invoice_companies for insert to authenticated
  with check ((select public.is_latest_board_session()) and (select transfers_private.current_access_role()) <> 'Driver'
    and (select transfers_private.has_permission('driver_reports')));
