-- Deploy transfer-departure-eta and set GOOGLE_ROUTES_API_KEY before enabling.
do $$
begin
  if not exists(select 1 from vault.secrets where name='transfers_departure_eta_worker') then
    perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'transfers_departure_eta_worker');
  end if;
end $$;

select cron.schedule('transfers-departure-eta','* * * * *',
  'select transfers_private.run_departure_eta_worker()');
