import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { DEFAULT_USAGE_QUERY, type UsageSummary } from "@shared/usage";
import { nextWrappedDay, wrappedDoor } from "@shared/wrappedDoor";
import type React from "react";
import { useEffect, useState } from "react";
import { IconButton } from "../design";
import { waitsForUpdate } from "../devices/viewWords";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { WrappedMark } from "../settings/WrappedMark";
import { askWrapped } from "../settings/wrappedAsk";
import { useShellStore } from "./store";
import "./wrappedDoor.css";

/** The window's clock, moved on at each local midnight so December starts and ends on time. */
function useToday(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), nextWrappedDay(now) - Date.now());
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}

/**
 * Whether a task ever finished, read from Usage's own summary only while the
 * season asks and until the first one shows: the count never goes back, so
 * the window stops reading once it is above zero.
 */
function useFinishedEver(asking: boolean): number {
  const [finishedEver, setFinishedEver] = useState(0);
  const reading = asking && finishedEver === 0;
  useEffect(() => {
    if (!reading) return;
    // finishedEver counts every finished task whatever the period, so
    // Usage's own opening request serves, which the browser tests' home answers.
    return appReadExecutor().subscribe("usage.summary", DEFAULT_USAGE_QUERY, {
      onValue: (value) => setFinishedEver((value as UsageSummary).finishedEver),
      // A first mate that cannot answer shows no door.
      onError: () => {},
    });
  }, [reading]);
  return finishedEver;
}

/**
 * The top bar's Wrapped door (docs/usage.md, "The December door"; the design
 * skill's `components/usage/Wrapped.prompt.md`): in local December, from the
 * first finished task, a "Wrapped 2026" pill; once Wrapped opened this
 * December, by any door, an icon for the rest of the month. Pressing it
 * opens Wrapped, and leaving Wrapped with Escape comes back here. A window
 * whose first mate is too old for Wrapped shows none, and none shows in
 * Settings.
 */
export function WrappedDoor({ style, hidden }: { style?: React.CSSProperties; hidden: boolean }) {
  // Mounted while Settings shows, drawing nothing, so leaving Settings
  // draws the door at once instead of after a fresh summary read.
  const now = useToday();
  const december = new Date(now).getMonth() === 11;
  const finishedEver = useFinishedEver(december);
  const openedOn = useShellStore((s) => s.usageWrappedOpened);
  const tooOld = useShellStore((s) => waitsForUpdate(s.thisMac));
  const door = tooOld ? null : wrappedDoor(now, finishedEver, openedOn);
  if (door === null || hidden) return null;
  const open = () => {
    askWrapped("door");
    useShellStore.setState({ view: "settings", settingsSection: "usage" });
  };
  if (door === "icon")
    return (
      <IconButton
        label={m.commandUsageWrapped()}
        onClick={open}
        style={style}
        data-wrapped-door="icon"
      >
        <WrappedMark />
      </IconButton>
    );
  const year = formatNumber(new Date(now).getFullYear(), { useGrouping: false });
  return (
    <button
      type="button"
      className="fm-wrapped-door"
      onClick={open}
      style={style}
      data-wrapped-door="label"
    >
      <WrappedMark />
      <span>{m.shellTopBarWrapped({ year })}</span>
    </button>
  );
}
