"use client";

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { mapAdminAccount, mapAdminTeam, partitionSessionsByMembership, shortTeamName, sortAdminAccounts, sortAdminTeams, type AdminAccountRow, type AdminTeamRow } from "@/lib/admin";
import { authEventLoadsWorkspace, claimableInvitations, invitationUrl, isUnknownMagicLinkAddressError, keepSelectedTeamId, magicLinkRedirectUrl, seedProfile, WORKSPACE_RETRY_DELAYS_MS, type WorkspaceLoad, workspaceQueryFailures, workspaceSettle } from "@/lib/auth";
import { demoCollections, demoExercises, demoFixtures, demoFocusPeriods, demoWarmupRoutines, demoProfiles, demoSessions, demoTeams, demoUser } from "@/lib/demo-data";
import { collectionNameError, normalizeCollectionName, sortCollections } from "@/lib/collections";
import { canEditExercise, indexExercises, resolveAll, resolveSessionDisplay, resolveWarmupRoutineDisplay } from "@/lib/exercises";
import { resolveExerciseMedia, validateExerciseMediaUpload, validateTeamLogoUpload } from "@/lib/media";
import { displayNameError, normalizeDisplayName } from "@/lib/profile";
import { CONNECTION_LOST_MESSAGE, isInvitationAlreadyUsed, isTransportFailure, norwegianServerMessage } from "@/lib/server-messages";
import { autoSessionTitle, buildSessionCopy, nextPosition, stationRotation, UNTITLED_SESSION_TITLE } from "@/lib/session";
import { mapVariant, variantColumns, variantPatchColumns, type VariantColumns, type VariantPatch, type VariantTrack } from "@/lib/variant";
import { acceptedItem, normalizeSuggestionComment, ownSuggestion, suggestionError, suggestionTrack, upsertSuggestion } from "@/lib/suggestions";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { DEFAULT_ROTATION_MINUTES } from "@/lib/types";
import { FOCUS_MAX_WEEKS, FOCUS_NOTE_MAX_LENGTH, FOCUS_NOTES_MAX_LENGTH, FOCUS_TITLE_MAX_LENGTH, mondayOf, overlappingFocus } from "@/lib/focus";
import { COACH_AVATAR_PEER, COACH_AVATAR_SELF, validTeamColors } from "@/lib/team-palette";
import type { AdminAccount, AdminTeam, Exercise, ExerciseCollection, ExerciseInput, FocusPeriod, FocusPeriodInput, PlannedSession, Profile, SaveState, SessionBlock, SessionBlockKind, SessionItem, SessionItemSuggestion, SessionItemVariant, Team, TeamFixture, TeamFixtureInput, TeamInvitation, TeamRole, WarmupItem, WarmupItemPatch, WarmupRoutine, WarmupRoutinePatch } from "@/lib/types";
import { initials, makeUuid, noteLines } from "@/lib/utils";

type SessionPatch = Partial<Pick<PlannedSession, "title" | "startsAt" | "venue" | "plannedDurationMinutes" | "objective" | "notes">>;
/** The two things a copy does not inherit: the name it is given, and its date. */
export interface SessionCopyInput { title: string; startsAt: string | null }
/** How long a newly added activity is proposed to last. */
const DEFAULT_ITEM_MINUTES = 10;
type BlockPatch = Partial<Pick<SessionBlock, "title" | "notes" | "rotationMinutes">>;
type ItemPatch = Partial<Pick<SessionItem, "title" | "description" | "durationMinutes" | "coachingNotes" | "assignedCoachIds">>;

const TEAM_LOGO_BUCKET = "team-logos";

// The switcher in the sidebar is the only place a coach picks a team, and the
// pick lived only in React state — so a reload restarted from the placeholder
// the provider seeds with and `keepSelectedTeamId` handed back the first team.
// Remember it per browser instead. Storage throws in some privacy modes and is
// absent on the server, so every access is guarded.
const SELECTED_TEAM_KEY = "plannr.selected-team";
const NOT_EXERCISE_OWNER = "Du kan bare endre øvelser du har lagt til selv";
const WORKSPACE_LOAD_FAILED_MESSAGE = "Lagene dine kunne ikke lastes. Det prøves igjen når forbindelsen er tilbake.";

// What `persist` needs from a Supabase call: the refusal, and the HTTP status
// that says whether there was a server on the other end to refuse at all.
type PersistResult = { error: { message: string } | null; status?: number };

function readSelectedTeamId(): string | null {
  try { return window.localStorage.getItem(SELECTED_TEAM_KEY); } catch { return null; }
}

function rememberSelectedTeamId(id: string) {
  try { window.localStorage.setItem(SELECTED_TEAM_KEY, id); } catch { /* the selection just will not survive this reload */ }
}

// Only remove an object this team actually owns: `logo_url` is a plain column,
// so a crafted URL must not turn into a delete against someone else's folder.
async function removeTeamLogo(supabase: SupabaseClient, teamId: string, publicUrl: string) {
  const marker = `/storage/v1/object/public/${TEAM_LOGO_BUCKET}/`;
  let pathname: string;
  try { pathname = new URL(publicUrl).pathname; } catch { return; }
  const markerIndex = pathname.indexOf(marker);
  if (markerIndex < 0) return;
  const path = decodeURIComponent(pathname.slice(markerIndex + marker.length));
  if (!path.startsWith(`${teamId}/`)) return;
  await supabase.storage.from(TEAM_LOGO_BUCKET).remove([path]);
}

// Demo mode has no `admin_list_teams` to call, so the console is seeded from the
// same fixtures the coach screens use. `demoUser` carries `isGlobalAdmin`, which
// is what puts /admin in the sidebar during a preview.
function demoAdminTeams(): AdminTeam[] {
  return sortAdminTeams(structuredClone(demoTeams).map((team) => ({
    id: team.id, name: team.name, shortName: team.shortName, logoUrl: team.logoUrl,
    members: team.members.map((member) => ({ ...member, teamRole: member.teamRole ?? "coach" })),
    invitations: [] as TeamInvitation[],
  })));
}

function demoAdminAccounts(): AdminAccount[] {
  return sortAdminAccounts(demoProfiles.map((profile) => ({
    id: profile.id,
    email: profile.email,
    fullName: profile.fullName,
    initials: profile.initials,
    isGlobalAdmin: profile.isGlobalAdmin === true,
    createdAt: "2026-08-20T08:00:00.000Z",
    lastSignInAt: profile.id === "user-sam" ? null : "2026-09-12T08:00:00.000Z",
    filesOwned: 0,
    memberships: demoTeams
      .filter((team) => team.members.some((member) => member.id === profile.id))
      .map((team) => ({ teamId: team.id, teamName: team.name, teamRole: team.members.find((member) => member.id === profile.id)?.teamRole ?? "coach" })),
  })));
}

interface GrepContextValue {
  user: Profile | null;
  authLoading: boolean;
  // `authLoading` only covers knowing *who* is signed in; `loadPrivateData` is
  // fired without being awaited, so the workspace arrays are still empty for a
  // moment after it clears. Anything that reads emptiness as an answer rather
  // than as "not here yet" — /today picking tonight's session — has to wait for
  // this instead. It latches once and stays true across later refetches.
  workspaceLoaded: boolean;
  // The same latch for `exercises`, which `loadExercises` fetches on its own
  // beside `loadPrivateData`, so `workspaceLoaded` says nothing about them. True
  // once the first fetch has settled — success, failure or signed out.
  exercisesLoaded: boolean;
  isDemoMode: boolean;
  teams: Team[];
  currentTeam: Team | null;
  exercises: Exercise[];
  /** The signed-in coach's own hearted exercises. Empty for a signed-out visitor. */
  favoriteExerciseIds: string[];
  /**
   * Every samling for the coach's teams — named shortlists over the library,
   * belonging to the team rather than to whoever started one. Consumers scope
   * to the team they mean with `collectionsForTeam`.
   */
  collections: ExerciseCollection[];
  sessions: PlannedSession[];
  invitations: TeamInvitation[];
  fixtures: TeamFixture[];
  /** Every month focus for the coach's teams, keyed by `YYYY-MM`. Months without one are simply absent. */
  focusPeriods: FocusPeriod[];
  warmupRoutines: WarmupRoutine[];
  saveState: SaveState;
  notice: string | null;
  sidebarCollapsed: boolean;
  setSidebarCollapsed(collapsed: boolean): void;
  setCurrentTeamId(id: string): void;
  clearNotice(): void;
  signIn(email: string, password: string): Promise<void>;
  requestMagicLink(email: string, next?: string): Promise<void>;
  signOut(): Promise<void>;
  addExercise(input: ExerciseInput): Promise<void>;
  updateExercise(id: string, input: ExerciseInput): Promise<void>;
  uploadExerciseMedia(file: File): Promise<string>;
  discardExerciseMedia(publicUrl: string): Promise<void>;
  archiveExercise(id: string): Promise<void>;
  toggleFavoriteExercise(exerciseId: string): Promise<void>;
  /** Starts a samling on the current team and hands back its id, so the caller can fill it at once. */
  createCollection(name: string): Promise<string>;
  renameCollection(id: string, name: string): Promise<void>;
  deleteCollection(id: string): Promise<void>;
  toggleCollectionExercise(collectionId: string, exerciseId: string): Promise<void>;
  /** The signed-in coach's own opt-out for the morning session email. */
  setSessionDigestEmail(enabled: boolean): Promise<void>;
  /** Renames the signed-in coach everywhere they are shown. Login stays the email. */
  setDisplayName(name: string): Promise<void>;
  createTeam(name: string, firstAdminEmail?: string): Promise<string>;
  saveTeamLogo(file: File | null): Promise<void>;
  refreshWorkspace(): Promise<void>;
  // Every team in the workspace, membership or not — only ever populated for a
  // global admin, and read through the `admin_list_teams` RPC rather than the
  // membership-scoped queries the rest of the provider uses.
  adminTeams: AdminTeam[];
  adminTeamsLoaded: boolean;
  /**
   * Plans of teams the global admin is not on — read-only, since RLS lets them
   * read these but not write them. Kept out of `sessions` so no coach screen
   * picks them up; empty for everyone else.
   */
  adminSessions: PlannedSession[];
  adminAccounts: AdminAccount[];
  adminAccountsLoaded: boolean;
  renameTeam(teamId: string, name: string): Promise<void>;
  deleteTeam(teamId: string): Promise<void>;
  adminInviteMember(teamId: string, email: string, role: TeamRole): Promise<InviteResult>;
  adminResendInvitation(teamId: string, invitationId: string): Promise<InviteResult>;
  adminSendLoginLink(email: string): Promise<LoginResult>;
  adminRevokeInvitation(teamId: string, invitationId: string): Promise<void>;
  adminSetMemberRole(teamId: string, profileId: string, role: TeamRole): Promise<void>;
  /** A system administrator renames a coach whose name is still the email stub. */
  adminSetDisplayName(profileId: string, name: string): Promise<void>;
  adminRemoveMember(teamId: string, profileId: string): Promise<void>;
  deleteAccountPermanently(profileId: string, confirmationEmail: string): Promise<void>;
  sendSupportMessage(message: string, page: string): Promise<void>;
  importFixtures(input: TeamFixtureInput[]): Promise<{ added: number; updated: number }>;
  removeFixture(fixtureId: string): Promise<void>;
  clearFixtures(): Promise<void>;
  /** Writes the current team's focus for one `YYYY-MM`. An empty note removes it. */
  /** Adds a focus to the current team and hands back its id. Refuses one that overlaps another. */
  createFocusPeriod(input: FocusPeriodInput): Promise<string>;
  updateFocusPeriod(id: string, input: FocusPeriodInput): Promise<void>;
  deleteFocusPeriod(id: string): Promise<void>;
  /** Creates the team's routine on first use and hands back its id. */
  ensureWarmupRoutine(): Promise<string>;
  updateWarmupRoutine(routineId: string, patch: WarmupRoutinePatch): Promise<void>;
  addWarmupExercise(routineId: string, exercise: Exercise): Promise<void>;
  addCustomWarmupItem(routineId: string): Promise<void>;
  updateWarmupItem(routineId: string, itemId: string, patch: WarmupItemPatch): Promise<void>;
  deleteWarmupItem(routineId: string, itemId: string): Promise<void>;
  reorderWarmupItems(routineId: string, orderedIds: string[]): Promise<void>;
  createSession(startsAt?: string): Promise<string>;
  updateSession(id: string, patch: SessionPatch): Promise<void>;
  deleteSession(id: string): Promise<void>;
  publishSession(id: string): Promise<void>;
  /** Starts a published session. State changes only once the server has answered. */
  startWorkout(id: string): Promise<void>;
  undoWorkoutStart(id: string): Promise<void>;
  finishWorkout(id: string): Promise<void>;
  /** Returns a finished workout to «Klar til start». */
  reopenSession(id: string): Promise<void>;
  /** Copies a plan into a new draft and hands back its id. */
  copySession(sourceId: string, input: SessionCopyInput): Promise<string>;
  addBlock(sessionId: string, title: string, kind?: SessionBlockKind): Promise<string>;
  updateBlock(sessionId: string, blockId: string, patch: BlockPatch): Promise<void>;
  deleteBlock(sessionId: string, blockId: string): Promise<void>;
  reorderBlocks(sessionId: string, orderedIds: string[]): Promise<void>;
  addExerciseItem(sessionId: string, blockId: string, exercise: Exercise): Promise<void>;
  addCustomItem(sessionId: string, blockId: string): Promise<void>;
  updateItem(sessionId: string, blockId: string, itemId: string, patch: ItemPatch): Promise<void>;
  deleteItem(sessionId: string, blockId: string, itemId: string): Promise<void>;
  reorderItems(sessionId: string, blockId: string, orderedIds: string[]): Promise<void>;
  /**
   * «Foreslå alternativ»: proposes `exercise` in place of the activity's own.
   * One per coach per activity — suggesting again replaces the coach's own.
   */
  /** «Foreslå alternativ» for one path of the activity; "a" unless it has a B-spor and the coach picked B. */
  suggestAlternative(sessionId: string, itemId: string, exercise: Exercise, comment: string, track?: VariantTrack): Promise<void>;
  /** Adds an activity's B-spor, or (with `null`) removes it (decision 16). */
  saveItemVariant(sessionId: string, itemId: string, variant: SessionItemVariant | null): Promise<void>;
  /** Changes part of an existing B-spor, writing only the columns `patch` names. Does nothing once the B-spor is gone. */
  updateItemVariant(sessionId: string, itemId: string, patch: VariantPatch): Promise<void>;
  /** «Bytt». State changes only once `accept_item_suggestion` has answered. */
  acceptSuggestion(sessionId: string, suggestionId: string): Promise<void>;
  /** «Avvis» a colleague's suggestion, or «Trekk tilbake» one's own: the same delete. */
  dismissSuggestion(sessionId: string, suggestionId: string): Promise<void>;
  reloadSession(id: string): Promise<void>;
}

const GrepContext = createContext<GrepContextValue | null>(null);

interface DbExercise {
  id: string; name: string; description: string; category: Exercise["category"]; age_groups: Exercise["ageGroups"] | null; subtopics: Exercise["subtopics"] | null;
  media_url: string | null; media_kind: Exercise["mediaKind"];
  thumbnail_url: string | null; created_by: string; archived_at: string | null; created_at: string; updated_at: string;
  profiles?: { full_name?: string | null } | null;
}
interface DbItem {
  id: string; block_id: string; kind: SessionItem["kind"]; exercise_id: string | null; title: string; description: string;
  media_url: string | null; thumbnail_url: string | null; duration_minutes: number; coaching_notes: string;
  assigned_coach_ids: string[] | null; position: number; updated_by: string;
  session_item_suggestions?: DbSuggestion[] | null;
}
type DbItemRow = DbItem & Partial<VariantColumns>;
interface DbSuggestion {
  id: string; item_id: string; exercise_id: string; suggested_by: string; comment: string | null; created_at: string; updated_at: string;
  exercise?: DbExercise | null; track?: "a" | "b" | null;
}
/**
 * A plan as every screen reads it. Suggestions are embedded with their
 * activity, and the exercise with each suggestion: an exercise archived since
 * it was suggested is out of the library list, and this copy is what the card
 * falls back to (`exercises_read_suggested` lets the team read it).
 */
const SESSION_SELECT = "*, session_blocks(*, session_items(*, session_item_suggestions(*, exercise:exercises(*))))";
interface DbBlock { id: string; session_id: string; title: string; notes?: string; kind?: SessionBlockKind; rotation_minutes?: number | null; position: number; updated_by: string; session_items?: DbItem[]; }
interface DbSession {
  id: string; team_id: string; title: string; starts_at: string | null; venue: string; planned_duration_minutes: number;
  objective: string; notes: string; status: PlannedSession["status"]; created_by: string; updated_by: string;
  started_at?: string | null; completed_at?: string | null;
  created_at: string; updated_at: string; session_blocks?: DbBlock[];
}
interface DbFixture {
  id: string; team_id: string; match_number: string; starts_at: string; home_team: string; away_team: string;
  our_team_colors?: Record<string, string>; our_teams: string[]; result: string; venue: string; organizer: string; tournament: string; created_at: string; updated_at: string;
}
interface DbWarmupItem {
  id: string; routine_id: string; kind: SessionItem["kind"]; exercise_id: string | null; title: string; description: string;
  media_url: string | null; thumbnail_url: string | null; duration_minutes: number; coaching_notes: string; position: number;
}
interface DbWarmupRoutine {
  id: string; team_id: string; name: string; is_default: boolean; meet_minutes_before: number; notes: string;
  created_at: string; updated_at: string; warmup_items?: DbWarmupItem[];
}
interface DbFocusPeriod { id: string; team_id: string; title: string; note: string | null; notes: string | null; starts_on: string; weeks: number; updated_at: string; updated_by: string | null; }
interface DbCollection {
  id: string; team_id: string; name: string; created_by: string; created_at: string; updated_at: string;
  exercise_collection_items?: Array<{ exercise_id: string }>;
}

function mapExercise(row: DbExercise): Exercise {
  return { id: row.id, name: row.name, description: row.description, category: row.category, ageGroups: row.age_groups ?? [], subtopics: row.subtopics ?? [], mediaUrl: row.media_url, mediaKind: row.media_kind,
    thumbnailUrl: row.thumbnail_url, createdBy: row.created_by, createdByName: row.profiles?.full_name ?? "Trenerfellesskapet",
    archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at };
}
function mapSuggestion(row: DbSuggestion): SessionItemSuggestion {
  return { id: row.id, itemId: row.item_id, exerciseId: row.exercise_id, suggestedBy: row.suggested_by, comment: row.comment ?? "",
    createdAt: row.created_at, updatedAt: row.updated_at, exercise: row.exercise ? mapExercise(row.exercise) : null, track: row.track ?? "a" };
}
function mapSession(row: DbSession): PlannedSession {
  return { id: row.id, teamId: row.team_id, title: row.title, startsAt: row.starts_at, venue: row.venue,
    plannedDurationMinutes: row.planned_duration_minutes, objective: row.objective, notes: row.notes, status: row.status,
    startedAt: row.started_at ?? null, completedAt: row.completed_at ?? null,
    createdBy: row.created_by, updatedBy: row.updated_by, createdAt: row.created_at, updatedAt: row.updated_at,
    blocks: (row.session_blocks ?? []).sort((a, b) => a.position - b.position).map((block) => ({
      id: block.id, sessionId: block.session_id, title: block.title, notes: block.notes ?? "", kind: block.kind ?? "sequence", rotationMinutes: block.rotation_minutes ?? null, position: block.position, updatedBy: block.updated_by,
      items: ((block.session_items ?? []) as DbItemRow[]).sort((a, b) => a.position - b.position).map((item) => ({
        id: item.id, blockId: item.block_id, kind: item.kind, exerciseId: item.exercise_id, title: item.title,
        description: item.description, mediaUrl: item.media_url, thumbnailUrl: item.thumbnail_url,
        durationMinutes: item.duration_minutes, coachingNotes: item.coaching_notes,
        assignedCoachIds: item.assigned_coach_ids ?? [], position: item.position, updatedBy: item.updated_by,
        suggestions: (item.session_item_suggestions ?? []).map(mapSuggestion),
        variant: mapVariant(item),
      })),
    })) };
}
function profileFromUser(user: User): Profile {
  const fullName = String(user.user_metadata.full_name ?? user.email?.split("@")[0] ?? "Trener");
  return { id: user.id, email: user.email ?? "", fullName, initials: initials(fullName), color: COACH_AVATAR_SELF };
}
function mapFixture(row: DbFixture): TeamFixture {
  return { id: row.id, teamId: row.team_id, matchNumber: row.match_number, startsAt: row.starts_at, homeTeam: row.home_team,
    awayTeam: row.away_team, ourTeams: row.our_teams ?? [], ourTeamColors: validTeamColors(row.our_team_colors), result: row.result ?? "", venue: row.venue ?? "",
    organizer: row.organizer ?? "", tournament: row.tournament ?? "", createdAt: row.created_at, updatedAt: row.updated_at };
}
function mapWarmupRoutine(row: DbWarmupRoutine): WarmupRoutine {
  return { id: row.id, teamId: row.team_id, name: row.name, isDefault: row.is_default, meetMinutesBefore: row.meet_minutes_before,
    notes: row.notes ?? "", createdAt: row.created_at, updatedAt: row.updated_at,
    items: (row.warmup_items ?? []).sort((a, b) => a.position - b.position).map((item) => ({
      id: item.id, routineId: item.routine_id, kind: item.kind, exerciseId: item.exercise_id, title: item.title,
      description: item.description, mediaUrl: item.media_url, thumbnailUrl: item.thumbnail_url,
      durationMinutes: item.duration_minutes, coachingNotes: item.coaching_notes, position: item.position,
    })) };
}
function mapCollection(row: DbCollection): ExerciseCollection {
  return { id: row.id, teamId: row.team_id, name: row.name, exerciseIds: (row.exercise_collection_items ?? []).map((item) => item.exercise_id),
    createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at };
}
function mapFocusPeriod(row: DbFocusPeriod): FocusPeriod {
  return { id: row.id, teamId: row.team_id, title: row.title, note: row.note ?? "", notes: row.notes ?? "", startsOn: row.starts_on, weeks: row.weeks, updatedAt: row.updated_at, updatedBy: row.updated_by };
}

/**
 * What came of inviting a coach.
 *
 * The seat and the account are two separate writes — the `team_invitations`
 * row goes through RLS from here, the account is created by the one privileged
 * route — so the email failing does not undo the seat. The console reports both
 * halves rather than collapsing them into one success or one failure.
 *
 * `loginLink` is what the undelivered email would have contained, and is set
 * only when the send failed. It matters because `inviteUrl` — the
 * `/invite/<token>` link — is useless to the coach it was just created for:
 * that page asks them to sign in, and an account made by `generateLink` has no
 * password yet. Handing over `loginLink` instead is the whole fallback.
 */
export interface InviteResult { inviteUrl: string; loginLink: string | null; emailed: boolean; emailError: string | null }

/** The same two halves as {@link InviteResult}, for an account that already exists. */
export interface LoginResult { link: string | null; emailed: boolean; emailError: string | null }

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Profile | null>(isSupabaseConfigured ? null : demoUser);
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);
  // Demo mode seeds every array synchronously below, so it starts settled.
  const [workspaceLoaded, setWorkspaceLoaded] = useState(!isSupabaseConfigured);
  const [exercisesLoaded, setExercisesLoaded] = useState(!isSupabaseConfigured);
  const [teams, setTeams] = useState<Team[]>(() => isSupabaseConfigured ? [] : structuredClone(demoTeams));
  const [currentTeamId, setCurrentTeamId] = useState(demoTeams[0].id);
  const [exercises, setExercises] = useState<Exercise[]>(() => isSupabaseConfigured ? [] : structuredClone(demoExercises));
  // Private to the signed-in coach, so this stays empty until `loadPrivateData`
  // fills it.
  const [favoriteExerciseIds, setFavoriteExerciseIds] = useState<string[]>([]);
  const [collections, setCollections] = useState<ExerciseCollection[]>(() => isSupabaseConfigured ? [] : structuredClone(demoCollections));
  const [sessions, setSessions] = useState<PlannedSession[]>(() => isSupabaseConfigured ? [] : structuredClone(demoSessions));
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [fixtures, setFixtures] = useState<TeamFixture[]>(() => isSupabaseConfigured ? [] : structuredClone(demoFixtures));
  const [focusPeriods, setFocusPeriods] = useState<FocusPeriod[]>(() => isSupabaseConfigured ? [] : structuredClone(demoFocusPeriods));
  const [warmupRoutines, setWarmupRoutines] = useState<WarmupRoutine[]>(() => isSupabaseConfigured ? [] : structuredClone(demoWarmupRoutines));
  const [adminTeams, setAdminTeams] = useState<AdminTeam[]>(() => isSupabaseConfigured ? [] : demoAdminTeams());
  const [adminTeamsLoaded, setAdminTeamsLoaded] = useState(!isSupabaseConfigured);
  const [adminSessions, setAdminSessions] = useState<PlannedSession[]>([]);
  const [adminAccounts, setAdminAccounts] = useState<AdminAccount[]>(() => isSupabaseConfigured ? [] : demoAdminAccounts());
  const [adminAccountsLoaded, setAdminAccountsLoaded] = useState(!isSupabaseConfigured);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [notice, setNotice] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const currentTeam = teams.find((team) => team.id === currentTeamId) ?? teams[0] ?? null;
  const selectTeam = useCallback((id: string) => { setCurrentTeamId(id); rememberSelectedTeamId(id); }, []);

  const loadExercises = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("exercises").select("*, profiles:created_by(full_name)").is("archived_at", null).order("created_at", { ascending: false });
    if (!error && data) setExercises((data as unknown as DbExercise[]).map(mapExercise));
  }, [supabase]);

  // The whole workspace as the platform owner sees it. Only a global admin may
  // call the RPC — everyone else is refused by it — so it is fired from
  // `loadPrivateData` behind the profile flag rather than joined into the batch
  // that runs before the flag is known.
  const loadAdminTeams = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_list_teams");
    if (error) setNotice(norwegianServerMessage(error.message, "Lagene kunne ikke lastes."));
    else setAdminTeams(sortAdminTeams(((data ?? []) as AdminTeamRow[]).map(mapAdminTeam)));
    // Settle either way: a page that waits on this to decide what to render
    // would otherwise spin for ever on a failed load.
    setAdminTeamsLoaded(true);
  }, [supabase]);

  const loadAdminAccounts = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_list_accounts");
    if (error) setNotice(norwegianServerMessage(error.message, "Brukerkontoene kunne ikke lastes."));
    else setAdminAccounts(sortAdminAccounts(((data ?? []) as AdminAccountRow[]).map(mapAdminAccount)));
    setAdminAccountsLoaded(true);
  }, [supabase]);

  // Whose `profiles` row has actually been read. A failed read only costs
  // something while this does not yet name the signed-in coach.
  const loadedProfileId = useRef<string | null>(null);
  // Resolves to whether the batch was actually read as `authUser`; a `false`
  // has left the workspace untouched and is the caller's cue to retry.
  const loadPrivateData = useCallback(async (authUser: User): Promise<boolean> => {
    if (!supabase) return true;
    const results = await Promise.all([
      supabase.from("team_memberships").select("team_id, profile_id, role, teams(id, name, logo_url), profiles(id, email, full_name, avatar_url)"),
      supabase.from("sessions").select(SESSION_SELECT).order("updated_at", { ascending: false }),
      supabase.from("team_invitations").select("id, team_id, email, role, token, expires_at, accepted_at").is("accepted_at", null).gt("expires_at", new Date().toISOString()),
      supabase.from("profiles").select("id, email, full_name, is_global_admin, session_digest_email, created_at").eq("id", authUser.id).single(),
      supabase.from("team_fixtures").select("*").order("starts_at"),
      supabase.from("team_focus_periods").select("id, team_id, title, note, notes, starts_on, weeks, updated_at, updated_by"),
      supabase.from("warmup_routines").select("*, warmup_items(*)"),
      supabase.from("exercise_favorites").select("exercise_id"),
      // Embedded rather than a second round trip: a samling is its name and its
      // contents, and there is no view that wants one without the other.
      supabase.from("exercise_collections").select("id, team_id, name, created_by, created_at, updated_at, exercise_collection_items(exercise_id)"),
    ]);
    const [{ data: memberships }, { data: sessionRows }, { data: invitationRows }, { data: profileRow, error: profileError }, { data: fixtureRows }, { data: focusRows }, { data: warmupRows }, { data: favoriteRows }, { data: collectionRows }] = results;
    // supabase-js does not fail a query it has no session for: it sends the
    // publishable key and runs it as `anon`, which every team-scoped policy
    // answers with zero rows and no error. That is what a tab opened on an
    // expired token gets when the refresh fails — a laptop waking before its
    // wifi, the arena network — and taken at face value it says "this coach is
    // on no teams" until a reload. The coach's own `profiles` row is the tell:
    // only they can read it, so a batch without it was not read as them and
    // must not replace anything. The same goes for a batch that lost the
    // network altogether.
    //
    // A coach whose own profile cannot be read has nothing to work with. Say
    // so — but only the first time, when there is nothing to fall back on. Every later load is a
    // refresh of a profile already in hand, which a failure leaves untouched;
    // and refreshes are unprompted (any auth event past the throttle, so every
    // tab refocus), so a notice then reads as "the thing you just did failed"
    // about an action that went through perfectly.
    if (!profileRow || profileRow.id !== authUser.id) {
      if (loadedProfileId.current !== authUser.id) { console.error("[grep] arbeidsområdet kunne ikke leses", profileError); setNotice(WORKSPACE_LOAD_FAILED_MESSAGE); }
      return false;
    }
    loadedProfileId.current = profileRow.id;
    setUser({ id: profileRow.id, email: profileRow.email, fullName: profileRow.full_name, initials: initials(profileRow.full_name), color: COACH_AVATAR_SELF, isGlobalAdmin: profileRow.is_global_admin, sessionDigestEmail: profileRow.session_digest_email !== false, createdAt: profileRow.created_at ?? undefined });
    setNotice((current) => current === WORKSPACE_LOAD_FAILED_MESSAGE ? null : current);
    let memberTeamIds: Set<string> | null = null;
    if (memberships) {
      type MembershipRow = { team_id: string; profile_id: string; role: TeamRole; teams: { id: string; name: string; logo_url: string | null } | null; profiles: { id: string; email: string; full_name: string; avatar_url: string | null } | null };
      const grouped = new Map<string, Team>();
      for (const membership of memberships as unknown as MembershipRow[]) {
        if (!membership.teams) continue;
        const existing = grouped.get(membership.team_id) ?? { id: membership.team_id, name: membership.teams.name, shortName: shortTeamName(membership.teams.name), logoUrl: membership.teams.logo_url, role: "coach" as TeamRole, members: [] };
        if (membership.profile_id === authUser.id) existing.role = membership.role;
        if (membership.profiles && !existing.members.some((member) => member.id === membership.profile_id)) {
          existing.members.push({ id: membership.profiles.id, email: membership.profiles.email, fullName: membership.profiles.full_name, initials: initials(membership.profiles.full_name), color: membership.profile_id === authUser.id ? COACH_AVATAR_SELF : COACH_AVATAR_PEER, teamRole: membership.role });
        }
        grouped.set(membership.team_id, existing);
      }
      const mapped = [...grouped.values()];
      setTeams(mapped);
      const teamIds = mapped.map((team) => team.id);
      memberTeamIds = new Set(teamIds);
      const remembered = readSelectedTeamId();
      setCurrentTeamId((current) => keepSelectedTeamId(current, teamIds, remembered) ?? current);
    }
    if (sessionRows) {
      const { own, others } = partitionSessionsByMembership((sessionRows as unknown as DbSession[]).map(mapSession), memberTeamIds);
      setSessions(own);
      setAdminSessions(others);
    }
    if (invitationRows) setInvitations((invitationRows as unknown as Array<{ id: string; team_id: string; email: string; role: TeamRole; token: string; expires_at: string; accepted_at: string | null }>).map((row) => ({ id: row.id, teamId: row.team_id, email: row.email, role: row.role, token: row.token, expiresAt: row.expires_at, acceptedAt: row.accepted_at })));
    if (fixtureRows) setFixtures((fixtureRows as unknown as DbFixture[]).map(mapFixture));
    if (focusRows) setFocusPeriods((focusRows as unknown as DbFocusPeriod[]).map(mapFocusPeriod));
    if (warmupRows) setWarmupRoutines((warmupRows as unknown as DbWarmupRoutine[]).map(mapWarmupRoutine));
    if (favoriteRows) setFavoriteExerciseIds((favoriteRows as unknown as Array<{ exercise_id: string }>).map((row) => row.exercise_id));
    // A missing table — the migration not yet applied by hand — leaves this
    // null, which reads as "no samlinger" rather than taking the workspace down.
    if (collectionRows) setCollections(sortCollections((collectionRows as unknown as DbCollection[]).map(mapCollection)));
    if (profileRow?.is_global_admin) await Promise.all([loadAdminTeams(), loadAdminAccounts()]);
    else {
      setAdminTeams([]);
      setAdminAccounts([]);
      setAdminTeamsLoaded(true);
      setAdminAccountsLoaded(true);
    }
    // One query of the nine failing on its own — the sessions one, the
    // heaviest, cut off when iOS suspends or resumes the app — used to leave
    // its slice empty and still report success, so nothing ever retried it and
    // the calendar said «Kommende (0)» until the app was restarted. Everything
    // that did arrive is applied above; the batch as a whole reports failure so
    // the caller retries it.
    const failed = workspaceQueryFailures(results);
    if (failed.length) { console.error("[grep] deler av arbeidsområdet kunne ikke leses", failed); return false; }
    return true;
  }, [loadAdminAccounts, loadAdminTeams, supabase]);

  // The workspace one page load already has. `shouldLoadWorkspace` reads it to
  // decide whether an auth event is worth eight more queries; see the comment
  // there for the two events that made it worth tracking.
  const lastWorkspaceLoad = useRef<WorkspaceLoad | null>(null);
  // The load `settleWorkspace` has running, if any. A second auth event skipped
  // while it runs must not settle `workspaceLoaded` early (#30); only the
  // running load's `finally` does, and only while it is still the current one.
  const workspaceLoadInFlight = useRef<{ userId: string } | null>(null);
  const settleWorkspace = useCallback((authUser: User | null) => {
    setAuthLoading(false);
    const decision = workspaceSettle(lastWorkspaceLoad.current, workspaceLoadInFlight.current?.userId ?? null, authUser?.id ?? null, Date.now());
    if (!authUser) { lastWorkspaceLoad.current = null; workspaceLoadInFlight.current = null; loadedProfileId.current = null; setExercises([]); setExercisesLoaded(true); setWorkspaceLoaded(true); return; }
    // `finally`, as below: a failed fetch settles to the empty library.
    void loadExercises().catch(() => undefined).finally(() => setExercisesLoaded(true));
    if (decision === "wait") return;
    if (decision === "settle") { setWorkspaceLoaded(true); return; }
    // Claimed before the load rather than after, so the second of two events
    // arriving while the first is still in flight is skipped too. A load that
    // that fails gives the claim back so the next event retries.
    lastWorkspaceLoad.current = { userId: authUser.id, at: Date.now() };
    const load = { userId: authUser.id };
    workspaceLoadInFlight.current = load;
    // A load that fails, in full or in part, is retried a couple of times
    // before the flag settles, so the screens keep saying «Henter …» rather
    // than showing an empty calendar on one dropped request.
    const loadWithRetries = async (): Promise<boolean> => {
      for (let attempt = 0; ; attempt += 1) {
        const loaded = await loadPrivateData(authUser).catch(() => false);
        if (loaded || workspaceLoadInFlight.current !== load) return loaded;
        const delay = WORKSPACE_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) return false;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (workspaceLoadInFlight.current !== load) return false;
      }
    };
    // `finally`, not `then`: a failed load still settles the workspace, or a
    // waiting page spins for ever on the arena wifi this app is used on.
    void loadWithRetries()
      // Giving the claim back lets the next refocus or `online` event retry.
      .then((loaded) => { if (!loaded && workspaceLoadInFlight.current === load) lastWorkspaceLoad.current = null; })
      .finally(() => {
        // A load overtaken by another coach's, or by signing out, leaves the
        // flag to whoever replaced it.
        if (workspaceLoadInFlight.current !== load) return;
        workspaceLoadInFlight.current = null;
        setWorkspaceLoaded(true);
      });
  }, [loadExercises, loadPrivateData]);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getUser().then(({ data }) => {
      setUser((current) => seedProfile(current, data.user ? profileFromUser(data.user) : null));
      settleWorkspace(data.user ?? null);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!authEventLoadsWorkspace(event, lastWorkspaceLoad.current, session?.user?.id ?? null)) return;
      setUser((current) => seedProfile(current, session?.user ? profileFromUser(session.user) : null));
      settleWorkspace(session?.user ?? null);
    });
    return () => { listener.subscription.unsubscribe(); };
  }, [settleWorkspace, supabase]);

  useEffect(() => {
    const online = () => {
      setSaveState("saved");
      // A workspace that failed to load for want of a network has nothing else
      // to retry it until the tab is refocused.
      if (!supabase || lastWorkspaceLoad.current) return;
      void supabase.auth.getSession().then(({ data }) => { if (data.session && !lastWorkspaceLoad.current) settleWorkspace(data.session.user); });
    };
    const offline = () => setSaveState("offline");
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    return () => { window.removeEventListener("online", online); window.removeEventListener("offline", offline); };
  }, [settleWorkspace, supabase]);

  const persist = useCallback(async (operation: (() => PromiseLike<PersistResult>) | null) => {
    if (!operation) { setSaveState("saved"); return; }
    setSaveState("saving");
    const result = await operation();
    if (result.error) {
      // `norwegianServerMessage` keeps one sentence and throws away the code,
      // the hint and the detail — the three fields that say which failure this
      // actually was. Keep them where whoever is asked "why did it say that?"
      // can read them.
      console.error("[grep] lagringen svarte med en feil", result.error);
      // A lost answer is not a refusal. Rolling the local state back is still
      // right — nobody knows whether the row landed — but the wording must not
      // promise that nothing was saved, because usually something was.
      if (isTransportFailure(result)) { setSaveState("offline"); setNotice(CONNECTION_LOST_MESSAGE); throw new Error(CONNECTION_LOST_MESSAGE); }
      const message = norwegianServerMessage(result.error.message);
      setSaveState("error"); setNotice(message); throw new Error(message);
    }
    setSaveState("saved");
  }, []);

  // Mints an auth link for a coach and mails it, through the one route that
  // holds a secret key — `invite` creates the account, `login` signs an
  // existing one in. Never throws: by the time this runs the seat is already
  // reserved, so a mail failure is reported alongside it rather than taking the
  // whole action down with it.
  const sendAuthLinkEmail = useCallback(async (address: string, teamId: string | null, intent: "invite" | "login"): Promise<{ error: string | null; loginLink: string | null }> => {
    if (!supabase) return { error: "Demomodus — det ble ikke sendt noen e-post.", loginLink: null };
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return { error: "Innloggingen din har utløpt. Logg inn på nytt.", loginLink: null };
      const response = await fetch("/api/admin/auth-link", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, teamId, intent }),
      });
      // Whether the mail went out is the payload's to say, not the status
      // code's: minting the link succeeds even when there is no mailer
      // configured, and that is a supported setup rather than an error. A
      // non-2xx means the link itself could not be made.
      const payload = await response.json().catch(() => ({})) as { error?: string; link?: string; emailed?: boolean; emailError?: string | null };
      if (!response.ok) return { error: payload.error ?? "Lenken kunne ikke lages.", loginLink: payload.link ?? null };
      if (payload.emailed) return { error: null, loginLink: null };
      return { error: payload.emailError ?? "E-posten ble ikke sendt.", loginLink: payload.link ?? null };
    } catch {
      return { error: "E-posten kunne ikke sendes. Sjekk nettforbindelsen.", loginLink: null };
    }
  }, [supabase]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) { setUser(demoUser); setNotice("Demomodus er aktiv — valgfritt passord åpner demoarbeidsområdet."); return; }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(norwegianServerMessage(error.message, "Feil e-postadresse eller passord."));
  }, [supabase]);

  const requestMagicLink = useCallback(async (email: string, next = "/sessions") => {
    if (!supabase) { setUser(demoUser); setNotice("Demomodus — du er logget inn uten e-post."); return; }
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: {
        shouldCreateUser: false,
        emailRedirectTo: magicLinkRedirectUrl(window.location.origin, next),
      },
    });
    if (error && !isUnknownMagicLinkAddressError(error)) throw new Error(norwegianServerMessage(error.message, "Innloggingslenken kunne ikke sendes. Vent litt og prøv igjen."));
  }, [supabase]);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    lastWorkspaceLoad.current = null;
    loadedProfileId.current = null;
    setUser(supabase ? null : demoUser);
    // Øvelsesbanken stays readable signed out, so the hearts would otherwise
    // still be on screen for whoever sits down at the machine next.
    if (supabase) setFavoriteExerciseIds([]);
    // Samlinger are the team's, and the library stays readable signed out, so
    // the rail would otherwise keep offering them to whoever sits down next.
    if (supabase) setCollections([]);
    if (supabase) {
      setAdminTeams([]);
      setAdminSessions([]);
      setAdminAccounts([]);
      setAdminTeamsLoaded(false);
      setAdminAccountsLoaded(false);
    }
  }, [supabase]);

  const addExercise = useCallback(async (input: ExerciseInput) => {
    if (!user) throw new Error("Logg inn for å legge til en øvelse");
    const media = input.mediaUrl ? await resolveExerciseMedia(input.mediaUrl) : { kind: null, thumbnailUrl: null }; const now = new Date().toISOString(); const id = makeUuid();
    const exercise: Exercise = { id, ...input, mediaKind: media.kind, thumbnailUrl: media.thumbnailUrl, createdBy: user.id, createdByName: user.fullName, archivedAt: null, createdAt: now, updatedAt: now };
    setExercises((current) => [exercise, ...current]);
    try {
      await persist(supabase ? () => supabase.from("exercises").insert({ id, name: input.name, description: input.description, category: input.category, age_groups: input.ageGroups, subtopics: input.subtopics, media_url: input.mediaUrl, media_kind: media.kind, thumbnail_url: media.thumbnailUrl, created_by: user.id }) : null);
    } catch (error) {
      setExercises((current) => current.filter((entry) => entry.id !== id));
      throw error;
    }
  }, [persist, supabase, user]);

  // Only the author or a global admin may change a library exercise. Postgres is
  // the boundary (`exercises_edit_owner`), but it enforces the rule by filtering
  // the row out, so a blocked update comes back as a successful no-op — without
  // this guard the optimistic edit would sit there looking saved.
  const updateExercise = useCallback(async (id: string, input: ExerciseInput) => {
    const previous = exercises.find((exercise) => exercise.id === id);
    if (!previous || !canEditExercise(user, previous)) throw new Error(NOT_EXERCISE_OWNER);
    const media = input.mediaUrl ? await resolveExerciseMedia(input.mediaUrl) : { kind: null, thumbnailUrl: null }; const updatedAt = new Date().toISOString();
    setExercises((current) => current.map((exercise) => exercise.id === id ? { ...exercise, ...input, mediaKind: media.kind, thumbnailUrl: media.thumbnailUrl, updatedAt } : exercise));
    try {
      await persist(supabase ? () => supabase.from("exercises").update({ name: input.name, description: input.description, category: input.category, age_groups: input.ageGroups, subtopics: input.subtopics, media_url: input.mediaUrl, media_kind: media.kind, thumbnail_url: media.thumbnailUrl }).eq("id", id) : null);
    } catch (error) {
      setExercises((current) => current.map((exercise) => exercise.id === id ? previous : exercise));
      throw error;
    }
  }, [exercises, persist, supabase, user]);

  const uploadExerciseMedia = useCallback(async (file: File) => {
    const media = validateExerciseMediaUpload(file);
    if (!user) throw new Error("Logg inn for å laste opp et bilde eller en video");
    if (!supabase) throw new Error("Medieopplasting krever et tilkoblet Supabase-prosjekt");
    const path = `${user.id}/${makeUuid()}.${media.extension}`;
    const { error } = await supabase.storage.from("exercise-videos").upload(path, file, { cacheControl: "31536000", contentType: media.contentType, upsert: false });
    if (error) throw new Error(norwegianServerMessage(error.message, "Mediet kunne ikke lastes opp."));
    return supabase.storage.from("exercise-videos").getPublicUrl(path).data.publicUrl;
  }, [supabase, user]);

  const discardExerciseMedia = useCallback(async (publicUrl: string) => {
    if (!supabase || !user) return;
    const marker = "/storage/v1/object/public/exercise-videos/";
    const url = new URL(publicUrl);
    const markerIndex = url.pathname.indexOf(marker);
    if (markerIndex < 0) return;
    const path = decodeURIComponent(url.pathname.slice(markerIndex + marker.length));
    if (!path.startsWith(`${user.id}/`)) return;
    const { error } = await supabase.storage.from("exercise-videos").remove([path]);
    if (error) throw new Error(norwegianServerMessage(error.message, "Mediet kunne ikke fjernes."));
  }, [supabase, user]);

  const archiveExercise = useCallback(async (id: string) => {
    const index = exercises.findIndex((exercise) => exercise.id === id); const previous = exercises[index];
    // The card menu hides Arkiver from everyone but the author and a global admin;
    // this reports the same refusal the way `persist` reports a server one, because
    // RLS would answer an unowned archive with a silent no-op.
    if (!previous || !canEditExercise(user, previous)) { setSaveState("error"); setNotice(NOT_EXERCISE_OWNER); throw new Error(NOT_EXERCISE_OWNER); }
    const archivedAt = new Date().toISOString(); setExercises((current) => current.filter((exercise) => exercise.id !== id));
    try {
      await persist(supabase ? () => supabase.from("exercises").update({ archived_at: archivedAt }).eq("id", id) : null);
    } catch (error) {
      setExercises((current) => current.some((exercise) => exercise.id === id) ? current : [...current.slice(0, index), previous, ...current.slice(index)]);
      throw error;
    }
  }, [exercises, persist, supabase, user]);

  // A heart is the coach's own, not the library's: it is a row in
  // `exercise_favorites` keyed by profile, so favouriting never writes to an
  // exercise another coach owns and nobody else can read the shortlist. The
  // optimistic flip is rolled back on failure like `addExercise` — a filled
  // heart is the only feedback the button gives, so it must not lie.
  const toggleFavoriteExercise = useCallback(async (exerciseId: string) => {
    if (!user) throw new Error("Logg inn for å lagre favoritter");
    const wasFavorite = favoriteExerciseIds.includes(exerciseId);
    const add = (current: string[]) => current.includes(exerciseId) ? current : [...current, exerciseId];
    const remove = (current: string[]) => current.filter((id) => id !== exerciseId);
    setFavoriteExerciseIds(wasFavorite ? remove : add);
    try {
      await persist(supabase ? () => wasFavorite
        ? supabase.from("exercise_favorites").delete().eq("profile_id", user.id).eq("exercise_id", exerciseId)
        : supabase.from("exercise_favorites").insert({ profile_id: user.id, exercise_id: exerciseId }) : null);
    } catch (error) {
      setFavoriteExerciseIds(wasFavorite ? add : remove);
      throw error;
    }
  }, [favoriteExerciseIds, persist, supabase, user]);

  // Samlinger are the other half of the same idea and deliberately not the same
  // table: a heart is private to the coach, a samling belongs to the team, so
  // these write through `is_team_member` and every coach on the team sees the
  // result. All four follow the house pattern — optimistic state, `persist`,
  // roll back on refusal — because a name or a tick that survives a failure is
  // a lie the coach only finds out about on the next load.
  const createCollection = useCallback(async (name: string) => {
    if (!currentTeam) throw new Error("Velg et lag først");
    if (!user) throw new Error("Logg inn for å lage samlinger");
    const teamId = currentTeam.id;
    const trimmed = normalizeCollectionName(name);
    const invalid = collectionNameError(trimmed, collections.filter((entry) => entry.teamId === teamId));
    if (invalid) throw new Error(invalid);
    const id = makeUuid();
    const now = new Date().toISOString();
    setCollections((current) => sortCollections([...current, { id, teamId, name: trimmed, exerciseIds: [], createdBy: user.id, createdAt: now, updatedAt: now }]));
    try {
      await persist(supabase ? () => supabase.from("exercise_collections").insert({ id, team_id: teamId, name: trimmed, created_by: user.id }) : null);
    } catch (error) {
      setCollections((current) => current.filter((entry) => entry.id !== id));
      throw error;
    }
    return id;
  }, [collections, currentTeam, persist, supabase, user]);

  const renameCollection = useCallback(async (id: string, name: string) => {
    const existing = collections.find((entry) => entry.id === id);
    if (!existing) return;
    const trimmed = normalizeCollectionName(name);
    const invalid = collectionNameError(trimmed, collections.filter((entry) => entry.teamId === existing.teamId), id);
    if (invalid) throw new Error(invalid);
    if (trimmed === existing.name) return;
    const previous = collections;
    setCollections((current) => sortCollections(current.map((entry) => entry.id === id ? { ...entry, name: trimmed } : entry)));
    try {
      await persist(supabase ? () => supabase.from("exercise_collections").update({ name: trimmed }).eq("id", id) : null);
    } catch (error) {
      setCollections(previous);
      throw error;
    }
  }, [collections, persist, supabase]);

  // The membership rows go with it: the cascade in 202609170001 is what keeps
  // this one delete rather than two.
  const deleteCollection = useCallback(async (id: string) => {
    const previous = collections;
    setCollections((current) => current.filter((entry) => entry.id !== id));
    try {
      await persist(supabase ? () => supabase.from("exercise_collections").delete().eq("id", id) : null);
    } catch (error) {
      setCollections(previous);
      throw error;
    }
  }, [collections, persist, supabase]);

  // Membership is a set keyed by (samling, øvelse), so an add that races
  // another coach's add is the same row rather than a duplicate-key refusal —
  // hence `ignoreDuplicates` instead of a plain insert.
  const toggleCollectionExercise = useCallback(async (collectionId: string, exerciseId: string) => {
    const collection = collections.find((entry) => entry.id === collectionId);
    if (!collection) return;
    const wasIn = collection.exerciseIds.includes(exerciseId);
    const apply = (inList: boolean) => (current: ExerciseCollection[]) => current.map((entry) => entry.id !== collectionId ? entry : {
      ...entry,
      exerciseIds: inList
        ? entry.exerciseIds.includes(exerciseId) ? entry.exerciseIds : [...entry.exerciseIds, exerciseId]
        : entry.exerciseIds.filter((id) => id !== exerciseId),
    });
    setCollections(apply(!wasIn));
    try {
      await persist(supabase ? () => wasIn
        ? supabase.from("exercise_collection_items").delete().eq("collection_id", collectionId).eq("exercise_id", exerciseId)
        : supabase.from("exercise_collection_items").upsert({ collection_id: collectionId, exercise_id: exerciseId }, { onConflict: "collection_id,exercise_id", ignoreDuplicates: true }) : null);
    } catch (error) {
      setCollections(apply(wasIn));
      throw error;
    }
  }, [collections, persist, supabase]);

  // The morning digest is sent by a scheduled job that reads this column with
  // the secret key, so the toggle is the only thing a coach has over it. The
  // optimistic switch is rolled back on failure: a switch that stays where it
  // was put while the database disagrees is worse than no switch, because the
  // mail keeps arriving and the setting says it should not.
  const setSessionDigestEmail = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error("Logg inn for å endre e-postvarsler");
    const previous = user.sessionDigestEmail !== false;
    setUser((current) => current && { ...current, sessionDigestEmail: enabled });
    try {
      await persist(supabase ? () => supabase.from("profiles").update({ session_digest_email: enabled }).eq("id", user.id) : null);
    } catch (error) {
      setUser((current) => current && { ...current, sessionDigestEmail: previous });
      throw error;
    }
  }, [persist, supabase, user]);

  // The screen name. `full_name` starts as the email local part because the
  // account is created before anyone asks the coach what to call them, and it
  // is what avatars, bylines and the morning letter show — so the rename has to
  // reach the copies the workspace already holds: the profile itself, the
  // coach's row in every team they are on, and the byline on exercises they
  // own. Nothing about signing in changes; the email is still the login.
  const setDisplayName = useCallback(async (name: string) => {
    if (!user) throw new Error("Logg inn for å endre visningsnavnet");
    const fullName = normalizeDisplayName(name);
    const refusal = displayNameError(fullName);
    if (refusal) throw new Error(refusal);
    if (fullName === user.fullName) return;
    const previous = user;
    const rename = <T extends { id: string; fullName: string; initials: string }>(profile: T): T =>
      profile.id === user.id ? { ...profile, fullName, initials: initials(fullName) } : profile;
    setUser((current) => current && { ...current, fullName, initials: initials(fullName) });
    setTeams((current) => current.map((team) => team.members.some((member) => member.id === user.id) ? { ...team, members: team.members.map(rename) } : team));
    setExercises((current) => current.map((exercise) => exercise.createdBy === user.id ? { ...exercise, createdByName: fullName } : exercise));
    try {
      await persist(supabase ? () => supabase.from("profiles").update({ full_name: fullName }).eq("id", user.id) : null);
    } catch (error) {
      setUser((current) => current && { ...current, fullName: previous.fullName, initials: previous.initials });
      setTeams((current) => current.map((team) => ({ ...team, members: team.members.map((member) => member.id === user.id ? { ...member, fullName: previous.fullName, initials: previous.initials } : member) })));
      setExercises((current) => current.map((exercise) => exercise.createdBy === user.id ? { ...exercise, createdByName: previous.fullName } : exercise));
      throw error;
    }
  }, [persist, supabase, user]);

  // Refetches teams, sessions and the rest for the signed-in coach.
  // Anything that changes membership outside the normal mutation path — accepting
  // an invitation, creating a team — must call this, or the workspace stays empty
  // until the next sign-in.
  // The explicit "give me fresh data" path, so it never consults the throttle —
  // but its result is what the next auth event gets to reuse.
  const refreshWorkspace = useCallback(async () => {
    if (!supabase || !user) return;
    lastWorkspaceLoad.current = { userId: user.id, at: Date.now() };
    if (!await loadPrivateData({ id: user.id, email: user.email, user_metadata: { full_name: user.fullName } } as unknown as User)) lastWorkspaceLoad.current = null;
  }, [loadPrivateData, supabase, user]);

  // Onboarding no longer depends on the coach holding an /invite link. The
  // privileged mail route creates their account, and `invitations_read` lets
  // them select the row addressed to their own confirmed email — token
  // included — so the membership can be claimed as soon as the workspace
  // loads. The explicit invite route remains a useful fallback.
  const claimedInvitations = useRef(new Set<string>());
  useEffect(() => {
    if (!supabase || !user || !workspaceLoaded) return;
    const waiting = claimableInvitations(user.email, teams.map((team) => team.id), invitations).filter((invitation) => !claimedInvitations.current.has(invitation.id));
    if (waiting.length === 0) return;
    // Claim before awaiting: `teams` and `invitations` both change underneath
    // this effect while the RPCs are in flight, and a second pass would only
    // fail the single-use check.
    for (const invitation of waiting) claimedInvitations.current.add(invitation.id);
    void (async () => {
      let joined = 0;
      for (const invitation of waiting) {
        const { error } = await supabase.rpc("accept_team_invitation", { invitation_token: invitation.token });
        // "Already used" means the /invite page or another tab got there first,
        // which is still a membership — anything else stays quiet rather than
        // interrupting a coach who never asked for this to happen.
        if (!error || isInvitationAlreadyUsed(error.message)) joined += 1;
      }
      if (joined === 0) return;
      await refreshWorkspace();
      setNotice(joined === 1 ? "Du er nå med på laget du ble invitert til." : "Du er nå med på lagene du ble invitert til.");
    })();
  }, [invitations, refreshWorkspace, supabase, teams, user, workspaceLoaded]);

  // Creating a team no longer joins it: the platform owner hands the team to a
  // trainer, who claims the admin seat from the invitation on first sign-in, and
  // so is the only person the team overview ever lists.
  const createTeam = useCallback(async (name: string, firstAdminEmail?: string) => {
    if (!user) throw new Error("Logg inn for å opprette et lag");
    if (!user.isGlobalAdmin) throw new Error("Du må være systemadministrator for å opprette lag");
    const invitedEmail = firstAdminEmail?.trim().toLowerCase() || null;
    if (supabase) {
      const { data, error } = await supabase.rpc("create_team", { team_name: name, first_admin_email: invitedEmail });
      if (error) throw new Error(norwegianServerMessage(error.message, "Laget kunne ikke opprettes."));
      await refreshWorkspace();
      // The team exists either way; only the email is in doubt, and the console
      // lists the pending invitation with a way to send it again.
      if (invitedEmail) {
        const { error: emailError } = await sendAuthLinkEmail(invitedEmail, String(data), "invite");
        await loadAdminAccounts();
        if (emailError) setNotice(`Laget er opprettet, men invitasjonen til ${invitedEmail} ble ikke sendt: ${emailError}. Send den på nytt fra lagkortet for å få innloggingslenken.`);
      }
      return String(data);
    }
    const id = makeUuid();
    const invitations: TeamInvitation[] = invitedEmail
      ? [{ id: makeUuid(), teamId: id, email: invitedEmail, role: "admin", token: makeUuid(), expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), acceptedAt: null }]
      : [];
    setAdminTeams((current) => sortAdminTeams([...current, { id, name, shortName: shortTeamName(name), logoUrl: null, members: [], invitations }]));
    return id;
  }, [loadAdminAccounts, refreshWorkspace, sendAuthLinkEmail, supabase, user]);

  // Upload, repoint the team row, then drop the file the team no longer uses.
  // The path starts with the team id because the storage policy reads that
  // folder to decide whether the caller administers this team. `null` clears
  // the logo. Any leftover object is a stale file in a public bucket, never a
  // broken logo, so cleanup failures stay quiet.
  const saveTeamLogo = useCallback(async (file: File | null) => {
    if (!currentTeam) throw new Error("Velg et lag før du endrer klubblogoen");
    if (currentTeam.role !== "admin") throw new Error("Bare en lagadministrator kan endre klubblogoen");
    const teamId = currentTeam.id; const previousUrl = currentTeam.logoUrl;
    let logoUrl: string | null = null;
    if (file) {
      const logo = validateTeamLogoUpload(file);
      if (!supabase) logoUrl = URL.createObjectURL(file);
      else {
        const path = `${teamId}/${makeUuid()}.${logo.extension}`;
        const { error } = await supabase.storage.from(TEAM_LOGO_BUCKET).upload(path, file, { cacheControl: "31536000", contentType: logo.contentType, upsert: false });
        if (error) throw new Error(norwegianServerMessage(error.message, "Klubblogoen kunne ikke lastes opp."));
        logoUrl = supabase.storage.from(TEAM_LOGO_BUCKET).getPublicUrl(path).data.publicUrl;
      }
    }
    setTeams((current) => current.map((team) => team.id === teamId ? { ...team, logoUrl } : team));
    try {
      await persist(supabase ? () => supabase.from("teams").update({ logo_url: logoUrl }).eq("id", teamId) : null);
    } catch (error) {
      setTeams((current) => current.map((team) => team.id === teamId ? { ...team, logoUrl: previousUrl } : team));
      if (supabase && logoUrl) await removeTeamLogo(supabase, teamId, logoUrl).catch(() => undefined);
      throw error;
    }
    if (supabase && previousUrl) await removeTeamLogo(supabase, teamId, previousUrl).catch(() => undefined);
    else if (!supabase && previousUrl?.startsWith("blob:")) URL.revokeObjectURL(previousUrl);
  }, [currentTeam, persist, supabase]);

  // Membership is administered only from the console, so these take the team
  // explicitly rather than leaning on `currentTeam` — the global admin is not a
  // member of the teams they hand out. 202609020021 is what makes them the only
  // writers: it narrowed the membership and invitation policies to
  // `is_global_admin()`. `adminTeams` is updated optimistically like every other
  // mutation, and a team that is also one of *their* teams is resynced so /team
  // agrees.
  const patchAdminTeam = useCallback((teamId: string, patch: (team: AdminTeam) => AdminTeam) => {
    setAdminTeams((current) => current.map((team) => team.id === teamId ? patch(team) : team));
  }, []);

  const syncOwnTeams = useCallback(async (teamId: string) => {
    if (teams.some((team) => team.id === teamId)) await refreshWorkspace();
  }, [refreshWorkspace, teams]);

  const renameTeam = useCallback(async (teamId: string, name: string) => {
    const trimmed = name.trim();
    if (trimmed.length < 3) throw new Error("Lagnavnet er for kort");
    const previous = adminTeams.find((team) => team.id === teamId);
    patchAdminTeam(teamId, (team) => ({ ...team, name: trimmed, shortName: shortTeamName(trimmed) }));
    try {
      await persist(supabase ? () => supabase.from("teams").update({ name: trimmed }).eq("id", teamId) : null);
    } catch (error) {
      if (previous) patchAdminTeam(teamId, () => previous);
      throw error;
    }
    setAdminTeams((current) => sortAdminTeams(current));
    await syncOwnTeams(teamId);
  }, [adminTeams, patchAdminTeam, persist, supabase, syncOwnTeams]);

  const deleteTeam = useCallback(async (teamId: string) => {
    const previous = adminTeams;
    setAdminTeams((current) => current.filter((team) => team.id !== teamId));
    try {
      await persist(supabase ? () => supabase.from("teams").delete().eq("id", teamId) : null);
    } catch (error) {
      setAdminTeams(previous);
      throw error;
    }
    setAdminSessions((current) => current.filter((session) => session.teamId !== teamId));
    setAdminAccounts((current) => current.map((account) => ({
      ...account,
      memberships: account.memberships.filter((membership) => membership.teamId !== teamId),
    })));
    await syncOwnTeams(teamId);
  }, [adminTeams, persist, supabase, syncOwnTeams]);

  const adminInviteMember = useCallback(async (teamId: string, email: string, role: TeamRole): Promise<InviteResult> => {
    if (!user) throw new Error("Logg inn for å invitere en trener");
    const id = makeUuid(); const token = makeUuid(); const address = email.trim().toLowerCase();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const invitation: TeamInvitation = { id, teamId, email: address, role, token, expiresAt, acceptedAt: null };
    patchAdminTeam(teamId, (team) => ({ ...team, invitations: [...team.invitations, invitation] }));
    try {
      await persist(supabase ? () => supabase.from("team_invitations").insert({ id, token, team_id: teamId, email: address, role, invited_by: user.id, expires_at: expiresAt }) : null);
    } catch (error) {
      patchAdminTeam(teamId, (team) => ({ ...team, invitations: team.invitations.filter((entry) => entry.id !== id) }));
      throw error;
    }
    if (!supabase) setInvitations((current) => [...current, invitation]);
    await syncOwnTeams(teamId);
    const { error: emailError, loginLink } = await sendAuthLinkEmail(address, teamId, "invite");
    if (user.isGlobalAdmin) await loadAdminAccounts();
    return { inviteUrl: invitationUrl(window.location.origin, token), loginLink, emailed: emailError === null, emailError };
  }, [loadAdminAccounts, patchAdminTeam, persist, sendAuthLinkEmail, syncOwnTeams, supabase, user]);

  // The seat already exists; this only mints a fresh link and mails it again,
  // for an invitation that expired or an email that never arrived.
  const adminResendInvitation = useCallback(async (teamId: string, invitationId: string): Promise<InviteResult> => {
    const team = adminTeams.find((entry) => entry.id === teamId);
    const invitation = team?.invitations.find((entry) => entry.id === invitationId) ?? invitations.find((entry) => entry.id === invitationId && entry.teamId === teamId);
    if (!invitation) throw new Error("Invitasjonen ble ikke funnet");
    const { error: emailError, loginLink } = await sendAuthLinkEmail(invitation.email, teamId, "invite");
    return { inviteUrl: invitation.token ? invitationUrl(window.location.origin, invitation.token) : "", loginLink, emailed: emailError === null, emailError };
  }, [adminTeams, invitations, sendAuthLinkEmail]);

  // The administrator's answer to "I cannot get in": mint another one-time
  // login link without changing the coach's existing sessions.
  const adminSendLoginLink = useCallback(async (email: string): Promise<LoginResult> => {
    const { error: emailError, loginLink } = await sendAuthLinkEmail(email, null, "login");
    return { link: loginLink, emailed: emailError === null, emailError };
  }, [sendAuthLinkEmail]);

  const adminRevokeInvitation = useCallback(async (teamId: string, invitationId: string) => {
    const previous = adminTeams.find((team) => team.id === teamId);
    patchAdminTeam(teamId, (team) => ({ ...team, invitations: team.invitations.filter((entry) => entry.id !== invitationId) }));
    try {
      await persist(supabase ? () => supabase.from("team_invitations").delete().eq("id", invitationId) : null);
    } catch (error) {
      if (previous) patchAdminTeam(teamId, () => previous);
      throw error;
    }
    setInvitations((current) => current.filter((invitation) => invitation.id !== invitationId));
    await syncOwnTeams(teamId);
  }, [adminTeams, patchAdminTeam, persist, supabase, syncOwnTeams]);

  const adminSetMemberRole = useCallback(async (teamId: string, profileId: string, role: TeamRole) => {
    const previous = adminTeams.find((team) => team.id === teamId);
    patchAdminTeam(teamId, (team) => ({ ...team, members: team.members.map((member) => member.id === profileId ? { ...member, teamRole: role } : member) }));
    try {
      await persist(supabase ? () => supabase.from("team_memberships").update({ role }).eq("team_id", teamId).eq("profile_id", profileId) : null);
    } catch (error) {
      if (previous) patchAdminTeam(teamId, () => previous);
      throw error;
    }
    setAdminAccounts((current) => current.map((account) => account.id === profileId ? {
      ...account,
      memberships: account.memberships.map((membership) => membership.teamId === teamId ? { ...membership, teamRole: role } : membership),
    } : account));
    await syncOwnTeams(teamId);
  }, [adminTeams, patchAdminTeam, persist, supabase, syncOwnTeams]);

  // An account is created from the dashboard, so `full_name` starts as the email
  // local part and the administrator who onboards a coach is the one looking at
  // it. `admin_set_display_name` re-checks `is_global_admin` in the database and
  // writes that one column: the table-wide column grant means a policy would
  // have handed over the coach's personal digest opt-out as well.
  const adminSetDisplayName = useCallback(async (profileId: string, name: string) => {
    const fullName = normalizeDisplayName(name);
    const refusal = displayNameError(fullName);
    if (refusal) throw new Error(refusal);
    const previousTeams = adminTeams;
    const previousAccounts = adminAccounts;
    const rename = <T extends { id: string; fullName: string; initials: string }>(profile: T): T =>
      profile.id === profileId ? { ...profile, fullName, initials: initials(fullName) } : profile;
    setAdminTeams((current) => sortAdminTeams(current.map((team) => ({ ...team, members: team.members.map(rename) }))));
    setAdminAccounts((current) => sortAdminAccounts(current.map(rename)));
    try {
      await persist(supabase ? () => supabase.rpc("admin_set_display_name", { profile_id: profileId, display_name: fullName }) : null);
    } catch (error) {
      setAdminTeams(previousTeams);
      setAdminAccounts(previousAccounts);
      throw error;
    }
    // The renamed coach may be the administrator themselves, or sit on one of
    // their own teams, where the old name is still in the sidebar and on bylines.
    if (profileId === user?.id || teams.some((team) => team.members.some((member) => member.id === profileId))) await refreshWorkspace();
  }, [adminAccounts, adminTeams, persist, refreshWorkspace, supabase, teams, user]);

  const adminRemoveMember = useCallback(async (teamId: string, profileId: string) => {
    const previous = adminTeams.find((team) => team.id === teamId);
    patchAdminTeam(teamId, (team) => ({ ...team, members: team.members.filter((member) => member.id !== profileId) }));
    try {
      await persist(supabase ? () => supabase.from("team_memberships").delete().eq("team_id", teamId).eq("profile_id", profileId) : null);
    } catch (error) {
      if (previous) patchAdminTeam(teamId, () => previous);
      throw error;
    }
    setAdminAccounts((current) => current.map((account) => account.id === profileId ? {
      ...account,
      memberships: account.memberships.filter((membership) => membership.teamId !== teamId),
    } : account));
    // Removing themselves takes the team out of their own switcher, so this one
    // has to resync even though the row is gone from `adminTeams` already.
    if (profileId === user?.id) await refreshWorkspace();
    else await syncOwnTeams(teamId);
  }, [adminTeams, patchAdminTeam, persist, refreshWorkspace, supabase, syncOwnTeams, user]);

  const deleteAccountPermanently = useCallback(async (profileId: string, confirmationEmail: string) => {
    if (!user?.isGlobalAdmin) throw new Error("Bare en systemadministrator kan slette en konto permanent.");
    if (profileId === user.id) throw new Error("Du kan ikke slette din egen systemadministratorkonto.");

    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error("Innloggingen din har utløpt. Logg inn på nytt.");
      const response = await fetch("/api/admin/accounts", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ profileId, confirmationEmail }),
      });
      const payload = await response.json().catch((): { error?: string } => ({}));
      if (!response.ok) throw new Error(payload.error ?? "Kontoen kunne ikke slettes permanent.");
    }

    setAdminAccounts((current) => current.filter((account) => account.id !== profileId));
    setAdminTeams((current) => current.map((team) => ({
      ...team,
      members: team.members.filter((member) => member.id !== profileId),
    })));
    setNotice("Kontoen er slettet permanent. Historisk innhold vises nå med «Slettet bruker».");
  }, [supabase, user]);

  // Mail, not data: nothing optimistic to show or roll back, so the dialog
  // waits for the answer and keeps the text when it fails.
  const sendSupportMessage = useCallback(async (message: string, page: string) => {
    if (!supabase) throw new Error("Demomodus sender ingen meldinger. Logg inn i Grep for å kontakte support.");
    const { data } = await supabase.auth.getSession();
    if (!data.session?.access_token) throw new Error("Innloggingen din har utløpt. Logg inn på nytt.");
    const response = await fetch("/api/support", {
      method: "POST",
      headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message, page }),
    });
    const payload = await response.json().catch((): { error?: string } => ({}));
    if (!response.ok) throw new Error(payload.error ?? "Meldingen kunne ikke sendes.");
  }, [supabase]);

  // The schedule is re-published during the season, so an import is an upsert
  // on the match number rather than an append: a moved kick-off corrects the
  // match already on the calendar. A row the local state already knows keeps
  // its id, which is what makes the upsert land on the same row as the unique
  // (team, match number) index does.
  const importFixtures = useCallback(async (input: TeamFixtureInput[]) => {
    if (!currentTeam) throw new Error("Velg et lag først");
    const known = new Map(fixtures.filter((fixture) => fixture.teamId === currentTeam.id).map((fixture) => [fixture.matchNumber, fixture]));
    const now = new Date().toISOString();
    let added = 0; let updated = 0;
    const imported = input.map((entry) => {
      const existing = known.get(entry.matchNumber);
      if (existing) updated += 1; else added += 1;
      return { ...entry, ourTeamColors: validTeamColors(entry.ourTeamColors ?? existing?.ourTeamColors), id: existing?.id ?? makeUuid(), teamId: currentTeam.id, createdAt: existing?.createdAt ?? now, updatedAt: now };
    });
    const importedNumbers = new Set(imported.map((fixture) => fixture.matchNumber));
    const rows = imported.map((fixture) => ({ id: fixture.id, team_id: fixture.teamId, match_number: fixture.matchNumber, starts_at: fixture.startsAt,
      home_team: fixture.homeTeam, away_team: fixture.awayTeam, our_teams: fixture.ourTeams, our_team_colors: fixture.ourTeamColors, result: fixture.result,
      venue: fixture.venue, organizer: fixture.organizer, tournament: fixture.tournament }));
    await persist(supabase ? () => supabase.from("team_fixtures").upsert(rows, { onConflict: "team_id,match_number" }) : null);
    // A failed import leaves the calendar intact.
    setFixtures((current) => [...current.filter((fixture) => fixture.teamId !== currentTeam.id || !importedNumbers.has(fixture.matchNumber)), ...imported].sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
    setNotice(`${added} ${added === 1 ? "kamp" : "kamper"} lagt til${updated ? `, ${updated} oppdatert` : ""}.`);
    return { added, updated };
  }, [currentTeam, fixtures, persist, supabase]);

  // Only a team admin may delete, and Postgres enforces that by filtering the
  // row out rather than failing, so the removal is rolled back when the row is
  // still there afterwards.
  const removeFixture = useCallback(async (fixtureId: string) => {
    let removed: TeamFixture | undefined;
    setFixtures((current) => { removed = current.find((fixture) => fixture.id === fixtureId); return current.filter((fixture) => fixture.id !== fixtureId); });
    try {
      await persist(supabase ? () => supabase.from("team_fixtures").delete().eq("id", fixtureId) : null);
    } catch (error) {
      if (removed) setFixtures((current) => current.some((fixture) => fixture.id === fixtureId) ? current : [...current, removed as TeamFixture].sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
      throw error;
    }
  }, [persist, supabase]);

  // The routine is created the first time a coach edits it, not when the team
  // is made: a team that never opens the warm-up never gets an empty row, and
  // the match modal can render "ingen oppvarming ennå" from nothing.
  const ensureWarmupRoutine = useCallback(async () => {
    if (!currentTeam || !user) throw new Error("Velg et lag først");
    const existing = warmupRoutines.find((routine) => routine.teamId === currentTeam.id && routine.isDefault);
    if (existing) return existing.id;
    const id = makeUuid(); const now = new Date().toISOString();
    const routine: WarmupRoutine = { id, teamId: currentTeam.id, name: "Kampoppvarming", isDefault: true, meetMinutesBefore: 60, notes: "", items: [], createdAt: now, updatedAt: now };
    setWarmupRoutines((current) => [...current, routine]);
    try {
      await persist(supabase ? () => supabase.from("warmup_routines").insert({ id, team_id: currentTeam.id, name: routine.name, is_default: true, meet_minutes_before: 60, created_by: user.id, updated_by: user.id }) : null);
    } catch (error) {
      setWarmupRoutines((current) => current.filter((entry) => entry.id !== id));
      throw error;
    }
    return id;
  }, [currentTeam, persist, supabase, user, warmupRoutines]);

  const patchRoutine = useCallback((routineId: string, change: (routine: WarmupRoutine) => WarmupRoutine) => {
    setWarmupRoutines((current) => current.map((routine) => routine.id === routineId ? change(routine) : routine));
  }, []);

  const updateWarmupRoutine = useCallback(async (routineId: string, patch: WarmupRoutinePatch) => {
    patchRoutine(routineId, (routine) => ({ ...routine, ...patch, updatedAt: new Date().toISOString() }));
    const row = { ...(patch.name !== undefined && { name: patch.name }), ...(patch.meetMinutesBefore !== undefined && { meet_minutes_before: patch.meetMinutesBefore }), ...(patch.notes !== undefined && { notes: patch.notes }), updated_by: user?.id };
    await persist(supabase ? () => supabase.from("warmup_routines").update(row).eq("id", routineId) : null);
  }, [patchRoutine, persist, supabase, user]);

  const dropWarmupItem = useCallback((routineId: string, itemId: string) => {
    patchRoutine(routineId, (routine) => ({ ...routine, items: routine.items.filter((item) => item.id !== itemId) }));
  }, [patchRoutine]);

  const addWarmupItem = useCallback(async (routineId: string, item: WarmupItem, exerciseId: string | null) => {
    patchRoutine(routineId, (routine) => ({ ...routine, items: [...routine.items, item] }));
    try {
      await persist(supabase ? () => supabase.from("warmup_items").insert({ id: item.id, routine_id: routineId, kind: item.kind, exercise_id: exerciseId,
        title: item.title, description: item.description, media_url: item.mediaUrl, thumbnail_url: item.thumbnailUrl,
        duration_minutes: item.durationMinutes, position: item.position, updated_by: user?.id }) : null);
    } catch (error) {
      dropWarmupItem(routineId, item.id);
      throw error;
    }
  }, [dropWarmupItem, patchRoutine, persist, supabase, user]);

  // A warm-up activity copies the exercise the same way a session item does, so
  // the routine keeps reading the way it did the day it was put together.
  const addWarmupExercise = useCallback(async (routineId: string, exercise: Exercise) => {
    const items = warmupRoutines.find((routine) => routine.id === routineId)?.items ?? [];
    await addWarmupItem(routineId, { id: makeUuid(), routineId, kind: "exercise", exerciseId: exercise.id, title: exercise.name,
      description: exercise.description, mediaUrl: exercise.mediaUrl, thumbnailUrl: exercise.thumbnailUrl,
      durationMinutes: 5, coachingNotes: "", position: nextPosition(items) }, exercise.id);
  }, [addWarmupItem, warmupRoutines]);

  const addCustomWarmupItem = useCallback(async (routineId: string) => {
    const items = warmupRoutines.find((routine) => routine.id === routineId)?.items ?? [];
    await addWarmupItem(routineId, { id: makeUuid(), routineId, kind: "custom", exerciseId: null, title: "Ny aktivitet",
      description: "", mediaUrl: null, thumbnailUrl: null, durationMinutes: 5, coachingNotes: "", position: nextPosition(items) }, null);
  }, [addWarmupItem, warmupRoutines]);

  const updateWarmupItem = useCallback(async (routineId: string, itemId: string, patch: WarmupItemPatch) => {
    patchRoutine(routineId, (routine) => ({ ...routine, items: routine.items.map((item) => item.id === itemId ? { ...item, ...patch } : item) }));
    const row = { ...(patch.title !== undefined && { title: patch.title }), ...(patch.description !== undefined && { description: patch.description }), ...(patch.durationMinutes !== undefined && { duration_minutes: patch.durationMinutes }), ...(patch.coachingNotes !== undefined && { coaching_notes: patch.coachingNotes }), updated_by: user?.id };
    await persist(supabase ? () => supabase.from("warmup_items").update(row).eq("id", itemId) : null);
  }, [patchRoutine, persist, supabase, user]);

  const deleteWarmupItem = useCallback(async (routineId: string, itemId: string) => {
    dropWarmupItem(routineId, itemId);
    await persist(supabase ? () => supabase.from("warmup_items").delete().eq("id", itemId) : null);
  }, [dropWarmupItem, persist, supabase]);

  const reorderWarmupItems = useCallback(async (routineId: string, orderedIds: string[]) => {
    patchRoutine(routineId, (routine) => ({ ...routine, items: orderedIds.flatMap((id, position) => { const item = routine.items.find((entry) => entry.id === id); return item ? [{ ...item, position }] : []; }) }));
    await persist(supabase ? () => supabase.rpc("reorder_warmup_items", { target_routine_id: routineId, ordered_item_ids: orderedIds }) : null);
  }, [patchRoutine, persist, supabase]);

  const clearFixtures = useCallback(async () => {
    if (!currentTeam) return;
    const removed = fixtures.filter((fixture) => fixture.teamId === currentTeam.id);
    setFixtures((current) => current.filter((fixture) => fixture.teamId !== currentTeam.id));
    try {
      await persist(supabase ? () => supabase.from("team_fixtures").delete().eq("team_id", currentTeam.id) : null);
    } catch (error) {
      setFixtures((current) => [...current, ...removed.filter((fixture) => !current.some((entry) => entry.id === fixture.id))].sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
      throw error;
    }
  }, [currentTeam, fixtures, persist, supabase]);

  // A focus belongs to the whole coaching team, so there is nothing to merge on
  // a clash: the last coach to save wins, and the next `loadPrivateData` hands
  // everyone the same text. Every write is optimistic and rolled back like
  // `toggleFavoriteExercise` — the bar on screen is the only confirmation the
  // coach gets, so it must not survive a failed save. Overlaps are refused
  // here before they reach the exclusion constraint, so the coach is told which
  // focus is in the way rather than getting the database's wording.
  const cleanFocusInput = useCallback((input: FocusPeriodInput, teamId: string, id?: string) => {
    const title = input.title.trim().slice(0, FOCUS_TITLE_MAX_LENGTH);
    if (!title) throw new Error("Gi fokuset et navn.");
    const weeks = Math.round(input.weeks);
    if (!(weeks >= 1 && weeks <= FOCUS_MAX_WEEKS)) throw new Error(`Et fokus varer fra 1 til ${FOCUS_MAX_WEEKS} uker.`);
    const startsOn = mondayOf(input.startsOn);
    const clash = overlappingFocus(focusPeriods, { id, teamId, startsOn, weeks });
    if (clash) throw new Error(`Overlapper med «${clash.title}».`);
    return { title, note: input.note.trim().slice(0, FOCUS_NOTE_MAX_LENGTH), notes: noteLines(input.notes).join("\n").slice(0, FOCUS_NOTES_MAX_LENGTH), startsOn, weeks };
  }, [focusPeriods]);

  const createFocusPeriod = useCallback(async (input: FocusPeriodInput) => {
    if (!currentTeam) throw new Error("Velg et lag først");
    const teamId = currentTeam.id;
    const clean = cleanFocusInput(input, teamId);
    const id = makeUuid();
    setFocusPeriods((current) => [...current, { id, teamId, ...clean, updatedAt: new Date().toISOString(), updatedBy: user?.id ?? null }]);
    try {
      await persist(supabase ? () => supabase.from("team_focus_periods").insert({ id, team_id: teamId, title: clean.title, note: clean.note, notes: clean.notes, starts_on: clean.startsOn, weeks: clean.weeks, updated_by: user?.id ?? null }) : null);
    } catch (error) {
      setFocusPeriods((current) => current.filter((entry) => entry.id !== id));
      throw error;
    }
    return id;
  }, [cleanFocusInput, currentTeam, persist, supabase, user]);

  const updateFocusPeriod = useCallback(async (id: string, input: FocusPeriodInput) => {
    const existing = focusPeriods.find((entry) => entry.id === id);
    if (!existing) return;
    const clean = cleanFocusInput(input, existing.teamId, id);
    setFocusPeriods((current) => current.map((entry) => entry.id === id ? { ...entry, ...clean, updatedAt: new Date().toISOString(), updatedBy: user?.id ?? null } : entry));
    try {
      await persist(supabase ? () => supabase.from("team_focus_periods").update({ title: clean.title, note: clean.note, notes: clean.notes, starts_on: clean.startsOn, weeks: clean.weeks, updated_by: user?.id ?? null }).eq("id", id) : null);
    } catch (error) {
      setFocusPeriods((current) => current.map((entry) => entry.id === id ? existing : entry));
      throw error;
    }
  }, [cleanFocusInput, focusPeriods, persist, supabase, user]);

  const deleteFocusPeriod = useCallback(async (id: string) => {
    const existing = focusPeriods.find((entry) => entry.id === id);
    if (!existing) return;
    setFocusPeriods((current) => current.filter((entry) => entry.id !== id));
    try {
      await persist(supabase ? () => supabase.from("team_focus_periods").delete().eq("id", id) : null);
    } catch (error) {
      setFocusPeriods((current) => current.some((entry) => entry.id === id) ? current : [...current, existing]);
      throw error;
    }
  }, [focusPeriods, persist, supabase]);

  const createSession = useCallback(async (startsAt?: string) => {
    if (!currentTeam || !user) throw new Error("Velg et lag først"); const id = makeUuid(); const now = new Date().toISOString();
    const session: PlannedSession = { id, teamId: currentTeam.id, title: startsAt ? autoSessionTitle(startsAt) : UNTITLED_SESSION_TITLE, startsAt: startsAt ?? null, venue: "", plannedDurationMinutes: 90, objective: "", notes: "", status: "draft", blocks: [], createdBy: user.id, updatedBy: user.id, createdAt: now, updatedAt: now };
    setSessions((current) => [session, ...current]);
    // A plan the database never got would sit in the calendar until the next
    // load, and every block added to it would be refused on the foreign key.
    try {
      await persist(supabase ? () => supabase.from("sessions").insert({ id, team_id: currentTeam.id, title: session.title, starts_at: session.startsAt, planned_duration_minutes: 90, created_by: user.id, updated_by: user.id }) : null);
    } catch (error) {
      setSessions((current) => current.filter((entry) => entry.id !== id));
      throw error;
    }
    return id;
  }, [currentTeam, persist, supabase, user]);

  const updateSession = useCallback(async (id: string, patch: SessionPatch) => {
    const now = new Date().toISOString(); setSessions((current) => current.map((session) => session.id === id ? { ...session, ...patch, updatedBy: user?.id ?? session.updatedBy, updatedAt: now } : session));
    const row = { ...(patch.title !== undefined && { title: patch.title }), ...(patch.startsAt !== undefined && { starts_at: patch.startsAt }), ...(patch.venue !== undefined && { venue: patch.venue }), ...(patch.plannedDurationMinutes !== undefined && { planned_duration_minutes: patch.plannedDurationMinutes }), ...(patch.objective !== undefined && { objective: patch.objective }), ...(patch.notes !== undefined && { notes: patch.notes }), updated_by: user?.id };
    await persist(supabase ? () => supabase.from("sessions").update(row).eq("id", id) : null);
  }, [persist, supabase, user]);

  // The DB refuses to delete a session that is in progress, so the optimistic
  // removal is rolled back when the delete does not land.
  const deleteSession = useCallback(async (id: string) => {
    let removed: PlannedSession | undefined;
    setSessions((current) => { removed = current.find((session) => session.id === id); return current.filter((session) => session.id !== id); });
    try {
      await persist(supabase ? () => supabase.from("sessions").delete().eq("id", id) : null);
    } catch (error) {
      if (removed) setSessions((current) => current.some((session) => session.id === id) ? current : [...current, removed as PlannedSession]);
      throw error;
    }
  }, [persist, supabase]);
  // `publish_session` re-checks the plan, and can disagree with the client: a
  // date picked a moment before Publiser may not have landed yet. The builder
  // disables the button once the status reads published, so a refusal left
  // standing would strand the coach on «Publisert» with no way to retry.
  const publishSession = useCallback(async (id: string) => {
    let previous: PlannedSession | undefined;
    setSessions((current) => current.map((session) => { if (session.id !== id) return session; previous = session; return { ...session, status: "published", updatedAt: new Date().toISOString() }; }));
    try {
      await persist(supabase ? () => supabase.rpc("publish_session", { target_session_id: id }) : null);
    } catch (error) {
      if (previous) { const { status, updatedAt } = previous; setSessions((current) => current.map((session) => session.id === id ? { ...session, status, updatedAt } : session)); }
      throw error;
    }
  }, [persist, supabase]);

  // One way to start (decision 12): no attendance, no groups. Like the other
  // lifecycle RPCs the state changes only once the server has answered, so a
  // refusal never reads as a started workout.
  const startWorkout = useCallback(async (id: string) => {
    if (!user) return;
    const startedAt = new Date().toISOString();
    await persist(supabase ? async () => {
      const result = await supabase.rpc("start_session", { target_session_id: id });
      if (result.error?.code === "PGRST202") {
        return { ...result, error: { message: "Databaseoppdateringen for å starte økter mangler. Kjør Supabase-migreringen 202611230001, og prøv på nytt." } };
      }
      return result;
    } : null);
    setSessions((current) => current.map((session) => session.id === id ? { ...session, status: "in_progress", startedAt, completedAt: null, updatedBy: user.id, updatedAt: startedAt } : session));
  }, [persist, supabase, user]);

  const undoWorkoutStart = useCallback(async (id: string) => {
    if (!user) return;
    const updatedAt = new Date().toISOString();
    await persist(supabase ? async () => {
      const result = await supabase.rpc("undo_session_start", { target_session_id: id });
      if (result.error?.code === "PGRST202") {
        return { ...result, error: { message: "Databaseoppdateringen for å angre øktstart mangler. Kjør Supabase-migrering 014, og prøv på nytt." } };
      }
      return result;
    } : null);
    setSessions((current) => current.map((session) => session.id === id ? { ...session, status: "published", startedAt: null, updatedBy: user.id, updatedAt } : session));
  }, [persist, supabase, user]);

  const finishWorkout = useCallback(async (id: string) => {
    if (!user) return;
    const completedAt = new Date().toISOString();
    await persist(supabase ? async () => {
      const result = await supabase.rpc("finish_session", { target_session_id: id });
      if (result.error?.code === "PGRST202") {
        return { ...result, error: { message: "Databaseoppdateringen for å avslutte økter mangler. Kjør Supabase-migrering 009 og 010, og prøv på nytt." } };
      }
      return result;
    } : null);
    setSessions((current) => current.map((session) => session.id === id ? { ...session, status: "completed", completedAt, updatedBy: user.id, updatedAt: completedAt } : session));
  }, [persist, supabase, user]);

  // The inverse of finishing, one state further back than `undoWorkoutStart`:
  // the plan unlocks and is ready to start again. The row only leaves the Past tab once it is given a
  // date that has not been and gone — `reopenedSessionTab` is what the confirm
  // dialog reads to say so.
  const reopenSession = useCallback(async (id: string) => {
    if (!user) return;
    const updatedAt = new Date().toISOString();
    await persist(supabase ? async () => {
      const result = await supabase.rpc("reopen_session", { target_session_id: id });
      if (result.error?.code === "PGRST202") {
        return { ...result, error: { message: "Databaseoppdateringen for å gjenåpne økter mangler. Kjør Supabase-migrering 032, og prøv på nytt." } };
      }
      return result;
    } : null);
    setSessions((current) => current.map((session) => session.id === id ? { ...session, status: "published", startedAt: null, completedAt: null, updatedBy: user.id, updatedAt } : session));
  }, [persist, supabase, user]);

  // Copying is the one session mutation that is not optimistic: `copy_session`
  // writes the plan, its blocks and its activities in one transaction and mints
  // their ids, so there is nothing to show until it answers. The new draft is
  // then read back on its own rather than through `loadPrivateData` — every
  // other row in the workspace is already current.
  const copySession = useCallback(async (sourceId: string, input: SessionCopyInput) => {
    const source = sessions.find((session) => session.id === sourceId);
    if (!source) throw new Error("Økten ble ikke funnet");
    const userId = user?.id ?? demoUser.id;
    if (!supabase) {
      const copy = buildSessionCopy(source, { id: makeUuid(), title: input.title, startsAt: input.startsAt, userId, makeId: makeUuid });
      setSessions((current) => [copy, ...current]);
      await persist(null);
      return copy.id;
    }
    let copyId = "";
    await persist(async () => {
      const result = await supabase.rpc("copy_session", { source_session_id: sourceId, new_title: input.title, new_starts_at: input.startsAt });
      if (result.error?.code === "PGRST202") {
        return { ...result, error: { message: "Databaseoppdateringen for å kopiere økter mangler. Kjør Supabase-migrering 032, og prøv på nytt." } };
      }
      if (!result.error && result.data) copyId = String(result.data);
      return result;
    });
    // `persist` throws on an error, so a missing id here means the RPC answered
    // without one — there is nothing to navigate to.
    if (!copyId) throw new Error("Kopien kunne ikke lages.");
    const { data } = await supabase.from("sessions").select(SESSION_SELECT).eq("id", copyId).single();
    if (data) setSessions((current) => [mapSession(data as unknown as DbSession), ...current]);
    // The copy exists either way, so a failed read is not an error — the plan
    // it opens on arrives with the next workspace load.
    else setNotice("Kopien ble laget, men kunne ikke lastes. Oppdater siden hvis den mangler.");
    return copyId;
  }, [persist, sessions, supabase, user]);

  const dropBlock = useCallback((sessionId: string, blockId: string) => setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.filter((block) => block.id !== blockId) } : session)), []);
  const dropItem = useCallback((sessionId: string, blockId: string, itemId: string) => setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.map((block) => block.id === blockId ? { ...block, items: block.items.filter((item) => item.id !== itemId) } : block) } : session)), []);

  const addBlock = useCallback(async (sessionId: string, title: string, kind: SessionBlockKind = "sequence") => {
    const id = makeUuid(); const session = sessions.find((entry) => entry.id === sessionId); const position = nextPosition(session?.blocks ?? []);
    // A rotation only exists on a stations block, and the database refuses the
    // row unless the two agree — see `session_blocks_rotation_requires_stations`.
    const rotationMinutes = kind === "stations" ? DEFAULT_ROTATION_MINUTES : null;
    const block: SessionBlock = { id, sessionId, title, notes: "", kind, rotationMinutes, position, items: [], updatedBy: user?.id ?? demoUser.id };
    setSessions((current) => current.map((entry) => entry.id === sessionId ? { ...entry, blocks: [...entry.blocks, block] } : entry));
    try {
      await persist(supabase ? () => supabase.from("session_blocks").insert({ id, session_id: sessionId, title, kind, rotation_minutes: rotationMinutes, position, updated_by: user?.id }) : null);
    } catch (error) {
      dropBlock(sessionId, id);
      throw error;
    }
    return id;
  }, [dropBlock, persist, sessions, supabase, user]);

  const updateBlock = useCallback(async (sessionId: string, blockId: string, patch: BlockPatch) => {
    // `blocks_sync_station_durations` writes the new rotation onto every station
    // in the block; mirroring it here keeps the optimistic state — and demo
    // mode, where no trigger runs — saying the same thing the database will.
    setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.map((block) => block.id === blockId ? { ...block, ...patch, updatedBy: user?.id ?? block.updatedBy, items: block.kind === "stations" && patch.rotationMinutes != null ? block.items.map((item) => ({ ...item, durationMinutes: patch.rotationMinutes! })) : block.items } : block) } : session));
    const row = { ...(patch.title !== undefined && { title: patch.title }), ...(patch.notes !== undefined && { notes: patch.notes }), ...(patch.rotationMinutes !== undefined && { rotation_minutes: patch.rotationMinutes }), updated_by: user?.id };
    await persist(supabase ? () => supabase.from("session_blocks").update(row).eq("id", blockId) : null);
  }, [persist, supabase, user]);
  const deleteBlock = useCallback(async (sessionId: string, blockId: string) => { dropBlock(sessionId, blockId); await persist(supabase ? () => supabase.from("session_blocks").delete().eq("id", blockId) : null); }, [dropBlock, persist, supabase]);
  const reorderBlocks = useCallback(async (sessionId: string, orderedIds: string[]) => { setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: orderedIds.flatMap((id, position) => { const block = session.blocks.find((entry) => entry.id === id); return block ? [{ ...block, position }] : []; }) } : session)); await persist(supabase ? () => supabase.rpc("reorder_session_blocks", { target_session_id: sessionId, ordered_block_ids: orderedIds }) : null); }, [persist, supabase]);

  const addExerciseItem = useCallback(async (sessionId: string, blockId: string, exercise: Exercise) => {
    const id = makeUuid(); const block = sessions.find((session) => session.id === sessionId)?.blocks.find((entry) => entry.id === blockId); const position = nextPosition(block?.items ?? []);
    // A station lasts one rotation, whatever the default activity length is —
    // `items_sync_station_duration` would overwrite anything else anyway.
    const durationMinutes = block && block.kind === "stations" ? stationRotation(block) : DEFAULT_ITEM_MINUTES;
    const item: SessionItem = { id, blockId, kind: "exercise", exerciseId: exercise.id, title: exercise.name, description: exercise.description, mediaUrl: exercise.mediaUrl, thumbnailUrl: exercise.thumbnailUrl, durationMinutes, coachingNotes: "", assignedCoachIds: [], position, updatedBy: user?.id ?? demoUser.id };
    setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.map((entry) => entry.id === blockId ? { ...entry, items: [...entry.items, item] } : entry) } : session));
    try {
      await persist(supabase ? () => supabase.from("session_items").insert({ id, block_id: blockId, kind: item.kind, exercise_id: exercise.id, title: item.title, description: item.description, media_url: item.mediaUrl, thumbnail_url: item.thumbnailUrl, duration_minutes: durationMinutes, position, updated_by: user?.id }) : null);
    } catch (error) {
      dropItem(sessionId, blockId, id);
      throw error;
    }
  }, [dropItem, persist, sessions, supabase, user]);

  const addCustomItem = useCallback(async (sessionId: string, blockId: string) => {
    const id = makeUuid(); const block = sessions.find((session) => session.id === sessionId)?.blocks.find((entry) => entry.id === blockId); const position = nextPosition(block?.items ?? []);
    const durationMinutes = block && block.kind === "stations" ? stationRotation(block) : DEFAULT_ITEM_MINUTES;
    const item: SessionItem = { id, blockId, kind: "custom", exerciseId: null, title: "Ny aktivitet", description: "", mediaUrl: null, thumbnailUrl: null, durationMinutes, coachingNotes: "", assignedCoachIds: [], position, updatedBy: user?.id ?? demoUser.id };
    setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.map((entry) => entry.id === blockId ? { ...entry, items: [...entry.items, item] } : entry) } : session));
    try {
      await persist(supabase ? () => supabase.from("session_items").insert({ id, block_id: blockId, kind: "custom", title: item.title, duration_minutes: durationMinutes, position, updated_by: user?.id }) : null);
    } catch (error) {
      dropItem(sessionId, blockId, id);
      throw error;
    }
  }, [dropItem, persist, sessions, supabase, user]);

  const updateItem = useCallback(async (sessionId: string, blockId: string, itemId: string, patch: ItemPatch) => { setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.map((block) => block.id === blockId ? { ...block, items: block.items.map((item) => item.id === itemId ? { ...item, ...patch, updatedBy: user?.id ?? item.updatedBy } : item) } : block) } : session)); const row = { ...(patch.title !== undefined && { title: patch.title }), ...(patch.description !== undefined && { description: patch.description }), ...(patch.durationMinutes !== undefined && { duration_minutes: patch.durationMinutes }), ...(patch.coachingNotes !== undefined && { coaching_notes: patch.coachingNotes }), ...(patch.assignedCoachIds !== undefined && { assigned_coach_ids: patch.assignedCoachIds }), updated_by: user?.id }; await persist(supabase ? () => supabase.from("session_items").update(row).eq("id", itemId) : null); }, [persist, supabase, user]);
  const deleteItem = useCallback(async (sessionId: string, blockId: string, itemId: string) => { dropItem(sessionId, blockId, itemId); await persist(supabase ? () => supabase.from("session_items").delete().eq("id", itemId) : null); }, [dropItem, persist, supabase]);
  const reorderItems = useCallback(async (sessionId: string, blockId: string, orderedIds: string[]) => { setSessions((current) => current.map((session) => session.id === sessionId ? { ...session, blocks: session.blocks.map((block) => block.id === blockId ? { ...block, items: orderedIds.flatMap((id, position) => { const item = block.items.find((entry) => entry.id === id); return item ? [{ ...item, position }] : []; }) } : block) } : session)); await persist(supabase ? () => supabase.rpc("reorder_block_items", { target_block_id: blockId, ordered_item_ids: orderedIds }) : null); }, [persist, supabase]);

  // Suggestions live on their activity, so each mutation rewrites one item's list.
  const setItemSuggestions = useCallback((sessionId: string, itemId: string, next: (current: SessionItemSuggestion[]) => SessionItemSuggestion[]) => {
    setSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, blocks: session.blocks.map((block) => block.items.some((item) => item.id === itemId) ? { ...block, items: block.items.map((item) => item.id === itemId ? { ...item, suggestions: next(item.suggestions ?? []) } : item) } : block) }));
  }, []);
  const findItem = useCallback((sessionId: string, itemId: string) => sessions.find((session) => session.id === sessionId)?.blocks.flatMap((block) => block.items).find((item) => item.id === itemId) ?? null, [sessions]);
  const findSuggestion = useCallback((sessionId: string, suggestionId: string) => {
    for (const block of sessions.find((session) => session.id === sessionId)?.blocks ?? []) {
      for (const item of block.items) {
        const suggestion = item.suggestions?.find((entry) => entry.id === suggestionId);
        if (suggestion) return { item, suggestion };
      }
    }
    return null;
  }, [sessions]);

  // The B-spor is part of the activity row, so this is an ordinary update —
  // rolled back when it is refused, since a B-spor left on screen reads as saved.
  const saveItemVariant = useCallback(async (sessionId: string, itemId: string, variant: SessionItemVariant | null) => {
    const before = sessions.find((session) => session.id === sessionId)?.blocks.flatMap((block) => block.items).find((item) => item.id === itemId);
    const previous = before?.variant ?? null;
    const previousSuggestions = before?.suggestions;
    // Removing the B-spor takes its suggestions with it, as `drop_variant_suggestions` does.
    const apply = (next: SessionItemVariant | null, suggestions = previousSuggestions) => setSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, blocks: session.blocks.map((block) => block.items.some((item) => item.id === itemId) ? { ...block, items: block.items.map((item) => item.id === itemId ? { ...item, variant: next, suggestions, updatedBy: user?.id ?? item.updatedBy } : item) } : block) }));
    apply(variant, variant ? previousSuggestions : previousSuggestions?.filter((entry) => suggestionTrack(entry) !== "b"));
    try {
      await persist(supabase ? () => supabase.from("session_items").update({ ...variantColumns(variant), updated_by: user?.id }).eq("id", itemId) : null);
    } catch (error) {
      apply(previous);
      throw error;
    }
  }, [persist, sessions, supabase, user]);

  // A stikkord still waiting to save is flushed when its row unmounts — which
  // removing the B-spor does — through a callback from the render before. The
  // ref is the plan as committed, so that flush finds no B-spor and does nothing.
  const committedSessions = useRef(sessions);
  useLayoutEffect(() => { committedSessions.current = sessions; }, [sessions]);
  const updateItemVariant = useCallback(async (sessionId: string, itemId: string, patch: VariantPatch) => {
    const before = committedSessions.current.find((session) => session.id === sessionId)?.blocks.flatMap((block) => block.items).find((item) => item.id === itemId);
    if (!before?.variant) return;
    const previous = before.variant;
    const undo = Object.fromEntries(Object.keys(patch).map((key) => [key, previous[key as keyof SessionItemVariant]])) as VariantPatch;
    const previousSuggestions = before.suggestions;
    const apply = (change: VariantPatch, suggestions = previousSuggestions) => setSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, blocks: session.blocks.map((block) => block.items.some((item) => item.id === itemId) ? { ...block, items: block.items.map((item) => item.id === itemId && item.variant ? { ...item, variant: { ...item.variant, ...change }, suggestions, updatedBy: user?.id ?? item.updatedBy } : item) } : block) }));
    // A swapped-in exercise answers the suggestions naming it, on either path,
    // as `drop_answered_suggestions` deletes them.
    apply(patch, patch.exerciseId ? previousSuggestions?.filter((entry) => entry.exerciseId !== patch.exerciseId) : previousSuggestions);
    try {
      await persist(supabase ? () => supabase.from("session_items").update({ ...variantPatchColumns(patch), updated_by: user?.id }).eq("id", itemId) : null);
    } catch (error) {
      apply(undo);
      throw error;
    }
  }, [persist, supabase, user]);

  const suggestAlternative = useCallback(async (sessionId: string, itemId: string, exercise: Exercise, comment: string, track: VariantTrack = "a") => {
    const item = findItem(sessionId, itemId);
    if (!item) throw new Error("Aktiviteten ble ikke funnet");
    const refusal = suggestionError(item, exercise.id, track);
    if (refusal) { setNotice(refusal); throw new Error(refusal); }
    const userId = user?.id ?? demoUser.id;
    const previous = item.suggestions ?? [];
    const own = ownSuggestion(item, userId, track);
    const text = normalizeSuggestionComment(comment);
    const now = new Date().toISOString();
    const next: SessionItemSuggestion = { id: own?.id ?? makeUuid(), itemId, exerciseId: exercise.id, suggestedBy: userId, comment: text, createdAt: own?.createdAt ?? now, updatedAt: now, exercise, track };
    setItemSuggestions(sessionId, itemId, (current) => upsertSuggestion(current, next));
    try {
      // The coach's own row is edited in place — the grant covers only the
      // exercise and the comment — and a first one is inserted with the id
      // already on screen, so «Trekk tilbake» finds it before any reload. An
      // edit that matched nothing (a colleague dismissed it meanwhile) is
      // inserted afresh rather than reported as saved.
      await persist(supabase ? async () => {
        if (own) {
          const updated = await supabase.from("session_item_suggestions").update({ exercise_id: exercise.id, comment: text }).eq("id", own.id).select("id");
          if (updated.error || (updated.data?.length ?? 0) > 0) return updated;
        }
        // `track` is sent only for B: an A suggestion is the column's default.
        return supabase.from("session_item_suggestions").insert({ id: next.id, item_id: itemId, exercise_id: exercise.id, suggested_by: userId, comment: text, ...(track === "b" && { track }) });
      } : null);
    } catch (error) {
      setItemSuggestions(sessionId, itemId, () => previous);
      throw error;
    }
  }, [findItem, persist, setItemSuggestions, supabase, user]);

  // Like the lifecycle RPCs, the swap is shown only once the server has made
  // it: it rewrites the activity, and a refusal must not read as swapped.
  const acceptSuggestion = useCallback(async (sessionId: string, suggestionId: string) => {
    const found = findSuggestion(sessionId, suggestionId);
    if (!found) throw new Error("Forslaget ble ikke funnet");
    const exercise = exercises.find((entry) => entry.id === found.suggestion.exerciseId) ?? found.suggestion.exercise;
    if (!exercise) { setNotice("Øvelsen ble ikke funnet"); throw new Error("Øvelsen ble ikke funnet"); }
    const userId = user?.id ?? demoUser.id;
    await persist(supabase ? () => supabase.rpc("accept_item_suggestion", { target_suggestion_id: suggestionId }) : null);
    setSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, blocks: session.blocks.map((block) => block.id !== found.item.blockId ? block : { ...block, items: block.items.map((item) => item.id === found.item.id ? acceptedItem(item, found.suggestion, exercise, userId) : item) }) }));
  }, [exercises, findSuggestion, persist, supabase, user]);

  const dismissSuggestion = useCallback(async (sessionId: string, suggestionId: string) => {
    const found = findSuggestion(sessionId, suggestionId);
    if (!found) return;
    const previous = found.item.suggestions ?? [];
    setItemSuggestions(sessionId, found.item.id, (current) => current.filter((entry) => entry.id !== suggestionId));
    try {
      await persist(supabase ? () => supabase.from("session_item_suggestions").delete().eq("id", suggestionId) : null);
    } catch (error) {
      setItemSuggestions(sessionId, found.item.id, () => previous);
      throw error;
    }
  }, [findSuggestion, persist, setItemSuggestions, supabase]);

  const reloadSession = useCallback(async (id: string) => { if (!supabase) return; const { data } = await supabase.from("sessions").select(SESSION_SELECT).eq("id", id).single(); if (data) setSessions((current) => current.map((session) => session.id === id ? mapSession(data as unknown as DbSession) : session)); }, [supabase]);

  // The library wins over the copy a session or warm-up item took when it was
  // added, so an edit in Øvelsesbanken shows on every card linking to that
  // exercise. Resolved on the way out only: mutations below keep reading and
  // writing the stored rows in `sessions`/`warmupRoutines`.
  const exerciseLibrary = useMemo(() => indexExercises(exercises), [exercises]);
  const resolvedSessions = useMemo(() => resolveAll(sessions, (session) => resolveSessionDisplay(session, exerciseLibrary)), [sessions, exerciseLibrary]);
  const resolvedAdminSessions = useMemo(() => resolveAll(adminSessions, (session) => resolveSessionDisplay(session, exerciseLibrary)), [adminSessions, exerciseLibrary]);
  const resolvedWarmupRoutines = useMemo(() => resolveAll(warmupRoutines, (routine) => resolveWarmupRoutineDisplay(routine, exerciseLibrary)), [warmupRoutines, exerciseLibrary]);

  const value = useMemo<GrepContextValue>(() => ({ user, authLoading, workspaceLoaded, exercisesLoaded, isDemoMode: !supabase, teams, currentTeam, exercises, favoriteExerciseIds, collections, sessions: resolvedSessions, invitations, fixtures, focusPeriods, warmupRoutines: resolvedWarmupRoutines, saveState, notice, sidebarCollapsed, setSidebarCollapsed, setCurrentTeamId: selectTeam, clearNotice: () => setNotice(null), signIn, requestMagicLink, signOut, addExercise, updateExercise, uploadExerciseMedia, discardExerciseMedia, archiveExercise, toggleFavoriteExercise, createCollection, renameCollection, deleteCollection, toggleCollectionExercise, setSessionDigestEmail, setDisplayName, createTeam, saveTeamLogo, refreshWorkspace, adminTeams, adminTeamsLoaded, adminSessions: resolvedAdminSessions, adminAccounts, adminAccountsLoaded, renameTeam, deleteTeam, adminInviteMember, adminResendInvitation, adminSendLoginLink, adminRevokeInvitation, adminSetMemberRole, adminSetDisplayName, adminRemoveMember, deleteAccountPermanently, sendSupportMessage, importFixtures, removeFixture, clearFixtures, createFocusPeriod, updateFocusPeriod, deleteFocusPeriod, ensureWarmupRoutine, updateWarmupRoutine, addWarmupExercise, addCustomWarmupItem, updateWarmupItem, deleteWarmupItem, reorderWarmupItems, createSession, updateSession, deleteSession, publishSession, startWorkout, undoWorkoutStart, finishWorkout, reopenSession, copySession, addBlock, updateBlock, deleteBlock, reorderBlocks, addExerciseItem, addCustomItem, updateItem, deleteItem, reorderItems, suggestAlternative, saveItemVariant, updateItemVariant, acceptSuggestion, dismissSuggestion, reloadSession }), [user, authLoading, workspaceLoaded, exercisesLoaded, supabase, teams, currentTeam, exercises, favoriteExerciseIds, collections, resolvedSessions, invitations, fixtures, focusPeriods, resolvedWarmupRoutines, saveState, notice, sidebarCollapsed, selectTeam, signIn, requestMagicLink, signOut, addExercise, updateExercise, uploadExerciseMedia, discardExerciseMedia, archiveExercise, toggleFavoriteExercise, createCollection, renameCollection, deleteCollection, toggleCollectionExercise, setSessionDigestEmail, setDisplayName, createTeam, saveTeamLogo, refreshWorkspace, adminTeams, adminTeamsLoaded, resolvedAdminSessions, adminAccounts, adminAccountsLoaded, renameTeam, deleteTeam, adminInviteMember, adminResendInvitation, adminSendLoginLink, adminRevokeInvitation, adminSetMemberRole, adminSetDisplayName, adminRemoveMember, deleteAccountPermanently, sendSupportMessage, importFixtures, removeFixture, clearFixtures, createFocusPeriod, updateFocusPeriod, deleteFocusPeriod, ensureWarmupRoutine, updateWarmupRoutine, addWarmupExercise, addCustomWarmupItem, updateWarmupItem, deleteWarmupItem, reorderWarmupItems, createSession, updateSession, deleteSession, publishSession, startWorkout, undoWorkoutStart, finishWorkout, reopenSession, copySession, addBlock, updateBlock, deleteBlock, reorderBlocks, addExerciseItem, addCustomItem, updateItem, deleteItem, reorderItems, suggestAlternative, saveItemVariant, updateItemVariant, acceptSuggestion, dismissSuggestion, reloadSession]);

  return <GrepContext.Provider value={value}>{children}</GrepContext.Provider>;
}

export function useGrep() {
  const context = useContext(GrepContext);
  if (!context) throw new Error("useGrep must be used inside AppProvider");
  return context;
}

export { demoProfiles };
