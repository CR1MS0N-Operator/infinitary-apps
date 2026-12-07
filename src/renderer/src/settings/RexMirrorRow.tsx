import * as m from "@shared/i18n/messages.generated";
import type { RexMirrorStatus } from "@shared/rexMirror";
import { useEffect } from "react";
import { Switch } from "../design";
import { SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

/**
 * The Rex mirror's row (docs/rex-mirror.md, "The switch"): one switch, and
 * the mirror's own state under it, so the person sees whether a Rex session is
 * really there rather than trusting the switch alone. It draws on the computer
 * this window is on, where the crew also runs.
 */
export function RexMirrorRow({ remote }: { remote: boolean }) {
  const save = useSettingSave(async () => window.infinitary.settings.getRexMirror());
  const status: RexMirrorStatus | null = save.value;
  const stateWord = status ? statusWord(status) : null;

  useEffect(() => {
    void save.refresh();
  }, [save.refresh]);

  return (
    <SettingRow
      id="rex-mirror"
      error={save.error}
      title={m.settingsGeneralRexMirror()}
      description={m.settingsGeneralRexMirrorDescription()}
      detail={
        status && status.on && stateWord ? (
          <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
            {m.settingsGeneralRexMirrorState({ state: stateWord })}
          </div>
        ) : undefined
      }
      control={
        <Switch
          checked={status?.on ?? false}
          disabled={remote || status === null || save.saving}
          onChange={(on) => {
            void save.save(async () => {
              const next = await window.infinitary.settings.setRexMirror(on);
              save.apply(next);
              return next;
            });
          }}
        />
      }
    />
  );
}

/**
 * The mirror's state in a person's words, from the catalog: how many tasks it
 * draws, or the one line saying why it draws none. Never a bare status word,
 * since `off` here means Rex could not be reached and the person needs to know
 * that.
 */
function statusWord(status: RexMirrorStatus): string {
  if (status.state === "off")
    return status.why === "missing" ? m.rexMirrorWhyMissing() : m.rexMirrorWhySilent();
  if (status.state === "starting") return m.rexMirrorStarting();
  return m.rexMirrorDrawing({ count: status.mirrors.length });
}
