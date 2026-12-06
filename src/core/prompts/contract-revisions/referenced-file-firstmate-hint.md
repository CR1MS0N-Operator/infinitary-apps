# Referenced file hint in the first mate's copy of a message

Task INF-8905 (from INF-8893's approved plan, part 3: `big-files = reference`).

When a captain message, card reply, or card choice carries a non-picture file over 25 MB up to 1 GB (or a file that does not fit the 25 MB kept-file budget) by reference, the first mate's copy carries `[attached file: <name>, <size>, stays on <computer>: <path>]` followed by one served hint line (`REFERENCED_FILE_FIRSTMATE_HINT` in `src/core/overflow.ts`): it cannot open attached files, and a crewmate started or steered from the message gets brief instructions to copy the file from its computer.

- One home: `REFERENCED_FILE_FIRSTMATE_HINT` in `src/core/overflow.ts`, stripped from crewmate-facing copies by `withoutFirstmateHint`.
- Fixed context growth: 0 tokens (emitted only on messages that actually carry a referenced file).
- Speaks for every project; names nothing specific to this repository.
