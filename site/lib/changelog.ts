/**
 * What has changed in Grep, newest first — decision 7. `RELEASES[0].version`
 * is the running version and must equal `site/package.json`'s `version`;
 * `changelog.test.ts` checks both.
 *
 * A minor or major release adds an entry here with highlights a coach can act
 * on: short, concrete Norwegian about what they can do now, not which parts of
 * the code changed. A patch adds nothing. Since decision 18 no release is
 * shown to coaches at all: what they are told about is chosen by hand in
 * `announcements.ts`.
 */
export type Release = {
  version: string;
  /** ISO date (YYYY-MM-DD) the release reached production. */
  date: string;
  highlights: string[];
};

export const RELEASES: readonly Release[] = [
  {
    version: "1.8.0",
    date: "2026-11-29",
    highlights: [
      "Grep forteller deg om nye funksjoner med bilder, når det er noe verdt å vise. Den første er nivåinndeling.",
    ],
  },
  {
    version: "1.7.0",
    date: "2026-11-29",
    highlights: [
      "En nivådelt øvelse vises nå som to tydelige nivåer når du redigerer en plan: A · Grunnleggende i grønt og B · Avansert i lilla.",
      "Minuttene står øverst på kortet, fordi begge nivåene bruker samme tid. Begge nivåene har stikkord og ansvarlig trener på samme sted.",
    ],
  },
  {
    version: "1.6.0",
    date: "2026-11-24",
    highlights: [
      "Når du redigerer en plan, velger du «Foreslå alternativ» i ⋮-menyen på en øvelse for å foreslå en annen øvelse fra øvelsesbanken, gjerne med en kort kommentar.",
      "Kortet viser hvor mange forslag øvelsen har, hvem som foreslo dem og hvorfor.",
      "Med «Bytt» setter hvem som helst på trenerteamet inn forslaget — tid, stikkord og ansvarlige trenere blir stående.",
    ],
  },
  {
    version: "1.5.0",
    date: "2026-11-23",
    highlights: [
      "Grep lagrer ikke lenger noen opplysninger om spillerne. Det som var lagret, er slettet.",
      "Du starter økten med én knapp, «Start økten», uten noe oppsett først.",
      "Lagsiden åpner nå på «Trenere».",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-11-18",
    highlights: [
      "Øktplanleggeren fungerer nå på mobil: øvelsene stables, og tidskontrollen følger med nederst på skjermen mens du planlegger.",
      "Stikkordene står tydeligere i økta, og utkast og «Legg til trener» er ikke lenger farget som advarsler.",
      "Har du et utkast som venter, ligger det klart under «Kommende» med en snarvei tilbake til planen.",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-11-17",
    highlights: [
      "Nytt i menyen: Håndballskolen, med temaer og konsepter laget for både trenere og spillere.",
      "Det første temaet er utgruppert forsvar for 11-åringer.",
      "Trykk «Vis på storskjerm» for å vise temaet under spillermøter!",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-11-12",
    highlights: [
      "Når du legger til øvelser i en økt, kan du nå filtrere på undertema, akkurat som i øvelsesbanken.",
      "Vinduet står åpent mens du legger til, så du kan fylle en hel bolk på én gang. Trykk «Ferdig» når du er klar.",
      "Øvelsene viser undertema og aldersgruppe, og alder er forhåndsvalgt etter laget ditt.",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-11-12",
    highlights: [
      "Hvert tema i øvelsesbanken har fått undertema. Under Angrep finner du for eksempel Teknikk, Kast og mottak og Finter, så du kommer raskere til riktig øvelse.",
      "Åpne et tema i filteret for å velge ett eller flere undertema. Tallet ved siden av viser hvor mange øvelser som passer.",
      "Øvelseskortene viser undertemaet øverst, så du ser med en gang hva øvelsen trener.",
    ],
  },
  // Production as it stood when Grep got a version number. Nothing to
  // announce: a coach who has never seen the dialog counts as having seen this.
  { version: "1.0.0", date: "2026-11-12", highlights: [] },
];

export const CURRENT_VERSION = RELEASES[0].version;
