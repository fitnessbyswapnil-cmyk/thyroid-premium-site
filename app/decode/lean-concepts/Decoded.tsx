"use client";

import { useEffect, useRef } from "react";
import s from "./Decoded.module.css";

/**
 * "Decoded": the L.E.A.N. method as a lab-report card that decodes itself.
 *
 * The server HTML is the finished card (filled badges, real names, the
 * DECODED tag, the marker band), so with no JavaScript, before hydration,
 * under reduced motion, or with the card already on screen at load, nothing
 * moves and nothing is missing.
 *
 * Only when the card starts off screen is it armed: names hide behind an
 * aria-hidden overlay of code glyphs and the badges empty. When 35% of it is
 * in view, one rAF loop sweeps a red scan line down the rows; the line fills
 * each badge exactly where it is, and each name resolves left to right as the
 * line reaches it. Then the line fades, the tag appears and the marker wipes
 * in (both CSS transitions). The real text never leaves the DOM, the rows
 * never change size, and the whole run is under 3 seconds.
 */

const ROWS = [
  { letter: "L", name: "Labs Decoded" },
  { letter: "E", name: "Eat for Hormones" },
  { letter: "A", name: "Activate Metabolism" },
  { letter: "N", name: "Nourish Recovery" },
] as const;

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#%/*";

// Timeline in seconds, from the moment the card is 35% in view.
const SCAN_FROM = 0.05; // line starts moving
const SCAN_FOR = 1.6; // top row to bottom row
const FADE_IN = 0.15;
const FADE_OUT = 0.25;
const RESOLVE_FOR = 0.5; // one name, first glyph flicker to last letter
const SHUFFLE_FOR = 0.08; // pure flicker before the first letter lands
const TICK_MS = 50; // glyphs change 20 times a second, not every frame
const END_AT = 1.8; // tag (0.4 s), then marker (0.2 s delay + 0.6 s) in CSS
const DONE_AT = 2.75;
const TRIGGER = 0.35;

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const easeInOutSine = (p: number) => 0.5 - Math.cos(Math.PI * p) / 2;

function scramble(text: string, from: number) {
  let out = "";
  for (let i = from; i < text.length; i++) {
    out += text[i] === " " ? " " : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
  }
  return out;
}

type Row = {
  li: HTMLElement;
  badge: HTMLElement;
  fill: HTMLElement;
  done: HTMLElement;
  todo: HTMLElement;
  text: string;
  top: number;
  h: number;
  start: number;
  landed: number;
  clip: string;
  clear: boolean;
};

export default function Decoded() {
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = card.getBoundingClientRect();
    if (box.top < window.innerHeight && box.bottom > 0) return; // on screen at load: stay finished

    const list = card.querySelector<HTMLElement>("[data-list]");
    const scan = card.querySelector<HTMLElement>("[data-scan]");
    if (!list || !scan) return;

    const rows: Row[] = [];
    for (const li of card.querySelectorAll<HTMLElement>("[data-row]")) {
      const badge = li.querySelector<HTMLElement>("[data-badge]");
      const fill = li.querySelector<HTMLElement>("[data-fill]");
      const real = li.querySelector<HTMLElement>("[data-real]");
      const done = li.querySelector<HTMLElement>("[data-done]");
      const todo = li.querySelector<HTMLElement>("[data-todo]");
      if (!badge || !fill || !real || !done || !todo) return;
      const text = real.textContent ?? "";
      rows.push({ li, badge, fill, done, todo, text, top: 0, h: 1, start: -1, landed: -1, clip: "", clear: false });
    }

    const reset = () => {
      delete card.dataset.phase;
      delete card.dataset.end;
      scan.style.transform = "";
      scan.style.opacity = "";
      for (const row of rows) {
        delete row.li.dataset.live;
        delete row.li.dataset.clear;
        row.fill.style.clipPath = "";
        row.done.textContent = "";
        row.todo.textContent = "";
      }
    };

    // Armed: encoded names, empty badges, no tag, no marker.
    card.dataset.phase = "armed";
    for (const row of rows) row.todo.textContent = scramble(row.text, 0);

    let raf = 0;

    const run = () => {
      card.dataset.phase = "run";
      const listBox = list.getBoundingClientRect();
      const height = listBox.height;
      const base = list.offsetTop;
      for (const row of rows) {
        const b = row.badge.getBoundingClientRect();
        row.top = b.top - listBox.top;
        row.h = b.height || 1;
      }

      let t0 = -1;
      let lastTick = -1;

      const frame = (now: number) => {
        if (t0 < 0) t0 = now;
        const ms = now - t0;
        const t = ms / 1000;
        const tick = Math.floor(ms / TICK_MS);
        const newTick = tick !== lastTick;
        lastTick = tick;

        // The scan line.
        const y = height * easeInOutSine(clamp01((t - SCAN_FROM) / SCAN_FOR));
        const lineEnd = SCAN_FROM + SCAN_FOR;
        const opacity = t < lineEnd ? clamp01(t / FADE_IN) : 1 - clamp01((t - lineEnd) / FADE_OUT);
        scan.style.transform = `translate3d(0, ${(base + y).toFixed(1)}px, 0)`;
        scan.style.opacity = opacity.toFixed(3);

        for (const row of rows) {
          // The badge fills down to wherever the line is.
          const clip = `inset(0 0 ${((1 - clamp01((y - row.top) / row.h)) * 100).toFixed(1)}% 0)`;
          if (clip !== row.clip) {
            row.fill.style.clipPath = clip;
            row.clip = clip;
          }

          if (row.clear) continue;
          if (row.start < 0) {
            if (y < row.top) continue;
            row.start = t;
            row.li.dataset.live = "";
          }

          // The name flickers, then lands left to right.
          const local = t - row.start;
          const len = row.text.length;
          const landed =
            local < SHUFFLE_FOR ? 0 : Math.floor(len * clamp01((local - SHUFFLE_FOR) / (RESOLVE_FOR - SHUFFLE_FOR)));
          if (landed >= len) {
            row.li.dataset.clear = "";
            row.done.textContent = "";
            row.todo.textContent = "";
            row.clear = true;
          } else if (newTick || landed !== row.landed) {
            row.done.textContent = row.text.slice(0, landed);
            row.todo.textContent = scramble(row.text, landed);
            row.landed = landed;
          }
        }

        if (t >= END_AT && card.dataset.end === undefined) card.dataset.end = "";

        if (t >= DONE_AT) {
          reset(); // the finished state is the server state
          return;
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };

    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting && e.intersectionRatio >= TRIGGER - 0.01)) return;
        io.disconnect();
        run();
      },
      { threshold: TRIGGER },
    );
    io.observe(card);

    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
      reset();
    };
  }, []);

  return (
    <div className={s.wrap}>
      <div ref={cardRef} className={s.card}>
        <div className={s.head}>
          <p className={s.eyebrow}>L.E.A.N. Method</p>
          <span className={s.tag}>
            <svg className={s.tick} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
              <path d="M2.5 6.4 4.9 8.7 9.5 3.6" />
            </svg>
            Decoded
          </span>
        </div>

        <span className={s.scan} data-scan aria-hidden="true" />

        <ol className={s.list} data-list role="list" aria-label="The L.E.A.N. method">
          {ROWS.map((row) => (
            <li key={row.letter} className={s.row} data-row>
              <span className={s.badge} data-badge>
                {row.letter}
                <span className={s.fill} data-fill aria-hidden="true">
                  {row.letter}
                </span>
              </span>
              <span className={s.name}>
                <span className={s.real} data-real>
                  {row.name}
                </span>
                <span className={s.code} aria-hidden="true">
                  <span data-done />
                  <span className={s.todo} data-todo />
                </span>
              </span>
            </li>
          ))}
        </ol>

        <div className={s.foot}>
          <p className={s.close}>
            Most stuck women are blocked at <span className={s.mark}>one letter</span>. The free call finds which
            one.
          </p>
        </div>
      </div>
    </div>
  );
}
