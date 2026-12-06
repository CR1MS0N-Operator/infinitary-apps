import { afterEach, expect, test, vi } from "vitest";
import {
  createSim,
  drawFrame,
  resolvePointerSetup,
  type Sim,
} from "../../src/renderer/src/character/firstmatePainter";
import type { MachineSnapshot } from "../../src/renderer/src/character/machine";

/**
 * The first mate's calm listening (INF-8768's approved plan: "nothing turns,
 * tilts or changes size while listening", "a single keystroke or spoken word
 * changes nothing", the rings resting as on the app icon; the captain then
 * made it how the first mate always listens), drawn by the real painter on a
 * real canvas at a fixed frame clock and a fixed random source.
 */

const SIZE = 300;
const FRAME_MS = 1000 / 60;

const listening: MachineSnapshot = {
  state: "listening",
  busy: false,
  phase: 0,
  emoteT: 0,
  variant: null,
  clip: "none",
  blendT: 1,
  crystalActive: false,
  folding: false,
};

/** mulberry32 at a fixed seed: the blink and the gaze draw the same numbers in every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Typing = { keysAt: readonly number[]; voice: (frame: number) => number };

/** Every vertex the painter's paths went through on the last frame, in order. */
type Drawn = { pixels: Uint8ClampedArray; points: number[][]; turn: [number, number] };

/**
 * Draws `frames` listening frames from a fresh character, with keystrokes at
 * the frames `keysAt` names and the voice level `voice` gives, and returns the
 * last frame's pixels and path points, and the frame's turn behind the rings.
 */
function drawListening(frames: number, typing: Typing): Drawn {
  vi.spyOn(Math, "random").mockImplementation(seeded(8768));
  const canvas = document.createElement("canvas");
  canvas.style.setProperty("--accent", "#7fdcff");
  canvas.style.setProperty("--fg-3", "#5d6884");
  canvas.style.setProperty("--wire-hot", "#ffa257");
  canvas.style.setProperty("--bg-0", "#05070d");
  document.body.append(canvas);
  const sim: Sim = createSim(SIZE, canvas, 0, 0);
  sim.last = 0;
  sim.lastReal = 0;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas");
  const points: number[][] = [];
  const moveTo = ctx.moveTo.bind(ctx);
  const lineTo = ctx.lineTo.bind(ctx);
  ctx.moveTo = (x, y) => {
    points.push([x, y]);
    moveTo(x, y);
  };
  ctx.lineTo = (x, y) => {
    points.push([x, y]);
    lineTo(x, y);
  };
  let kick = 0;
  const pointer = resolvePointerSetup(false);
  for (let frame = 1; frame <= frames; frame++) {
    if (typing.keysAt.includes(frame)) kick++;
    points.length = 0;
    const t = frame * FRAME_MS;
    drawFrame(sim, canvas, t, t, listening, typing.voice(frame), kick, pointer);
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  canvas.remove();
  vi.restoreAllMocks();
  return { pixels, points: points.map(([x = 0, y = 0]) => [x, y]), turn: [sim.a, sim.b] };
}

const QUIET: Typing = { keysAt: [], voice: () => 0 };
/** A burst of typing and a few spoken words in the last second before the picture. */
const TYPED: Typing = {
  keysAt: [301, 309, 316, 322, 340, 341, 355],
  voice: (frame) => (frame > 320 && frame < 350 ? 0.8 : 0),
};

const differs = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.some((v, i) => v !== b[i]);

afterEach(() => {
  vi.restoreAllMocks();
});

test("a keystroke or a spoken word changes nothing the first mate draws while listening", () => {
  const quiet = drawListening(360, QUIET);
  const typed = drawListening(360, TYPED);
  expect(differs(quiet.pixels, typed.pixels)).toBe(false);
  // A second later the slow breath has moved the rings' light, so the comparison sees a change.
  expect(differs(quiet.pixels, drawListening(420, QUIET).pixels)).toBe(true);
});

test("the rings hold the app icon's pose through listening", () => {
  // Two seconds in and eight seconds in, whatever was typed between.
  const early = drawListening(120, TYPED);
  const late = drawListening(480, TYPED);
  expect(early.points.length).toBeGreaterThan(0);
  expect(late.points).toHaveLength(early.points.length);
  late.points.forEach(([x = 0, y = 0], i) => {
    const [ex = 0, ey = 0] = early.points[i] ?? [];
    expect(Math.abs(x - ex) + Math.abs(y - ey)).toBeLessThan(0.01);
  });
  // The outer ring stands point up: one vertex straight above the middle,
  // at the outer ring's radius (0.4 of the size).
  const top = late.points.find(
    ([x = 0, y = 0]) =>
      Math.abs(x - SIZE / 2) < 0.01 && Math.abs(y - (SIZE / 2 - 0.4 * SIZE)) < 0.01,
  );
  expect(top).toBeDefined();
  // The frame behind the flat rings holds its turn too: in six seconds it
  // moves less than a ten-thousandth of a turn, where on the earlier listening
  // it turned 0.015 and 0.01 radians a second.
  expect(Math.abs(late.turn[0] - early.turn[0])).toBeLessThan(1e-4);
  expect(Math.abs(late.turn[1] - early.turn[1])).toBeLessThan(1e-4);
});
