import { showsStageGreeting } from "@shared/firstRun";
import * as m from "@shared/i18n/messages.generated";
import { type StageGreetingStarterId, stageGreetingStarters } from "@shared/stageGreeting";
import { useState } from "react";
import { isView } from "../devices/viewWords";
import { startFirstmateMove } from "../settings/firstmateMove";
import { mainMessageRefusal } from "./composer";
import { useCardUp } from "./LastTurn";
import { pickProjectFolder } from "./projectFolder";
import { useShellStore } from "./store";
import "./firstRunGate.css";

/**
 * The empty-stage first-run greeting (INF-9573; docs/first-launch.md):
 * sits in the gate caption's place under the first mate while the profile
 * was greeted by the stage, no message has been accepted (`firstTurnAt` is
 * null), and no card is up. Leaves immediately at `markFirstTurn`.
 *
 * Focus stays in the message box; Tab reaches each starter and the quieter
 * kunchenguid/firstmate migration line under them. Every press drafts
 * through `beginDraft`, sends nothing, and is refused while the box is held.
 */
export function StageGreeting() {
  const firstRun = useShellStore((s) => s.firstRun);
  const showCards = useCardUp();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!showsStageGreeting(firstRun, showCards)) return null;

  const starters = stageGreetingStarters();

  const pressStarter = (id: StageGreetingStarterId, words: string) => {
    const shell = useShellStore.getState();
    if (mainMessageRefusal(shell) !== null) return;
    setError(null);
    if (id === "folder" && !isView(shell.thisMac)) {
      if (busy) return;
      setBusy(true);
      void pickProjectFolder()
        .then((pick) => {
          if (pick.kind === "cancelled") return;
          if (pick.kind === "refused") {
            setError(pick.text);
            return;
          }
          const current = useShellStore.getState();
          if (mainMessageRefusal(current) !== null) return;
          current.beginDraft(m.welcomeStarterFolderDraftProject({ name: pick.result.repo.name }));
        })
        .finally(() => setBusy(false));
      return;
    }
    shell.beginDraft(words);
  };

  const pressFirstmate = () => {
    const shell = useShellStore.getState();
    if (mainMessageRefusal(shell) !== null || busy) return;
    setError(null);
    setBusy(true);
    void startFirstmateMove({ goHome: false })
      .then((outcome) => {
        if (outcome.kind === "refused") setError(outcome.text);
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="fm-gate fm-stage-greeting" data-stage-greeting="">
      <div className="fm-gate-inner fm-stage-greeting-inner">
        <p className="fm-gate-display" data-stage-greeting-title="">
          {m.welcomeGreetingTitle()}
        </p>
        <p className="fm-gate-sub" data-stage-greeting-sub="">
          {m.welcomeGreetingSub()}
        </p>
        <p className="fm-stage-greeting-lead" data-stage-greeting-lead="">
          {m.welcomeGreetingStartersLead()}
        </p>
        <div className="fm-stage-greeting-starters" data-stage-greeting-starters="">
          {starters.map((starter) => (
            <button
              key={starter.id}
              type="button"
              className="fm-stage-greeting-starter"
              data-stage-starter={starter.id}
              disabled={busy}
              onClick={() => pressStarter(starter.id, starter.words)}
            >
              {starter.label}
            </button>
          ))}
        </div>
        <div className="fm-stage-greeting-firstmate" data-stage-greeting-firstmate="">
          <span>{m.welcomeStarterFirstmateLead()}</span>
          <button
            type="button"
            className="fm-stage-greeting-firstmate-btn"
            data-stage-starter="firstmate"
            disabled={busy}
            onClick={pressFirstmate}
          >
            {m.welcomeStarterFirstmate()}
          </button>
        </div>
        {error && (
          <p role="alert" className="fm-gate-error" data-stage-greeting-error="">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
