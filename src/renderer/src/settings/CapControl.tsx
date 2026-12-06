import * as m from "@shared/i18n/messages.generated";
import { MODEL_CAP_MAX, MODEL_CAP_MIN } from "@shared/modelSlots";
import { useEffect, useRef, useState } from "react";
import { focusWithRing } from "../design/focus";

/**
 * How many crewmate turns one offering runs at once. One number for the whole
 * offering, never one for each level, as crew speed is: whichever account and
 * level a task is placed on, the model itself runs this many at most.
 *
 * Empty means uncapped, which is what an install without the field reads, and
 * Enter or leaving the field saves. A number past the bounds is put back as it
 * was, since no crew has that many seats (`MODEL_CAP_MAX`).
 */
export function CapControl({
  modelLabel,
  cap,
  onSave,
  withNote,
  size,
}: {
  /** What the field's own accessible name says it sets. */
  modelLabel: string;
  cap?: number;
  onSave?: (cap: number | null) => Promise<boolean>;
  /** The words explaining what a cap does, for a panel with room for them. */
  withNote?: boolean;
  size?: "md" | "sm";
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [draft, setDraft] = useState(cap === undefined ? "" : String(cap));
  const field = useRef<HTMLInputElement>(null);
  const restore = useRef(false);
  useEffect(() => {
    setDraft(cap === undefined ? "" : String(cap));
  }, [cap]);
  useEffect(() => {
    if (!saving && restore.current) {
      restore.current = false;
      if (field.current) focusWithRing(field.current);
    }
  }, [saving]);
  const save = async (raw: string) => {
    const text = raw.trim();
    const next = text === "" ? null : Number(text);
    if (next !== null && (!Number.isInteger(next) || next < MODEL_CAP_MIN || next > MODEL_CAP_MAX)) {
      setDraft(cap === undefined ? "" : String(cap));
      return;
    }
    if (next === (cap ?? null)) return;
    restore.current = document.activeElement === field.current;
    setSaving(true);
    setError(false);
    try {
      setError(!(await onSave?.(next)));
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className={withNote ? "fm-models-speed fm-models-cap" : "fm-models-cap-line"}>
      <label>
        <span>{m.settingsModelsCapLabel()}</span>
        <input
          ref={field}
          type="number"
          inputMode="numeric"
          min={MODEL_CAP_MIN}
          max={MODEL_CAP_MAX}
          step={1}
          aria-label={m.settingsModelsCapField({ model: modelLabel })}
          aria-busy={saving}
          disabled={saving}
          value={draft}
          placeholder={m.settingsModelsCapUncapped()}
          data-size={size ?? "md"}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => void save(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            void save(event.currentTarget.value);
          }}
        />
      </label>
      {withNote && <p>{m.settingsModelsCapNote({ max: String(MODEL_CAP_MAX) })}</p>}
      {error && <p role="alert">{m.settingsModelsCapSaveFailed()}</p>}
    </div>
  );
}
