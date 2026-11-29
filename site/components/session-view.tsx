"use client";
/* eslint-disable @next/next/no-img-element -- session thumbnails snapshot arbitrary library media */

import { ArrowLeft, Calendar, CirclePlay, Clock3, Eye, LayoutList, MapPin, MessageCircle, Pencil, Printer, Sparkles, Target } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AppShell } from "./app-shell";
import { BlockNote } from "./block-note";
import { blockGlyph } from "./block-presets";
import { useGrep } from "./app-provider";
import { ExerciseDetail, sessionItemDetailSubject } from "./exercise-detail";
import { ItemThumbnailPlaceholder } from "./exercise-thumbnail";
import { HelpTip } from "./help-tip";
import { ItemSuggestions } from "./item-suggestions";
import { WorkoutSession } from "./live-session";
import { TrackSwitch } from "./track-switch";
import { CopySessionDialog, SessionMenu } from "./session-actions";
import { TeamCrest } from "./team-crest";
import { AvatarStack, Button, EmptyState, LoadingState, PointList, Tag } from "./ui";
import { useSessionRealtime } from "@/hooks/use-session-realtime";
import { assignedCoaches, blockClock, blockDuration, coachNameList, isStationBlock, sessionDuration, sessionSchedule, stationRotation } from "@/lib/session";
import type { Profile, SessionItem } from "@/lib/types";
import { clockTime, cn, formatSessionDate, minutesLabel, noteLines } from "@/lib/utils";
import { itemOnTrack, TRACK_LABELS, type VariantTrack } from "@/lib/variant";

/**
 * `/sessions/<id>` is where the calendar sends a coach, so it reads the plan
 * rather than opening it for editing: the common thing to do with a session is
 * look at it, and every field in the builder saves the moment it is touched.
 * Editing is one click away at `/sessions/<id>/edit`. A started or finished
 * plan is locked in the database, so it keeps going to the workout view, which
 * is the read-only screen it already has.
 *
 * A global admin reading another team's plan from /admin gets this view with
 * every action removed: RLS lets them read the plan and nothing more.
 */
export function SessionViewScreen({ sessionId }: { sessionId: string }) {
  const { sessions, adminSessions } = useGrep();
  const session = sessions.find((entry) => entry.id === sessionId);
  if (!session && adminSessions.some((entry) => entry.id === sessionId)) return <SessionView sessionId={sessionId} readOnly />;
  return session?.status === "in_progress" || session?.status === "completed" ? <WorkoutSession sessionId={sessionId} /> : <SessionView sessionId={sessionId} />;
}

const headerAction = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition hover:-translate-y-0.5";
const headerPrimary = "bg-[var(--grep-apricot)] text-[var(--on-bright)] hover:bg-[var(--apricot-hover)]";
const headerSecondary = "border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--ink)]";

const statusLabel = { draft: "Øktutkast", published: "Publisert", in_progress: "Pågår", completed: "Gjennomført" } as const;

export function SessionView({ sessionId, readOnly = false }: { sessionId: string; readOnly?: boolean }) {
  const store = useGrep();
  const session = (readOnly ? store.adminSessions : store.sessions).find((entry) => entry.id === sessionId);
  const [previewItem, setPreviewItem] = useState<SessionItem | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  // A reader is a collaborator too: presence keeps them out of nobody's way and
  // a broadcast from whoever is editing refreshes the plan under them.
  // A read-only admin is not a collaborator: the topic would refuse them anyway.
  useSessionRealtime(sessionId, readOnly ? null : store.user, null, () => store.reloadSession(sessionId), store.isDemoMode);
  // The morning email's link and a refresh both land here before the workspace
  // has loaded; only a settled workspace can say the plan is gone.
  if (!session) return <AppShell><div className="mx-auto max-w-3xl px-5 py-20">{store.workspaceLoaded ? <EmptyState icon={<Calendar size={23} />} title="Økten ble ikke funnet" body="Den kan ha blitt slettet eller tilhøre et annet lag." action={<Link href="/sessions" className="font-bold underline">Tilbake til øktkalenderen</Link>} /> : <LoadingState>Henter økten …</LoadingState>}</div></AppShell>;

  const sessionTeam = readOnly ? store.adminTeams.find((team) => team.id === session.teamId) : store.teams.find((team) => team.id === session.teamId);
  const backHref = readOnly ? `/admin/teams/${session.teamId}?vis=sessions` : "/sessions";
  const schedule = sessionSchedule(session);
  const builtMinutes = sessionDuration(session);
  const difference = builtMinutes - session.plannedDurationMinutes;

  return <AppShell><div data-print="sheet" className="min-h-screen pb-24">
    <header data-print="hide" className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--paper)]/92 px-4 py-3 backdrop-blur-xl sm:px-7"><div className="mx-auto flex max-w-[1000px] items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3"><Link href={backHref} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl hover:bg-[var(--hover-wash-strong)]" aria-label={readOnly ? "Tilbake til lagets økter" : "Tilbake til øktkalenderen"}><ArrowLeft size={20} /></Link><div className="min-w-0"><p className="truncate text-sm font-black">{session.title}</p><p className="mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-soft)]"><Eye size={12} />{readOnly ? `Kun lesing${sessionTeam ? ` · ${sessionTeam.shortName}` : ""}` : "Visning"}</p></div></div>
      {readOnly ? <Button variant="secondary" onClick={() => window.print()}><Printer size={16} /><span className="hidden sm:inline">Skriv ut</span></Button> : <div className="flex items-center gap-2">
        {/* Apricot marks the one next step: finishing a draft, or running a
            published plan. The other is an ordinary outlined button. */}
        <Link href={`/sessions/${sessionId}/live`} className={cn(headerAction, session.status === "draft" ? headerSecondary : headerPrimary)}><CirclePlay size={17} /><span className="hidden sm:inline">Start økten</span><span className="sm:hidden">Start</span></Link>
        <Link href={`/sessions/${sessionId}/edit`} className={cn(headerAction, session.status === "draft" ? headerPrimary : headerSecondary)}><Pencil size={16} />Rediger</Link>
        <SessionMenu session={session} open={menuOpen} onOpenChange={setMenuOpen} onCopy={() => setCopying(true)} onPrint={() => window.print()} />
      </div>}
    </div></header>

    <div data-print="body" className="mx-auto max-w-[1000px] px-4 pt-7 sm:px-7">
      <section className="rounded-[26px] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[0_8px_30px_rgba(16,32,29,.04)] sm:p-7">
        <div className="flex flex-wrap items-center gap-2.5">{sessionTeam && <TeamCrest team={sessionTeam} />}<Tag tone={session.status === "draft" ? "neutral" : "green"}>{statusLabel[session.status]}</Tag>{!readOnly && <HelpTip topic="session-publish" />}</div>
        <h1 className="mt-3 text-3xl font-black tracking-[-.045em] sm:text-4xl">{session.title}</h1>
        <dl className="mt-6 grid gap-4 border-t border-[var(--line)] pt-6 sm:grid-cols-2">
          <Detail icon={<Calendar size={17} />} label="Dato og klokkeslett" value={formatSessionDate(session.startsAt)} />
          <Detail icon={<MapPin size={17} />} label="Sted" value={session.venue || "Ikke angitt"} />
          <Detail icon={<Clock3 size={17} />} label="Planlagt varighet" value={minutesLabel(session.plannedDurationMinutes)} />
          <Detail icon={<Target size={17} />} label="Mål for økten" value={session.objective || "Ikke angitt"} />
        </dl>
        {session.blocks.length > 0 && <div className="mt-6 rounded-2xl bg-[var(--paper)] p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-xs font-black uppercase tracking-[.13em] text-[var(--ink-soft)]">Planlagt innhold</p><p className="text-sm font-black">{builtMinutes} av {session.plannedDurationMinutes} min</p></div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--paper-deep)]"><div className={cn("h-full rounded-full", difference > 0 ? "bg-[var(--accent-fill)]" : "bg-[var(--success-fill)]")} style={{ width: `${Math.min(100, Math.round((builtMinutes / session.plannedDurationMinutes) * 100))}%` }} /></div>
          <p className="mt-2.5 text-xs font-semibold leading-5 text-[var(--ink-soft)]">{difference === 0 ? "Øktplanen samsvarer med planlagt varighet." : difference > 0 ? `${difference} minutter over planlagt tid.` : `${Math.abs(difference)} minutter er fortsatt ledige.`}</p>
        </div>}
      </section>

      <section data-print="plan" className="mt-8">
        <div className="flex items-end justify-between gap-4"><div><p className="text-xs font-black uppercase tracking-[.15em] text-[var(--accent)]">Øktplan</p><h2 className="mt-2 text-3xl font-black tracking-[-.045em]">{session.blocks.length} {session.blocks.length === 1 ? "bolk" : "bolker"}</h2></div><span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink-soft)]"><LayoutList size={16} />{minutesLabel(builtMinutes)}</span></div>
        {session.blocks.length ? <div data-print="blocks" className="mt-6 grid gap-5">{session.blocks.map((block, index) => { const stations = isStationBlock(block); const clock = blockClock(schedule, block.id); return <article key={block.id} data-print="block" className="overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--surface)] shadow-[0_7px_24px_rgba(16,32,29,.04)]">
          <header data-print="block-head" className="flex items-center gap-3 border-b border-[var(--line)] p-4 sm:px-5">{clock ? <span className="shrink-0 rounded-xl bg-[var(--paper-deep)] px-2 py-1.5 text-xs font-black tabular-nums">{clockTime(clock.startsAt)}</span> : <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[var(--paper-deep)] text-xs font-black">{index + 1}</span>}{blockGlyph(block)}<h3 className="min-w-0 flex-1 truncate text-lg font-black">{block.title}</h3>{stations && <span className="hidden shrink-0 rounded-full bg-[var(--paper-deep)] px-2.5 py-1 text-[11px] font-black sm:inline-block">{block.items.length} × {stationRotation(block)} min</span>}<span className="shrink-0 rounded-full bg-[var(--hover-wash-strong)] px-2.5 py-1 text-xs font-black">{blockDuration(block)} min</span></header>
          {stations && <p className="border-b border-[var(--line)] px-4 py-2.5 text-xs font-bold text-[var(--ink-soft)] sm:px-5">Øvelsene går samtidig — laget deles i {block.items.length} grupper og roterer hvert {stationRotation(block)}. minutt.</p>}
          {block.notes && <BlockNote notes={block.notes} />}
          <div className="grid gap-2.5 p-3 sm:p-4">{block.items.length ? block.items.map((item, itemIndex) => <div key={item.id} data-print="item" className="rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] transition hover:border-[var(--ink)]">{item.variant ? <PlanItemTracks item={item} stations={stations} itemIndex={itemIndex} members={sessionTeam?.members ?? []} onPreview={setPreviewItem} /> : <PlanItemBody item={item} stations={stations} itemIndex={itemIndex} members={sessionTeam?.members ?? []} onPreview={setPreviewItem} />}{/* «Foreslå alternativ» (decision 14): outside the button, which opens the activity, and off the paper. */}<ItemSuggestions session={session} item={item} members={sessionTeam?.members ?? []} readOnly={readOnly} className="px-3 pb-3 sm:pl-[4.5rem]" /></div>) : <p className="py-6 text-center text-sm text-[var(--ink-soft)]">{stations ? "Ingen stasjoner i denne bolken." : "Ingen aktiviteter i denne bolken."}</p>}</div>
        </article>; })}</div> : <div className="mt-6">{readOnly ? <EmptyState icon={<Sparkles size={22} />} title="Planen er tom" body="Laget har ikke lagt inn noen bolker i økten ennå." /> : <EmptyState icon={<Sparkles size={22} />} title="Planen er tom" body="Økten har ingen bolker ennå. Åpne den i redigering for å bygge den opp." action={<Link href={`/sessions/${sessionId}/edit`}><Button><Pencil size={16} />Rediger økten</Button></Link>} />}</div>}
      </section>

      {session.notes && <section className="mt-8 rounded-[24px] border border-[var(--line)] bg-[var(--surface)] p-5"><h2 className="font-black">Generelle notater</h2><p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-[var(--ink-soft)]">{session.notes}</p></section>}
    </div>

    {copying && <CopySessionDialog session={session} onClose={() => setCopying(false)} />}
    <ExerciseDetail key={previewItem?.id ?? "none"} exercise={previewItem ? sessionItemDetailSubject(previewItem) : null} onClose={() => setPreviewItem(null)} />
  </div></AppShell>;
}

/**
 * One activity's face in the plan: thumbnail, title, minutes, description,
 * stikkord and coach. The whole of it opens the exercise.
 */
function PlanItemBody({ item, stations, itemIndex, members, onPreview }: { item: SessionItem; stations: boolean; itemIndex: number; members: Profile[]; onPreview(item: SessionItem): void }) {
  return <button type="button" onClick={() => onPreview(item)} aria-label={`Vis ${item.title}`} className="group flex w-full items-start gap-3 rounded-2xl p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
            <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl sm:h-12 sm:w-12">{item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" className="h-full w-full object-cover" /> : <ItemThumbnailPlaceholder item={item} />}<span className="absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition group-hover:opacity-100"><span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface-raised)]/90"><Eye size={14} /></span></span>{stations && <span className="absolute left-0 top-0 grid h-5 w-5 place-items-center rounded-br-lg bg-[var(--ink)] text-[10px] font-black text-[var(--paper)]">{itemIndex + 1}</span>}</span>
            <span className="min-w-0 flex-1"><span className="flex items-start justify-between gap-3"><strong className="text-[15px] tracking-[-.015em]">{item.title}</strong>{!stations && <span className="shrink-0 text-sm font-black text-[var(--ink-soft)]">{item.durationMinutes} min</span>}</span>{item.description && <span className="clamp-2 mt-1 block text-sm leading-6 text-[var(--ink-soft)]">{item.description}</span>}{item.coachingNotes && <span data-print="cue" className="mt-2 flex gap-2"><MessageCircle size={15} aria-hidden="true" className="mt-[5px] shrink-0 text-[var(--accent)]" /><span className="min-w-0 flex-1"><span className="sr-only">Stikkord: </span>{noteLines(item.coachingNotes).length === 1 ? <span className="block text-sm font-semibold leading-6 text-[var(--ink)]">{noteLines(item.coachingNotes)[0]}</span> : <PointList points={noteLines(item.coachingNotes)} className="text-sm font-semibold leading-6 text-[var(--ink)]" />}</span></span>}<ItemCoach item={item} members={members} /></span>
          </button>;
}

/**
 * An activity with an A/B-spor (decision 16): the switch, and the path it is
 * on. Both paths are rendered so the printed plan can carry both — on screen
 * the other one is hidden, and in print the switch goes and each path gets
 * its label.
 */
function PlanItemTracks({ item, stations, itemIndex, members, onPreview }: { item: SessionItem; stations: boolean; itemIndex: number; members: Profile[]; onPreview(item: SessionItem): void }) {
  const [track, setTrack] = useState<VariantTrack>("a");
  return <>
    <TrackSwitch title={item.title} track={track} onChange={setTrack} className="mx-3 mt-3" />
    {(["a", "b"] as const).map((entry) => <div key={entry} data-print="track" className={cn(track !== entry && "hidden")}>
      <p data-print="track-label" className="hidden px-3 pt-3 text-[10px] font-black uppercase tracking-[.12em] text-[var(--ink-soft)]">{TRACK_LABELS[entry]}</p>
      <PlanItemBody item={itemOnTrack(item, entry)} stations={stations} itemIndex={itemIndex} members={members} onPreview={onPreview} />
    </div>)}
  </>;
}

/**
 * Who runs the activity. Silent when nobody was named — most activities are run
 * by the whole coaching team, and a row of "Ingen ansvarlig" would drown out the
 * few that were handed to someone.
 */
function ItemCoach({ item, members }: { item: SessionItem; members: Profile[] }) {
  const coaches = assignedCoaches(item, members);
  if (!coaches.length) return null;
  return <span className="mt-2 flex items-center gap-1.5"><AvatarStack people={coaches} /><span className="text-xs font-bold text-[var(--ink-soft)]">{coachNameList(coaches.map((coach) => coach.fullName))}</span></span>;
}

function Detail({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--paper-deep)] text-[var(--ink-soft)]">{icon}</span><span className="min-w-0"><dt className="text-[10px] font-black uppercase tracking-[.12em] text-[var(--ink-soft)]">{label}</dt><dd className="mt-0.5 text-sm font-bold leading-6">{value}</dd></span></div>;
}
