import type {
  PanelComputerResources,
  PanelComputerSystemStats,
  PanelProps,
} from "@infinitary/contracts";
import { focusWithRing } from "@infinitary/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import * as m from "./messages.generated";
import styles from "./panel.css";
import {
  bytesText,
  cpuCoresText,
  cpuPercent,
  fleetOf,
  loadText,
  pickedComputer,
  type SystemSortKey,
  temperatureText,
  visibleProcesses,
} from "./rows";

/**
 * The System panel (SCR-474; the approved plan's compact first view): an
 * ordinary panel folder on the left rail, on by default, serving desktop
 * and phone alike. It subscribes to `computers.resources` (CPU and RAM,
 * the shared 2 s feed) and `computers.systemStats` (load, process count,
 * the hottest processes and best-effort temperature, 5 s), following the
 * same computer in both: the home computer unless the captain picks a
 * paired work computer on the switcher, which shows only when there is
 * more than one.
 *
 * Read-only by design: no process can be killed or reniced from here, and
 * nothing is sampled beyond the core's demand-leased feeds. A figure a
 * computer does not report - load on Windows, temperature where no
 * unprivileged sensor answers, memory used on an older computer - reads
 * as unavailable, never as zero. Processes are the short names the system
 * reports alone: no arguments, paths or usernames cross either read.
 *
 * The process list is client-side state over the bounded rows the read
 * carries: five rows by CPU at first, sortable by CPU, RAM or threads,
 * and every match while a name filter is typed. F6 brings focus to the
 * first control (`asks.onFocus`); the switcher, the filter and the sort
 * buttons are ordinary controls the keyboard reaches on its own.
 */

const SORTS: readonly { key: SystemSortKey; label: () => string }[] = [
  { key: "cpu", label: m.systemPanelSortByCpu },
  { key: "ram", label: m.systemPanelSortByRam },
  { key: "threads", label: m.systemPanelSortByThreads },
];

export default function SystemPanel({ reads, rail, asks }: PanelProps) {
  const [resources, setResources] = useState<PanelComputerResources | null>(null);
  const [systemStats, setSystemStats] = useState<PanelComputerSystemStats | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [sort, setSort] = useState<SystemSortKey>("cpu");
  const [filter, setFilter] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => reads.subscribe("computers.resources", setResources), [reads]);
  useEffect(() => reads.subscribe("computers.systemStats", setSystemStats), [reads]);

  const fleet = useMemo(() => fleetOf(resources, systemStats), [resources, systemStats]);
  const resourceComputer = pickedComputer(resources?.computers ?? [], pickedId);
  const statsComputer = pickedComputer(systemStats?.computers ?? [], pickedId);

  const resourceReading = resourceComputer?.reading;
  const fresh = resourceReading?.status === "fresh" ? resourceReading : null;
  const cpu = fresh ? `${cpuPercent(fresh.observation.cpu.idleFraction)}%` : null;
  const memoryUsed = fresh?.memoryUsedBytes;
  const ram = memoryUsed === undefined ? null : bytesText(memoryUsed);
  const ramTotal = fresh ? bytesText(fresh.observation.memory.totalBytes) : null;
  const pressure = fresh?.observation.memory.memoryPressure;

  const statsReading = statsComputer?.reading;
  const sampled = statsReading?.status === "sampled" ? statsReading : null;
  const load = sampled ? loadText(sampled.loadAverage) : null;
  const temperature = sampled ? temperatureText(sampled.temperature) : null;
  const processes = useMemo(
    () => (sampled ? visibleProcesses(sampled.topProcesses, sort, filter) : []),
    [sampled, sort, filter],
  );

  // On its rail by default, ungated: collapsed, its header reads the CPU
  // and RAM of the computer in view, where both are known.
  useEffect(() => {
    if (!rail) return;
    rail.show(true);
    rail.summarize([
      ...(cpu !== null ? [{ text: `${m.systemPanelCpu()} ${cpu}` }] : []),
      ...(ram !== null ? [{ text: `${m.systemPanelRam()} ${ram}` }] : []),
    ]);
  }, [rail, cpu, ram]);

  // F6 lands on the panel's first control.
  useEffect(
    () =>
      asks.onFocus(() => {
        const control = rootRef.current?.querySelector<HTMLElement>(
          '[tabindex="0"], select, input, button',
        );
        if (control) focusWithRing(control);
      }),
    [asks],
  );

  const unavailable = m.systemPanelUnavailable();
  const fact = (value: string | null) => value ?? unavailable;

  return (
    <div ref={rootRef} className="fm-system-panel" data-system-panel="">
      <style>{styles}</style>
      {fleet.length > 1 && (
        <label className="fm-system-panel-picker">
          {m.systemPanelComputer()}
          <select
            aria-label={m.systemPanelComputer()}
            data-system-computer-picker=""
            value={statsComputer?.computerId ?? resourceComputer?.computerId ?? ""}
            onChange={(event) => {
              const next = fleet.find(
                (computer) => (computer.computerId ?? "") === event.target.value,
              );
              setPickedId(next?.computerId ?? null);
            }}
          >
            {fleet.map((computer) => (
              <option key={computer.computerId ?? ""} value={computer.computerId ?? ""}>
                {computer.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <dl className="fm-system-panel-facts">
        <dt>{m.systemPanelCpu()}</dt>
        <dd data-system-cpu="">{fact(cpu)}</dd>
        <dt>{m.systemPanelRam()}</dt>
        <dd data-system-ram="">
          {ram !== null && ramTotal !== null ? `${ram} / ${ramTotal}` : fact(ram)}
        </dd>
        <dt>{m.systemPanelLoad()}</dt>
        <dd data-system-load="">{fact(load)}</dd>
        <dt>{m.systemPanelProcesses()}</dt>
        <dd data-system-process-count="">{sampled ? String(sampled.processCount) : unavailable}</dd>
        <dt>{m.systemPanelTemperature()}</dt>
        <dd data-system-temperature="">{temperature ?? m.systemPanelTemperatureUnavailable()}</dd>
      </dl>
      {pressure && (
        <p className="fm-system-panel-pressure" data-system-pressure="">
          {pressure === "normal"
            ? m.systemPanelMemoryPressureNormal()
            : pressure === "warning"
              ? m.systemPanelMemoryPressureWarning()
              : m.systemPanelMemoryPressureCritical()}
        </p>
      )}
      {(fresh === null && resourceReading?.status === "unknown") ||
      (sampled === null && statsReading?.status === "unknown") ? (
        <p className="fm-system-panel-said" data-system-unavailable="">
          {m.systemPanelReadingUnavailable()}
        </p>
      ) : null}
      <h3 className="fm-system-panel-heading">{m.systemPanelTopProcesses()}</h3>
      <div className="fm-system-panel-tools">
        <input
          type="search"
          data-system-filter=""
          tabIndex={0}
          autoComplete="off"
          value={filter}
          placeholder={m.systemPanelFilterPlaceholder()}
          aria-label={m.systemPanelFilterLabel()}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
        {SORTS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className="fm-system-panel-sort"
            data-system-sort={entry.key}
            aria-pressed={sort === entry.key ? "true" : "false"}
            onClick={() => setSort(entry.key)}
          >
            {entry.label()}
          </button>
        ))}
      </div>
      {sampled ? (
        processes.length > 0 ? (
          <ul className="fm-system-panel-list" aria-label={m.systemPanelTopProcesses()}>
            {processes.map((process) => {
              const cores = cpuCoresText(process.cpuCores);
              return (
                <li
                  key={`${process.name}-${process.cpuCores ?? "unread"}-${process.residentBytes}-${process.threadCount}`}
                  className="fm-system-panel-process"
                  data-system-process={process.name}
                >
                  <span className="fm-system-panel-process-name" title={process.name}>
                    {process.name}
                  </span>
                  <span className="fm-system-panel-process-figures">
                    {[
                      cores !== null ? `${cores}` : null,
                      bytesText(process.residentBytes),
                      m.systemPanelThreads({ count: process.threadCount }),
                    ]
                      .filter((part) => part !== null)
                      .join(" · ")}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="fm-system-panel-said" data-system-no-processes="">
            {m.systemPanelNoProcesses()}
          </p>
        )
      ) : null}
    </div>
  );
}
