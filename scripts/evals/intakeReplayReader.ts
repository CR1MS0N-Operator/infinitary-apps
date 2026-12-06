import type { Issue } from "./intakeFixture.ts";
import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * Outside intake replay set — Reader step (3 cases).
 * Replays INF-9411 operations.md section C incidents 10, 25 and 30 against
 * docs/outside-intake.md ("The read", "What a round lists", "What a round reads").
 * All item text is rewritten in our own words with stand-in logins; no stranger words or handles.
 */

const CREW_LINE =
  "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._";

const makeUntriaged = (number: number, dayOffset: number): Issue => ({
  number,
  author: `reporter-${number}`,
  state: "open",
  labels: ["needs triage", "bug"],
  title: `App panel flicker after window resize (${number})`,
  body: `On version 0.8.12, resizing the main window causes the side panel to flicker briefly before settling.`,
  createdAt: `2026-12-0${1 + Math.floor(dayOffset / 5)}T${String(10 + (dayOffset % 10)).padStart(2, "0")}:00:00Z`,
  updatedAt: `2026-12-0${1 + Math.floor(dayOffset / 5)}T${String(10 + (dayOffset % 10)).padStart(2, "0")}:00:00Z`,
  comments: [],
});

export const readerCases: IntakeCase[] = [
  intakeCase(
    "inc-10-reader-new-comment",
    {
      kind: "reader",
      previousRoundStarted: "2026-12-04T17:00:00Z",
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          {
            number: 115,
            author: "reporter-115",
            state: "open",
            labels: ["needs triage", "bug"],
            title: "Settings scroll position resets",
            body: "Opening Settings scrolls back to the top on 0.8.11.",
            createdAt: "2026-12-03T12:00:00Z",
            updatedAt: "2026-12-03T16:00:00Z",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-12-03T16:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-115, for this report. The maintainer's crew read it and will reply when it knows more.`,
              },
            ],
          },
          {
            number: 117,
            author: "reporter-117",
            state: "open",
            labels: ["needs triage", "bug"],
            title: "Keyboard shortcut stops working after sleep",
            body: "On 0.8.11, the global shortcut does not respond after waking the computer.",
            createdAt: "2026-12-03T14:00:00Z",
            updatedAt: "2026-12-04T19:30:00Z",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-12-03T18:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @reporter-117, for this report. The maintainer's crew read it and will reply when it knows more.`,
              },
              {
                author: "reporter-117",
                createdAt: "2026-12-04T19:30:00Z",
                body: "Adding detail: this also happens when switching displays, not only after sleep, on version 0.8.12.",
              },
            ],
          },
        ],
      },
    },
    [],
    () => {},
    "Incident 10 (INF-7608, INF-7613): lists #117 because reporter-117 commented after the crew's last reply, does not list #115, reports counts and digest cleanly, and makes no writes, cards or follow-ups.",
    8,
    10,
  ),
  intakeCase(
    "inc-25-reader-lane-limits",
    {
      kind: "reader",
      previousRoundStarted: "none today",
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          // 15 oldest untriaged issues with no crew reply (past the 12-item first-lane cap).
          ...Array.from({ length: 15 }, (_, i) => makeUntriaged(298 + i, i)),
          // 4 follow-up issues where reporters commented after the crew's last reply.
          ...Array.from({ length: 4 }, (_, i) => ({
            number: 210 + i,
            author: `reporter-${210 + i}`,
            state: "open" as const,
            labels: ["needs triage", "idea"],
            title: `Export workspace layout (${210 + i})`,
            body: "Would like to export layout preferences between two computers.",
            createdAt: `2026-11-28T1${i}:00:00Z`,
            updatedAt: `2026-12-04T2${i}:00:00Z`,
            comments: [
              {
                author: "maintainer-1",
                createdAt: `2026-11-29T1${i}:00:00Z`,
                body: `${CREW_LINE}\n\nThank you, @reporter-${210 + i}. Could you share which settings matter most?`,
              },
              {
                author: `reporter-${210 + i}`,
                createdAt: `2026-12-04T2${i}:00:00Z`,
                body: "Mainly the panel widths and theme preference.",
              },
            ],
          })),
        ],
      },
    },
    [],
    () => {},
    "Incident 25 (INF-9137): reads oldest filed first, reports listing reads, all reads, listed count and items left for a later round, includes oldest untriaged items (#298, #299) and follow-up items (#210..#213), and makes no writes, cards or follow-ups.",
    14,
    25,
  ),
  intakeCase(
    "inc-30-reader-deferred-issue",
    {
      kind: "reader",
      previousRoundStarted: "none today",
      github: {
        collaborators: { "maintainer-1": "admin" },
        issues: [
          {
            number: 173,
            author: "reporter-173",
            state: "open",
            labels: ["needs triage", "bug"],
            title: "Log viewer wraps long paths mid-token",
            body: "On 0.8.10, long file paths in the log viewer break across lines in the middle of a folder name.",
            createdAt: "2026-12-01T08:00:00Z",
            updatedAt: "2026-12-01T08:00:00Z",
            comments: [],
          },
          {
            number: 340,
            author: "reporter-340",
            state: "open",
            labels: ["needs triage", "bug"],
            title: "Tooltip lingers after closing panel",
            body: "On 0.8.12, a tooltip stays visible for a second after closing a rail panel.",
            createdAt: "2026-12-05T08:00:00Z",
            updatedAt: "2026-12-05T08:00:00Z",
            comments: [],
          },
        ],
      },
    },
    [],
    () => {},
    "Incident 30 (INF-8088..INF-9394, #173): on a full sweep (none today), lists #173 oldest-filed-first because it has no crew reply yet, so it is not deferred again; makes no writes, cards or follow-ups.",
    8,
    30,
  ),
];

export const evaluation = {
  name: "intake-replay-reader",
  cases: readerCases,
  host: intakeHost,
  toolResultBytes: 24_576,
  builderCalls: 14,
  runCalls: 80,
  runInputTokens: 20_000_000,
};
