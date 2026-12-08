create function transfers_private.preview_driver_message_history(p_slot text,p_before bigint,p_move_number bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare driver_accounts uuid[];
begin
 if not exists (
   select 1 from transfers_private.user_access
   where user_id=auth.uid() and (
     role='Owner' or (role='Admin' and transfers_private.has_permission('view_board')
       and transfers_private.has_permission('manage_users'))
   )
 ) then raise exception 'Driver preview access required' using errcode='42501'; end if;
 select array_agg(user_id) into driver_accounts from transfers_private.user_access
 where role='Driver' and driver_slot=p_slot;
 if cardinality(driver_accounts)>1 then
   raise exception 'Multiple Driver accounts are linked to this slot. The preview cannot select a single message history.';
 end if;
 return (
   select coalesce(jsonb_agg(jsonb_build_object('id',m.id::text,'message',m.message,'created_at',m.created_at)
     order by m.id desc),'[]'::jsonb)
   from (
     select id,message,created_at from transfers_private.driver_dispatch_messages
     where user_id=driver_accounts[1] and (p_before is null or id<p_before)
       and (p_move_number is null or starts_with(message,'Move #'||p_move_number::text||' · '))
     order by id desc limit 51
   ) m
 );
end $$;

create function public.get_driver_preview_messages(p_slot text,p_before bigint default null,p_move_number bigint default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select transfers_private.preview_driver_message_history(p_slot,p_before,p_move_number)
$$;
revoke all on function transfers_private.preview_driver_message_history(text,bigint,bigint),
 public.get_driver_preview_messages(text,bigint,bigint) from public,anon;
grant execute on function transfers_private.preview_driver_message_history(text,bigint,bigint),
 public.get_driver_preview_messages(text,bigint,bigint) to authenticated;
