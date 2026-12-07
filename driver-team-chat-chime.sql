create function transfers_private.latest_driver_team_chat_id()
returns text
language sql stable security definer set search_path=''
as $$
  select coalesce((
    select message.id::text
    from public.transfer_chat_messages message
    join transfers_private.user_access sender on sender.user_id=message.user_id
    where sender.role <> 'Driver' and sender.user_id <> auth.uid()
    order by message.id desc
    limit 1
  ), '0')
  where exists (
    select 1 from transfers_private.user_access recipient
    where recipient.user_id=auth.uid() and recipient.role='Driver'
      and recipient.driver_slot is not null
  );
$$;

create function public.get_driver_team_chat_marker()
returns text language sql stable security invoker set search_path=''
as $$ select transfers_private.latest_driver_team_chat_id() $$;

revoke all on function transfers_private.latest_driver_team_chat_id(), public.get_driver_team_chat_marker() from public, anon;
grant execute on function transfers_private.latest_driver_team_chat_id(), public.get_driver_team_chat_marker() to authenticated;
