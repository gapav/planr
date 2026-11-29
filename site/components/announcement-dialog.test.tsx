import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Announcement } from "@/lib/announcements";
import { AnnouncementDialog } from "./announcement-dialog";

const slide = (n: number) => ({ image: `/whats-new/test/${n}.png`, width: 800, height: 500, alt: `Bilde ${n}`, caption: `Tekst ${n}` });
const announcement = (slides: number): Announcement => ({ id: "test", date: "2026-11-29", title: "Nyhet: Test", intro: "Innledning", slides: Array.from({ length: slides }, (_, i) => slide(i + 1)) });

describe("AnnouncementDialog", () => {
  it("steps through the slides, with «Skjønner» only on the last", () => {
    const onClose = vi.fn();
    render(<AnnouncementDialog open announcement={announcement(3)} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "Nyhet: Test" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Bilde 1" })).toHaveAttribute("src", "/whats-new/test/1.png");
    expect(screen.getByText("Tekst 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Bilde 1 av 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Forrige" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Skjønner" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Neste" }));
    expect(screen.getByRole("img", { name: "Bilde 2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Forrige" }));
    expect(screen.getByRole("img", { name: "Bilde 1" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Neste" }));
    fireEvent.click(screen.getByRole("button", { name: "Neste" }));
    expect(screen.getByRole("img", { name: "Bilde 3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neste" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skjønner" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a single slide with «Skjønner» and no steps", () => {
    render(<AnnouncementDialog open announcement={announcement(1)} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Skjønner" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neste" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/av 1/)).not.toBeInTheDocument();
  });

  it("renders nothing without an announcement", () => {
    render(<AnnouncementDialog open announcement={null} onClose={vi.fn()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
