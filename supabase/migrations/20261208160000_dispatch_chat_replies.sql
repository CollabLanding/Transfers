alter table public.transfer_chat_messages add column driver_reply_to bigint;
alter table transfers_private.driver_dispatch_messages add column dispatch_sender text;

create function transfers_private.archive_dispatch_chat_reply()
returns trigger language plpgsql security definer set search_path='' as $$
declare original transfers_private.driver_dispatch_messages;
begin
 if new.driver_reply_to is null then return new; end if;
 if new.user_id is distinct from auth.uid() or not transfers_private.has_permission('chat')
   or not exists(select from transfers_private.user_access where user_id=auth.uid() and role<>'Driver')
 then raise exception 'Dispatch chat access required' using errcode='42501'; end if;
 select m.* into original from transfers_private.driver_dispatch_messages m
 join transfers_private.user_access a on a.user_id=m.user_id and a.role='Driver' and a.driver_slot is not null
 where m.id=new.driver_reply_to and m.dispatch_sender is null;
 if not found then raise exception 'This message has no linked driver'; end if;
 insert into transfers_private.driver_dispatch_messages(id,user_id,message,created_at,dispatch_sender)
 values(new.id,original.user_id,coalesce(substring(original.message from '^Move #(?:—|[0-9]+)')||' · ','')||new.message,
   new.created_at,coalesce(nullif(new.user_name,''),'Dispatch'));
 return new;
end $$;
revoke all on function transfers_private.archive_dispatch_chat_reply() from public,anon,authenticated;
create trigger archive_dispatch_chat_reply after insert on public.transfer_chat_messages
for each row execute function transfers_private.archive_dispatch_chat_reply();

create or replace function transfers_private.latest_driver_team_chat_id()
returns text language sql stable security definer set search_path='' as $$
 select coalesce((
    select m.id::text from public.transfer_chat_messages m
    join transfers_private.user_access sender on sender.user_id=m.user_id
    where sender.role <> 'Driver' and sender.user_id <> auth.uid()
      and (m.driver_reply_to is null or exists (
        select from transfers_private.driver_dispatch_messages reply where reply.id=m.id and reply.user_id=auth.uid()
      ))
    order by m.id desc limit 1
 ),'0')
 where exists(select from transfers_private.user_access where user_id=auth.uid()
   and role='Driver' and driver_slot is not null);
$$;

create function public.driver_push_delivery_for_message(p_secret text,p_message_id bigint,p_endpoint text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 return transfers_private.driver_push_delivery_for_message(p_secret,p_message_id,p_endpoint);
end $$;

create function transfers_private.driver_push_delivery_for_message(p_secret text,p_message_id bigint,p_endpoint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg transfers_private.driver_push_config;
  target uuid;
begin
 select * into cfg from transfers_private.driver_push_config where webhook_secret=p_secret;
 if not found then return null; end if;
 if p_endpoint is not null then return transfers_private.driver_push_delivery(p_secret,p_endpoint); end if;
 select reply.user_id into target from public.transfer_chat_messages m
 left join transfers_private.driver_dispatch_messages reply on reply.id=m.id
 where m.id=p_message_id and (m.driver_reply_to is null or reply.user_id is not null);
 if not found then return jsonb_build_object('subscriptions','[]'::jsonb); end if;
 return jsonb_build_object('publicKey',cfg.public_key,'privateKey',cfg.private_key,'subscriptions',
   (select coalesce(jsonb_agg(s.subscription),'[]'::jsonb)
    from transfers_private.driver_push_subscriptions s
    join transfers_private.user_access a on a.user_id=s.user_id
    where a.role='Driver' and a.driver_slot is not null and (target is null or s.user_id=target)));
end $$;
revoke all on function transfers_private.driver_push_delivery_for_message(text,bigint,text),
 public.driver_push_delivery_for_message(text,bigint,text) from public,anon,authenticated;
grant execute on function transfers_private.driver_push_delivery_for_message(text,bigint,text),
 public.driver_push_delivery_for_message(text,bigint,text) to service_role;

create or replace function transfers_private.driver_message_history(p_before bigint,p_move_number bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from transfers_private.user_access where user_id=auth.uid() and role='Driver') then
    raise exception 'Driver account required' using errcode='42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id::text,'message',m.message,'dispatch_sender',m.dispatch_sender,'created_at',m.created_at)
      order by m.id desc),'[]'::jsonb)
    from (
      select id,message,created_at,dispatch_sender from transfers_private.driver_dispatch_messages
      where user_id=auth.uid() and (p_before is null or id<p_before)
        and (p_move_number is null or starts_with(message,'Move #'||p_move_number::text||' · '))
      order by id desc limit 51
    ) m
  );
end $$;


create or replace function transfers_private.preview_driver_message_history(p_slot text,p_before bigint,p_move_number bigint)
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
   select coalesce(jsonb_agg(jsonb_build_object('id',m.id::text,'message',m.message,'dispatch_sender',m.dispatch_sender,'created_at',m.created_at)
     order by m.id desc),'[]'::jsonb)
   from (
     select id,message,created_at,dispatch_sender from transfers_private.driver_dispatch_messages
     where user_id=driver_accounts[1] and (p_before is null or id<p_before)
       and (p_move_number is null or starts_with(message,'Move #'||p_move_number::text||' · '))
     order by id desc limit 51
   ) m
 );
end $$;

