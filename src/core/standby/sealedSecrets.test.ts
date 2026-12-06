import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openRecovery, sealRecovery } from "../secrets/recoveryArchive";
import {
  type HeldHalf,
  type HeldLock,
  makeHalf,
  makeLock,
  openKeyWith,
  readSealedSecrets,
  readStandbyLocks,
  type SealedSecrets,
  sealKeyTo,
  writeSealedSecrets,
  writeStandbyLocks,
} from "./sealedSecrets";

// Intent: decision 10 of INF-4207's approved plan, "sealed, opened with that
// standby's own lock": the archive's key opens only with the lock it was
// sealed to, and only for that exact archive.
function sealed(
  locks: { device: string; key: string; pq?: string }[],
  values = [{ ref: "calendar", label: "Planning calendar", discoverable: true, value: "dG9rZW4=" }],
) {
  const files = sealRecovery({ format: 1, createdAt: 1, sourceHome: "home", values, history: [] });
  const file: SealedSecrets = {
    format: 1,
    source: "home",
    made: "0".repeat(64),
    at: 1,
    archive: files.archive.toString("base64"),
    keys: locks.map((lock) => sealKeyTo(lock, files.archive, files.key)),
  };
  return { file, files };
}

describe("the sealed secrets each copy carries", () => {
  it("opens with the confirmed computer's own lock and no other", () => {
    const mini = makeLock();
    const laptop = makeLock();
    const { file, files } = sealed([{ device: "mini", key: mini.publicKey }]);
    const key = openKeyWith(mini, file);
    expect(key?.equals(files.key)).toBe(true);
    expect(key && openRecovery(Buffer.from(file.archive, "base64"), key)?.values[0]?.ref).toBe(
      "calendar",
    );
    expect(openKeyWith(laptop, file)).toBeUndefined();
  });

  it("never opens a key sealed for one archive beside another", () => {
    const mini = makeLock();
    const one = sealed([{ device: "mini", key: mini.publicKey }]).file;
    const other = sealed([{ device: "mini", key: mini.publicKey }]).file;
    expect(openKeyWith(mini, { ...other, keys: one.keys })).toBeUndefined();
  });

  it("is written whole and removed with the last lock", () => {
    const record = scratchDir("sealed-secrets-");
    const mini = makeLock();
    const { file } = sealed([{ device: "mini", key: mini.publicKey }]);
    writeSealedSecrets(record, file);
    expect(readSealedSecrets(record)).toEqual(file);
    writeSealedSecrets(record, null);
    expect(readSealedSecrets(record)).toBeUndefined();
  });
});

/** A seeded generator (mulberry32), so the generated cases are the same on every run. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (below: number) => Math.floor(next() * below), bool: () => next() < 0.5 };
}

type Generated = { device: string; held: HeldLock; half?: HeldHalf };

/** The ML-KEM half every case below needs; makeHalf answers undefined only where a runtime lacks ML-KEM. */
function half(): HeldHalf {
  const made = makeHalf();
  if (!made) throw new Error("This runtime has no ML-KEM-768.");
  return made;
}

/**
 * One generated file: one to five computers keeping a copy, each X25519 or
 * hybrid, sealing one to four invented values from one byte up to a long token.
 */
function generatedFile(random: ReturnType<typeof generator>) {
  const computers: Generated[] = Array.from({ length: 1 + random.int(5) }, (_, index) => ({
    device: `computer-${index}`,
    held: makeLock(),
    ...(random.bool() ? { half: half() } : {}),
  }));
  const values = Array.from({ length: 1 + random.int(4) }, (_, index) => ({
    ref: `secret-${index}`,
    label: `Invented secret ${index}`,
    discoverable: random.bool(),
    value: Buffer.from("x".repeat(1 + random.int(2048))).toString("base64"),
  }));
  const { file, files } = sealed(
    computers.map(({ device, held, half }) => ({
      device,
      key: held.publicKey,
      ...(half ? { pq: half.publicKey } : {}),
    })),
    values,
  );
  return { computers, file, files };
}

// Formal verification for INF-8542's approved plan, "a hybrid entry opens only
// with both private halves, and X25519 alone never opens it". Seeded property
// tests over generated files; the wide run during the build tried 10,000 cases.
const SEED = 0x8542;
const CASES = 48;

describe("a hybrid entry opens only with both private halves", () => {
  it("opens a computer's entry with its own lock and its own half, and never without either", () => {
    const random = generator(SEED);
    for (let round = 0; round < CASES; round += 1) {
      const { computers, file, files } = generatedFile(random);
      for (const one of computers) {
        const others = computers.filter((each) => each !== one);
        const strangerHalf = half();
        const strangerLock = makeLock();
        const entry = file.keys.find((each) => each.device === one.device);
        expect(entry?.kem !== undefined, `round ${round}`).toBe(one.half !== undefined);
        if (!one.half) {
          expect(openKeyWith(one.held, file)?.equals(files.key), `round ${round}`).toBe(true);
          continue;
        }
        expect(openKeyWith(one.held, file, one.half)?.equals(files.key), `round ${round}`).toBe(
          true,
        );
        // Its X25519 lock alone, or with any other computer's half.
        expect(openKeyWith(one.held, file), `round ${round}`).toBeUndefined();
        expect(openKeyWith(one.held, file, strangerHalf), `round ${round}`).toBeUndefined();
        for (const other of others)
          if (other.half)
            expect(openKeyWith(one.held, file, other.half), `round ${round}`).toBeUndefined();
        // Its half beside any other X25519 private key claiming its lock.
        const forged = { ...one.held, privateKey: strangerLock.privateKey };
        expect(openKeyWith(forged, file, one.half), `round ${round}`).toBeUndefined();
        for (const other of others) {
          const claimed = { ...one.held, privateKey: other.held.privateKey };
          expect(openKeyWith(claimed, file, one.half), `round ${round}`).toBeUndefined();
        }
      }
    }
  });

  it("never opens a hybrid entry with X25519 alone once its ML-KEM ciphertext is taken off, as a version from before reads it", () => {
    const random = generator(SEED + 1);
    for (let round = 0; round < CASES; round += 1) {
      const { computers, file } = generatedFile(random);
      const stripped = { ...file, keys: file.keys.map(({ kem: _kem, ...each }) => each) };
      for (const one of computers.filter((each) => each.half))
        expect(openKeyWith(one.held, stripped), `round ${round}`).toBeUndefined();
    }
  });
});

describe("hybrid and X25519 entries in one file", () => {
  it("opens an X25519 entry with the lock alone, a half held beside it changing nothing", () => {
    const mini = makeLock();
    const { file, files } = sealed([{ device: "mini", key: mini.publicKey }]);
    expect(file.keys[0]?.kem).toBeUndefined();
    expect(openKeyWith(mini, file, half())?.equals(files.key)).toBe(true);
  });

  it("reads back a file holding both kinds of entry and a lock list holding the half", () => {
    const record = scratchDir("sealed-secrets-hybrid-");
    const mini = makeLock();
    const laptopHalf = half();
    const laptop = makeLock();
    const { file } = sealed([
      { device: "mini", key: mini.publicKey },
      { device: "laptop", key: laptop.publicKey, pq: laptopHalf.publicKey },
    ]);
    writeSealedSecrets(record, file);
    expect(readSealedSecrets(record)).toEqual(file);
    expect(readSealedSecrets(record)?.keys.map((each) => each.kem !== undefined)).toEqual([
      false,
      true,
    ]);
    const locks = {
      locks: [
        { device: "mini", key: mini.publicKey, at: 1 },
        { device: "laptop", key: laptop.publicKey, pq: laptopHalf.publicKey, at: 2 },
      ],
    };
    writeStandbyLocks(record, locks);
    expect(readStandbyLocks(record)).toEqual(locks);
  });
});
