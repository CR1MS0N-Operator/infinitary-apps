# A standby lock's post-quantum half

A computer that keeps the first mate's Secrets with its copy can add an ML-KEM-768 half to its X25519 lock, so its sealed entry opens only with both (docs/devices.md, "The post-quantum half").
`inf:standby:lock` takes an optional `hybrid`, which asks the half with a new lock, and an optional `upgrade`, which names the lock the person already confirmed there and asks its half with no confirmation; its answer carries an optional `pq`.
`inf:home:lock` takes an optional `hybrid` and its answer carries an optional `pq`.
A home asks either field only of a computer whose hello lists this change; a computer from before ignores both and answers its X25519 lock alone.
The sealed file's entries may carry `kem` and the locks file `pq`; a version from before drops both, cannot open a hybrid entry, and seals every entry X25519 again when it next seals.
