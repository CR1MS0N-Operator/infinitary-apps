import { admissionRefusal } from "../session/roles";
import {
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionFactory,
  type SessionSpec,
} from "../session/session";
import {
  ANTIGRAVITY_CONTROL_PROFILE,
  ANTIGRAVITY_WORDS,
  AntigravitySession,
  type AntigravitySessionDeps,
} from "./antigravitySession";

export {
  ANTIGRAVITY_CONTROL_PROFILE,
  ANTIGRAVITY_MODEL_PROVIDER,
  ANTIGRAVITY_WORDS,
} from "./antigravitySession";

/**
 * The Antigravity backend's `SessionFactory` (INF-3776): crewmates and the
 * first mate's seat, on this computer's own installed program, on the
 * sign-in the program holds. The one-shot roles are refused, so they stay on
 * the backends that serve them.
 */
export function createAntigravitySessionFactory(deps: AntigravitySessionDeps): SessionFactory {
  return {
    backend: "antigravity",
    controlProfile: ANTIGRAVITY_CONTROL_PROFILE,
    async open(spec: SessionSpec): Promise<ModelSession> {
      if (spec.binding.backend !== "antigravity") {
        throw new Error(`The Antigravity backend cannot open a ${spec.binding.backend} session.`);
      }
      if (spec.machine !== LOCAL_MACHINE_ID) {
        throw new Error(`An Antigravity session cannot run on machine ${spec.machine}.`);
      }
      const refusal = admissionRefusal(ANTIGRAVITY_CONTROL_PROFILE, spec.needs);
      if (refusal) throw new Error(`An Antigravity session ${refusal}.`);
      // The program's own tools cannot be fenced (`providerFencesReaders`), so
      // a reader's session is refused before the program starts.
      if (spec.fenced) throw new Error(ANTIGRAVITY_WORDS.noReader);
      return AntigravitySession.open(spec, antigravitySeatDeps(spec, deps));
    },
  };
}

/**
 * The folder one session runs the program in: the seat's own when its spec
 * names one, so a fleet's branch keeps its program record apart from the
 * lead's and one seat's purge cannot delete another's; the factory's, which
 * is the lead's, otherwise.
 */
export function antigravitySeatDeps(
  spec: SessionSpec,
  deps: AntigravitySessionDeps,
): AntigravitySessionDeps {
  return spec.seatHome ? { ...deps, seatHome: spec.seatHome } : deps;
}
