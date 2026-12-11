/**
 * BodyMap — a woman's outline with the six places the Root Cause looks at.
 * Each place is drawn red when it is one of her root causes, green when her
 * report shows it inside the lab's range, and grey when it has not been
 * checked. A leader line runs from each place to its label.
 *
 * Presentation only: the statuses come from lib/root-cause (zonesOf).
 */
import type { BodyZone } from "@/lib/root-cause";

const RED = "#B01030";
const GREEN = "#1B7F52";
const GREY = "#B9ADA1";
const INK = "#22090F";
const INK2 = "#5B4E48";

// The left half of the outline, from the neck down to the centre; the right
// half is its mirror image, drawn back up.
const START: [number, number] = [92, 66];
const LEFT: Array<[number, number, number, number, number, number]> = [
  [92, 76, 90, 82, 82, 86],
  [70, 90, 57, 92, 52, 102],
  [47, 112, 45, 128, 43, 146],
  [41, 166, 37, 190, 35, 212],
  [34, 222, 37, 229, 41, 227],
  [45, 225, 46, 216, 47, 208],
  [50, 188, 54, 164, 57, 146],
  [59, 136, 61, 128, 64, 124],
  [66, 150, 72, 172, 73, 190],
  [74, 206, 64, 222, 64, 242],
  [64, 264, 70, 300, 74, 330],
  [77, 352, 78, 374, 79, 392],
  [79, 400, 73, 404, 75, 408],
  [79, 412, 92, 412, 93, 406],
  [94, 396, 92, 374, 92, 352],
  [92, 320, 96, 290, 98, 268],
  [99, 264, 100, 262, 100, 262],
];

function outline(): string {
  const m = (x: number) => 200 - x;
  let d = `M ${START[0]} ${START[1]}`;
  for (const s of LEFT) d += ` C ${s.join(" ")}`;
  // Walk the same segments backwards on the mirrored side.
  for (let i = LEFT.length - 1; i >= 0; i--) {
    const [c1x, c1y, c2x, c2y] = LEFT[i];
    const prev = i ? [LEFT[i - 1][4], LEFT[i - 1][5]] : START;
    d += ` C ${m(c2x)} ${c2y} ${m(c1x)} ${c1y} ${m(prev[0])} ${prev[1]}`;
  }
  return `${d} Z`;
}
const BODY = outline();

// Where each place sits on the body (body coordinates), and the side its label goes.
const SPOTS: Record<BodyZone["id"], { x: number; y: number; side: "left" | "right"; shape: string }> = {
  thyroid: { x: 100, y: 79, side: "right", shape: "M100 79 c-3 -5 -10 -6 -11 -1 c-1 5 5 8 11 4 c6 4 12 1 11 -4 c-1 -5 -8 -4 -11 1 z" },
  energy: { x: 106, y: 122, side: "right", shape: "M106 112 c4 6 8 10 8 14 a8 8 0 0 1 -16 0 c0 -4 4 -8 8 -14 z" },
  fats: { x: 88, y: 160, side: "left", shape: "M78 156 c4 -6 18 -7 22 -2 c2 4 -2 9 -8 10 c-6 1 -12 0 -14 -8 z" },
  sugar: { x: 110, y: 174, side: "right", shape: "M100 176 c4 -5 14 -7 20 -4 c3 2 1 6 -3 7 c-6 1 -13 1 -17 -3 z" },
  hormone: { x: 100, y: 230, side: "left", shape: "M92 226 c2 6 14 6 16 0 M90 224 a3 3 0 1 0 0.1 0 M110 224 a3 3 0 1 0 0.1 0" },
  inflam: { x: 80, y: 330, side: "left", shape: "M80 324 a6 6 0 1 0 0.1 0 M120 324 a6 6 0 1 0 0.1 0" },
};

const colorOf = (s: BodyZone["status"]) => (s === "flag" ? RED : s === "ok" ? GREEN : GREY);
const wordOf = (s: BodyZone["status"]) => (s === "flag" ? "Holding your weight" : s === "ok" ? "Inside the healthy range" : "Not checked yet");

export function BodyMap({ zones }: { zones: BodyZone[] }) {
  const OX = 210; // the body sits in the middle of a 620-wide drawing
  // Labels sit level with their place, pushed down just enough not to overlap.
  const labelAt = new Map<BodyZone["id"], number>();
  for (const side of ["left", "right"] as const) {
    let y = 0;
    for (const z of zones.filter((x) => SPOTS[x.id].side === side).sort((p, q) => SPOTS[p.id].y - SPOTS[q.id].y)) {
      y = Math.max(y ? y + 72 : 0, SPOTS[z.id].y);
      labelAt.set(z.id, y);
    }
  }
  const bySide = { left: zones.filter((z) => SPOTS[z.id].side === "left"), right: zones.filter((z) => SPOTS[z.id].side === "right") };
  return (
    <svg className="rc-bodymap" viewBox="0 0 620 440" role="img" aria-label="Body map: where her root causes sit">
      <defs>
        <linearGradient id="rcSkin" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#F6EEE4" />
        </linearGradient>
      </defs>
      <g transform={`translate(${OX} 0)`}>
        <ellipse cx="100" cy="40" rx="22" ry="27" fill="url(#rcSkin)" stroke="#CDBFB0" strokeWidth="1.6" />
        <path d={BODY} fill="url(#rcSkin)" stroke="#CDBFB0" strokeWidth="1.6" strokeLinejoin="round" />
        {zones.map((z) => {
          const s = SPOTS[z.id];
          const c = colorOf(z.status);
          return (
            <g key={z.id}>
              {z.status === "flag" ? <circle className="rc-pulse" cx={s.x} cy={s.y} r="15" fill={c} opacity="0.16" /> : null}
              <path d={s.shape} fill={z.status === "none" ? GREY : c} fillOpacity={z.status === "none" ? 0.18 : z.status === "flag" ? 0.9 : 0.75} stroke={c} strokeWidth="1.6" strokeDasharray={z.status === "none" ? "3 3" : undefined} />
            </g>
          );
        })}
      </g>
      {(["left", "right"] as const).map((side) =>
        bySide[side].map((z) => {
          const s = SPOTS[z.id];
          const c = colorOf(z.status);
          const y = labelAt.get(z.id) ?? s.y;
          const bx = OX + s.x;
          const lx = side === "left" ? OX - 14 : OX + 214;
          const tx = side === "left" ? OX - 22 : OX + 222;
          const anchor = side === "left" ? "end" : "start";
          return (
            <g key={z.id}>
              <polyline points={`${bx},${s.y} ${lx},${y} ${side === "left" ? lx - 6 : lx + 6},${y}`} fill="none" stroke={c} strokeWidth="1.2" opacity="0.8" />
              <circle cx={bx} cy={s.y} r="2.6" fill={c} />
              <text x={tx} y={y - 5} textAnchor={anchor} style={{ font: "700 17px var(--f-serif), Poppins, sans-serif" }} fill={INK}>{z.name}</text>
              <text x={tx} y={y + 14} textAnchor={anchor} style={{ font: "600 13.5px var(--f-sans), Inter, sans-serif" }} fill={c}>{wordOf(z.status)}</text>
              {z.detail ? <text x={tx} y={y + 31} textAnchor={anchor} style={{ font: "500 13.5px var(--f-sans), Inter, sans-serif" }} fill={INK2}>{z.detail.length > 24 ? z.detail.split(", ")[0] : z.detail}</text> : null}
            </g>
          );
        }),
      )}
    </svg>
  );
}
