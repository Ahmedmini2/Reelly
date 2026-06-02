-- HeyGen video generation for property pitches.
--
-- Each user has a custom HeyGen avatar uploaded under their full name. The
-- generation flow looks the avatar up by name at request time, with the
-- columns below as overrides for edge cases (duplicate names, manual swaps).

-- ============================================================
-- Profile fields (per-user HeyGen overrides)
-- ============================================================
alter table profiles
  add column if not exists heygen_avatar_id text,
  add column if not exists heygen_voice_id  text;

-- ============================================================
-- Video records
-- ============================================================
create table if not exists heygen_videos (
  id              uuid primary key default gen_random_uuid(),
  project_id      bigint not null references projects(id) on delete cascade,
  created_by      uuid not null references auth.users(id) on delete cascade,
  heygen_video_id text not null,
  script          text not null,
  avatar_id       text,
  voice_id        text,
  status          text not null default 'processing'
    check (status in ('processing', 'completed', 'failed')),
  heygen_url      text,         -- HeyGen CDN URL once ready (transient)
  s3_key          text,         -- our mirrored copy (durable)
  duration_sec    numeric,
  error           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists heygen_videos_project_idx
  on heygen_videos(project_id, created_at desc);
create index if not exists heygen_videos_user_idx
  on heygen_videos(created_by, created_at desc);

drop trigger if exists heygen_videos_touch_updated_at on heygen_videos;
create trigger heygen_videos_touch_updated_at before update on heygen_videos
  for each row execute function touch_updated_at();

-- ============================================================
-- RLS — owner read/write, admins full access (for /sync style review).
-- ============================================================
alter table heygen_videos enable row level security;

drop policy if exists heygen_videos_owner on heygen_videos;
create policy heygen_videos_owner on heygen_videos for all
  using (created_by = auth.uid() or is_admin())
  with check (created_by = auth.uid() or is_admin());
