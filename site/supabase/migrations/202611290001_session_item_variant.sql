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
