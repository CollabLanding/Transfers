CREATE OR REPLACE FUNCTION transfers_private.driver_update_dispatch(p_id uuid, p_status text, p_expected_status text, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  slot text;
  job public.transfers%rowtype;
  stages constant text[] := array['Planned','Waiting','Loading','Loaded','In Transit','On Site','Delivered'];
begin
  -- Hold the account assignment through the write, then lock the load before using its assignment or status.
  select a.driver_slot into slot from transfers_private.user_access a
  where a.user_id=auth.uid() and a.role='Driver' for share;
  if slot is null then raise exception 'Driver column required' using errcode='42501'; end if;

  select * into job from public.transfers where id=p_id and driver=slot
    and scheduled_date=(now() at time zone 'America/Chicago')::date for update;
  if not found then raise exception 'This dispatch is no longer assigned to you today' using errcode='42501'; end if;

  if p_message is not null then
    if p_status is not null or char_length(btrim(p_message)) not between 1 and 400 then
      raise exception 'Enter a message between 1 and 400 characters';
    end if;
    insert into public.transfer_chat_messages(user_id,user_name,message)
    values(auth.uid(),slot,'Move #'||coalesce(job.move_number::text,'—')||' · '||btrim(p_message));
    return;
  end if;

  if p_status not in ('Waiting','Loading','Loaded','In Transit','On Site','Delivered') or p_status is null then
    raise exception 'Choose a driver status';
  end if;
  if job.order_status=p_status then return; end if;
  if job.order_status is distinct from p_expected_status then
    raise exception 'Dispatch changed the status. Review the latest status and try again.';
  end if;
  if array_position(stages,job.order_status) is null
      or array_position(stages,p_status)<=array_position(stages,job.order_status) then
    raise exception 'Ask dispatch to correct the current status';
  end if;

  update public.transfers set order_status=p_status,updated_at=now() where id=job.id;
end $function$;
