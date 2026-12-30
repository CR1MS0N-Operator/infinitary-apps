The `turn_failed` event gains two optional fields: `retryAfterMs` and `status` carry a provider's Retry-After wait and HTTP status when the failure is a 410 or 429.
An older side sends neither, and a reader treats their absence as before: no wait fact and a turn failure.
