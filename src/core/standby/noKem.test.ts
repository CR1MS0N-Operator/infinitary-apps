import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { StandbyLockKeeper } from "./lock";
import { makeHalf, makeLock, openKeyWith, type SealedSecrets, sealKeyTo } from "./sealedSecrets";

// A runtime without ML-KEM-768: making a half and encapsulating to one throw,
// as node:crypto does where its library has no such key type.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    generateKeyPairSync: ((type: string, ...rest: unknown[]) => {
      if (type === "ml-kem-768") throw new Error("Invalid key type");
      return (actual.generateKeyPairSync as (...args: unknown[]) => unknown)(type, ...rest);
    }) as typeof actual.generateKeyPairSync,
    encapsulate: (() => {
      throw new Error("Invalid key type");
    }) as unknown as typeof actual.encapsulate,
  };
});

/** An ML-KEM-768 public half made where the runtime has it, as another computer would send it. */
const HALF_FROM_ELSEWHERE = await (async () => {
  const actual = await vi.importActual<typeof import("node:crypto")>("node:crypto");
  return actual
    .generateKeyPairSync("ml-kem-768")
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");
})();

// Intent: INF-8542's approved plan, "A computer whose runtime lacks ML-KEM
// answers without the half and stays on X25519; nothing fails."
describe("a runtime without ML-KEM", () => {
  it("answers a hybrid ask with its X25519 lock alone, after the one confirmation", async () => {
    const custody = disposableCustody();
    let confirms = 0;
    const keeper = new StandbyLockKeeper(
      {
        custody,
        authentication: {
          available: async () => true,
          confirm: async () => {
            confirms += 1;
            return true;
          },
        },
      },
      () => {},
    );
    const request = randomUUID();
    await keeper.answer([{ request, ask: true, hybrid: true }]);
    await vi.waitFor(async () =>
      expect((await keeper.answer([{ request, ask: false }])).state).toBe("kept"),
    );
    const answer = await keeper.answer([{ request, ask: false }]);
    expect(answer.pq).toBeUndefined();
    expect(answer.key).toEqual(expect.any(String));
    expect(confirms).toBe(1);
    expect(custody.writes).toEqual(["root"]);
    expect(makeHalf()).toBeUndefined();
  });

  it("seals an X25519 entry to a lock that has a half, which the lock alone opens", () => {
    const mini = makeLock();
    const archive = Buffer.from("an invented archive");
    const key = Buffer.alloc(32, 7);
    const entry = sealKeyTo(
      { device: "mini", key: mini.publicKey, pq: HALF_FROM_ELSEWHERE },
      archive,
      key,
    );
    expect(entry.kem).toBeUndefined();
    const file: SealedSecrets = {
      format: 1,
      source: "home",
      made: "0".repeat(64),
      at: 1,
      archive: archive.toString("base64"),
      keys: [entry],
    };
    expect(openKeyWith(mini, file)?.equals(key)).toBe(true);
  });
});
