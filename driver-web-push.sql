create extension if not exists pg_net with schema extensions;

create table transfers_private.driver_push_config (
 singleton boolean primary key default true check (singleton),
 public_key text not null,
 private_key text not null,
 webhook_secret text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','')
);
create table transfers_private.driver_push_subscriptions (
 endpoint text primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 subscription jsonb not null
);
create index driver_push_subscriptions_user_id on transfers_private.driver_push_subscriptions(user_id);
alter table transfers_private.driver_push_config enable row level security;
alter table transfers_private.driver_push_subscriptions enable row level security;
revoke all on transfers_private.driver_push_config, transfers_private.driver_push_subscriptions from public,anon,authenticated;

create function transfers_private.manage_driver_push(p_subscription jsonb, p_remove boolean)
returns text language plpgsql security definer set search_path='' as $$
declare endpoint_url text:=p_subscription->>'endpoint';
begin
 if not exists(select 1 from transfers_private.user_access
  where user_id=auth.uid() and role='Driver' and driver_slot is not null)
 then raise exception 'Driver account required' using errcode='42501'; end if;
 if p_remove then
  delete from transfers_private.driver_push_subscriptions where endpoint=endpoint_url and user_id=auth.uid();
 elsif p_subscription is not null then
  if endpoint_url is null or length(endpoint_url)>2048
    or endpoint_url !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com)/'
    or coalesce(p_subscription->'keys'->>'p256dh','') !~ '^[A-Za-z0-9_-]{87}$'
    or coalesce(p_subscription->'keys'->>'auth','') !~ '^[A-Za-z0-9_-]{22}$'
  then raise exception 'Unsupported push subscription'; end if;
  insert into transfers_private.driver_push_subscriptions(endpoint,user_id,subscription)
    values(endpoint_url,auth.uid(),p_subscription)
    on conflict(endpoint) do update set user_id=excluded.user_id,subscription=excluded.subscription;
 end if;
 return (select public_key from transfers_private.driver_push_config);
end $$;

create function public.manage_driver_push(p_subscription jsonb default null,p_remove boolean default false)
returns text language sql security invoker set search_path='' as $$
 select transfers_private.manage_driver_push(p_subscription,p_remove)
$$;
revoke all on function transfers_private.manage_driver_push(jsonb,boolean),public.manage_driver_push(jsonb,boolean) from public,anon;
grant execute on function transfers_private.manage_driver_push(jsonb,boolean),public.manage_driver_push(jsonb,boolean) to authenticated;

create function transfers_private.driver_push_delivery(p_secret text,p_endpoint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg transfers_private.driver_push_config;
begin
 select * into cfg from transfers_private.driver_push_config where webhook_secret=p_secret;
 if not found then return null; end if;
 if p_endpoint is not null then
  delete from transfers_private.driver_push_subscriptions where endpoint=p_endpoint;
  return '{}'::jsonb;
 end if;
 return jsonb_build_object('publicKey',cfg.public_key,'privateKey',cfg.private_key,'subscriptions',
   (select coalesce(jsonb_agg(s.subscription),'[]'::jsonb)
    from transfers_private.driver_push_subscriptions s
    join transfers_private.user_access a on a.user_id=s.user_id
    where a.role='Driver' and a.driver_slot is not null));
end $$;
create function public.driver_push_delivery(p_secret text,p_endpoint text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select transfers_private.driver_push_delivery(p_secret,p_endpoint)
$$;
revoke all on function transfers_private.driver_push_delivery(text,text),public.driver_push_delivery(text,text) from public,anon,authenticated;
grant execute on function transfers_private.driver_push_delivery(text,text),public.driver_push_delivery(text,text) to service_role;
grant usage on schema transfers_private to service_role;

create function transfers_private.notify_driver_team_chat()
returns trigger language plpgsql security definer set search_path='' as $$
declare secret text;
begin
 if not exists(select 1 from transfers_private.user_access where user_id=new.user_id and role<>'Driver')
   or not exists(select 1 from transfers_private.driver_push_subscriptions) then return new; end if;
 select webhook_secret into secret from transfers_private.driver_push_config;
 if secret is not null then
  perform net.http_post(
   url:='https://nqdadzlvtmsybcnntkny.supabase.co/functions/v1/driver-team-chat-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-driver-push-secret',secret),
   body:=jsonb_build_object('messageId',new.id::text));
 end if;
 return new;
exception when others then
 -- A notification outage must not prevent sending a chat message.
 raise warning 'Could not queue driver Team Chat push';
 return new;
end $$;
revoke all on function transfers_private.notify_driver_team_chat() from public,anon,authenticated;
create trigger driver_team_chat_push after insert on public.transfer_chat_messages
for each row execute function transfers_private.notify_driver_team_chat();
