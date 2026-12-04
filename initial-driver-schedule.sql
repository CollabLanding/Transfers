CREATE OR REPLACE FUNCTION public.save_driver_profile(p_original text, p_name text, p_full_name text, p_phone text, p_email text, p_notes text, p_week jsonb, p_repeat boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_name text:=btrim(p_name); target date:=(date_trunc('month',now() at time zone 'America/Chicago')+interval '1 month')::date;
  today date:=(now() at time zone 'America/Chicago')::date;
  last_month date; n integer:=0; actor text;
begin
 if not transfers_private.has_permission('driver_profiles') then raise exception 'Driver profile access required' using errcode='42501';end if;
  if auth.uid() is null then raise exception 'Sign in to save a driver'; end if;
  if v_name is null or length(v_name) not between 1 and 120 or lower(v_name)='planning' then raise exception 'Enter a driver slot name other than Planning'; end if;

  if p_week is null or not public.valid_driver_week(p_week) then raise exception 'Provide seven valid days with both times or a day off'; end if;
  if length(coalesce(p_full_name,''))>200 or length(coalesce(p_email,''))>254 or length(coalesce(p_notes,''))>3000 then raise exception 'Driver information is too long'; end if;
  select display_name into actor from public.profiles where id=auth.uid();
  if p_original is null then
    insert into public.transfer_drivers(name,full_name,phone_number,email,notes,weekly_schedule,auto_repeat,created_by,created_by_name)
    values(v_name,btrim(p_full_name),nullif(btrim(p_phone),''),btrim(p_email),btrim(p_notes),p_week,coalesce(p_repeat,false),auth.uid(),coalesce(actor,'User'));

    perform set_config('transfers.applying_driver_default','on',true);
    insert into public.driver_schedules
      (driver_name,schedule_date,start_time,end_time,updated_by,updated_by_name,is_override)
    select v_name,day::date,
      nullif(p_week->extract(dow from day)::integer->>'start','')::time,
      nullif(p_week->extract(dow from day)::integer->>'end','')::time,
      auth.uid(),coalesce(actor,'User'),false
    from generate_series(today::timestamp,(target-1)::timestamp,interval '1 day') as day
    on conflict(driver_name,schedule_date) do nothing;
    perform set_config('transfers.applying_driver_default','off',true);
  else
    if p_original <> v_name then perform transfers_private.rename_driver_slot(p_original,v_name); end if;
    update public.transfer_drivers set full_name=btrim(p_full_name),phone_number=nullif(btrim(p_phone),''),email=btrim(p_email),notes=btrim(p_notes),weekly_schedule=p_week,auto_repeat=coalesce(p_repeat,false)
    where name=v_name;
    if not found then raise exception 'Driver no longer exists'; end if;
  end if;
  select auto_generated_month into last_month from public.transfer_drivers where name=v_name for update;
  if p_repeat and (last_month is null or last_month<target) then
    n:=public.apply_driver_week(v_name,target);
    update public.transfer_drivers set auto_generated_month=target where name=v_name;
  end if;
  return jsonb_build_object('name',v_name,'generated_days',n,'generated_month',case when p_repeat then target else null end);
end $function$;

-- Repair missing dates for existing active drivers with a saved working week.
do $$
declare today date := (now() at time zone 'America/Chicago')::date;
begin
  perform set_config('transfers.applying_driver_default','on',true);
  insert into public.driver_schedules
    (driver_name,schedule_date,start_time,end_time,updated_by_name,is_override)
  select driver.name,day::date,
    nullif(driver.weekly_schedule->extract(dow from day)::integer->>'start','')::time,
    nullif(driver.weekly_schedule->extract(dow from day)::integer->>'end','')::time,
    'Weekly schedule',false
  from public.transfer_drivers as driver
  cross join generate_series(today::timestamp,date_trunc('month',today::timestamp)+interval '1 month - 1 day',interval '1 day') as day
  where driver.is_active
    and exists (
      select 1 from jsonb_array_elements(driver.weekly_schedule) as shift
      where nullif(shift->>'start','') is not null
    )
  on conflict(driver_name,schedule_date) do nothing;
  perform set_config('transfers.applying_driver_default','off',true);
end $$;
