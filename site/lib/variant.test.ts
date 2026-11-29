import { describe, expect, it } from "vitest";
import type { SessionItem } from "./types";
import { canHaveVariant, itemOnTrack, mapVariant, variantColumns, variantExercisePatch, variantFromExercise, variantPatchColumns } from "./variant";

const exercise = { id: "exercise-b", name: "Innløp med finte", description: "Aktiv forsvarer.", mediaUrl: "https://example.com/b.jpg", thumbnailUrl: "https://example.com/b-thumb.jpg" };
const item: SessionItem = {
  id: "item-1", blockId: "block-1", kind: "exercise", exerciseId: "exercise-a", title: "Skudd fra 9 meter", description: "Uten forsvarer.",
  mediaUrl: null, thumbnailUrl: null, durationMinutes: 14, coachingNotes: "Albuen høyt.", assignedCoachIds: ["coach-1"], position: 0, updatedBy: "coach-1",
};

describe("A/B-spor", () => {
  it("only pairs an exercise activity", () => {
    expect(canHaveVariant({ kind: "exercise" })).toBe(true);
    expect(canHaveVariant({ kind: "custom" })).toBe(false);
  });

  it("copies the exercise's display data and keeps the stikkord it is given", () => {
    expect(variantFromExercise(exercise, { coachingNotes: "Lås forsvareren.", assignedCoachIds: ["coach-2"] })).toEqual({ exerciseId: "exercise-b", title: "Innløp med finte", description: "Aktiv forsvarer.", mediaUrl: "https://example.com/b.jpg", thumbnailUrl: "https://example.com/b-thumb.jpg", coachingNotes: "Lås forsvareren.", assignedCoachIds: ["coach-2"] });
    expect(variantFromExercise(exercise)).toMatchObject({ coachingNotes: "", assignedCoachIds: [] });
  });

  it("writes every column, and clears every column when the B-spor goes", () => {
    const variant = variantFromExercise(exercise, { coachingNotes: "Lås forsvareren.", assignedCoachIds: ["coach-2"] });
    expect(mapVariant(variantColumns(variant))).toEqual(variant);
    expect(variantColumns(null)).toEqual({ variant_exercise_id: null, variant_title: null, variant_description: "", variant_media_url: null, variant_thumbnail_url: null, variant_coaching_notes: "", variant_assigned_coach_ids: [] });
    expect(mapVariant(variantColumns(null))).toBeNull();
  });

  it("reads a row from before the migration as one path", () => {
    expect(mapVariant({})).toBeNull();
  });

  it("shows the B-spor's exercise, stikkord and coaches on B, and keeps the activity's minutes", () => {
    const paired = { ...item, variant: variantFromExercise(exercise, { coachingNotes: "Lås forsvareren.", assignedCoachIds: ["coach-2"] }) };
    expect(itemOnTrack(paired, "a")).toBe(paired);
    expect(itemOnTrack(paired, "b")).toMatchObject({ id: "item-1", exerciseId: "exercise-b", title: "Innløp med finte", coachingNotes: "Lås forsvareren.", durationMinutes: 14, assignedCoachIds: ["coach-2"] });
    expect(itemOnTrack(item, "b")).toBe(item);
  });
});

describe("variantPatchColumns", () => {
  it("writes only the columns a change names", () => {
    expect(variantPatchColumns({ coachingNotes: "Mer press" })).toEqual({ variant_coaching_notes: "Mer press" });
    expect(variantPatchColumns({ assignedCoachIds: [] })).toEqual({ variant_assigned_coach_ids: [] });
    expect(variantPatchColumns({})).toEqual({});
  });
  it("swaps the exercise with its display data and leaves stikkord and coaches alone", () => {
    const columns = variantPatchColumns(variantExercisePatch({ id: "ex-2", name: "Innløp", description: "Med finte", mediaUrl: null, thumbnailUrl: null }));
    expect(columns).toEqual({ variant_exercise_id: "ex-2", variant_title: "Innløp", variant_description: "Med finte", variant_media_url: null, variant_thumbnail_url: null });
  });
});
