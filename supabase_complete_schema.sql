-- ============================================================================
-- E-CON Messenger — COMPLETE SUPABASE SCHEMA  (single file, idempotent)
-- ============================================================================
-- HOW TO RUN: Supabase Dashboard -> SQL Editor -> paste the WHOLE file -> Run.
-- It is safe to run on a fresh project AND safe to re-run / run over the
-- existing E-CON project: tables use IF NOT EXISTS, columns are added with
-- ADD COLUMN IF NOT EXISTS, functions use CREATE OR REPLACE, policies are
-- dropped-and-recreated, and NO data is deleted (no DROP TABLE anywhere).
--
-- WHAT IT CONTAINS
--   profiles, conversations, conversation_members, messages,
--   message_reactions, friend_requests, community_posts,
--   community_comments, community_reactions, notifications,
--   user_presence, push_subscriptions, stories, story_views, user_blocks,
--   communities + community_members (multi-community spaces; the current UI
--   uses the global community_posts feed — these tables are ready for a
--   future multi-community UI and are locked down by RLS meanwhile),
--   RPCs create_direct_conversation / create_group_conversation
--   (+ start_direct_conversation backward-compatible alias),
--   storage buckets + policies (avatars, chat-media, voice-notes),
--   Realtime publication + REPLICA IDENTITY FULL for DELETE/UPDATE events.
--
-- DASHBOARD-ONLY ITEMS (SQL cannot do these — see notes at the bottom):
--   * Auth email templates / SMTP provider, confirm-email toggle
--   * VAPID key pair for Web Push (generate once, put the private key only
--     in Vercel server env: VAPID_PRIVATE_KEY — never in SQL or frontend)
--   * TURN credentials for calls on restrictive NATs (see TURN section)
--
-- IMPORTANT FOR AN EXISTING DATABASE (e.g. the live E-CON project):
--   * Pre-existing groups have no created_by/role. Group "Admin tools" in
--     the UI check role OR conversations.created_by. To promote the creator
--     of each legacy group, review and optionally run the commented
--     backfill at the very end of this file.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ----------------------------------------------------------------------------
-- 0. Small helpers
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null unique
              check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default '',
  avatar_url  text,
  bio         text not null default '' check (char_length(bio) <= 160),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.conversations (
  id          uuid primary key default gen_random_uuid(),
  title       text,
  description text not null default '' check (char_length(description) <= 500),
  avatar_path text,
  is_group    boolean not null default false,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  role            text not null default 'member'
                  check (role in ('owner','admin','member')),
  last_read_at    timestamptz,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

-- NOTE: message bodies keep the app's existing prefix encoding:
--   plain text | VOICE_NOTE:<storage path> | ATTACHMENT:<json>
--   | META:<json {text, reply?, edited?, forwarded?}>
create table if not exists public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id       uuid not null references auth.users (id) on delete cascade,
  body            text not null check (char_length(body) between 1 and 20000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.message_reactions (
  message_id      uuid not null references public.messages (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  emoji           text not null check (char_length(emoji) between 1 and 16),
  conversation_id uuid references public.conversations (id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

create table if not exists public.friend_requests (
  id           uuid primary key default gen_random_uuid(),
  sender_id    uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  status       text not null default 'pending'
               check (status in ('pending','accepted','declined')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create table if not exists public.communities (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 2 and 60),
  description text not null default '' check (char_length(description) <= 500),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.community_members (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null default 'member'
               check (role in ('owner','admin','member')),
  joined_at    timestamptz not null default now(),
  primary key (community_id, user_id)
);

create table if not exists public.community_posts (
  id              uuid primary key default gen_random_uuid(),
  author_id       uuid not null references auth.users (id) on delete cascade,
  community_id    uuid references public.communities (id) on delete set null,
  body            text not null default '' check (char_length(body) <= 4000),
  attachment_path text,
  attachment_name text,
  attachment_mime text,
  attachment_size bigint check (attachment_size is null or attachment_size >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.community_comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.community_posts (id) on delete cascade,
  parent_id  uuid references public.community_comments (id) on delete cascade,
  author_id  uuid not null references auth.users (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.community_reactions (
  post_id    uuid not null references public.community_posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  emoji      text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, emoji)
);

create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text not null default '',
  body       text not null default '',
  type       text,
  is_read    boolean not null default false,
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.user_presence (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  is_online    boolean not null default false,
  last_seen_at timestamptz,
  updated_at   timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  endpoint     text not null unique,
  subscription jsonb not null,
  last_seen_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.stories (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  caption        text not null default '' check (char_length(caption) <= 500),
  attachment_path text,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default (now() + interval '24 hours')
);

create table if not exists public.story_views (
  story_id   uuid not null references public.stories (id) on delete cascade,
  viewer_id  uuid not null references auth.users (id) on delete cascade,
  viewed_at  timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- ----------------------------------------------------------------------------
-- 2. Additive upgrades for EXISTING databases (no-ops on a fresh one)
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists display_name text not null default '',
  add column if not exists avatar_url text,
  add column if not exists bio text not null default '',
  add column if not exists updated_at timestamptz not null default now();

alter table public.conversations
  add column if not exists title text,
  add column if not exists description text not null default '',
  add column if not exists is_group boolean not null default false,
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists avatar_path text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.conversation_members
  add column if not exists role text not null default 'member',
  add column if not exists last_read_at timestamptz,
  add column if not exists joined_at timestamptz not null default now();

alter table public.messages
  add column if not exists updated_at timestamptz not null default now();

alter table public.community_posts
  add column if not exists community_id uuid references public.communities (id) on delete set null,
  add column if not exists attachment_name text,
  add column if not exists attachment_mime text,
  add column if not exists attachment_size bigint,
  add column if not exists updated_at timestamptz not null default now();

alter table public.community_comments
  add column if not exists parent_id uuid references public.community_comments (id) on delete cascade;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'community_comments_parent_id_fkey'
      and conrelid = 'public.community_comments'::regclass
  ) then
    alter table public.community_comments
      add constraint community_comments_parent_id_fkey
      foreign key (parent_id) references public.community_comments (id) on delete cascade;
  end if;
exception when foreign_key_violation then
  raise notice 'community_comments parent constraint skipped: %', sqlerrm;
end $$;

alter table public.notifications
  add column if not exists type text,
  add column if not exists is_read boolean not null default false,
  add column if not exists data jsonb not null default '{}'::jsonb;

alter table public.push_subscriptions
  add column if not exists subscription jsonb,
  add column if not exists last_seen_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.stories
  add column if not exists attachment_path text,
  add column if not exists expires_at timestamptz not null default (now() + interval '24 hours');

alter table public.community_members
  add column if not exists role text not null default 'member',
  add column if not exists joined_at timestamptz not null default now();

alter table public.user_presence
  add column if not exists is_online boolean not null default false,
  add column if not exists last_seen_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

-- push_subscriptions.endpoint must be unique for the app's upsert (onConflict).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'push_subscriptions_endpoint_key'
      and conrelid = 'public.push_subscriptions'::regclass
  ) and not exists (
    select 1 from pg_indexes where schemaname = 'public'
      and tablename = 'push_subscriptions' and indexdef ilike '%unique%endpoint%'
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_endpoint_key unique (endpoint);
  end if;
exception when unique_violation then
  raise notice 'push_subscriptions endpoint unique constraint skipped (duplicate endpoints exist)';
end $$;

-- Remaining tables: make sure every column this schema/app uses exists even
-- when the table pre-dates it (e.g. a message_reactions table created by an
-- earlier iteration without conversation_id).
alter table public.message_reactions
  add column if not exists conversation_id uuid references public.conversations (id) on delete cascade,
  add column if not exists created_at timestamptz not null default now();

update public.message_reactions mr
set conversation_id = m.conversation_id
from public.messages m
where m.id = mr.message_id
  and mr.conversation_id is distinct from m.conversation_id;

alter table public.story_views
  add column if not exists viewed_at timestamptz not null default now();

alter table public.user_blocks
  add column if not exists created_at timestamptz not null default now();

alter table public.friend_requests
  add column if not exists status text not null default 'pending',
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

alter table public.communities
  add column if not exists description text not null default '',
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

alter table public.notifications
  add column if not exists created_at timestamptz not null default now();

alter table public.stories
  add column if not exists created_at timestamptz not null default now();

alter table public.profiles
  add column if not exists created_at timestamptz not null default now();

-- Ensure message_reactions has its composite PK (the app upserts on it);
-- skipped with a notice if the legacy table shape cannot take it.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.message_reactions'::regclass
      and contype = 'p'
  ) then
    alter table public.message_reactions
      add constraint message_reactions_pkey
      primary key (message_id, user_id, emoji);
  end if;
exception when unique_violation or not_null_violation or undefined_column then
  raise notice 'message_reactions PK skipped (%)', sqlerrm;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.community_reactions'::regclass
      and contype = 'p'
  ) then
    alter table public.community_reactions
      add constraint community_reactions_pkey
      primary key (post_id, user_id, emoji);
  end if;
exception when unique_violation or not_null_violation or undefined_column then
  raise notice 'community_reactions PK skipped (%)', sqlerrm;
end $$;

-- ----------------------------------------------------------------------------
-- 2b. Helper functions (used by triggers, RLS policies, RPCs and storage
--     policies). Defined AFTER tables + additive ALTERs above so every
--     referenced column exists on both fresh and pre-existing databases.
--     SECURITY DEFINER so policy membership checks never recurse.
-- ----------------------------------------------------------------------------
-- Returns true when uid is a member of the conversation.
-- SECURITY DEFINER (bypasses RLS) so policies on messages/members/reactions
-- can call it without recursive-RLS loops.
create or replace function public.is_conversation_member(p_conversation uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members cm
    where p_user = auth.uid()
      and cm.conversation_id = p_conversation and cm.user_id = p_user
  );
$$;

-- Group admin = explicit role admin/owner, OR the conversation creator
-- (covers legacy groups that predate the role column).
create or replace function public.is_group_admin(p_conversation uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members cm
    join public.conversations c on c.id = cm.conversation_id
    where p_user = auth.uid()
      and cm.conversation_id = p_conversation and cm.user_id = p_user
      and c.is_group
      and cm.role in ('admin','owner')
  ) or exists (
    select 1 from public.conversations c
    where p_user = auth.uid()
      and c.id = p_conversation and c.is_group and c.created_by = p_user
  );
$$;

create or replace function public.is_direct_conversation_creator(
  p_conversation uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_user = auth.uid() and exists (
    select 1 from public.conversations c
    where c.id = p_conversation
      and not c.is_group
      and c.created_by = p_user
  );
$$;

create or replace function public.are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.friend_requests fr
    where (p_a = auth.uid() or p_b = auth.uid())
      and fr.status = 'accepted'
      and ((fr.sender_id = p_a and fr.recipient_id = p_b)
        or (fr.sender_id = p_b and fr.recipient_id = p_a))
  );
$$;

create or replace function public.has_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_blocks ub
    where (p_a = auth.uid() or p_b = auth.uid())
      and ((ub.blocker_id = p_a and ub.blocked_id = p_b)
       or (ub.blocker_id = p_b and ub.blocked_id = p_a)
      )
  );
$$;

-- In a direct (non-group) conversation, nobody may post if either side has
-- blocked the other. Groups are unaffected.
create or replace function public.direct_chat_not_blocked(p_conversation uuid, p_user uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  v_is_group boolean;
begin
  if p_user is distinct from auth.uid()
     or not public.is_conversation_member(p_conversation, p_user) then
    return false;
  end if;
  select c.is_group into v_is_group
  from public.conversations c
  where c.id = p_conversation;
  if v_is_group is null then return false; end if;
  if v_is_group then return true; end if;
  return not exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation and cm.user_id <> p_user
      and public.has_blocked(p_user, cm.user_id)
  );
end;
$$;

create or replace function public.is_community_member(p_community uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.community_members cm
    where p_user = auth.uid()
      and cm.community_id = p_community and cm.user_id = p_user
  );
$$;

create or replace function public.is_community_admin(p_community uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.community_members cm
    where p_user = auth.uid()
      and cm.community_id = p_community and cm.user_id = p_user
      and cm.role in ('admin','owner')
  ) or exists (
    select 1 from public.communities c
    where p_user = auth.uid()
      and c.id = p_community and c.created_by = p_user
  );
$$;

revoke all on function public.is_conversation_member(uuid, uuid) from public, anon;
revoke all on function public.is_group_admin(uuid, uuid) from public, anon;
revoke all on function public.is_direct_conversation_creator(uuid, uuid) from public, anon;
revoke all on function public.are_friends(uuid, uuid) from public, anon;
revoke all on function public.has_blocked(uuid, uuid) from public, anon;
revoke all on function public.direct_chat_not_blocked(uuid, uuid) from public, anon;
revoke all on function public.is_community_member(uuid, uuid) from public, anon;
revoke all on function public.is_community_admin(uuid, uuid) from public, anon;
grant execute on function public.is_conversation_member(uuid, uuid) to authenticated;
grant execute on function public.is_group_admin(uuid, uuid) to authenticated;
grant execute on function public.is_direct_conversation_creator(uuid, uuid) to authenticated;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
grant execute on function public.has_blocked(uuid, uuid) to authenticated;
grant execute on function public.direct_chat_not_blocked(uuid, uuid) to authenticated;
grant execute on function public.is_community_member(uuid, uuid) to authenticated;
grant execute on function public.is_community_admin(uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Indexes (hot paths: message history, chat list, unread counts, feeds)
-- ----------------------------------------------------------------------------
create index if not exists messages_conv_created_idx
  on public.messages (conversation_id, created_at desc);
create index if not exists messages_sender_idx
  on public.messages (sender_id);
-- Guarded: a legacy message_reactions shape must not abort the whole run.
do $$
begin
  create index if not exists reactions_conv_idx
    on public.message_reactions (conversation_id);
  create index if not exists reactions_message_idx
    on public.message_reactions (message_id);
exception when undefined_column then
  raise notice 'message_reactions indexes skipped (%)', sqlerrm;
end $$;
create index if not exists members_user_idx
  on public.conversation_members (user_id);
create index if not exists conversations_updated_idx
  on public.conversations (updated_at desc);
create index if not exists friend_requests_recipient_idx
  on public.friend_requests (recipient_id, status);
create index if not exists friend_requests_sender_idx
  on public.friend_requests (sender_id, status);
create index if not exists community_posts_created_idx
  on public.community_posts (created_at desc);
create index if not exists community_comments_post_idx
  on public.community_comments (post_id, created_at);
create index if not exists community_comments_parent_idx
  on public.community_comments (parent_id, created_at);
create index if not exists community_reactions_post_idx
  on public.community_reactions (post_id);
create index if not exists notifications_user_unread_idx
  on public.notifications (user_id, is_read, created_at desc);
create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);
create index if not exists stories_expires_idx
  on public.stories (expires_at);
create index if not exists stories_user_idx
  on public.stories (user_id);

-- One pending/accepted relationship per pair (declined rows kept as history).
-- Wrapped so a legacy DB with pre-existing duplicates does not abort the run.
do $$
begin
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and indexname = 'friend_requests_pair_live_uidx'
  ) then
    create unique index friend_requests_pair_live_uidx
      on public.friend_requests
         (least(sender_id, recipient_id), greatest(sender_id, recipient_id))
      where status in ('pending','accepted');
  end if;
exception when unique_violation then
  raise notice 'friend_requests_pair_live_uidx skipped (duplicate live pairs exist)';
end $$;

-- ----------------------------------------------------------------------------
-- 4. Profile auto-creation on signup
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_username text;
  v_display  text;
  v_try      int := 0;
begin
  v_username := lower(regexp_replace(
    coalesce(new.raw_user_meta_data ->> 'username', ''), '[^a-z0-9_]', '', 'g'));
  if v_username is null or char_length(v_username) < 3 then
    v_username := 'user_' || substr(new.id::text, 1, 8);
  end if;
  v_display := left(
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), v_username), 40);
  loop
    begin
      insert into public.profiles (id, username, display_name)
      values (new.id, v_username, v_display)
      on conflict (id) do nothing;
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 20 then raise; end if;
      v_username := left(v_username, 20) || '_' || floor(random() * 9000 + 1000)::int;
    end;
  end loop;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 5. Triggers: updated_at, conversation activity, reaction defaults, role guard
-- ----------------------------------------------------------------------------
drop trigger if exists set_profiles_updated_at on public.profiles;
create trigger set_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists set_conversations_updated_at on public.conversations;
create trigger set_conversations_updated_at before update on public.conversations
  for each row execute function public.set_updated_at();

drop trigger if exists set_messages_updated_at on public.messages;
create trigger set_messages_updated_at before update on public.messages
  for each row execute function public.set_updated_at();

drop trigger if exists set_friend_requests_updated_at on public.friend_requests;
create trigger set_friend_requests_updated_at before update on public.friend_requests
  for each row execute function public.set_updated_at();

drop trigger if exists set_community_posts_updated_at on public.community_posts;
create trigger set_community_posts_updated_at before update on public.community_posts
  for each row execute function public.set_updated_at();

drop trigger if exists set_push_subscriptions_updated_at on public.push_subscriptions;
create trigger set_push_subscriptions_updated_at before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

drop trigger if exists set_user_presence_updated_at on public.user_presence;
create trigger set_user_presence_updated_at before update on public.user_presence
  for each row execute function public.set_updated_at();

drop trigger if exists set_communities_updated_at on public.communities;
create trigger set_communities_updated_at before update on public.communities
  for each row execute function public.set_updated_at();

create or replace function public.guard_conversation_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.is_group is distinct from old.is_group
     or new.created_by is distinct from old.created_by then
    raise exception 'Conversation identity fields cannot be changed';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_conversation_update on public.conversations;
create trigger guard_conversation_update
  before update on public.conversations
  for each row execute function public.guard_conversation_update();

-- Keep conversations.updated_at fresh so the chat list sorts by activity.
-- (The app previously relied on updated_at being maintained the same way.)
create or replace function public.touch_conversation()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.conversations set updated_at = now() where id = old.conversation_id;
    return old;
  end if;
  update public.conversations set updated_at = now() where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists touch_conversation_on_message on public.messages;
create trigger touch_conversation_on_message
  after insert or update or delete on public.messages
  for each row execute function public.touch_conversation();

-- Fill message_reactions.conversation_id from the message when the client
-- omits it (the app's Realtime reaction filter runs on conversation_id).
create or replace function public.fill_reaction_conversation()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  select conversation_id into new.conversation_id
  from public.messages where id = new.message_id;
  return new;
end;
$$;

drop trigger if exists fill_reaction_conversation on public.message_reactions;
create trigger fill_reaction_conversation
  before insert on public.message_reactions
  for each row execute function public.fill_reaction_conversation();

create or replace function public.guard_message_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.conversation_id is distinct from old.conversation_id
     or new.sender_id is distinct from old.sender_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Message identity fields cannot be changed';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_message_update on public.messages;
create trigger guard_message_update
  before update on public.messages
  for each row execute function public.guard_message_update();

create or replace function public.guard_message_reaction_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.message_id is distinct from old.message_id
     or new.user_id is distinct from old.user_id
     or new.emoji is distinct from old.emoji
     or new.conversation_id is distinct from old.conversation_id then
    raise exception 'Message reaction identity fields cannot be changed';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_message_reaction_update on public.message_reactions;
create trigger guard_message_reaction_update
  before update on public.message_reactions
  for each row execute function public.guard_message_reaction_update();

create or replace function public.guard_friend_request_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then return new; end if;
  if new.sender_id is distinct from old.sender_id
     or new.recipient_id is distinct from old.recipient_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Friend request participants cannot be changed';
  end if;
  if auth.uid() <> old.recipient_id
     or old.status <> 'pending'
     or new.status not in ('accepted','declined') then
    raise exception 'Only the recipient can respond to a pending friend request';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_friend_request_update on public.friend_requests;
create trigger guard_friend_request_update
  before update on public.friend_requests
  for each row execute function public.guard_friend_request_update();

create or replace function public.guard_community_member_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.community_id is distinct from old.community_id
     or new.user_id is distinct from old.user_id then
    raise exception 'Community membership identity cannot be changed';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_community_member_update on public.community_members;
create trigger guard_community_member_update
  before update on public.community_members
  for each row execute function public.guard_community_member_update();

-- Members may update their own last_read_at, but only group admins (or the
-- service role, auth.uid() is null) may change roles.
create or replace function public.guard_member_role()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.conversation_id is distinct from old.conversation_id
     or new.user_id is distinct from old.user_id then
    raise exception 'Conversation membership identity cannot be changed';
  end if;
  if new.role is distinct from old.role
     and auth.uid() is not null
     and not public.is_group_admin(new.conversation_id, auth.uid()) then
    raise exception 'Only group admins can change member roles';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_member_role on public.conversation_members;
create trigger guard_member_role
  before update on public.conversation_members
  for each row execute function public.guard_member_role();

-- ----------------------------------------------------------------------------
-- 6. Row Level Security
--    Rule: a user only ever sees rows that involve them (or explicitly
--    public app content: profiles for search, community feed, stories).
--    Membership checks run through SECURITY DEFINER helpers (section 0)
--    so policies never recurse into each other's RLS.
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;
alter table public.friend_requests enable row level security;
alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.community_posts enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_reactions enable row level security;
alter table public.notifications enable row level security;
alter table public.user_presence enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.stories enable row level security;
alter table public.story_views enable row level security;
alter table public.user_blocks enable row level security;

-- profiles: readable by signed-in users (people search), writable only by self
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated using (true);
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated with check (id = auth.uid());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- conversations: visible/editable only to members; rename/description = admins
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations
  for select to authenticated
  using (created_by = auth.uid()
         or public.is_conversation_member(id, auth.uid()));
drop policy if exists conversations_insert on public.conversations;
create policy conversations_insert on public.conversations
  for insert to authenticated with check (created_by = auth.uid());
drop policy if exists conversations_update on public.conversations;
create policy conversations_update on public.conversations
  for update to authenticated
  using (public.is_group_admin(id, auth.uid()))
  with check (public.is_group_admin(id, auth.uid()));
drop policy if exists conversations_delete on public.conversations;
create policy conversations_delete on public.conversations
  for delete to authenticated using (created_by = auth.uid());

-- conversation_members: members can see the roster; join self or be added
-- by an admin; leave self or be removed by an admin; role changes guarded
-- by trigger (section 5).
drop policy if exists conversation_members_select on public.conversation_members;
create policy conversation_members_select on public.conversation_members
  for select to authenticated
  using (user_id = auth.uid()
         or public.is_conversation_member(conversation_id, auth.uid()));
drop policy if exists conversation_members_insert on public.conversation_members;
create policy conversation_members_insert on public.conversation_members
  for insert to authenticated
  with check (
    (
      public.is_group_admin(conversation_id, auth.uid())
      and (
        user_id = auth.uid()
        or (
          public.are_friends(auth.uid(), user_id)
          and not public.has_blocked(auth.uid(), user_id)
        )
      )
    )
    or (
      user_id = auth.uid()
      and public.is_direct_conversation_creator(conversation_id, auth.uid())
    )
    or (
      user_id <> auth.uid()
      and public.is_direct_conversation_creator(conversation_id, auth.uid())
      and (
        select count(*) from public.conversation_members cm
        where cm.conversation_id = conversation_members.conversation_id
      ) = 1
      and not public.has_blocked(auth.uid(), user_id)
    )
  );
drop policy if exists conversation_members_update on public.conversation_members;
create policy conversation_members_update on public.conversation_members
  for update to authenticated
  using (user_id = auth.uid() or public.is_group_admin(conversation_id, auth.uid()))
  with check (user_id = auth.uid() or public.is_group_admin(conversation_id, auth.uid()));
drop policy if exists conversation_members_delete on public.conversation_members;
create policy conversation_members_delete on public.conversation_members
  for delete to authenticated
  using (user_id = auth.uid()
         or public.is_group_admin(conversation_id, auth.uid()));

-- messages: members only; send as self; blocked DM partners cannot post;
-- edit your own; delete your own, or any message as a group admin.
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages
  for select to authenticated
  using (public.is_conversation_member(conversation_id, auth.uid()));
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid()
              and public.is_conversation_member(conversation_id, auth.uid())
              and public.direct_chat_not_blocked(conversation_id, auth.uid()));
drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages
  for update to authenticated
  using (sender_id = auth.uid()
         and public.is_conversation_member(conversation_id, auth.uid()))
  with check (sender_id = auth.uid()
              and public.is_conversation_member(conversation_id, auth.uid()));
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages
  for delete to authenticated
  using (sender_id = auth.uid()
         or public.is_group_admin(conversation_id, auth.uid()));

-- message_reactions: members of the conversation, only as yourself.
drop policy if exists message_reactions_select on public.message_reactions;
create policy message_reactions_select on public.message_reactions
  for select to authenticated
  using (public.is_conversation_member(conversation_id, auth.uid()));
drop policy if exists message_reactions_insert on public.message_reactions;
create policy message_reactions_insert on public.message_reactions
  for insert to authenticated
  with check (user_id = auth.uid()
              and public.is_conversation_member(conversation_id, auth.uid()));
drop policy if exists message_reactions_update on public.message_reactions;
create policy message_reactions_update on public.message_reactions
  for update to authenticated
  using (user_id = auth.uid()
         and public.is_conversation_member(conversation_id, auth.uid()))
  with check (user_id = auth.uid()
              and public.is_conversation_member(conversation_id, auth.uid()));
drop policy if exists message_reactions_delete on public.message_reactions;
create policy message_reactions_delete on public.message_reactions
  for delete to authenticated using (user_id = auth.uid());

-- friend_requests: visible to both parties; sender creates; recipient answers.
drop policy if exists friend_requests_select on public.friend_requests;
create policy friend_requests_select on public.friend_requests
  for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());
drop policy if exists friend_requests_insert on public.friend_requests;
create policy friend_requests_insert on public.friend_requests
  for insert to authenticated
  with check (sender_id = auth.uid() and sender_id <> recipient_id
              and status = 'pending'
              and not public.has_blocked(auth.uid(), recipient_id));
drop policy if exists friend_requests_update on public.friend_requests;
create policy friend_requests_update on public.friend_requests
  for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());
drop policy if exists friend_requests_delete on public.friend_requests;
create policy friend_requests_delete on public.friend_requests
  for delete to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());

-- communities / community_members (future multi-community UI; locked down)
drop policy if exists communities_select on public.communities;
create policy communities_select on public.communities
  for select to authenticated using (true);
drop policy if exists communities_insert on public.communities;
create policy communities_insert on public.communities
  for insert to authenticated with check (created_by = auth.uid());
drop policy if exists communities_update on public.communities;
create policy communities_update on public.communities
  for update to authenticated
  using (public.is_community_admin(id, auth.uid()))
  with check (public.is_community_admin(id, auth.uid()));
drop policy if exists communities_delete on public.communities;
create policy communities_delete on public.communities
  for delete to authenticated using (created_by = auth.uid());

drop policy if exists community_members_select on public.community_members;
create policy community_members_select on public.community_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_community_member(community_id, auth.uid()));
drop policy if exists community_members_insert on public.community_members;
create policy community_members_insert on public.community_members
  for insert to authenticated
  with check (
    (user_id = auth.uid() and role = 'member')
    or public.is_community_admin(community_id, auth.uid())
  );
drop policy if exists community_members_update on public.community_members;
create policy community_members_update on public.community_members
  for update to authenticated
  using (public.is_community_admin(community_id, auth.uid()))
  with check (public.is_community_admin(community_id, auth.uid()));
drop policy if exists community_members_delete on public.community_members;
create policy community_members_delete on public.community_members
  for delete to authenticated
  using (user_id = auth.uid() or public.is_community_admin(community_id, auth.uid()));

-- community_posts: public feed for signed-in users; authors manage their own.
drop policy if exists community_posts_select on public.community_posts;
create policy community_posts_select on public.community_posts
  for select to authenticated using (true);
drop policy if exists community_posts_insert on public.community_posts;
create policy community_posts_insert on public.community_posts
  for insert to authenticated with check (author_id = auth.uid());
drop policy if exists community_posts_update on public.community_posts;
create policy community_posts_update on public.community_posts
  for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists community_posts_delete on public.community_posts;
create policy community_posts_delete on public.community_posts
  for delete to authenticated using (author_id = auth.uid());

-- community_comments: signed-in members read all, write/delete their own.
drop policy if exists community_comments_select on public.community_comments;
create policy community_comments_select on public.community_comments
  for select to authenticated using (true);
drop policy if exists community_comments_insert on public.community_comments;
create policy community_comments_insert on public.community_comments
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and (
      parent_id is null
      or exists (
        select 1 from public.community_comments parent
        where parent.id = community_comments.parent_id
          and parent.post_id = community_comments.post_id
      )
    )
  );
drop policy if exists community_comments_delete on public.community_comments;
create policy community_comments_delete on public.community_comments
  for delete to authenticated using (author_id = auth.uid());

-- community_reactions: signed-in members read all, react as themselves.
drop policy if exists community_reactions_select on public.community_reactions;
create policy community_reactions_select on public.community_reactions
  for select to authenticated using (true);
drop policy if exists community_reactions_insert on public.community_reactions;
create policy community_reactions_insert on public.community_reactions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists community_reactions_delete on public.community_reactions;
create policy community_reactions_delete on public.community_reactions
  for delete to authenticated using (user_id = auth.uid());

-- notifications: strictly your own inbox (created by the server with the
-- service-role key, or by yourself in app flows).
drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications
  for select to authenticated using (user_id = auth.uid());
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists notifications_delete on public.notifications;
create policy notifications_delete on public.notifications
  for delete to authenticated using (user_id = auth.uid());

-- user_presence: last-seen data is readable by signed-in users; only you
-- can write your own row.
drop policy if exists user_presence_select on public.user_presence;
create policy user_presence_select on public.user_presence
  for select to authenticated using (true);
drop policy if exists user_presence_insert on public.user_presence;
create policy user_presence_insert on public.user_presence
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists user_presence_update on public.user_presence;
create policy user_presence_update on public.user_presence
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists user_presence_delete on public.user_presence;
create policy user_presence_delete on public.user_presence
  for delete to authenticated using (user_id = auth.uid());

-- push_subscriptions: strictly your own devices.
drop policy if exists push_subscriptions_select on public.push_subscriptions;
create policy push_subscriptions_select on public.push_subscriptions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists push_subscriptions_insert on public.push_subscriptions;
create policy push_subscriptions_insert on public.push_subscriptions
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists push_subscriptions_update on public.push_subscriptions;
create policy push_subscriptions_update on public.push_subscriptions
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists push_subscriptions_delete on public.push_subscriptions;
create policy push_subscriptions_delete on public.push_subscriptions
  for delete to authenticated using (user_id = auth.uid());

-- stories: unexpired stories are visible to signed-in users; authors manage
-- their own; the author can always see their own.
drop policy if exists stories_select on public.stories;
create policy stories_select on public.stories
  for select to authenticated
  using (user_id = auth.uid() or expires_at > now());
drop policy if exists stories_insert on public.stories;
create policy stories_insert on public.stories
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists stories_update on public.stories;
create policy stories_update on public.stories
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists stories_delete on public.stories;
create policy stories_delete on public.stories
  for delete to authenticated using (user_id = auth.uid());

-- story_views: you record your own views; authors can see who viewed.
drop policy if exists story_views_select on public.story_views;
create policy story_views_select on public.story_views
  for select to authenticated
  using (viewer_id = auth.uid()
         or exists (select 1 from public.stories s
                    where s.id = story_id and s.user_id = auth.uid()));
drop policy if exists story_views_insert on public.story_views;
create policy story_views_insert on public.story_views
  for insert to authenticated with check (viewer_id = auth.uid());
drop policy if exists story_views_update on public.story_views;
create policy story_views_update on public.story_views
  for update to authenticated
  using (viewer_id = auth.uid()) with check (viewer_id = auth.uid());
drop policy if exists story_views_delete on public.story_views;
create policy story_views_delete on public.story_views
  for delete to authenticated using (viewer_id = auth.uid());

-- user_blocks: only the blocker can inspect their own block list. The
-- security-definer has_blocked() function enforces DM rules without exposing
-- the block row to the blocked user.
drop policy if exists user_blocks_select on public.user_blocks;
create policy user_blocks_select on public.user_blocks
  for select to authenticated
  using (blocker_id = auth.uid());
drop policy if exists user_blocks_insert on public.user_blocks;
create policy user_blocks_insert on public.user_blocks
  for insert to authenticated
  with check (blocker_id = auth.uid() and blocker_id <> blocked_id);
drop policy if exists user_blocks_delete on public.user_blocks;
create policy user_blocks_delete on public.user_blocks
  for delete to authenticated using (blocker_id = auth.uid());

grant usage on schema public to authenticated;
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.conversations to authenticated;
grant select, insert, update, delete on table public.conversation_members to authenticated;
grant select, insert, update, delete on table public.messages to authenticated;
grant select, insert, update, delete on table public.message_reactions to authenticated;
grant select, insert, update, delete on table public.friend_requests to authenticated;
grant select, insert, update, delete on table public.communities to authenticated;
grant select, insert, update, delete on table public.community_members to authenticated;
grant select, insert, update, delete on table public.community_posts to authenticated;
grant select, insert, delete on table public.community_comments to authenticated;
grant select, insert, delete on table public.community_reactions to authenticated;
grant select, insert, update, delete on table public.notifications to authenticated;
grant select, insert, update, delete on table public.user_presence to authenticated;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;
grant select, insert, update, delete on table public.stories to authenticated;
grant select, insert, update, delete on table public.story_views to authenticated;
grant select, insert, delete on table public.user_blocks to authenticated;

grant usage on schema public to service_role;
grant select on table public.profiles, public.conversation_members to service_role;
grant select, delete on table public.push_subscriptions to service_role;

-- ----------------------------------------------------------------------------
-- 7. Storage buckets + policies (object paths the app actually writes)
--   avatars:    <user_id>/profile.<ext>            (public read, own write)
--   chat-media: <conversation_id>/<user_id>/<file> (members + owner write)
--               community/<user_id>/<file>         (signed-in read, own write)
--   voice-notes:<user_id>/<conversation_id>/<file> (owner + members read)
-- CASE guards UUID casts so the literal 'community' folder cannot cause a
-- cast error during policy evaluation.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('avatars','avatars', true),
       ('chat-media','chat-media', false),
       ('voice-notes','voice-notes', false)
on conflict (id) do update set public = excluded.public;

drop policy if exists avatars_public_read on storage.objects;
create policy avatars_public_read on storage.objects
  for select to public using (bucket_id = 'avatars');
drop policy if exists avatars_write_own on storage.objects;
create policy avatars_write_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars'
              and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists chatmedia_select_member_or_community on storage.objects;
create policy chatmedia_select_member_or_community on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-media' and (
    split_part(name,'/',1) = 'community'
    or case
      when split_part(name,'/',1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.is_conversation_member(split_part(name,'/',1)::uuid, auth.uid())
      else false
    end
  ));
drop policy if exists chatmedia_insert_own on storage.objects;
create policy chatmedia_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-media' and (
    (split_part(name,'/',1) = 'community' and split_part(name,'/',2) = auth.uid()::text)
    or (split_part(name,'/',2) = auth.uid()::text and case
      when split_part(name,'/',1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.is_conversation_member(split_part(name,'/',1)::uuid, auth.uid())
      else false
    end)
  ));
drop policy if exists chatmedia_update_own on storage.objects;
create policy chatmedia_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'chat-media' and (
    (split_part(name,'/',1) = 'community' and split_part(name,'/',2) = auth.uid()::text)
    or (split_part(name,'/',2) = auth.uid()::text and case
      when split_part(name,'/',1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.is_conversation_member(split_part(name,'/',1)::uuid, auth.uid())
      else false
    end)
  ))
  with check (bucket_id = 'chat-media' and (
    (split_part(name,'/',1) = 'community' and split_part(name,'/',2) = auth.uid()::text)
    or (split_part(name,'/',2) = auth.uid()::text and case
      when split_part(name,'/',1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.is_conversation_member(split_part(name,'/',1)::uuid, auth.uid())
      else false
    end)
  ));
drop policy if exists chatmedia_delete_own on storage.objects;
create policy chatmedia_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat-media' and (
    (split_part(name,'/',1) = 'community' and split_part(name,'/',2) = auth.uid()::text)
    or (split_part(name,'/',2) = auth.uid()::text and case
      when split_part(name,'/',1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.is_conversation_member(split_part(name,'/',1)::uuid, auth.uid())
      else false
    end)
  ));

drop policy if exists voicenotes_select_owner_or_member on storage.objects;
create policy voicenotes_select_owner_or_member on storage.objects
  for select to authenticated
  using (bucket_id = 'voice-notes' and (
    split_part(name,'/',1) = auth.uid()::text
    or case
      when split_part(name,'/',2) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.is_conversation_member(split_part(name,'/',2)::uuid, auth.uid())
      else false
    end
  ));
drop policy if exists voicenotes_insert_own on storage.objects;
create policy voicenotes_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'voice-notes'
              and split_part(name,'/',1) = auth.uid()::text);
drop policy if exists voicenotes_delete_own on storage.objects;
create policy voicenotes_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'voice-notes'
         and split_part(name,'/',1) = auth.uid()::text);

-- ----------------------------------------------------------------------------
-- 8. RPCs the app calls
-- ----------------------------------------------------------------------------
drop function if exists public.start_direct_conversation(uuid);
drop function if exists public.create_direct_conversation(uuid);
create or replace function public.create_direct_conversation(other_user_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if other_user_id is null or other_user_id = v_uid then
    raise exception 'Invalid conversation partner';
  end if;
  if not exists (select 1 from public.profiles p where p.id = other_user_id) then
    raise exception 'User not found';
  end if;
  if public.has_blocked(v_uid, other_user_id) then
    raise exception 'This conversation is blocked';
  end if;

  -- Reuse the existing 2-member DM if one already exists.
  select c.id into v_id
  from public.conversations c
  where c.is_group = false
    and exists (select 1 from public.conversation_members m
                where m.conversation_id = c.id and m.user_id = v_uid)
    and exists (select 1 from public.conversation_members m
                where m.conversation_id = c.id and m.user_id = other_user_id)
    and (select count(*) from public.conversation_members m
         where m.conversation_id = c.id) = 2
  limit 1;
  if v_id is not null then return v_id; end if;

  insert into public.conversations (title, is_group, created_by)
  values (null, false, v_uid)
  returning id into v_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_id, v_uid, 'owner'), (v_id, other_user_id, 'member')
  on conflict do nothing;

  return v_id;
end;
$$;

drop function if exists public.create_group_conversation(text, uuid[]);
create or replace function public.create_group_conversation(
  group_title text, member_ids uuid[])
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_member uuid;
  v_members uuid[] := '{}';
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if group_title is null or char_length(btrim(group_title)) < 2
     or char_length(btrim(group_title)) > 60 then
    raise exception 'Group name must be 2-60 characters';
  end if;

  -- Only accepted friends can be added (the UI offers the same list);
  -- duplicates and yourself are removed silently.
  for v_member in select distinct u from unnest(coalesce(member_ids, '{}'::uuid[])) as u
  loop
    if v_member <> v_uid
       and exists (select 1 from public.profiles p where p.id = v_member)
       and public.are_friends(v_uid, v_member)
       and not public.has_blocked(v_uid, v_member) then
      v_members := array_append(v_members, v_member);
    end if;
  end loop;

  insert into public.conversations (title, is_group, created_by)
  values (btrim(group_title), true, v_uid)
  returning id into v_id;

  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_id, v_uid, 'owner');

  if array_length(v_members, 1) > 0 then
    insert into public.conversation_members (conversation_id, user_id, role)
    select v_id, u, 'member' from unnest(v_members) as u
    on conflict do nothing;
  end if;

  return v_id;
end;
$$;

-- Backward-compatible alias (older builds of social.js called this name).
create or replace function public.start_direct_conversation(target_user_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  return public.create_direct_conversation(target_user_id);
end;
$$;

revoke all on function public.create_direct_conversation(uuid) from public, anon;
revoke all on function public.create_group_conversation(text, uuid[]) from public, anon;
revoke all on function public.start_direct_conversation(uuid) from public, anon;
grant execute on function public.create_direct_conversation(uuid) to authenticated;
grant execute on function public.create_group_conversation(text, uuid[]) to authenticated;
grant execute on function public.start_direct_conversation(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Realtime publication + replica identity
--    (full replica identity so DELETE/UPDATE payloads carry old.id etc.)
-- ----------------------------------------------------------------------------
alter table public.messages replica identity full;
alter table public.friend_requests replica identity full;
alter table public.notifications replica identity full;
alter table public.community_posts replica identity full;
alter table public.community_comments replica identity full;
alter table public.community_reactions replica identity full;
alter table public.message_reactions replica identity full;

do $$
declare
  t text;
  tables text[] := array['conversations','conversation_members','messages',
    'message_reactions','friend_requests','community_posts','community_comments',
    'community_reactions','notifications','stories','user_presence'];
begin
  foreach t in array tables loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then
      null; -- already published
    end;
  end loop;
end $$;

-- ============================================================================
-- 9. Web Push fan-out: new message -> Vercel /api/send-push (via pg_net)
-- ----------------------------------------------------------------------------
-- One-time Dashboard setup (Project Settings -> Vault):
--   * secret `push_webhook_url`    = https://YOUR-DOMAIN/api/send-push
--   * secret `push_webhook_secret` = same value as PUSH_SECRET on Vercel
-- Until those secrets exist this trigger is a silent no-op; it never blocks
-- or fails a message insert.
create extension if not exists pg_net with schema extensions;

create or replace function public.queue_message_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_recipients uuid[];
begin
  begin
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'push_webhook_url';
    select decrypted_secret into v_secret
      from vault.decrypted_secrets where name = 'push_webhook_secret';
  exception when others then
    return new;
  end;
  if v_url is null or v_url = '' or v_secret is null or v_secret = '' then
    return new;
  end if;

  select array_agg(m.user_id) into v_recipients
    from public.conversation_members m
   where m.conversation_id = new.conversation_id
     and m.user_id <> new.sender_id;
  if v_recipients is null or cardinality(v_recipients) = 0 then
    return new;
  end if;

  begin
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_secret
      ),
      body := jsonb_build_object(
        'user_ids', to_jsonb(v_recipients),
        'title', 'E-CON',
        'body', 'You have a new message on E-CON.',
        'url', '/',
        'tag', 'econ-msg-' || new.conversation_id::text
      )
    );
  exception when others then
    null; -- never block message delivery because push fan-out failed
  end;
  return new;
end;
$$;

drop trigger if exists messages_push_webhook on public.messages;
create trigger messages_push_webhook
  after insert on public.messages
  for each row execute function public.queue_message_push();

create or replace function public.queue_friend_request_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_sender_name text;
begin
  if new.status <> 'pending' then
    return new;
  end if;

  begin
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'push_webhook_url';
    select decrypted_secret into v_secret
      from vault.decrypted_secrets where name = 'push_webhook_secret';
  exception when others then
    return new;
  end;
  if v_url is null or v_url = '' or v_secret is null or v_secret = '' then
    return new;
  end if;

  select coalesce(nullif(p.display_name, ''), nullif(p.username, ''), 'Someone')
    into v_sender_name
    from public.profiles p
   where p.id = new.sender_id;
  v_sender_name := coalesce(v_sender_name, 'Someone');

  begin
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_secret
      ),
      body := jsonb_build_object(
        'user_id', new.recipient_id,
        'title', 'New friend request',
        'body', v_sender_name || ' sent you a friend request.',
        'url', '/',
        'tag', 'econ-friend-' || new.id::text
      )
    );
  exception when others then
    null; -- never block a friend request because push fan-out failed
  end;
  return new;
end;
$$;

drop trigger if exists friend_requests_push_webhook on public.friend_requests;
create trigger friend_requests_push_webhook
  after insert on public.friend_requests
  for each row execute function public.queue_friend_request_push();

-- ============================================================================
-- DASHBOARD-ONLY FOLLOW-UPS (cannot be done in SQL)
--   1. Authentication -> Providers/Templates: configure the signup
--      confirmation + password-reset email templates/SMTP.
--   2. Web Push: generate a VAPID key pair; put VAPID_PUBLIC_KEY in the
--      frontend push.js and VAPID_PRIVATE_KEY + VAPID_SUBJECT + PUSH_SECRET
--      only in the Vercel server environment (see api/send-push.js). Then add
--      Vault secrets push_webhook_url / push_webhook_secret (section 9) so
--      new messages fan out automatically.
--   3. Calls: default ICE config uses public STUN only. For reliable calls
--      on restrictive NATs, provision TURN credentials (e.g. Metered /
--      Twilio / Cloudflare) and add them to rtcConfig in script.module.js
--      from a server-issued, short-lived credential endpoint.
--   4. Legacy groups: created_by/role backfill (optional, review first):
--        update public.conversations c set created_by = (
--          select m.user_id from public.conversation_members m
--          where m.conversation_id = c.id order by m.joined_at limit 1)
--        where c.is_group and c.created_by is null;
--        update public.conversation_members m set role = 'owner'
--        from public.conversations c
--        where c.id = m.conversation_id and m.user_id = c.created_by
--          and m.role = 'member';
--   5. Verify (SQL Editor):
--        select tablename from pg_tables where schemaname = 'public' order by 1;
--        select * from pg_policies where schemaname = 'public' order by tablename, policyname;
-- ============================================================================
