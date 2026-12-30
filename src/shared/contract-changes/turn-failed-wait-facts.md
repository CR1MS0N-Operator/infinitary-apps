The `turn_failed` event gains three optional fields: `retryAfterMs` and `status` carry a provider's Retry-After wait and HTTP status when the failure is a 410 or 429, and `requestKind: "summary"` marks a failure of a conversation-summary request rather than a turn.
An older side sends none of them, and a reader treats their absence as before: no wait fact and a turn failure.
