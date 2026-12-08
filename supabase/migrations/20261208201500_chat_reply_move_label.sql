alter table public.transfer_chat_messages add column driver_reply_move text;

update public.transfer_chat_messages chat
set driver_reply_move=substring(archived.message from '^(Move #[0-9]+) · ')
from transfers_private.driver_dispatch_messages archived
where chat.driver_reply_to is not null and archived.id=chat.id;

create function transfers_private.set_chat_reply_move()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 select substring(message from '^(Move #[0-9]+) · ') into new.driver_reply_move
 from transfers_private.driver_dispatch_messages
 where id=new.driver_reply_to and dispatch_sender is null;
 return new;
end $$;
revoke all on function transfers_private.set_chat_reply_move() from public,anon,authenticated;
create trigger set_chat_reply_move before insert on public.transfer_chat_messages
for each row execute function transfers_private.set_chat_reply_move();
