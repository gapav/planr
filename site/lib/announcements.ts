/**
 * «Nyhet» — a feature the maintainer has chosen to tell coaches about, with
 * pictures (decision 18). Adding an entry here, newest first, is the only thing
 * that opens the dialog; a version bump (decision 7) announces nothing.
 *
 * Only the newest entry is ever shown, once per device. `id` is stable and never
 * reused: changing it shows the announcement again to everyone who closed it.
 * Screenshots live under `public/whats-new/<folder>/`, light theme, captured
 * from the running app; `announcements.test.ts` checks every file exists.
 */
export type AnnouncementSlide = {
  /** Served path, e.g. `/whats-new/nivainndeling/1-split.png`. */
  image: string;
  /** The image's intrinsic size, so the dialog does not jump while it loads. */
  width: number;
  height: number;
  alt: string;
  caption: string;
};

export type Announcement = {
  id: string;
  /** ISO date (YYYY-MM-DD) it went out. A coach whose account is newer never sees it. */
  date: string;
  title: string;
  intro: string;
  slides: AnnouncementSlide[];
};

export const ANNOUNCEMENTS: readonly Announcement[] = [
  {
    id: "2026-11-nivainndeling",
    date: "2026-11-29",
    title: "Nyhet: Nivåinndeling",
    intro: "Nå kan du dele en øvelse i to nivåer, så hele laget trener samtidig, hver på sitt nivå.",
    slides: [
      {
        image: "/whats-new/nivainndeling/1-split.png",
        width: 1224, height: 808,
        alt: "Et nivådelt øvelseskort i øktplanleggeren: A · Grunnleggende i grønt og B · Avansert i lilla, med «eller» mellom dem og hver sin ansvarlige trener.",
        caption: "En nivådelt øvelse har to spor: A · Grunnleggende i grønt og B · Avansert i lilla. Begge bruker de samme minuttene.",
      },
      {
        image: "/whats-new/nivainndeling/2-menu.png",
        width: 1240, height: 446,
        alt: "⋮-menyen på et øvelseskort i øktplanleggeren, med valgene «Del på nivå», «Foreslå alternativ» og «Fjern».",
        caption: "Velg «Del på nivå» i ⋮-menyen på en øvelse når du redigerer en plan, og velg øvelsen for dem som trenger mer utfordring.",
      },
      {
        image: "/whats-new/nivainndeling/3-switch.png",
        width: 1508, height: 456,
        alt: "En nivådelt øvelse i økta, med en bryter mellom A · Grunnleggende og B · Avansert over øvelsen.",
        caption: "I økta bytter du mellom A og B med en bryter, og hvert spor har sin egen ansvarlige trener.",
      },
    ],
  },
];

/**
 * The announcement this device should show, or `null`.
 *
 * Only the newest counts: a coach who missed several is shown the latest and
 * nothing older. A coach whose account was created after the announcement's
 * date never sees it — the feature was there from their first day. An unknown
 * creation date shows it.
 */
export function announcementToShow(seenId: string | null, accountCreatedAt: string | null | undefined, announcements: readonly Announcement[]): Announcement | null {
  const newest = announcements[0];
  if (!newest || newest.id === seenId) return null;
  if (accountCreatedAt && accountCreatedAt.slice(0, 10) > newest.date) return null;
  return newest;
}

/**
 * Which announcement this browser last showed. Per device (decision 18), and
 * storage can throw (Safari private mode), so a read that fails returns
 * `false`: the shell then shows nothing rather than show it on every load.
 * `null` means storage works and holds nothing.
 *
 * Shaped for `useSyncExternalStore`: the snapshot is a primitive, and the
 * server snapshot is `false`, so nothing opens before the browser has looked.
 */
export const SEEN_ANNOUNCEMENT_KEY = "grep-seen-announcement";

export function readSeenAnnouncement(): string | null | false {
  try { return window.localStorage.getItem(SEEN_ANNOUNCEMENT_KEY); }
  catch { return false; }
}

const listeners = new Set<() => void>();

export function subscribeSeenAnnouncement(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === SEEN_ANNOUNCEMENT_KEY || event.key === null) listener(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

export function rememberSeenAnnouncement(id: string) {
  try { window.localStorage.setItem(SEEN_ANNOUNCEMENT_KEY, id); } catch { /* it shows again next time */ }
  listeners.forEach((listener) => listener());
}
