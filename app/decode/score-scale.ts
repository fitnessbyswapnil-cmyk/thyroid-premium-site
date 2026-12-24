/**
 * app/decode/score-scale.ts: the picture on the quiz's score screen. A dial from
 * green to red around a live flame, drawn on one canvas with no library.
 *
 * The flame is her fat burning. The dial lights up once, then every sign pushes
 * the pointer to the right, drops a steel stud behind it and shrinks the flame.
 * The pointer ends at score / 100 and the flame's size comes from the same
 * number. While she holds the flame the studs lift and the flame grows (peek).
 *
 * Two clocks run here. Timers play the reveal, so it always finishes. The frame
 * loop only draws, and stops while the tab is hidden or the dial is off screen.
 *
 * A "sign" is its place in the reveal: 0 is the first one shown.
 */

export type ScaleHandle = {
  peek(on: boolean): void;
  booked(): void;
  light(sign: number): void;
  stop(): void;
};

export type ScaleOptions = {
  /** 0..100. */
  score: number;
  /** How many signs were found, so how many studs. */
  signs: number;
  /** Reduced motion: draw the finished picture at once, no loop. */
  reduced: boolean;
  /** A sign pushes the pointer now. Not called when `reduced`. */
  onSign(sign: number): void;
  /** That sign's stud lands. */
  onStud(sign: number): void;
  /** The reveal is over. */
  onEnd(): void;
  /** The pointer's place, 0..1, each time it moves by 1/40. */
  onFace(p: number): void;
  /** She tapped a stud on the canvas. */
  onTapStud(sign: number): void;
};

/** Where the pointer rests after a sign, 0..1. With no signs it is the score itself. */
export function pointerAfter(sign: number, signs: number, score: number): number {
  const end = Math.max(0, Math.min(1, score / 100));
  return signs > 0 ? ((sign + 1) / signs) * end : end;
}

// ---- The picture's own units. The canvas is 390 x 222 whatever its CSS size.

const W = 390;
const H = 222;
/** The dial's centre. */
const CX = 195;
const CY = 190;
/** The glow's centre and the flame's foot. */
const FLAME_Y = 118;
const FLAME_FOOT = 150;
/** How many strokes make the dial. */
const BARS = 60;
/** Studs sit on this radius, a little to the left of where the pointer rests. */
const STUD_LINE = 113;
const STUD_RADIUS = 8.2;
const STUD_BEHIND = 0.062;
/** The pointer cannot swing back further than this behind its place: the stud holds it. */
const WALL_BEHIND = 0.026;
/** A tap this close to a stud, in CSS pixels, counts as a tap on it. */
const TAP_RADIUS = 22;

// ---- Timing, in ms.

const FIRST_SIGN = 1450;
const AFTER_LAST_SIGN = 60;
const END_WITHOUT_SIGNS = 1900;
const NUDGE_EVERY = 4300;
const signGap = (signs: number) => (signs < 4 ? 1250 : signs < 6 ? 950 : 740);

// ---- Colour.

type Colour = readonly [number, number, number];

const mix = (a: Colour, b: Colour, f: number): Colour => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
  a[2] + (b[2] - a[2]) * f,
];
const rgba = (c: Colour, alpha = 1) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;

/** Green, lime, yellow, orange, red. */
const DIAL: readonly Colour[] = [
  [20, 190, 106],
  [158, 208, 62],
  [255, 215, 94],
  [255, 128, 52],
  [238, 40, 44],
];

function dialColour(p: number): Colour {
  const x = Math.max(0, Math.min(0.9999, p)) * (DIAL.length - 1);
  const k = Math.floor(x);
  return mix(DIAL[k], DIAL[k + 1], x - k);
}

/** The angle of a place on the dial: 0 is far left, 1 is far right. */
const angleOf = (p: number) => ((174 - 168 * p) * Math.PI) / 180;

/** The dial's strokes, worked out once: only their brightness and length move. */
const BAR = Array.from({ length: BARS }, (_, i) => {
  const place = i / (BARS - 1);
  const a = angleOf(place);
  return { place, cos: Math.cos(a), sin: Math.sin(a), colour: rgba(dialColour(place)) };
});

/** The flame's outline from foot to tip: how wide it is and how much it sways. */
const FLAME_STEPS = 22;
const FLAME_SHAPE = Array.from({ length: FLAME_STEPS + 1 }, (_, i) => {
  const u = i / FLAME_STEPS;
  return {
    u,
    width: Math.pow(Math.sin(Math.PI * Math.pow(u, 0.52)), 0.9),
    sway: Math.pow(u, 1.25) * 2.1,
  };
});

// ---- Everything that moves.

type Stud = {
  /** Its place on the dial. */
  p: number;
  /** 0..1 while it drops in. */
  landed: number;
  /** 0..1 while it lifts for the goal. */
  lifted: number;
};

type Bit = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** Smoke grows, sparks do not. */
  growth: number;
  life: number;
  alpha: number;
  colour: string;
};

type State = {
  /** Seconds of drawing so far. */
  time: number;
  /** The opening sweep, 0 to 1.05. After it the pointer obeys the spring. */
  boot: number;
  swept: boolean;
  /** The pointer: where it is, how fast it moves, where it wants to rest. */
  pointer: number;
  speed: number;
  home: number;
  /** The pointer bounces off this place. -1: nothing there. */
  wall: number;
  /** A steady pull, used to tug the pointer against its stud. */
  pull: number;
  /** The flame, 1 is full. */
  flame: number;
  flare: number;
  gust: number;
  quake: number;
  /** The white flash when the pointer hits its stud. */
  clang: number;
  /** The ring that invites her to hold the flame. */
  hint: number;
  /** The number under the flame, and the number it counts to. */
  shown: number;
  count: number;
  studs: Stud[];
  bits: Bit[];
  /** The sign whose stud has a white ring, or -1. */
  lit: number;
  /** She is holding the flame. */
  goal: boolean;
};

const startState = (): State => ({
  time: 0,
  boot: 0,
  swept: false,
  pointer: 0,
  speed: 0,
  home: 0,
  wall: -1,
  pull: 0,
  flame: 1,
  flare: 0,
  gust: 0,
  quake: 0,
  clang: 0,
  hint: 0,
  shown: 0,
  count: 0,
  studs: [],
  bits: [],
  lit: -1,
  goal: false,
});

// ---- One step of movement.

function stepSweep(s: State, dt: number) {
  s.boot += dt * 1.5;
  const u = Math.min(1, s.boot);
  const x = u < 0.55 ? u / 0.55 : Math.max(0, 1 - (u - 0.55) / 0.45);
  s.pointer = x * x * (3 - 2 * x);
  if (s.boot >= 1.05) {
    s.swept = true;
    s.pointer = s.speed = 0;
  }
}

/** A spring towards home, in four small steps so it stays steady on slow phones. */
function stepPointer(s: State, dt: number) {
  const h = dt / 4;
  for (let i = 0; i < 4; i++) {
    s.speed += (s.pull || -(s.pointer - s.home) * 150) * h;
    s.speed *= 1 - (s.pull ? 1 : 9) * h;
    s.pointer += s.speed * h;
    if (s.pointer < s.wall) {
      s.pointer = s.wall;
      s.speed *= -0.42;
      if (s.pull) {
        s.clang = 0.8;
        s.pull = 0;
      }
    }
    if (s.pointer < 0) {
      s.pointer = 0;
      s.speed *= -0.3;
    }
    if (s.pointer > 1.02) {
      s.pointer = 1.02;
      s.speed *= -0.3;
    }
  }
}

/** Sparks (a colour) or smoke (none), rising from the flame. */
function puff(s: State, count: number, spark: string, alpha: number, rise: number) {
  for (let i = 0; i < count; i++) {
    s.bits.push({
      x: CX + (Math.random() - 0.5) * 34,
      y: 138 - Math.random() * 40 * s.flame,
      vx: (Math.random() - 0.5) * 46 + s.gust * 50,
      vy: -rise * (0.5 + Math.random()),
      radius: spark ? 1 + Math.random() * 1.5 : 5 + Math.random() * 6,
      growth: spark ? 0 : 13,
      life: 1,
      alpha,
      colour: spark || "#8d807c",
    });
  }
}

function stepBits(s: State, dt: number) {
  if (Math.random() < dt * (3 + 11 * s.flame) && s.boot > 0.6) {
    puff(s, 1, Math.random() < 0.5 ? "#ffd75e" : "#ff8a3d", 0.9, 58);
  }
  for (const b of s.bits) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.radius += b.growth * dt;
    b.life -= dt * (b.growth ? 1.1 : 1.25);
  }
  s.bits = s.bits.filter((b) => b.life > 0);
}

function step(s: State, dt: number) {
  s.time += dt;
  if (s.swept) stepPointer(s, dt);
  else stepSweep(s, dt);

  s.flame += (1 - s.home - s.flame) * Math.min(1, dt * (s.goal ? 5 : 7));
  s.gust *= Math.exp(-dt * 3.6);
  s.quake *= Math.exp(-dt * 11);
  s.flare *= Math.exp(-dt * 1.5);
  s.clang = Math.max(0, s.clang - dt * 3);
  for (const stud of s.studs) {
    stud.landed = Math.min(1, stud.landed + dt * 7.5);
    stud.lifted += ((s.goal ? 1 : 0) - stud.lifted) * Math.min(1, dt * (s.goal ? 13 : 20));
  }
  stepBits(s, dt);
  s.shown += (s.count - s.shown) * Math.min(1, dt * 10);
  if (Math.abs(s.count - s.shown) < 0.3) s.shown = s.count;
}

/** Put everything where it comes to rest, with nothing left moving. */
function settle(s: State) {
  s.boot = 1.05;
  s.swept = true;
  s.pointer = s.home;
  s.flame = 1 - s.home;
  s.shown = s.count;
  s.speed = s.pull = s.gust = s.quake = s.flare = s.clang = 0;
  s.bits = [];
  for (const stud of s.studs) {
    stud.landed = 1;
    stud.lifted = s.goal ? 1 : 0;
  }
}

// ---- Drawing, back to front.

type Pen = CanvasRenderingContext2D;

function dot(g: Pen, x: number, y: number, radius: number) {
  g.beginPath();
  g.arc(x, y, radius, 0, 7);
}

function drawDial(g: Pen, s: State) {
  const open = Math.min(1, s.boot * 2);
  g.lineWidth = 5.2;
  g.lineCap = "round";
  for (const bar of BAR) {
    if (bar.place > open) break;
    // Strokes close to the pointer stand up a little.
    const away = (bar.place - s.pointer) * BARS;
    const near = Math.exp((-away * away) / 9);
    const inner = 136 - near * 9;
    const outer = 158 + near * 6;
    g.globalAlpha = bar.place <= s.pointer + 0.004 ? 1 : 0.36 + near * 0.5;
    g.strokeStyle = bar.colour;
    g.beginPath();
    g.moveTo(CX + inner * bar.cos, CY - inner * bar.sin);
    g.lineTo(CX + outer * bar.cos, CY - outer * bar.sin);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function drawGlow(g: Pen, s: State, size: number) {
  const glow = g.createRadialGradient(CX, FLAME_Y, 4, CX, FLAME_Y, 98);
  glow.addColorStop(
    0,
    rgba(mix([190, 40, 24], [255, 150, 40], size), 0.12 + 0.36 * size + s.flare * 0.25),
  );
  glow.addColorStop(1, "rgba(255,90,20,0)");
  g.fillStyle = glow;
  g.fillRect(CX - 100, FLAME_Y - 100, 200, 200);
}

/** The right edge of the tongue being drawn, kept until the left edge is done. */
const rightX = new Float32Array(FLAME_STEPS + 1);
const edgeY = new Float32Array(FLAME_STEPS + 1);

function drawTongue(
  g: Pen,
  s: State,
  x: number,
  height: number,
  width: number,
  colour: string,
  phase: number,
) {
  const t = s.time;
  const tall = height * (1 + 0.05 * Math.sin(t * 8 + phase));
  g.beginPath();
  for (let i = 0; i <= FLAME_STEPS; i++) {
    const { u, width: shape, sway } = FLAME_SHAPE[i];
    const half = width * shape * (1 + 0.1 * Math.sin(u * 9 - t * 9 + phase));
    const wave =
      Math.sin(u * 4.2 - t * 6.3 + phase) * 0.17 + Math.sin(u * 7 - t * 10 + phase * 2) * 0.06;
    const middle = x + wave * width * sway + s.gust * 42 * u * u;
    edgeY[i] = FLAME_FOOT - u * tall;
    rightX[i] = middle + half;
    if (i) g.lineTo(middle - half, edgeY[i]);
    else g.moveTo(middle - half, edgeY[i]);
  }
  for (let i = FLAME_STEPS; i >= 0; i--) g.lineTo(rightX[i], edgeY[i]);
  g.closePath();
  g.fillStyle = colour;
  g.fill();
}

function drawFlame(g: Pen, s: State, size: number) {
  if (s.boot <= 0.35) return;
  const grown = Math.min(1, (s.boot - 0.35) * 2.6);
  const height = (20 + 74 * Math.pow(size, 1.15)) * (1 + s.flare * 0.16) * grown;
  const width = 9 + 23 * Math.pow(size, 0.8);
  const outside = rgba(mix([150, 30, 26], [255, 82, 24], size));
  const middle = rgba(mix([222, 84, 36], [255, 158, 38], size));
  const core = rgba(mix([255, 160, 84], [255, 240, 190], size));
  // A small flame has no side tongues.
  if (size > 0.3) {
    drawTongue(g, s, CX - width * 0.62, height * 0.62, width * 0.5, outside, 2.1);
    drawTongue(g, s, CX + width * 0.64, height * 0.56, width * 0.48, outside, 4.4);
  }
  drawTongue(g, s, CX, height, width, outside, 0);
  drawTongue(g, s, CX + 1, height * 0.74, width * 0.7, middle, 0.8);
  drawTongue(g, s, CX, height * 0.45, width * 0.42, core, 1.7);
}

function drawBits(g: Pen, s: State) {
  for (const b of s.bits) {
    g.globalAlpha = Math.max(0, Math.min(1, b.life * 1.6)) * b.alpha;
    g.fillStyle = b.colour;
    dot(g, b.x, b.y, b.radius);
    g.fill();
  }
  g.globalAlpha = 1;
}

function drawHint(g: Pen, s: State) {
  if (s.hint <= 0 || s.goal) return;
  const u = (s.time * 0.55) % 1;
  dot(g, CX, FLAME_Y, 30 + u * 30);
  g.lineWidth = 2;
  g.strokeStyle = `rgba(255,246,235,${0.42 * (1 - u) * s.hint})`;
  g.stroke();
}

function drawClang(g: Pen, s: State) {
  if (s.clang <= 0) return;
  g.beginPath();
  g.arc(CX, CY, 128, Math.PI, 2 * Math.PI);
  g.lineWidth = 2 + s.clang * 4;
  g.strokeStyle = `rgba(255,255,255,${s.clang * 0.5})`;
  g.stroke();
}

/** Half the side of the stud's picture: the stud and a thin clear edge. */
const STUD_HALF = 9;

/** One steel stud, drawn once and then copied. Twice its size, as it drops in large. */
function makeStud(ratio: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.round(STUD_HALF * 2 * 2 * ratio);
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  const scale = canvas.width / (STUD_HALF * 2);
  g.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.width / 2);
  const steel = g.createRadialGradient(-3, -3.5, 0.5, 0, 0, STUD_RADIUS);
  steel.addColorStop(0, "#fff");
  steel.addColorStop(0.45, "#cfc7c3");
  steel.addColorStop(1, "#6d6260");
  g.fillStyle = steel;
  dot(g, 0, 0, STUD_RADIUS);
  g.fill();
  return canvas;
}

const studX = (p: number) => CX + STUD_LINE * Math.cos(angleOf(p));
const studY = (p: number) => CY - STUD_LINE * Math.sin(angleOf(p));

function drawStuds(g: Pen, s: State, picture: HTMLCanvasElement) {
  s.studs.forEach((stud, sign) => {
    const size = (1 + (1 - stud.landed) * 2.2) * (1 - stud.lifted);
    if (size <= 0.02) return;
    const x = studX(stud.p);
    const y = studY(stud.p);
    const half = STUD_HALF * size;
    g.globalAlpha = Math.min(1, stud.landed * 2);
    g.drawImage(picture, x - half, y - half, half * 2, half * 2);
    if (s.lit === sign) {
      dot(g, x, y, STUD_RADIUS * size + 4);
      g.lineWidth = 2;
      g.strokeStyle = "#fff";
      g.stroke();
    }
  });
  g.globalAlpha = 1;
}

/** The glow's strength from its middle to its edge. */
const POINTER_GLOW = [
  [0, 0.446],
  [0.25, 0.349],
  [0.375, 0.257],
  [0.5, 0.167],
  [0.75, 0.049],
  [1, 0],
] as const;

/** The pointer: drawn lying to the right, then turned to its place. */
function drawPointer(g: Pen, s: State) {
  if (s.boot <= 0.2) return;
  const colour = dialColour(s.pointer);
  g.save();
  g.translate(CX, CY);
  g.rotate(-angleOf(s.pointer));

  // The glow is a stretched soft circle: a canvas shadow costs far more per frame.
  g.save();
  g.translate(109.5, 0);
  g.scale(1.75, 1);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, 18.4);
  for (const [at, alpha] of POINTER_GLOW) glow.addColorStop(at, rgba(colour, alpha));
  g.fillStyle = glow;
  g.fillRect(-18.4, -18.4, 36.8, 36.8);
  g.restore();

  g.fillStyle = "#fff";
  g.beginPath();
  g.moveTo(101, -4.6);
  g.lineTo(131, -1.3);
  g.lineTo(131, 1.3);
  g.lineTo(101, 4.6);
  g.closePath();
  g.fill();
  dot(g, 101, 0, 4.6);
  g.fill();
  g.restore();
}

type Fonts = { number: string; small: string };

/** next/font gives its families made-up names, so they are read from the page's CSS variables. */
function readFonts(canvas: HTMLCanvasElement): Fonts {
  const css = getComputedStyle(canvas);
  const family = (name: string) => {
    const value = css.getPropertyValue(name).trim();
    return value ? `${value}, Arial, sans-serif` : "Arial, sans-serif";
  };
  return {
    number: `800 45px ${family("--font-dp-wide")}`,
    small: `500 14px ${family("--font-dp-body")}`,
  };
}

function drawNumber(g: Pen, s: State, fonts: Fonts) {
  g.textAlign = "center";
  g.fillStyle = "#faf6f1";
  g.font = fonts.number;
  g.fillText(String(Math.round(s.shown)), CX, 197);
  g.fillStyle = "#cfc3bd";
  g.font = fonts.small;
  g.fillText("of 100", CX, 216);
}

// ---- The scale itself.

export function startScale(canvas: HTMLCanvasElement, o: ScaleOptions): ScaleHandle {
  const g = canvas.getContext("2d");
  const ratio = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  canvas.width = Math.round(W * ratio);
  canvas.height = Math.round(H * ratio);
  const fonts = readFonts(canvas);
  const stud = makeStud(ratio);

  const s = startState();
  const home = pointerAfter(o.signs - 1, o.signs, o.score);
  let ended = false;
  let stopped = false;
  let lastFace = -1;

  const draw = () => {
    if (!g || stopped) return;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, W, H);
    if (s.quake > 0.02) {
      g.translate(Math.sin(s.time * 90) * s.quake * 5, Math.cos(s.time * 70) * s.quake * 2.5);
    }
    const size = Math.max(0.05, s.flame);
    drawDial(g, s);
    drawGlow(g, s, size);
    drawFlame(g, s, size);
    drawBits(g, s);
    drawHint(g, s);
    drawClang(g, s);
    drawStuds(g, s, stud);
    drawPointer(g, s);
    drawNumber(g, s, fonts);

    const face = Math.round(s.pointer * 40);
    if (face !== lastFace) {
      lastFace = face;
      o.onFace(Math.max(0, Math.min(1, s.pointer)));
    }
  };

  // ---- Timers. stop() clears them all.

  const timers = new Set<number>();
  const wait = (run: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      run();
    }, ms);
    timers.add(id);
    return id;
  };
  let nudge = 0;
  let wallTimer = 0;

  // ---- The frame loop.

  let frame = 0;
  let last = 0;
  let onScreen = true;

  const loop = (now: number) => {
    step(s, last ? Math.min(0.033, Math.max(0, now - last) / 1000) : 0.016);
    last = now;
    draw();
    frame = requestAnimationFrame(loop);
  };

  /** Run the loop only while she can see it. Coming back after the end shows the end. */
  const updateLoop = () => {
    const run = !stopped && !o.reduced && onScreen && !document.hidden;
    if (run && !frame) {
      if (ended) settle(s);
      last = 0;
      frame = requestAnimationFrame(loop);
    } else if (!run && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };

  // ---- The reveal.

  const pushSign = (sign: number) => {
    s.home = pointerAfter(sign, o.signs, o.score);
    s.speed += 1.5;
    s.wall = -1;
    s.gust = s.quake = 1;
    s.count = Math.round(s.home * 100);
    o.onSign(sign);
    puff(s, 8, "", 0.2, 46);
    // Browsers refuse a vibration before her first touch on the page.
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(14);
    wait(() => landStud(sign), 210);
    // The pointer tugs back once and hits its new stud.
    wait(() => (s.pull = -9), 470);
    wait(() => (s.pull = 0), 700);
  };

  const landStud = (sign: number) => {
    s.studs.push({ p: s.home - STUD_BEHIND, landed: 0, lifted: 0 });
    s.wall = s.home - WALL_BEHIND;
    s.lit = sign;
    o.onStud(sign);
  };

  const end = () => {
    ended = true;
    if (o.signs > 0) s.lit = 0;
    if (o.signs > 0 && !o.reduced) {
      s.hint = 1;
      nudge = window.setInterval(() => {
        if (s.goal || !frame) return;
        s.pull = -9;
        wait(() => (s.pull = 0), 260);
      }, NUDGE_EVERY);
    }
    o.onEnd();
  };

  const playReveal = () => {
    if (o.signs <= 0) {
      wait(() => {
        s.home = home;
        s.count = Math.round(home * 100);
      }, FIRST_SIGN);
      wait(end, END_WITHOUT_SIGNS);
      return;
    }
    const gap = signGap(o.signs);
    for (let sign = 0; sign < o.signs; sign++) {
      wait(() => pushSign(sign), FIRST_SIGN + sign * gap);
    }
    wait(end, FIRST_SIGN + o.signs * gap + AFTER_LAST_SIGN);
  };

  /** Reduced motion: the finished picture, then the same calls in the same order. */
  const showFinished = () => {
    for (let sign = 0; sign < o.signs; sign++) {
      s.home = pointerAfter(sign, o.signs, o.score);
      landStud(sign);
    }
    s.home = home;
    s.count = Math.round(home * 100);
    settle(s);
    end();
    draw();
  };

  // ---- What the screen can ask for.

  const peek = (on: boolean) => {
    if (stopped || !ended || o.signs <= 0 || on === s.goal) return;
    s.goal = on;
    s.pull = s.hint = 0;
    s.wall = -1;
    window.clearTimeout(wallTimer);
    timers.delete(wallTimer);
    if (on) {
      s.home = s.count = 0;
      s.flare = 1;
      puff(s, 12, "#ffd75e", 0.9, 90);
    } else {
      s.home = home;
      s.count = Math.round(home * 100);
      s.speed = 2.6;
      s.gust = 1;
      s.quake = 0.8;
      wallTimer = wait(() => (s.wall = home - WALL_BEHIND), 260);
    }
    if (o.reduced) {
      settle(s);
      draw();
    }
  };

  const booked = () => {
    if (stopped || o.reduced) return;
    s.flare = 1.6;
    s.gust = -0.5;
    puff(s, 14, "#ffd75e", 0.9, 95);
  };

  const light = (sign: number) => {
    s.lit = sign;
    if (o.reduced) draw();
  };

  /** The nearest stud within reach. The hold control lies over the canvas and keeps its own touches. */
  const onTap = (e: MouseEvent) => {
    if (s.goal) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    const unit = W / box.width;
    const x = (e.clientX - box.left) * unit;
    const y = (e.clientY - box.top) * unit;
    let best = -1;
    let bestAway = TAP_RADIUS * unit;
    s.studs.forEach((stud, sign) => {
      const away = Math.hypot(x - studX(stud.p), y - studY(stud.p));
      if (away <= bestAway) {
        best = sign;
        bestAway = away;
      }
    });
    if (best >= 0) o.onTapStud(best);
  };

  const watcher =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          onScreen = entries[entries.length - 1].isIntersecting;
          updateLoop();
        });

  const stop = () => {
    stopped = true;
    updateLoop();
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
    window.clearInterval(nudge);
    watcher?.disconnect();
    document.removeEventListener("visibilitychange", updateLoop);
    canvas.removeEventListener("click", onTap);
  };

  canvas.addEventListener("click", onTap);
  if (o.reduced) {
    showFinished();
  } else {
    document.addEventListener("visibilitychange", updateLoop);
    watcher?.observe(canvas);
    playReveal();
    updateLoop();
  }
  // A canvas does not redraw itself when its fonts arrive.
  Promise.all([document.fonts?.load(fonts.number), document.fonts?.load(fonts.small)]).then(
    draw,
    () => {},
  );

  return { peek, booked, light, stop };
}
