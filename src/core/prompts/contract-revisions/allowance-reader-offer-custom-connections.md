# Offer an allowance reader for custom connections with a token command

INF-8894's approved plan (part 3, follow-up INF-9086 once custom connection readers and the first mate's reader offer both landed).

- The allowance line (`quotaContextLine`) now also lists each enabled custom connection on the home that connects with a token command and has no allowance reader (`customTokenConnectionsWithoutReader`), even when no sensed subscription is in the snapshot: `fm-custom-hub/Company Hub not measured (account <id>: custom connection with a token command and no allowance reader, refused for its limit at 2026-12-04T18:00:00.000Z, reader offer none; <READER_OFFER_WHEN>)`.
  Its home is the context block; it adds about 120 tokens per such custom connection and nothing for anyone without one.
- The catalog line `allowance-reader-offer` (`judgment`) now covers both Claude Code access and custom connections with a token command, names a custom connection by its label after `/` on the allowance line (never by its account id or `fm-custom-` id alone), and notes that `reader_account` and `reader_command` fill the account's reader field in Settings (the reader sheet for Claude Code access, or Edit for a custom connection), where only the captain's Save sets it.
  It adds no tokens to the fixed context.
