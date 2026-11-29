import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANNOUNCEMENTS, announcementToShow, readSeenAnnouncement, rememberSeenAnnouncement, SEEN_ANNOUNCEMENT_KEY, subscribeSeenAnnouncement, type Announcement } from "./announcements";

const entry = (id: string, date: string): Announcement => ({ id, date, title: id, intro: "", slides: [] });
const list = [entry("b", "2026-12-01"), entry("a", "2026-11-01")];

describe("announcementToShow", () => {
  it("shows the newest to a device that has seen nothing", () => {
    expect(announcementToShow(null, "2026-01-01T00:00:00Z", list)?.id).toBe("b");
  });
  it("shows nothing once the newest has been seen", () => {
    expect(announcementToShow("b", "2026-01-01T00:00:00Z", list)).toBeNull();
  });
  it("shows only the newest to a device that saw an older one", () => {
    expect(announcementToShow("a", "2026-01-01T00:00:00Z", list)?.id).toBe("b");
  });
  it("skips a coach whose account is newer than the announcement", () => {
    expect(announcementToShow(null, "2026-12-02T08:00:00Z", list)).toBeNull();
  });
  it("still shows it to an account created on the day itself", () => {
    expect(announcementToShow(null, "2026-12-01T23:00:00Z", list)?.id).toBe("b");
  });
  it("shows it when the account's age is unknown", () => {
    expect(announcementToShow(null, undefined, list)?.id).toBe("b");
  });
  it("shows nothing when there is nothing to announce", () => {
    expect(announcementToShow(null, null, [])).toBeNull();
  });
});

describe("ANNOUNCEMENTS", () => {
  it("has unique ids, ISO dates newest first, and at least one slide each", () => {
    expect(new Set(ANNOUNCEMENTS.map((a) => a.id)).size).toBe(ANNOUNCEMENTS.length);
    for (const a of ANNOUNCEMENTS) { expect(a.date).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(a.slides.length).toBeGreaterThan(0); expect(a.title && a.intro).toBeTruthy(); }
    const dates = ANNOUNCEMENTS.map((a) => a.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });
  it("points every slide at a screenshot in public/, with alt text and a caption", () => {
    for (const slide of ANNOUNCEMENTS.flatMap((a) => a.slides)) {
      expect(existsSync(join(__dirname, "..", "public", slide.image)), slide.image).toBe(true);
      expect(slide.alt.trim(), slide.image).not.toBe("");
      expect(slide.caption.trim(), slide.image).not.toBe("");
      expect(slide.width > 0 && slide.height > 0, slide.image).toBe(true);
    }
  });
});

describe("seen announcement storage", () => {
  afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear(); });

  it("reads and writes grep-seen-announcement and tells subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSeenAnnouncement(listener);
    expect(readSeenAnnouncement()).toBeNull();
    rememberSeenAnnouncement("b");
    expect(window.localStorage.getItem(SEEN_ANNOUNCEMENT_KEY)).toBe("b");
    expect(readSeenAnnouncement()).toBe("b");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("reports storage that throws as unavailable, and writing to it does not throw", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("SecurityError"); });
    expect(readSeenAnnouncement()).toBe(false);
    expect(() => rememberSeenAnnouncement("b")).not.toThrow();
  });
});
