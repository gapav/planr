"use client";
/* eslint-disable @next/next/no-img-element -- session thumbnails snapshot arbitrary library media */

import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowLeft, Calendar, Check, ChevronDown, CirclePlay, Clock3, Eye, GripVertical, LayoutGrid, Library, Lightbulb, MapPin, MoreVertical, Pencil, Plus, Radio, Sparkles, Split, Trash2, TriangleAlert, UserRoundPlus, WifiOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "./app-shell";
import { blockGlyph, blockPresets } from "./block-presets";
import { useGrep } from "./app-provider";
import { ExercisePicker } from "./exercise-picker";
import { HelpTip } from "./help-tip";
import { ItemSuggestions } from "./item-suggestions";
import { ExerciseDetail, sessionItemDetailSubject } from "./exercise-detail";
import { ItemThumbnailPlaceholder } from "./exercise-thumbnail";
import { WorkoutSession } from "./live-session";
import { SessionStartFields } from "./session-start-fields";
import { SessionItemDialog } from "./session-item-dialog";
import { Avatar, AvatarStack, Button, EmptyState, Field, inputClass, LoadingState, Modal, PointList, Tag, textareaClass } from "./ui";
import { useDismissable } from "@/hooks/use-dismissable";
import { useSessionRealtime } from "@/hooks/use-session-realtime";
import { dayKey } from "@/lib/fixtures";
import { focusAt } from "@/lib/focus";
import { canSuggestOnItem } from "@/lib/suggestions";
import { canHaveVariant, itemOnTrack, TRACK_LABELS, variantExercisePatch, variantFromExercise } from "@/lib/variant";
import { autoSessionTitle, blockClock, blockDuration, coachAssignmentOptions, coachNameList, combineSessionStart, isAutoSessionTitle, isStationBlock, sessionDuration, sessionSchedule, splitSessionStart, stationRotation, toggleAssignedCoach, validatePublish } from "@/lib/session";
import { MIN_STATIONS } from "@/lib/types";
import type { PlannedSession, Profile, SaveState, SessionBlock, SessionBlockKind, SessionItem } from "@/lib/types";
import { clockTime, cn, minutesLabel, noteLines } from "@/lib/utils";

/**
 * The line under the plan's title, which is the only place a coach is told
 * whether their typing is reaching the database.
 *
 * `error` is listed before the connection states on purpose: it means the
 * database looked at a change and refused it, so something the coach can see on
 * screen is missing from the plan. A realtime socket that is reconnecting is
 * ordinary and says nothing about whether the last save landed.
 */
function SaveIndicator({ saveState, connected }: { saveState: SaveState; connected: boolean }) {
  if (saveState === "saving") return <><span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-fill)]" />Lagrer…</>;
  if (saveState === "error") return <span className="flex items-center gap-2 text-[var(--danger)]"><TriangleAlert size={12} />Siste endring ble ikke lagret</span>;
  if (saveState === "offline" || !connected) return <><WifiOff size={12} />Kobler til på nytt …</>;
  return <><Check size={12} />Alle endringer er lagret</>;
}

/** The rotations the stepper moves between — a minute at a time, around the six a coach starts from. */
const MIN_ROTATION_MINUTES = 1;
const MAX_ROTATION_MINUTES = 60;
/** `session_items.duration_minutes` is checked `between 1 and 180`. */
const MIN_ITEM_MINUTES = 1;
const MAX_ITEM_MINUTES = 180;

/**
 * `/sessions/<id>/edit`. The read-only view lives at `/sessions/<id>`, which is
 * where the calendar links; a plan that has been started is locked in the
 * database, so it opens the workout view here too rather than a builder whose
 * every save would be refused.
 */
export function SessionScreen({ sessionId }: { sessionId: string }) {
  const { sessions } = useGrep();
  const session = sessions.find((entry) => entry.id === sessionId);
  return session?.status === "in_progress" || session?.status === "completed" ? <WorkoutSession sessionId={sessionId} /> : <SessionBuilder sessionId={sessionId} />;
}

const TOUCH_HOLD_MS = 250;

/**
 * Blocks and activities reorder with the same gestures. Touch needs a sensor of
 * its own: a pointer drag has to claim the gesture before the browser decides
 * the finger is scrolling, and it loses that race every time — the browser
 * scrolls, cancels the pointer, and the drag never starts. So a finger presses
 * and holds on the grip, and an ordinary
 * swipe across the handle still scrolls the page.
 */
function useReorderSensors() {
  return useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

export function SessionBuilder({ sessionId }: { sessionId: string }) {
  const store = useGrep(); const router = useRouter(); const session = store.sessions.find((entry) => entry.id === sessionId); const [activeBlockId, setActiveBlockId] = useState<string | null>(session?.blocks[0]?.id ?? null); const [blockMenu, setBlockMenu] = useState(false); const [pickerBlock, setPickerBlock] = useState<string | null>(null); const [publishIssues, setPublishIssues] = useState<string[]>([]); const [publishing, setPublishing] = useState(false); const [previewItem, setPreviewItem] = useState<SessionItem | null>(null);
  const { collaborators, connected } = useSessionRealtime(sessionId, store.user, activeBlockId, () => store.reloadSession(sessionId), store.isDemoMode);
  const sensors = useReorderSensors();
  // A deep link or a refresh lands here before the workspace has loaded, when
  // every session is still missing; only a settled workspace can say it is gone.
  if (!session) return <AppShell><div className="mx-auto max-w-3xl px-5 py-20">{store.workspaceLoaded ? <EmptyState icon={<Calendar size={23} />} title="Økten ble ikke funnet" body="Den kan ha blitt slettet eller tilhøre et annet lag." action={<Link href="/sessions" className="font-bold underline">Tilbake til øktkalenderen</Link>} /> : <LoadingState>Henter økten …</LoadingState>}</div></AppShell>;
  const stableSession = session;
  const builtMinutes = sessionDuration(session);
  const schedule = sessionSchedule(session);
  // Publishing an empty plan is never the next step, so «Publiser» only takes
  // the apricot once there is something to publish.
  const hasContent = session.blocks.some((block) => block.items.length > 0);
  const start = splitSessionStart(session.startsAt);
  // The focus running on the day the session is dated, if any.
  const focus = session.startsAt ? focusAt(store.focusPeriods ?? [], session.teamId, dayKey(session.startsAt)) : null;

  // Dating a plan also names it, as long as nobody has named it themselves:
  // the week and weekday are what a coach types into the title anyway, and
  // they have to follow the date when it moves.
  function saveStart(date: string, time: string) {
    const startsAt = combineSessionStart(date, time);
    void store.updateSession(sessionId, { startsAt, ...(startsAt && isAutoSessionTitle(stableSession.title) ? { title: autoSessionTitle(startsAt) } : {}) });
  }
  async function addBlock(title: string, kind: SessionBlockKind = "sequence") { const id = await store.addBlock(sessionId, title, kind); setActiveBlockId(id); setBlockMenu(false); }
  async function publish() { const issues = validatePublish(stableSession); if (issues.length) { setPublishIssues(issues); return; } setPublishing(true); try { await store.publishSession(sessionId); } catch { /* The provider rolls the status back and shows the notice. */ } finally { setPublishing(false); } }
  function blocksDragEnd(event: DragEndEvent) { const { active, over } = event; if (!over || active.id === over.id) return; const oldIndex = stableSession.blocks.findIndex((block) => block.id === active.id); const newIndex = stableSession.blocks.findIndex((block) => block.id === over.id); void store.reorderBlocks(sessionId, arrayMove(stableSession.blocks, oldIndex, newIndex).map((block) => block.id)); }

  return <AppShell><div className="min-h-screen pb-24"><header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--paper)]/92 px-4 py-3 backdrop-blur-xl sm:px-7"><div className="mx-auto flex max-w-[1380px] items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><Link href="/sessions" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl hover:bg-[var(--hover-wash-strong)]" aria-label="Tilbake til øktkalenderen"><ArrowLeft size={20} /></Link><div className="min-w-0"><p className="truncate text-sm font-black">{session.title}</p><div className="mt-0.5 flex items-center gap-2 text-[11px] font-semibold text-[var(--ink-soft)]"><SaveIndicator saveState={store.saveState} connected={connected} /></div></div></div><div className="flex items-center gap-2"><div className="hidden items-center -space-x-2 sm:flex">{collaborators.map((person) => <Avatar key={person.id} {...person} name={person.fullName} />)}{collaborators.length > 0 && <span className="ml-4 text-xs font-bold text-[var(--ink-soft)]">{collaborators.length} redigerer</span>}</div><Link href={`/sessions/${sessionId}/live`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--ink)] transition hover:-translate-y-0.5 hover:border-[var(--ink)]"><CirclePlay size={17} /><span className="hidden sm:inline">Start økten</span><span className="sm:hidden">Start</span></Link><Button variant={hasContent ? "primary" : "secondary"} onClick={() => void publish()} disabled={publishing || session.status === "published"}>{session.status === "published" ? <><Check size={17} /><span className="hidden sm:inline">Publisert</span></> : publishing ? "Publiserer…" : "Publiser"}</Button></div></div></header>
    <div className="mx-auto grid max-w-[1380px] gap-7 px-4 pt-7 sm:px-7 xl:grid-cols-[minmax(0,1fr)_330px]"><main className="min-w-0"><section className="rounded-[26px] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[0_8px_30px_rgba(16,32,29,.04)] sm:p-7"><div className="flex items-center justify-between gap-3"><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><Tag tone={session.status === "draft" ? "neutral" : "green"}>{session.status === "draft" ? "Øktutkast" : "Publisert"}</Tag><HelpTip topic="session-publish" /></div><div className="mt-3 text-[28px] font-black leading-tight sm:text-4xl">{/* A textarea so a long title wraps on a phone instead of
            disappearing past the edge; Enter still finishes it, and a pasted
            line break becomes a space. The wrapper carries the size because
            `globals.css` resets every field's font to inherit. */}<DebouncedTextarea rows={1} aria-label="Økttittel" className="block w-full resize-none rounded-lg border-0 bg-transparent px-1 tracking-[-.045em] outline-none [field-sizing:content] focus:bg-[var(--paper)]" value={session.title} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} onSave={(value) => store.updateSession(sessionId, { title: value.replace(/\s*\n\s*/g, " ") })} /></div></div><MoreVertical className="text-[var(--ink-soft)]" size={20} /></div><div className="mt-7 grid gap-5 border-t border-[var(--line)] pt-6 sm:grid-cols-2"><Field label="Dato og klokkeslett"><SessionStartFields date={start.date} time={start.time} onChange={saveStart} /></Field><Field label="Sted"><div className="relative min-w-0"><MapPin className="absolute left-3.5 top-3.5 text-[var(--ink-soft)]" size={17} /><DebouncedInput className={`${inputClass} pl-10`} value={session.venue} placeholder="Bane eller sted" onSave={(value) => store.updateSession(sessionId, { venue: value })} /></div></Field><Field label="Planlagt varighet"><div className="relative min-w-0"><Clock3 className="absolute left-3.5 top-3.5 text-[var(--ink-soft)]" size={17} /><select className={`${inputClass} appearance-none pl-10`} value={session.plannedDurationMinutes} onChange={(event) => void store.updateSession(sessionId, { plannedDurationMinutes: Number(event.target.value) })}>{[45, 60, 75, 90, 105, 120].map((minutes) => <option key={minutes} value={minutes}>{minutesLabel(minutes)}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3.5 top-3.5 text-[var(--ink-soft)]" size={17} /></div></Field><Field label="Mål for økten"><DebouncedTextarea rows={2} className={cn(textareaClass, "min-h-11 resize-none [field-sizing:content]")} value={session.objective} placeholder="Hva skal laget bli bedre på?" onSave={(value) => store.updateSession(sessionId, { objective: value })} />{focus && <details className="session-month-focus"><summary>Fokus · {focus.title}</summary>{focus.note.trim() && <p>{focus.note}</p>}{noteLines(focus.notes).length > 0 && <ul>{noteLines(focus.notes).map((point, index) => <li key={index}>{point}</li>)}</ul>}<Link href={`/sessions?mode=season&focus=${focus.id}`}>Se sesongoverblikk</Link></details>}</Field></div></section>
      <section className="mt-8"><div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-black uppercase tracking-[.15em] text-[var(--accent)]">Øktplan</p><div className="mt-2 flex items-center gap-2.5"><h2 className="text-3xl font-black tracking-[-.045em]">Planlegg økten</h2><HelpTip topic="session-builder" /></div></div><div className="relative w-full sm:w-auto"><Button variant="secondary" className="w-full sm:w-auto" onClick={() => setBlockMenu((value) => !value)}><Plus size={18} />Legg til bolk<ChevronDown size={16} /></Button>{blockMenu && <div className="absolute left-0 right-0 top-13 z-10 rounded-2xl sm:left-auto sm:w-[19rem] border border-[var(--line)] bg-[var(--surface-raised)] p-2 shadow-xl">{blockPresets.map((preset) => <BlockMenuItem key={preset.title} icon={preset.icon} title={preset.title} description={preset.description} onClick={() => void addBlock(preset.title, preset.kind)} />)}
          <div className="my-1 border-t border-[var(--line)]" />
          <BlockMenuItem icon={Pencil} title="Egendefinert bolk …" description="Gi bolken ditt eget navn." accent onClick={() => { const title = prompt("Navn på bolken", "Egendefinert bolk"); if (title?.trim()) void addBlock(title.trim()); }} /></div>}</div></div>
        {session.blocks.length ? <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={blocksDragEnd}><SortableContext items={session.blocks.map((block) => block.id)} strategy={verticalListSortingStrategy}><div className="mt-6 grid gap-5">{session.blocks.map((block, index) => <SortableBlockCard key={block.id} block={block} index={index} session={session} clock={blockClock(schedule, block.id)} active={activeBlockId === block.id} collaborators={collaborators.filter((person) => person.activeBlockId === block.id)} onActive={() => setActiveBlockId(block.id)} onPickExercise={() => setPickerBlock(block.id)} onPreviewItem={setPreviewItem} />)}</div></SortableContext></DndContext> : <div className="mt-6"><EmptyState icon={<Sparkles size={22} />} title="Start med en bolk" body="Legg til oppvarming, hoveddel, spill eller en egendefinert bolk." action={<Button onClick={() => void addBlock("Oppvarming")}><Plus size={17} />Legg til oppvarming</Button>} /></div>}
      </section>
      {/* Below the two-column layout the side panel lands under every block,
          out of sight while the plan is being built. The budget follows the
          coach down the plan instead. */}
      <TimeCheck compact built={builtMinutes} planned={session.plannedDurationMinutes} /></main>
      <aside className="space-y-5 xl:sticky xl:top-24 xl:self-start"><TimeCheck built={builtMinutes} planned={session.plannedDurationMinutes} /><section className="rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-5"><div className="flex items-center justify-between"><h3 className="font-black">Aktive samarbeidspartnere</h3><span className="flex items-center gap-1.5 text-xs font-bold text-[var(--green)]"><Radio size={13} className="animate-pulse" />Direkte</span></div><div className="mt-4 grid gap-3">{collaborators.map((person) => { const block = session.blocks.find((entry) => entry.id === person.activeBlockId); return <div key={person.id} className="flex items-center gap-3"><Avatar name={person.fullName} initials={person.initials} color={person.color} /><div><p className="text-sm font-bold">{person.fullName}</p><p className="text-xs text-[var(--ink-soft)]">{block ? `Redigerer ${block.title}` : "Ser på økten"}</p></div></div>; })}{!collaborators.length && <p className="text-sm leading-6 text-[var(--ink-soft)]">Du er den eneste treneren her akkurat nå.</p>}</div></section><section className="rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-5"><h3 className="font-black">Generelle notater</h3><DebouncedTextarea className={`${textareaClass} mt-3 min-h-36`} value={session.notes} placeholder="Utstyr, spillertilgjengelighet eller påminnelser …" onSave={(value) => store.updateSession(sessionId, { notes: value })} /></section><Button variant="ghost" className="w-full enabled:hover:bg-[var(--danger-bg)] enabled:hover:text-[var(--danger)]" onClick={() => { if (confirm("Vil du slette denne økten? Dette kan ikke angres.")) void store.deleteSession(sessionId).then(() => router.push("/sessions")); }}><Trash2 size={17} />Slett økt</Button></aside></div>
    <ExercisePicker open={Boolean(pickerBlock)} sessionId={sessionId} blockId={pickerBlock} blockTitle={session.blocks.find((block) => block.id === pickerBlock)?.title ?? ""} teamId={session.teamId} onClose={() => setPickerBlock(null)} />
    <ExerciseDetail key={previewItem?.id ?? "none"} exercise={previewItem ? sessionItemDetailSubject(previewItem) : null} onClose={() => setPreviewItem(null)} />
    <Modal open={publishIssues.length > 0} onClose={() => setPublishIssues([])} title="Noen opplysninger mangler" description="Fyll ut dette før økten deles med laget."><ul className="grid gap-3">{publishIssues.map((issue) => <li key={issue} className="flex items-center gap-3 rounded-xl bg-[var(--paper)] px-4 py-3 text-sm font-bold"><span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--warn-bg-strong)] text-xs text-[var(--warn-ink)]">!</span>{issue}</li>)}</ul><div className="mt-6 flex justify-end"><Button onClick={() => setPublishIssues([])}>Fortsett planleggingen</Button></div></Modal>
  </div></AppShell>;
}

/**
 * How the plan's minutes measure up to the planned length. Beside the plan on
 * a wide screen it is a card; `compact` is the bar that sticks to the foot of
 * the plan on anything narrower, above the phone's tab bar.
 */
function TimeCheck({ built, planned, compact }: { built: number; planned: number; compact?: boolean }) {
  const difference = built - planned;
  const bar = <div className={cn("overflow-hidden rounded-full bg-white/10", compact ? "mt-2 h-1.5" : "mt-4 h-2")}><div className={cn("h-full rounded-full", difference > 0 ? "bg-[var(--accent-fill)]" : "bg-[var(--lime)]")} style={{ width: `${Math.min(100, Math.round((built / planned) * 100))}%` }} /></div>;
  const status = difference === 0 ? "Øktplanen samsvarer med planlagt varighet." : difference > 0 ? `${difference} minutter over planlagt tid.` : `${Math.abs(difference)} minutter er fortsatt tilgjengelig.`;
  if (compact) return <section aria-label="Tidskontroll" className="grep-time-bar mt-6 rounded-2xl bg-[var(--chrome)] px-4 py-3 text-[var(--on-chrome)] shadow-[var(--shadow)] xl:hidden">
    <div className="flex items-baseline justify-between gap-3"><span className="text-sm font-bold">Tidskontroll</span><span className="text-sm text-white/70"><strong className="text-lg font-black text-[var(--on-chrome)]">{built}</strong> av {planned} min</span></div>
    {bar}<p className="sr-only">{status}</p>
  </section>;
  return <section className="hidden rounded-[24px] bg-[var(--chrome)] p-5 text-[var(--on-chrome)] shadow-[var(--shadow)] xl:block"><p className="text-xs font-black uppercase tracking-[.14em] text-white/45">Tidskontroll</p><div className="mt-4 flex items-baseline gap-2"><strong className="text-4xl font-black tracking-[-.06em]">{built}</strong><span className="text-white/55">av {planned} min</span></div>{bar}<p className="mt-3 text-xs leading-5 text-white/55">{status}</p></section>;
}

/** One entry in the "Legg til bolk" menu. `accent` marks the one that asks a question rather than adding a named block. */
function BlockMenuItem({ icon: Icon, title, description, accent, onClick }: { icon: typeof LayoutGrid; title: string; description: string; accent?: boolean; onClick(): void }) {
  return <button type="button" onClick={onClick} className={cn("flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition", "hover:bg-[var(--hover-wash-strong)]")}>
    <Icon size={17} className={cn("mt-0.5 shrink-0", accent ? "text-[var(--accent)]" : "text-[var(--ink-soft)]")} />
    <span className="min-w-0"><span className={cn("block text-sm font-bold", accent && "text-[var(--accent)]")}>{title}</span><span className="mt-0.5 block text-xs leading-4 text-[var(--ink-soft)]">{description}</span></span>
  </button>;
}

function SortableBlockCard({ block, index, session, clock, active, collaborators, onActive, onPickExercise, onPreviewItem }: { block: SessionBlock; index: number; session: PlannedSession; clock: { startsAt: Date } | null; active: boolean; collaborators: ReturnType<typeof useSessionRealtime>["collaborators"]; onActive(): void; onPickExercise(): void; onPreviewItem(item: SessionItem): void }) {
  const store = useGrep(); const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id }); const itemSensors = useReorderSensors();
  function itemDragEnd(event: DragEndEvent) { if (!event.over || event.active.id === event.over.id) return; const oldIndex = block.items.findIndex((item) => item.id === event.active.id); const newIndex = block.items.findIndex((item) => item.id === event.over?.id); void store.reorderItems(session.id, block.id, arrayMove(block.items, oldIndex, newIndex).map((item) => item.id)); }
  const stations = isStationBlock(block);
  const rotation = stationRotation(block);
  function setRotation(minutes: number) { void store.updateBlock(session.id, block.id, { rotationMinutes: Math.min(MAX_ROTATION_MINUTES, Math.max(MIN_ROTATION_MINUTES, minutes)) }); }
  return <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? .6 : 1 }} onPointerDown={onActive} className={cn("rounded-[24px] border bg-[var(--surface)] shadow-[0_7px_24px_rgba(16,32,29,.04)] transition", active ? "border-[var(--success-line)] ring-4 ring-[var(--success-line)]/25" : "border-[var(--line)]")}><header className="flex items-center gap-2 border-b border-[var(--line)] p-3 sm:gap-3 sm:p-4 sm:px-5"><button {...attributes} {...listeners} className="grid h-9 w-8 shrink-0 touch-manipulation select-none place-items-center rounded-lg text-[var(--ink-soft)] [-webkit-touch-callout:none] hover:bg-[var(--hover-wash-strong)]" aria-label={`Dra ${block.title}`}><GripVertical size={19} /></button>{clock ? <span className="shrink-0 rounded-xl bg-[var(--paper-deep)] px-2 py-1.5 text-xs font-black tabular-nums" title="Beregnet ut fra starttid og lengden på bolkene foran">{clockTime(clock.startsAt)}</span> : <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[var(--paper-deep)] text-xs font-black">{index + 1}</span>}<span className="hidden sm:contents">{blockGlyph(block)}</span><span className="min-w-0 flex-1 text-lg font-black"><AutoField value={block.title} onSave={(value) => store.updateBlock(session.id, block.id, { title: value })} ariaLabel="Tittel på bolken" required maxLength={100} /></span>{collaborators.map((person) => <Avatar key={person.id} name={person.fullName} initials={person.initials} color={person.color} size="sm" />)}<span className="hidden shrink-0 rounded-full bg-[var(--hover-wash-strong)] px-2.5 py-1 text-xs font-black sm:inline-block">{blockDuration(block)} min</span><Button variant="ghost" size="sm" className="px-2 enabled:hover:text-[var(--danger)]" aria-label={`Slett ${block.title}`} onClick={() => { if (confirm(`Vil du slette ${block.title}?`)) void store.deleteBlock(session.id, block.id); }}><Trash2 size={16} /></Button></header><div className="p-3 sm:p-4"><p className="mb-3 px-1 text-xs font-bold text-[var(--ink-soft)] sm:hidden">{blockDuration(block)} min · {block.items.length} {block.items.length === 1 ? "aktivitet" : "aktiviteter"}</p>{stations && <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--paper)] px-3 py-2.5">
    <label className="flex items-center gap-2.5 text-[10px] font-black uppercase tracking-[.11em] text-[var(--ink-soft)]"><span>Rotasjon</span>
      <span className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--surface-raised)] p-0.5">
        <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-lg font-bold hover:bg-[var(--hover-wash-strong)] disabled:opacity-40" onClick={() => setRotation(rotation - 1)} disabled={rotation <= MIN_ROTATION_MINUTES} aria-label="Kortere rotasjon">−</button>
        <MinutesInput min={MIN_ROTATION_MINUTES} max={MAX_ROTATION_MINUTES} value={rotation} onCommit={setRotation} aria-label={`Rotasjon i ${block.title}`} className="h-8 w-11 border-0 bg-transparent text-center text-sm font-black normal-case tracking-normal text-[var(--ink)] outline-none" />
        <span className="pr-1 text-xs font-bold normal-case tracking-normal text-[var(--ink-soft)]">min</span>
        <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-lg font-bold hover:bg-[var(--hover-wash-strong)] disabled:opacity-40" onClick={() => setRotation(rotation + 1)} disabled={rotation >= MAX_ROTATION_MINUTES} aria-label="Lengre rotasjon">+</button>
      </span>
    </label>
    <p className="text-xs font-bold text-[var(--ink-soft)]">{block.items.length < MIN_STATIONS ? `Legg til minst ${MIN_STATIONS} stasjoner` : `${block.items.length} stasjoner × ${rotation} min = ${blockDuration(block)} min`}</p>
  </div>}<label className="mb-3 block rounded-2xl bg-[var(--paper)] p-3"><span className="text-xs font-bold text-[var(--ink-soft)]">Notat for bolken</span><DebouncedTextarea className="mt-1 min-h-16 w-full resize-y rounded-xl border border-transparent bg-[var(--surface-raised)] px-3 py-2 text-sm leading-6 outline-none transition placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)]" value={block.notes} placeholder={stations ? "Hvordan roterer laget, og hvem blåser i fløyta …" : "Utstyr, organisering eller fokus for denne bolken …"} onSave={(value) => store.updateBlock(session.id, block.id, { notes: value })} /></label>{block.items.length ? <DndContext sensors={itemSensors} collisionDetection={closestCenter} onDragEnd={itemDragEnd}><SortableContext items={block.items.map((item) => item.id)} strategy={verticalListSortingStrategy}><div className="grid gap-2.5">{block.items.map((item, itemIndex) => <SortableItemCard key={item.id} item={item} block={block} session={session} station={stations ? itemIndex + 1 : undefined} onPreview={onPreviewItem} />)}</div></SortableContext></DndContext> : <p className="py-6 text-center text-sm text-[var(--ink-soft)]">{stations ? "Ingen stasjoner i denne bolken ennå." : "Ingen aktiviteter i denne bolken ennå."}</p>}<div className="mt-3 grid grid-cols-2 gap-2"><Button variant="secondary" size="sm" onClick={onPickExercise}><Library size={16} />{stations ? "Legg til stasjon" : "Legg til øvelse"}</Button><Button variant="ghost" size="sm" onClick={() => void store.addCustomItem(session.id, block.id)}><Plus size={16} />{stations ? "Egendefinert stasjon" : "Egendefinert aktivitet"}</Button></div></div></article>;
}

/**
 * One row in a block. `station` is the number this activity carries when the
 * block runs its items in parallel: the minutes are then the block's rotation,
 * the same for every station, so the row drops its own duration field rather
 * than offering a number the database would overwrite.
 */
function SortableItemCard({ item, block, session, station, onPreview }: { item: SessionItem; block: SessionBlock; session: PlannedSession; station?: number; onPreview(item: SessionItem): void }) {
  const store = useGrep(); const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const [editing, setEditing] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  // «Legg til A/B-spor» and the B-spor's «Bytt øvelse» open the library to pick one.
  const [choosingVariant, setChoosingVariant] = useState(false);
  // A linked exercise shows the library's title, so renaming it here would be
  // overwritten on the next render. Only custom items — and items whose exercise
  // has been archived or deleted — keep an editable title.
  const fromLibrary = item.kind === "exercise" && Boolean(item.exerciseId) && store.exercises.some((exercise) => exercise.id === item.exerciseId);
  // Who runs this activity, picked from the session's own team rather than the
  // team currently selected in the sidebar — a coach can open a plan belonging
  // to either of their teams.
  const members = store.teams.find((team) => team.id === session.teamId)?.members ?? [];
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? .65 : 1 };
  const dragHandle = <button {...attributes} {...listeners} className="col-start-1 row-start-1 grid h-10 touch-manipulation select-none place-items-center text-[var(--ink-soft)] [-webkit-touch-callout:none]" aria-label={`Dra ${item.title}`}><GripVertical size={17} /></button>;
  const thumbnail = (className: string) => <button type="button" onClick={() => onPreview(item)} aria-label={`Vis ${item.title}`} className={cn("group/media relative h-11 w-11 shrink-0 overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] sm:h-12 sm:w-12", className)}>{item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" className="h-full w-full object-cover" /> : <ItemThumbnailPlaceholder item={item} />}<span className="absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition group-hover/media:opacity-100 group-focus-visible/media:opacity-100"><span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface-raised)]/90"><Eye size={14} /></span></span>{station && <span className="absolute left-0 top-0 grid h-5 w-5 place-items-center rounded-br-lg bg-[var(--ink)] text-[10px] font-black text-[var(--paper)]">{station}</span>}{item.variant && <TrackBadge track="a" />}</button>;
  const title = (truncate: boolean) => fromLibrary ? <p className={cn("px-1 text-sm font-black leading-5 [overflow-wrap:anywhere]", truncate && "sm:flex sm:h-8 sm:items-center sm:truncate")} title="Tittelen hentes fra øvelsesbanken">{item.title}</p> : <DebouncedInput className="h-8 w-full rounded-lg border-0 bg-transparent px-1 text-sm font-black outline-none focus:bg-[var(--paper)]" value={item.title} onSave={(value) => store.updateItem(session.id, block.id, item.id, { title: value })} aria-label={station ? `Tittel på stasjon ${station}` : "Tittel på aktiviteten"} required maxLength={140} />;
  const itemText = <ItemText item={item} fromLibrary={fromLibrary} station={station} onEdit={() => setEditing(true)} />;
  const coachPicker = <CoachPicker item={item} members={members} onChange={(coachIds) => void store.updateItem(session.id, block.id, item.id, { assignedCoachIds: coachIds })} />;
  const minutes = (className: string) => station ? null : <label className={cn("relative", className)}><MinutesInput min={MIN_ITEM_MINUTES} max={MAX_ITEM_MINUTES} className="h-9 w-full rounded-xl border border-[var(--line)] bg-[var(--paper)] px-2 pr-9 text-right sm:h-10 text-sm font-black outline-none" value={item.durationMinutes} onCommit={(value) => void store.updateItem(session.id, block.id, item.id, { durationMinutes: value })} aria-label={`Varighet for ${item.title}`} /><span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[var(--ink-soft)]">min</span></label>;
  const menu = (className: string) => <ItemMenu item={item} station={station} canAddVariant={canHaveVariant(item) && !item.variant} onAddVariant={() => setChoosingVariant(true)} canSuggest={Boolean(store.user) && canSuggestOnItem(item, session)} onSuggest={() => setSuggesting(true)} onRemove={() => void store.deleteItem(session.id, block.id, item.id)} className={className} />;
  const suggestions = (className: string) => <ItemSuggestions session={session} item={item} members={members} picking={suggesting} onClosePicker={() => setSuggesting(false)} className={className} />;
  const dialogs = <>{choosingVariant && <ExercisePicker open sessionId={session.id} blockId={null} blockTitle="" teamId={session.teamId} onClose={() => setChoosingVariant(false)}
    choose={{ title: item.variant ? "Bytt øvelse i B-spor" : "Legg til A/B-spor", description: `B-spor for «${item.title}»: en annen øvelse i samme tid, for den delen av laget som skal ha et annet nivå.`, excludedIds: [item.exerciseId, item.variant?.exerciseId].filter((id): id is string => Boolean(id)), submitLabel: item.variant ? "Bytt øvelse" : "Legg til B-spor", onSubmit: (exercise) => item.variant ? store.updateItemVariant(session.id, item.id, variantExercisePatch(exercise)) : store.saveItemVariant(session.id, item.id, variantFromExercise(exercise)) }} />}{editing && <SessionItemDialog item={item} sessionId={session.id} fromLibrary={fromLibrary} station={station} onClose={() => setEditing(false)} />}</>;

  // An activity with an A/B-spor is a labelled split (decision 17): a header
  // holding what belongs to both paths — the drag handle that moves the pair,
  // the shared minutes and the activity's menu — over two matching lanes.
  if (item.variant) return <div ref={setNodeRef} style={style} className="grid gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] p-2.5">
    <div className="grid grid-cols-[28px_minmax(0,1fr)_auto_34px] items-center gap-x-2 sm:grid-cols-[32px_minmax(0,1fr)_84px_36px]">
      {dragHandle}
      <p className="col-start-2 row-start-1 flex min-w-0 items-center gap-1.5 px-1 text-[11px] font-black uppercase tracking-[.12em] text-[var(--ink-soft)]"><Split size={15} aria-hidden className="shrink-0 text-[var(--accent)]" /><span className="truncate">A/B-spor<span className="font-bold normal-case tracking-normal"> · samme tid</span></span></p>
      {minutes("col-start-3 row-start-1 w-20 sm:w-auto")}
      {menu("col-start-4 row-start-1")}
    </div>
    <section aria-label={TRACK_LABELS.a} className="rounded-xl border border-[var(--success-line)] bg-[var(--success-bg)] p-2">
      <p className="flex h-7 items-center px-1 text-[10px] font-black uppercase tracking-[.12em] text-[var(--success-ink)]">{TRACK_LABELS.a}</p>
      <div className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-x-2 sm:grid-cols-[54px_minmax(0,1fr)]">
        {thumbnail("")}
        <div className="min-w-0">{title(false)}{itemText}<div className="mt-1 min-w-0">{coachPicker}</div></div>
      </div>
    </section>
    <p aria-hidden className="flex items-center gap-3 px-6 text-[11px] font-bold text-[var(--ink-soft)] before:h-px before:flex-1 before:bg-[var(--line)] after:h-px after:flex-1 after:bg-[var(--line)]">eller</p>
    <VariantRow item={item} session={session} onPreview={() => onPreview(itemOnTrack(item, "b"))} onSwap={() => setChoosingVariant(true)} />
    {suggestions("mt-1")}
    {dialogs}
  </div>;

  return <div ref={setNodeRef} style={style} className={cn("grid grid-cols-[28px_44px_minmax(0,1fr)_34px] items-start gap-x-2 gap-y-1.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] p-2.5 sm:gap-y-0", station ? "sm:grid-cols-[32px_54px_minmax(0,1fr)_36px]" : "sm:grid-cols-[32px_54px_minmax(0,1fr)_84px_36px]")}>{dragHandle}{thumbnail("col-start-2 row-start-1 sm:row-span-3")}<div className="col-start-3 row-start-1 min-w-0 self-center sm:self-start">{title(true)}</div><div className="col-span-3 col-start-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-3">{itemText}</div><div className="col-span-3 col-start-2 row-start-3 flex min-w-0 flex-wrap items-center gap-2 sm:contents"><div className="min-w-0 sm:col-start-3 sm:row-start-3">{coachPicker}</div>{minutes("order-first w-20 sm:order-none sm:col-start-4 sm:row-start-1 sm:w-auto")}</div>{menu("col-[-2/-1] row-start-1")}{suggestions("col-span-full row-start-4 mt-1 sm:col-start-3 sm:col-end-[-1]")}{dialogs}</div>;
}

/**
 * The ⋮ menu in an activity's top-right corner (decision 15): «Foreslå
 * alternativ» on an exercise while the plan can still take suggestions, and
 * «Fjern». Suggesting is an editing action, so it lives here and not on the
 * plan view's cards.
 *
 * Closes on Escape (focus back on ⋮), a pointer down outside and after an
 * entry is picked; the arrow keys move between entries. It is its own button,
 * clear of the drag handle's listeners.
 */
function ItemMenu({ item, station, canAddVariant, onAddVariant, canSuggest, onSuggest, onRemove, className }: { item: SessionItem; station?: number; canAddVariant: boolean; onAddVariant(): void; canSuggest: boolean; onSuggest(): void; onRemove(): void; className?: string }) {
  const [open, setOpen] = useState(false);
  const triggerId = `item-menu-${item.id}`;
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, `[data-item-menu="${item.id}"]`, close, () => document.getElementById(triggerId)?.focus());
  const entry = "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]";
  function pick(action: () => void) { setOpen(false); action(); }
  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const entries = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const at = entries.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1 : (at + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length;
    entries[next]?.focus();
  }
  return <div data-item-menu={item.id} className={cn("relative justify-self-end", className)}>
    <button type="button" id={triggerId} aria-haspopup="menu" aria-expanded={open} aria-label={`Valg for ${item.title}`} onClick={() => setOpen(!open)} className={cn("grid h-9 w-9 place-items-center rounded-xl border border-transparent text-[var(--ink-soft)] transition hover:border-[var(--line)] hover:bg-[var(--paper)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] sm:h-10", open && "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]")}><MoreVertical size={17} /></button>
    {open && <div role="menu" aria-label={`Valg for ${item.title}`} onKeyDown={moveFocus} className="absolute right-0 top-[calc(100%+6px)] z-30 w-56 rounded-xl border border-[var(--line)] bg-[var(--surface-raised)] p-1.5 text-sm font-semibold shadow-xl">
      {canAddVariant && <button type="button" role="menuitem" autoFocus onClick={() => pick(onAddVariant)} className={cn(entry, "text-[var(--ink)] hover:bg-[var(--paper)]")}><Split size={16} className="text-[var(--accent)]" />Legg til A/B-spor</button>}
      {canSuggest && <button type="button" role="menuitem" autoFocus={!canAddVariant} onClick={() => pick(onSuggest)} className={cn(entry, "text-[var(--ink)] hover:bg-[var(--paper)]")}><Lightbulb size={16} className="text-[var(--accent)]" />Foreslå alternativ</button>}
      <button type="button" role="menuitem" autoFocus={!canAddVariant && !canSuggest} onClick={() => pick(onRemove)} className={cn(entry, "text-[var(--danger)] hover:bg-[var(--danger-bg)]")}><Trash2 size={16} />{station ? `Fjern stasjon ${station}` : "Fjern"}</button>
    </div>}
  </div>;
}

/** The A or B mark in a thumbnail's corner on an activity with an A/B-spor (decision 16). */
function TrackBadge({ track }: { track: "a" | "b" }) {
  return <span aria-hidden className={cn("absolute bottom-0 left-0 grid h-5 w-5 place-items-center rounded-tr-lg text-[10px] font-black", track === "a" ? "bg-[var(--mint)] text-[var(--ink)]" : "bg-[var(--accent-fill)] text-[var(--on-accent)]")}>{track.toUpperCase()}</span>;
}

/**
 * The B lane of an A/B-spor (decisions 16 and 17): the exercise, its stikkord
 * and its own coaches, in the A lane's order, and a ⋮ menu to swap the
 * exercise or remove the B-spor. The minutes are the activity's, shared by
 * both paths, so they sit in the card's header and not here. The lane has no
 * drag handle: the pair moves as one.
 */
function VariantRow({ item, session, onPreview, onSwap, className }: { item: SessionItem; session: PlannedSession; onPreview(): void; onSwap(): void; className?: string }) {
  const store = useGrep();
  const variant = item.variant;
  if (!variant) return null;
  const members = store.teams.find((team) => team.id === session.teamId)?.members ?? [];
  const shown = itemOnTrack(item, "b");
  return <section aria-label={TRACK_LABELS.b} className={cn("rounded-xl border border-[var(--lilac-line)] bg-[var(--lilac-wash)] p-2", className)}>
    <div className="flex h-7 items-center justify-between gap-2">
      <p className="px-1 text-[10px] font-black uppercase tracking-[.12em] text-[var(--lilac-ink)]">{TRACK_LABELS.b}</p>
      <VariantMenu item={item} onSwap={onSwap} onRemove={() => void store.saveItemVariant(session.id, item.id, null).catch(() => undefined)} />
    </div>
    <div className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-x-2 sm:grid-cols-[54px_minmax(0,1fr)]">
      <button type="button" onClick={onPreview} aria-label={`Vis ${variant.title}`} className="relative h-11 w-11 overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] sm:h-12 sm:w-12">{variant.thumbnailUrl ? <img src={variant.thumbnailUrl} alt="" className="h-full w-full object-cover" /> : <ItemThumbnailPlaceholder item={shown} />}<TrackBadge track="b" /></button>
      <div className="min-w-0">
        <p className="px-1 text-sm font-black leading-5 [overflow-wrap:anywhere]">{variant.title}</p>
        <DebouncedTextarea rows={1} aria-label={`Stikkord for B-spor ${variant.title}`} placeholder="Stikkord for B-spor …" className="mt-0.5 block w-full resize-none rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-xs leading-5 outline-none [field-sizing:content] placeholder:text-[var(--ink-soft)] focus:border-[var(--line)] focus:bg-[var(--paper)]" value={variant.coachingNotes} onSave={(value) => store.updateItemVariant(session.id, item.id, { coachingNotes: value })} />
        {/* The B-spor's own coaches: the team is split, and somebody runs each half. The id is the picker's own, kept apart from the A-spor's. */}
        <div className="mt-1 min-w-0"><CoachPicker item={{ ...shown, id: `${item.id}-b`, title: `B-spor ${variant.title}` }} members={members} onChange={(coachIds) => void store.updateItemVariant(session.id, item.id, { assignedCoachIds: coachIds }).catch(() => undefined)} /></div>
      </div>
    </div>
  </section>;
}

/** «Bytt øvelse» and «Fjern B-spor», with the activity menu's keyboard and dismiss behaviour. */
function VariantMenu({ item, onSwap, onRemove }: { item: SessionItem; onSwap(): void; onRemove(): void }) {
  const [open, setOpen] = useState(false);
  const triggerId = `variant-menu-${item.id}`;
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, `[data-variant-menu="${item.id}"]`, close, () => document.getElementById(triggerId)?.focus());
  const entry = "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]";
  function pick(action: () => void) { setOpen(false); action(); }
  return <div data-variant-menu={item.id} className="relative justify-self-end">
    <button type="button" id={triggerId} aria-haspopup="menu" aria-expanded={open} aria-label={`Valg for B-spor ${item.variant?.title ?? ""}`} onClick={() => setOpen(!open)} className={cn("grid h-9 w-9 place-items-center rounded-xl border border-transparent text-[var(--ink-soft)] transition hover:border-[var(--line)] hover:bg-[var(--paper)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] sm:h-10", open && "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]")}><MoreVertical size={17} /></button>
    {open && <div role="menu" aria-label="Valg for B-spor" className="absolute right-0 top-[calc(100%+6px)] z-30 w-56 rounded-xl border border-[var(--line)] bg-[var(--surface-raised)] p-1.5 text-sm font-semibold shadow-xl">
      <button type="button" role="menuitem" autoFocus onClick={() => pick(onSwap)} className={cn(entry, "text-[var(--ink)] hover:bg-[var(--paper)]")}><Library size={16} className="text-[var(--accent)]" />Bytt øvelse</button>
      <button type="button" role="menuitem" onClick={() => pick(onRemove)} className={cn(entry, "text-[var(--danger)] hover:bg-[var(--danger-bg)]")}><Trash2 size={16} />Fjern B-spor</button>
    </div>}
  </div>;
}

/**
 * The activity's words on its card, opening the dialog that edits them: a
 * custom activity's one-line description and the stikkord as bullets. A
 * library exercise's description is the library's full instructions, which
 * the preview behind the thumbnail already shows, so the card leaves it out.
 */
function ItemText({ item, fromLibrary, station, onEdit }: { item: SessionItem; fromLibrary: boolean; station?: number; onEdit(): void }) {
  const description = fromLibrary ? "" : item.description.trim();
  const points = noteLines(item.coachingNotes);
  const name = station ? `stasjon ${station}` : item.title;
  if (!description && !points.length) {
    const action = fromLibrary ? "Legg til stikkord" : "Legg til beskrivelse og stikkord";
    return <button type="button" onClick={onEdit} aria-label={`${action} for ${name}`} className="flex h-7 items-center gap-1 rounded-lg px-1 text-xs font-semibold text-[var(--ink-soft)] transition hover:bg-[var(--paper)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"><Plus size={13} />{fromLibrary ? "Stikkord" : "Beskrivelse og stikkord"}</button>;
  }
  return <button type="button" onClick={onEdit} className="group/text relative mt-0.5 block w-full rounded-lg py-1 pl-1 pr-6 text-left text-xs leading-5 text-[var(--ink-soft)] transition hover:bg-[var(--paper)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
    <span className="sr-only">Rediger {name}: </span>
    {description && <span className="block">{description}</span>}
    {points.length > 0 && <PointList points={points} className={cn("font-semibold text-[var(--ink)]", description && "mt-1")} />}
    <Pencil size={12} aria-hidden="true" className="absolute right-1.5 top-1.5 opacity-0 transition group-hover/text:opacity-60 group-focus-visible/text:opacity-60" />
  </button>;
}

/**
 * Who runs this activity: one coach, a pair at a busy station, or nobody — in
 * which case the whole coaching team does. The answer is a set, so this is a
 * menu of checkboxes rather than a select, and it stays open while coaches are
 * ticked, as the shortlist menu does: putting two on a station is two taps,
 * not two trips through a picker. The trigger reads as a button either way — a
 * dashed call to action while nobody is named, a solid chip with their avatars
 * once somebody is.
 *
 * A coach who has since left the team stays ticked under a neutral name
 * (`coachAssignmentOptions`), so the chip never claims nobody is responsible
 * while the stored assignment says otherwise, and they can still be taken off.
 */
function CoachPicker({ item, members, onChange }: { item: SessionItem; members: readonly Profile[]; onChange(coachIds: string[]): void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const triggerId = `coach-picker-${item.id}`;
  useDismissable(open, `[data-coach-picker="${item.id}"]`, close, () => document.getElementById(triggerId)?.focus());
  const options = coachAssignmentOptions(item, members);
  const chosen = options.filter((option) => item.assignedCoachIds.includes(option.id));
  const names = coachNameList(chosen.map((coach) => coach.fullName));
  return <span data-coach-picker={item.id} className="relative mt-1 inline-flex max-w-full">
    <button type="button" id={triggerId} aria-haspopup="true" aria-expanded={open} aria-label={`Ansvarlig trener for ${item.title}${chosen.length ? `: ${names}` : ""}`} onClick={() => setOpen(!open)} className={cn("inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border pl-1 pr-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]", chosen.length ? "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--ink)]" : "border-dashed border-[var(--line-strong)] bg-transparent text-[var(--ink-soft)] hover:border-[var(--ink)] hover:text-[var(--ink)]", open && chosen.length > 0 && "border-[var(--ink)]")}>
      {chosen.length ? <AvatarStack people={chosen.slice(0, 3)} /> : <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--paper-deep)]"><UserRoundPlus size={13} /></span>}
      <span className="truncate">{chosen.length ? names : "Legg til trener"}</span>
      <ChevronDown size={14} className={cn("shrink-0 opacity-55 transition", open && "rotate-180")} />
    </button>
    {open && <div role="menu" aria-label={`Ansvarlige trenere for ${item.title}`} className="grep-pop grep-pop-left absolute left-0 top-[calc(100%+6px)] z-30 w-56 rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] p-1.5 text-left shadow-xl">
      <p aria-hidden="true" className="px-2.5 pb-1 pt-1.5 text-[10px] font-black uppercase tracking-[.09em] text-[var(--ink-soft)]">Ansvarlige trenere</p>
      {options.length ? <ul role="none" className="max-h-64 overflow-y-auto overscroll-contain thin-scrollbar">
        {options.map((coach, index) => {
          const checked = item.assignedCoachIds.includes(coach.id);
          return <li role="none" key={coach.id}><button type="button" role="menuitemcheckbox" aria-checked={checked} aria-label={coach.fullName} onClick={() => onChange(toggleAssignedCoach(item.assignedCoachIds, coach.id))} style={{ animationDelay: `${Math.min(index * 14, 90)}ms` }} className="grep-pop-row flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-sm font-semibold hover:bg-[var(--hover-wash-strong)]">
            <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-md border transition", checked ? "border-[var(--accent)] bg-[var(--accent-fill)] text-[var(--on-accent)]" : "border-[var(--line)] bg-[var(--surface-raised)]")}>{checked && <Check size={13} strokeWidth={3} />}</span>
            <Avatar name={coach.fullName} initials={coach.initials} color={coach.color} size="sm" />
            <span className="min-w-0 flex-1 truncate">{coach.fullName}</span>
          </button></li>;
        })}
      </ul> : <p className="px-2.5 pb-2 text-sm leading-5 text-[var(--ink-soft)]">Laget har ingen trenere ennå.</p>}
      {chosen.length > 1 && <>
        <div role="separator" className="my-1.5 h-px bg-[var(--line)]" />
        <button type="button" role="menuitem" onClick={() => onChange([])} className="flex w-full items-center rounded-xl px-2.5 py-2 text-left text-sm font-bold text-[var(--ink-soft)] hover:bg-[var(--hover-wash-strong)] hover:text-[var(--ink)]">Fjern alle</button>
      </>}
    </div>}
  </span>;
}

/**
 * A minutes field that saves when the coach is done with it — on blur or
 * Enter — clamped to what the database accepts. Saving every keystroke made it
 * impossible to retype: an emptied field saved 1 and showed it, so backspacing
 * «10» to type «8» landed on 18, and a number past the column's check was
 * refused while the screen kept showing it. An emptied field puts the saved
 * value back. While nobody is typing it shows the stored value, so a
 * collaborator's change still comes through.
 */
function MinutesInput({ value, min, max, onCommit, onBlur, onKeyDown, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "min" | "max" | "type"> & { value: number; min: number; max: number; onCommit(minutes: number): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft === null) return;
    const typed = Math.round(Number(draft));
    const minutes = draft.trim() && Number.isFinite(typed) ? Math.min(max, Math.max(min, typed)) : value;
    setDraft(null);
    if (minutes !== value) onCommit(minutes);
  }
  return <input {...props} type="number" min={min} max={max} value={draft ?? value} onChange={(event) => setDraft(event.target.value)} onBlur={(event) => { commit(); onBlur?.(event); }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); onKeyDown?.(event); }} />;
}

function AutoField({ value, onSave, className, ariaLabel, required, maxLength }: { value: string; onSave(value: string): Promise<void>; className?: string; ariaLabel: string; required?: boolean; maxLength?: number }) {
  return <DebouncedInput value={value} onSave={onSave} aria-label={ariaLabel} required={required} maxLength={maxLength} className={cn("w-full rounded-lg border-0 bg-transparent px-1 outline-none focus:bg-[var(--paper)]", className)} />;
}
// `required` is for the titles the database checks with
// `char_length(trim(title)) between 1 and …`. Renaming «Ny aktivitet» starts by
// emptying the field, and a pause there used to save the blank title — refused
// with «Handlingen kunne ikke fullføres» while the name typed next saved fine.
// A blank field is never saved, and leaving it blank puts the saved title back.
// Saves `local` once typing pauses. An edit still waiting on the timer when the
// coach leaves the field — or the page: the back arrow is one tap away — is
// saved then rather than dropped, since the header has been saying «Alle
// endringer er lagret» the whole time. `skip` holds back a value that must not
// be saved at all.
function useDebouncedSave(local: string, value: string, skip: boolean, onSave: (value: string) => Promise<void>) {
  const saveRef = useRef(onSave); const pending = useRef<string | null>(null);
  useEffect(() => { saveRef.current = onSave; }, [onSave]);
  // The timer goes through `flush` too, so a blur that already saved leaves it nothing to do.
  const flush = useCallback(() => { const next = pending.current; if (next === null) return; pending.current = null; void saveRef.current(next); }, []);
  useEffect(() => {
    if (local === value || skip) { pending.current = null; return; }
    pending.current = local;
    const timer = window.setTimeout(flush, 550);
    return () => window.clearTimeout(timer);
  }, [flush, local, skip, value]);
  useEffect(() => flush, [flush]);
  return flush;
}
function DebouncedInput({ value, onSave, onBlur, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: string; onSave(value: string): Promise<void> }) {
  const [local, setLocal] = useState(value);
  const blank = Boolean(props.required) && !local.trim();
  useEffect(() => { const timer = window.setTimeout(() => setLocal(value), 0); return () => window.clearTimeout(timer); }, [value]);
  const flush = useDebouncedSave(local, value, blank, onSave);
  return <input {...props} value={local} onChange={(event) => setLocal(event.target.value)} onBlur={(event) => { if (blank) setLocal(value); else flush(); onBlur?.(event); }} />;
}
function DebouncedTextarea({ value, onSave, onBlur, ...props }: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & { value: string; onSave(value: string): Promise<void> }) {
  const [local, setLocal] = useState(value);
  useEffect(() => { const timer = window.setTimeout(() => setLocal(value), 0); return () => window.clearTimeout(timer); }, [value]);
  const flush = useDebouncedSave(local, value, false, onSave);
  return <textarea {...props} value={local} onChange={(event) => setLocal(event.target.value)} onBlur={(event) => { flush(); onBlur?.(event); }} />;
}
