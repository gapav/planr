import type { Exercise, SessionItem, SessionItemVariant } from "@/lib/types";

/**
 * A/B-spor (decision 16): an exercise activity can carry a second exercise,
 * its B-spor, run in the same slot by the part of the team on the other level.
 * The activity's own exercise is the A-spor. Both share the activity's minutes,
 * so the block's time and the clock are unchanged, but each path has its own
 * coaches: the team is split, and somebody runs each half.
 */

export type VariantTrack = "a" | "b";

/** The switch's labels, in the plan view and the live session alike. */
export const TRACK_LABELS: Record<VariantTrack, string> = { a: "A · Grunnleggende", b: "B · Avansert" };

/** Only an exercise activity takes a B-spor — the database says the same (`session_items_variant_kind_check`). */
export function canHaveVariant(item: Pick<SessionItem, "kind">): boolean {
  return item.kind === "exercise";
}

export function hasVariant(item: Pick<SessionItem, "variant">): item is { variant: SessionItemVariant } {
  return Boolean(item.variant);
}

/**
 * The B-spor made from a library exercise, copying its display data the way
 * adding an exercise does. Swapping the exercise keeps the stikkord and the
 * coaches: they are the plan's, as an accepted suggestion keeps the activity's.
 */
export function variantFromExercise(exercise: Pick<Exercise, "id" | "name" | "description" | "mediaUrl" | "thumbnailUrl">, keep: Partial<Pick<SessionItemVariant, "coachingNotes" | "assignedCoachIds">> = {}): SessionItemVariant {
  return { exerciseId: exercise.id, title: exercise.name, description: exercise.description, mediaUrl: exercise.mediaUrl, thumbnailUrl: exercise.thumbnailUrl, coachingNotes: keep.coachingNotes ?? "", assignedCoachIds: keep.assignedCoachIds ?? [] };
}

/** The `session_items` columns as the database stores them. */
export interface VariantColumns {
  variant_exercise_id: string | null; variant_title: string | null; variant_description: string;
  variant_media_url: string | null; variant_thumbnail_url: string | null; variant_coaching_notes: string;
  variant_assigned_coach_ids: string[];
}

/**
 * The row an update writes. No B-spor clears every column, because the database
 * refuses a half-removed one (`session_items_variant_cleared_check`).
 */
export function variantColumns(variant: SessionItemVariant | null): VariantColumns {
  if (!variant) return { variant_exercise_id: null, variant_title: null, variant_description: "", variant_media_url: null, variant_thumbnail_url: null, variant_coaching_notes: "", variant_assigned_coach_ids: [] };
  return { variant_exercise_id: variant.exerciseId, variant_title: variant.title, variant_description: variant.description, variant_media_url: variant.mediaUrl, variant_thumbnail_url: variant.thumbnailUrl, variant_coaching_notes: variant.coachingNotes, variant_assigned_coach_ids: variant.assignedCoachIds };
}

/** A change to part of a B-spor: its exercise (swapped together), stikkord or coaches. */
export type VariantPatch = Partial<SessionItemVariant>;

/**
 * Only the columns a change touches, like `updateItem` on the A-spor: a coach
 * ticking a B coach must not write back a colleague's stikkord from a stale copy.
 */
export function variantPatchColumns(patch: VariantPatch): Partial<VariantColumns> {
  return {
    ...(patch.exerciseId !== undefined && { variant_exercise_id: patch.exerciseId }),
    ...(patch.title !== undefined && { variant_title: patch.title }),
    ...(patch.description !== undefined && { variant_description: patch.description }),
    ...(patch.mediaUrl !== undefined && { variant_media_url: patch.mediaUrl }),
    ...(patch.thumbnailUrl !== undefined && { variant_thumbnail_url: patch.thumbnailUrl }),
    ...(patch.coachingNotes !== undefined && { variant_coaching_notes: patch.coachingNotes }),
    ...(patch.assignedCoachIds !== undefined && { variant_assigned_coach_ids: patch.assignedCoachIds }),
  };
}

/** The B-spor's exercise and display data, for «Bytt øvelse»; stikkord and coaches are left alone. */
export function variantExercisePatch(exercise: Pick<Exercise, "id" | "name" | "description" | "mediaUrl" | "thumbnailUrl">): VariantPatch {
  return { exerciseId: exercise.id, title: exercise.name, description: exercise.description, mediaUrl: exercise.mediaUrl, thumbnailUrl: exercise.thumbnailUrl };
}

/** Reads the columns back; a row from before the migration has none of them and reads as one path. */
export function mapVariant(row: Partial<VariantColumns>): SessionItemVariant | null {
  if (row.variant_title == null) return null;
  return { exerciseId: row.variant_exercise_id ?? null, title: row.variant_title, description: row.variant_description ?? "", mediaUrl: row.variant_media_url ?? null, thumbnailUrl: row.variant_thumbnail_url ?? null, coachingNotes: row.variant_coaching_notes ?? "", assignedCoachIds: row.variant_assigned_coach_ids ?? [] };
}

/**
 * What the card shows for the chosen track: the activity itself on A, and the
 * activity with the B-spor's exercise, stikkord and coaches on B. Everything
 * else — minutes, id — stays the activity's, so the same card renders either.
 */
export function itemOnTrack<T extends SessionItem>(item: T, track: VariantTrack): T {
  if (track === "a" || !item.variant) return item;
  const { variant } = item;
  return { ...item, exerciseId: variant.exerciseId, title: variant.title, description: variant.description, mediaUrl: variant.mediaUrl, thumbnailUrl: variant.thumbnailUrl, coachingNotes: variant.coachingNotes, assignedCoachIds: variant.assignedCoachIds };
}
