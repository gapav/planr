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
