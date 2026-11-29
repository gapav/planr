export type TeamRole = "admin" | "coach";
export type SessionStatus = "draft" | "published" | "in_progress" | "completed";
export type SessionTab = "drafts" | "upcoming" | "past";
export type SessionItemKind = "exercise" | "custom";
/**
 * `link` is a page Grep cannot show — an Instagram reel, a TikTok, a club's
 * drill page — so it is offered as a link to open rather than drawn.
 */
export type ExerciseMediaKind = "image" | "youtube" | "vimeo" | "video" | "link";
export const EXERCISE_CATEGORIES = ["Forsvar", "Angrep", "Skuddferdigheter", "Målvakt", "Fysisk", "Leker"] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];
/** Stable keys, not labels — the UI renders them as "6-9 år". */
export const EXERCISE_AGE_GROUPS = ["6-9", "10-12", "13-15"] as const;
export type ExerciseAgeGroup = (typeof EXERCISE_AGE_GROUPS)[number];
/**
 * Undertema: the second level under each topic, and the single source of the
 * list (decision 4). The keys are stable and qualified by topic — "Teknikk" is
 * `forsvar.teknikk`, `angrep.ballbehandling` and `malvakt.teknikk` — and the
 * label is only what the UI shows, so renaming one keeps its key (decision 6). `short` is the library card's label (decision 5): the topic chip
 * sits right beside it there, so «Angrep · 1 mot 1» says what «Angrepsspill
 * 1 mot 1» repeats. Everywhere else — the filter rail, the detail view — keeps
 * `label`. `exercises_subtopics_check` (202611120001) holds the same keys, so
 * adding or renaming one is a migration as well as an edit here; a label or
 * short label is not. There is no third level.
 */
export const EXERCISE_SUBTOPICS = {
  Forsvar: [
    { key: "forsvar.teknikk", label: "Teknikk", short: "Teknikk" },
    { key: "forsvar.1-mot-1", label: "Forsvarsspill 1 mot 1", short: "1 mot 1" },
    { key: "forsvar.sma-grupper", label: "Forsvarsspill i små grupper", short: "Små grupper" },
  ],
  Angrep: [
    { key: "angrep.ballbehandling", label: "Teknikk", short: "Teknikk" },
    { key: "angrep.kast-og-mottak", label: "Kast og mottak", short: "Kast og mottak" },
    { key: "angrep.finter", label: "Finter", short: "Finter" },
    { key: "angrep.1-mot-1", label: "Angrepsspill 1 mot 1", short: "1 mot 1" },
    { key: "angrep.sma-grupper", label: "Angrepsspill i små grupper", short: "Små grupper" },
  ],
  Skuddferdigheter: [
    { key: "skudd.gulvet", label: "Skudd fra gulvet", short: "Fra gulvet" },
    { key: "skudd.lufta", label: "Skudd fra lufta", short: "Fra lufta" },
    { key: "skudd.posisjon", label: "Posisjonsspesifikke skudd", short: "Posisjonsspesifikke" },
  ],
  Målvakt: [
    { key: "malvakt.teknikk", label: "Teknikk", short: "Teknikk" },
    { key: "malvakt.motorikk", label: "Motorikk og koordinasjon", short: "Motorikk" },
    { key: "malvakt.fysisk", label: "Fysiske forutsetninger", short: "Fysikk" },
  ],
  Fysisk: [
    { key: "fysisk.koordinasjon", label: "Koordinasjon og balanse", short: "Koordinasjon" },
    { key: "fysisk.hurtighet", label: "Hurtighet og spenst", short: "Hurtighet" },
    { key: "fysisk.styrke", label: "Styrke", short: "Styrke" },
    { key: "fysisk.utholdenhet", label: "Utholdenhet", short: "Utholdenhet" },
    { key: "fysisk.skadeforebygging", label: "Skadeforebygging", short: "Skadeforebygging" },
  ],
  Leker: [
    { key: "leker.oppvarming", label: "Oppvarmingsleker", short: "Oppvarming" },
    { key: "leker.smalagsspill", label: "Ballspill", short: "Ballspill" },
  ],
} as const satisfies Record<ExerciseCategory, readonly { key: string; label: string; short: string }[]>;
export type ExerciseSubtopic = (typeof EXERCISE_SUBTOPICS)[ExerciseCategory][number]["key"];
/** Every key, in topic order then list order — the canonical order of a stored or linked list. */
export const EXERCISE_SUBTOPIC_KEYS: readonly ExerciseSubtopic[] = EXERCISE_CATEGORIES.flatMap((category) => EXERCISE_SUBTOPICS[category].map((entry) => entry.key));
export type SaveState = "saved" | "saving" | "offline" | "error";
/**
 * How a bolk is run. A `sequence` block is the activities one after the other;
 * a `stations` block runs them all at once, the team split into as many groups
 * as there are stations, rotating between them.
 */
export type SessionBlockKind = "sequence" | "stations";
/** The rotation a new stations block proposes, and the grid its stepper moves on. */
export const DEFAULT_ROTATION_MINUTES = 6;
/** Fewer than two stations is not a station block; it is one activity. */
export const MIN_STATIONS = 2;

/**
 * `sessionDigestEmail` is the coach's own opt-out for the morning "dagens økt"
 * mail, and is only ever loaded for the signed-in user — a team-mate's
 * preference is none of their business, so the members read off a membership
 * carry it as `undefined`.
 */
export interface Profile { id: string; email: string; fullName: string; initials: string; color: string; isGlobalAdmin?: boolean; sessionDigestEmail?: boolean; teamRole?: TeamRole; /** When the account was created; only the signed-in user's own profile carries it. */ createdAt?: string; }
export interface Team { id: string; name: string; shortName: string; logoUrl: string | null; role: TeamRole; members: Profile[]; }
/**
 * `ageGroups` is empty when the author did not state one; that reads as "suits
 * every age". `subtopics` is empty when untagged, which reads the other way: the
 * exercise shows under its topic but under none of its subtopics. Subtopics only
 * ever come from the exercise's own `category`.
 */
export interface Exercise {
  id: string; name: string; description: string; category: ExerciseCategory; ageGroups: ExerciseAgeGroup[];
  subtopics: ExerciseSubtopic[];
  mediaUrl: string | null; mediaKind: ExerciseMediaKind | null;
  thumbnailUrl: string | null; createdBy: string; createdByName: string; archivedAt: string | null;
  createdAt: string; updatedAt: string;
}
export type ExerciseInput = Pick<Exercise, "name" | "description" | "category" | "ageGroups" | "subtopics" | "mediaUrl">;

/** A samling name is a label, not a note — "Oktober 2026 fokus", not a plan. */
export const COLLECTION_NAME_MAX_LENGTH = 60;
/**
 * A named shortlist of library exercises, belonging to the team rather than to
 * the coach who started it. Favoritter (`favoriteExerciseIds`) is the private
 * counterpart and stays separate on purpose: a heart is one coach's taste,
 * a samling is what the staff is working on together.
 *
 * `exerciseIds` is a set, not a list — there is no order, because a samling is
 * a filter over the library and the moment it carries one it starts competing
 * with a session. An archived exercise keeps its place; the library query is
 * what filters it out.
 */
export interface ExerciseCollection {
  id: string; teamId: string; name: string; exerciseIds: string[];
  createdBy: string; createdAt: string; updatedAt: string;
}
/**
 * One activity in a block. `title`, `description`, `mediaUrl` and `thumbnailUrl`
 * are copied from the exercise at insert time, but the library is what a card
 * renders: `resolveSessionDisplay` overlays the current exercise, and the stored
 * copy only surfaces for custom items and for exercises since archived or
 * deleted. `durationMinutes`, `coachingNotes` and `assignedCoachIds` belong to
 * the plan alone.
 *
 * `assignedCoachIds` are the coaches who run this activity — empty when the
 * whole coaching team does, which is the common case, and more than one when a
 * station needs a pair. A database trigger keeps additions to members of the
 * session's own team; the list can still name a coach who has since left, so
 * resolve it against the team's current coaches rather than trusting it.
 */
export interface SessionItem {
  id: string; blockId: string; kind: SessionItemKind; exerciseId: string | null; title: string;
  description: string; mediaUrl: string | null; thumbnailUrl: string | null; durationMinutes: number;
  coachingNotes: string; assignedCoachIds: string[]; position: number; updatedBy: string;
  /**
   * «Foreslå alternativ»: other exercises coaches on the team propose for this
   * slot, one per coach (decision 14). Absent and empty read the same. They are
   * the plan's conversation, not the plan, so a copy never carries them.
   */
  suggestions?: SessionItemSuggestion[];
  /**
   * The B-spor (decision 16): a second exercise run in the same slot, for the
   * part of the team on the other level. The activity's own exercise is the
   * A-spor. Absent and null read the same — one path. Minutes are the
   * activity's, shared by both paths; coaches are not — `assignedCoachIds` is
   * the A-spor's, and the B-spor has its own.
   */
  variant?: SessionItemVariant | null;
}
/**
 * The B-spor's own fields. Like the activity, it copies the exercise's display
 * data when picked and the library wins on screen; `exerciseId` is null once
 * the exercise has been deleted, and the copy is what is left.
 */
export interface SessionItemVariant {
  exerciseId: string | null; title: string; description: string; mediaUrl: string | null; thumbnailUrl: string | null;
  coachingNotes: string; assignedCoachIds: string[];
}
/** `session_item_suggestions.comment` is checked `char_length(comment) <= 200`. */
export const SUGGESTION_COMMENT_MAX_LENGTH = 200;
/**
 * A coach's proposal to swap an activity's exercise for another. The row holds
 * only the exercise id; the card shows the library's exercise, and `exercise`
 * is the copy read with the suggestion — the one a card falls back to once the
 * exercise has been archived and drops out of the library.
 */
export interface SessionItemSuggestion {
  id: string; itemId: string; exerciseId: string; suggestedBy: string; comment: string;
  createdAt: string; updatedAt: string; exercise: Exercise | null;
  /**
   * The path it is for on an A/B-spor (decision 16): "a" is the activity's own
   * exercise, "b" the B-spor. Absent reads as "a" — every suggestion made
   * before A/B-spor existed.
   */
  track?: "a" | "b";
}
/**
 * One part of the plan. `items` are activities run in order — unless `kind` is
 * `"stations"`, in which case they are stations run in parallel and
 * `rotationMinutes` is how long the team spends at each one. A database trigger
 * mirrors that rotation onto every station's `durationMinutes`, so summing the
 * items is the block's duration either way.
 */
export interface SessionBlock {
  id: string; sessionId: string; title: string; notes: string; kind: SessionBlockKind;
  rotationMinutes: number | null; position: number; items: SessionItem[]; updatedBy: string;
}
export interface PlannedSession {
  id: string; teamId: string; title: string; startsAt: string | null; venue: string;
  plannedDurationMinutes: number; objective: string; notes: string; status: SessionStatus;
  startedAt?: string | null; completedAt?: string | null;
  blocks: SessionBlock[]; createdBy: string; updatedBy: string; createdAt: string; updatedAt: string;
}
export interface Collaborator extends Profile { activeBlockId: string | null; }
export interface TeamInvitation { id: string; teamId: string; email: string; role: TeamRole; token: string | null; expiresAt: string; acceptedAt: string | null; }
export interface AdminTeamMember extends Profile { teamRole: TeamRole; }
/** A team as the platform owner sees it: every member and pending invitation, membership or not. */
export interface AdminTeam { id: string; name: string; shortName: string; logoUrl: string | null; members: AdminTeamMember[]; invitations: TeamInvitation[]; }
export interface AdminAccountMembership { teamId: string; teamName: string; teamRole: TeamRole; }
/** An active Auth identity in the global account directory. Deleted profile tombstones are excluded. */
export interface AdminAccount {
  id: string; email: string; fullName: string; initials: string; isGlobalAdmin: boolean;
  createdAt: string; lastSignInAt: string | null; filesOwned: number; memberships: AdminAccountMembership[];
}
/**
 * One match from the club's tournament export. `ourTeams` holds the club's own
 * teams taking part — a division report lists every team in the group, and the
 * coach picks which of them belong on this calendar (a club splits an age group
 * into "Rød", "Blå", …, and a match can be a derby between two of them).
 */
export interface TeamFixture {
  id: string; teamId: string; matchNumber: string; startsAt: string; homeTeam: string; awayTeam: string;
  ourTeams: string[]; result: string; venue: string; organizer: string; tournament: string;
  ourTeamColors?: Record<string, string>;
  createdAt: string; updatedAt: string;
}
export type TeamFixtureInput = Omit<TeamFixture, "id" | "teamId" | "createdAt" | "updatedAt">;

/**
 * What the team works on over a run of whole weeks, Monday to Sunday — a
 * phase in Spenst's season plan. `startsOn` is a Monday as a `YYYY-MM-DD` day
 * in the club's calendar, and two focuses on a team never overlap, so any day
 * has at most one. `title` is the name on the season overview's bar, `note`
 * one sentence on what the period is for, and `notes` its points, one per line.
 */
export interface FocusPeriod { id: string; teamId: string; title: string; note: string; notes: string; startsOn: string; weeks: number; updatedAt: string; updatedBy: string | null; }
export type FocusPeriodInput = Pick<FocusPeriod, "title" | "note" | "notes" | "startsOn" | "weeks">;

/**
 * A warm-up activity. Like a session item it stores its own copy of the
 * exercise's display data, taken when it was added, but that copy is a fallback:
 * `resolveWarmupRoutineDisplay` shows the library's current title, description
 * and media for as long as the linked exercise exists.
 */
export interface WarmupItem {
  id: string; routineId: string; kind: SessionItemKind; exerciseId: string | null; title: string;
  description: string; mediaUrl: string | null; thumbnailUrl: string | null; durationMinutes: number;
  coachingNotes: string; position: number;
}
/**
 * The standing pre-match routine. It belongs to the team rather than to one
 * match: the same activities run before every fixture, so the calendar shows
 * this against each match instead of storing a copy per match.
 */
export interface WarmupRoutine {
  id: string; teamId: string; name: string; isDefault: boolean; meetMinutesBefore: number; notes: string;
  items: WarmupItem[]; createdAt: string; updatedAt: string;
}
export type WarmupRoutinePatch = Partial<Pick<WarmupRoutine, "name" | "meetMinutesBefore" | "notes">>;
export type WarmupItemPatch = Partial<Pick<WarmupItem, "title" | "description" | "durationMinutes" | "coachingNotes">>;
