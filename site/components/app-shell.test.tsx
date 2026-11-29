import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSessions, demoTeams, demoUser } from "@/lib/demo-data";
import { ANNOUNCEMENTS, SEEN_ANNOUNCEMENT_KEY } from "@/lib/announcements";
import { AppShell } from "./app-shell";
import { WorkoutSession } from "./live-session";

const mocks = vi.hoisted(() => ({ useGrep: vi.fn(), replace: vi.fn(), push: vi.fn(), pathname: vi.fn(() => "/exercises") }));

vi.mock("./app-provider", () => ({ useGrep: mocks.useGrep }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname(), useRouter: () => ({ replace: mocks.replace, push: mocks.push }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode; href: string }) => <a href={href} {...props}>{children}</a>,
}));

function grepState(user: typeof demoUser | null, sidebarCollapsed = false) {
  return {
    user,
    authLoading: false,
    workspaceLoaded: true,
    isDemoMode: true,
    teams: demoTeams,
    currentTeam: demoTeams[0],
    setCurrentTeamId: vi.fn(),
    sidebarCollapsed,
    setSidebarCollapsed: vi.fn(),
    signOut: vi.fn(),
    notice: null,
    clearNotice: vi.fn(),
  };
}

describe("AppShell navigation", () => {
  // These are about navigation; the «Nyhet» dialog has its own tests below.
  beforeEach(() => { mocks.useGrep.mockReset(); mocks.replace.mockReset(); mocks.push.mockReset(); mocks.pathname.mockReturnValue("/exercises"); window.localStorage.setItem(SEEN_ANNOUNCEMENT_KEY, ANNOUNCEMENTS[0].id); });

  // Whatever the coach was looking at belonged to the old team, so the switch
  // lands on the one page that is about the new one.
  it("sends the coach to the overview when they switch team", () => {
    const state = grepState(demoUser);
    mocks.useGrep.mockReturnValue(state);
    render(<AppShell><p>Innhold</p></AppShell>);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: demoTeams[1].id } });

    expect(state.setCurrentTeamId).toHaveBeenCalledWith(demoTeams[1].id);
    expect(mocks.push).toHaveBeenCalledWith("/");
  });

  it("keeps the app sidebar on the exercise route for signed-in coaches", () => {
    const state = grepState(demoUser);
    mocks.useGrep.mockReturnValue(state);

    render(<AppShell><div>Exercise library</div></AppShell>);

    expect(screen.getByRole("complementary")).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Hovedmeny" })).getByRole("link", { name: "Øvelsesbank" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skjul sidemenyen" }));
    expect(state.setSidebarCollapsed).toHaveBeenCalledWith(true);
  });

  it("hides the exercise library behind the sign-in gate", () => {
    mocks.useGrep.mockReturnValue(grepState(null));

    render(<AppShell><div>Exercise library</div></AppShell>);

    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.queryByText("Exercise library")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Logg inn" })).toHaveAttribute("href", "/sign-in?next=%2Fexercises");
  });

  // A deep link is worth signing in for; the bare front door is not, so an
  // unknown visitor meets the public introduction instead of an empty gate.
  it("sends a signed-out visitor from the front door to the introduction", () => {
    mocks.pathname.mockReturnValue("/");
    mocks.useGrep.mockReturnValue(grepState(null));

    render(<AppShell><div>Oversikt</div></AppShell>);

    expect(mocks.replace).toHaveBeenCalledWith("/velkommen");
    expect(screen.queryByRole("link", { name: "Logg inn" })).not.toBeInTheDocument();
    expect(screen.queryByText("Oversikt")).not.toBeInTheDocument();
  });

  it("leaves a signed-out deep link on the sign-in gate", () => {
    mocks.useGrep.mockReturnValue(grepState(null));

    render(<AppShell><div>Exercise library</div></AppShell>);

    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("renders an ordinary passwordless coach session", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));

    render(<AppShell><div>Exercise library</div></AppShell>);

    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("main")).toHaveTextContent("Exercise library");
  });

  it("keeps Oversikt from appearing selected on other routes", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    const nav = within(screen.getByRole("navigation", { name: "Hovedmeny" }));
    expect(nav.getByRole("link", { name: "Oversikt" })).not.toHaveAttribute("aria-current");
    expect(nav.getByRole("link", { name: "Øvelsesbank" })).toHaveAttribute("aria-current", "page");
  });

  // Decision 10: Håndballskolen sits after Øvelsesbank in the sidebar and in
  // «Mer», and the phone's bottom bar keeps its four.
  it("lists Håndballskolen after Øvelsesbank, marked current on its lessons", () => {
    mocks.pathname.mockReturnValue("/handballskolen/utgruppert-forsvar");
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    const links = within(screen.getByRole("navigation", { name: "Hovedmeny" })).getAllByRole("link");
    const labels = links.map((link) => link.getAttribute("aria-label"));
    expect(labels.indexOf("Håndballskolen")).toBe(labels.indexOf("Øvelsesbank") + 1);
    const lessons = links.find((link) => link.getAttribute("aria-label") === "Håndballskolen")!;
    expect(lessons).toHaveAttribute("href", "/handballskolen");
    expect(lessons).toHaveAttribute("aria-current", "page");
    expect(links.filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
  });

  it("keeps Håndballskolen in the collapsed sidebar, named for its tooltip", () => {
    mocks.pathname.mockReturnValue("/handballskolen");
    mocks.useGrep.mockReturnValue(grepState(demoUser, true));
    render(<AppShell>Innhold</AppShell>);
    const link = within(screen.getByRole("navigation", { name: "Hovedmeny" })).getByRole("link", { name: "Håndballskolen" });
    expect(link).toHaveAttribute("title", "Håndballskolen");
    expect(link).toHaveAttribute("aria-current", "page");
  });

  it("offers Håndballskolen in «Mer» but leaves the bottom bar at four", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    const bar = screen.getByRole("navigation", { name: "Hurtigmeny" });
    expect(within(bar).getAllByRole("link").map((link) => link.textContent)).toEqual(["Oversikt", "Øktkalender", "Øvelsesbank"]);
    expect(within(bar).getAllByRole("button").map((button) => button.textContent)).toEqual(["Mer"]);
    fireEvent.click(within(bar).getByRole("button", { name: "Mer" }));
    const drawer = within(screen.getByRole("dialog", { name: "Navigasjon" }));
    expect(drawer.getByRole("link", { name: "Håndballskolen" })).toHaveAttribute("href", "/handballskolen");
  });

  it("does not offer system administration to ordinary coaches", () => {
    mocks.useGrep.mockReturnValue(grepState({ ...demoUser, isGlobalAdmin: false }));
    render(<AppShell>Innhold</AppShell>);
    expect(screen.queryByRole("link", { name: "Administrasjon" })).not.toBeInTheDocument();
  });

  it("keeps administration next to primary navigation, not in the footer", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    const admin = within(screen.getByRole("navigation", { name: "Systemadministrasjon" })).getByRole("link", { name: "Administrasjon" });
    expect(admin).toHaveAttribute("href", "/admin");
    expect(admin.closest(".grep-sidebar-footer")).toBeNull();
  });

  it("closes mobile navigation with Escape and restores focus and scrolling", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    const trigger = screen.getByRole("button", { name: "Åpne menyen" });
    trigger.focus(); fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Navigasjon" })).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).not.toBe("hidden");
    expect(trigger).toHaveFocus();
  });
});

// «Nyhet» (decision 18): the newest announcement, once per device.
describe("AppShell «Nyhet»", () => {
  const latest = ANNOUNCEMENTS[0];
  const dialog = () => screen.queryByRole("dialog", { name: latest.title });

  beforeEach(() => {
    mocks.useGrep.mockReset(); mocks.replace.mockReset(); mocks.push.mockReset(); mocks.pathname.mockReturnValue("/exercises");
    window.localStorage.clear();
  });
  afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear(); });

  it("opens for a returning coach with nothing stored", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    expect(dialog()).toBeInTheDocument();
    expect(within(dialog()!).getByText(latest.intro)).toBeInTheDocument();
  });

  it("opens for a coach who last saw an older announcement", () => {
    window.localStorage.setItem(SEEN_ANNOUNCEMENT_KEY, "2020-01-eldre");
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    expect(dialog()).toBeInTheDocument();
  });

  it("stays closed once this device has seen it", () => {
    window.localStorage.setItem(SEEN_ANNOUNCEMENT_KEY, latest.id);
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    expect(dialog()).not.toBeInTheDocument();
  });

  it("stores the id and closes on «Skjønner» after the last slide", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell>Innhold</AppShell>);
    for (let i = 1; i < latest.slides.length; i++) fireEvent.click(screen.getByRole("button", { name: "Neste" }));
    fireEvent.click(screen.getByRole("button", { name: "Skjønner" }));
    expect(window.localStorage.getItem(SEEN_ANNOUNCEMENT_KEY)).toBe(latest.id);
    expect(dialog()).not.toBeInTheDocument();
  });

  it("stores the id when closed with Escape or the backdrop", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    const { unmount } = render(<AppShell>Innhold</AppShell>);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog()).not.toBeInTheDocument();
    expect(window.localStorage.getItem(SEEN_ANNOUNCEMENT_KEY)).toBe(latest.id);
    unmount(); window.localStorage.clear();

    render(<AppShell>Innhold</AppShell>);
    fireEvent.pointerDown(dialog()!.parentElement!);
    expect(dialog()).not.toBeInTheDocument();
    expect(window.localStorage.getItem(SEEN_ANNOUNCEMENT_KEY)).toBe(latest.id);
  });

  it("skips a coach whose account is newer than the announcement", () => {
    mocks.useGrep.mockReturnValue(grepState({ ...demoUser, createdAt: "2099-01-01T00:00:00Z" }));
    render(<AppShell>Innhold</AppShell>);
    expect(dialog()).not.toBeInTheDocument();
  });

  it("waits until the user and teams are loaded", () => {
    mocks.useGrep.mockReturnValue({ ...grepState(demoUser), workspaceLoaded: false });
    const { rerender } = render(<AppShell>Innhold</AppShell>);
    expect(dialog()).not.toBeInTheDocument();
    mocks.useGrep.mockReturnValue({ ...grepState(demoUser), authLoading: true });
    rerender(<AppShell>Innhold</AppShell>);
    expect(dialog()).not.toBeInTheDocument();
    mocks.useGrep.mockReturnValue(grepState(null));
    rerender(<AppShell>Innhold</AppShell>);
    expect(dialog()).not.toBeInTheDocument();
  });

  it("shows nothing when storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("SecurityError"); });
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    expect(() => render(<AppShell>Innhold</AppShell>)).not.toThrow();
    expect(dialog()).not.toBeInTheDocument();
  });

  it("waits while the support dialog is open", () => {
    mocks.useGrep.mockReturnValue({ ...grepState(demoUser), sendSupportMessage: vi.fn() });
    render(<AppShell>Innhold</AppShell>);
    fireEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: "Kontakt support" }));
    expect(screen.getByRole("dialog", { name: "Kontakt support" })).toBeInTheDocument();
    expect(dialog()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(dialog()).toBeInTheDocument();
  });

  it("stays away from the immersive shell", () => {
    mocks.useGrep.mockReturnValue(grepState(demoUser));
    render(<AppShell immersive>Innhold</AppShell>);
    expect(dialog()).not.toBeInTheDocument();
  });

  it("does not interrupt a live workout", () => {
    const live = { ...demoSessions[0], status: "in_progress" as const };
    mocks.useGrep.mockReturnValue({ ...grepState(demoUser), sessions: [live], undoWorkoutStart: vi.fn(), finishWorkout: vi.fn(), reopenSession: vi.fn(), copySession: vi.fn() });
    render(<WorkoutSession sessionId={live.id} />);
    expect(screen.getByText("Økten pågår")).toBeInTheDocument();
    expect(dialog()).not.toBeInTheDocument();
  });

  it("opens in demo mode the same way", () => {
    mocks.useGrep.mockReturnValue({ ...grepState(demoUser), isDemoMode: true });
    render(<AppShell>Innhold</AppShell>);
    expect(dialog()).toBeInTheDocument();
  });
});
