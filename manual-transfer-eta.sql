alter table public.transfers add column manual_eta time without time zone;

create function transfers_private.guard_manual_eta() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.manual_eta := null;
  elsif new.order_status is distinct from 'In Transit' or
    (new.order_status,new.driver,new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.scheduled_date)
    is distinct from
    (old.order_status,old.driver,old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.scheduled_date) then
    new.manual_eta := null;
  elsif new.manual_eta is distinct from old.manual_eta and auth.uid() is not null
    and not transfers_private.has_permission('edit_load') then
    raise exception 'Editing a transfer ETA requires edit access' using errcode='42501';
  end if;
  return new;
end $$;

create trigger guard_manual_eta before insert or update on public.transfers
for each row execute function transfers_private.guard_manual_eta();

create function transfers_private.manual_eta_route(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not transfers_private.has_permission('edit_load') or not transfers_private.has_permission('view_board') then
    raise exception 'Editing a transfer ETA requires board and edit access' using errcode='42501';
  end if;
  return (
    select jsonb_build_object(
      'origin',case when nullif(btrim(o.address),'') is not null then concat_ws(', ',o.address,nullif(o.city,''),nullif(o.state,'')) end,
      'destination',case when nullif(btrim(d.address),'') is not null then concat_ws(', ',d.address,nullif(d.city,''),nullif(d.state,'')) end)
    from public.transfers t
    left join public.transfer_locations o on o.name=case t.origin when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else t.origin end
    left join public.transfer_locations d on d.name=case t.destination when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else t.destination end
    where t.id=p_id and t.order_status='In Transit'
  );
end $$;

create function public.get_manual_eta_route(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select transfers_private.manual_eta_route(p_id)
$$;

revoke all on function transfers_private.guard_manual_eta(),transfers_private.manual_eta_route(uuid),public.get_manual_eta_route(uuid) from public,anon,authenticated;
grant execute on function transfers_private.manual_eta_route(uuid),public.get_manual_eta_route(uuid) to authenticated;
