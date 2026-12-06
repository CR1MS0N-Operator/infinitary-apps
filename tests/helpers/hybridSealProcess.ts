import { randomBytes } from "node:crypto";
import {
  makeHalf,
  makeLock,
  openKeyWith,
  type SealedSecrets,
  sealKeyTo,
} from "../../src/core/standby/sealedSecrets";

/**
 * Entry the hybrid seal test bundles and runs inside Electron as Node: makes
 * a lock and its ML-KEM-768 half, seals an invented archive's key to them,
 * and prints as JSON whether the half was made, the bytes its keychain item
 * holds, whether the entry is hybrid, both halves open it, and the X25519
 * lock alone does not.
 */
const lock = makeLock();
const half = makeHalf();
const archive = randomBytes(256);
const key = randomBytes(32);
const entry = sealKeyTo(
  { device: "this-computer", key: lock.publicKey, ...(half ? { pq: half.publicKey } : {}) },
  archive,
  key,
);
const file: SealedSecrets = {
  format: 1,
  source: "home",
  made: "0".repeat(64),
  at: 1,
  archive: archive.toString("base64"),
  keys: [entry],
};
console.log(
  JSON.stringify({
    electron: process.versions.electron ?? null,
    platform: process.platform,
    half: half !== undefined,
    heldBytes: Buffer.byteLength(JSON.stringify(half ?? {})),
    hybrid: entry.kem !== undefined,
    opened: openKeyWith(lock, file, half)?.equals(key) ?? false,
    alone: openKeyWith(lock, file) !== undefined,
  }),
);
