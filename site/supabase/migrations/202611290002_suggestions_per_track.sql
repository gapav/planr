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
