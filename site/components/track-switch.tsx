"use client";

import { TRACK_LABELS, type VariantTrack } from "@/lib/variant";
import { cn } from "@/lib/utils";

/**
 * «A · Grunnleggende» / «B · Avansert»: which path of an A/B-spor the card shows
 * (decision 16), in the plan view and the live session. One path at a time,
 * starting on A. Two real buttons with `aria-pressed`, so a screen reader hears
 * which is on; it never prints — the printed plan carries both paths.
 */
export function TrackSwitch({ title, track, onChange, className }: { title: string; track: VariantTrack; onChange(track: VariantTrack): void; className?: string }) {
  return <div role="group" aria-label={`Spor for ${title}`} data-print="hide" className={cn("inline-flex gap-1 rounded-[14px] bg-[var(--paper-deep)] p-1", className)}>
    {(["a", "b"] as const).map((entry) => <button key={entry} type="button" aria-pressed={track === entry} onClick={() => onChange(entry)}
      className={cn("min-h-10 rounded-[10px] px-3.5 text-[13px] font-extrabold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]",
        track === entry ? "bg-[var(--surface-raised)] text-[var(--ink)] shadow-[0_1px_3px_rgba(46,27,61,.15)]" : "text-[var(--ink-mid)] hover:bg-[var(--hover-wash-strong)]")}>{TRACK_LABELS[entry]}</button>)}
  </div>;
}
