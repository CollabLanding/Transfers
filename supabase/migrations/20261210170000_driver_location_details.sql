create function transfers_private.driver_location_details(p_move_id uuid, p_location text, p_preview_slot text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'address', l.address, 'city', l.city, 'state', l.state,
    'contact_name', l.contact_name, 'contact_number', l.contact_number
  )
  from public.transfer_locations l
  join public.transfers t on t.id=p_move_id
    and l.name in (t.origin,t.destination,t.additional_stop,t.additional_stop_2,t.additional_stop_3,t.additional_stop_4)
  where l.name=p_location
    and t.scheduled_date=(now() at time zone 'America/Chicago')::date
    and exists (
      select 1 from transfers_private.user_access a
      where a.user_id=auth.uid() and (
        (p_preview_slot is null and a.role='Driver' and t.driver=a.driver_slot)
        or (t.driver=p_preview_slot and (
          a.role='Owner' or (a.role='Admin' and transfers_private.has_permission('view_board')
            and transfers_private.has_permission('manage_users'))
        ))
      )
    )
$$;

create function public.get_driver_location_details(p_move_id uuid, p_location text, p_preview_slot text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select transfers_private.driver_location_details(p_move_id,p_location,p_preview_slot)
$$;

revoke all on function transfers_private.driver_location_details(uuid,text,text),
  public.get_driver_location_details(uuid,text,text) from public,anon;
grant execute on function transfers_private.driver_location_details(uuid,text,text),
  public.get_driver_location_details(uuid,text,text) to authenticated;
