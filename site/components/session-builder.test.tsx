import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoExercises, demoFocusPeriods, demoSessions, demoTeams, demoUser } from "@/lib/demo-data";
import type { PlannedSession, Profile } from "@/lib/types";
import { SessionBuilder } from "./session-builder";

const mocks = vi.hoisted(() => ({ useGrep: vi.fn(), useSessionRealtime: vi.fn() }));

vi.mock("./app-provider", () => ({ useGrep: mocks.useGrep }));
vi.mock("./app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/use-session-realtime", () => ({ useSessionRealtime: mocks.useSessionRealtime }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode; href: string }) => <a href={href} {...props}>{children}</a>,
}));

const draft = demoSessions[0];
const firstItem = draft.blocks[0].items[0];
const stations = draft.blocks[1];
const updateItem = vi.fn();
const updateBlock = vi.fn();
const updateSession = vi.fn();

describe("session builder", () => {
  beforeEach(() => {
    updateItem.mockReset();
    updateBlock.mockReset();
    updateSession.mockReset();
    mocks.useSessionRealtime.mockReturnValue({ collaborators: [], connected: true });
    mocks.useGrep.mockReturnValue({ sessions: [draft], teams: demoTeams, exercises: demoExercises, collections: [], favoriteExerciseIds: [], user: null, saveState: "saved", isDemoMode: true, reloadSession: vi.fn(), updateItem, updateBlock, updateSession });
  });

  // The header is the only thing that tells a coach whether their typing is
  // reaching the database, so a refused save must not read as a saved one.
  describe("save indicator", () => {
    function renderWith(saveState: string, connected = true) {
      mocks.useSessionRealtime.mockReturnValue({ collaborators: [], connected });
      mocks.useGrep.mockReturnValue({ sessions: [draft], teams: demoTeams, exercises: demoExercises, collections: [], favoriteExerciseIds: [], user: null, saveState, isDemoMode: true, reloadSession: vi.fn(), updateItem, updateBlock, updateSession });
      render(<SessionBuilder sessionId={draft.id} />);
    }

    it("says a refused save was not saved", () => {
      renderWith("error");
      expect(screen.getByText("Siste endring ble ikke lagret")).toBeInTheDocument();
      expect(screen.queryByText("Alle endringer er lagret")).not.toBeInTheDocument();
    });

    // A reconnecting socket says nothing about whether the last write landed,
    // so the refusal still wins.
    it("keeps the refusal visible while the socket reconnects", () => {
      renderWith("error", false);
      expect(screen.getByText("Siste endring ble ikke lagret")).toBeInTheDocument();
    });

    it("reports the other three states as before", () => {
      renderWith("saving");
      expect(screen.getByText("Lagrer…")).toBeInTheDocument();
      cleanup();
      renderWith("offline");
      expect(screen.getByText("Kobler til på nytt …")).toBeInTheDocument();
      cleanup();
      renderWith("saved");
      expect(screen.getByText("Alle endringer er lagret")).toBeInTheDocument();
    });
  });

  it("opens the exercise view for an added item with the plan's own copy of the details", () => {
    render(<SessionBuilder sessionId={draft.id} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: `Vis ${firstItem.title}` }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: firstItem.title })).toBeInTheDocument();
    expect(within(dialog).getByText(firstItem.description)).toBeInTheDocument();
  });

  it("keeps the focus running on the session's day beside the session objective", () => {
    mocks.useGrep.mockReturnValue({ sessions: [draft], focusPeriods: demoFocusPeriods, teams: demoTeams, exercises: demoExercises, collections: [], favoriteExerciseIds: [], user: null, saveState: "saved", isDemoMode: true, reloadSession: vi.fn(), updateItem, updateBlock, updateSession });
    render(<SessionBuilder sessionId={draft.id} />);

    const focus = screen.getByText("Fokus · Forsvar 6-0").closest("details") as HTMLElement;
    expect(within(focus).getByText(/Forsvar 6-0 med aktiv midtblokk/)).toBeInTheDocument();
    expect(within(focus).getByText("Aktiv midtblokk")).toBeInTheDocument();
    expect(within(focus).getByRole("link", { name: "Se sesongoverblikk" })).toHaveAttribute("href", "/sessions?mode=season&focus=focus-forsvar");
  });

  it("lets a coach tick several of the session team's coaches onto one activity", () => {
    render(<SessionBuilder sessionId={draft.id} />);
    fireEvent.click(screen.getByRole("button", { name: `Ansvarlig trener for ${firstItem.title}: Nora Vik` }));
    const menu = screen.getByRole("menu", { name: `Ansvarlige trenere for ${firstItem.title}` });

    expect(within(menu).getAllByRole("menuitemcheckbox").map((row) => [row.getAttribute("aria-label"), row.getAttribute("aria-checked")]))
      .toEqual([["Gard Pavel", "false"], ["Nora Vik", "true"], ["Sam Østby", "false"]]);

    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Sam Østby" }));
    expect(updateItem).toHaveBeenLastCalledWith(draft.id, firstItem.blockId, firstItem.id, { assignedCoachIds: ["user-nora", "user-sam"] });
    // Ticking a second coach is the point, so the menu waits for it.
    expect(menu).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Nora Vik" }));
    expect(updateItem).toHaveBeenLastCalledWith(draft.id, firstItem.blockId, firstItem.id, { assignedCoachIds: [] });
  });

  it("names every coach on a shared station, and takes them all off at once", () => {
    const shared = stations.items.find((item) => item.assignedCoachIds.length > 1)!;
    render(<SessionBuilder sessionId={draft.id} />);

    const trigger = screen.getByRole("button", { name: `Ansvarlig trener for ${shared.title}: Nora Vik og Sam Østby` });
    expect(trigger).toHaveTextContent("Nora Vik og Sam Østby");

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Fjern alle" }));
    expect(updateItem).toHaveBeenCalledWith(draft.id, shared.blockId, shared.id, { assignedCoachIds: [] });
  });

  it("labels the coach picker as an action while nobody is responsible", () => {
    const unassigned = draft.blocks[0].items.find((item) => !item.assignedCoachIds.length)!;
    render(<SessionBuilder sessionId={draft.id} />);

    expect(screen.getByRole("button", { name: `Ansvarlig trener for ${unassigned.title}` })).toHaveTextContent("Legg til trener");
    fireEvent.click(screen.getByRole("button", { name: `Ansvarlig trener for ${unassigned.title}` }));
    expect(screen.queryByRole("menuitem", { name: "Fjern alle" })).toBeNull();
  });

  it("closes the coach menu on Escape and hands focus back to the chip", () => {
    render(<SessionBuilder sessionId={draft.id} />);
    const trigger = screen.getByRole("button", { name: `Ansvarlig trener for ${firstItem.title}: Nora Vik` });

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: `Ansvarlige trenere for ${firstItem.title}` })).toBeNull();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu", { name: `Ansvarlige trenere for ${firstItem.title}` })).toBeNull();
  });

  it("gives a stations block one rotation instead of a duration per station", () => {
    render(<SessionBuilder sessionId={draft.id} />);

    // Every station lasts the block's rotation, so the rows have no minute
    // field of their own — one stepper in the header stands for all of them.
    for (const item of stations.items) {
      expect(screen.queryByRole("spinbutton", { name: `Varighet for ${item.title}` })).not.toBeInTheDocument();
    }
    expect(screen.getByText(`${stations.items.length} stasjoner × 10 min = 40 min`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Lengre rotasjon" }));
    expect(updateBlock).toHaveBeenCalledWith(draft.id, stations.id, { rotationMinutes: 11 });

    fireEvent.click(screen.getByRole("button", { name: "Kortere rotasjon" }));
    expect(updateBlock).toHaveBeenCalledWith(draft.id, stations.id, { rotationMinutes: 9 });
  });

  // A one-line note truncated on the card could not hold a station's
  // progression. The words are now written like a focus: name, one sentence,
  // and the stikkord one per line, shown as bullets.
  it("edits a custom activity's name, description and stikkord in a dialog", async () => {
    const custom = draft.blocks[2].items[0];
    render(<SessionBuilder sessionId={draft.id} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Rediger ${custom.title}:`) }));

    const dialog = screen.getByRole("dialog", { name: "Rediger aktivitet" });
    expect(within(dialog).getByRole("textbox", { name: "Navn" })).toHaveValue(custom.title);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Beskrivelse" }), { target: { value: " Skuddstasjon med progresjon. " } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Stikkord/ }), { target: { value: "- Fra gulv\n\nI luft\nEtter mottak, i fart\n" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    expect(updateItem).toHaveBeenCalledExactlyOnceWith(draft.id, custom.blockId, custom.id, { description: "Skuddstasjon med progresjon.", coachingNotes: "Fra gulv\nI luft\nEtter mottak, i fart" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("asks only for the stikkord of a library exercise, and shows them as bullets", async () => {
    render(<SessionBuilder sessionId={draft.id} />);
    const card = screen.getByRole("button", { name: new RegExp(`^Rediger ${firstItem.title}:`) });
    expect(within(card).getAllByRole("listitem").map((point) => point.textContent)).toEqual([`•${firstItem.coachingNotes}`]);
    fireEvent.click(card);

    const dialog = screen.getByRole("dialog", { name: firstItem.title });
    expect(within(dialog).queryByRole("textbox", { name: "Navn" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: "Beskrivelse" })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Stikkord/ }), { target: { value: "To baller etter tre minutter\nBytt retning på signal" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    expect(updateItem).toHaveBeenCalledExactlyOnceWith(draft.id, firstItem.blockId, firstItem.id, { coachingNotes: "To baller etter tre minutter\nBytt retning på signal" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the dialog open with the refusal when the save fails", async () => {
    updateItem.mockRejectedValueOnce(new Error("Handlingen kunne ikke fullføres"));
    render(<SessionBuilder sessionId={draft.id} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Rediger ${firstItem.title}:`) }));
    const dialog = screen.getByRole("dialog", { name: firstItem.title });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Stikkord/ }), { target: { value: "Nytt punkt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Handlingen kunne ikke fullføres");
    expect(within(dialog).getByRole("textbox", { name: /^Stikkord/ })).toHaveValue("Nytt punkt");
  });

  it("does not save when nothing changed, and will not save a blank name", () => {
    const custom = draft.blocks[2].items[0];
    render(<SessionBuilder sessionId={draft.id} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Rediger ${custom.title}:`) }));
    const dialog = screen.getByRole("dialog", { name: "Rediger aktivitet" });

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Navn" }), { target: { value: "  " } });
    expect(within(dialog).getByRole("button", { name: "Lagre" })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Navn" }), { target: { value: custom.title } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    expect(updateItem).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // The database refuses a blank title, so renaming «Ny aktivitet» used to
  // report a failure for the instant the field was empty.
  it("never saves a title the coach has cleared on the way to a new one", () => {
    vi.useFakeTimers();
    try {
      const custom = draft.blocks[2].items[0];
      render(<SessionBuilder sessionId={draft.id} />);
      const title = screen.getByRole("textbox", { name: "Tittel på aktiviteten" }) as HTMLInputElement;

      fireEvent.change(title, { target: { value: "  " } });
      act(() => { vi.advanceTimersByTime(1000); });
      expect(updateItem).not.toHaveBeenCalled();

      fireEvent.change(title, { target: { value: "Skudd" } });
      act(() => { vi.advanceTimersByTime(1000); });
      expect(updateItem).toHaveBeenCalledExactlyOnceWith(draft.id, custom.blockId, custom.id, { title: "Skudd" });

      // Walking away from an empty field leaves the saved title standing.
      fireEvent.change(title, { target: { value: "" } });
      fireEvent.blur(title);
      expect(title.value).toBe(custom.title);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the minute field on an ordinary block", () => {
    render(<SessionBuilder sessionId={draft.id} />);
    expect(screen.getByRole("spinbutton", { name: `Varighet for ${firstItem.title}` })).toBeInTheDocument();
  });

  // Saving on every keystroke made an emptied field save — and show — 1, so
  // backspacing «10» to type «8» landed on 18.
  it("lets a coach clear the minutes and type new ones, saving once", () => {
    render(<SessionBuilder sessionId={draft.id} />);
    const minutes = screen.getByRole("spinbutton", { name: `Varighet for ${firstItem.title}` }) as HTMLInputElement;

    fireEvent.change(minutes, { target: { value: "" } });
    expect(minutes.value).toBe("");
    fireEvent.change(minutes, { target: { value: "8" } });
    expect(updateItem).not.toHaveBeenCalled();
    fireEvent.blur(minutes);
    expect(updateItem).toHaveBeenCalledExactlyOnceWith(draft.id, firstItem.blockId, firstItem.id, { durationMinutes: 8 });
  });

  it("clamps the minutes to what the database accepts, and puts back an emptied field", () => {
    render(<SessionBuilder sessionId={draft.id} />);
    const minutes = screen.getByRole("spinbutton", { name: `Varighet for ${firstItem.title}` }) as HTMLInputElement;

    fireEvent.change(minutes, { target: { value: "500" } });
    fireEvent.keyDown(minutes, { key: "Enter" });
    fireEvent.blur(minutes);
    expect(updateItem).toHaveBeenCalledExactlyOnceWith(draft.id, firstItem.blockId, firstItem.id, { durationMinutes: 180 });

    updateItem.mockReset();
    fireEvent.change(minutes, { target: { value: "" } });
    fireEvent.blur(minutes);
    expect(updateItem).not.toHaveBeenCalled();
    expect(minutes.value).toBe(String(firstItem.durationMinutes));
  });

  // The header says «Alle endringer er lagret» while the timer runs, so leaving
  // the page inside that half-second must not lose what was typed.
  it("saves a pending edit when the builder goes away before the pause", () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<SessionBuilder sessionId={draft.id} />);
      act(() => { vi.advanceTimersByTime(0); });
      fireEvent.change(screen.getByRole("textbox", { name: "Økttittel" }), { target: { value: "Torsdag - Uke 42" } });
      act(() => { vi.advanceTimersByTime(100); });
      expect(updateSession).not.toHaveBeenCalled();
      unmount();
      expect(updateSession).toHaveBeenCalledExactlyOnceWith(draft.id, { title: "Torsdag - Uke 42" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves once when the field is left before the pause", () => {
    vi.useFakeTimers();
    try {
      render(<SessionBuilder sessionId={draft.id} />);
      act(() => { vi.advanceTimersByTime(0); });
      const title = screen.getByRole("textbox", { name: "Økttittel" });
      fireEvent.change(title, { target: { value: "Torsdag - Uke 42" } });
      fireEvent.blur(title);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(updateSession).toHaveBeenCalledExactlyOnceWith(draft.id, { title: "Torsdag - Uke 42" });
    } finally {
      vi.useRealTimers();
    }
  });
});

// Decision 9: a deep link or a refresh lands before the workspace has loaded.
describe("session builder before the workspace has loaded", () => {
  beforeEach(() => { mocks.useSessionRealtime.mockReturnValue({ collaborators: [], connected: true }); });
  const store = (workspaceLoaded: boolean) => ({ sessions: [], teams: [], exercises: [], collections: [], favoriteExerciseIds: [], user: null, saveState: "saved", isDemoMode: true, workspaceLoaded, reloadSession: vi.fn(), updateItem, updateBlock, updateSession });

  it("says the session is loading, not that it was not found", () => {
    mocks.useGrep.mockReturnValue(store(false));
    render(<SessionBuilder sessionId="missing" />);
    expect(screen.getByRole("status")).toHaveTextContent("Henter økten …");
    expect(screen.queryByText("Økten ble ikke funnet")).not.toBeInTheDocument();
  });

  it("still says a session that does not exist was not found once it has", () => {
    mocks.useGrep.mockReturnValue(store(true));
    render(<SessionBuilder sessionId="missing" />);
    expect(screen.getByText("Økten ble ikke funnet")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

// «Foreslå alternativ» (decision 14, issue #52) — the same card section as the plan view.
describe("suggestions in the builder", () => {
  const [nora, sam] = [demoTeams[0].members[1], demoTeams[0].members[2]];
  const [kontring, , , , , patient] = demoExercises;
  const twoSuggestions = [
    { id: "s-nora", itemId: firstItem.id, exerciseId: patient.id, suggestedBy: nora.id, comment: "Mindre kø, flere ballberøringer", createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z", exercise: patient },
    { id: "s-sam", itemId: firstItem.id, exerciseId: kontring.id, suggestedBy: sam.id, comment: "Mer fart fra start", createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-01T09:00:00.000Z", exercise: kontring },
  ];
  function withSuggestions(status: PlannedSession["status"], suggestions = twoSuggestions): PlannedSession {
    return { ...draft, status, blocks: draft.blocks.map((block, index) => ({ ...block, items: block.items.map((item, itemIndex) => ({ ...item, suggestions: index === 0 && itemIndex === 0 ? suggestions : [] })) })) };
  }
  const acceptSuggestion = vi.fn();
  const dismissSuggestion = vi.fn();
  const suggestAlternative = vi.fn();
  const deleteItem = vi.fn();
  function renderBuilder(session: PlannedSession, user: Profile = demoUser) {
    mocks.useGrep.mockReturnValue({ sessions: [session], teams: demoTeams, currentTeam: demoTeams[0], exercises: demoExercises, exercisesLoaded: true, collections: [], favoriteExerciseIds: [], user, saveState: "saved", isDemoMode: true, reloadSession: vi.fn(), updateItem, updateBlock, updateSession, deleteItem, suggestAlternative, acceptSuggestion, dismissSuggestion });
    return render(<SessionBuilder sessionId={session.id} />);
  }
  function openMenu(title: string) {
    fireEvent.click(screen.getByRole("button", { name: `Valg for ${title}` }));
    return screen.getByRole("menu", { name: `Valg for ${title}` });
  }
  beforeEach(() => {
    acceptSuggestion.mockReset().mockResolvedValue(undefined);
    dismissSuggestion.mockReset().mockResolvedValue(undefined);
    suggestAlternative.mockReset().mockResolvedValue(undefined);
    deleteItem.mockReset().mockResolvedValue(undefined);
  });

  // Decision 15: the ⋮ menu replaces the trash button and the dashed pill.
  it("puts a ⋮ menu on every activity instead of a trash button or a dashed pill", () => {
    renderBuilder(withSuggestions("draft", []));
    const items = draft.blocks.flatMap((block) => block.items);
    // The B-spor's own menu is not an activity's.
    expect(screen.getAllByRole("button", { name: /^Valg for (?!.*\(Avansert\)$)/ })).toHaveLength(items.length);
    expect(screen.queryByRole("button", { name: /^Fjern/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Foreslå alternativ")).not.toBeInTheDocument();
  });

  it("lists «Legg til A/B-spor», «Foreslå alternativ» and «Fjern» on a draft or published plan's exercises", () => {
    for (const status of ["draft", "published"] as const) {
      renderBuilder(withSuggestions(status, []));
      const menu = openMenu(firstItem.title);
      expect(within(menu).getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual(["Del på nivå", "Foreslå alternativ", "Fjern"]);
      expect(within(menu).getByRole("menuitem", { name: "Del på nivå" })).toHaveFocus();
      cleanup();
    }
  });

  it("lists only «Fjern» on a free-text activity", () => {
    renderBuilder(withSuggestions("draft", []));
    const menu = openMenu("6 mot 6 med betingelser");
    expect(within(menu).getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual(["Fjern"]);
  });

  it("names the station a station's «Fjern» removes", () => {
    renderBuilder(withSuggestions("draft", []));
    const menu = openMenu(stations.items[1].title);
    expect(within(menu).getByRole("menuitem", { name: "Fjern stasjon 2" })).toBeInTheDocument();
  });

  it("removes the activity with «Fjern» and closes the menu", () => {
    renderBuilder(withSuggestions("draft", []));
    const menu = openMenu(firstItem.title);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Fjern" }));
    expect(deleteItem).toHaveBeenCalledWith(draft.id, draft.blocks[0].id, firstItem.id);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes on Escape with focus back on ⋮, and on a click outside", () => {
    renderBuilder(withSuggestions("draft", []));
    openMenu(firstItem.title);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Valg for ${firstItem.title}` })).toHaveFocus();
    openMenu(firstItem.title);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("moves between the entries with the arrow keys", () => {
    renderBuilder(withSuggestions("draft", []));
    const menu = openMenu(firstItem.title);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "Foreslå alternativ" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "End" });
    expect(within(menu).getByRole("menuitem", { name: "Fjern" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "Del på nivå" })).toHaveFocus();
  });

  it("opens the picker in suggest mode from the menu and suggests with a comment", async () => {
    renderBuilder(withSuggestions("draft", []));
    fireEvent.click(within(openMenu(firstItem.title)).getByRole("menuitem", { name: "Foreslå alternativ" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Foreslå alternativ" });
    // The exercise the activity already has is not offered.
    expect(within(dialog).queryByRole("button", { name: `Velg ${firstItem.title}` })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Foreslå" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: `Velg ${patient.name}` }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Kommentar \(valgfritt\)/ }), { target: { value: "Mindre kø" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Foreslå" }));
    await waitFor(() => expect(suggestAlternative).toHaveBeenCalledWith(draft.id, firstItem.id, expect.objectContaining({ id: patient.id }), "Mindre kø", "a"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Foreslå alternativ" })).not.toBeInTheDocument());
  });

  it("pre-fills the picker with one's own earlier suggestion", () => {
    renderBuilder(withSuggestions("draft"), nora);
    fireEvent.click(within(openMenu(firstItem.title)).getByRole("menuitem", { name: "Foreslå alternativ" }));
    const dialog = screen.getByRole("dialog", { name: "Foreslå alternativ" });
    expect(within(dialog).getByRole("textbox", { name: /Kommentar \(valgfritt\)/ })).toHaveValue("Mindre kø, flere ballberøringer");
  });

  it("offers only «Fjern» once the workout has started or finished", () => {
    for (const status of ["in_progress", "completed"] as const) {
      renderBuilder(withSuggestions(status));
      expect(screen.queryByText("Foreslå alternativ")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Bytt/ })).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("shows the card's two suggestions with their exercises, coaches and comments", () => {
    renderBuilder(withSuggestions("draft"));
    expect(screen.getByText("2 forslag")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: `Forslag til ${firstItem.title}` });
    expect(within(list).getByRole("button", { name: patient.name })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: kontring.name })).toBeInTheDocument();
    expect(within(list).getByText("Foreslått av Nora Vik")).toBeInTheDocument();
    expect(within(list).getByText("Foreslått av Sam Østby")).toBeInTheDocument();
    expect(within(list).getByText("«Mindre kø, flere ballberøringer»")).toBeInTheDocument();
    expect(within(list).getByText("«Mer fart fra start»")).toBeInTheDocument();
  });

  it("calls the provider for «Bytt», «Avvis» and «Trekk tilbake»", () => {
    renderBuilder(withSuggestions("draft"));
    fireEvent.click(screen.getByRole("button", { name: `Bytt til ${kontring.name}` }));
    expect(acceptSuggestion).toHaveBeenCalledWith(draft.id, "s-sam");
    fireEvent.click(screen.getByRole("button", { name: "Avvis forslaget fra Nora Vik" }));
    expect(dismissSuggestion).toHaveBeenCalledWith(draft.id, "s-nora");
    cleanup();
    renderBuilder(withSuggestions("draft"), sam);
    fireEvent.click(screen.getByRole("button", { name: "Trekk tilbake forslaget ditt" }));
    expect(dismissSuggestion).toHaveBeenCalledWith(draft.id, "s-sam");
  });
});

// Decision 16: an exercise activity can carry a B-spor.
describe("A/B-spor in the builder", () => {
  const saveItemVariant = vi.fn();
  const updateItemVariant = vi.fn();
  const paired = draft.blocks[1].items.find((item) => item.variant)!;
  const [, , , , , patient] = demoExercises;
  function renderBuilder(session: PlannedSession = draft) {
    mocks.useGrep.mockReturnValue({ sessions: [session], teams: demoTeams, currentTeam: demoTeams[0], exercises: demoExercises, exercisesLoaded: true, collections: [], favoriteExerciseIds: [], user: demoUser, saveState: "saved", isDemoMode: true, reloadSession: vi.fn(), updateItem, updateBlock, updateSession, deleteItem: vi.fn(), saveItemVariant, updateItemVariant, suggestAlternative, acceptSuggestion: vi.fn(), dismissSuggestion: vi.fn() });
    return render(<SessionBuilder sessionId={session.id} />);
  }
  function openMenu(title: string) {
    fireEvent.click(screen.getByRole("button", { name: `Valg for ${title}` }));
    return screen.getByRole("menu", { name: `Valg for ${title}` });
  }
  const suggestAlternative = vi.fn();
  beforeEach(() => { saveItemVariant.mockReset().mockResolvedValue(undefined); updateItemVariant.mockReset().mockResolvedValue(undefined); suggestAlternative.mockReset().mockResolvedValue(undefined); });

  it("lays the pair out as a labelled split: a header with the shared minutes over an A and a B lane", () => {
    // In a sequence block, where an activity has its own minutes.
    renderBuilder({ ...draft, blocks: draft.blocks.map((block, index) => index === 1 ? { ...block, kind: "sequence" as const } : block) });
    const variant = paired.variant!;
    const laneA = screen.getByRole("region", { name: "A · Grunnleggende" });
    const laneB = screen.getByRole("region", { name: "B · Avansert" });
    const card = laneA.parentElement!;
    expect(laneB.parentElement).toBe(card);
    expect(within(card).getByText("Nivådelt")).toBeInTheDocument();
    expect(within(card).getByText("eller")).toBeInTheDocument();
    // A first, then B.
    expect(laneA.compareDocumentPosition(laneB) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The minutes belong to both paths: once, in the header, in neither lane.
    const minutes = within(card).getAllByRole("spinbutton", { name: `Varighet for ${paired.title}` });
    expect(minutes).toHaveLength(1);
    expect(laneA).not.toContainElement(minutes[0]);
    expect(laneB).not.toContainElement(minutes[0]);
    // Each lane has its exercise, then stikkord, then «Legg til trener», in the same order.
    const order = (lane: HTMLElement, titleText: string, notes: HTMLElement, coaches: HTMLElement) => {
      const heading = within(lane).getByText(titleText);
      return [heading.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING, notes.compareDocumentPosition(coaches) & Node.DOCUMENT_POSITION_FOLLOWING].every(Boolean);
    };
    const notesA = within(laneA).getByRole("button", { name: /stikkord|^Rediger /i });
    const coachesA = within(laneA).getByRole("button", { name: new RegExp(`^Ansvarlig trener for ${paired.title}`) });
    expect(order(laneA, paired.title, notesA, coachesA)).toBe(true);
    const notesB = within(laneB).getByRole("textbox", { name: `Stikkord for ${variant.title} (Avansert)` });
    const coachesB = within(laneB).getByRole("button", { name: new RegExp(`^Ansvarlig trener for ${variant.title} \\(Avansert\\)`) });
    expect(order(laneB, variant.title, notesB, coachesB)).toBe(true);
    // The pair drags as one, from the header; the B lane has no handle but keeps its own menu.
    expect(within(laneA).queryByRole("button", { name: /^Dra / })).not.toBeInTheDocument();
    expect(within(laneB).queryByRole("button", { name: /^Dra / })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: `Dra ${paired.title}` })).toBeInTheDocument();
    expect(within(laneB).getByRole("button", { name: `Valg for ${variant.title} (Avansert)` })).toBeInTheDocument();
    expect(within(laneB).queryByRole("button", { name: `Valg for ${paired.title}` })).not.toBeInTheDocument();
  });

  it("keeps a station's number on an A/B pair in a station block, where the minutes are the rotation's", () => {
    expect(draft.blocks[1].kind).toBe("stations");
    renderBuilder();
    const laneA = screen.getByRole("region", { name: "A · Grunnleggende" });
    expect(screen.queryByRole("spinbutton", { name: `Varighet for ${paired.title}` })).not.toBeInTheDocument();
    const position = draft.blocks[1].items.findIndex((item) => item.id === paired.id) + 1;
    expect(within(within(laneA).getByRole("button", { name: `Vis ${paired.title}` })).getByText(String(position))).toBeInTheDocument();
  });

  it("leaves an activity without a B-spor as a plain card, with no lanes", () => {
    renderBuilder({ ...draft, blocks: draft.blocks.map((block) => ({ ...block, items: block.items.map((item) => ({ ...item, variant: null })) })) });
    expect(screen.queryByRole("region", { name: "A · Grunnleggende" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "B · Avansert" })).not.toBeInTheDocument();
    expect(screen.queryByText("Nivådelt")).not.toBeInTheDocument();
  });

  it("asks which path a suggestion is for, and suggests for B", async () => {
    renderBuilder();
    const variant = paired.variant!;
    fireEvent.click(within(openMenu(paired.title)).getByRole("menuitem", { name: "Foreslå alternativ" }));
    const dialog = screen.getByRole("dialog", { name: "Foreslå alternativ" });
    const onA = within(dialog).getByRole("button", { name: new RegExp(`A · Grunnleggende.*${paired.title}`) });
    const onB = within(dialog).getByRole("button", { name: new RegExp(`B · Avansert.*${variant.title}`) });
    expect(onA).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(onB);
    expect(onB).toHaveAttribute("aria-pressed", "true");
    // Neither path's exercise is offered: swapped in, both halves would run one drill.
    expect(within(dialog).queryByRole("button", { name: `Velg ${variant.title}` })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: `Velg ${paired.title}` })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: `Velg ${patient.name === variant.title ? demoExercises[0].name : patient.name}` }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Foreslå" }));
    await waitFor(() => expect(suggestAlternative).toHaveBeenCalledWith(draft.id, paired.id, expect.anything(), "", "b"));
  });

  it("adds a B-spor from the library with «Legg til A/B-spor»", async () => {
    renderBuilder();
    fireEvent.click(within(openMenu(firstItem.title)).getByRole("menuitem", { name: "Del på nivå" }));
    const dialog = screen.getByRole("dialog", { name: "Del på nivå" });
    // The activity's own exercise is not offered as its B-spor.
    expect(within(dialog).queryByRole("button", { name: `Velg ${firstItem.title}` })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Del på nivå" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: `Velg ${patient.name}` }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Del på nivå" }));
    await waitFor(() => expect(saveItemVariant).toHaveBeenCalledWith(draft.id, firstItem.id, { exerciseId: patient.id, title: patient.name, description: patient.description, mediaUrl: patient.mediaUrl, thumbnailUrl: patient.thumbnailUrl, coachingNotes: "", assignedCoachIds: [] }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Del på nivå" })).not.toBeInTheDocument());
  });

  it("offers no second B-spor, and none on a free-text activity", () => {
    renderBuilder();
    expect(within(openMenu(paired.title)).queryByRole("menuitem", { name: "Del på nivå" })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    cleanup();
    renderBuilder();
    expect(within(openMenu("6 mot 6 med betingelser")).queryByRole("menuitem", { name: "Del på nivå" })).not.toBeInTheDocument();
  });

  it("shows the B-spor under its activity, with its stikkord, and swaps or removes it", async () => {
    renderBuilder();
    const variant = paired.variant!;
    const notes = screen.getByRole("textbox", { name: `Stikkord for ${variant.title} (Avansert)` });
    expect(notes).toHaveValue(variant.coachingNotes);
    expect(within(notes.parentElement!).getByText(variant.title)).toBeInTheDocument();

    // The B-spor has its own coaches, apart from the A-spor's.
    const nora = demoTeams[0].members[1];
    fireEvent.click(within(notes.parentElement!).getByRole("button", { name: new RegExp(`^Ansvarlig trener for ${variant.title} \\(Avansert\\)`) }));
    fireEvent.click(within(screen.getByRole("menu", { name: `Ansvarlige trenere for ${variant.title} (Avansert)` })).getByRole("menuitemcheckbox", { name: nora.fullName }));
    // Only the coaches are written, so a colleague's stikkord is not put back from this copy.
    await waitFor(() => expect(updateItemVariant).toHaveBeenCalledWith(draft.id, paired.id, { assignedCoachIds: [...variant.assignedCoachIds, nora.id] }));
    expect(updateItem).not.toHaveBeenCalledWith(draft.id, expect.anything(), paired.id, expect.objectContaining({ assignedCoachIds: expect.anything() }));
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: `Valg for ${variant.title} (Avansert)` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Bytt øvelse" }));
    const dialog = screen.getByRole("dialog", { name: "Bytt øvelse for Avansert" });
    // Neither path's current exercise is offered.
    expect(within(dialog).queryByRole("button", { name: `Velg ${variant.title}` })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: `Velg ${paired.title}` })).not.toBeInTheDocument();
    // The swap writes the exercise and its display data, not the stikkord or coaches.
    const swapTo = demoExercises.find((exercise) => exercise.id !== paired.exerciseId && exercise.id !== variant.exerciseId)!;
    fireEvent.click(within(dialog).getByRole("button", { name: `Velg ${swapTo.name}` }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Bytt øvelse" }));
    await waitFor(() => expect(updateItemVariant).toHaveBeenCalledWith(draft.id, paired.id, { exerciseId: swapTo.id, title: swapTo.name, description: swapTo.description, mediaUrl: swapTo.mediaUrl, thumbnailUrl: swapTo.thumbnailUrl }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Bytt øvelse for Avansert" })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: `Valg for ${variant.title} (Avansert)` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Fjern nivådeling" }));
    await waitFor(() => expect(saveItemVariant).toHaveBeenCalledWith(draft.id, paired.id, null));
  });
});
