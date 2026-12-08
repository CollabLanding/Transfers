create or replace function transfers_private.set_chat_reply_move()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 select substring(message from '^(Move #[0-9]+) · ') into new.driver_reply_move
 from transfers_private.driver_dispatch_messages
 where (id=new.driver_reply_to and dispatch_sender is null)
    or (new.driver_reply_to is null and id=new.id and dispatch_sender is not null);
 return new;
end $$;

create or replace function transfers_private.send_driver_job_message(p_job uuid,p_driver text,p_message text)
returns void language plpgsql security definer set search_path='' as $$
declare job public.transfers; recipient uuid; sender text; message_id bigint; secret text;
begin
 if auth.uid() is null or not transfers_private.has_permission('chat')
   or not transfers_private.has_permission('view_board')
   or not exists(select from transfers_private.user_access where user_id=auth.uid() and role<>'Driver')
 then raise exception 'Team Chat and board access required' using errcode='42501'; end if;
 if p_message is null or char_length(btrim(p_message)) not between 1 and 400 then
   raise exception 'Enter a message between 1 and 400 characters'; end if;
 select * into job from public.transfers where id=p_job for share;
 if not found or job.driver is distinct from p_driver then
   raise exception 'Driver assignment changed. Reopen the job and try again.'; end if;
 select user_id into recipient from transfers_private.user_access
 where role='Driver' and driver_slot=job.driver for share;
 if recipient is null then raise exception 'The assigned driver has no linked Driver app account'; end if;
 select display_name into sender from public.profiles where id=auth.uid();
 message_id:=nextval(pg_get_serial_sequence('public.transfer_chat_messages','id'));
 insert into transfers_private.driver_dispatch_messages(id,user_id,message,created_at,dispatch_sender)
 values(message_id,recipient,'Move #'||coalesce(job.move_number::text,'—')||' · '||btrim(p_message),
   clock_timestamp(),coalesce(nullif(sender,''),'Dispatch'));
 insert into public.transfer_chat_messages(id,user_id,user_name,user_email,message)
 values(message_id,auth.uid(),coalesce(nullif(sender,''),'Dispatch'),
   coalesce(auth.jwt()->>'email',''),btrim(p_message));
 begin
   select webhook_secret into secret from transfers_private.driver_push_config;
   if secret is not null and exists(select from transfers_private.driver_push_subscriptions where user_id=recipient) then
     perform net.http_post(
       url:='https://nqdadzlvtmsybcnntkny.supabase.co/functions/v1/driver-team-chat-push',
       headers:=jsonb_build_object('Content-Type','application/json','x-driver-push-secret',secret),
       body:=jsonb_build_object('messageId',message_id::text));
   end if;
 exception when others then
   raise warning 'Could not queue driver job message push';
 end;
end $$;


create or replace function transfers_private.driver_inbox(p_account uuid,p_before bigint,p_move_number bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',item.id::text,'message',item.message,
   'created_at',item.created_at,'dispatch_sender',item.dispatch_sender) order by item.id desc),'[]'::jsonb)
 from (
   select * from (
     select m.id,m.message,m.created_at,m.dispatch_sender
     from transfers_private.driver_dispatch_messages m
     where m.user_id=p_account and (p_before is null or m.id<p_before)
       and (p_move_number is null or starts_with(m.message,'Move #'||p_move_number::text||' · '))
     union all
     select c.id,c.message,c.created_at,coalesce(nullif(c.user_name,''),'Dispatch')
     from public.transfer_chat_messages c
     join transfers_private.user_access sender on sender.user_id=c.user_id and sender.role<>'Driver'
     where p_account is not null and p_move_number is null and c.driver_reply_to is null
       and (p_before is null or c.id<p_before)
       and not exists(select from transfers_private.driver_dispatch_messages direct
         where direct.id=c.id and direct.dispatch_sender is not null)
   ) entries order by id desc limit 51
 ) item
$$;
