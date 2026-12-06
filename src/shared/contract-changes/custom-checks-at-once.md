# A computer checks several of a custom connection's models at once

A computer that runs work takes several `inf:sign-ins:custom-check` orders for one draft at once, one per model; a second order for a model whose check is running is refused.
Each model in a custom connection's view may carry `retryAfterMs`, how long the server's Retry-After asked to wait after it refused a check for rate limits.
A home sends a computer's checks one at a time unless the computer lists this change, since a computer from before refuses a second check while one runs.
A home from before reads no `retryAfterMs` and sends one check at a time, as before.
