import type { CustomApiView } from "@shared/customApi";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef, useState } from "react";
import type { FormModel } from "./CustomApiForm";

/** The connection's name and every model line as typed. */
const typedLines = (label: string, rows: readonly FormModel[]) =>
  JSON.stringify([
    label.trim(),
    rows
      .filter((row) => row.id.trim())
      .map((row) => [
        row.id.trim(),
        row.context,
        row.output,
        row.reasoningProfile ?? null,
        row.reasoningChoice ?? null,
        row.statedReasoning ?? null,
        row.cacheRetention ?? null,
        row.name?.trim() || null,
        row.prices ?? null,
      ]),
  ]);

/** The lines as typed, and whether every model line was Checked then. */
const snapshot = (label: string, rows: readonly FormModel[]) => {
  const named = rows.filter((row) => row.id.trim());
  return {
    lines: typedLines(label, rows),
    allChecked: named.every((row) => row.state === "ok"),
  };
};

/**
 * The line under Save: how many models Save will check and how many keep
 * their checks. A line marked Checked keeps its check. When every line was
 * Checked as the next Save builds on it and the lines still read the same,
 * Save checks every model again, since Save is how a person retries a check;
 * a field typed back to its old value clears its Checked mark but still reads
 * the same to Save. `prepared` marks that a Save or Fetch prepared a draft;
 * once it ends, the lines as they then stand are what the next Save builds on.
 */
export function useSavePlan(label: string, models: readonly FormModel[], busy: string) {
  const [builtOn, setBuiltOn] = useState(() => snapshot(label, models));
  const due = useRef(false);
  useEffect(() => {
    if (busy || !due.current) return;
    due.current = false;
    setBuiltOn(snapshot(label, models));
  }, [busy, label, models]);
  const named = models.filter((model) => model.id.trim());
  const keeping = named.filter((model) => model.state === "ok").length;
  const retryAll = builtOn.allChecked && typedLines(label, models) === builtOn.lines;
  const text = !named.length
    ? ""
    : retryAll || !keeping
      ? m.accountsCustomApiSavePlanAll({ count: named.length })
      : keeping === named.length
        ? m.accountsCustomApiSavePlanNone({ kept: formatNumber(keeping) })
        : m.accountsCustomApiSavePlanSome({
            count: named.length - keeping,
            kept: formatNumber(keeping),
          });
  return {
    text,
    prepared: () => {
      due.current = true;
    },
  };
}

/**
 * Each line as the prepared draft holds it, before Save's checks run, so a
 * line this Save will check again never shows its earlier Checked mark if
 * Save stops partway.
 */
export const asPrepared = (rows: FormModel[], view: CustomApiView): FormModel[] =>
  rows.map((row) => {
    if (!row.id.trim()) return row;
    const held = view.models.find((model) => model.id === row.id.trim());
    return held?.checked
      ? {
          ...row,
          state: "ok",
          reasonsOnItsOwn: held.reasonsOnItsOwn,
          checkedOnHome: held.checkedOnHome,
        }
      : { ...row, state: undefined, reasonsOnItsOwn: undefined, checkedOnHome: undefined };
  });

/** After a failed Save, one press removes the lines whose check failed. */
export function RemoveFailing({ count, onPress }: { count: number; onPress: () => void }) {
  return (
    <button type="button" className="fm-custom-link" data-custom-remove-failing onClick={onPress}>
      {m.accountsCustomApiRemoveFailing({ count })}
    </button>
  );
}
