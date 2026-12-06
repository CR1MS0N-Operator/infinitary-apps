# The first mate hears which computer or phone the captain wrote from

INF-9312's approved plan, part 1 (`where-asked`): the first mate could already change a window's own setting on another computer through `app_change`'s `computer`, but its turn never named which computer or phone the captain wrote from, so window settings defaulted to the first mate's own computer.

What changed, with each rule's one home:

- **Turn context (`captain_at` in `FirstmateContext.contextParts`, `src/core/orchestrator/firstmateContext.ts`)**: each captain input (message, card reply, card choice, Crewmate tab `/feedback` line, Suggest tags press) carries the computer or phone whose window sent it, read at dispatch from the connection's typed fact (`CaptainPlaces.place()`). Served as `captain_at` beside `project_filter` only while another computer or phone is paired: a controlling computer names itself and points window settings there via `app_change` `computer` unless the words name another computer; this computer names the window here; a phone names itself, says window settings belong to a computer, and names the computer whose window the captain last used with how long ago (`CaptainPlaces.latestComputer()`). Omitted with one computer and on scheduled or operational turns.
- **`app_change` top-level `computer` parameter (`src/core/pi/appTools.ts`)**: now says "usually the one captain_at names" in place of "usually where they are"; omitted, it still means this computer.
- **`app_state` top-level `computer` parameter and `ambient.own-style` / `theme.own-theme` `computer` arg (`src/core/pi/appTools.ts`, `src/core/pi/appReads.ts`)**: reads each window line's current value, or one saved own style or own theme, from that computer's window over the existing window-ask channel (`inf:settings:appearance:get`), answering the existing `noWindow` words when that window is not connected.

Fixed context growth: `app_state`'s new optional `computer` parameter and `app_change`'s two-word replacement add ~35 tokens to the tool surface; `captain_at` itself is per-turn and omitted with one computer.

The ledger entry that comes with it:

INF-9312 part 1. The first mate hears captain_at on captain turns while another computer or phone is paired, app_change computer points at captain_at, and app_state plus ambient.own-style and theme.own-theme take computer to read that window's values.
