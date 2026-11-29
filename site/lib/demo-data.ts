import { COACH_AVATAR_PEER, COACH_AVATAR_SELF } from "./team-palette";
import type { Exercise, ExerciseCollection, FocusPeriod, PlannedSession, Profile, Team, TeamFixture, WarmupRoutine } from "./types";

export const demoUser: Profile = {
  id: "user-gard", email: "gard@fjordvik.no", fullName: "Gard Pavel", initials: "GP", color: COACH_AVATAR_SELF, isGlobalAdmin: true, teamRole: "admin",
};

export const demoProfiles: Profile[] = [
  demoUser,
  { id: "user-nora", email: "nora@fjordvik.no", fullName: "Nora Vik", initials: "NV", color: COACH_AVATAR_PEER, teamRole: "coach" },
  { id: "user-sam", email: "sam@fjordvik.no", fullName: "Sam Østby", initials: "SØ", color: COACH_AVATAR_PEER, teamRole: "coach" },
];

export const demoTeams: Team[] = [
  { id: "team-senior", name: "Fjordvik HK — Senior kvinner", shortName: "Senior kvinner", logoUrl: null, role: "admin", members: demoProfiles },
  { id: "team-u16", name: "Fjordvik HK — Jenter 16", shortName: "Jenter 16", logoUrl: null, role: "coach", members: [demoUser, demoProfiles[1]] },
];

// The demo calendar carries the two sub-teams the age group is split into, so
// the colour coding and the team filter have something to show without a file.
// Fjordvik Rød plays twice on 12 September in the same hall, the way this age
// group actually plays, so the match-day grouping has something to show; and
// the club's own hall is Sofiemyrhallen — the one venue the calendar marks —
// while the match it is *listed* as home for is played in a borrowed hall.
const fixtureSeed = [
  ["41041006001", "2026-09-12T09:00:00.000Z", "Fjordvik Rød", "Nesodden Gul", "Sofiemyrhallen A", "Fjordvik HK", ""],
  ["41041006007", "2026-09-12T10:20:00.000Z", "Ski Rød", "Fjordvik Rød", "Sofiemyrhallen A", "Fjordvik HK", ""],
  ["41041006002", "2026-09-12T11:40:00.000Z", "Kolbotn Rød", "Fjordvik Blå", "Kolbotnhallen", "Oppegård Idrettslag", ""],
  ["41041006003", "2026-09-26T11:40:00.000Z", "Fjordvik Blå", "Fjordvik Rød", "Sofiemyrhallen B", "Fjordvik HK", ""],
  ["41041006004", "2026-10-10T08:00:00.000Z", "Ski Rød", "Fjordvik Rød", "Ski Alliansehall A", "Ski IL Håndball", ""],
  ["41041006005", "2026-10-24T12:00:00.000Z", "Fjordvik Blå", "Nordstrand Rosa", "Østre Greverud Idrettshall", "Fjordvik HK", ""],
  ["41041006006", "2026-08-29T09:00:00.000Z", "Bækkelaget Blå", "Fjordvik Rød", "Ekeberg skole", "Bækkelagets SK", "22-25"],
] as const;

const demoOurTeams = ["Fjordvik Rød", "Fjordvik Blå"];
export const demoFixtures: TeamFixture[] = fixtureSeed.map(([matchNumber, startsAt, homeTeam, awayTeam, venue, organizer, result]) => ({
  id: `fixture-${matchNumber}`, teamId: "team-senior", matchNumber, startsAt, homeTeam, awayTeam,
  ourTeams: [homeTeam, awayTeam].filter((name) => demoOurTeams.includes(name)),
  result, venue, organizer, tournament: "Kortbaneserie kvinner — Avdeling 3",
  createdAt: "2026-08-20T08:00:00.000Z", updatedAt: "2026-08-20T08:00:00.000Z",
}));

// Two focuses back to back with a gap after them, so a preview shows bars, the
// "Sett fokus" cells between them, and a focus running today.
export const demoFocusPeriods: FocusPeriod[] = [{
  id: "focus-forsvar", teamId: "team-senior", title: "Forsvar 6-0", startsOn: "2026-08-31", weeks: 5,
  note: "Forsvar 6-0 med aktiv midtblokk. Hver økt skal ha minst én bolk på samarbeidet mellom to-eren og tre-eren.",
  notes: "Samarbeid mellom to-er og tre-er\nAktiv midtblokk\nKontring ut av forsvaret",
  updatedAt: "2026-09-01T08:00:00.000Z", updatedBy: "user-gard",
}, {
  id: "focus-kontring", teamId: "team-senior", title: "Kontring", startsOn: "2026-10-05", weeks: 3,
  note: "Vinne ballen høyt og være i gang innen tre sekunder.", notes: "Første pasning fram\nFire i løp",
  updatedAt: "2026-10-01T08:00:00.000Z", updatedBy: "user-gard",
}];

const warmupSeed = [
  ["Løpsserie med stigning", "Rolig jogg som stiger til 80 % over tre lengder. Alle skal svette før ballen kommer fram.", 5],
  ["Pasningsmønster i par", "To og to over halv bane: brystpasning, stusspasning og til slutt pasning i fart.", 6],
  ["Skulder- og hofteaktivering", "Strikk og egen kroppsvekt. Keeperne tar sin egen serie med utfall til siden.", 4],
  ["Skudd fra kant", "Fem avslutninger fra hver kant med keeper i mål. Fokus på høy arm og tydelig tilløp.", 6],
  ["6 mot 0 i angrepsmønster", "Kampens åpningsmønster kjøres tre ganger uten forsvar, siste gang i kamptempo.", 5],
  ["Samling og opprop", "Laguttak, hvem som starter, og ett fokusord for kampen.", 3],
] as const;

export const demoWarmupRoutines: WarmupRoutine[] = [{
  id: "warmup-senior", teamId: "team-senior", name: "Kampoppvarming", isDefault: true, meetMinutesBefore: 60,
  notes: "Sisteliten: keeperne starter ti minutter før resten.",
  items: warmupSeed.map(([title, description, durationMinutes], position) => ({
    id: `warmup-item-${position + 1}`, routineId: "warmup-senior", kind: "custom" as const, exerciseId: null,
    title, description, mediaUrl: null, thumbnailUrl: null, durationMinutes, coachingNotes: "", position,
  })),
  createdAt: "2026-08-20T08:00:00.000Z", updatedAt: "2026-08-20T08:00:00.000Z",
}];

// `exercise-6` is deliberately left without age groups: it stands in for every
// exercise written before 202609020023, which the filter shows under "Alle
// aldre" alone until someone tags it.
const exerciseSeed = [
  ["exercise-1", "Tre rekker i kontring", "Kontringsmønster med tre tydelige løpskorridorer. Fokuser på tidlig ballflyt og god bredde.", "Angrep", ["10-12", "13-15"], "photo-1571019613454-1cb2f99b2d8b", "Nora Vik", "user-nora"],
  ["exercise-2", "2 mot 2 i forsvarskorridor", "Kompakt fotarbeid i forsvar i en smal korridor. Angriperne jobber for å skape et tydelig gjennombrudd.", "Forsvar", ["13-15"], "photo-1547347298-4074fc3086f0", "Sam Østby", "user-sam"],
  ["exercise-3", "Sirkel for skulderaktivering", "Progressive pasninger parvis med bevegelse, skulderaktivering og retningsendringer.", "Fysisk", ["10-12", "13-15"], "photo-1538805060514-97d9cc17730c", "Gard Pavel", "user-gard"],
  ["exercise-4", "Kantavslutninger under press", "Gjentatte kantavslutninger etter et langt kryss, først med passivt og deretter aktivt forsvarspress.", "Angrep", ["13-15"], "photo-1517466787929-bc90951d0974", "Nora Vik", "user-nora"],
  ["exercise-5", "Reaksjonslek i fire hjørner", "En konkurransepreget oppvarming for reaksjonsevne, overblikk og rask akselerasjon i små grupper.", "Leker", ["6-9", "10-12"], "photo-1517836357463-d25dfeac3438", "Gard Pavel", "user-gard"],
  ["exercise-6", "Tålmodig angrep 6 mot 5", "Kontrollert overtallsspill. Angrepet skal skape to forflytninger i forsvaret før avslutning.", "Angrep", [], "photo-1546519638-68e109498ffc", "Sam Østby", "user-sam"],
] as const;

// Some exercises carry an undertema and some do not, so the preview shows both a
// tagged subtopic and an exercise that sits under its topic alone.
const demoSubtopics: Partial<Record<string, Exercise["subtopics"]>> = {
  "exercise-1": ["angrep.sma-grupper"],
  "exercise-2": ["forsvar.sma-grupper"],
  "exercise-5": ["leker.oppvarming"],
};

export const demoExercises: Exercise[] = exerciseSeed.map(([id, name, description, category, ageGroups, photo, createdByName, createdBy], index) => {
  const image = `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=1000&q=82`;
  return {
    id, name, description, category, ageGroups: [...ageGroups], subtopics: demoSubtopics[id] ?? [], mediaUrl: image, mediaKind: "image", thumbnailUrl: image, createdBy, createdByName,
    archivedAt: null, createdAt: `2026-08-${30 - index * 2}T08:00:00.000Z`, updatedAt: `2026-08-${30 - index * 2}T08:00:00.000Z`,
  };
});

// One samling, so preview mode shows the rail group filled rather than an
// empty heading — and shows it on the team the demo opens on.
export const demoCollections: ExerciseCollection[] = [{
  id: "collection-oktober", teamId: "team-senior", name: "Oktober 2026 fokus",
  exerciseIds: ["exercise-2", "exercise-4"], createdBy: "user-gard",
  createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z",
}];

export const demoSessions: PlannedSession[] = [
  {
    id: "session-friday", teamId: "team-senior", title: "Fredag — kontring og press",
    startsAt: "2026-09-04T16:30:00.000Z", venue: "Fjordvik Arena · Bane 1", plannedDurationMinutes: 90,
    objective: "Skap fart i førstefasen og ta bedre valg under press.",
    notes: "Hold intensiteten oppe i det siste spillet, men stopp to ganger for korte trenermomenter.", status: "draft",
    createdBy: "user-gard", updatedBy: "user-nora", createdAt: "2026-08-30T10:00:00.000Z", updatedAt: "2026-09-02T06:42:00.000Z",
    blocks: [
      {
        id: "block-warmup", sessionId: "session-friday", kind: "sequence", rotationMinutes: null, title: "Oppvarming", notes: "Legg baller klare langs begge sidelinjene før spillerne kommer.", position: 0, updatedBy: "user-gard",
        items: [
          { id: "item-activation", blockId: "block-warmup", kind: "exercise", exerciseId: "exercise-3", title: demoExercises[2].name, description: demoExercises[2].description, mediaUrl: demoExercises[2].mediaUrl, thumbnailUrl: demoExercises[2].thumbnailUrl, suggestions: [{ id: "suggestion-activation", itemId: "item-activation", exerciseId: "exercise-6", suggestedBy: "user-nora", comment: "Mindre kø, flere ballberøringer", createdAt: "2026-09-02T06:40:00.000Z", updatedAt: "2026-09-02T06:40:00.000Z", exercise: demoExercises[5] }], durationMinutes: 10, coachingNotes: "Start med to baller etter tre minutter.", assignedCoachIds: ["user-nora"], position: 0, updatedBy: "user-gard" },
          { id: "item-reaction", blockId: "block-warmup", kind: "exercise", exerciseId: "exercise-5", title: demoExercises[4].name, description: demoExercises[4].description, mediaUrl: demoExercises[4].mediaUrl, thumbnailUrl: demoExercises[4].thumbnailUrl, durationMinutes: 10, coachingNotes: "To runder, bytt den som roper etter hver runde.", assignedCoachIds: [], position: 1, updatedBy: "user-nora" },
        ],
      },
      {
        id: "block-main", sessionId: "session-friday", kind: "stations", rotationMinutes: 10, title: "Stasjoner", notes: "Fire lag, ett på hver stasjon. Blås i fløyta ved rotasjon.", position: 1, updatedBy: "user-nora",
        items: [
          { id: "item-transition", blockId: "block-main", kind: "exercise", exerciseId: "exercise-1", title: demoExercises[0].name, description: demoExercises[0].description, mediaUrl: demoExercises[0].mediaUrl, thumbnailUrl: demoExercises[0].thumbnailUrl, durationMinutes: 10, coachingNotes: "Fullfør begge retninger før gruppene roterer.", assignedCoachIds: ["user-gard"], position: 0, updatedBy: "user-nora" },
          { id: "item-defence", blockId: "block-main", kind: "exercise", exerciseId: "exercise-2", title: demoExercises[1].name, description: demoExercises[1].description, mediaUrl: demoExercises[1].mediaUrl, thumbnailUrl: demoExercises[1].thumbnailUrl, durationMinutes: 10, coachingNotes: "Forsvarerne får poeng når de fremtvinger en pasning bakover.", assignedCoachIds: ["user-sam", "user-nora"], position: 1, updatedBy: "user-sam" },
          { id: "item-wing", blockId: "block-main", kind: "exercise", exerciseId: "exercise-4", title: demoExercises[3].name, description: demoExercises[3].description, mediaUrl: demoExercises[3].mediaUrl, thumbnailUrl: demoExercises[3].thumbnailUrl, durationMinutes: 10, coachingNotes: "Passivt press de fem første minuttene.", assignedCoachIds: ["user-nora"], position: 2, updatedBy: "user-nora",
            // An A/B-spor (decision 16): the same slot, a harder drill for the other half.
            variant: { exerciseId: demoExercises[5].id, title: demoExercises[5].name, description: demoExercises[5].description, mediaUrl: demoExercises[5].mediaUrl, thumbnailUrl: demoExercises[5].thumbnailUrl, coachingNotes: "Aktiv forsvarer fra første repetisjon.", assignedCoachIds: ["user-sam"] } },
          { id: "item-overload", blockId: "block-main", kind: "exercise", exerciseId: "exercise-6", title: demoExercises[5].name, description: demoExercises[5].description, mediaUrl: demoExercises[5].mediaUrl, thumbnailUrl: demoExercises[5].thumbnailUrl, durationMinutes: 10, coachingNotes: "To forflytninger før avslutning.", assignedCoachIds: [], position: 3, updatedBy: "user-nora" },
        ],
      },
      {
        id: "block-game", sessionId: "session-friday", kind: "sequence", rotationMinutes: null, title: "Spill", notes: "Bruk hele banen og tell poeng sammenlagt gjennom alle tre periodene.", position: 2, updatedBy: "user-sam",
        items: [
          { id: "item-game", blockId: "block-game", kind: "custom", exerciseId: null, title: "6 mot 6 med betingelser", description: "Et mål teller dobbelt når det scores innen åtte sekunder etter ballerobring.", mediaUrl: null, thumbnailUrl: null, durationMinutes: 30, coachingNotes: "Tre perioder på fem minutter med raske tilbakemeldinger.", assignedCoachIds: [], position: 0, updatedBy: "user-sam" },
        ],
      },
    ],
  },
  { id: "session-monday", teamId: "team-senior", title: "Mandag — samspill i forsvar", startsAt: "2026-09-07T17:00:00.000Z", venue: "Fjordvik Arena · Bane 2", plannedDurationMinutes: 90, objective: "Forbedre timingen mellom andre- og tredjeforsvareren.", notes: "", status: "published", blocks: [], createdBy: "user-nora", updatedBy: "user-nora", createdAt: "2026-08-27T08:00:00.000Z", updatedAt: "2026-08-31T12:00:00.000Z" },
  { id: "session-saturday", teamId: "team-senior", title: "Lørdag — kampforberedelser", startsAt: "2026-09-05T09:00:00.000Z", venue: "Fjordvik Arena · Hovedbane", plannedDurationMinutes: 75, objective: "Finpuss den innledende forsvarsplanen før søndag.", notes: "", status: "published", blocks: [], createdBy: "user-gard", updatedBy: "user-sam", createdAt: "2026-08-25T08:00:00.000Z", updatedAt: "2026-09-01T14:25:00.000Z" },
  { id: "session-past", teamId: "team-senior", title: "Raske føtter og avslutninger", startsAt: "2026-08-30T09:00:00.000Z", venue: "Fjordvik Arena · Bane 1", plannedDurationMinutes: 80, objective: "", notes: "", status: "published", blocks: [], createdBy: "user-gard", updatedBy: "user-gard", createdAt: "2026-08-20T08:00:00.000Z", updatedAt: "2026-08-30T11:00:00.000Z" },
  { id: "session-u16", teamId: "team-u16", title: "Pasninger i fart", startsAt: null, venue: "", plannedDurationMinutes: 75, objective: "", notes: "", status: "draft", blocks: [], createdBy: "user-gard", updatedBy: "user-gard", createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z" },
];
