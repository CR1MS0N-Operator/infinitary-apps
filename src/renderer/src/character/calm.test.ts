import { describe, expect, it } from "vitest";
import { breathTarget, createCalmLights, fadeToward, stepCalmLights } from "./calm";

// The calm listening (INF-8768: people feel unwell watching the first mate
// spin while it listens, and the captain asked for the spin to become the
// calm slow breath): the rings' light changes only as fades, off to full in
// no less than 1.2 s and back in no less than 2.4 s, and listening shows the
// slow breath, 0.35 at its top, once every 6 s.

/** mulberry32: a fixed-seed generator, so every run tries the same cases. */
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

describe("the calm first mate's light", () => {
  it("never moves faster than the fade rates, however listening starts and stops", () => {
    // Each case is a run of frames at a display's frame times (8 ms to the
    // painter's 50 ms cap) with listening starting and stopping at random
    // frames, as the microphone and the composer do. On some frames the stage
    // clock jumps up to four seconds while the step stays at the cap, as when
    // the window is shown again or painting resumes from behind the cards, so
    // the breath's target leaps and only the fade limit holds the light back.
    const random = seeded(8768);
    let fastestRise = 0;
    let fastestFall = 0;
    for (let run = 0; run < 200; run++) {
      const lights = createCalmLights();
      let now = 0;
      let listening = false;
      for (let frame = 0; frame < 600; frame++) {
        const jump = random() < 0.05;
        const dt = jump ? 0.05 : 0.008 + random() * 0.042;
        now += dt * 1000 + (jump ? random() * 4000 : 0);
        if (random() < 0.02) listening = random() < 0.5;
        const before = lights.ring;
        stepCalmLights(lights, listening, dt, now);
        const moved = lights.ring - before;
        fastestRise = Math.max(fastestRise, (moved / dt) * 1.2);
        fastestFall = Math.max(fastestFall, (-moved / dt) * 2.4);
      }
    }
    // As a share of the fade rates: 1 is a light moving exactly at its rate.
    expect(fastestRise).toBeLessThanOrEqual(1 + 1e-9);
    expect(fastestFall).toBeLessThanOrEqual(1 + 1e-9);
    // The cases reached both rates, so a faster rise or fall would have shown.
    expect(fastestRise).toBeGreaterThan(0.99);
    expect(fastestFall).toBeGreaterThan(0.99);
  });

  it("takes 1.2 s from off to full and 2.4 s back", () => {
    let v = 0;
    for (let i = 0; i < 59; i++) v = fadeToward(v, 1, 0.02);
    expect(v).toBeLessThan(1);
    v = fadeToward(v, 1, 0.02);
    expect(v).toBeCloseTo(1, 9);
    for (let i = 0; i < 119; i++) v = fadeToward(v, 0, 0.02);
    expect(v).toBeGreaterThan(0);
    v = fadeToward(v, 0, 0.02);
    expect(v).toBeCloseTo(0, 9);
  });

  it("breathes to 0.35 three seconds into listening and back to dark at six", () => {
    expect(breathTarget(0)).toBe(0);
    expect(breathTarget(3)).toBeCloseTo(0.35, 9);
    expect(breathTarget(6)).toBeCloseTo(0, 9);
    const lights = createCalmLights();
    let now = 1000;
    stepCalmLights(lights, true, 0.016, now);
    // The breath is slower than the rise, so the ring follows it exactly.
    for (let t = 0; t < 3000; t += 16) {
      now += 16;
      stepCalmLights(lights, true, 0.016, now);
    }
    expect(lights.ring).toBeCloseTo(0.35, 2);
  });
});
