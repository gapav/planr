"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import { useState } from "react";
import type { Announcement } from "@/lib/announcements";
import { cn } from "@/lib/utils";
import { Button, Modal } from "./ui";

/**
 * «Nyhet» — one announcement, one screenshot at a time (decision 18). The
 * shell decides when it opens and remembers the id however it is closed.
 *
 * Screenshots are light-theme pictures of the app; the frame around them is
 * what makes them read as pictures, rather than as part of the page, in dark.
 */
export function AnnouncementDialog({ announcement, open, onClose }: { announcement: Announcement | null; open: boolean; onClose(): void }) {
  const [index, setIndex] = useState(0);
  if (!announcement) return null;
  const slides = announcement.slides;
  const slide = slides[Math.min(index, slides.length - 1)];
  const last = index >= slides.length - 1;

  return <Modal open={open} onClose={onClose} size="lg" title={announcement.title} description={announcement.intro}>
    <div className="grid gap-5">
      {slide && <figure className="grid gap-3">
        {/* One shape for every slide, so «Neste» does not move under the thumb. */}
        <div className="grid aspect-[3/2] place-items-center overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--paper-deep)] p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a static screenshot with its own size; nothing to optimise */}
          <img src={slide.image} width={slide.width} height={slide.height} alt={slide.alt} className="block h-auto max-h-full w-auto max-w-full rounded-xl shadow-sm" />
        </div>
        <figcaption className="text-sm leading-6">{slide.caption}</figcaption>
      </figure>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {slides.length > 1
          ? <p className="flex items-center gap-1.5" aria-label={`Bilde ${index + 1} av ${slides.length}`}>
            {slides.map((s, i) => <span key={s.image} aria-hidden="true" className={cn("h-2 rounded-full transition-all", i === index ? "w-5 bg-[var(--accent)]" : "w-2 bg-[var(--line)]")} />)}
          </p>
          : <span />}
        <div className="flex gap-2">
          {index > 0 && <Button type="button" variant="secondary" onClick={() => setIndex(index - 1)}><ArrowLeft size={16} aria-hidden="true" />Forrige</Button>}
          {last
            ? <Button type="button" onClick={onClose} autoFocus>Skjønner</Button>
            : <Button type="button" onClick={() => setIndex(index + 1)} autoFocus>Neste<ArrowRight size={16} aria-hidden="true" /></Button>}
        </div>
      </div>
    </div>
  </Modal>;
}
