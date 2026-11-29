begin;
create extension if not exists pgtap with schema extensions;
select plan(333);

insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
values
  ('10000000-0000-0000-0000-000000000001', 'admin@example.com', '', now(), '{"full_name":"Admin Coach"}', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-000000000002', 'coach@example.com', '', now(), '{"full_name":"Team Coach"}', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-000000000003', 'outsider@example.com', '', now(), '{"full_name":"Other Coach"}', 'authenticated', 'authenticated'),
  ('10000000-0000-0000-0000-000000000004', 'owner@example.com', '', now(), '{"full_name":"Platform Owner"}', 'authenticated', 'authenticated');

-- 202609020018 split the platform owner from the teams they hand out. Creating
-- a team is a global-admin action and no longer joins the creator to it, so the
-- team admin is seated by the invitation the same call writes.
update public.profiles set is_global_admin = true where id = '10000000-0000-0000-0000-000000000004';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select throws_ok($$ select public.create_team('Rogue Team') $$, 'P0001', 'Du må være systemadministrator for å opprette lag', 'a coach cannot create a team of their own');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000004","email":"owner@example.com","role":"authenticated"}', true);
select lives_ok($$ select public.create_team('Test Team', 'admin@example.com') $$, 'a global admin can create a team and invite its first administrator');
reset role;

select is((select count(*)::integer from public.team_memberships), 0, 'creating a team leaves the global admin off it');
select is((select role::text from public.team_invitations where email = 'admin@example.com'), 'admin', 'the first trainer is invited as the team administrator');

select set_config('plannr.test_team', (select id::text from public.teams where created_by = '10000000-0000-0000-0000-000000000004'), true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok($$ select public.accept_team_invitation((select token from public.team_invitations where email = 'admin@example.com')) $$, 'the invited trainer claims the team administrator seat');
reset role;

insert into public.sessions (id, team_id, title, starts_at, status, created_by, updated_by)
select '30000000-0000-0000-0000-000000000001', id, 'Live workflow test', now(), 'published', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from public.teams where id = current_setting('plannr.test_team')::uuid;

insert into public.sessions (id, team_id, title, starts_at, status, created_by, updated_by)
select '30000000-0000-0000-0000-000000000002', id, 'Second workflow test', now(), 'published', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from public.teams where id = current_setting('plannr.test_team')::uuid;

insert into public.exercises (id, name, description, media_url, media_kind, thumbnail_url, created_by)
values ('20000000-0000-0000-0000-000000000001', 'Public test exercise', 'A useful public exercise description.', 'https://example.com/exercise.jpg', 'image', 'https://example.com/exercise.jpg', '10000000-0000-0000-0000-000000000001');
select throws_ok($$ insert into public.exercises (name, description, category, media_url, media_kind, created_by) values ('Invalid category', 'This exercise has an invalid category.', 'Teknikk', 'https://example.com/invalid.jpg', 'image', '10000000-0000-0000-0000-000000000001') $$, '23514', null, 'exercise categories are limited to the supported values');
select is((select age_groups from public.exercises where id = '20000000-0000-0000-0000-000000000001'), '{}'::text[], 'an exercise saved without age groups states none rather than guessing');
select throws_ok($$ insert into public.exercises (name, description, age_groups, media_url, media_kind, created_by) values ('Invalid age group', 'This exercise has an unsupported age group.', array['16-18'], 'https://example.com/invalid.jpg', 'image', '10000000-0000-0000-0000-000000000001') $$, '23514', null, 'exercise age groups are limited to the supported bands');
select lives_ok($$ insert into public.exercises (id, name, description, age_groups, media_url, media_kind, created_by) values ('20000000-0000-0000-0000-000000000002', 'Multi-age exercise', 'This exercise suits two age bands.', array['10-12', '13-15'], 'https://example.com/exercise.jpg', 'image', '10000000-0000-0000-0000-000000000001') $$, 'an exercise can list several supported age groups');
-- Undertema (202611120001): several per exercise, only from its own topic.
select lives_ok($$ insert into public.exercises (id, name, description, category, subtopics, media_url, media_kind, created_by) values ('20000000-0000-0000-0000-000000000003', 'Tagged defence exercise', 'This exercise carries two Forsvar subtopics.', 'Forsvar', array['forsvar.teknikk', 'forsvar.1-mot-1'], 'https://example.com/exercise.jpg', 'image', '10000000-0000-0000-0000-000000000001') $$, 'an exercise can list several subtopics of its own topic');
select throws_ok($$ insert into public.exercises (name, description, category, subtopics, media_url, media_kind, created_by) values ('Wrong topic subtopic', 'This exercise borrows a Målvakt subtopic.', 'Forsvar', array['malvakt.teknikk'], 'https://example.com/invalid.jpg', 'image', '10000000-0000-0000-0000-000000000001') $$, '23514', null, 'an exercise cannot carry another topic''s subtopic');
select throws_ok($$ insert into public.exercises (name, description, category, subtopics, media_url, media_kind, created_by) values ('Unknown subtopic', 'This exercise has an unknown subtopic.', 'Angrep', array['angrep.trolldom'], 'https://example.com/invalid.jpg', 'image', '10000000-0000-0000-0000-000000000001') $$, '23514', null, 'exercise subtopics are limited to the supported keys');
select throws_ok($$ update public.exercises set category = 'Angrep' where id = '20000000-0000-0000-0000-000000000003' $$, '23514', null, 'changing an exercise''s topic cannot keep the old topic''s subtopics');

-- A plan with something in it, so `copy_session` has blocks, activities and an
-- assignment to carry over. The second activity is shared with a coach who
-- leaves the team before the copy is made: `validate_session_item_coach` would
-- refuse to insert that name again, so the copy has to drop them rather than
-- fail — and keep the colleague they shared it with.
insert into public.team_memberships (team_id, profile_id, role)
select id, '10000000-0000-0000-0000-000000000002', 'coach' from public.teams where id = current_setting('plannr.test_team')::uuid;

insert into public.session_blocks (id, session_id, title, notes, position, updated_by)
values
  ('60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Oppvarming', 'Rolig start.', 0, '10000000-0000-0000-0000-000000000001'),
  ('60000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'Hoveddel', '', 1, '10000000-0000-0000-0000-000000000001');

insert into public.session_items (id, block_id, kind, exercise_id, title, description, duration_minutes, coaching_notes, assigned_coach_ids, position, updated_by)
values
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', 'exercise', '20000000-0000-0000-0000-000000000001', 'Public test exercise', 'A useful public exercise description.', 12, 'Hold tempoet nede.', array['10000000-0000-0000-0000-000000000001']::uuid[], 0, '10000000-0000-0000-0000-000000000001'),
  ('70000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000002', 'custom', null, 'Spill med betingelser', '', 20, '', array['10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001']::uuid[], 0, '10000000-0000-0000-0000-000000000001');

set local role anon;
select throws_ok($$ select count(*) from public.exercises $$, '42501', null, 'anonymous visitors cannot read exercises');
select throws_ok($$ insert into public.exercises(name, description, media_url, media_kind, created_by) values ('Blocked', 'Anonymous writes are blocked.', 'https://example.com/x.jpg', 'image', '10000000-0000-0000-0000-000000000003') $$, '42501', null, 'anonymous visitors cannot add exercises');
select throws_ok($$ select count(*) from public.exercise_favorites $$, '42501', null, 'anonymous visitors cannot read favourites');
select throws_ok($$ insert into public.exercise_favorites (profile_id, exercise_id) values ('10000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001') $$, '42501', null, 'anonymous visitors cannot heart an exercise');
select throws_ok($$ select count(*) from public.exercise_collections $$, '42501', null, 'anonymous visitors cannot read samlinger');
select throws_ok($$ insert into public.exercise_collection_items (collection_id, exercise_id) values ('80000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001') $$, '42501', null, 'anonymous visitors cannot fill a samling');
select throws_ok($$ select public.reopen_session('30000000-0000-0000-0000-000000000001') $$, '42501', null, 'anonymous visitors cannot reopen a workout');
select throws_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000001') $$, '42501', null, 'anonymous visitors cannot copy a plan');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.teams), 0, 'an unrelated coach cannot read another team');
select is((select count(*)::integer from public.sessions), 0, 'an unrelated coach cannot read another team session');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('exercise-videos', '10000000-0000-0000-0000-000000000003/own-video.mp4') $$, 'a coach can upload into their own video folder');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('exercise-videos', '10000000-0000-0000-0000-000000000001/other-video.mp4') $$, '42501', null, 'a coach cannot upload into another coach folder');
select lives_ok($$ delete from storage.objects where bucket_id = 'exercise-videos' and name = '10000000-0000-0000-0000-000000000003/own-video.mp4' $$, 'a coach can discard their own uploaded video');
select throws_ok(format($$ insert into storage.objects (bucket_id, name) values ('team-logos', '%s/logo.png') $$, current_setting('plannr.test_team')), '42501', null, 'a coach outside the team cannot upload a club logo for it');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('team-logos', 'not-a-team-id/logo.png') $$, '42501', null, 'a club-logo folder that is not a team id is denied, not an invalid-uuid error');
reset role;

select is((select file_size_limit from storage.buckets where id = 'exercise-videos'), 5242880::bigint, 'exercise media uploads are capped at 5 MB');
select is((select allowed_mime_types from storage.buckets where id = 'exercise-videos'), array['video/mp4', 'image/jpeg', 'image/png', 'image/webp']::text[], 'exercise uploads allow MP4 and supported image formats');
select is((select file_size_limit from storage.buckets where id = 'team-logos'), 2097152::bigint, 'club logos are capped at 2 MB');
select is((select allowed_mime_types from storage.buckets where id = 'team-logos'), array['image/jpeg', 'image/png', 'image/webp']::text[], 'club logos are limited to raster image formats');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok($$ update public.exercises set description = 'An updated public exercise description.' where id = '20000000-0000-0000-0000-000000000001' $$, 'the exercise author can edit their exercise');
-- Favoritter (202609020022): a heart belongs to the coach who set it, so it is
-- writable only for their own profile and invisible to everyone else.
select lives_ok($$ insert into public.exercise_favorites (profile_id, exercise_id) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001') $$, 'a coach can heart a library exercise');
select throws_ok($$ insert into public.exercise_favorites (profile_id, exercise_id) values ('10000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001') $$, '42501', null, 'a coach cannot heart an exercise on behalf of another coach');
select is((select count(*)::integer from public.exercise_favorites), 1, 'the coach sees their own favourite');
-- Samlinger (202609170001): the named shortlist belongs to the team, so unlike
-- the private heart above every coach on it reads and writes one. `created_by`
-- records who started it and cannot be claimed on another coach's behalf.
select lives_ok(format($$ insert into public.exercise_collections (id, team_id, name, created_by) values ('80000000-0000-0000-0000-000000000001', '%s', 'Oktober 2026 fokus', '10000000-0000-0000-0000-000000000001') $$, current_setting('plannr.test_team')), 'a coach can start a samling for their own team');
select throws_ok(format($$ insert into public.exercise_collections (team_id, name, created_by) values ('%s', 'Vinterfokus', '10000000-0000-0000-0000-000000000002') $$, current_setting('plannr.test_team')), '42501', null, 'a coach cannot start a samling in another coach name');
select throws_ok(format($$ insert into public.exercise_collections (team_id, name, created_by) values ('%s', 'oktober 2026 FOKUS ', '10000000-0000-0000-0000-000000000001') $$, current_setting('plannr.test_team')), '23505', null, 'a samling name is unique within the team however it is capitalised');
select lives_ok($$ insert into public.exercise_collection_items (collection_id, exercise_id) values ('80000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001') $$, 'a coach can put a library exercise in a samling');
select lives_ok(format($$ insert into storage.objects (bucket_id, name) values ('team-logos', '%s/logo.png') $$, current_setting('plannr.test_team')), 'a team admin can upload a club logo into their team folder');
select lives_ok($$ update public.teams set logo_url = 'https://cdn.example.com/storage/v1/object/public/team-logos/logo.png' $$, 'a team admin can set the club logo');
select throws_ok($$ update public.teams set logo_url = 'http://cdn.example.com/logo.png' $$, '23514', null, 'a club logo must be an HTTPS URL');
select lives_ok($$ update public.teams set logo_url = null $$, 'a team admin can clear the club logo');
select lives_ok($$ delete from storage.objects where bucket_id = 'team-logos' $$, 'a team admin can delete their club logo file');
-- 202609020027 lets a team administrator reserve coach seats, but not grant
-- another administrator seat. Membership management remains global-admin only.
select lives_ok(format($$ insert into public.team_invitations (team_id, email, role, invited_by, expires_at) values ('%s', 'recruit@example.com', 'coach', '10000000-0000-0000-0000-000000000001', now() + interval '7 days') $$, current_setting('plannr.test_team')), 'a team admin can invite a coach to their own team');
select throws_ok(format($$ insert into public.team_invitations (team_id, email, role, invited_by, expires_at) values ('%s', 'other-admin@example.com', 'admin', '10000000-0000-0000-0000-000000000001', now() + interval '7 days') $$, current_setting('plannr.test_team')), '42501', null, 'a team admin cannot grant another administrator seat');
select lives_ok($$ delete from public.team_invitations where email = 'recruit@example.com' $$, 'a team admin can revoke a pending invitation');
select is((select count(*)::integer from public.team_invitations where email = 'recruit@example.com'), 0, 'revoking removes the pending invitation');
select lives_ok($$ update public.team_memberships set role = 'coach' where profile_id = '10000000-0000-0000-0000-000000000001' $$, 'a team role change by a team admin is filtered away rather than raised');
select is((select role::text from public.team_memberships where profile_id = '10000000-0000-0000-0000-000000000001'), 'admin', 'a team admin cannot change a team role');
select lives_ok($$ delete from public.team_memberships where profile_id = '10000000-0000-0000-0000-000000000001' $$, 'a membership delete by a team admin is filtered away rather than raised');
select is((select count(*)::integer from public.team_memberships where profile_id = '10000000-0000-0000-0000-000000000001'), 1, 'a team admin cannot remove a member from their own team');
select lives_ok($$ select public.start_session('30000000-0000-0000-0000-000000000001') $$, 'a published session can start');
select throws_ok($$ update public.sessions set title = 'Changed while live', updated_by = '10000000-0000-0000-0000-000000000001' where id = '30000000-0000-0000-0000-000000000001' $$, 'P0001', 'Denne økten pågår og er låst', 'an in-progress plan is locked');
reset role;
-- A samling is team property, not the property of the coach who started it:
-- the policies are built from `is_team_member`, so a plain coach renames and
-- fills one exactly as the team administrator does.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.exercise_collections), 1, 'every coach on the team sees the team samling');
select lives_ok($$ update public.exercise_collections set name = 'Oktoberfokus' where id = '80000000-0000-0000-0000-000000000001' $$, 'a coach who did not start the samling can still rename it');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
-- `exercises_edit_owner` refuses a foreign edit by filtering the row out of the
-- update rather than raising, so each attempt has to be checked by its effect.
select lives_ok($$ update public.exercises set description = 'Rewritten by another coach entirely.' where id = '20000000-0000-0000-0000-000000000001' $$, 'an edit of another coach exercise is filtered away rather than raised');
select is((select description from public.exercises where id = '20000000-0000-0000-0000-000000000001'), 'An updated public exercise description.', 'a coach cannot edit an exercise another coach created');
select lives_ok($$ update public.exercises set archived_at = now() where id = '20000000-0000-0000-0000-000000000001' $$, 'an archive of another coach exercise is filtered away rather than raised');
select is((select archived_at from public.exercises where id = '20000000-0000-0000-0000-000000000001'), null::timestamptz, 'a coach cannot archive an exercise another coach created');
select is((select count(*)::integer from public.exercise_favorites), 0, 'a coach cannot read another coach favourites');
select lives_ok($$ delete from public.exercise_favorites where exercise_id = '20000000-0000-0000-0000-000000000001' $$, 'a delete of another coach favourite is filtered away rather than raised');
select is((select count(*)::integer from public.exercise_collections), 0, 'a coach outside the team cannot read its samlinger');
select throws_ok($$ insert into public.exercise_collection_items (collection_id, exercise_id) values ('80000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001') $$, '42501', null, 'a coach outside the team cannot fill its samlinger');
select lives_ok($$ delete from public.exercise_collections where id = '80000000-0000-0000-0000-000000000001' $$, 'a delete of another team samling is filtered away rather than raised');
select throws_ok($$ select public.undo_session_start('30000000-0000-0000-0000-000000000001') $$, 'P0001', 'Økten ble ikke funnet', 'an unrelated coach cannot reset another team workout');
select throws_ok($$ select public.start_session('30000000-0000-0000-0000-000000000002') $$, 'P0001', 'Økten ble ikke funnet', 'an unrelated coach cannot start another team workout');
select throws_ok($$ select public.reopen_session('30000000-0000-0000-0000-000000000001') $$, 'P0001', 'Økten ble ikke funnet', 'an unrelated coach cannot reopen another team workout');
select throws_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000001') $$, 'P0001', 'Økten ble ikke funnet', 'an unrelated coach cannot copy another team plan');
reset role;

-- 202609020001: the private Realtime topic two coaches share while editing one
-- plan. `grep_realtime_read` and `grep_realtime_write` on realtime.messages are
-- built from this function and nothing else, so it is the entire authorization
-- boundary for collaboration — and the one part of that feature a SQL suite can
-- settle. It is fed a client-supplied string, so the malformed cases matter as
-- much as the membership one.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select ok(public.can_access_session_topic('session:30000000-0000-0000-0000-000000000001'), 'a coach on the team may join their own session topic');
select ok(not public.can_access_session_topic('session:30000000-0000-0000-0000-000000000099'), 'a topic naming a session that does not exist is refused');
select ok(not public.can_access_session_topic('session:not-a-uuid'), 'a malformed topic is refused rather than raised');
select ok(not public.can_access_session_topic('*'), 'the wildcard topic is refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select ok(not public.can_access_session_topic('session:30000000-0000-0000-0000-000000000001'), 'a coach outside the team cannot join its session topic');
reset role;

update public.profiles set is_global_admin = true where id = '10000000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select lives_ok($$ update public.exercises set description = 'Cleaned up by the global admin.' where id = '20000000-0000-0000-0000-000000000001' $$, 'a global admin can edit an exercise another coach created');
select is((select description from public.exercises where id = '20000000-0000-0000-0000-000000000001'), 'Cleaned up by the global admin.', 'the global admin edit reaches the row');
reset role;
update public.profiles set is_global_admin = false where id = '10000000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.exercise_favorites where profile_id = '10000000-0000-0000-0000-000000000001'), 1, 'another coach delete never reached the favourite');
select is((select count(*)::integer from public.exercise_collections where id = '80000000-0000-0000-0000-000000000001'), 1, 'another coach delete never reached the samling');
select lives_ok($$ delete from public.exercise_favorites where exercise_id = '20000000-0000-0000-0000-000000000001' $$, 'a coach can remove their own favourite');
select lives_ok($$ select public.start_session('30000000-0000-0000-0000-000000000002') $$, 'a published workout starts with no setup step');
select ok((select status = 'in_progress' and started_at is not null and completed_at is null from public.sessions where id = '30000000-0000-0000-0000-000000000002'), 'starting marks the workout in progress and records when it began');
select lives_ok($$ select public.undo_session_start('30000000-0000-0000-0000-000000000001') $$, 'an in-progress workout can return to setup');
select is((select status::text from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'published', 'resetting marks the session ready to start');
select ok((select started_at is null from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'resetting clears when the workout started');
select lives_ok($$ update public.sessions set title = 'Corrected after test start', updated_by = '10000000-0000-0000-0000-000000000001' where id = '30000000-0000-0000-0000-000000000001' $$, 'a reset workout is editable again');
select lives_ok($$ select public.start_session('30000000-0000-0000-0000-000000000001') $$, 'a reset workout can be started again');
select lives_ok($$ select public.finish_session('30000000-0000-0000-0000-000000000001') $$, 'an in-progress workout can be finished');
select is((select status::text from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'completed', 'finishing marks the session completed');
select ok((select completed_at is not null from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'finishing records when the workout ended');
select throws_ok($$ update public.sessions set title = 'Changed after the whistle', updated_by = '10000000-0000-0000-0000-000000000001' where id = '30000000-0000-0000-0000-000000000001' $$, 'P0001', 'Denne økten er avsluttet og låst', 'a finished plan stays locked');
select throws_ok($$ select public.finish_session('30000000-0000-0000-0000-000000000001') $$, 'P0001', 'Bare en pågående økt kan avsluttes', 'a finished workout cannot be finished twice');
reset role;
-- The coach holding the second activity leaves the team, which is the state a
-- plan from an earlier season is in by the time it is copied.
delete from public.team_memberships where profile_id = '10000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);

-- 202609020032: copying a plan. The source is only read, so a finished workout
-- — the one a coach most wants to run again — can be copied while it is locked.
select lives_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000001', 'Kopiert økt', '2026-12-18T16:30:00Z'::timestamptz) $$, 'a coach can copy a finished plan on their own team');
select set_config('plannr.test_copy', (select id::text from public.sessions where title = 'Kopiert økt'), true);
select is((select status::text from public.sessions where id = current_setting('plannr.test_copy')::uuid), 'draft', 'a copy lands as a draft, never as a published session');
select ok((select starts_at = '2026-12-18T16:30:00Z'::timestamptz and started_at is null and completed_at is null from public.sessions where id = current_setting('plannr.test_copy')::uuid), 'a copy takes the date it was given and none of the record of the run');
select ok((select created_by = '10000000-0000-0000-0000-000000000001' and updated_by = '10000000-0000-0000-0000-000000000001' from public.sessions where id = current_setting('plannr.test_copy')::uuid), 'a copy belongs to the coach who made it');
select is((select array_agg(title order by position) from public.session_blocks where session_id = current_setting('plannr.test_copy')::uuid), array['Oppvarming', 'Hoveddel']::text[], 'the blocks come along in their own order');
select is((select notes from public.session_blocks where session_id = current_setting('plannr.test_copy')::uuid and position = 0), 'Rolig start.', 'a block keeps the note written on it');
select is((select count(*)::integer from public.session_items item join public.session_blocks block on block.id = item.block_id where block.session_id = current_setting('plannr.test_copy')::uuid), 2, 'every activity comes along, under the block it belonged to');
select ok((select item.exercise_id = '20000000-0000-0000-0000-000000000001' and item.duration_minutes = 12 and item.coaching_notes = 'Hold tempoet nede.' and item.assigned_coach_ids = array['10000000-0000-0000-0000-000000000001']::uuid[]
  from public.session_items item join public.session_blocks block on block.id = item.block_id
  where block.session_id = current_setting('plannr.test_copy')::uuid and block.position = 0), 'an activity keeps its exercise, its minutes, its notes and a coach still on the team');
select is((select item.assigned_coach_ids
  from public.session_items item join public.session_blocks block on block.id = item.block_id
  where block.session_id = current_setting('plannr.test_copy')::uuid and block.position = 1), array['10000000-0000-0000-0000-000000000001']::uuid[], 'an activity shared with a coach who has left keeps only the colleague still on the team');
select lives_ok($$ update public.sessions set title = 'Kopiert økt, omdøpt', updated_by = '10000000-0000-0000-0000-000000000001' where id = current_setting('plannr.test_copy')::uuid $$, 'a copy of a locked plan is not itself locked');
select lives_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000001') $$, 'a copy can be made without a name or a date');
select is((select count(*)::integer from public.sessions where title = 'Corrected after test start' and status = 'draft' and starts_at is null), 1, 'an unnamed copy takes the source title and waits for a date');

-- 202609020032: reopening a finished workout, the inverse of finishing it.
select throws_ok($$ select public.reopen_session('30000000-0000-0000-0000-000000000002') $$, 'P0001', 'Bare en avsluttet økt kan gjenåpnes', 'a workout still in progress cannot be reopened');
select lives_ok($$ select public.reopen_session('30000000-0000-0000-0000-000000000001') $$, 'a finished workout can be reopened');
select is((select status::text from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'published', 'reopening marks the session ready to start again');
select ok((select started_at is null and completed_at is null from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'reopening clears the record of the run it is undoing');
select lives_ok($$ update public.sessions set title = 'Corrected after reopening', updated_by = '10000000-0000-0000-0000-000000000001' where id = '30000000-0000-0000-0000-000000000001' $$, 'a reopened plan is editable again');
select lives_ok($$ select public.start_session('30000000-0000-0000-0000-000000000001') $$, 'a reopened workout can be run again');
select lives_ok($$ select public.finish_session('30000000-0000-0000-0000-000000000001') $$, 'a reopened workout can be finished again');
select lives_ok($$ delete from public.sessions where id = '30000000-0000-0000-0000-000000000001' $$, 'a finished session can still be deleted');

-- 202609020011 narrowed the profiles update grant. profiles_update_self still
-- passes for these statements, so a column grant is the only thing stopping a
-- coach from promoting themselves.
select lives_ok($$ update public.profiles set full_name = 'Renamed Admin' where id = '10000000-0000-0000-0000-000000000001' $$, 'a coach can rename themselves');
-- 202609130003 made full_name user input from the settings tab: the trigger
-- tidies whitespace and the constraint states the same rule the form does.
select is((select full_name from public.profiles where id = '10000000-0000-0000-0000-000000000001'), 'Renamed Admin', 'the chosen screen name is what is stored');
select lives_ok($$ update public.profiles set full_name = '  Renamed   Admin  ' where id = '10000000-0000-0000-0000-000000000001' $$, 'a screen name with stray whitespace is accepted');
select is((select full_name from public.profiles where id = '10000000-0000-0000-0000-000000000001'), 'Renamed Admin', 'the stored screen name is trimmed and its inner whitespace collapsed');
select throws_ok($$ update public.profiles set full_name = 'A' where id = '10000000-0000-0000-0000-000000000001' $$, '23514', null, 'a one-character screen name is refused');
select throws_ok($$ update public.profiles set full_name = repeat('a', 61) where id = '10000000-0000-0000-0000-000000000001' $$, '23514', null, 'a screen name longer than the column allows is refused');
update public.profiles set full_name = 'Hijacked' where id = '10000000-0000-0000-0000-000000000002';
select is((select count(*)::integer from public.profiles where full_name = 'Hijacked'), 0, 'a coach cannot rename another coach');
select throws_ok($$ select public.admin_set_display_name('10000000-0000-0000-0000-000000000002', 'Hijacked') $$, 'P0001', 'Du må være systemadministrator', 'a team admin cannot rename another coach through the admin RPC');
select throws_ok($$ update public.profiles set must_set_password = false where id = '10000000-0000-0000-0000-000000000001' $$, '42501', null, 'the retired password flag is not writable from a browser session');
select throws_ok($$ update public.profiles set is_global_admin = true where id = '10000000-0000-0000-0000-000000000001' $$, '42501', null, 'a coach cannot make themselves a global admin');
-- 202609020033 added the morning digest opt-out to that same column grant. It
-- is a personal preference, so the grant lets a coach write it and
-- profiles_update_self keeps it to their own row.
select lives_ok($$ update public.profiles set session_digest_email = false where id = '10000000-0000-0000-0000-000000000001' $$, 'a coach can turn their own morning session email off');
update public.profiles set session_digest_email = false where id = '10000000-0000-0000-0000-000000000002';
update public.profiles set session_digest_email = true where id = '10000000-0000-0000-0000-000000000001';
reset role;
-- Read back outside the session's own RLS: the point is that the row was never
-- touched, not that the coach could see it afterwards.
select ok((select session_digest_email from public.profiles where id = '10000000-0000-0000-0000-000000000002'), 'a coach cannot unsubscribe a team-mate');

-- The Supabase-dashboard onboarding leans entirely on invitations_read: a coach
-- who never received an /invite link must still be able to select the row
-- addressed to their own email — token included — and claim it unaided. That
-- token must stay invisible to everyone else.
insert into public.team_invitations (team_id, email, role, token, invited_by, expires_at)
select id, 'coach@example.com', 'coach', '50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', now() + interval '7 days'
from public.teams where id = current_setting('plannr.test_team')::uuid;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_invitations), 0, 'an unrelated coach cannot see an invitation addressed to someone else');
reset role;

-- A team administrator can list the pending invitations for their own team so
-- /team can resend or revoke them.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_invitations where email = 'coach@example.com'), 1, 'a team admin can see a pending invitation for their own team');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select is((select token::text from public.team_invitations where email = 'coach@example.com'), '50000000-0000-0000-0000-000000000001', 'an invited coach can read their own invitation token without holding the link');
select lives_ok($$ select public.accept_team_invitation('50000000-0000-0000-0000-000000000001') $$, 'an invited coach can accept an invitation they found for themselves');
select is((select count(*)::integer from public.team_memberships where profile_id = '10000000-0000-0000-0000-000000000002'), 1, 'accepting the invitation puts the coach on the team');
select throws_ok($$ select public.accept_team_invitation('50000000-0000-0000-0000-000000000001') $$, 'P0001', 'Invitasjonen er allerede brukt', 'an invitation cannot be claimed twice');
reset role;

-- 202609020026: the two remaining ways a token can be presented and still not
-- be worth a seat. Neither is an RLS decision — `accept_team_invitation` finds
-- the row by token whoever asks — so these lines in the function are the only
-- thing standing between a stale or misaddressed link and a team.
insert into public.team_invitations (team_id, email, role, token, invited_by, expires_at)
select id, 'coach@example.com', 'coach', '50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', now() - interval '1 day'
from public.teams where id = current_setting('plannr.test_team')::uuid;
insert into public.team_invitations (team_id, email, role, token, invited_by, expires_at)
select id, 'someone-else@example.com', 'coach', '50000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', now() + interval '7 days'
from public.teams where id = current_setting('plannr.test_team')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select throws_ok($$ select public.accept_team_invitation('50000000-0000-0000-0000-000000000002') $$, 'P0001', 'Invitasjonen har utløpt', 'an invitation past its expiry cannot be claimed');
select throws_ok($$ select public.accept_team_invitation('50000000-0000-0000-0000-000000000003') $$, 'P0001', 'Invitasjonen tilhører en annen e-postadresse', 'an invitation addressed to someone else cannot be claimed by the wrong account');
reset role;

-- 202609020018: the platform owner administers every team without joining one,
-- 202609250001: they do read every team's plans — but only read them.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000004","email":"owner@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.teams), 0, 'a global admin reads no team through the membership policies');
select is((select count(*)::integer from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 1, 'a global admin reads the session of a team they do not coach');
select ok(exists(select 1 from public.session_blocks where session_id = '30000000-0000-0000-0000-000000000001'), 'a global admin reads the blocks of that session');
select ok(exists(select 1 from public.session_items item join public.session_blocks block on block.id = item.block_id where block.session_id = '30000000-0000-0000-0000-000000000001'), 'a global admin reads the activities of that session');
select lives_ok($$ update public.sessions set title = 'Hijacked by the owner', updated_by = '10000000-0000-0000-0000-000000000004' where id = '30000000-0000-0000-0000-000000000001' $$, 'an update from a global admin outside the team is filtered, not raised');
select isnt((select title from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 'Hijacked by the owner', 'reading a plan does not make it editable');
select lives_ok($$ delete from public.sessions where id = '30000000-0000-0000-0000-000000000001' $$, 'a delete from a global admin outside the team is filtered, not raised');
select is((select count(*)::integer from public.sessions where id = '30000000-0000-0000-0000-000000000001'), 1, 'reading a plan does not make it deletable');
select throws_ok($$ insert into public.session_blocks (session_id, title, position, updated_by) values ('30000000-0000-0000-0000-000000000001', 'Owner block', 9, '10000000-0000-0000-0000-000000000004') $$, '42501', null, 'a global admin cannot add a block to a team plan they only read');
select ok(not public.can_access_session_topic('session:30000000-0000-0000-0000-000000000001'), 'reading a plan does not open its live collaboration topic');
select is(jsonb_array_length(public.admin_list_teams()), 1, 'the admin console reads every team through its own RPC instead');
select lives_ok(format($$ insert into public.team_memberships (team_id, profile_id, role) values ('%s', '10000000-0000-0000-0000-000000000003', 'coach') $$, current_setting('plannr.test_team')), 'a global admin can add a trainer to a team they are not on');
select lives_ok(format($$ update public.team_memberships set role = 'admin' where team_id = '%s' and profile_id = '10000000-0000-0000-0000-000000000003' $$, current_setting('plannr.test_team')), 'a global admin can change a trainer role on a team they are not on');
select lives_ok(format($$ delete from public.team_memberships where team_id = '%s' and profile_id = '10000000-0000-0000-0000-000000000003' $$, current_setting('plannr.test_team')), 'a global admin can remove a trainer from a team they are not on');
select lives_ok(format($$ update public.teams set name = 'Test Team renamed by the owner' where id = '%s' $$, current_setting('plannr.test_team')), 'a global admin can rename any team');
-- 202609130004: the same administrator fixes a coach's screen name, which is
-- the email local part until somebody changes it.
select lives_ok($$ select public.admin_set_display_name('10000000-0000-0000-0000-000000000002', '  Kari   Nordmann ') $$, 'a global admin renames a coach');
select is((select full_name from public.profiles where id = '10000000-0000-0000-0000-000000000002'), 'Kari Nordmann', 'the administrator rename is tidied the same way as the coach own rename');
select throws_ok($$ select public.admin_set_display_name('10000000-0000-0000-0000-000000000002', 'K') $$, '23514', null, 'the length rule holds for an administrator too');
select throws_ok($$ select public.admin_set_display_name('10000000-0000-0000-0000-000000000099', 'Ingen Her') $$, 'P0001', 'Fant ikke kontoen', 'renaming an account that does not exist is refused');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select throws_ok($$ select public.admin_list_teams() $$, 'P0001', 'Du må være systemadministrator', 'the admin console is refused to everyone else');
select throws_ok(format($$ insert into public.team_memberships (team_id, profile_id, role) values ('%s', '10000000-0000-0000-0000-000000000003', 'admin') $$, current_setting('plannr.test_team')), '42501', null, 'a coach cannot add themselves to a team');
reset role;

-- 202609020019 added the match calendar. It is club data one person maintains,
-- so the whole coaching team reads it and only a team admin writes it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok(format($$ insert into public.team_fixtures (id, team_id, match_number, starts_at, home_team, away_team, our_teams, venue, tournament) values ('60000000-0000-0000-0000-000000000001', '%s', '41041006001', now() + interval '3 days', 'Langhus Gul', 'Nesodden Gul', array['Langhus Gul'], 'Langhushallen', 'Kortbaneserie Jenter 10') $$, current_setting('plannr.test_team')), 'a team admin can import a match');
select lives_ok($$ update public.team_fixtures set our_team_colors = '{"Langhus Gul":"honey"}'::jsonb where id = '60000000-0000-0000-0000-000000000001' $$, 'a team admin can assign a palette identity');
select throws_ok($$ update public.team_fixtures set our_team_colors = '[]'::jsonb where id = '60000000-0000-0000-0000-000000000001' $$, '23514', null, 'team colours must be an object');
select throws_ok(format($$ insert into public.team_fixtures (team_id, match_number, starts_at, home_team, away_team, our_teams) values ('%s', '41041006001', now(), 'Langhus Gul', 'Ski Rod', array['Langhus Gul']) $$, current_setting('plannr.test_team')), '23505', null, 're-importing the same match number updates one row rather than doubling the calendar');
select throws_ok(format($$ insert into public.team_fixtures (team_id, match_number, starts_at, home_team, away_team, our_teams) values ('%s', '41041006099', now(), 'Langhus Gul', 'Ski Rod', array[]::text[]) $$, current_setting('plannr.test_team')), '23514', null, 'a match must record which of our teams plays it');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_fixtures), 1, 'a coach on the team can read the match calendar');
select lives_ok($$ update public.team_fixtures set our_team_colors = '{"Langhus Gul":"rose"}'::jsonb where id = '60000000-0000-0000-0000-000000000001' $$, 'a non-admin colour update is filtered');
select is((select our_team_colors->>'Langhus Gul' from public.team_fixtures where id = '60000000-0000-0000-0000-000000000001'), 'honey', 'a coach can read but cannot change the saved colour');
select throws_ok(format($$ insert into public.team_fixtures (team_id, match_number, starts_at, home_team, away_team, our_teams) values ('%s', '41041006002', now(), 'Langhus Gul', 'Ski Rod', array['Langhus Gul']) $$, current_setting('plannr.test_team')), '42501', null, 'a coach who is not an admin cannot import matches');
select lives_ok($$ delete from public.team_fixtures where id = '60000000-0000-0000-0000-000000000001' $$, 'a delete by a non-admin coach is filtered rather than raised');
select is((select count(*)::integer from public.team_fixtures), 1, 'the match survives a non-admin delete');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_fixtures), 0, 'an unrelated coach cannot read another team match calendar');
reset role;

-- 202609020020 added the pre-match warm-up. Unlike the match
-- import, it is coaching content: every coach on the team may change it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok(format($$ insert into public.warmup_routines (id, team_id, created_by, updated_by) values ('70000000-0000-0000-0000-000000000001', '%s', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001') $$, current_setting('plannr.test_team')), 'a coach can set up the team warm-up');
select throws_ok(format($$ insert into public.warmup_routines (team_id, created_by, updated_by) values ('%s', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001') $$, current_setting('plannr.test_team')), '23505', null, 'a team has only one default warm-up routine');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.warmup_routines), 1, 'a coach on the team can read the warm-up');
select lives_ok($$ insert into public.warmup_items (id, routine_id, kind, title, duration_minutes, position, updated_by) values ('71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'custom', 'Loepsserie', 5, 0, '10000000-0000-0000-0000-000000000002') $$, 'a coach who is not an admin can add a warm-up activity');
select lives_ok($$ insert into public.warmup_items (id, routine_id, kind, title, duration_minutes, position, updated_by) values ('71000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000001', 'custom', 'Pasningsmoenster', 6, 1, '10000000-0000-0000-0000-000000000002') $$, 'a second warm-up activity takes the next position');
select lives_ok($$ select public.reorder_warmup_items('70000000-0000-0000-0000-000000000001', array['71000000-0000-0000-0000-000000000002', '71000000-0000-0000-0000-000000000001']::uuid[]) $$, 'a coach can reorder the warm-up');
select is((select title from public.warmup_items where position = 0), 'Pasningsmoenster', 'reordering renumbers the activities');
select throws_ok($$ select public.reorder_warmup_items('70000000-0000-0000-0000-000000000001', array['71000000-0000-0000-0000-000000000001']::uuid[]) $$, 'P0001', 'Aktivitetslisten er ufullstendig', 'a partial reorder is refused rather than dropping an activity');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.warmup_routines), 0, 'an unrelated coach cannot read another team warm-up');
select is((select count(*)::integer from public.warmup_items), 0, 'an unrelated coach cannot read another team warm-up activities');
select throws_ok($$ select public.reorder_warmup_items('70000000-0000-0000-0000-000000000001', array['71000000-0000-0000-0000-000000000001']::uuid[]) $$, 'P0001', 'Oppvarmingen finnes ikke', 'an unrelated coach cannot reorder another team warm-up');
reset role;

-- 202609020024 added the month focus. Like the warm-up it is coaching content
-- rather than club administration, so every coach on the team writes it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select lives_ok(format($$ insert into public.team_month_focus (team_id, month, note, updated_by) values ('%s', '2026-09', 'Forsvar 6-0 med aktiv midtblokk.', '10000000-0000-0000-0000-000000000002') $$, current_setting('plannr.test_team')), 'a coach who is not an admin can set the month focus');
select throws_ok(format($$ insert into public.team_month_focus (team_id, month, note) values ('%s', '2026-10', '   ') $$, current_setting('plannr.test_team')), '23514', null, 'a blank focus is refused rather than stored as an empty note');
select throws_ok(format($$ insert into public.team_month_focus (team_id, month, note) values ('%s', 'september 2026', 'Kontringer.') $$, current_setting('plannr.test_team')), '23514', null, 'the month must be the YYYY-MM key the calendar groups by');
select throws_ok(format($$ insert into public.team_month_focus (team_id, month, note) values ('%s', '2026-09', 'Et annet fokus.') $$, current_setting('plannr.test_team')), '23505', null, 'a team has one focus per month, not a list of them');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok(format($$ update public.team_month_focus set note = 'Kontring ut av forsvaret.' where team_id = '%s' and month = '2026-09' $$, current_setting('plannr.test_team')), 'another coach on the team can rewrite the focus');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_month_focus), 0, 'an unrelated coach cannot read another team month focus');
select throws_ok(format($$ insert into public.team_month_focus (team_id, month, note) values ('%s', '2026-11', 'Fremmed fokus.') $$, current_setting('plannr.test_team')), '42501', null, 'an unrelated coach cannot set another team month focus');
reset role;

-- 202610080003 replaced the month focus with focus periods: any run of whole
-- weeks, never two at once on one team. Still coaching content every coach writes.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select lives_ok(format($$ insert into public.team_focus_periods (team_id, title, note, starts_on, weeks, updated_by) values ('%s', 'Forsvar 6-0', 'Aktiv midtblokk.', '2026-09-07', 3, '10000000-0000-0000-0000-000000000002') $$, current_setting('plannr.test_team')), 'a coach who is not an admin can set a focus period');
select throws_ok(format($$ insert into public.team_focus_periods (team_id, title, starts_on, weeks) values ('%s', 'Kontring', '2026-09-21', 2) $$, current_setting('plannr.test_team')), '23P01', null, 'a focus cannot overlap another on the same team');
select lives_ok(format($$ insert into public.team_focus_periods (team_id, title, starts_on, weeks) values ('%s', 'Kontring', '2026-09-28', 2) $$, current_setting('plannr.test_team')), 'a focus can start the Monday after the last one ends');
select throws_ok(format($$ insert into public.team_focus_periods (team_id, title, starts_on, weeks) values ('%s', 'Midt i uka', '2026-11-04', 2) $$, current_setting('plannr.test_team')), '23514', null, 'a focus starts on a Monday');
select throws_ok(format($$ insert into public.team_focus_periods (team_id, title, starts_on, weeks) values ('%s', '   ', '2026-11-02', 2) $$, current_setting('plannr.test_team')), '23514', null, 'a focus needs a name for its bar');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_focus_periods), 0, 'an unrelated coach cannot read another team focus periods');
select throws_ok(format($$ insert into public.team_focus_periods (team_id, title, starts_on, weeks) values ('%s', 'Fremmed fokus', '2027-01-04', 2) $$, current_setting('plannr.test_team')), '42501', null, 'an unrelated coach cannot set another team focus');
reset role;

-- 202609020025 put a responsible coach on each activity, and 202610140001 made
-- that a set of coaches. The browser writes it straight to PostgREST, so the
-- "must be on this team" rule is a trigger rather than a client-side check.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok(format($$ insert into public.sessions (id, team_id, title, starts_at, status, created_by, updated_by) values ('30000000-0000-0000-0000-000000000003', '%s', 'Coach assignment test', now(), 'draft', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001') $$, current_setting('plannr.test_team')), 'a coach can draft a session for their own team');
select lives_ok($$ insert into public.session_blocks (id, session_id, title, position, updated_by) values ('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000003', 'Hoveddel', 0, '10000000-0000-0000-0000-000000000001') $$, 'a coach can add a block to their own session');
select lives_ok($$ insert into public.session_items (id, block_id, kind, title, duration_minutes, position, updated_by) values ('32000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001', 'custom', 'Kontring', 10, 0, '10000000-0000-0000-0000-000000000001') $$, 'an activity starts without a responsible coach');
select ok((select assigned_coach_ids = '{}'::uuid[] from public.session_items where id = '32000000-0000-0000-0000-000000000001'), 'an activity nobody was given belongs to the whole coaching team');
select lives_ok($$ update public.session_items set assigned_coach_ids = array['10000000-0000-0000-0000-000000000002']::uuid[], updated_by = '10000000-0000-0000-0000-000000000001' where id = '32000000-0000-0000-0000-000000000001' $$, 'a coach can hand an activity to another coach on the team');
select lives_ok($$ update public.session_items set assigned_coach_ids = array['10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002']::uuid[], updated_by = '10000000-0000-0000-0000-000000000001' where id = '32000000-0000-0000-0000-000000000001' $$, 'a coach can put two coaches on one activity');
select is((select assigned_coach_ids from public.session_items where id = '32000000-0000-0000-0000-000000000001'), array['10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001']::uuid[], 'a coach named twice is kept once, where they were first named');
select throws_ok($$ update public.session_items set assigned_coach_ids = array['10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000003']::uuid[], updated_by = '10000000-0000-0000-0000-000000000001' where id = '32000000-0000-0000-0000-000000000001' $$, 'P0001', 'Ansvarlig trener må være trener på laget', 'an activity cannot be handed to a coach outside the team, even alongside one on it');
select throws_ok($$ insert into public.session_items (block_id, kind, title, duration_minutes, position, assigned_coach_ids, updated_by) values ('31000000-0000-0000-0000-000000000001', 'custom', 'Skudd', 10, 1, array['10000000-0000-0000-0000-000000000004']::uuid[], '10000000-0000-0000-0000-000000000001') $$, 'P0001', 'Ansvarlig trener må være trener på laget', 'the platform owner is not a coach on the team either');
select throws_ok($$ update public.session_items set assigned_coach_ids = array[null]::uuid[], updated_by = '10000000-0000-0000-0000-000000000001' where id = '32000000-0000-0000-0000-000000000001' $$, '23514', null, 'a list of coaches cannot hold a blank');
select lives_ok($$ update public.session_items set coaching_notes = 'Tre runder.', updated_by = '10000000-0000-0000-0000-000000000001' where id = '32000000-0000-0000-0000-000000000001' $$, 'an untouched assignment does not have to be re-validated on every edit');
select is((select assigned_coach_ids from public.session_items where id = '32000000-0000-0000-0000-000000000001'), array['10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001']::uuid[], 'the assignment survives an edit of the rest of the activity');
-- 202609130002 added stations blocks. The rotation belongs to the block, and
-- the trigger pair mirrors it onto every station, so the sum of a block's
-- activity minutes is `stations × rotation` for anything that reads the rows —
-- the app's time budget, the session view and the morning digest all rely on it.
select throws_ok($$ insert into public.session_blocks (id, session_id, title, kind, position, updated_by) values ('31000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'Stasjoner', 'stations', 1, '10000000-0000-0000-0000-000000000001') $$, '23514', null, 'a stations block cannot be written without a rotation');
select throws_ok($$ insert into public.session_blocks (id, session_id, title, kind, rotation_minutes, position, updated_by) values ('31000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'Hoveddel', 'sequence', 8, 1, '10000000-0000-0000-0000-000000000001') $$, '23514', null, 'a rotation means nothing on a block run in sequence');
select lives_ok($$ insert into public.session_blocks (id, session_id, title, kind, rotation_minutes, position, updated_by) values ('31000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'Stasjoner', 'stations', 8, 1, '10000000-0000-0000-0000-000000000001') $$, 'a coach can add a stations block with a rotation');
select lives_ok($$ insert into public.session_items (id, block_id, kind, title, duration_minutes, position, updated_by) values ('32000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000002', 'custom', 'Skuddstasjon', 25, 0, '10000000-0000-0000-0000-000000000001') $$, 'a station is added like any other activity');
select is((select duration_minutes from public.session_items where id = '32000000-0000-0000-0000-000000000002'), 8, 'a station lasts the block rotation, whatever duration was sent');
reset role;

-- The second station was last edited by another coach. The block rotation
-- still belongs to the team, so the first coach must be able to extend it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select lives_ok($$ insert into public.session_items (id, block_id, kind, title, duration_minutes, position, updated_by) values ('32000000-0000-0000-0000-000000000003', '31000000-0000-0000-0000-000000000002', 'custom', 'Pasningsstasjon', 25, 1, '10000000-0000-0000-0000-000000000002') $$, 'a second coach can add a station');
select is((select duration_minutes from public.session_items where id = '32000000-0000-0000-0000-000000000003'), 8, 'the second coach station starts at the same rotation');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok($$ update public.session_blocks set rotation_minutes = 12, updated_by = '10000000-0000-0000-0000-000000000001' where id = '31000000-0000-0000-0000-000000000002' $$, 'a coach can change the rotation of a stations block');
select is((select duration_minutes from public.session_items where id = '32000000-0000-0000-0000-000000000002'), 12, 'changing the rotation carries down to every station in the block');
select is((select duration_minutes from public.session_items where id = '32000000-0000-0000-0000-000000000003'), 12, 'changing the rotation also reaches another coach station');
select is((select updated_by::text from public.session_items where id = '32000000-0000-0000-0000-000000000003'), '10000000-0000-0000-0000-000000000002', 'a rotation change preserves who last edited the station');
select lives_ok($$ update public.session_items set duration_minutes = 45, updated_by = '10000000-0000-0000-0000-000000000001' where id = '32000000-0000-0000-0000-000000000002' $$, 'a write of a station duration is accepted rather than refused');
select is((select duration_minutes from public.session_items where id = '32000000-0000-0000-0000-000000000002'), 12, 'but a station cannot be given minutes of its own');
select is((select duration_minutes from public.session_items where id = '32000000-0000-0000-0000-000000000001'), 10, 'an activity in a sequence block keeps the minutes it was given');
-- A copy that quietly ran its stations in sequence would look right in the
-- list and be wrong in the hall, so `copy_session` carries both columns.
select lives_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000003', 'Kopi med stasjoner', null) $$, 'a session holding a stations block can be copied');
select is((select rotation_minutes from public.session_blocks block join public.sessions copy on copy.id = block.session_id where copy.title = 'Kopi med stasjoner' and block.kind = 'stations'), 12, 'the copied block is still a stations block, with the rotation it was given');
select lives_ok($$ delete from public.sessions where title = 'Kopi med stasjoner' $$, 'the copied session is removed again');
select lives_ok($$ delete from public.sessions where id = '30000000-0000-0000-0000-000000000003' $$, 'the assignment test session is removed with its blocks and activities');
reset role;

-- 202611240001: «Foreslå alternativ». A coach on the team proposes another
-- exercise for an activity; one suggestion per coach per activity. Reading,
-- suggesting and dismissing follow the activity's own access, a suggestion is
-- written only in the coach's own name, accepting is one RPC, and nothing is
-- suggested or accepted once the workout has started.
insert into public.sessions (id, team_id, title, starts_at, status, created_by, updated_by)
select '30000000-0000-0000-0000-000000000005', id, 'Forslag test', now() + interval '1 day', 'draft', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from public.teams where id = current_setting('plannr.test_team')::uuid;
insert into public.session_blocks (id, session_id, title, position, updated_by)
values ('34000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000005', 'Hoveddel', 0, '10000000-0000-0000-0000-000000000001');
insert into public.session_items (id, block_id, kind, exercise_id, title, description, duration_minutes, coaching_notes, assigned_coach_ids, position, updated_by)
values
  ('35000000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000001', 'exercise', '20000000-0000-0000-0000-000000000001', 'Public test exercise', 'A useful public exercise description.', 14, 'Høyt tempo.', array['10000000-0000-0000-0000-000000000002']::uuid[], 0, '10000000-0000-0000-0000-000000000001'),
  ('35000000-0000-0000-0000-000000000002', '34000000-0000-0000-0000-000000000001', 'custom', null, 'Fritt spill', '', 10, '', '{}', 1, '10000000-0000-0000-0000-000000000001'),
  ('35000000-0000-0000-0000-000000000003', '34000000-0000-0000-0000-000000000001', 'exercise', '20000000-0000-0000-0000-000000000001', 'Public test exercise', 'A useful public exercise description.', 10, '', '{}', 2, '10000000-0000-0000-0000-000000000001');
insert into public.exercises (id, name, description, media_url, media_kind, thumbnail_url, created_by)
values ('20000000-0000-0000-0000-000000000009', 'Soon archived alternative', 'An exercise its author archives after suggesting it.', 'https://example.com/archived.jpg', 'image', 'https://example.com/archived.jpg', '10000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id, comment) values ('36000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '  Mindre kø  ') $$, 'a team coach can suggest an alternative exercise for an activity');
select is((select suggested_by::text || '|' || comment from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000001'), '10000000-0000-0000-0000-000000000002|Mindre kø', 'a team coach reads the suggestion back, in their own name and with the comment tidied');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id, suggested_by) values ('35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001') $$, '42501', null, 'a coach cannot write a suggestion in someone else''s name');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002') $$, 'P0001', 'Bare øvelser kan få forslag til alternativ', 'a free-text activity takes no suggestions');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001') $$, 'P0001', 'Øvelsen er allerede i planen', 'a suggestion cannot name the exercise the activity already has');
select throws_ok(format($$ insert into public.session_item_suggestions (item_id, exercise_id, comment) values ('35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', '%s') $$, repeat('x', 201)), '23514', null, 'a suggestion comment is at most 200 characters');
select lives_ok($$ insert into public.session_item_suggestions (item_id, exercise_id, comment) values ('35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'Flere ballberøringer') on conflict (item_id, track, suggested_by) do update set exercise_id = excluded.exercise_id, comment = excluded.comment $$, 'suggesting again on the same activity is an upsert of the coach''s own suggestion');
select is((select string_agg(exercise_id::text || '|' || comment, ',') from public.session_item_suggestions where item_id = '35000000-0000-0000-0000-000000000001'), '20000000-0000-0000-0000-000000000003|Flere ballberøringer', 'the second suggestion replaces the coach''s first rather than adding to it');
select throws_ok($$ update public.session_item_suggestions set item_id = '35000000-0000-0000-0000-000000000003' where id = '36000000-0000-0000-0000-000000000001' $$, '42501', null, 'a suggestion stays on the activity it was made for');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id, comment) values ('36000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'Kortere køer') $$, 'a second coach adds their own suggestion beside the first');
select is((select count(*)::integer from public.session_item_suggestions where item_id = '35000000-0000-0000-0000-000000000001'), 2, 'an activity holds one suggestion per coach');
select lives_ok($$ update public.session_item_suggestions set comment = 'Overskrevet' where id = '36000000-0000-0000-0000-000000000001' $$, 'an edit of a colleague''s suggestion is filtered away rather than raised');
select is((select comment from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000001'), 'Flere ballberøringer', 'a coach cannot change a colleague''s suggestion');
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id) values ('36000000-0000-0000-0000-000000000004', '35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000009') $$, 'a coach can suggest one of their own exercises');
reset role;

-- The author archives the exercise after suggesting it.
update public.exercises set archived_at = now() where id = '20000000-0000-0000-0000-000000000009';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.session_item_suggestions), 0, 'a coach outside the team cannot read the team''s suggestions');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003') $$, 'P0001', 'Aktiviteten ble ikke funnet', 'a coach outside the team cannot suggest on its plan, and learns nothing about the activity');
select lives_ok($$ delete from public.session_item_suggestions where item_id = '35000000-0000-0000-0000-000000000001' $$, 'a dismissal from outside the team is filtered away rather than raised');
select throws_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000002') $$, 'P0001', 'Forslaget ble ikke funnet', 'a coach outside the team cannot accept a suggestion');
select is((select count(*)::integer from public.exercises where id = '20000000-0000-0000-0000-000000000009'), 0, 'an archived exercise suggested on another team''s plan stays out of reach');
reset role;

select is((select count(*)::integer from public.session_item_suggestions where item_id = '35000000-0000-0000-0000-000000000001'), 2, 'nothing outside the team dismissed a suggestion');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000004","email":"owner@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.session_item_suggestions), 3, 'a global admin reads every team''s suggestions');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002') $$, 'P0001', 'Aktiviteten ble ikke funnet', 'a global admin cannot suggest on a plan of a team they do not coach');
select throws_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000002') $$, 'P0001', 'Forslaget ble ikke funnet', 'a global admin cannot accept a suggestion');
select lives_ok($$ delete from public.session_item_suggestions $$, 'a global admin''s dismissal is filtered away rather than raised');
reset role;

select is((select count(*)::integer from public.session_item_suggestions), 3, 'a global admin dismissed nothing');

set local role anon;
select throws_ok($$ select count(*) from public.session_item_suggestions $$, '42501', null, 'anonymous visitors cannot read suggestions');
select throws_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000002') $$, '42501', null, 'anonymous visitors cannot accept a suggestion');
reset role;

-- A third coach's suggestion naming the same exercise as the one about to be
-- accepted. Written as the superuser: the test team has two coaches. The
-- trigger still asks whether the signed-in coach can reach the activity.
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
insert into public.session_item_suggestions (id, item_id, exercise_id, suggested_by, comment)
values ('36000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000004', 'Samme øvelse');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.exercises where id = '20000000-0000-0000-0000-000000000009'), 1, 'an archived exercise stays readable to the team while it is suggested on their plan');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000009') $$, 'P0001', 'Øvelsen ble ikke funnet', 'a coach cannot newly suggest an exercise somebody else has archived');
-- Copying a plan carries no suggestions.
select lives_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000005', 'Kopi uten forslag', null) $$, 'a plan holding suggestions can be copied');
select is((select count(*)::integer from public.session_item_suggestions suggestion join public.session_items item on item.id = suggestion.item_id join public.session_blocks block on block.id = item.block_id join public.sessions copy on copy.id = block.session_id where copy.title = 'Kopi uten forslag'), 0, 'a copied plan starts without suggestions');
select is((select count(*)::integer from public.session_items item join public.session_blocks block on block.id = item.block_id join public.sessions copy on copy.id = block.session_id where copy.title = 'Kopi uten forslag'), 3, 'the copy still has every activity');
select lives_ok($$ delete from public.sessions where title = 'Kopi uten forslag' $$, 'the copy is removed again');
select lives_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000002') $$, 'a team coach can accept a colleague''s suggestion');
select is((select exercise_id::text || '|' || title || '|' || description || '|' || media_url || '|' || updated_by::text from public.session_items where id = '35000000-0000-0000-0000-000000000001'), '20000000-0000-0000-0000-000000000002|Multi-age exercise|This exercise suits two age bands.|https://example.com/exercise.jpg|10000000-0000-0000-0000-000000000002', 'accepting swaps in the exercise and its display data, as the coach who accepted');
select is((select position::text || '|' || duration_minutes::text || '|' || coaching_notes || '|' || assigned_coach_ids::text from public.session_items where id = '35000000-0000-0000-0000-000000000001'), '0|14|Høyt tempo.|{10000000-0000-0000-0000-000000000002}', 'the activity keeps its position, minutes, stikkord and coaches');
select is((select count(*)::integer from public.session_item_suggestions where id in ('36000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000003')), 0, 'the accepted suggestion goes, and so does another naming the same exercise');
select is((select count(*)::integer from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000001'), 1, 'the other alternatives for the activity survive the swap');
select lives_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000004') $$, 'an exercise archived after it was suggested can still be swapped in');
select is((select exercise_id::text from public.session_items where id = '35000000-0000-0000-0000-000000000003'), '20000000-0000-0000-0000-000000000009', 'the activity now has the archived exercise');
select is((select count(*)::integer from public.exercises where id = '20000000-0000-0000-0000-000000000009'), 0, 'the archived exercise drops out of reach once no suggestion names it');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok($$ delete from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000001' $$, 'a team coach can dismiss a colleague''s suggestion');
select is((select count(*)::integer from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000001'), 0, 'the dismissed suggestion is gone');
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id) values ('36000000-0000-0000-0000-000000000005', '35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003') $$, 'a coach suggests again after a dismissal');
select lives_ok($$ delete from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000005' $$, 'a coach can withdraw their own suggestion');
select is((select count(*)::integer from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000005'), 0, 'the withdrawn suggestion is gone');
-- Deleting the activity takes its suggestions with it.
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id) values ('36000000-0000-0000-0000-000000000006', '35000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000003') $$, 'a coach suggests on the activity about to be deleted');
select lives_ok($$ delete from public.session_items where id = '35000000-0000-0000-0000-000000000003' $$, 'a coach deletes an activity holding a suggestion');
select is((select count(*)::integer from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000006'), 0, 'deleting the activity removes its suggestions');
-- The rest runs on a started and then a finished workout.
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id) values ('36000000-0000-0000-0000-000000000007', '35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003') $$, 'a suggestion made before the workout starts');
select lives_ok($$ select public.publish_session('30000000-0000-0000-0000-000000000005') $$, 'the suggestion plan is published');
select lives_ok($$ update public.session_item_suggestions set comment = 'Fortsatt aktuelt' where id = '36000000-0000-0000-0000-000000000007' $$, 'a coach can still edit their suggestion on a published plan');
select lives_ok($$ select public.start_session('30000000-0000-0000-0000-000000000005') $$, 'the suggestion plan is started');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001') $$, 'P0001', 'Denne økten pågår og er låst', 'nothing can be suggested once the workout is in progress');
select throws_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000007') $$, 'P0001', 'Denne økten pågår og er låst', 'nothing can be accepted once the workout is in progress');
select lives_ok($$ select public.finish_session('30000000-0000-0000-0000-000000000005') $$, 'the suggestion plan is finished');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('35000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001') $$, 'P0001', 'Denne økten er avsluttet og låst', 'nothing can be suggested once the workout is completed');
select throws_ok($$ select public.accept_item_suggestion('36000000-0000-0000-0000-000000000007') $$, 'P0001', 'Denne økten er avsluttet og låst', 'nothing can be accepted once the workout is completed');
select throws_ok($$ delete from public.session_item_suggestions where id = '36000000-0000-0000-0000-000000000007' $$, 'P0001', 'Denne økten er avsluttet og låst', 'nothing can be dismissed once the workout is completed');
reset role;

select is((select exercise_id::text from public.session_items where id = '35000000-0000-0000-0000-000000000001'), '20000000-0000-0000-0000-000000000002', 'the locked activity kept its exercise');
-- Deleting the suggested exercise removes its suggestions. The plan is
-- finished, so the data fix unlocks it for the statement, as the RPCs do.
select set_config('plannr.unlocked_session', '30000000-0000-0000-0000-000000000005', true);
select lives_ok($$ delete from public.exercises where id = '20000000-0000-0000-0000-000000000003' $$, 'a suggested exercise can be deleted');
select set_config('plannr.unlocked_session', '', true);
select is((select count(*)::integer from public.session_item_suggestions where exercise_id = '20000000-0000-0000-0000-000000000003'), 0, 'deleting the suggested exercise removes its suggestions');

-- 202611290001: an exercise activity's B-spor. It is part of the activity row,
-- so it follows the activity's access, is copied with the plan, and is locked
-- once the workout starts.
insert into public.sessions (id, team_id, title, starts_at, status, created_by, updated_by)
select '30000000-0000-0000-0000-000000000006', id, 'A/B test', now() + interval '1 day', 'draft', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from public.teams where id = current_setting('plannr.test_team')::uuid;
insert into public.session_blocks (id, session_id, title, position, updated_by)
values ('3b000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000006', 'Skudd', 0, '10000000-0000-0000-0000-000000000001');
insert into public.session_items (id, block_id, kind, exercise_id, title, description, duration_minutes, position, updated_by)
values
  ('3c000000-0000-0000-0000-000000000001', '3b000000-0000-0000-0000-000000000001', 'exercise', '20000000-0000-0000-0000-000000000001', 'Public test exercise', 'A useful public exercise description.', 14, 0, '10000000-0000-0000-0000-000000000001'),
  ('3c000000-0000-0000-0000-000000000002', '3b000000-0000-0000-0000-000000000001', 'custom', null, 'Fritt spill', '', 10, 1, '10000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select lives_ok($$ update public.session_items set variant_exercise_id = '20000000-0000-0000-0000-000000000002', variant_title = 'Multi-age exercise', variant_description = 'This exercise suits two age bands.', variant_coaching_notes = 'Avansert.', variant_assigned_coach_ids = array['10000000-0000-0000-0000-000000000001']::uuid[], updated_by = '10000000-0000-0000-0000-000000000002' where id = '3c000000-0000-0000-0000-000000000001' $$, 'a team coach can give an exercise activity a B-spor with a coach of its own');
select throws_ok($$ update public.session_items set variant_assigned_coach_ids = array['10000000-0000-0000-0000-000000000003']::uuid[], updated_by = '10000000-0000-0000-0000-000000000002' where id = '3c000000-0000-0000-0000-000000000001' $$, 'P0001', 'Ansvarlig trener må være trener på laget', 'a B-spor cannot be handed to a coach outside the team');
select is((select cardinality(assigned_coach_ids)::text || '|' || variant_assigned_coach_ids::text from public.session_items where id = '3c000000-0000-0000-0000-000000000001'), '0|{10000000-0000-0000-0000-000000000001}', 'the B-spor''s coach is its own, not the A-spor''s');
select is((select variant_exercise_id::text || '|' || variant_title || '|' || variant_coaching_notes || '|' || duration_minutes::text from public.session_items where id = '3c000000-0000-0000-0000-000000000001'), '20000000-0000-0000-0000-000000000002|Multi-age exercise|Avansert.|14', 'the B-spor is stored on the activity, which keeps its minutes');
select throws_ok($$ update public.session_items set variant_title = 'B', updated_by = '10000000-0000-0000-0000-000000000002' where id = '3c000000-0000-0000-0000-000000000002' $$, '23514', null, 'a free-text activity takes no B-spor');
select throws_ok($$ update public.session_items set variant_title = null, updated_by = '10000000-0000-0000-0000-000000000002' where id = '3c000000-0000-0000-0000-000000000001' $$, '23514', null, 'removing a B-spor clears all of it, not just its title');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select lives_ok($$ update public.session_items set variant_exercise_id = null, variant_title = null, variant_description = '', variant_coaching_notes = '', variant_assigned_coach_ids = '{}', updated_by = '10000000-0000-0000-0000-000000000003' where id = '3c000000-0000-0000-0000-000000000001' $$, 'an outsider''s update of a B-spor matches no rows');
reset role;
select is((select variant_title from public.session_items where id = '3c000000-0000-0000-0000-000000000001'), 'Multi-age exercise', 'a coach outside the team cannot remove a B-spor');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select lives_ok($$ select public.copy_session('30000000-0000-0000-0000-000000000006', 'Kopi med B-spor') $$, 'a plan with a B-spor can be copied');
select is((select item.variant_exercise_id::text || '|' || item.variant_title || '|' || item.variant_coaching_notes || '|' || item.variant_assigned_coach_ids::text from public.session_items item join public.session_blocks block on block.id = item.block_id join public.sessions copy on copy.id = block.session_id where copy.title = 'Kopi med B-spor' and item.position = 0), '20000000-0000-0000-0000-000000000002|Multi-age exercise|Avansert.|{10000000-0000-0000-0000-000000000001}', 'the copy carries the B-spor and its coach across');
-- 202611290002: a suggestion is for one path, and «Bytt» swaps that path.
select lives_ok($$ insert into public.session_item_suggestions (id, item_id, exercise_id, comment, track) values ('3d000000-0000-0000-0000-000000000001', '3c000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'Mer press', 'b') $$, 'a team coach can suggest an alternative for the B-spor');
-- 202611290003: neither path's exercise, on either path.
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id, track) values ('3c000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'b') $$, 'P0001', 'Øvelsen er allerede i planen', 'a B suggestion cannot name the A-spor''s exercise');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id) values ('3c000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002') $$, 'P0001', 'Øvelsen er allerede i planen', 'an A suggestion cannot name the B-spor''s exercise');
select throws_ok($$ insert into public.session_item_suggestions (item_id, exercise_id, track) values ('3c000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'b') $$, 'P0001', 'Øvelsen er allerede i planen', 'a B suggestion cannot name the exercise the B-spor already has');
select lives_ok($$ select public.accept_item_suggestion('3d000000-0000-0000-0000-000000000001') $$, 'a team coach can accept a suggestion for the B-spor');
select is((select variant_exercise_id::text || '|' || variant_title || '|' || variant_coaching_notes || '|' || variant_assigned_coach_ids::text || '|' || exercise_id::text from public.session_items where id = '3c000000-0000-0000-0000-000000000001'), '20000000-0000-0000-0000-000000000003|Tagged defence exercise|Avansert.|{10000000-0000-0000-0000-000000000001}|20000000-0000-0000-0000-000000000001', 'accepting on B swaps the B-spor only, keeping its stikkord and coach');
select lives_ok($$ insert into public.session_item_suggestions (item_id, exercise_id, track) values ('3c000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'b') $$, 'a coach can suggest for the B-spor again');
select lives_ok($$ update public.session_items set variant_exercise_id = '20000000-0000-0000-0000-000000000002', variant_title = 'Multi-age exercise', updated_by = '10000000-0000-0000-0000-000000000002' where id = '3c000000-0000-0000-0000-000000000001' $$, 'a team coach can swap the B-spor''s exercise directly');
select is((select count(*)::integer from public.session_item_suggestions where item_id = '3c000000-0000-0000-0000-000000000001' and exercise_id = '20000000-0000-0000-0000-000000000002'), 0, 'swapping the B-spor to a suggested exercise answers that suggestion');
select lives_ok($$ insert into public.session_item_suggestions (item_id, exercise_id, track) values ('3c000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'b') $$, 'a B suggestion waits on the swapped B-spor');
select lives_ok($$ update public.session_items set variant_exercise_id = null, variant_title = null, variant_description = '', variant_media_url = null, variant_thumbnail_url = null, variant_coaching_notes = '', variant_assigned_coach_ids = '{}', updated_by = '10000000-0000-0000-0000-000000000002' where id = '3c000000-0000-0000-0000-000000000001' $$, 'a team coach can remove a B-spor');
select is((select variant_title from public.session_items where id = '3c000000-0000-0000-0000-000000000001'), null, 'the activity is back to one path');
select is((select count(*)::integer from public.session_item_suggestions where item_id = '3c000000-0000-0000-0000-000000000001' and track = 'b'), 0, 'removing the B-spor removes the suggestions for it');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select lives_ok($$ select public.publish_session('30000000-0000-0000-0000-000000000006') $$, 'the A/B plan is published');
select lives_ok($$ select public.start_session('30000000-0000-0000-0000-000000000006') $$, 'the A/B plan is started');
select throws_ok($$ update public.session_items set variant_exercise_id = '20000000-0000-0000-0000-000000000002', variant_title = 'Multi-age exercise', updated_by = '10000000-0000-0000-0000-000000000001' where id = '3c000000-0000-0000-0000-000000000001' $$, 'P0001', 'Denne økten pågår og er låst', 'no B-spor is added once the workout is in progress');
reset role;

-- 202609020026 moved the confirmation and shared-library rules into the schema.
-- 202609020027 retires the forced-password flag because every account now uses
-- passwordless links.
insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
values ('10000000-0000-0000-0000-000000000005', 'pending@example.com', 'first-hash', null, '{"full_name":"Unconfirmed Coach"}', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000004","email":"owner@example.com","role":"authenticated"}', true);
select lives_ok(format($$ insert into public.team_invitations (team_id, email, role, invited_by) values ('%s', 'pending@example.com', 'coach', '10000000-0000-0000-0000-000000000004') $$, current_setting('plannr.test_team')), 'the platform owner reserves a seat for a coach who has not signed in yet');
reset role;

select set_config('plannr.pending_token', (select token::text from public.team_invitations where email = 'pending@example.com'), true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000005","email":"pending@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.team_invitations), 0, 'an unconfirmed address cannot read the invitation token addressed to it');
select throws_ok(format($$ select public.accept_team_invitation('%s') $$, current_setting('plannr.pending_token')), 'P0001', 'Bekreft e-postadressen din først', 'an unconfirmed address cannot claim the seat it was offered');
select throws_ok($$ insert into public.exercises (name, description, media_url, media_kind, created_by) values ('Spam', 'Written by an account with no team.', 'https://example.com/x.jpg', 'image', '10000000-0000-0000-0000-000000000005') $$, '42501', null, 'an account with no team cannot write to the shared exercise library');
reset role;

update auth.users set email_confirmed_at = now() where id = '10000000-0000-0000-0000-000000000005';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000005","email":"pending@example.com","role":"authenticated"}', true);
select lives_ok(format($$ select public.accept_team_invitation('%s') $$, current_setting('plannr.pending_token')), 'the same coach claims the seat once the address is confirmed');
select lives_ok($$ insert into public.exercises (name, description, media_url, media_kind, created_by) values ('Coached', 'Written by a coach on a team.', 'https://example.com/x.jpg', 'image', '10000000-0000-0000-0000-000000000005') $$, 'a coach on a team can write to the shared exercise library');
select throws_ok($$ update public.profiles set must_set_password = true where id = '10000000-0000-0000-0000-000000000005' $$, '42501', null, 'a coach cannot re-enable the retired password flag');
reset role;

select ok((select not must_set_password from public.profiles where id = '10000000-0000-0000-0000-000000000005'), 'a passwordless account never owes a password');

-- 202609020030 separates team membership from account deletion. The global
-- directory contains Auth identities only, while permanent deletion leaves an
-- anonymized profile behind so authored club content keeps valid references.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000004","email":"owner@example.com","role":"authenticated"}', true);
select is(jsonb_array_length(public.admin_list_accounts()), 5, 'the global admin can list every active Auth account, including accounts with no team');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select throws_ok($$ select public.admin_list_accounts() $$, 'P0001', 'Du må være systemadministrator', 'a coach cannot open the global account directory');
reset role;

select throws_ok(
  $$ delete from auth.users where id = '10000000-0000-0000-0000-000000000004' $$,
  'P0001',
  'En systemadministrator kan ikke slettes permanent',
  'a global-admin Auth identity is protected from permanent deletion'
);

-- Make the deletion target the last team administrator. Account deletion sits
-- above the ordinary membership invariant and must still revoke every seat.
update public.team_memberships set role = 'admin' where profile_id = '10000000-0000-0000-0000-000000000005';
update public.team_memberships set role = 'coach' where profile_id = '10000000-0000-0000-0000-000000000001';
-- 202610140001: the deleted coach comes off every activity they were given —
-- including one in a finished workout, which is locked and used to make the
-- whole deletion fail.
select set_config('plannr.unlocked_session', '30000000-0000-0000-0000-000000000001', true);
update public.session_items set assigned_coach_ids = array['10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000005']::uuid[] where id = '70000000-0000-0000-0000-000000000001';
select set_config('plannr.unlocked_session', '', true);
select lives_ok(
  $$ delete from auth.users where id = '10000000-0000-0000-0000-000000000005' $$,
  'a non-admin Auth identity can be permanently deleted even after authoring content'
);
select is((select count(*)::integer from auth.users where id = '10000000-0000-0000-0000-000000000005'), 0, 'permanent deletion removes the Auth identity');
select is((select assigned_coach_ids from public.session_items where id = '70000000-0000-0000-0000-000000000001'), array['10000000-0000-0000-0000-000000000001']::uuid[], 'permanent deletion takes the coach off every activity, even in a finished workout');
select is((select full_name from public.profiles where id = '10000000-0000-0000-0000-000000000005'), 'Slettet bruker', 'the historical profile is anonymized');
select ok((select deleted_at is not null from public.profiles where id = '10000000-0000-0000-0000-000000000005'), 'the tombstone records when deletion happened');
select is((select count(*)::integer from public.team_memberships where profile_id = '10000000-0000-0000-0000-000000000005'), 0, 'permanent deletion revokes every team membership');
select is((select count(*)::integer from public.team_memberships where role = 'admin'), 0, 'permanent deletion may leave a team awaiting a replacement administrator');
select is((select count(*)::integer from public.exercises where created_by = '10000000-0000-0000-0000-000000000005'), 1, 'authored exercises survive account deletion');
select like((select email::text from public.team_invitations where accepted_by = '10000000-0000-0000-0000-000000000005'), 'deleted+%@deleted.invalid', 'accepted invitation history no longer retains the deleted email address');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","email":"coach@example.com","role":"authenticated"}', true);
select is((select full_name from public.profiles where id = '10000000-0000-0000-0000-000000000005'), 'Slettet bruker', 'signed-in coaches can resolve the anonymized author on retained content');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000004","email":"owner@example.com","role":"authenticated"}', true);
select is(jsonb_array_length(public.admin_list_accounts()), 4, 'an anonymized tombstone is absent from the active account directory');
reset role;

-- 202609020033: the morning digest's own record of what it has already sent.
-- Only the scheduled job writes it, and the job holds the secret key, so the
-- table is readable by the team and writable by nobody with a browser session.
insert into public.sessions (id, team_id, title, starts_at, status, created_by, updated_by)
select '30000000-0000-0000-0000-000000000002', id, 'Digest log test', now(), 'published', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from public.teams where id = current_setting('plannr.test_team')::uuid;
insert into public.session_email_log (session_id, kind, recipient_profile_id, email)
values ('30000000-0000-0000-0000-000000000002', 'daily_digest', '10000000-0000-0000-0000-000000000001', 'admin@example.com');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","email":"admin@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.session_email_log), 1, 'a coach on the team can see that the morning email went out');
select throws_ok($$ insert into public.session_email_log (session_id, kind, recipient_profile_id, email) values ('30000000-0000-0000-0000-000000000002', 'daily_digest', '10000000-0000-0000-0000-000000000002', 'coach@example.com') $$, '42501', null, 'the digest log is not writable from a browser session');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","email":"outsider@example.com","role":"authenticated"}', true);
select is((select count(*)::integer from public.session_email_log), 0, 'the digest log is invisible outside the team');
reset role;

select * from finish();
rollback;
