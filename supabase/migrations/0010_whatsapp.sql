-- WhatsApp channel for Ask Alpha conversations.
--
-- Same conversations table as the web drawer; we just tag where each one
-- came from so the UI can show a small icon and so the webhook can find
-- (or create) the right thread for an inbound number.

alter table ask_alpha_conversations
  add column if not exists channel             text not null default 'web'
    check (channel in ('web', 'whatsapp')),
  add column if not exists whatsapp_thread_id  text;

create index if not exists ask_alpha_conv_whatsapp_idx
  on ask_alpha_conversations(whatsapp_thread_id)
  where whatsapp_thread_id is not null;
