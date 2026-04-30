-- Ask Alpha: per-user access level + chat history

-- ============================================================
-- Permission column on profiles
-- ============================================================
do $$ begin
  create type ask_alpha_access as enum ('none', 'read', 'write');
exception when duplicate_object then null; end $$;

alter table profiles
  add column if not exists ask_alpha_access ask_alpha_access not null default 'none';

-- Grandfather the workspace owner so we don't lock ourselves out
update profiles
  set ask_alpha_access = 'write'
  where lower(email) = 'ahmed.othman@allegiance.ae'
    and ask_alpha_access = 'none';

-- ============================================================
-- Conversations
-- ============================================================
create table if not exists ask_alpha_conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null default 'New chat',
  project_id  bigint references projects(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists ask_alpha_conv_user_idx
  on ask_alpha_conversations(user_id, updated_at desc);

drop trigger if exists ask_alpha_conv_touch on ask_alpha_conversations;
create trigger ask_alpha_conv_touch before update on ask_alpha_conversations
  for each row execute function touch_updated_at();

-- ============================================================
-- Messages
-- ============================================================
create table if not exists ask_alpha_messages (
  id              bigserial primary key,
  conversation_id uuid not null references ask_alpha_conversations(id) on delete cascade,
  role            text not null check (role in ('user','assistant')),
  content         text not null,
  cards           jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists ask_alpha_msg_conv_idx
  on ask_alpha_messages(conversation_id, id);

-- ============================================================
-- RLS
-- ============================================================
alter table ask_alpha_conversations enable row level security;
alter table ask_alpha_messages      enable row level security;

drop policy if exists ask_alpha_conv_owner on ask_alpha_conversations;
create policy ask_alpha_conv_owner on ask_alpha_conversations for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists ask_alpha_msg_owner on ask_alpha_messages;
create policy ask_alpha_msg_owner on ask_alpha_messages for all
  using (
    exists (
      select 1 from ask_alpha_conversations c
      where c.id = ask_alpha_messages.conversation_id
        and c.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from ask_alpha_conversations c
      where c.id = ask_alpha_messages.conversation_id
        and c.user_id = auth.uid()
    )
  );
