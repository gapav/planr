-- Production bootstrap script for Plannr
-- GENERATED FILE — do not edit by hand. Run `npm run db:bootstrap` after
-- adding a migration. supabase/migrations/ stays the source of truth; this
-- file is only their concatenation in filename order, so a brand-new, empty
-- production Supabase project can be built with a single SQL Editor paste.
--
-- Why the explicit COMMITs below: the SQL Editor runs a multi-statement paste
-- as a single implicit transaction, and the migrations listed here add an enum
-- value via ALTER TYPE ... ADD VALUE, which Postgres cannot use until that
-- transaction commits. Each is followed by a COMMIT that closes the
-- transaction; everything after it runs in a fresh implicit one.
--   202609020006
--   202609020009
--   202610050001

-- ============================================================
-- 202609020001_initial.sql
-- ============================================================
create extension if not exists pgcrypto;
create extension if not exists citext;

do $$ begin
  create type public.team_role as enum ('admin', 'coach');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.session_status as enum ('draft', 'published');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.session_item_kind as enum ('exercise', 'custom');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.exercise_media_kind as enum ('image', 'youtube', 'vimeo', 'video');
exception when duplicate_object then null; end $$;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email citext not null,
  full_name text not null default 'Coach',
  avatar_url text,
  is_global_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 3 and 120),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.team_memberships (
  team_id uuid not null references public.teams(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role public.team_role not null default 'coach',
  joined_at timestamptz not null default now(),
  primary key (team_id, profile_id)
);

create table public.team_invitations (
  id uuid primary key default gen_random_uuid(),
  token uuid not null default gen_random_uuid() unique,
  team_id uuid not null references public.teams(id) on delete cascade,
  email citext not null,
  role public.team_role not null default 'coach',
  invited_by uuid not null references public.profiles(id),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 3 and 140),
  description text not null check (char_length(trim(description)) >= 10),
  media_url text not null check (media_url ~ '^https://'),
  media_kind public.exercise_media_kind not null,
  thumbnail_url text,
  created_by uuid not null references public.profiles(id),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  title text not null default 'Untitled session',
  starts_at timestamptz,
  venue text not null default '',
  planned_duration_minutes integer not null default 90 check (planned_duration_minutes between 1 and 360),
  objective text not null default '',
  notes text not null default '',
  status public.session_status not null default 'draft',
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.session_blocks (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 100),
  position integer not null check (position >= 0),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, position) deferrable initially deferred
);

create table public.session_items (
  id uuid primary key default gen_random_uuid(),
  block_id uuid not null references public.session_blocks(id) on delete cascade,
  kind public.session_item_kind not null,
  exercise_id uuid references public.exercises(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 140),
  description text not null default '',
  media_url text,
  thumbnail_url text,
  duration_minutes integer not null default 10 check (duration_minutes between 1 and 180),
  coaching_notes text not null default '',
  position integer not null check (position >= 0),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (block_id, position) deferrable initially deferred
);

create index idx_memberships_profile on public.team_memberships(profile_id, team_id);
create index idx_invitations_team on public.team_invitations(team_id, accepted_at);
create index idx_invitations_email on public.team_invitations(email, accepted_at);
create index idx_exercises_active_created on public.exercises(created_at desc) where archived_at is null;
create index idx_exercises_author on public.exercises(created_by);
create index idx_sessions_team_status_start on public.sessions(team_id, status, starts_at);
create index idx_sessions_team_updated on public.sessions(team_id, updated_at desc);
create index idx_blocks_session_position on public.session_blocks(session_id, position);
create index idx_items_block_position on public.session_items(block_id, position);

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger teams_touch before update on public.teams for each row execute function public.touch_updated_at();
create trigger exercises_touch before update on public.exercises for each row execute function public.touch_updated_at();
create trigger sessions_touch before update on public.sessions for each row execute function public.touch_updated_at();
create trigger blocks_touch before update on public.session_blocks for each row execute function public.touch_updated_at();
create trigger items_touch before update on public.session_items for each row execute function public.touch_updated_at();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, 'Coach'), '@', 1)))
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;
create trigger auth_user_created after insert or update of email on auth.users for each row execute function public.handle_new_user();

create or replace function public.is_global_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_global_admin from public.profiles where id = auth.uid()), false)
$$;
create or replace function public.is_team_member(target_team_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.team_memberships where team_id = target_team_id and profile_id = auth.uid())
$$;
create or replace function public.is_team_admin(target_team_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.team_memberships where team_id = target_team_id and profile_id = auth.uid() and role = 'admin')
$$;
create or replace function public.shares_team(target_profile_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from public.team_memberships mine
    join public.team_memberships theirs on theirs.team_id = mine.team_id
    where mine.profile_id = auth.uid() and theirs.profile_id = target_profile_id
  )
$$;
create or replace function public.can_access_session(target_session_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.sessions where id = target_session_id and public.is_team_member(team_id))
$$;
create or replace function public.can_access_block(target_block_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.session_blocks where id = target_block_id and public.can_access_session(session_id))
$$;
create or replace function public.can_access_session_topic(topic text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare target_id uuid;
begin
  if topic !~ '^session:[0-9a-fA-F-]{36}$' then return false; end if;
  target_id := split_part(topic, ':', 2)::uuid;
  return public.can_access_session(target_id);
exception when others then return false;
end;
$$;

create or replace function public.create_team(team_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare new_team_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if char_length(trim(team_name)) < 3 then raise exception 'Team name is too short'; end if;
  insert into public.teams(name, created_by) values (trim(team_name), auth.uid()) returning id into new_team_id;
  insert into public.team_memberships(team_id, profile_id, role) values (new_team_id, auth.uid(), 'admin');
  return new_team_id;
end;
$$;

create or replace function public.accept_team_invitation(invitation_token uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare invitation public.team_invitations%rowtype; current_email citext;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  current_email := lower(coalesce(auth.jwt() ->> 'email', ''))::citext;
  select * into invitation from public.team_invitations where token = invitation_token for update;
  if not found then raise exception 'Invitation not found'; end if;
  if invitation.accepted_at is not null then raise exception 'Invitation has already been used'; end if;
  if invitation.expires_at <= now() then raise exception 'Invitation has expired'; end if;
  if lower(invitation.email::text)::citext <> current_email then raise exception 'Invitation belongs to another email address'; end if;
  insert into public.team_memberships(team_id, profile_id, role) values (invitation.team_id, auth.uid(), invitation.role)
  on conflict (team_id, profile_id) do update set role = excluded.role;
  update public.team_invitations set accepted_at = now(), accepted_by = auth.uid() where id = invitation.id;
  return invitation.team_id;
end;
$$;

create or replace function public.publish_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;
  if not found or not public.is_team_member(target.team_id) then raise exception 'Session not found'; end if;
  if length(trim(target.title)) = 0 then raise exception 'Add a session title'; end if;
  if target.starts_at is null then raise exception 'Choose a date and time'; end if;
  if not exists(select 1 from public.session_blocks where session_id = target.id) then raise exception 'Add at least one block'; end if;
  update public.sessions set status = 'published', updated_by = auth.uid() where id = target.id;
end;
$$;

create or replace function public.reorder_session_blocks(target_session_id uuid, ordered_block_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_access_session(target_session_id) then raise exception 'Session not found'; end if;
  if array_length(ordered_block_ids, 1) is distinct from (select count(*)::integer from public.session_blocks where session_id = target_session_id) then raise exception 'Block list is incomplete'; end if;
  set constraints session_blocks_session_id_position_key deferred;
  update public.session_blocks b set position = ordering.position - 1, updated_by = auth.uid()
  from unnest(ordered_block_ids) with ordinality as ordering(id, position)
  where b.id = ordering.id and b.session_id = target_session_id;
end;
$$;
create or replace function public.reorder_block_items(target_block_id uuid, ordered_item_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_access_block(target_block_id) then raise exception 'Block not found'; end if;
  if array_length(ordered_item_ids, 1) is distinct from (select count(*)::integer from public.session_items where block_id = target_block_id) then raise exception 'Item list is incomplete'; end if;
  set constraints session_items_block_id_position_key deferred;
  update public.session_items i set position = ordering.position - 1, updated_by = auth.uid()
  from unnest(ordered_item_ids) with ordinality as ordering(id, position)
  where i.id = ordering.id and i.block_id = target_block_id;
end;
$$;

create or replace function public.protect_last_team_admin() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists(select 1 from public.teams where id = old.team_id) then return old; end if;
  if old.role = 'admin' then
    if (tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.role <> 'admin')) and
      not exists(select 1 from public.team_memberships where team_id = old.team_id and profile_id <> old.profile_id and role = 'admin')
    then raise exception 'Every team must keep at least one admin'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger protect_last_admin before delete or update of role on public.team_memberships for each row execute function public.protect_last_team_admin();

create or replace function public.validate_session_publish_transition() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'published' and old.status = 'draft' then
    if length(trim(new.title)) = 0 then raise exception 'Add a session title'; end if;
    if new.starts_at is null then raise exception 'Choose a date and time'; end if;
    if not exists(select 1 from public.session_blocks where session_id = new.id) then raise exception 'Add at least one block'; end if;
  end if;
  return new;
end;
$$;
create trigger validate_publish before update of status on public.sessions for each row execute function public.validate_session_publish_transition();

alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_memberships enable row level security;
alter table public.team_invitations enable row level security;
alter table public.exercises enable row level security;
alter table public.sessions enable row level security;
alter table public.session_blocks enable row level security;
alter table public.session_items enable row level security;

create policy profiles_read_shared on public.profiles for select to authenticated using (id = auth.uid() or public.shares_team(id) or public.is_global_admin());
create policy profiles_update_self on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy teams_read_member on public.teams for select to authenticated using (public.is_team_member(id));
create policy teams_update_admin on public.teams for update to authenticated using (public.is_team_admin(id)) with check (public.is_team_admin(id));
create policy teams_delete_admin on public.teams for delete to authenticated using (public.is_team_admin(id));
create policy memberships_read_team on public.team_memberships for select to authenticated using (public.is_team_member(team_id));
create policy memberships_add_admin on public.team_memberships for insert to authenticated with check (public.is_team_admin(team_id));
create policy memberships_update_admin on public.team_memberships for update to authenticated using (public.is_team_admin(team_id)) with check (public.is_team_admin(team_id));
create policy memberships_delete_admin on public.team_memberships for delete to authenticated using (public.is_team_admin(team_id));
create policy invitations_read on public.team_invitations for select to authenticated using (public.is_team_admin(team_id) or lower(email::text) = lower(coalesce(auth.jwt() ->> 'email', '')));
create policy invitations_add_admin on public.team_invitations for insert to authenticated with check (public.is_team_admin(team_id) and invited_by = auth.uid());
create policy invitations_delete_admin on public.team_invitations for delete to authenticated using (public.is_team_admin(team_id));
create policy exercises_public_read on public.exercises for select to anon, authenticated using (archived_at is null or created_by = auth.uid() or public.is_global_admin());
create policy exercises_add_signed_in on public.exercises for insert to authenticated with check (created_by = auth.uid());
create policy exercises_edit_owner on public.exercises for update to authenticated using (created_by = auth.uid() or public.is_global_admin()) with check (created_by = auth.uid() or public.is_global_admin());
create policy sessions_read_team on public.sessions for select to authenticated using (public.is_team_member(team_id));
create policy sessions_add_team on public.sessions for insert to authenticated with check (public.is_team_member(team_id) and created_by = auth.uid() and updated_by = auth.uid());
create policy sessions_edit_team on public.sessions for update to authenticated using (public.is_team_member(team_id)) with check (public.is_team_member(team_id) and updated_by = auth.uid());
create policy sessions_delete_team on public.sessions for delete to authenticated using (public.is_team_member(team_id));
create policy blocks_read_team on public.session_blocks for select to authenticated using (public.can_access_session(session_id));
create policy blocks_add_team on public.session_blocks for insert to authenticated with check (public.can_access_session(session_id) and updated_by = auth.uid());
create policy blocks_edit_team on public.session_blocks for update to authenticated using (public.can_access_session(session_id)) with check (public.can_access_session(session_id) and updated_by = auth.uid());
create policy blocks_delete_team on public.session_blocks for delete to authenticated using (public.can_access_session(session_id));
create policy items_read_team on public.session_items for select to authenticated using (public.can_access_block(block_id));
create policy items_add_team on public.session_items for insert to authenticated with check (public.can_access_block(block_id) and updated_by = auth.uid());
create policy items_edit_team on public.session_items for update to authenticated using (public.can_access_block(block_id)) with check (public.can_access_block(block_id) and updated_by = auth.uid());
create policy items_delete_team on public.session_items for delete to authenticated using (public.can_access_block(block_id));

revoke all on all tables in schema public from anon, authenticated;
grant select on public.exercises to anon, authenticated;
grant insert, update on public.exercises to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update, delete on public.teams to authenticated;
grant select, insert, update, delete on public.team_memberships to authenticated;
grant select, insert, delete on public.team_invitations to authenticated;
grant select, insert, update, delete on public.sessions, public.session_blocks, public.session_items to authenticated;
revoke execute on function public.create_team(text), public.accept_team_invitation(uuid), public.publish_session(uuid), public.reorder_session_blocks(uuid, uuid[]), public.reorder_block_items(uuid, uuid[]) from public, anon;
grant execute on function public.create_team(text), public.accept_team_invitation(uuid), public.publish_session(uuid), public.reorder_session_blocks(uuid, uuid[]), public.reorder_block_items(uuid, uuid[]) to authenticated;

create or replace function public.broadcast_session_change() returns trigger
language plpgsql security definer set search_path = public, realtime as $$
declare target_session_id uuid;
begin
  if tg_table_name = 'sessions' then target_session_id := coalesce(new.id, old.id);
  elsif tg_table_name = 'session_blocks' then target_session_id := coalesce(new.session_id, old.session_id);
  else select session_id into target_session_id from public.session_blocks where id = coalesce(new.block_id, old.block_id); end if;
  if target_session_id is not null then
    perform realtime.broadcast_changes('session:' || target_session_id::text, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger sessions_broadcast after insert or update or delete on public.sessions for each row execute function public.broadcast_session_change();
create trigger blocks_broadcast after insert or update or delete on public.session_blocks for each row execute function public.broadcast_session_change();
create trigger items_broadcast after insert or update or delete on public.session_items for each row execute function public.broadcast_session_change();

-- Supabase owns this managed table and enables RLS on it by default.
-- Project migrations may add authorization policies but cannot alter the table.
create policy grep_realtime_read on realtime.messages for select to authenticated using (public.can_access_session_topic(realtime.topic()));
create policy grep_realtime_write on realtime.messages for insert to authenticated with check (public.can_access_session_topic(realtime.topic()));

-- After the first owner signs in, promote them once from the SQL editor:
-- update public.profiles set is_global_admin = true where email = 'owner@example.com';

-- ============================================================
-- 202609020002_exercise_categories.sql
-- ============================================================
alter table public.exercises
  add column if not exists category text not null default 'Angrep'
  check (category in ('Forsvar', 'Angrep', 'Målvakt', 'Fysisk', 'Leker'));

create index if not exists idx_exercises_active_category
  on public.exercises(category, created_at desc)
  where archived_at is null;

-- Make the new column available to PostgREST immediately when this migration
-- is run directly in the hosted Supabase SQL editor.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020003_player_rosters_and_live_sessions.sql
-- ============================================================
do $$ begin
  create type public.session_grouping_kind as enum ('teams', 'pairs');
exception when duplicate_object then null; end $$;

create table public.team_players (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 2 and 140),
  email citext,
  jersey_number text,
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index team_players_team_email_key on public.team_players(team_id, email) where email is not null;
create unique index team_players_team_external_id_key on public.team_players(team_id, external_id) where external_id is not null;
create index team_players_team_name on public.team_players(team_id, full_name);

create table public.session_attendance (
  session_id uuid not null references public.sessions(id) on delete cascade,
  player_id uuid not null references public.team_players(id) on delete cascade,
  is_present boolean not null default false,
  checked_in_at timestamptz,
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (session_id, player_id)
);

create table public.session_groupings (
  session_id uuid not null references public.sessions(id) on delete cascade,
  kind public.session_grouping_kind not null,
  groups jsonb not null default '[]'::jsonb check (jsonb_typeof(groups) = 'array'),
  generated_by uuid not null references public.profiles(id),
  generated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (session_id, kind)
);

create trigger team_players_touch before update on public.team_players for each row execute function public.touch_updated_at();
create trigger attendance_touch before update on public.session_attendance for each row execute function public.touch_updated_at();
create trigger groupings_touch before update on public.session_groupings for each row execute function public.touch_updated_at();

create or replace function public.player_belongs_to_session(target_session_id uuid, target_player_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from public.team_players player
    join public.sessions session on session.team_id = player.team_id
    where session.id = target_session_id and player.id = target_player_id
  )
$$;

alter table public.team_players enable row level security;
alter table public.session_attendance enable row level security;
alter table public.session_groupings enable row level security;

create policy team_players_read_member on public.team_players for select to authenticated using (public.is_team_member(team_id));
create policy team_players_add_admin on public.team_players for insert to authenticated with check (public.is_team_admin(team_id));
create policy team_players_edit_admin on public.team_players for update to authenticated using (public.is_team_admin(team_id)) with check (public.is_team_admin(team_id));
create policy team_players_delete_admin on public.team_players for delete to authenticated using (public.is_team_admin(team_id));

create policy attendance_read_team on public.session_attendance for select to authenticated using (public.can_access_session(session_id));
create policy attendance_add_team on public.session_attendance for insert to authenticated with check (
  public.can_access_session(session_id)
  and updated_by = auth.uid()
  and public.player_belongs_to_session(session_id, player_id)
);
create policy attendance_edit_team on public.session_attendance for update to authenticated using (public.can_access_session(session_id)) with check (public.can_access_session(session_id) and public.player_belongs_to_session(session_id, player_id) and updated_by = auth.uid());
create policy attendance_delete_team on public.session_attendance for delete to authenticated using (public.can_access_session(session_id));

create policy groupings_read_team on public.session_groupings for select to authenticated using (public.can_access_session(session_id));
create policy groupings_add_team on public.session_groupings for insert to authenticated with check (public.can_access_session(session_id) and generated_by = auth.uid());
create policy groupings_edit_team on public.session_groupings for update to authenticated using (public.can_access_session(session_id)) with check (public.can_access_session(session_id) and generated_by = auth.uid());
create policy groupings_delete_team on public.session_groupings for delete to authenticated using (public.can_access_session(session_id));

revoke all on public.team_players, public.session_attendance, public.session_groupings from anon, authenticated;
grant select, insert, update, delete on public.team_players, public.session_attendance, public.session_groupings to authenticated;
revoke execute on function public.player_belongs_to_session(uuid, uuid) from public, anon;
grant execute on function public.player_belongs_to_session(uuid, uuid) to authenticated;

-- ============================================================
-- 202609020004_minimize_player_names.sql
-- ============================================================
create or replace function public.minimize_team_player_name() returns trigger
language plpgsql set search_path = public as $$
declare
  name_parts text[];
  part_count integer;
begin
  name_parts := regexp_split_to_array(trim(new.full_name), E'\\s+');
  part_count := coalesce(array_length(name_parts, 1), 0);

  if part_count > 1 then
    new.full_name := name_parts[1] || ' ' || upper(left(name_parts[part_count], 1)) || '.';
  elsif part_count = 1 then
    new.full_name := name_parts[1];
  end if;

  return new;
end;
$$;

-- Minimize player names that may already have been imported.
with minimized as (
  select
    id,
    regexp_split_to_array(trim(full_name), E'\\s+') as name_parts
  from public.team_players
)
update public.team_players player
set full_name = case
  when array_length(minimized.name_parts, 1) > 1
    then minimized.name_parts[1] || ' ' || upper(left(minimized.name_parts[array_length(minimized.name_parts, 1)], 1)) || '.'
  else minimized.name_parts[1]
end
from minimized
where player.id = minimized.id;

-- Remove identifiers that are not needed for planning sessions.
drop index if exists public.team_players_team_email_key;
drop index if exists public.team_players_team_external_id_key;
alter table public.team_players drop column if exists email;
alter table public.team_players drop column if exists external_id;

drop trigger if exists team_players_minimize_name on public.team_players;
create trigger team_players_minimize_name
before insert or update of full_name on public.team_players
for each row execute function public.minimize_team_player_name();

revoke execute on function public.minimize_team_player_name() from public, anon, authenticated;

-- ============================================================
-- 202609020005_optional_exercise_media.sql
-- ============================================================
-- Exercises can be shared as text-only coaching instructions.
alter table public.exercises
  alter column media_url drop not null,
  alter column media_kind drop not null;

-- Make the updated columns available to PostgREST when run in the SQL editor.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020006_in_progress_session_status.sql
-- ============================================================
alter type public.session_status add value if not exists 'in_progress';

-- ============================================================
-- Commit the enum addition from 202609020006 before it is used below.
-- ============================================================
commit;

-- ============================================================
-- 202609020007_start_session_workflow.sql
-- ============================================================
alter table public.sessions
  add column if not exists started_at timestamptz,
  add column if not exists grouping_kind public.session_grouping_kind;

create or replace function public.start_session(
  target_session_id uuid,
  selected_grouping_kind public.session_grouping_kind
) returns void
language plpgsql security definer set search_path = public as $$
declare
  target public.sessions%rowtype;
  selected_groups jsonb;
  present_count integer;
  grouped_count integer;
  grouped_total_count integer;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Session not found';
  end if;
  if target.status <> 'published' then
    raise exception 'Only a published session can be started';
  end if;

  select groups into selected_groups
  from public.session_groupings
  where session_id = target_session_id and kind = selected_grouping_kind;

  if selected_groups is null or jsonb_array_length(selected_groups) = 0 then
    raise exception 'Generate groups before starting the workout';
  end if;

  select count(*) into present_count
  from public.session_attendance
  where session_id = target_session_id and is_present;

  select count(distinct grouped_player.id) into grouped_count
  from jsonb_array_elements(selected_groups) as generated_group,
       jsonb_array_elements_text(generated_group -> 'playerIds') as grouped_player(id)
  join public.session_attendance attendance
    on attendance.session_id = target_session_id
   and attendance.player_id::text = grouped_player.id
   and attendance.is_present;

  select count(*) into grouped_total_count
  from jsonb_array_elements(selected_groups) as generated_group,
       jsonb_array_elements_text(generated_group -> 'playerIds') as grouped_player(id);

  if present_count < 2 or grouped_count <> present_count or grouped_total_count <> present_count then
    raise exception 'Attendance changed — generate groups again';
  end if;

  update public.sessions
  set status = 'in_progress',
      started_at = now(),
      grouping_kind = selected_grouping_kind,
      updated_by = auth.uid()
  where id = target_session_id;
end;
$$;

revoke execute on function public.start_session(uuid, public.session_grouping_kind) from public, anon;
grant execute on function public.start_session(uuid, public.session_grouping_kind) to authenticated;

create or replace function public.prevent_in_progress_session_changes() returns trigger
language plpgsql set search_path = public as $$
declare
  target_session_id uuid;
begin
  if tg_table_name = 'sessions' then
    target_session_id := case when tg_op = 'DELETE' then old.id else new.id end;
  elsif tg_table_name = 'session_blocks' then
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  elsif tg_table_name = 'session_items' then
    select session_id into target_session_id
    from public.session_blocks
    where id = case when tg_op = 'DELETE' then old.block_id else new.block_id end;
  else
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  end if;

  if exists(
    select 1 from public.sessions
    where id = target_session_id and status = 'in_progress'
  ) then
    raise exception 'This workout is in progress and is locked';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists sessions_lock_in_progress on public.sessions;
create trigger sessions_lock_in_progress
before update or delete on public.sessions
for each row execute function public.prevent_in_progress_session_changes();

drop trigger if exists blocks_lock_in_progress on public.session_blocks;
create trigger blocks_lock_in_progress
before insert or update or delete on public.session_blocks
for each row execute function public.prevent_in_progress_session_changes();

drop trigger if exists items_lock_in_progress on public.session_items;
create trigger items_lock_in_progress
before insert or update or delete on public.session_items
for each row execute function public.prevent_in_progress_session_changes();

drop trigger if exists attendance_lock_in_progress on public.session_attendance;
create trigger attendance_lock_in_progress
before insert or update or delete on public.session_attendance
for each row execute function public.prevent_in_progress_session_changes();

drop trigger if exists groupings_lock_in_progress on public.session_groupings;
create trigger groupings_lock_in_progress
before insert or update or delete on public.session_groupings
for each row execute function public.prevent_in_progress_session_changes();

revoke execute on function public.prevent_in_progress_session_changes() from public, anon, authenticated;

-- Make the new RPC visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020008_session_block_notes.sql
-- ============================================================
alter table public.session_blocks
  add column if not exists notes text not null default '';

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020009_completed_session_status.sql
-- ============================================================
-- A finished workout leaves the live view and becomes a locked record.
-- The value is added on its own so the transaction can commit before
-- 202609020010 uses it.
alter type public.session_status add value if not exists 'completed';

-- ============================================================
-- Commit the enum addition from 202609020009 before it is used below.
-- ============================================================
commit;

-- ============================================================
-- 202609020010_finish_session_workflow.sql
-- ============================================================
alter table public.sessions
  add column if not exists completed_at timestamptz;

-- Finishing is the only write allowed against an in-progress session, so it
-- opens the lock for exactly one session id, for the length of this
-- transaction only.
create or replace function public.finish_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Session not found';
  end if;
  if target.status <> 'in_progress' then
    raise exception 'Only a workout in progress can be finished';
  end if;

  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions
  set status = 'completed',
      completed_at = now(),
      updated_by = auth.uid()
  where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

revoke execute on function public.finish_session(uuid) from public, anon;
grant execute on function public.finish_session(uuid) to authenticated;

-- A finished workout stays locked: the plan, attendance and groups are the
-- record of what happened. Deleting the session row itself is still allowed so
-- a team can remove a workout entirely; the cascade reaches the child rows
-- after the parent is gone, so their triggers see no locked session.
create or replace function public.prevent_in_progress_session_changes() returns trigger
language plpgsql set search_path = public as $$
declare
  target_session_id uuid;
  locked_status public.session_status;
begin
  if tg_table_name = 'sessions' then
    target_session_id := case when tg_op = 'DELETE' then old.id else new.id end;
  elsif tg_table_name = 'session_blocks' then
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  elsif tg_table_name = 'session_items' then
    select session_id into target_session_id
    from public.session_blocks
    where id = case when tg_op = 'DELETE' then old.block_id else new.block_id end;
  else
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  end if;

  if target_session_id is not null
     and coalesce(current_setting('plannr.unlocked_session', true), '') = target_session_id::text
  then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  select status into locked_status
  from public.sessions
  where id = target_session_id and status in ('in_progress', 'completed');

  if locked_status = 'in_progress' then
    raise exception 'This workout is in progress and is locked';
  elsif locked_status = 'completed' and not (tg_table_name = 'sessions' and tg_op = 'DELETE') then
    raise exception 'This workout is finished and is locked';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke execute on function public.prevent_in_progress_session_changes() from public, anon, authenticated;

-- Make the new RPC and column visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020011_password_auth.sql
-- ============================================================
-- Password sign-in replaces magic links. An administrator creates a coach's
-- account in the Supabase dashboard with a temporary password, so the first
-- sign-in has to force them to choose their own.
alter table public.profiles
  add column if not exists must_set_password boolean not null default true;

-- Accounts that predate this migration already chose their own credentials.
update public.profiles set must_set_password = false;

-- The table-wide update grant let any authenticated user set is_global_admin on
-- their own row, which profiles_update_self permits. Narrow it to the columns a
-- coach may actually write about themselves.
revoke update on public.profiles from authenticated;
grant update (full_name, avatar_url, must_set_password) on public.profiles to authenticated;

-- ============================================================
-- 202609020012_shooting_skills_exercise_category.sql
-- ============================================================
alter table public.exercises
  drop constraint if exists exercises_category_check;

alter table public.exercises
  add constraint exercises_category_check
  check (category in ('Forsvar', 'Angrep', 'Skuddferdigheter', 'Målvakt', 'Fysisk', 'Leker'));

-- Make the updated constraint visible to PostgREST immediately when this
-- migration is run directly in the hosted Supabase SQL editor.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020013_exercise_video_uploads.sql
-- ============================================================
-- Public exercise videos are limited to small MP4 clips. Storage enforces the
-- same 5 MB limit as the exercise form, so clients cannot bypass it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exercise-videos', 'exercise-videos', true, 5242880, array['video/mp4']::text[])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists exercise_videos_insert_own on storage.objects;
create policy exercise_videos_insert_own
on storage.objects for insert to authenticated
with check (
  bucket_id = 'exercise-videos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists exercise_videos_delete_own on storage.objects;
create policy exercise_videos_delete_own
on storage.objects for delete to authenticated
using (
  bucket_id = 'exercise-videos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- ============================================================
-- 202609020014_undo_session_start.sql
-- ============================================================
-- Let a coach recover from starting the wrong workout or briefly testing the
-- live runner. Attendance and generated groups remain available for setup.
create or replace function public.undo_session_start(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Session not found';
  end if;
  if target.status <> 'in_progress' then
    raise exception 'Only a workout in progress can be reset';
  end if;

  -- The existing lock trigger allows only the session named in this
  -- transaction-local setting to change.
  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions
  set status = 'published',
      started_at = null,
      completed_at = null,
      grouping_kind = null,
      updated_by = auth.uid()
  where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

revoke execute on function public.undo_session_start(uuid) from public, anon;
grant execute on function public.undo_session_start(uuid) to authenticated;

-- Make the new RPC visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020016_norwegian_messages_image_uploads_and_skip_setup.sql
-- ============================================================
-- Norwegian user-facing database messages, image uploads and starting a
-- workout without setup.
--
-- These three changes shipped together and are merged into one migration so
-- there is exactly one ordering: every function below is `create or replace`,
-- and split across files sharing a version number the last one applied would
-- win, which risks reinstating an English message.
--
-- Earlier migrations may already be applied, so functions are replaced whole
-- and keep their signatures, grants and behavior — only the messages change.

-- Keep the existing bucket so videos uploaded after migration 013 retain their
-- public URLs, and extend it with browser-safe image formats.
update storage.buckets
set allowed_mime_types = array[
  'video/mp4',
  'image/jpeg',
  'image/png',
  'image/webp'
]::text[],
    file_size_limit = 5242880
where id = 'exercise-videos';

-- Coaches may intentionally run a workout without tracking attendance or
-- generating groups. Existing setup data is preserved so Undo start can
-- return to it, but grouping_kind stays null to mark that it was not used.
create or replace function public.start_session_without_setup(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;
  if target.status <> 'published' then
    raise exception 'Bare en publisert økt kan startes';
  end if;

  update public.sessions
  set status = 'in_progress',
      started_at = now(),
      completed_at = null,
      grouping_kind = null,
      updated_by = auth.uid()
  where id = target_session_id;
end;
$$;

revoke execute on function public.start_session_without_setup(uuid) from public, anon;
grant execute on function public.start_session_without_setup(uuid) to authenticated;

alter table public.profiles alter column full_name set default 'Trener';

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, 'Trener'), '@', 1)))
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

create or replace function public.create_team(team_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare new_team_id uuid;
begin
  if auth.uid() is null then raise exception 'Du må være logget inn'; end if;
  if char_length(trim(team_name)) < 3 then raise exception 'Lagnavnet er for kort'; end if;
  insert into public.teams(name, created_by) values (trim(team_name), auth.uid()) returning id into new_team_id;
  insert into public.team_memberships(team_id, profile_id, role) values (new_team_id, auth.uid(), 'admin');
  return new_team_id;
end;
$$;

create or replace function public.accept_team_invitation(invitation_token uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare invitation public.team_invitations%rowtype; current_email citext;
begin
  if auth.uid() is null then raise exception 'Du må være logget inn'; end if;
  current_email := lower(coalesce(auth.jwt() ->> 'email', ''))::citext;
  select * into invitation from public.team_invitations where token = invitation_token for update;
  if not found then raise exception 'Invitasjonen ble ikke funnet'; end if;
  if invitation.accepted_at is not null then raise exception 'Invitasjonen er allerede brukt'; end if;
  if invitation.expires_at <= now() then raise exception 'Invitasjonen har utløpt'; end if;
  if lower(invitation.email::text)::citext <> current_email then raise exception 'Invitasjonen tilhører en annen e-postadresse'; end if;
  insert into public.team_memberships(team_id, profile_id, role) values (invitation.team_id, auth.uid(), invitation.role)
  on conflict (team_id, profile_id) do update set role = excluded.role;
  update public.team_invitations set accepted_at = now(), accepted_by = auth.uid() where id = invitation.id;
  return invitation.team_id;
end;
$$;

create or replace function public.publish_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;
  if not found or not public.is_team_member(target.team_id) then raise exception 'Økten ble ikke funnet'; end if;
  if length(trim(target.title)) = 0 then raise exception 'Legg til en økttittel'; end if;
  if target.starts_at is null then raise exception 'Velg dato og klokkeslett'; end if;
  if not exists(select 1 from public.session_blocks where session_id = target.id) then raise exception 'Legg til minst én bolk'; end if;
  update public.sessions set status = 'published', updated_by = auth.uid() where id = target.id;
end;
$$;

create or replace function public.reorder_session_blocks(target_session_id uuid, ordered_block_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_access_session(target_session_id) then raise exception 'Økten ble ikke funnet'; end if;
  if array_length(ordered_block_ids, 1) is distinct from (select count(*)::integer from public.session_blocks where session_id = target_session_id) then raise exception 'Listen over bolker er ufullstendig'; end if;
  set constraints session_blocks_session_id_position_key deferred;
  update public.session_blocks b set position = ordering.position - 1, updated_by = auth.uid()
  from unnest(ordered_block_ids) with ordinality as ordering(id, position)
  where b.id = ordering.id and b.session_id = target_session_id;
end;
$$;

create or replace function public.reorder_block_items(target_block_id uuid, ordered_item_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_access_block(target_block_id) then raise exception 'Bolken ble ikke funnet'; end if;
  if array_length(ordered_item_ids, 1) is distinct from (select count(*)::integer from public.session_items where block_id = target_block_id) then raise exception 'Listen over aktiviteter er ufullstendig'; end if;
  set constraints session_items_block_id_position_key deferred;
  update public.session_items i set position = ordering.position - 1, updated_by = auth.uid()
  from unnest(ordered_item_ids) with ordinality as ordering(id, position)
  where i.id = ordering.id and i.block_id = target_block_id;
end;
$$;

create or replace function public.protect_last_team_admin() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists(select 1 from public.teams where id = old.team_id) then return old; end if;
  if old.role = 'admin' then
    if (tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.role <> 'admin')) and
      not exists(select 1 from public.team_memberships where team_id = old.team_id and profile_id <> old.profile_id and role = 'admin')
    then raise exception 'Hvert lag må ha minst én administrator'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create or replace function public.validate_session_publish_transition() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'published' and old.status = 'draft' then
    if length(trim(new.title)) = 0 then raise exception 'Legg til en økttittel'; end if;
    if new.starts_at is null then raise exception 'Velg dato og klokkeslett'; end if;
    if not exists(select 1 from public.session_blocks where session_id = new.id) then raise exception 'Legg til minst én bolk'; end if;
  end if;
  return new;
end;
$$;

create or replace function public.start_session(
  target_session_id uuid,
  selected_grouping_kind public.session_grouping_kind
) returns void
language plpgsql security definer set search_path = public as $$
declare
  target public.sessions%rowtype;
  selected_groups jsonb;
  present_count integer;
  grouped_count integer;
  grouped_total_count integer;
begin
  select * into target from public.sessions where id = target_session_id for update;
  if not found or not public.is_team_member(target.team_id) then raise exception 'Økten ble ikke funnet'; end if;
  if target.status <> 'published' then raise exception 'Bare en publisert økt kan startes'; end if;

  select groups into selected_groups
  from public.session_groupings
  where session_id = target_session_id and kind = selected_grouping_kind;
  if selected_groups is null or jsonb_array_length(selected_groups) = 0 then raise exception 'Generer grupper før økten startes'; end if;

  select count(*) into present_count
  from public.session_attendance
  where session_id = target_session_id and is_present;
  select count(distinct grouped_player.id) into grouped_count
  from jsonb_array_elements(selected_groups) as generated_group,
       jsonb_array_elements_text(generated_group -> 'playerIds') as grouped_player(id)
  join public.session_attendance attendance
    on attendance.session_id = target_session_id
   and attendance.player_id::text = grouped_player.id
   and attendance.is_present;
  select count(*) into grouped_total_count
  from jsonb_array_elements(selected_groups) as generated_group,
       jsonb_array_elements_text(generated_group -> 'playerIds') as grouped_player(id);

  if present_count < 2 or grouped_count <> present_count or grouped_total_count <> present_count then
    raise exception 'Oppmøtet er endret — generer grupper på nytt';
  end if;
  update public.sessions
  set status = 'in_progress', started_at = now(), grouping_kind = selected_grouping_kind, updated_by = auth.uid()
  where id = target_session_id;
end;
$$;

create or replace function public.finish_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;
  if not found or not public.is_team_member(target.team_id) then raise exception 'Økten ble ikke funnet'; end if;
  if target.status <> 'in_progress' then raise exception 'Bare en pågående økt kan avsluttes'; end if;
  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions set status = 'completed', completed_at = now(), updated_by = auth.uid() where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

create or replace function public.undo_session_start(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;
  if not found or not public.is_team_member(target.team_id) then raise exception 'Økten ble ikke funnet'; end if;
  if target.status <> 'in_progress' then raise exception 'Bare en pågående økt kan tilbakestilles'; end if;
  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions
  set status = 'published', started_at = null, completed_at = null, grouping_kind = null, updated_by = auth.uid()
  where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

create or replace function public.prevent_in_progress_session_changes() returns trigger
language plpgsql set search_path = public as $$
declare
  target_session_id uuid;
  locked_status public.session_status;
begin
  if tg_table_name = 'sessions' then
    target_session_id := case when tg_op = 'DELETE' then old.id else new.id end;
  elsif tg_table_name = 'session_blocks' then
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  elsif tg_table_name = 'session_items' then
    select session_id into target_session_id from public.session_blocks
    where id = case when tg_op = 'DELETE' then old.block_id else new.block_id end;
  else
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  end if;
  if target_session_id is not null
     and coalesce(current_setting('plannr.unlocked_session', true), '') = target_session_id::text
  then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select status into locked_status from public.sessions
  where id = target_session_id and status in ('in_progress', 'completed');
  if locked_status = 'in_progress' then
    raise exception 'Denne økten pågår og er låst';
  elsif locked_status = 'completed' and not (tg_table_name = 'sessions' and tg_op = 'DELETE') then
    raise exception 'Denne økten er avsluttet og låst';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Make the changes visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020017_team_logos.sql
-- ============================================================
-- Club logo per team.
--
-- The logo is deliberately public: it is rendered in the sidebar, the session
-- calendar and the live workout view, all of which load the image straight from
-- storage with no session. Only a team admin can upload into the team's folder
-- or repoint the team row, and nothing about a logo is player data.

alter table public.teams add column if not exists logo_url text;

alter table public.teams drop constraint if exists teams_logo_url_check;
alter table public.teams add constraint teams_logo_url_check
  check (logo_url is null or (logo_url like 'https://%' and char_length(logo_url) <= 2048));

-- A separate bucket from `exercise-videos`, so that bucket's "first folder is
-- the uploader" rule keeps its meaning; here the first folder is the team.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team-logos', 'team-logos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp']::text[])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Object names are free text, so a bare `folder::uuid` in the policy would
-- raise 22P02 on a malformed path instead of denying it, and `and` gives no
-- guarantee that a regex guard is evaluated before the cast. Do both here.
create or replace function public.is_team_logo_folder_admin(folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if folder is null or folder !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  then return false; end if;
  return public.is_team_admin(folder::uuid);
end;
$$;

revoke execute on function public.is_team_logo_folder_admin(text) from public, anon;
grant execute on function public.is_team_logo_folder_admin(text) to authenticated;

drop policy if exists team_logos_insert_admin on storage.objects;
create policy team_logos_insert_admin
on storage.objects for insert to authenticated
with check (
  bucket_id = 'team-logos'
  and public.is_team_logo_folder_admin((storage.foldername(name))[1])
);

drop policy if exists team_logos_delete_admin on storage.objects;
create policy team_logos_delete_admin
on storage.objects for delete to authenticated
using (
  bucket_id = 'team-logos'
  and public.is_team_logo_folder_admin((storage.foldername(name))[1])
);

-- Make the new column visible to PostgREST immediately after a manual SQL
-- Editor run, otherwise `logo_url` reads back as an unknown column.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020018_admin_roles.sql
-- ============================================================
-- Global admin and team admin become two different things.
--
-- Until now the only way to own a team was to join it: `create_team` inserted
-- the caller into `team_memberships` as a team admin, so the person who
-- administers the platform showed up in every team's coach list. This splits
-- the two roles apart:
--
--   * global admin (`profiles.is_global_admin`) creates teams, appoints their
--     trainers, changes team roles, removes members and deletes teams — without
--     ever being a member, and so without appearing in the team overview.
--   * team admin (`team_memberships.role = 'admin'`) runs one team: invites
--     coaches, manages the roster and club logo, plans sessions. Unchanged.
--
-- Reach is deliberately limited to administration. The select policies on
-- sessions, blocks, items, players, attendance and groupings are *not* widened,
-- so a global admin still cannot read the plans or the (already
-- privacy-minimized) player data of a team they do not coach.

-- `create_team` gains a second argument, which makes it a different function
-- object. Leaving the old one in place would make `create_team('Name')`
-- ambiguous, so drop it first and re-grant the new signature below.
drop function if exists public.create_team(text);

create or replace function public.create_team(team_name text, first_admin_email text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare new_team_id uuid; invited_email citext;
begin
  if auth.uid() is null then raise exception 'Du må være logget inn'; end if;
  -- Teams are handed out by the platform owner, not self-served by coaches.
  if not public.is_global_admin() then raise exception 'Du må være systemadministrator for å opprette lag'; end if;
  if char_length(trim(team_name)) < 3 then raise exception 'Lagnavnet er for kort'; end if;
  insert into public.teams(name, created_by) values (trim(team_name), auth.uid()) returning id into new_team_id;
  -- Deliberately no membership row for the caller. The team's own admin is
  -- invited instead, and claims the seat on first sign-in via
  -- `claimableInvitations` / `accept_team_invitation`.
  invited_email := lower(trim(coalesce(first_admin_email, '')))::citext;
  if length(invited_email::text) > 0 then
    insert into public.team_invitations(team_id, email, role, invited_by)
    values (new_team_id, invited_email, 'admin', auth.uid());
  end if;
  return new_team_id;
end;
$$;

revoke execute on function public.create_team(text, text) from public, anon;
grant execute on function public.create_team(text, text) to authenticated;

-- The read path for the admin console.
--
-- An RPC rather than a widened `select` policy on teams/memberships: the
-- provider's `loadPrivateData` selects `team_memberships` unfiltered and builds
-- the sidebar team switcher from whatever comes back, so widening that policy
-- would drop every team in the database into the global admin's switcher.
create or replace function public.admin_list_teams() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare result jsonb;
begin
  if not public.is_global_admin() then raise exception 'Du må være systemadministrator'; end if;
  select coalesce(jsonb_agg(entry order by sort_name), '[]'::jsonb) into result
  from (
    select
      team.name as sort_name,
      jsonb_build_object(
        'id', team.id,
        'name', team.name,
        'logo_url', team.logo_url,
        'created_at', team.created_at,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', profile.id, 'email', profile.email, 'full_name', profile.full_name, 'role', membership.role
          ) order by profile.full_name)
          from public.team_memberships membership
          join public.profiles profile on profile.id = membership.profile_id
          where membership.team_id = team.id
        ), '[]'::jsonb),
        'invitations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', invitation.id, 'email', invitation.email, 'role', invitation.role,
            'token', invitation.token, 'expires_at', invitation.expires_at
          ) order by invitation.created_at)
          from public.team_invitations invitation
          where invitation.team_id = team.id
            and invitation.accepted_at is null
            and invitation.expires_at > now()
        ), '[]'::jsonb)
      ) as entry
    from public.teams team
  ) listed;
  return result;
end;
$$;

revoke execute on function public.admin_list_teams() from public, anon;
grant execute on function public.admin_list_teams() to authenticated;

-- A global admin must be able to empty a team they own — and, right after this
-- migration, to remove their own legacy membership from a team where they are
-- still the only admin. Without this they stay stuck in the coach list.
create or replace function public.protect_last_team_admin() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists(select 1 from public.teams where id = old.team_id) then return old; end if;
  if public.is_global_admin() then return case when tg_op = 'DELETE' then old else new end; end if;
  if old.role = 'admin' then
    if (tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.role <> 'admin')) and
      not exists(select 1 from public.team_memberships where team_id = old.team_id and profile_id <> old.profile_id and role = 'admin')
    then raise exception 'Hvert lag må ha minst én administrator'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Team administration, now reachable by the global admin for any team. Note
-- that the matching `select` policies stay membership-scoped on purpose; the
-- console reads through `admin_list_teams()` instead.
drop policy if exists teams_update_admin on public.teams;
create policy teams_update_admin on public.teams for update to authenticated
  using (public.is_team_admin(id) or public.is_global_admin())
  with check (public.is_team_admin(id) or public.is_global_admin());

drop policy if exists teams_delete_admin on public.teams;
create policy teams_delete_admin on public.teams for delete to authenticated
  using (public.is_team_admin(id) or public.is_global_admin());

drop policy if exists memberships_add_admin on public.team_memberships;
create policy memberships_add_admin on public.team_memberships for insert to authenticated
  with check (public.is_team_admin(team_id) or public.is_global_admin());

drop policy if exists memberships_update_admin on public.team_memberships;
create policy memberships_update_admin on public.team_memberships for update to authenticated
  using (public.is_team_admin(team_id) or public.is_global_admin())
  with check (public.is_team_admin(team_id) or public.is_global_admin());

drop policy if exists memberships_delete_admin on public.team_memberships;
create policy memberships_delete_admin on public.team_memberships for delete to authenticated
  using (public.is_team_admin(team_id) or public.is_global_admin());

drop policy if exists invitations_add_admin on public.team_invitations;
create policy invitations_add_admin on public.team_invitations for insert to authenticated
  with check ((public.is_team_admin(team_id) or public.is_global_admin()) and invited_by = auth.uid());

drop policy if exists invitations_delete_admin on public.team_invitations;
create policy invitations_delete_admin on public.team_invitations for delete to authenticated
  using (public.is_team_admin(team_id) or public.is_global_admin());

-- Make the new function signatures visible to PostgREST immediately after a
-- manual SQL Editor run, otherwise `create_team` keeps its old argument list.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020019_team_fixtures.sql
-- ============================================================
-- Kampkalender: the club's match schedule, imported from a tournament export.
--
-- A division report lists every team in the group, so the coach picks which of
-- them are the club's own before importing. `our_teams` records that pick per
-- match, which is what lets one calendar carry the sub-teams an age group is
-- split into (Rød, Blå, Grønn …) and still show a derby between two of them as
-- a single match.
create table public.team_fixtures (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  match_number text not null check (char_length(trim(match_number)) between 1 and 120),
  starts_at timestamptz not null,
  home_team text not null check (char_length(trim(home_team)) between 1 and 140),
  away_team text not null check (char_length(trim(away_team)) between 1 and 140),
  our_teams text[] not null check (cardinality(our_teams) between 1 and 8),
  result text not null default '' check (char_length(result) <= 40),
  venue text not null default '' check (char_length(venue) <= 200),
  organizer text not null default '' check (char_length(organizer) <= 200),
  tournament text not null default '' check (char_length(tournament) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The match number is the schedule's own identity, so re-importing an updated
-- export corrects the existing rows instead of doubling the calendar.
create unique index team_fixtures_team_match_key on public.team_fixtures(team_id, match_number);
create index team_fixtures_team_start on public.team_fixtures(team_id, starts_at);

create trigger team_fixtures_touch before update on public.team_fixtures for each row execute function public.touch_updated_at();

alter table public.team_fixtures enable row level security;

-- Read for the whole coaching team, written only by a team admin — the same
-- split the player roster uses, since both are club data one person maintains.
create policy team_fixtures_read_member on public.team_fixtures for select to authenticated using (public.is_team_member(team_id));
create policy team_fixtures_add_admin on public.team_fixtures for insert to authenticated with check (public.is_team_admin(team_id));
create policy team_fixtures_edit_admin on public.team_fixtures for update to authenticated using (public.is_team_admin(team_id)) with check (public.is_team_admin(team_id));
create policy team_fixtures_delete_admin on public.team_fixtures for delete to authenticated using (public.is_team_admin(team_id));

revoke all on public.team_fixtures from anon, authenticated;
grant select, insert, update, delete on public.team_fixtures to authenticated;

-- ============================================================
-- 202609020020_warmup_routines.sql
-- ============================================================
-- Kampoppvarming: the standing routine a team runs before a match.
--
-- A training session is a one-off plan; a warm-up is the same handful of
-- activities before every match, adjusted a few times a season. So it belongs
-- to the team, not to the fixture: the calendar shows the routine against each
-- match rather than storing a near-identical copy 22 times a year.
--
-- `name` and `is_default` are here from the start so a small set of named
-- routines ("Kort halltid", "Bortekamp") stays a UI change plus a nullable
-- warmup_routine_id on team_fixtures, not a migration of live rows.
create table public.warmup_routines (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null default 'Kampoppvarming' check (char_length(trim(name)) between 1 and 80),
  is_default boolean not null default true,
  -- How long before kick-off the squad meets at the hall. The warm-up itself
  -- starts at kick-off minus the sum of its activities, which is derived.
  meet_minutes_before integer not null default 60 check (meet_minutes_before between 0 and 300),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One routine per team is the default; the index is what keeps a second one
-- from silently becoming ambiguous once named routines arrive.
create unique index warmup_routines_team_default_key on public.warmup_routines(team_id) where is_default;
create index warmup_routines_team on public.warmup_routines(team_id);

-- Activities copy the exercise's display data at insert time, exactly as
-- session items do, so editing the library never rewrites a routine that has
-- already been drilled.
create table public.warmup_items (
  id uuid primary key default gen_random_uuid(),
  routine_id uuid not null references public.warmup_routines(id) on delete cascade,
  kind public.session_item_kind not null,
  exercise_id uuid references public.exercises(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 140),
  description text not null default '',
  media_url text,
  thumbnail_url text,
  duration_minutes integer not null default 5 check (duration_minutes between 1 and 180),
  coaching_notes text not null default '',
  position integer not null check (position >= 0),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (routine_id, position) deferrable initially deferred
);

create index warmup_items_routine_position on public.warmup_items(routine_id, position);

create trigger warmup_routines_touch before update on public.warmup_routines for each row execute function public.touch_updated_at();
create trigger warmup_items_touch before update on public.warmup_items for each row execute function public.touch_updated_at();

create or replace function public.can_access_warmup_routine(target_routine_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from public.warmup_routines routine
    where routine.id = target_routine_id and public.is_team_member(routine.team_id)
  )
$$;

alter table public.warmup_routines enable row level security;
alter table public.warmup_items enable row level security;

-- The warm-up is coaching content, like a session plan, so every coach on the
-- team may change it — unlike the roster and the match import, which are club
-- records only an admin maintains.
create policy warmup_routines_read_member on public.warmup_routines for select to authenticated using (public.is_team_member(team_id));
create policy warmup_routines_add_member on public.warmup_routines for insert to authenticated with check (public.is_team_member(team_id) and created_by = auth.uid() and updated_by = auth.uid());
create policy warmup_routines_edit_member on public.warmup_routines for update to authenticated using (public.is_team_member(team_id)) with check (public.is_team_member(team_id) and updated_by = auth.uid());
create policy warmup_routines_delete_member on public.warmup_routines for delete to authenticated using (public.is_team_member(team_id));

create policy warmup_items_read_member on public.warmup_items for select to authenticated using (public.can_access_warmup_routine(routine_id));
create policy warmup_items_add_member on public.warmup_items for insert to authenticated with check (public.can_access_warmup_routine(routine_id) and updated_by = auth.uid());
create policy warmup_items_edit_member on public.warmup_items for update to authenticated using (public.can_access_warmup_routine(routine_id)) with check (public.can_access_warmup_routine(routine_id) and updated_by = auth.uid());
create policy warmup_items_delete_member on public.warmup_items for delete to authenticated using (public.can_access_warmup_routine(routine_id));

-- Ordering is an RPC for the same reason block items are: the positions must
-- stay consistent, which a sequence of client-side row updates cannot promise.
create or replace function public.reorder_warmup_items(target_routine_id uuid, ordered_item_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_access_warmup_routine(target_routine_id) then raise exception 'Oppvarmingen finnes ikke'; end if;
  if array_length(ordered_item_ids, 1) is distinct from (select count(*)::integer from public.warmup_items where routine_id = target_routine_id) then raise exception 'Aktivitetslisten er ufullstendig'; end if;
  set constraints warmup_items_routine_id_position_key deferred;
  update public.warmup_items item set position = ordering.position - 1, updated_by = auth.uid()
  from unnest(ordered_item_ids) with ordinality as ordering(id, position)
  where item.id = ordering.id and item.routine_id = target_routine_id;
end;
$$;

revoke all on public.warmup_routines, public.warmup_items from anon, authenticated;
grant select, insert, update, delete on public.warmup_routines, public.warmup_items to authenticated;
revoke execute on function public.can_access_warmup_routine(uuid) from public, anon;
grant execute on function public.can_access_warmup_routine(uuid) to authenticated;
revoke execute on function public.reorder_warmup_items(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_warmup_items(uuid, uuid[]) to authenticated;

-- ============================================================
-- 202609020021_membership_is_global_admin_only.sql
-- ============================================================
-- Team administration becomes a global-admin-only power.
--
-- 202609020018 split the two admin roles apart but left a team admin able to
-- invite coaches, change their team role and remove them. In practice that
-- half-works: an invitation row only reserves a seat, and the account behind it
-- still has to be created by hand in the Supabase dashboard
-- (Authentication → Users → Send invitation), which a team admin has no access
-- to. A team admin could therefore invite someone who could never sign in.
--
-- So membership is now handed out in exactly one place — the /admin console —
-- and the team admin keeps what they can actually finish on their own: the
-- roster, the club logo, the match calendar and the plans.
--
--   * `is_team_admin` still gates teams, players, fixtures, warmup routines and
--     everything session-scoped. Those policies are untouched.
--   * `team_memberships` and `team_invitations` writes now require
--     `is_global_admin()`.
--
-- Note the shape of the refusal: RLS filters an UPDATE/DELETE rather than
-- raising, so a team admin's attempt changes nothing instead of erroring. The
-- app no longer offers the controls at all; this is the boundary behind them.

drop policy if exists memberships_add_admin on public.team_memberships;
create policy memberships_add_admin on public.team_memberships for insert to authenticated
  with check (public.is_global_admin());

drop policy if exists memberships_update_admin on public.team_memberships;
create policy memberships_update_admin on public.team_memberships for update to authenticated
  using (public.is_global_admin())
  with check (public.is_global_admin());

drop policy if exists memberships_delete_admin on public.team_memberships;
create policy memberships_delete_admin on public.team_memberships for delete to authenticated
  using (public.is_global_admin());

drop policy if exists invitations_add_admin on public.team_invitations;
create policy invitations_add_admin on public.team_invitations for insert to authenticated
  with check (public.is_global_admin() and invited_by = auth.uid());

drop policy if exists invitations_delete_admin on public.team_invitations;
create policy invitations_delete_admin on public.team_invitations for delete to authenticated
  using (public.is_global_admin());

-- The team-admin half of `invitations_read` existed to render the pending list
-- on /team, which is gone. What remains is the onboarding path: a coach selects
-- the invitation addressed to their own email — token included — and claims it
-- through `claimableInvitations`. `admin_list_teams()` is security definer and
-- reads the console's list regardless.
drop policy if exists invitations_read on public.team_invitations;
create policy invitations_read on public.team_invitations for select to authenticated
  using (public.is_global_admin() or lower(email::text) = lower(coalesce(auth.jwt() ->> 'email', '')));

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020022_exercise_favorites.sql
-- ============================================================
-- Favoritter: each coach's own shortlist of library exercises.
--
-- The library is shared and world-readable, so a heart cannot be a column on
-- `exercises` — it belongs to the coach, not to the exercise, and marking one
-- must never write to a row another coach owns. It is therefore its own table,
-- one row per coach per exercise, readable and writable by that coach alone.
--
-- Archiving is deliberately untouched: an archived exercise keeps its hearts
-- (the library query already filters `archived_at`), while deleting the
-- exercise or the profile cascades them away.
create table public.exercise_favorites (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (profile_id, exercise_id)
);

-- The primary key already indexes the coach's own list; this one serves the
-- reverse lookup a cascade from `exercises` needs.
create index idx_exercise_favorites_exercise on public.exercise_favorites(exercise_id);

alter table public.exercise_favorites enable row level security;

-- A favourite is private: nobody sees, adds or removes another coach's hearts,
-- global admin included. There is no update policy — a heart is only ever
-- inserted or deleted.
create policy exercise_favorites_read_own on public.exercise_favorites for select to authenticated using (profile_id = auth.uid());
create policy exercise_favorites_add_own on public.exercise_favorites for insert to authenticated with check (profile_id = auth.uid());
create policy exercise_favorites_delete_own on public.exercise_favorites for delete to authenticated using (profile_id = auth.uid());

revoke all on public.exercise_favorites from anon, authenticated;
grant select, insert, delete on public.exercise_favorites to authenticated;

-- A brand-new table is invisible to PostgREST until it re-reads the schema.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020023_exercise_age_groups.sql
-- ============================================================
-- Aldersgrupper: which age bands a library exercise suits.
--
-- An exercise is rarely written for one band — the same shooting drill runs for
-- 10-12 and 13-15 with a different tempo — so this is an array rather than a
-- second `category`-style single value. The values are stable keys ('6-9'), not
-- display strings; the UI appends "år".
--
-- An empty array means "not stated" — what every exercise written before this
-- migration gets, rather than a backfilled guess. Picking a band in the UI shows
-- only the exercises that list it, so an untagged exercise stays visible under
-- "Alle aldre" until an author tags it.
alter table public.exercises
  add column if not exists age_groups text[] not null default '{}';

alter table public.exercises
  drop constraint if exists exercises_age_groups_check;

alter table public.exercises
  add constraint exercises_age_groups_check
  check (age_groups <@ array['6-9', '10-12', '13-15']::text[]);

-- No index: the browser loads the whole active library in one `select *` and
-- filters in memory (`filterExercises`), so an age filter never reaches Postgres.

-- Make the new column available to PostgREST immediately when this migration
-- is run directly in the hosted Supabase SQL editor.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020024_month_focus.sql
-- ============================================================
-- Månedens fokus: one short note per team per calendar month, shown above the
-- month's sessions in the calendar.
--
-- The month is stored as the 'YYYY-MM' key the calendar already groups by
-- rather than a date or a range. That key is derived in the browser from the
-- coach's own zone, so storing a timestamp here would only invite a second,
-- disagreeing answer to "which month is this session in?".
--
-- Unlike the roster and the match import, this is coaching content: every coach
-- on the team writes it, the same split `warmup_routines` uses.
create table public.team_month_focus (
  team_id uuid not null references public.teams(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  note text not null check (char_length(trim(note)) between 1 and 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (team_id, month)
);

-- No secondary index: the primary key is the only way this table is ever read,
-- and the browser loads every row for the coach's teams in one go.

create trigger team_month_focus_touch before update on public.team_month_focus for each row execute function public.touch_updated_at();

alter table public.team_month_focus enable row level security;

-- An empty note is a deleted row, not a stored blank — the check constraint
-- above enforces it, and the client deletes rather than writing ''. That keeps
-- "has a focus" a single question everywhere.
create policy team_month_focus_read_member on public.team_month_focus for select to authenticated using (public.is_team_member(team_id));
create policy team_month_focus_add_member on public.team_month_focus for insert to authenticated with check (public.is_team_member(team_id));
create policy team_month_focus_edit_member on public.team_month_focus for update to authenticated using (public.is_team_member(team_id)) with check (public.is_team_member(team_id));
create policy team_month_focus_delete_member on public.team_month_focus for delete to authenticated using (public.is_team_member(team_id));

revoke all on public.team_month_focus from anon, authenticated;
grant select, insert, update, delete on public.team_month_focus to authenticated;

-- Make the new table available to PostgREST immediately when this migration is
-- run directly in the hosted Supabase SQL editor.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020025_session_item_coach.sql
-- ============================================================
-- Ansvarlig trener per aktivitet.
--
-- A session is run by the whole coaching team, not by whoever wrote the plan:
-- one coach takes the shooting station while another runs the goalkeepers. The
-- assignment belongs to the plan rather than to the exercise, exactly like
-- `duration_minutes` and `coaching_notes`, so it lives on the item row and is
-- never copied back into the library.
--
-- Nullable throughout: most activities are run by everybody, and forcing a name
-- on each one would turn a useful hint into paperwork.
alter table public.session_items
  add column if not exists assigned_coach_id uuid references public.profiles(id) on delete set null;

-- Only ever read as part of the item row the plan already loads, so no index:
-- the session is fetched whole by block, and nothing queries "what is this
-- coach responsible for" yet.

-- The browser talks to PostgREST directly, so nothing stops a crafted request
-- from naming a profile outside the team — which would leak a name into a plan
-- and, worse, hand the item to somebody who cannot see it. The check has to sit
-- in the database. `security definer` because the assigned coach's membership
-- row is not necessarily one the writer may select.
--
-- A coach later removed from the team keeps their name on the items they were
-- given: clearing them here would mean writing to session rows that
-- `prevent_in_progress_session_changes` locks, so a membership delete would
-- start failing. The UI resolves an unknown id to a neutral placeholder
-- instead (`coachAssignmentOptions` in lib/session.ts).
create or replace function public.validate_session_item_coach() returns trigger
language plpgsql security definer set search_path = public as $$
declare target_team_id uuid;
begin
  if new.assigned_coach_id is null then return new; end if;
  -- An untouched assignment survives every other edit, including one made after
  -- the named coach left the team.
  if tg_op = 'UPDATE' and new.assigned_coach_id is not distinct from old.assigned_coach_id then return new; end if;
  select session.team_id into target_team_id
  from public.session_blocks block
  join public.sessions session on session.id = block.session_id
  where block.id = new.block_id;
  if not exists (
    select 1 from public.team_memberships
    where team_id = target_team_id and profile_id = new.assigned_coach_id
  ) then
    raise exception 'Ansvarlig trener må være trener på laget';
  end if;
  return new;
end;
$$;

drop trigger if exists items_validate_coach on public.session_items;
create trigger items_validate_coach before insert or update on public.session_items
for each row execute function public.validate_session_item_coach();

revoke execute on function public.validate_session_item_coach() from public, anon, authenticated;

-- Make the new column visible to PostgREST immediately after a manual SQL
-- Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020026_auth_hardening.sql
-- ============================================================
-- Auth hardening for a workspace that is no longer only its author's.
--
-- Three of the boundaries below were safe only because of a Supabase dashboard
-- setting rather than because of anything in this schema. That is the wrong
-- place for them to live: a setting can be toggled by accident, and nothing in
-- the repository would say so. Each rule is restated here so the database holds
-- it regardless of how the project is configured.
--
--   1. An account whose email address has never been proven cannot claim a team
--      seat. `accept_team_invitation` matches the invitation against
--      `auth.jwt() ->> 'email'`, and `invitations_read` hands the invitation
--      token to whoever that address belongs to. Both are exactly right *if*
--      the address is confirmed. With signup open and confirmation off, signing
--      up as a coach's address is enough to take over their team, so the
--      confirmation is now a precondition rather than an assumption.
--
--   2. The public exercise library is writable by coaches, not by anyone who
--      holds a session. `exercises_add_signed_in` asked only for
--      `authenticated`, which is every account that exists — and the same was
--      true of uploads into the public `exercise-videos` bucket. Both now ask
--      for a team seat, which is the thing that actually makes someone a coach
--      here.
--
--   3. The forced password change is enforced by the database. Migration
--      202609020011 granted `must_set_password` to `authenticated` so the
--      browser could clear the flag, which also let the browser clear it
--      *without* changing any password. The flag now falls when the password
--      actually changes, and the column is no longer writable from a session.
--
-- None of this changes what a legitimate coach can do.

-- 1. A proven email address ------------------------------------------------

-- `security definer` because `auth.users` is not readable from a session. Only
-- ever asked about the caller, so it exposes nothing about anybody else.
create or replace function public.email_is_confirmed() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from auth.users where id = auth.uid() and email_confirmed_at is not null)
$$;
revoke execute on function public.email_is_confirmed() from public, anon;
grant execute on function public.email_is_confirmed() to authenticated;

-- Replaced whole, keeping the signature, grants and the Norwegian wording
-- migration 202609020016 gave it. The only change is the new guard.
create or replace function public.accept_team_invitation(invitation_token uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare invitation public.team_invitations%rowtype; current_email citext;
begin
  if auth.uid() is null then raise exception 'Du må være logget inn'; end if;
  if not public.email_is_confirmed() then raise exception 'Bekreft e-postadressen din først'; end if;
  current_email := lower(coalesce(auth.jwt() ->> 'email', ''))::citext;
  select * into invitation from public.team_invitations where token = invitation_token for update;
  if not found then raise exception 'Invitasjonen ble ikke funnet'; end if;
  if invitation.accepted_at is not null then raise exception 'Invitasjonen er allerede brukt'; end if;
  if invitation.expires_at <= now() then raise exception 'Invitasjonen har utløpt'; end if;
  if lower(invitation.email::text)::citext <> current_email then raise exception 'Invitasjonen tilhører en annen e-postadresse'; end if;
  insert into public.team_memberships(team_id, profile_id, role) values (invitation.team_id, auth.uid(), invitation.role)
  on conflict (team_id, profile_id) do update set role = excluded.role;
  update public.team_invitations set accepted_at = now(), accepted_by = auth.uid() where id = invitation.id;
  return invitation.team_id;
end;
$$;

-- The token in this row is a bearer credential for a team seat. Reading it by
-- address is the onboarding path (`claimableInvitations`), so the address has
-- to have been proven first. The global-admin branch is unchanged.
drop policy if exists invitations_read on public.team_invitations;
create policy invitations_read on public.team_invitations for select to authenticated
  using (
    public.is_global_admin()
    or (public.email_is_confirmed() and lower(email::text) = lower(coalesce(auth.jwt() ->> 'email', '')))
  );

-- 2. Writing to the shared library is for coaches ---------------------------

create or replace function public.has_any_team() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.team_memberships where profile_id = auth.uid())
$$;
revoke execute on function public.has_any_team() from public, anon;
grant execute on function public.has_any_team() to authenticated;

-- A coach who has signed in but not yet claimed their invitation has no seat
-- for the moment it takes the provider to claim it, and is refused here. That
-- is the correct answer for that moment: they are not on a team yet.
drop policy if exists exercises_add_signed_in on public.exercises;
create policy exercises_add_signed_in on public.exercises for insert to authenticated
  with check (created_by = auth.uid() and (public.has_any_team() or public.is_global_admin()));

-- `exercise-videos` is a public bucket with a 5 MB cap and no quota of its own,
-- so an account that is not a coach could fill the project's storage with
-- world-readable files. Same rule as the row it illustrates.
drop policy if exists exercise_videos_insert_own on storage.objects;
create policy exercise_videos_insert_own
on storage.objects for insert to authenticated
with check (
  bucket_id = 'exercise-videos'
  and (storage.foldername(name))[1] = auth.uid()::text
  and (public.has_any_team() or public.is_global_admin())
);

-- 3. The forced password change is the database's rule ----------------------

-- Fires on the real event — the stored password changing — so it covers the
-- invite flow, the recovery flow and a dashboard reset alike, and cannot be
-- reached from a session at all.
--
-- To put a coach back on the forced screen (they no longer have to be, now that
-- resets are self-service), set the flag from the SQL editor:
--   update public.profiles set must_set_password = true where email = '…';
create or replace function public.clear_must_set_password() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set must_set_password = false where id = new.id and must_set_password;
  return new;
end;
$$;

drop trigger if exists auth_user_password_changed on auth.users;
create trigger auth_user_password_changed
after update of encrypted_password on auth.users
for each row when (old.encrypted_password is distinct from new.encrypted_password)
execute function public.clear_must_set_password();

-- 202609020011 granted this column so `setPassword` could clear it. The trigger
-- above does that now, and a session has no reason to write it.
revoke update (must_set_password) on public.profiles from authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020027_passwordless_team_invitations.sql
-- ============================================================
-- Passwordless sign-in and team-admin coach invitations.
--
-- Magic links establish the Supabase session directly, so a newly invited
-- coach no longer owes the application a password. Team administrators may
-- reserve coach seats on their own team; only a global administrator can
-- reserve an administrator seat or manage memberships after acceptance.

-- Keep the legacy column for rolling deploy compatibility, but make it inert.
alter table public.profiles alter column must_set_password set default false;
update public.profiles set must_set_password = false where must_set_password;

drop trigger if exists auth_user_password_changed on auth.users;
drop function if exists public.clear_must_set_password();

-- A team administrator needs the pending rows for their own team. An invited
-- coach still sees only the row addressed to their confirmed email.
drop policy if exists invitations_read on public.team_invitations;
create policy invitations_read on public.team_invitations for select to authenticated
  using (
    public.is_global_admin()
    or public.is_team_admin(team_id)
    or (public.email_is_confirmed() and lower(email::text) = lower(coalesce(auth.jwt() ->> 'email', '')))
  );

drop policy if exists invitations_add_admin on public.team_invitations;
create policy invitations_add_admin on public.team_invitations for insert to authenticated
  with check (
    invited_by = auth.uid()
    and (
      public.is_global_admin()
      or (public.is_team_admin(team_id) and role = 'coach')
    )
  );

drop policy if exists invitations_delete_admin on public.team_invitations;
create policy invitations_delete_admin on public.team_invitations for delete to authenticated
  using (
    accepted_at is null
    and (public.is_global_admin() or public.is_team_admin(team_id))
  );

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020028_clear_legacy_pending_invitations.sql
-- ============================================================
-- One-time cutover cleanup for the passwordless invitation flow.
--
-- These rows were created before Grep could mint and deliver its own magic
-- links. Remove only invitations that have never been accepted so the app
-- starts the new flow with an empty pending list. Existing Auth users,
-- profiles, memberships, and accepted invitation history are left untouched.
--
-- This deletion is intentional and irreversible: apply it only after
-- 202609020027_passwordless_team_invitations.sql.
delete from public.team_invitations
where accepted_at is null;

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020029_clear_never_signed_in_auth_users.sql
-- ============================================================
-- One-time removal of legacy Auth accounts that never signed in.
--
-- Migration 202609020028 removed their pending team-invitation rows, but an
-- invitation and an Auth account are separate records. Remove the unused Auth
-- identities created before the passwordless cutover. The profiles trigger
-- uses ON DELETE CASCADE, so their unused public profile (and any manually
-- assigned membership) disappears with the Auth user.
--
-- Safeguards:
--   * an account that has ever signed in is never touched;
--   * a global administrator is never touched;
--   * an account referenced as the author of app data or owner of a Storage
--     object is left for manual review; and
--   * the fixed cutoff makes this safe to re-run after new invitations begin.
delete from auth.users as auth_user
where auth_user.last_sign_in_at is null
  and auth_user.created_at < timestamptz '2026-09-12 09:30:00+00'
  and not exists (
    select 1
    from public.profiles as profile
    where profile.id = auth_user.id
      and profile.is_global_admin
  )
  and not exists (
    select 1
    from storage.objects as object
    where object.owner_id::text = auth_user.id::text
  )
  and not exists (
    select 1 from public.teams where created_by = auth_user.id
  )
  and not exists (
    select 1 from public.team_invitations
    where invited_by = auth_user.id or accepted_by = auth_user.id
  )
  and not exists (
    select 1 from public.exercises where created_by = auth_user.id
  )
  and not exists (
    select 1 from public.sessions
    where created_by = auth_user.id or updated_by = auth_user.id
  )
  and not exists (
    select 1 from public.session_blocks where updated_by = auth_user.id
  )
  and not exists (
    select 1 from public.session_items where updated_by = auth_user.id
  )
  and not exists (
    select 1 from public.session_attendance where updated_by = auth_user.id
  )
  and not exists (
    select 1 from public.session_groupings where generated_by = auth_user.id
  )
  and not exists (
    select 1 from public.warmup_routines
    where created_by = auth_user.id or updated_by = auth_user.id
  )
  and not exists (
    select 1 from public.warmup_items where updated_by = auth_user.id
  );

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020030_account_lifecycle.sql
-- ============================================================
-- Separate team access from the lifetime of a Grep login account.
--
-- Removing a team_memberships row only removes access to that team. Permanent
-- account deletion is a separate global-admin operation: the Auth identity and
-- private preferences disappear, while a minimal "Slettet bruker" profile is
-- retained so sessions, exercises and audit history keep valid authorship.

alter table public.profiles
  add column if not exists deleted_at timestamptz;

-- `profiles.id` still equals `auth.users.id` for every active account, and the
-- auth_user_created trigger continues to enforce that direction. The reverse
-- foreign key must go: deleting an Auth identity should retain an anonymized
-- profile as a historical actor rather than cascade through authored content.
alter table public.profiles
  drop constraint if exists profiles_id_fkey;

comment on column public.profiles.deleted_at is
  'When set, the Auth identity was permanently deleted and this row is an anonymized historical actor.';

-- Signed-in coaches may resolve the deliberately non-personal tombstone when
-- authored content joins profiles. Active profiles remain team-scoped.
drop policy if exists profiles_read_shared on public.profiles;
create policy profiles_read_shared on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_team(id) or public.is_global_admin() or deleted_at is not null);

-- The existing membership trigger protects the last team administrator. A
-- permanent account deletion is initiated above that level and must be able to
-- revoke every membership (the global console already highlights a team
-- left without an administrator). The transaction-local marker is set only by
-- the private Auth deletion trigger below.
create or replace function public.protect_last_team_admin() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('grep.account_deletion_profile_id', true) = old.profile_id::text then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if not exists(select 1 from public.teams where id = old.team_id) then
    return old;
  end if;
  if public.is_global_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if old.role = 'admin' then
    if (tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.role <> 'admin')) and
      not exists(
        select 1 from public.team_memberships
        where team_id = old.team_id and profile_id <> old.profile_id and role = 'admin'
      )
    then
      raise exception 'Hvert lag må ha minst én administrator';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create or replace function public.handle_deleted_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  tombstone_email public.citext := ('deleted+' || old.id::text || '@deleted.invalid')::public.citext;
begin
  -- A platform owner must first transfer or revoke that authority explicitly.
  -- This also protects the last global admin from a mistaken dashboard click.
  if exists (
    select 1 from public.profiles
    where id = old.id and is_global_admin
  ) then
    raise exception 'En systemadministrator kan ikke slettes permanent';
  end if;

  -- Access and private preferences disappear with the login account.
  perform set_config('grep.account_deletion_profile_id', old.id::text, true);
  delete from public.team_memberships where profile_id = old.id;
  perform set_config('grep.account_deletion_profile_id', '', true);
  delete from public.exercise_favorites where profile_id = old.id;
  update public.session_items set assigned_coach_id = null where assigned_coach_id = old.id;

  -- An unused invitation is no longer actionable. Accepted invitations remain
  -- as audit history, but must not retain the deleted person's email address.
  delete from public.team_invitations
  where accepted_at is null
    and lower(email::text) = lower(coalesce(old.email, ''));

  update public.team_invitations
  set email = tombstone_email
  where accepted_at is not null
    and lower(email::text) = lower(coalesce(old.email, ''));

  -- Keep only the stable id needed by historical foreign keys.
  update public.profiles
  set email = tombstone_email,
      full_name = 'Slettet bruker',
      avatar_url = null,
      is_global_admin = false,
      must_set_password = false,
      deleted_at = now()
  where id = old.id;

  return old;
end;
$$;

drop trigger if exists auth_user_before_delete on auth.users;
create trigger auth_user_before_delete
before delete on auth.users
for each row execute function public.handle_deleted_auth_user();

-- One account directory for the system-administration screen. It intentionally
-- joins Auth users, so historical tombstones never appear as active accounts.
-- Keeping this behind a security-definer RPC avoids exposing auth.users or
-- widening the normal team-scoped profile policies.
create or replace function public.admin_list_accounts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_global_admin() then
    raise exception 'Du må være systemadministrator';
  end if;

  select coalesce(jsonb_agg(account_entry order by sort_name, sort_email), '[]'::jsonb)
  into result
  from (
    select
      lower(profile.full_name) as sort_name,
      lower(auth_user.email) as sort_email,
      jsonb_build_object(
        'id', profile.id,
        'email', auth_user.email,
        'full_name', profile.full_name,
        'is_global_admin', profile.is_global_admin,
        'created_at', auth_user.created_at,
        'last_sign_in_at', auth_user.last_sign_in_at,
        'files_owned', (
          select count(*)
          from storage.objects object
          where object.owner_id::text = profile.id::text
        ),
        'memberships', coalesce((
          select jsonb_agg(jsonb_build_object(
            'team_id', team.id,
            'team_name', team.name,
            'role', membership.role
          ) order by team.name)
          from public.team_memberships membership
          join public.teams team on team.id = membership.team_id
          where membership.profile_id = profile.id
        ), '[]'::jsonb)
      ) as account_entry
    from auth.users auth_user
    join public.profiles profile on profile.id = auth_user.id
    where profile.deleted_at is null
  ) listed;

  return result;
end;
$$;

revoke execute on function public.admin_list_accounts() from public, anon;
grant execute on function public.admin_list_accounts() to authenticated;

-- Accounts created for an invitation but never used should not live forever.
-- This deliberately ignores accounts with a live invitation, a membership, a
-- global-admin role or owned Storage objects. The tombstone trigger preserves
-- any non-personal authored content if a legacy account somehow has some.
create or replace function public.purge_abandoned_auth_accounts() returns integer
language plpgsql security definer set search_path = '' as $$
declare purged_count integer;
begin
  with candidates as (
    select auth_user.id
    from auth.users auth_user
    join public.profiles profile on profile.id = auth_user.id
    where auth_user.last_sign_in_at is null
      and auth_user.created_at < now() - interval '30 days'
      and not profile.is_global_admin
      and not exists (
        select 1 from public.team_memberships membership
        where membership.profile_id = auth_user.id
      )
      and not exists (
        select 1 from public.team_invitations invitation
        where lower(invitation.email::text) = lower(coalesce(auth_user.email, ''))
          and invitation.accepted_at is null
          and invitation.expires_at > now()
      )
      and not exists (
        select 1 from storage.objects object
        where object.owner_id::text = auth_user.id::text
      )
  ), deleted as (
    delete from auth.users auth_user
    using candidates
    where auth_user.id = candidates.id
    returning auth_user.id
  )
  select count(*)::integer into purged_count from deleted;

  return purged_count;
end;
$$;

revoke execute on function public.purge_abandoned_auth_accounts() from public, anon, authenticated;

-- Supabase Cron is optional. Projects that already enabled pg_cron get the
-- cleanup daily; elsewhere the function remains ready to schedule later.
do $$
declare job_missing boolean;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute 'select not exists (select 1 from cron.job where jobname = $1)'
      into job_missing
      using 'grep-purge-abandoned-auth-accounts';
    if job_missing then
      perform cron.schedule(
        'grep-purge-abandoned-auth-accounts',
        '17 3 * * *',
        'select public.purge_abandoned_auth_accounts()'
      );
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020031_require_auth_for_exercises.sql
-- ============================================================
-- The exercise library belongs to the signed-in coaching workspace. Keep the
-- page guard and the data boundary aligned so anonymous clients cannot bypass
-- the UI and query the table through PostgREST.
drop policy if exists exercises_public_read on public.exercises;
drop policy if exists exercises_authenticated_read on public.exercises;
create policy exercises_authenticated_read on public.exercises for select to authenticated
  using (archived_at is null or created_by = auth.uid() or public.is_global_admin());

revoke select on public.exercises from anon;

notify pgrst, 'reload schema';

-- ============================================================
-- 202609020032_reopen_and_copy_session.sql
-- ============================================================
-- Gjenåpne en avsluttet økt, og kopier en økt til et nytt utkast.
--
-- Two inverses the lifecycle was missing. `finish_session` had no counterpart,
-- so a workout finished by mistake — or one finished before the plan was
-- corrected — was a dead end: `prevent_in_progress_session_changes` locks every
-- row of a completed session. And there was no way to reuse a plan: a coach who
-- runs the same session next week had to rebuild it block by block.

-- The mirror image of `undo_session_start`, one state further along: the plan
-- returns to "ready to start" with its attendance and groups intact, so it can
-- be corrected and run again. Like every other transition against a locked
-- session it opens `plannr.unlocked_session` for this session id, for the
-- length of this transaction only.
create or replace function public.reopen_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;
  if target.status <> 'completed' then
    raise exception 'Bare en avsluttet økt kan gjenåpnes';
  end if;

  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions
  set status = 'published',
      started_at = null,
      completed_at = null,
      grouping_kind = null,
      updated_by = auth.uid()
  where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

revoke execute on function public.reopen_session(uuid) from public, anon;
grant execute on function public.reopen_session(uuid) to authenticated;

-- Copying is one RPC rather than three round-trips from the browser because it
-- is one transaction: a plan that arrived without its blocks, or blocks without
-- their activities, would be worse than no copy at all. The source is only read,
-- so a session in any state can be copied — a finished one most of all.
--
-- What comes along: the plan and everything in it. What does not: the date
-- (the caller names a new one, or none), the status (always a fresh draft), and
-- attendance and groups, which are the record of one particular evening rather
-- than part of the plan.
create or replace function public.copy_session(
  source_session_id uuid,
  new_title text default null,
  new_starts_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  source public.sessions%rowtype;
  copy_id uuid;
  copy_title text;
begin
  select * into source from public.sessions where id = source_session_id;

  if not found or not public.is_team_member(source.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;

  copy_title := coalesce(nullif(btrim(coalesce(new_title, '')), ''), source.title);

  insert into public.sessions (team_id, title, starts_at, venue, planned_duration_minutes, objective, notes, status, created_by, updated_by)
  values (source.team_id, copy_title, new_starts_at, source.venue, source.planned_duration_minutes, source.objective, source.notes, 'draft', auth.uid(), auth.uid())
  returning id into copy_id;

  -- `position` is unique per session and copied verbatim, so it is also the map
  -- from a source block to the block just made from it. The activities are
  -- inserted in the same statement, from the source blocks the data-modifying
  -- CTE does not touch.
  with copied_blocks as (
    insert into public.session_blocks (session_id, title, notes, position, updated_by)
    select copy_id, source_block.title, source_block.notes, source_block.position, auth.uid()
    from public.session_blocks source_block
    where source_block.session_id = source_session_id
    returning id, position
  )
  insert into public.session_items (block_id, kind, exercise_id, title, description, media_url, thumbnail_url, duration_minutes, coaching_notes, assigned_coach_id, position, updated_by)
  select copied.id, item.kind, item.exercise_id, item.title, item.description, item.media_url, item.thumbnail_url, item.duration_minutes, item.coaching_notes,
         -- A coach who has since left the team would be refused by
         -- `validate_session_item_coach` and take the whole copy down with them,
         -- so the new plan starts out unassigned where the old one named them.
         case when exists (
           select 1 from public.team_memberships membership
           where membership.team_id = source.team_id and membership.profile_id = item.assigned_coach_id
         ) then item.assigned_coach_id end,
         item.position, auth.uid()
  from public.session_blocks source_block
  join copied_blocks copied on copied.position = source_block.position
  join public.session_items item on item.block_id = source_block.id
  where source_block.session_id = source_session_id;

  return copy_id;
end;
$$;

revoke execute on function public.copy_session(uuid, text, timestamptz) from public, anon;
grant execute on function public.copy_session(uuid, text, timestamptz) to authenticated;

-- Make the new RPCs visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609020033_session_digest_email.sql
-- ============================================================
-- The morning digest: "dagens økt" in the coaches' inboxes on the day it runs.
--
-- Shipped as 202609020032, which 202609020032_reopen_and_copy_session.sql
-- already held; renamed to 033 so the ordering is readable from the
-- filenames. The SQL is unchanged and it ran against production under the
-- old number — there is nothing to apply here, and re-running it would stop
-- at `create policy` rather than change anything.
--
-- A scheduled job (Vercel Cron -> app/api/cron/daily-session-digest) wakes up
-- once every morning, finds the sessions starting that day and mails each coach
-- on the team. Two things have to live in the database for that to be safe:
--
--   1. A per-coach opt-out, so turning the mail off does not require a trip to
--      the Supabase dashboard.
--   2. A record of what has already been sent, so the job can be run twice —
--      by a cron retry, a redeploy, or a curl while testing — without mailing
--      anyone the same session twice.
--
-- The job itself has no signed-in user, so it reads with the secret key and
-- bypasses RLS. That is precisely why the log's uniqueness lives here as a
-- primary key rather than as a check in the route: the database is the only
-- thing that can arbitrate between two runs racing each other.

alter table public.profiles
  add column if not exists session_digest_email boolean not null default true;

comment on column public.profiles.session_digest_email is
  'Whether this coach receives the morning "dagens økt" email. Opt-out, default on.';

-- 202609020011 replaced the table-wide update grant with a column list, so a
-- coach cannot raise their own privileges. The new column has to be added to
-- that list explicitly or the toggle silently fails under RLS.
grant update (session_digest_email) on public.profiles to authenticated;

create table if not exists public.session_email_log (
  session_id uuid not null references public.sessions(id) on delete cascade,
  kind text not null check (kind in ('daily_digest')),
  recipient_profile_id uuid not null references public.profiles(id) on delete cascade,
  email citext not null,
  sent_at timestamptz not null default now(),
  primary key (session_id, kind, recipient_profile_id)
);

comment on table public.session_email_log is
  'One row per session per coach per email kind. The primary key is the idempotency guard: the digest job claims a row before sending and deletes its claim if the send fails.';

alter table public.session_email_log enable row level security;

-- Readable by the team the session belongs to — it answers "did the mail go
-- out?" without a dashboard. Nothing but the digest job writes here, and the
-- job uses the secret key, so no insert, update or delete policy exists.
create policy session_email_log_read_team on public.session_email_log for select to authenticated
  using (public.can_access_session(session_id));

revoke all on public.session_email_log from anon, authenticated;
grant select on public.session_email_log to authenticated;

-- The job's own lookup: every row for the sessions of one day.
create index if not exists idx_session_email_log_sent on public.session_email_log(sent_at desc);

-- ============================================================
-- 202609130001_fixture_team_colours.sql
-- ============================================================
-- Apply manually after the existing team_fixtures migration.
-- Existing member/admin RLS and grants continue to protect this metadata.
alter table public.team_fixtures
  add column if not exists our_team_colors jsonb not null default '{}'::jsonb;

alter table public.team_fixtures
  add constraint team_fixtures_colours_object
  check (jsonb_typeof(our_team_colors) = 'object' and octet_length(our_team_colors::text) <= 4096);

comment on column public.team_fixtures.our_team_colors is
  'Own team names mapped to Grep palette IDs. Latest imported assignment is used across that workspace.';

notify pgrst, 'reload schema';

-- ============================================================
-- 202609130002_station_blocks.sql
-- ============================================================
-- Stations blocks: a bolk whose activities run in parallel rather than in
-- sequence. The team is split into as many groups as there are stations and
-- rotates between them, so the minutes belong to the block — one rotation —
-- and not to each activity.
--
-- The stations themselves are the block's own `session_items`: station order is
-- `position`, and `assigned_coach_id` finally means what a coach expects it to
-- mean, namely who mans that station.

create type public.session_block_kind as enum ('sequence', 'stations');

alter table public.session_blocks
  add column kind public.session_block_kind not null default 'sequence',
  add column rotation_minutes integer check (rotation_minutes between 1 and 60),
  -- A rotation only means anything on a stations block, and a stations block
  -- without one has no duration at all.
  add constraint session_blocks_rotation_requires_stations
    check ((kind = 'stations') = (rotation_minutes is not null));

/*
 * Every station lasts one rotation, so `duration_minutes` on a station item is
 * not the coach's to set — it is the block's rotation, mirrored down. Keeping
 * the copy rather than deriving it at read time is what lets `blockDuration`,
 * the time budget, the session view, the workout runner and the morning digest
 * all keep summing item minutes and still get `stations × rotation` right,
 * without any of them learning a second formula. The trigger pair below is what
 * makes the copy impossible to drift from the block.
 */
create or replace function public.sync_station_item_duration() returns trigger
language plpgsql set search_path = public as $$
declare
  rotation integer;
begin
  select b.rotation_minutes into rotation
  from public.session_blocks b
  where b.id = new.block_id and b.kind = 'stations';
  if rotation is not null then new.duration_minutes := rotation; end if;
  return new;
end;
$$;

create or replace function public.sync_station_durations_from_block() returns trigger
language plpgsql set search_path = public as $$
begin
  update public.session_items
  set duration_minutes = new.rotation_minutes
  where block_id = new.id and duration_minutes is distinct from new.rotation_minutes;
  return null;
end;
$$;

drop trigger if exists items_sync_station_duration on public.session_items;
create trigger items_sync_station_duration
before insert or update of block_id, duration_minutes on public.session_items
for each row execute function public.sync_station_item_duration();

-- Fires after the block is written, so the items see the new rotation. A
-- session that is `in_progress` is locked by `prevent_in_progress_session_changes`
-- on the block itself, which is the right answer: the rotation cannot change
-- once the workout has started, so this cascade never runs against locked rows.
drop trigger if exists blocks_sync_station_durations on public.session_blocks;
create trigger blocks_sync_station_durations
after update of kind, rotation_minutes on public.session_blocks
for each row when (new.kind = 'stations')
execute function public.sync_station_durations_from_block();

/*
 * `copy_session` names the block columns it copies, so without this a copied
 * stations block would come back as an ordinary one — the plan intact on the
 * face of it, but run in sequence and no longer asking for a group per station.
 * Redefined here whole rather than patched, since 202609020032 has shipped.
 */
create or replace function public.copy_session(
  source_session_id uuid,
  new_title text default null,
  new_starts_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  source public.sessions%rowtype;
  copy_id uuid;
  copy_title text;
begin
  select * into source from public.sessions where id = source_session_id;

  if not found or not public.is_team_member(source.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;

  copy_title := coalesce(nullif(btrim(coalesce(new_title, '')), ''), source.title);

  insert into public.sessions (team_id, title, starts_at, venue, planned_duration_minutes, objective, notes, status, created_by, updated_by)
  values (source.team_id, copy_title, new_starts_at, source.venue, source.planned_duration_minutes, source.objective, source.notes, 'draft', auth.uid(), auth.uid())
  returning id into copy_id;

  -- `position` is unique per session and copied verbatim, so it is also the map
  -- from a source block to the block just made from it. The activities are
  -- inserted in the same statement, from the source blocks the data-modifying
  -- CTE does not touch.
  with copied_blocks as (
    insert into public.session_blocks (session_id, title, notes, kind, rotation_minutes, position, updated_by)
    select copy_id, source_block.title, source_block.notes, source_block.kind, source_block.rotation_minutes, source_block.position, auth.uid()
    from public.session_blocks source_block
    where source_block.session_id = source_session_id
    returning id, position
  )
  insert into public.session_items (block_id, kind, exercise_id, title, description, media_url, thumbnail_url, duration_minutes, coaching_notes, assigned_coach_id, position, updated_by)
  select copied.id, item.kind, item.exercise_id, item.title, item.description, item.media_url, item.thumbnail_url, item.duration_minutes, item.coaching_notes,
         -- A coach who has since left the team would be refused by
         -- `validate_session_item_coach` and take the whole copy down with them,
         -- so the new plan starts out unassigned where the old one named them.
         case when exists (
           select 1 from public.team_memberships membership
           where membership.team_id = source.team_id and membership.profile_id = item.assigned_coach_id
         ) then item.assigned_coach_id end,
         item.position, auth.uid()
  from public.session_blocks source_block
  join copied_blocks copied on copied.position = source_block.position
  join public.session_items item on item.block_id = source_block.id
  where source_block.session_id = source_session_id;

  return copy_id;
end;
$$;

revoke execute on function public.copy_session(uuid, text, timestamptz) from public, anon;
grant execute on function public.copy_session(uuid, text, timestamptz) to authenticated;

-- Make the new schema visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609130003_profile_display_name.sql
-- ============================================================
-- The coach's screen name.
--
-- `handle_new_user` seeds `full_name` from the email local part, because an
-- account exists before anyone has asked its owner what to call them. That
-- placeholder is what every avatar, byline and morning letter shows, so the
-- coach now renames themselves from /team → Innstillinger. Nothing about auth
-- changes: `update (full_name, avatar_url, must_set_password)` was already
-- granted to `authenticated` by `202609020011`, and the `profiles_update_self`
-- policy already limits the rename to the coach's own row.
--
-- What is new is that the column is now user input, so the database states the
-- same rule the form does. Existing rows are tidied first, or the constraint
-- could not be added: whitespace collapsed, and anything left too short falls
-- back to the default name.

update public.profiles
set full_name = regexp_replace(btrim(full_name), '\s+', ' ', 'g')
where full_name is distinct from regexp_replace(btrim(full_name), '\s+', ' ', 'g');

update public.profiles
set full_name = 'Trener'
where char_length(full_name) < 2;

update public.profiles
set full_name = left(full_name, 60)
where char_length(full_name) > 60;

alter table public.profiles
  add constraint profiles_full_name_length
  check (char_length(full_name) between 2 and 60);

-- Normalizing in the database as well keeps the stored name tidy whatever the
-- writer is — the app, a dashboard edit, or a future import. On insert a name
-- too short for the constraint falls back to the default, because the seeded
-- name is the email local part and an address like `o@klubb.no` must not fail
-- account creation. On update it is left alone, so a rename that breaks the
-- rule is refused out loud rather than silently replaced.
create or replace function public.normalize_profile_full_name() returns trigger
language plpgsql set search_path = public as $$
begin
  new.full_name := regexp_replace(btrim(coalesce(new.full_name, '')), '\s+', ' ', 'g');
  if tg_op = 'INSERT' and char_length(new.full_name) < 2 then
    new.full_name := 'Trener';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_normalize_full_name on public.profiles;
create trigger profiles_normalize_full_name
before insert or update of full_name on public.profiles
for each row execute function public.normalize_profile_full_name();

-- ============================================================
-- 202609130004_admin_set_display_name.sql
-- ============================================================
-- A system administrator renames a coach.
--
-- Accounts are created from the Supabase dashboard, so `full_name` starts as
-- the email local part — "gard.pavels.hoivang" in the admin's own team list.
-- The coach can fix that themselves from /team → Innstillinger (202609130003),
-- but the administrator who onboards them should not have to wait for it.
--
-- An RPC rather than a second update policy on `profiles`: the column grant is
-- table-wide, so a policy letting a global admin update another coach's row
-- would hand them `avatar_url` and the personal `session_digest_email` opt-out
-- along with the name. This grants exactly one column on exactly one row, and
-- re-checks the caller's own `is_global_admin` inside the database, where the
-- client cannot skip it.
--
-- The normalizing trigger and the length constraint from 202609130003 apply
-- here too, so the administrator cannot store a name the coach could not.
create or replace function public.admin_set_display_name(profile_id uuid, display_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_global_admin() then raise exception 'Du må være systemadministrator'; end if;
  update public.profiles set full_name = display_name
  where id = profile_id and deleted_at is null;
  if not found then raise exception 'Fant ikke kontoen'; end if;
end;
$$;

revoke execute on function public.admin_set_display_name(uuid, text) from public, anon;
grant execute on function public.admin_set_display_name(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- 202609170001_exercise_collections.sql
-- ============================================================
-- Samlinger: named shortlists of library exercises, shared by the coaching team.
--
-- Favoritter (202609020022) stays exactly as it is and is deliberately not
-- folded into this table. A heart is private — "nobody sees another coach's
-- hearts, global admin included" — while a samling is coaching content the
-- staff works from together ("Oktober 2026 fokus"), the same split
-- `warmup_routines` and `team_month_focus` already make. Merging the two would
-- have meant publishing every existing private heart to a teammate, and there
-- is no principled answer to which of a two-team coach's teams would receive
-- them. So: one concept per lifetime, two tables, one single-select group in
-- the rail.
--
-- There is no position column, and that is a decision rather than an omission.
-- A samling is a filter over the library, not a plan; the moment it carries an
-- order it starts competing with `sessions`, which already owns "these
-- activities, in this order, on this date".
create table public.exercise_collections (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Two samlinger called "Oktober" and "oktober" are the same samling to everyone
-- but Postgres, so the uniqueness is on the folded, trimmed name. This is also
-- what makes a rename collide loudly instead of quietly producing a duplicate.
create unique index exercise_collections_team_name_key on public.exercise_collections(team_id, lower(trim(name)));
create index exercise_collections_team on public.exercise_collections(team_id);

-- Membership is a set, not a list: the primary key is the whole story, and an
-- "add" that runs twice is the same row rather than a duplicate. That is what
-- lets two coaches curate one samling at the same time without a merge — every
-- write is an insert or a delete of one known key.
create table public.exercise_collection_items (
  collection_id uuid not null references public.exercise_collections(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (collection_id, exercise_id)
);

-- The primary key already indexes a samling's own contents; this one serves the
-- reverse lookup a cascade from `exercises` needs.
create index exercise_collection_items_exercise on public.exercise_collection_items(exercise_id);

-- Archiving is untouched, exactly as it is for favourites: an archived exercise
-- keeps its place in a samling (the library query already filters
-- `archived_at`), while deleting the exercise cascades it away.

create trigger exercise_collections_touch before update on public.exercise_collections for each row execute function public.touch_updated_at();

-- The items table has no team_id of its own, so every policy on it would
-- otherwise re-derive membership through a subquery that is itself subject to
-- the parent's RLS. `can_access_block` solves the same problem the same way.
create or replace function public.can_access_collection(target_collection_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from public.exercise_collections collection
    where collection.id = target_collection_id and public.is_team_member(collection.team_id)
  )
$$;

alter table public.exercise_collections enable row level security;
alter table public.exercise_collection_items enable row level security;

-- A samling is coaching content, so every coach on the team may make, rename,
-- fill and delete one — the split `warmup_routines` uses, not the admin-only
-- one the roster and the match import use. `created_by` records who started it
-- and is never rewritten by a rename.
create policy exercise_collections_read_member on public.exercise_collections for select to authenticated using (public.is_team_member(team_id));
create policy exercise_collections_add_member on public.exercise_collections for insert to authenticated with check (public.is_team_member(team_id) and created_by = auth.uid());
create policy exercise_collections_edit_member on public.exercise_collections for update to authenticated using (public.is_team_member(team_id)) with check (public.is_team_member(team_id));
create policy exercise_collections_delete_member on public.exercise_collections for delete to authenticated using (public.is_team_member(team_id));

-- There is no update policy on the membership rows: an exercise is only ever
-- put into a samling or taken out of it.
create policy exercise_collection_items_read_member on public.exercise_collection_items for select to authenticated using (public.can_access_collection(collection_id));
create policy exercise_collection_items_add_member on public.exercise_collection_items for insert to authenticated with check (public.can_access_collection(collection_id));
create policy exercise_collection_items_delete_member on public.exercise_collection_items for delete to authenticated using (public.can_access_collection(collection_id));

revoke all on public.exercise_collections, public.exercise_collection_items from anon, authenticated;
grant select, insert, update, delete on public.exercise_collections to authenticated;
grant select, insert, delete on public.exercise_collection_items to authenticated;
revoke execute on function public.can_access_collection(uuid) from public, anon;
grant execute on function public.can_access_collection(uuid) to authenticated;

-- A brand-new table is invisible to PostgREST until it re-reads the schema.
notify pgrst, 'reload schema';

-- ============================================================
-- 202609250001_global_admin_reads_sessions.sql
-- ============================================================
-- The platform owner reads every team's training plans.
--
-- 202609020018 kept the global admin out of the plans of a team they do not
-- coach. That is relaxed for the plans themselves — the session, its blocks
-- and its activities — and for reading only:
--
--   * These are extra permissive SELECT policies, OR'd with the membership
--     ones. `can_access_session` / `can_access_block` are left alone, because
--     every insert/update/delete policy and the Realtime topic are built from
--     them; widening the helpers would hand out write access and live presence
--     along with the read.
--   * The roster, attendance and groupings stay team-only. A plan names no
--     players, so the admin sees what a team trains without seeing who.

create policy sessions_read_global_admin on public.sessions for select to authenticated
  using (public.is_global_admin());
create policy blocks_read_global_admin on public.session_blocks for select to authenticated
  using (public.is_global_admin());
create policy items_read_global_admin on public.session_items for select to authenticated
  using (public.is_global_admin());

-- ============================================================
-- 202610050001_exercise_link_media.sql
-- ============================================================
-- An exercise can point at a page Grep cannot show — an Instagram reel, a
-- TikTok, a club's drill page — which the app offers as a link to open rather
-- than drawing it as a picture. Session items copy only the url and the
-- thumbnail, so they need nothing new: an image is saved as its own thumbnail
-- and a link never is, which is how the app tells the two apart there.
alter type public.exercise_media_kind add value if not exists 'link';

-- Make the new value available to PostgREST when run in the SQL editor.
notify pgrst, 'reload schema';

-- ============================================================
-- Commit the enum addition from 202610050001 before it is used below.
-- ============================================================
commit;

-- ============================================================
-- 202610080001_station_rotation_as_definer.sql
-- ============================================================
-- Changing a rotation failed for any coach but the last one to touch each station.
--
-- `sync_station_durations_from_block` (202609130002) mirrors the rotation onto
-- every station with an `update` that runs as the coach who changed the block.
-- That update is checked against `items_edit_team`, whose `with check` demands
-- `updated_by = auth.uid()` — and the cascade leaves `updated_by` as it was. So
-- as soon as a station was written by a colleague, the copy was refused, the
-- whole statement rolled back with it, and the coach was told "Handlingen kunne
-- ikke fullføres" while the stepper went on showing the minutes nobody saved.
--
-- The coach was already allowed to change the block — RLS said so before this
-- trigger ever ran — and the cascade only ever touches that block's own items
-- with a value read from that row. It is bookkeeping, not an edit of anyone's
-- station, so it runs as definer rather than claiming authorship of the rows.
-- `prevent_in_progress_session_changes` is a trigger, not a policy, and still
-- fires on every item it touches.
create or replace function public.sync_station_durations_from_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.session_items
  set duration_minutes = new.rotation_minutes
  where block_id = new.id and duration_minutes is distinct from new.rotation_minutes;
  return null;
end;
$$;

revoke execute on function public.sync_station_durations_from_block() from public, anon, authenticated;

-- ============================================================
-- 202610080003_focus_periods.sql
-- ============================================================
-- Fokus is a run of weeks, not a calendar month.
--
-- A team's focus rarely starts on the first and ends on the thirtieth: a
-- defensive block runs three weeks up to a cup, a pre-season theme six. So a
-- focus is now a period like a phase in the season plan — a Monday, a number
-- of weeks, a name for the bar in the season overview, one sentence on what it
-- is for, and its points one per line. Whatever focus is running today is the
-- one the Økter page, the front page and the morning email show.
--
-- The days are plain dates in the club's calendar, as the season overview lays
-- its week columns out; a session belongs to a focus when the day it starts on
-- (in the coach's zone) falls inside it.
--
-- Two focuses on one team never overlap, so "the current focus" always has one
-- answer. The builder refuses an overlap before it is sent (`overlappingFocus`
-- in lib/focus.ts) and the exclusion constraint below refuses it here.
create extension if not exists btree_gist with schema extensions;

create table public.team_focus_periods (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  note text not null default '' check (char_length(note) <= 400),
  notes text not null default '' check (char_length(notes) <= 1000),
  starts_on date not null check (extract(isodow from starts_on) = 1),
  weeks smallint not null check (weeks between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint team_focus_periods_no_overlap exclude using gist (team_id with =, daterange(starts_on, starts_on + weeks * 7) with &&)
);

-- The exclusion constraint's GiST index already leads with team_id, which is
-- the only filter the browser and the morning job ever read by.

create trigger team_focus_periods_touch before update on public.team_focus_periods for each row execute function public.touch_updated_at();

alter table public.team_focus_periods enable row level security;

-- Coaching content, written by every coach on the team — the same split as
-- `team_month_focus` before it and `warmup_routines`.
create policy team_focus_periods_read_member on public.team_focus_periods for select to authenticated using (public.is_team_member(team_id));
create policy team_focus_periods_add_member on public.team_focus_periods for insert to authenticated with check (public.is_team_member(team_id));
create policy team_focus_periods_edit_member on public.team_focus_periods for update to authenticated using (public.is_team_member(team_id)) with check (public.is_team_member(team_id));
create policy team_focus_periods_delete_member on public.team_focus_periods for delete to authenticated using (public.is_team_member(team_id));

revoke all on public.team_focus_periods from anon, authenticated;
grant select, insert, update, delete on public.team_focus_periods to authenticated;

-- Carry every month focus over as the weeks of that month. A week belongs to
-- the month its Thursday is in — the rule the season overview draws its month
-- headings by — so neighbouring months become neighbouring periods and never
-- overlap. A month focus had only its sentence (and, if 202610080002 was run,
-- perhaps a name and points); the name is read through `to_jsonb` so this runs
-- whether or not that column exists. Without a name, a short sentence becomes
-- the name and a long one is cut to fit, keeping the whole sentence as the note.
insert into public.team_focus_periods (team_id, title, note, notes, starts_on, weeks, created_at, updated_at, updated_by)
select
  f.team_id,
  coalesce(nullif(trim(to_jsonb(f) ->> 'title'), ''), left(trim(f.note), 80)),
  case when nullif(trim(to_jsonb(f) ->> 'title'), '') is null and char_length(trim(f.note)) <= 80 then '' else trim(f.note) end,
  coalesce(to_jsonb(f) ->> 'notes', ''),
  first_thursday - 3,
  ((last_day - first_thursday) / 7 + 1)::smallint,
  f.created_at,
  f.updated_at,
  f.updated_by
from public.team_month_focus f
cross join lateral (select to_date(f.month || '-01', 'YYYY-MM-DD') as first_day) d
cross join lateral (select
  d.first_day + ((4 - extract(isodow from d.first_day)::integer + 7) % 7) as first_thursday,
  (d.first_day + interval '1 month' - interval '1 day')::date as last_day) t;

-- `team_month_focus` is left in place, unread, so nothing is lost if this needs
-- another look. A later migration can drop it.

-- Make the new table visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202610140001_session_item_coaches.sql
-- ============================================================
-- Flere ansvarlige trenere per aktivitet.
--
-- 202609020025 gave each activity one responsible coach, and a station proved
-- that one too few: the shooting station wants a coach feeding balls and one
-- watching the technique, and the goalkeepers are often taken by two. So the
-- single `assigned_coach_id` becomes a set, `assigned_coach_ids`.
--
-- An array on the item row rather than a join table, because the assignment is
-- still nothing more than a field of the plan: it is loaded with the row,
-- written by the same `update`, locked by the same trigger once the workout
-- starts, broadcast by the same realtime trigger, and copied with the row by
-- `copy_session`. A table of its own would need every one of those again.
--
-- Empty, not null, is "the whole coaching team" — still the common case.
alter table public.session_items
  add column if not exists assigned_coach_ids uuid[] not null default '{}';

-- A null inside the array would read as a coach nobody can look up, and the
-- cap is a ceiling no coaching team comes near, not a rule anybody plans to.
alter table public.session_items
  drop constraint if exists session_items_assigned_coach_ids_check;
alter table public.session_items
  add constraint session_items_assigned_coach_ids_check
  check (array_position(assigned_coach_ids, null) is null and cardinality(assigned_coach_ids) <= 20);

-- Carry every existing assignment across. A started or finished workout is
-- locked by `prevent_in_progress_session_changes`, so each session is unlocked
-- for this transaction the way the lifecycle RPCs do it — the plan's content
-- does not change, only the shape of the column holding it.
do $$
declare
  target record;
begin
  for target in
    select distinct block.session_id
    from public.session_items item
    join public.session_blocks block on block.id = item.block_id
    where item.assigned_coach_id is not null
  loop
    perform set_config('plannr.unlocked_session', target.session_id::text, true);
    update public.session_items item
    set assigned_coach_ids = array[item.assigned_coach_id]
    from public.session_blocks block
    where block.id = item.block_id
      and block.session_id = target.session_id
      and item.assigned_coach_id is not null
      and cardinality(item.assigned_coach_ids) = 0;
  end loop;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

-- The same rule as before, for each coach: nobody outside the session's team.
-- Only the coaches a write *adds* are checked, so a coach who has since left
-- the team survives every other edit — including taking a colleague off the
-- same activity — exactly as the single assignment did. Duplicates are folded
-- away rather than refused; a coach ticked twice is still one coach.
create or replace function public.validate_session_item_coach() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target_team_id uuid;
  added uuid[];
begin
  new.assigned_coach_ids := array(
    select entry.coach_id
    from unnest(new.assigned_coach_ids) with ordinality as entry(coach_id, ord)
    group by entry.coach_id
    order by min(entry.ord)
  );
  if tg_op = 'UPDATE' then
    added := array(select coach_id from unnest(new.assigned_coach_ids) coach_id where coach_id <> all(old.assigned_coach_ids));
  else
    added := new.assigned_coach_ids;
  end if;
  if cardinality(added) = 0 then return new; end if;
  select session.team_id into target_team_id
  from public.session_blocks block
  join public.sessions session on session.id = block.session_id
  where block.id = new.block_id;
  if exists (
    select 1 from unnest(added) coach_id
    where not exists (
      select 1 from public.team_memberships
      where team_id = target_team_id and profile_id = coach_id
    )
  ) then
    raise exception 'Ansvarlig trener må være trener på laget';
  end if;
  return new;
end;
$$;

drop trigger if exists items_validate_coach on public.session_items;
create trigger items_validate_coach before insert or update on public.session_items
for each row execute function public.validate_session_item_coach();

revoke execute on function public.validate_session_item_coach() from public, anon, authenticated;

/*
 * `copy_session` names the item columns it copies, so it is redefined whole —
 * 202609130002 has shipped. A coach who has since left the team would be
 * refused by `validate_session_item_coach` and take the whole copy down with
 * them, so they are left off the new plan; the colleagues they shared the
 * activity with come along.
 */
create or replace function public.copy_session(
  source_session_id uuid,
  new_title text default null,
  new_starts_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  source public.sessions%rowtype;
  copy_id uuid;
  copy_title text;
begin
  select * into source from public.sessions where id = source_session_id;

  if not found or not public.is_team_member(source.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;

  copy_title := coalesce(nullif(btrim(coalesce(new_title, '')), ''), source.title);

  insert into public.sessions (team_id, title, starts_at, venue, planned_duration_minutes, objective, notes, status, created_by, updated_by)
  values (source.team_id, copy_title, new_starts_at, source.venue, source.planned_duration_minutes, source.objective, source.notes, 'draft', auth.uid(), auth.uid())
  returning id into copy_id;

  -- `position` is unique per session and copied verbatim, so it is also the map
  -- from a source block to the block just made from it. The activities are
  -- inserted in the same statement, from the source blocks the data-modifying
  -- CTE does not touch.
  with copied_blocks as (
    insert into public.session_blocks (session_id, title, notes, kind, rotation_minutes, position, updated_by)
    select copy_id, source_block.title, source_block.notes, source_block.kind, source_block.rotation_minutes, source_block.position, auth.uid()
    from public.session_blocks source_block
    where source_block.session_id = source_session_id
    returning id, position
  )
  insert into public.session_items (block_id, kind, exercise_id, title, description, media_url, thumbnail_url, duration_minutes, coaching_notes, assigned_coach_ids, position, updated_by)
  select copied.id, item.kind, item.exercise_id, item.title, item.description, item.media_url, item.thumbnail_url, item.duration_minutes, item.coaching_notes,
         array(
           select entry.coach_id
           from unnest(item.assigned_coach_ids) with ordinality as entry(coach_id, ord)
           where exists (
             select 1 from public.team_memberships membership
             where membership.team_id = source.team_id and membership.profile_id = entry.coach_id
           )
           order by entry.ord
         ),
         item.position, auth.uid()
  from public.session_blocks source_block
  join copied_blocks copied on copied.position = source_block.position
  join public.session_items item on item.block_id = source_block.id
  where source_block.session_id = source_session_id;

  return copy_id;
end;
$$;

revoke execute on function public.copy_session(uuid, text, timestamptz) from public, anon;
grant execute on function public.copy_session(uuid, text, timestamptz) to authenticated;

/*
 * Account deletion took the deleted coach off every activity with one
 * `update`, and redefining it for the array is also the moment to fix what that
 * update missed: an activity in a started or finished workout is locked, so
 * deleting anybody who had ever been given one failed with "Denne økten er
 * avsluttet og låst". Each affected session is now unlocked for its own update,
 * as the lifecycle RPCs do. Everything else is 202609020030 unchanged.
 */
create or replace function public.handle_deleted_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  tombstone_email public.citext := ('deleted+' || old.id::text || '@deleted.invalid')::public.citext;
  assigned record;
begin
  -- A platform owner must first transfer or revoke that authority explicitly.
  -- This also protects the last global admin from a mistaken dashboard click.
  if exists (
    select 1 from public.profiles
    where id = old.id and is_global_admin
  ) then
    raise exception 'En systemadministrator kan ikke slettes permanent';
  end if;

  -- Access and private preferences disappear with the login account.
  perform set_config('grep.account_deletion_profile_id', old.id::text, true);
  delete from public.team_memberships where profile_id = old.id;
  perform set_config('grep.account_deletion_profile_id', '', true);
  delete from public.exercise_favorites where profile_id = old.id;

  for assigned in
    select distinct block.session_id
    from public.session_items item
    join public.session_blocks block on block.id = item.block_id
    where old.id = any(item.assigned_coach_ids)
  loop
    perform set_config('plannr.unlocked_session', assigned.session_id::text, true);
    update public.session_items item
    set assigned_coach_ids = array_remove(item.assigned_coach_ids, old.id)
    from public.session_blocks block
    where block.id = item.block_id
      and block.session_id = assigned.session_id
      and old.id = any(item.assigned_coach_ids);
  end loop;
  perform set_config('plannr.unlocked_session', '', true);

  -- An unused invitation is no longer actionable. Accepted invitations remain
  -- as audit history, but must not retain the deleted person's email address.
  delete from public.team_invitations
  where accepted_at is null
    and lower(email::text) = lower(coalesce(old.email, ''));

  update public.team_invitations
  set email = tombstone_email
  where accepted_at is not null
    and lower(email::text) = lower(coalesce(old.email, ''));

  -- Keep only the stable id needed by historical foreign keys.
  update public.profiles
  set email = tombstone_email,
      full_name = 'Slettet bruker',
      avatar_url = null,
      is_global_admin = false,
      must_set_password = false,
      deleted_at = now()
  where id = old.id;

  return old;
end;
$$;

-- Nothing reads the single column any more: the functions above were the last
-- writers, and the app ships reading `assigned_coach_ids`.
alter table public.session_items drop column if exists assigned_coach_id;

-- Make the new column visible to PostgREST immediately after a manual SQL
-- Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202611120001_exercise_subtopics.sql
-- ============================================================
-- Undertema: a second level under each of the six exercise topics (issue #9,
-- decision 4).
--
-- Stored like `age_groups` (202609020023): a label array on the exercise, not a
-- topics table. The values are stable keys qualified by their topic
-- ('forsvar.teknikk', 'malvakt.teknikk' — "Teknikk" appears under both), and the
-- UI renders the Norwegian label from `EXERCISE_SUBTOPICS` in lib/types.ts. That
-- list and the one below are the same list; adding or renaming a subtopic is a
-- new migration and a change there.
--
-- An exercise may carry several subtopics, but only from its own topic, so the
-- check compares the array with the keys allowed for the row's `category`. An
-- empty array — what every existing exercise gets, with no backfill — means
-- "not tagged": the exercise still shows under its topic, never under a
-- subtopic. The maintainer tags the existing library by hand.
alter table public.exercises
  add column if not exists subtopics text[] not null default '{}';

alter table public.exercises
  drop constraint if exists exercises_subtopics_check;

alter table public.exercises
  add constraint exercises_subtopics_check
  check (subtopics <@ case category
    when 'Angrep' then array['angrep.ballbehandling', 'angrep.kast-og-mottak', 'angrep.finter', 'angrep.1-mot-1', 'angrep.sma-grupper']::text[]
    when 'Forsvar' then array['forsvar.teknikk', 'forsvar.1-mot-1', 'forsvar.sma-grupper']::text[]
    when 'Skuddferdigheter' then array['skudd.gulvet', 'skudd.lufta', 'skudd.posisjon']::text[]
    when 'Målvakt' then array['malvakt.teknikk', 'malvakt.motorikk', 'malvakt.fysisk']::text[]
    when 'Fysisk' then array['fysisk.koordinasjon', 'fysisk.hurtighet', 'fysisk.styrke', 'fysisk.utholdenhet', 'fysisk.skadeforebygging']::text[]
    when 'Leker' then array['leker.oppvarming', 'leker.smalagsspill']::text[]
    else '{}'::text[]
  end);

-- No index: the browser loads the whole active library and filters in memory
-- (`filterExercises`). RLS and grants are unchanged — the `exercises` policies
-- are row-level and `insert, update` are table grants, so they cover the column.

-- Make the new column available to PostgREST immediately.
notify pgrst, 'reload schema';

-- ============================================================
-- 202611230001_remove_player_data.sql
-- ============================================================
-- Grep holds no data about players (decision 12, issue #42).
--
-- Until now each team kept a roster (`team_players`, minimised to
-- «Firstname L.» plus jersey number by `202609020004`), every session kept who
-- was present (`session_attendance`) and the groups drawn from them
-- (`session_groupings`, with the kind used recorded in
-- `sessions.grouping_kind`). Coaches plan and run sessions; Grep does not need
-- to know who the players are. Dropping the tables removes every player row
-- from the database rather than hiding it, which is the point: there is
-- nothing left to leak, and no setup step between a coach and the session.
--
-- Order matters. Every function that still names the tables, the column or
-- the type is replaced first, so nothing is left pointing at a dropped object:
--
--   1. `start_session(uuid)` — one way to start, with the checks
--      `start_session_without_setup` has had. The two old entry points,
--      `start_session(uuid, session_grouping_kind)` and
--      `start_session_without_setup(uuid)`, are dropped.
--   2. `undo_session_start` and `reopen_session` without `grouping_kind`.
--      `copy_session` (last replaced in `202610140001`) and the lock trigger
--      `prevent_in_progress_session_changes` name neither the tables nor the
--      column, so they stay as they are.
--   3. The tables (their policies and triggers, the name-minimising one
--      included, go with them), then `player_belongs_to_session` and
--      `minimize_team_player_name`, the column and the type.
--
-- `202609020029` still names the attendance and grouping tables, but it is a
-- one-time cleanup that ran long ago; it runs before this file in a fresh
-- bootstrap, when the tables still exist.
--
-- Safe to run twice: `create or replace` for the functions, `if exists` on
-- every drop.

-- 1. Starting a session ------------------------------------------------------

create or replace function public.start_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;
  if target.status <> 'published' then
    raise exception 'Bare en publisert økt kan startes';
  end if;

  update public.sessions
  set status = 'in_progress',
      started_at = now(),
      completed_at = null,
      updated_by = auth.uid()
  where id = target_session_id;
end;
$$;

revoke execute on function public.start_session(uuid) from public, anon;
grant execute on function public.start_session(uuid) to authenticated;

drop function if exists public.start_session(uuid, public.session_grouping_kind);
drop function if exists public.start_session_without_setup(uuid);

-- 2. The ways back -----------------------------------------------------------

create or replace function public.undo_session_start(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;
  if not found or not public.is_team_member(target.team_id) then raise exception 'Økten ble ikke funnet'; end if;
  if target.status <> 'in_progress' then raise exception 'Bare en pågående økt kan tilbakestilles'; end if;
  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions
  set status = 'published', started_at = null, completed_at = null, updated_by = auth.uid()
  where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

revoke execute on function public.undo_session_start(uuid) from public, anon;
grant execute on function public.undo_session_start(uuid) to authenticated;

create or replace function public.reopen_session(target_session_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare target public.sessions%rowtype;
begin
  select * into target from public.sessions where id = target_session_id for update;

  if not found or not public.is_team_member(target.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;
  if target.status <> 'completed' then
    raise exception 'Bare en avsluttet økt kan gjenåpnes';
  end if;

  perform set_config('plannr.unlocked_session', target_session_id::text, true);
  update public.sessions
  set status = 'published',
      started_at = null,
      completed_at = null,
      updated_by = auth.uid()
  where id = target_session_id;
  perform set_config('plannr.unlocked_session', '', true);
end;
$$;

revoke execute on function public.reopen_session(uuid) from public, anon;
grant execute on function public.reopen_session(uuid) to authenticated;

-- 3. The player data itself --------------------------------------------------

-- Attendance and groupings first: attendance references team_players.
drop table if exists public.session_attendance;
drop table if exists public.session_groupings;
drop table if exists public.team_players;

drop function if exists public.player_belongs_to_session(uuid, uuid);
drop function if exists public.minimize_team_player_name();

alter table public.sessions drop column if exists grouping_kind;
drop type if exists public.session_grouping_kind;

-- Make the changes visible to PostgREST immediately after a manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202611240001_session_item_suggestions.sql
-- ============================================================
-- «Foreslå alternativ»: a coach proposes a replacement exercise on an
-- activity in a colleague's plan (issue #52, decision 14).
--
-- Sessions are planned by one coach and run by a coaching team. A colleague
-- who thinks an exercise should be swapped could only edit the plan behind the
-- author's back or say so outside Grep. A suggestion is a row of its own
-- rather than a field on the activity because there can be several — one per
-- coach — and each has an author, a comment and a life of its own: it is
-- accepted («Bytt»), dismissed («Avvis») or withdrawn («Trekk tilbake»).
--
-- The row holds only the exercise id. Title, thumbnail and media come from the
-- library on screen, as they do for the activity itself, and accepting copies
-- the exercise's display data onto the activity the way adding it does.
--
-- What makes this plan content, and how each rule is kept:
--
--   * Access is the activity's: `can_access_session_item` goes item → block →
--     session → team, built from the helpers in 202609020001. A global admin
--     reads every team's suggestions, as they read every plan (202609250001),
--     and writes none.
--   * A coach writes only in their own name (`suggested_by = auth.uid()`), and
--     changes only their own suggestion. Any coach on the team may delete one:
--     dismissing a colleague's suggestion and withdrawing one's own are the
--     same delete.
--   * The lock: `prevent_in_progress_session_changes` covers the table, so
--     nothing is suggested, changed, dismissed or accepted once a workout has
--     started or finished. Deleting the session or the activity still
--     cascades here: by then the parent rows are gone, so the lock finds no
--     session to hold.
--   * Realtime: `broadcast_session_change` learns the table, so another
--     coach's open plan reloads and shows a suggestion the moment it is made.
--   * `copy_session` names the tables it copies and this is not one of them:
--     a copied plan starts without suggestions. Nothing to change there.
--   * Accepting is one `security definer` RPC, so the swap and the deletion of
--     the suggestion happen in one transaction or not at all.
--
-- Safe to run twice: `if not exists`, `drop … if exists` before `create`, and
-- `create or replace` for every function.

create table if not exists public.session_item_suggestions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.session_items(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  suggested_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  comment text not null default '' check (char_length(comment) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One suggestion per coach per activity; suggesting again is an upsert on it.
  unique (item_id, suggested_by)
);

-- The unique constraint already indexes `item_id` first. Deleting an exercise
-- cascades here, so that lookup gets an index of its own.
create index if not exists idx_session_item_suggestions_exercise on public.session_item_suggestions(exercise_id);

drop trigger if exists session_item_suggestions_touch on public.session_item_suggestions;
create trigger session_item_suggestions_touch before update on public.session_item_suggestions
for each row execute function public.touch_updated_at();

-- The activity's own access rule, for a table that hangs off the activity.
create or replace function public.can_access_session_item(target_item_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.session_items where id = target_item_id and public.can_access_block(block_id))
$$;

revoke execute on function public.can_access_session_item(uuid) from public, anon;
grant execute on function public.can_access_session_item(uuid) to authenticated;

-- Rules a policy cannot state, because they compare the row with others:
--
--   * Only an exercise activity takes suggestions — a free-text one has no
--     exercise to swap.
--   * The suggestion cannot name the exercise the activity already has.
--   * The exercise has to be one the coach can see in the library: not one
--     somebody else has archived. (The definer reads past RLS, so this is the
--     `exercises_authenticated_read` rule, stated here.)
--   * A suggestion stays on its activity and with its author — the column
--     grant already says so; this is the same rule for any definer writing
--     the table. A coach who wants another activity suggests there.
create or replace function public.validate_session_item_suggestion() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target_item public.session_items%rowtype;
  target_exercise public.exercises%rowtype;
begin
  -- First, so a coach outside the team gets one answer whatever the item is.
  if not public.can_access_session_item(new.item_id) then
    raise exception 'Aktiviteten ble ikke funnet';
  end if;
  if tg_op = 'UPDATE' and (new.item_id <> old.item_id or new.suggested_by <> old.suggested_by) then
    raise exception 'Et forslag kan ikke flyttes';
  end if;
  new.comment := btrim(coalesce(new.comment, ''));

  select * into target_item from public.session_items where id = new.item_id;
  if not found then raise exception 'Aktiviteten ble ikke funnet'; end if;
  if target_item.kind <> 'exercise' then
    raise exception 'Bare øvelser kan få forslag til alternativ';
  end if;
  if target_item.exercise_id is not distinct from new.exercise_id then
    raise exception 'Øvelsen er allerede i planen';
  end if;

  if tg_op = 'INSERT' or new.exercise_id <> old.exercise_id then
    select * into target_exercise from public.exercises where id = new.exercise_id;
    if not found or not (target_exercise.archived_at is null or target_exercise.created_by = auth.uid()) then
      raise exception 'Øvelsen ble ikke funnet';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists session_item_suggestions_validate on public.session_item_suggestions;
create trigger session_item_suggestions_validate before insert or update on public.session_item_suggestions
for each row execute function public.validate_session_item_suggestion();

revoke execute on function public.validate_session_item_suggestion() from public, anon, authenticated;

-- The lock, taught where a suggestion's session is: item → block → session.
-- Everything else is 202609020016 unchanged.
create or replace function public.prevent_in_progress_session_changes() returns trigger
language plpgsql set search_path = public as $$
declare
  target_session_id uuid;
  locked_status public.session_status;
begin
  if tg_table_name = 'sessions' then
    target_session_id := case when tg_op = 'DELETE' then old.id else new.id end;
  elsif tg_table_name = 'session_blocks' then
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  elsif tg_table_name = 'session_items' then
    select session_id into target_session_id from public.session_blocks
    where id = case when tg_op = 'DELETE' then old.block_id else new.block_id end;
  elsif tg_table_name = 'session_item_suggestions' then
    select block.session_id into target_session_id
    from public.session_items item
    join public.session_blocks block on block.id = item.block_id
    where item.id = case when tg_op = 'DELETE' then old.item_id else new.item_id end;
  else
    target_session_id := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  end if;
  if target_session_id is not null
     and coalesce(current_setting('plannr.unlocked_session', true), '') = target_session_id::text
  then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select status into locked_status from public.sessions
  where id = target_session_id and status in ('in_progress', 'completed');
  if locked_status = 'in_progress' then
    raise exception 'Denne økten pågår og er låst';
  elsif locked_status = 'completed' and not (tg_table_name = 'sessions' and tg_op = 'DELETE') then
    raise exception 'Denne økten er avsluttet og låst';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke execute on function public.prevent_in_progress_session_changes() from public, anon, authenticated;

drop trigger if exists session_item_suggestions_lock_in_progress on public.session_item_suggestions;
create trigger session_item_suggestions_lock_in_progress
before insert or update or delete on public.session_item_suggestions
for each row execute function public.prevent_in_progress_session_changes();

-- Realtime, taught the same path. Everything else is 202609020001 unchanged.
-- A suggestion removed by its activity's deletion finds no activity left and
-- sends nothing; the activity's own delete has already said so.
create or replace function public.broadcast_session_change() returns trigger
language plpgsql security definer set search_path = public, realtime as $$
declare target_session_id uuid;
begin
  if tg_table_name = 'sessions' then target_session_id := coalesce(new.id, old.id);
  elsif tg_table_name = 'session_blocks' then target_session_id := coalesce(new.session_id, old.session_id);
  elsif tg_table_name = 'session_item_suggestions' then
    select block.session_id into target_session_id
    from public.session_items item
    join public.session_blocks block on block.id = item.block_id
    where item.id = coalesce(new.item_id, old.item_id);
  else select session_id into target_session_id from public.session_blocks where id = coalesce(new.block_id, old.block_id); end if;
  if target_session_id is not null then
    perform realtime.broadcast_changes('session:' || target_session_id::text, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists session_item_suggestions_broadcast on public.session_item_suggestions;
create trigger session_item_suggestions_broadcast after insert or update or delete on public.session_item_suggestions
for each row execute function public.broadcast_session_change();

-- Policies -------------------------------------------------------------------

alter table public.session_item_suggestions enable row level security;

drop policy if exists session_item_suggestions_read_team on public.session_item_suggestions;
create policy session_item_suggestions_read_team on public.session_item_suggestions for select to authenticated
  using (public.can_access_session_item(item_id));

drop policy if exists session_item_suggestions_read_global_admin on public.session_item_suggestions;
create policy session_item_suggestions_read_global_admin on public.session_item_suggestions for select to authenticated
  using (public.is_global_admin());

drop policy if exists session_item_suggestions_add_team on public.session_item_suggestions;
create policy session_item_suggestions_add_team on public.session_item_suggestions for insert to authenticated
  with check (public.can_access_session_item(item_id) and suggested_by = auth.uid());

drop policy if exists session_item_suggestions_edit_own on public.session_item_suggestions;
create policy session_item_suggestions_edit_own on public.session_item_suggestions for update to authenticated
  using (public.can_access_session_item(item_id) and suggested_by = auth.uid())
  with check (public.can_access_session_item(item_id) and suggested_by = auth.uid());

drop policy if exists session_item_suggestions_delete_team on public.session_item_suggestions;
create policy session_item_suggestions_delete_team on public.session_item_suggestions for delete to authenticated
  using (public.can_access_session_item(item_id));

revoke all on public.session_item_suggestions from anon, authenticated;
grant select, delete on public.session_item_suggestions to authenticated;
-- The timestamps are the database's to write.
grant insert (id, item_id, exercise_id, suggested_by, comment) on public.session_item_suggestions to authenticated;
-- Re-suggesting replaces the coach's own row — an upsert on
-- `(item_id, suggested_by)` that changes only these two columns, which the app
-- writes as an update of that row. Nothing else about a suggestion changes.
grant update (exercise_id, comment) on public.session_item_suggestions to authenticated;

-- An exercise archived after it was suggested still shows on the card, marked
-- as archived, and can still be swapped in (issue #52). The library hides an
-- archived exercise from everybody but its author, so this read is added for
-- exactly the exercises suggested in a plan the coach can read. The inner
-- query runs under the coach's own RLS on suggestions, so it reveals nothing
-- outside their teams. It only ever adds archived rows, and says so first, so
-- the ordinary library read does not pay for the lookup.
drop policy if exists exercises_read_suggested on public.exercises;
create policy exercises_read_suggested on public.exercises for select to authenticated
  using (archived_at is not null and exists (select 1 from public.session_item_suggestions suggestion where suggestion.exercise_id = exercises.id));

-- Accepting --------------------------------------------------------------------

-- «Bytt»: the activity takes the suggested exercise — its id and the display
-- data a new activity would copy — and keeps everything that belongs to the
-- plan: position, minutes, stikkord and coaches. The suggestion goes, and so
-- does any other one that now names the exercise the activity has. The rest
-- stay: they are still alternatives for the same slot.
--
-- The update runs as the caller (`updated_by = auth.uid()`), so the activity's
-- own triggers broadcast it and check it as they would any edit.
create or replace function public.accept_item_suggestion(target_suggestion_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  suggestion public.session_item_suggestions%rowtype;
  target_item_id uuid;
  target_item public.session_items%rowtype;
  target_exercise public.exercises%rowtype;
  target_status public.session_status;
begin
  select item_id into target_item_id from public.session_item_suggestions where id = target_suggestion_id;
  if not found or not public.can_access_session_item(target_item_id) then
    raise exception 'Forslaget ble ikke funnet';
  end if;

  -- Rows are locked in the order deleting the activity takes them — the
  -- activity, then its suggestions — so the two cannot deadlock. The session
  -- is held `for share`, so a `start_session` running alongside waits for the
  -- swap rather than starting a workout under it.
  select * into target_item from public.session_items where id = target_item_id for update;
  select * into suggestion from public.session_item_suggestions where id = target_suggestion_id for update;
  if not found then
    raise exception 'Forslaget ble ikke funnet';
  end if;
  select session.status into target_status
  from public.session_blocks block
  join public.sessions session on session.id = block.session_id
  where block.id = target_item.block_id
  for share of session;
  if target_status = 'in_progress' then
    raise exception 'Denne økten pågår og er låst';
  elsif target_status = 'completed' then
    raise exception 'Denne økten er avsluttet og låst';
  end if;

  -- What the coach may read: the library's rule, plus the suggested-exercise
  -- read above, which a suggestion on their own team's plan always satisfies.
  -- So a missing exercise is refused here and an archived one is not.
  select * into target_exercise from public.exercises where id = suggestion.exercise_id;
  if not found then
    raise exception 'Øvelsen ble ikke funnet';
  end if;

  update public.session_items
  set kind = 'exercise',
      exercise_id = target_exercise.id,
      title = left(target_exercise.name, 140),
      description = target_exercise.description,
      media_url = target_exercise.media_url,
      thumbnail_url = target_exercise.thumbnail_url,
      updated_by = auth.uid()
  where id = target_item.id;

  delete from public.session_item_suggestions
  where item_id = target_item.id
    and (id = target_suggestion_id or exercise_id = target_exercise.id);
end;
$$;

revoke execute on function public.accept_item_suggestion(uuid) from public, anon;
grant execute on function public.accept_item_suggestion(uuid) to authenticated;

-- Make the new table and function visible to PostgREST immediately after a
-- manual SQL Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202611290001_session_item_variant.sql
-- ============================================================
-- A/B-spor: an exercise activity with a second, alternative exercise
-- (issue #57, decision 16).
--
-- A slot in the plan can be run at two levels — a basic drill and an advanced
-- one — with the team split between them. The activity's own exercise is the
-- A-spor; this adds the B-spor.
--
-- Columns on the item row rather than a table of their own, for the reason
-- 202610140001 gave for `assigned_coach_ids`: the B-spor is nothing more than
-- part of the activity. On the row it is loaded with the activity, written by
-- the same `update` under the same policies, locked by
-- `prevent_in_progress_session_changes` once the workout starts, and broadcast
-- by `broadcast_session_change`. Only `copy_session` names columns, so it is
-- redefined below to carry the B-spor into the copy.
--
-- Like the A-spor, the B-spor copies the exercise's display data when it is
-- picked (title, description, media, thumbnail), and the library wins on
-- screen; the copy is the fallback once the exercise is archived or deleted,
-- which is why `variant_exercise_id` is `on delete set null` and the title
-- stays. Minutes are the activity's and shared by both paths, so the block's
-- time and the clock do not change. Coaches are not shared: each path has its
-- own, because the team is split and somebody runs each half —
-- `assigned_coach_ids` is the A-spor's, `variant_assigned_coach_ids` the
-- B-spor's, under the same rules (`validate_session_item_coach`, the copy, and
-- account deletion). Which players run which path is not recorded (decision 12).
--
-- `variant_title` is null exactly when there is no B-spor.
--
-- Safe to run twice: `if not exists`, `drop … if exists` before `add
-- constraint`, `create or replace` for the function.

alter table public.session_items
  add column if not exists variant_exercise_id uuid references public.exercises(id) on delete set null,
  add column if not exists variant_title text,
  add column if not exists variant_description text not null default '',
  add column if not exists variant_media_url text,
  add column if not exists variant_thumbnail_url text,
  add column if not exists variant_coaching_notes text not null default '',
  add column if not exists variant_assigned_coach_ids uuid[] not null default '{}';

-- The A-spor's rule for its coaches (202610140001), for the B-spor's.
alter table public.session_items drop constraint if exists session_items_variant_assigned_coach_ids_check;
alter table public.session_items
  add constraint session_items_variant_assigned_coach_ids_check
  check (array_position(variant_assigned_coach_ids, null) is null and cardinality(variant_assigned_coach_ids) <= 20);

-- The same length rule as the A-spor's title.
alter table public.session_items drop constraint if exists session_items_variant_title_check;
alter table public.session_items
  add constraint session_items_variant_title_check
  check (variant_title is null or char_length(trim(variant_title)) between 1 and 140);

-- Only an exercise activity has a B-spor: a free-text activity has no exercise
-- to pair with.
alter table public.session_items drop constraint if exists session_items_variant_kind_check;
alter table public.session_items
  add constraint session_items_variant_kind_check
  check (variant_title is null or kind = 'exercise');

-- No B-spor leaves nothing of one behind: removing it clears every field, so a
-- stray exercise id or stikkord cannot resurface when a B-spor is added later.
alter table public.session_items drop constraint if exists session_items_variant_cleared_check;
alter table public.session_items
  add constraint session_items_variant_cleared_check
  check (
    variant_title is not null
    or (variant_exercise_id is null and variant_description = '' and variant_media_url is null
        and variant_thumbnail_url is null and variant_coaching_notes = ''
        and cardinality(variant_assigned_coach_ids) = 0)
  );

-- Deleting an exercise sets this column to null, so that lookup gets an index.
create index if not exists idx_session_items_variant_exercise
  on public.session_items(variant_exercise_id) where variant_exercise_id is not null;

/*
 * The coach rule of 202610140001, for both paths: every coach a write adds,
 * on A or on B, is a coach on the session's team, and a coach named twice on
 * one path is kept once. A coach may run both paths. Everything else is
 * 202610140001 unchanged.
 */
create or replace function public.validate_session_item_coach() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target_team_id uuid;
  added uuid[];
begin
  new.assigned_coach_ids := array(
    select entry.coach_id
    from unnest(new.assigned_coach_ids) with ordinality as entry(coach_id, ord)
    group by entry.coach_id
    order by min(entry.ord)
  );
  new.variant_assigned_coach_ids := array(
    select entry.coach_id
    from unnest(new.variant_assigned_coach_ids) with ordinality as entry(coach_id, ord)
    group by entry.coach_id
    order by min(entry.ord)
  );
  if tg_op = 'UPDATE' then
    added := array(
      select coach_id from unnest(new.assigned_coach_ids) coach_id where coach_id <> all(old.assigned_coach_ids)
      union
      select coach_id from unnest(new.variant_assigned_coach_ids) coach_id where coach_id <> all(old.variant_assigned_coach_ids)
    );
  else
    added := array(select unnest(new.assigned_coach_ids) union select unnest(new.variant_assigned_coach_ids));
  end if;
  if cardinality(added) = 0 then return new; end if;
  select session.team_id into target_team_id
  from public.session_blocks block
  join public.sessions session on session.id = block.session_id
  where block.id = new.block_id;
  if exists (
    select 1 from unnest(added) coach_id
    where not exists (
      select 1 from public.team_memberships
      where team_id = target_team_id and profile_id = coach_id
    )
  ) then
    raise exception 'Ansvarlig trener må være trener på laget';
  end if;
  return new;
end;
$$;

revoke execute on function public.validate_session_item_coach() from public, anon, authenticated;

/*
 * Account deletion takes the coach off both paths. Everything else is
 * 202610140001 unchanged.
 */
create or replace function public.handle_deleted_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  tombstone_email public.citext := ('deleted+' || old.id::text || '@deleted.invalid')::public.citext;
  assigned record;
begin
  -- A platform owner must first transfer or revoke that authority explicitly.
  -- This also protects the last global admin from a mistaken dashboard click.
  if exists (
    select 1 from public.profiles
    where id = old.id and is_global_admin
  ) then
    raise exception 'En systemadministrator kan ikke slettes permanent';
  end if;

  -- Access and private preferences disappear with the login account.
  perform set_config('grep.account_deletion_profile_id', old.id::text, true);
  delete from public.team_memberships where profile_id = old.id;
  perform set_config('grep.account_deletion_profile_id', '', true);
  delete from public.exercise_favorites where profile_id = old.id;

  for assigned in
    select distinct block.session_id
    from public.session_items item
    join public.session_blocks block on block.id = item.block_id
    where old.id = any(item.assigned_coach_ids) or old.id = any(item.variant_assigned_coach_ids)
  loop
    perform set_config('plannr.unlocked_session', assigned.session_id::text, true);
    update public.session_items item
    set assigned_coach_ids = array_remove(item.assigned_coach_ids, old.id),
        variant_assigned_coach_ids = array_remove(item.variant_assigned_coach_ids, old.id)
    from public.session_blocks block
    where block.id = item.block_id
      and block.session_id = assigned.session_id
      and (old.id = any(item.assigned_coach_ids) or old.id = any(item.variant_assigned_coach_ids));
  end loop;
  perform set_config('plannr.unlocked_session', '', true);

  -- An unused invitation is no longer actionable. Accepted invitations remain
  -- as audit history, but must not retain the deleted person's email address.
  delete from public.team_invitations
  where accepted_at is null
    and lower(email::text) = lower(coalesce(old.email, ''));

  update public.team_invitations
  set email = tombstone_email
  where accepted_at is not null
    and lower(email::text) = lower(coalesce(old.email, ''));

  -- Keep only the stable id needed by historical foreign keys.
  update public.profiles
  set email = tombstone_email,
      full_name = 'Slettet bruker',
      avatar_url = null,
      is_global_admin = false,
      must_set_password = false,
      deleted_at = now()
  where id = old.id;

  return old;
end;
$$;

/*
 * `copy_session` names the item columns it copies, so it is redefined whole —
 * 202610140001 has shipped. Only the B-spor columns are new; the B-spor's
 * coaches are filtered like the A-spor's, leaving off anybody who has left.
 */
create or replace function public.copy_session(
  source_session_id uuid,
  new_title text default null,
  new_starts_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  source public.sessions%rowtype;
  copy_id uuid;
  copy_title text;
begin
  select * into source from public.sessions where id = source_session_id;

  if not found or not public.is_team_member(source.team_id) then
    raise exception 'Økten ble ikke funnet';
  end if;

  copy_title := coalesce(nullif(btrim(coalesce(new_title, '')), ''), source.title);

  insert into public.sessions (team_id, title, starts_at, venue, planned_duration_minutes, objective, notes, status, created_by, updated_by)
  values (source.team_id, copy_title, new_starts_at, source.venue, source.planned_duration_minutes, source.objective, source.notes, 'draft', auth.uid(), auth.uid())
  returning id into copy_id;

  with copied_blocks as (
    insert into public.session_blocks (session_id, title, notes, kind, rotation_minutes, position, updated_by)
    select copy_id, source_block.title, source_block.notes, source_block.kind, source_block.rotation_minutes, source_block.position, auth.uid()
    from public.session_blocks source_block
    where source_block.session_id = source_session_id
    returning id, position
  )
  insert into public.session_items (block_id, kind, exercise_id, title, description, media_url, thumbnail_url, duration_minutes, coaching_notes, assigned_coach_ids,
                                    variant_exercise_id, variant_title, variant_description, variant_media_url, variant_thumbnail_url, variant_coaching_notes,
                                    variant_assigned_coach_ids, position, updated_by)
  select copied.id, item.kind, item.exercise_id, item.title, item.description, item.media_url, item.thumbnail_url, item.duration_minutes, item.coaching_notes,
         array(
           select entry.coach_id
           from unnest(item.assigned_coach_ids) with ordinality as entry(coach_id, ord)
           where exists (
             select 1 from public.team_memberships membership
             where membership.team_id = source.team_id and membership.profile_id = entry.coach_id
           )
           order by entry.ord
         ),
         item.variant_exercise_id, item.variant_title, item.variant_description, item.variant_media_url, item.variant_thumbnail_url, item.variant_coaching_notes,
         array(
           select entry.coach_id
           from unnest(item.variant_assigned_coach_ids) with ordinality as entry(coach_id, ord)
           where exists (
             select 1 from public.team_memberships membership
             where membership.team_id = source.team_id and membership.profile_id = entry.coach_id
           )
           order by entry.ord
         ),
         item.position, auth.uid()
  from public.session_blocks source_block
  join copied_blocks copied on copied.position = source_block.position
  join public.session_items item on item.block_id = source_block.id
  where source_block.session_id = source_session_id;

  return copy_id;
end;
$$;

revoke execute on function public.copy_session(uuid, text, timestamptz) from public, anon;
grant execute on function public.copy_session(uuid, text, timestamptz) to authenticated;

-- Make the new columns visible to PostgREST immediately after a manual SQL
-- Editor run.
notify pgrst, 'reload schema';

-- ============================================================
-- 202611290002_suggestions_per_track.sql
-- ============================================================
-- «Foreslå alternativ» on an A/B-spor: a suggestion is for one path
-- (issue #57, decisions 14 and 16).
--
-- 202611290001 gave an exercise activity a second path, the B-spor. A coach
-- who thinks the advanced drill should be another one has to be able to say
-- so, and «Bytt» has to swap the path the suggestion was for, not the other.
-- So a suggestion names its path: `track` is 'a' (the activity's own
-- exercise, and every suggestion made before today) or 'b' (the B-spor).
--
--   * One suggestion per coach per path: the unique key gains `track`.
--   * A 'b' suggestion needs a B-spor, and cannot name the exercise that path
--     already has. The A-spor's rules are unchanged.
--   * `track` is written once, like `item_id`: the column grant leaves it out
--     of `update`, and the trigger refuses a move for any definer writing it.
--   * Removing the B-spor removes the suggestions for it — there is no longer
--     a path for them to swap into.
--   * `accept_item_suggestion` swaps the suggestion's own path. On B it keeps
--     the B-spor's stikkord and coaches, as on A it keeps the activity's.
--
-- Lock, realtime and policies need nothing new: the table is already covered
-- by `prevent_in_progress_session_changes` and `broadcast_session_change`, and
-- its policies say nothing about which path.
--
-- Safe to run twice: `if not exists`, `drop … if exists` before `add
-- constraint` and `create trigger`, `create or replace` for every function.

alter table public.session_item_suggestions
  add column if not exists track text not null default 'a';

alter table public.session_item_suggestions drop constraint if exists session_item_suggestions_track_check;
alter table public.session_item_suggestions
  add constraint session_item_suggestions_track_check check (track in ('a', 'b'));

-- One suggestion per coach per path; suggesting again on the same path is an
-- update of that row.
alter table public.session_item_suggestions drop constraint if exists session_item_suggestions_item_id_suggested_by_key;
alter table public.session_item_suggestions drop constraint if exists session_item_suggestions_item_track_coach_key;
alter table public.session_item_suggestions
  add constraint session_item_suggestions_item_track_coach_key unique (item_id, track, suggested_by);

-- `track` is set on insert and never changed: 202611240001's update grant
-- (exercise_id, comment) already leaves it out.
grant insert (id, item_id, exercise_id, suggested_by, comment, track) on public.session_item_suggestions to authenticated;

-- 202611240001's rules, per path. Everything else is unchanged.
create or replace function public.validate_session_item_suggestion() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target_item public.session_items%rowtype;
  target_exercise public.exercises%rowtype;
begin
  -- First, so a coach outside the team gets one answer whatever the item is.
  if not public.can_access_session_item(new.item_id) then
    raise exception 'Aktiviteten ble ikke funnet';
  end if;
  if tg_op = 'UPDATE' and (new.item_id <> old.item_id or new.suggested_by <> old.suggested_by or new.track <> old.track) then
    raise exception 'Et forslag kan ikke flyttes';
  end if;
  new.comment := btrim(coalesce(new.comment, ''));

  select * into target_item from public.session_items where id = new.item_id;
  if not found then raise exception 'Aktiviteten ble ikke funnet'; end if;
  if target_item.kind <> 'exercise' then
    raise exception 'Bare øvelser kan få forslag til alternativ';
  end if;
  if new.track = 'b' then
    if target_item.variant_title is null then
      raise exception 'Aktiviteten har ikke noe B-spor';
    end if;
    if target_item.variant_exercise_id is not distinct from new.exercise_id then
      raise exception 'Øvelsen er allerede i planen';
    end if;
  elsif target_item.exercise_id is not distinct from new.exercise_id then
    raise exception 'Øvelsen er allerede i planen';
  end if;

  if tg_op = 'INSERT' or new.exercise_id <> old.exercise_id then
    select * into target_exercise from public.exercises where id = new.exercise_id;
    if not found or not (target_exercise.archived_at is null or target_exercise.created_by = auth.uid()) then
      raise exception 'Øvelsen ble ikke funnet';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.validate_session_item_suggestion() from public, anon, authenticated;

-- Removing a B-spor takes its suggestions with it. It runs as the definer so a
-- data fix that clears a B-spor clears them too; the activity's own update has
-- already passed the lock and the policies.
create or replace function public.drop_variant_suggestions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.session_item_suggestions where item_id = new.id and track = 'b';
  return new;
end;
$$;

revoke execute on function public.drop_variant_suggestions() from public, anon, authenticated;

drop trigger if exists items_drop_variant_suggestions on public.session_items;
create trigger items_drop_variant_suggestions after update of variant_title on public.session_items
for each row when (old.variant_title is not null and new.variant_title is null)
execute function public.drop_variant_suggestions();

-- «Bytt» on the suggestion's own path. On A it is 202611240001 unchanged; on B
-- the B-spor takes the exercise and its display data and keeps its stikkord and
-- coaches. Either way the suggestion goes, with any other on the same path
-- that now names the exercise that path has.
create or replace function public.accept_item_suggestion(target_suggestion_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  suggestion public.session_item_suggestions%rowtype;
  target_item_id uuid;
  target_item public.session_items%rowtype;
  target_exercise public.exercises%rowtype;
  target_status public.session_status;
begin
  select item_id into target_item_id from public.session_item_suggestions where id = target_suggestion_id;
  if not found or not public.can_access_session_item(target_item_id) then
    raise exception 'Forslaget ble ikke funnet';
  end if;

  -- Rows are locked in the order deleting the activity takes them — the
  -- activity, then its suggestions — so the two cannot deadlock. The session
  -- is held `for share`, so a `start_session` running alongside waits for the
  -- swap rather than starting a workout under it.
  select * into target_item from public.session_items where id = target_item_id for update;
  select * into suggestion from public.session_item_suggestions where id = target_suggestion_id for update;
  if not found then
    raise exception 'Forslaget ble ikke funnet';
  end if;
  select session.status into target_status
  from public.session_blocks block
  join public.sessions session on session.id = block.session_id
  where block.id = target_item.block_id
  for share of session;
  if target_status = 'in_progress' then
    raise exception 'Denne økten pågår og er låst';
  elsif target_status = 'completed' then
    raise exception 'Denne økten er avsluttet og låst';
  end if;

  select * into target_exercise from public.exercises where id = suggestion.exercise_id;
  if not found then
    raise exception 'Øvelsen ble ikke funnet';
  end if;

  if suggestion.track = 'b' then
    if target_item.variant_title is null then
      raise exception 'Aktiviteten har ikke noe B-spor';
    end if;
    update public.session_items
    set variant_exercise_id = target_exercise.id,
        variant_title = left(target_exercise.name, 140),
        variant_description = target_exercise.description,
        variant_media_url = target_exercise.media_url,
        variant_thumbnail_url = target_exercise.thumbnail_url,
        updated_by = auth.uid()
    where id = target_item.id;
  else
    update public.session_items
    set kind = 'exercise',
        exercise_id = target_exercise.id,
        title = left(target_exercise.name, 140),
        description = target_exercise.description,
        media_url = target_exercise.media_url,
        thumbnail_url = target_exercise.thumbnail_url,
        updated_by = auth.uid()
    where id = target_item.id;
  end if;

  delete from public.session_item_suggestions
  where item_id = target_item.id
    and (id = target_suggestion_id or (track = suggestion.track and exercise_id = target_exercise.id));
end;
$$;

revoke execute on function public.accept_item_suggestion(uuid) from public, anon;
grant execute on function public.accept_item_suggestion(uuid) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- 202611290003_ab_paths_differ.sql
-- ============================================================
-- An A/B-spor's two paths stay two different drills (issue #57, decision 16).
--
-- 202611290002 checked a suggestion only against its own path, so a coach
-- could suggest A's exercise for B (or B's for A) and «Bytt» would leave the
-- split team running one drill on both halves. And a suggestion stayed behind
-- once its exercise was in the plan another way — through «Bytt øvelse» on the
-- B-spor, or a swap on the other path — hidden on screen but back as new the
-- next time that path changed.
--
--   * A suggestion cannot name either path's exercise.
--   * When either path's exercise changes, suggestions naming the exercise
--     now there are deleted, whichever path they were for: the plan has
--     answered them. That covers «Bytt», so `accept_item_suggestion` needs no
--     delete of its own beyond the accepted row.
--
-- Safe to run twice: `create or replace` for every function, `drop trigger if
-- exists` before `create trigger`.

create or replace function public.validate_session_item_suggestion() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target_item public.session_items%rowtype;
  target_exercise public.exercises%rowtype;
begin
  -- First, so a coach outside the team gets one answer whatever the item is.
  if not public.can_access_session_item(new.item_id) then
    raise exception 'Aktiviteten ble ikke funnet';
  end if;
  if tg_op = 'UPDATE' and (new.item_id <> old.item_id or new.suggested_by <> old.suggested_by or new.track <> old.track) then
    raise exception 'Et forslag kan ikke flyttes';
  end if;
  new.comment := btrim(coalesce(new.comment, ''));

  select * into target_item from public.session_items where id = new.item_id;
  if not found then raise exception 'Aktiviteten ble ikke funnet'; end if;
  if target_item.kind <> 'exercise' then
    raise exception 'Bare øvelser kan få forslag til alternativ';
  end if;
  if new.track = 'b' and target_item.variant_title is null then
    raise exception 'Aktiviteten har ikke noe B-spor';
  end if;
  -- Neither path's exercise, on either path.
  if target_item.exercise_id is not distinct from new.exercise_id
     or (target_item.variant_title is not null and target_item.variant_exercise_id is not distinct from new.exercise_id) then
    raise exception 'Øvelsen er allerede i planen';
  end if;

  if tg_op = 'INSERT' or new.exercise_id <> old.exercise_id then
    select * into target_exercise from public.exercises where id = new.exercise_id;
    if not found or not (target_exercise.archived_at is null or target_exercise.created_by = auth.uid()) then
      raise exception 'Øvelsen ble ikke funnet';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.validate_session_item_suggestion() from public, anon, authenticated;

-- Runs as the definer, like `drop_variant_suggestions`: the activity's own
-- update has already passed the lock and the policies.
create or replace function public.drop_answered_suggestions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.session_item_suggestions
  where item_id = new.id
    and ((new.exercise_id is distinct from old.exercise_id and exercise_id = new.exercise_id)
      or (new.variant_exercise_id is distinct from old.variant_exercise_id and exercise_id = new.variant_exercise_id));
  return new;
end;
$$;

revoke execute on function public.drop_answered_suggestions() from public, anon, authenticated;

drop trigger if exists items_drop_answered_suggestions on public.session_items;
create trigger items_drop_answered_suggestions after update of exercise_id, variant_exercise_id on public.session_items
for each row execute function public.drop_answered_suggestions();

-- 202611290002 unchanged up to the delete, which is now the accepted row only:
-- the trigger above takes the others naming the exercise, on either path.
create or replace function public.accept_item_suggestion(target_suggestion_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  suggestion public.session_item_suggestions%rowtype;
  target_item_id uuid;
  target_item public.session_items%rowtype;
  target_exercise public.exercises%rowtype;
  target_status public.session_status;
begin
  select item_id into target_item_id from public.session_item_suggestions where id = target_suggestion_id;
  if not found or not public.can_access_session_item(target_item_id) then
    raise exception 'Forslaget ble ikke funnet';
  end if;

  -- Rows are locked in the order deleting the activity takes them — the
  -- activity, then its suggestions — so the two cannot deadlock. The session
  -- is held `for share`, so a `start_session` running alongside waits for the
  -- swap rather than starting a workout under it.
  select * into target_item from public.session_items where id = target_item_id for update;
  select * into suggestion from public.session_item_suggestions where id = target_suggestion_id for update;
  if not found then
    raise exception 'Forslaget ble ikke funnet';
  end if;
  select session.status into target_status
  from public.session_blocks block
  join public.sessions session on session.id = block.session_id
  where block.id = target_item.block_id
  for share of session;
  if target_status = 'in_progress' then
    raise exception 'Denne økten pågår og er låst';
  elsif target_status = 'completed' then
    raise exception 'Denne økten er avsluttet og låst';
  end if;

  select * into target_exercise from public.exercises where id = suggestion.exercise_id;
  if not found then
    raise exception 'Øvelsen ble ikke funnet';
  end if;

  if suggestion.track = 'b' then
    if target_item.variant_title is null then
      raise exception 'Aktiviteten har ikke noe B-spor';
    end if;
    update public.session_items
    set variant_exercise_id = target_exercise.id,
        variant_title = left(target_exercise.name, 140),
        variant_description = target_exercise.description,
        variant_media_url = target_exercise.media_url,
        variant_thumbnail_url = target_exercise.thumbnail_url,
        updated_by = auth.uid()
    where id = target_item.id;
  else
    update public.session_items
    set kind = 'exercise',
        exercise_id = target_exercise.id,
        title = left(target_exercise.name, 140),
        description = target_exercise.description,
        media_url = target_exercise.media_url,
        thumbnail_url = target_exercise.thumbnail_url,
        updated_by = auth.uid()
    where id = target_item.id;
  end if;

  delete from public.session_item_suggestions where id = target_suggestion_id;
end;
$$;

revoke execute on function public.accept_item_suggestion(uuid) from public, anon;
grant execute on function public.accept_item_suggestion(uuid) to authenticated;

notify pgrst, 'reload schema';
