---
name: environment-contract
description: Prepare a project's executable environment contract - .agents/setup, .agents/resume, .agents/services.yaml, the dev sign-in and seed data conventions, and the check commands the project documents with their durations. Read before writing or repairing any of these files, or before validating in a project that lacks them.
---

# Environment contract

A project's environment contract is the answer to one question a fresh agent asks on arrival: how do I get this running, signed in and seeded, so what I validate is what a person gets? The contract is executable, committed and boring: scripts, not prose; defaults, not choices; and nothing a run leaves behind that the next run trips on.

Write it for the project you are in, in the project's own language and stack. Where the project already has a convention - a Makefile, a devcontainer, a docker-compose file, a CONTRIBUTING setup section - the contract calls it instead of duplicating it: it is the thin, agent-shaped lid over whatever already works. The contract never weakens a rule the project already keeps (signing, sign-ins, test policy), and it never names one computer, account or person.

## The files

### `.agents/setup` - from cold checkout to ready

One executable script (sh or the project's own scripting language) at the repository root. Running it on a fresh clone, with nothing but the system tools the project's README names, leaves the project ready to validate. Its rules:

- **Idempotent.** Running it twice in a row is the same as running it once, and running it on a warm checkout costs seconds, not minutes. It detects what is already done (dependency tree present and matching the lockfile, database migrated to the current revision, build output newer than its inputs) and skips it, rather than deleting and redoing.
- **Bounded.** Its target is two minutes on a warm cache, and it says so in its own output. A step that cannot meet the bound on cold cache (a large download, a compile) prints what it is fetching and why, once.
- **No lingering processes.** It starts nothing that outlives it. Services belong to `.agents/services.yaml`, where something supervises them; a migration or one-shot generator runs and exits. If a service must be running for a setup step, the script starts it, waits on its health path, uses it, and stops it in a trap so a failure halfway leaves nothing behind.
- **No prompts and no secrets.** Everything it needs is either public, or declared as an environment variable it reads with a clear error when missing - never asked interactively, never written into the repo. It creates no accounts and signs in to nothing real.
- **Fails in words.** Each step's failure says what was tried and what to install or fix, in plain sentences, and the script exits non-zero at the first failure.

Typical contents, in order: check the required tools and name the missing ones; install dependencies from the lockfile; create or migrate the local database or state; build what validation needs; run the seed (below); print the one command that starts the app, the services file if there is one, and the check commands with their honest durations.

### `.agents/resume` - back to ready in seconds

The script an agent runs when it returns to a checkout it or another agent used before: ten seconds or less. It re-runs only what staleness invalidates: install if the lockfile moved, migrate if new migrations appeared, rebuild if sources are newer. It re-authenticates nothing real: where the app holds a token file or a dev session, it refreshes or re-mints the *development* credential (never a real sign-in) so validation does not inherit an expired session. A resume that cannot repair what it finds says so and tells the agent to run `.agents/setup`, never silently half-fixes.

### `.agents/services.yaml` - the services the app needs while it runs

When the product is more than one process - a web app plus its API, a database in a container, a worker, a mock server - declare them here so any agent or supervisor can start the same set the same way. Shape:

```yaml
services:
  web:
    command: pnpm dev          # what starts it
    port: 5173                 # the port it binds; $PORT in the environment overrides
    health: /healthz           # the path that answers 200 once it serves
    env:
      PUBLIC_URL: "http://localhost:5173"
  api:
    command: node server/index.js
    port: 4000
    health: /ready
    needs: [database]          # starts after these are healthy
    env:
      DATABASE_URL: "postgres://localhost:5432/app_dev"
      WEB_URL: "http://localhost:5173"   # cross-service references by name, never hard-coded twice
  database:
    command: docker run --rm -p 5432:5432 -e POSTGRES_PASSWORD=dev postgres:16
    health: tcp:5432           # a port probe when the service is not HTTP
```

Rules:

- Every service names its port, or says `port: null` and why. Nothing binds a random port silently, because validation cannot find it.
- Every HTTP service names a health path that returns success only when the service truly serves, not when the process is merely up.
- Cross-service addresses are written once and referenced, never copied: a service that needs another's URL reads it from its declared port and the host they share.
- A service that keeps state (a database) declares where, and the seed step (below) owns filling it. State lives under the project's own ignored folder or a disposable container, never in a shared system location.
- `command` is what a supervisor runs; it is not a shell essay. Anything longer than a line belongs in a script file the command names.

### Dev sign-in

When the product has accounts, validation needs a way in that no real person and no real provider is part of. The contract gives the project one development-only route or mechanism, with these properties:

- It exists only outside production: compiled out, gated on an environment flag that production never sets, or served only on loopback - and the code says which. It accepts no real credentials and reaches no real identity provider.
- It is one action: a URL such as `/dev/sign-in?as=alice`, a CLI subcommand, or a fixture token the test launcher plants. What it is exactly is written in the project's AGENTS.md, so a fresh agent never reverse-engineers it.
- Each sign-in identity is a seeded persona (below), so what the agent sees is deterministic.
- The sign-in never appears in a production build's navigation or API listings; nothing a user can find leads to it.

A project that has no accounts says so in one line in its AGENTS.md instead, so the question is settled rather than unasked.

### Seed data

Validation against an empty product proves nothing a person would recognize. The contract carries a seed - a script, fixture set or migration the setup runs - with these properties:

- **Realistic, not synthetic.** Seeded content looks like what real use produces: plausible names, varied lengths, real timestamps spread over time, the edge cases the product actually handles (empty states filled, long text, unicode, the large collection). Never `test test test` or fifty identical rows.
- **Deterministic.** Two seeds of the same revision are identical, so two agents validate the same thing and a diff means something. Randomness is seeded or absent.
- **Idempotent.** Re-seeding a seeded environment is a no-op or a declared reset, never a doubling. Where a reset is destructive, the seed script says so in its name or its output.
- **Owned.** The seed lives with the schema or fixtures it fills and moves with them; a migration that changes shape updates the seed in the same change.
- **Never real data.** Nothing copied from production, no real person's content, no real credentials. Where realism needs volume, generate it deterministically.

### AGENTS.md: the exact check commands, with durations

The project's AGENTS.md (or the file its agents read) closes the contract by documenting, in its own section:

- The one command that runs the project's fast gate, its honest duration measured on a maintainer's machine, and what it covers.
- Every slower or wider check (the full suite, end-to-end journeys, device runs), each with its duration and when it is required - so an agent chooses the cheapest sufficient proof instead of guessing, and never starts the hour-long suite to check a one-line fix.
- The dev sign-in mechanism and the seed, in one line each.
- Where the services file is and how services are started, when the project has them.

Durations are honest measurements, refreshed when they drift past half again what is written; a command that is flaky or environment-sensitive says so beside its name.

## Writing the contract for a project

1. **Read first.** The project's existing instructions, its README and contributing docs, its package scripts or build files, its CI configuration (which already knows how the project is built cold) and its test entry points. The contract assembles what these already prove, it does not invent a parallel world.
2. **Get it running yourself, once, the hard way** - in a clean copy if you can. Write down every step you actually took, including the ones you had to discover. That transcript is the draft of `.agents/setup`; anything you had to guess or ask becomes either automation or a documented line.
3. **Write `.agents/setup`** from the transcript, then delete your checkout's build state (or use a second clean copy) and run it end-to-end. Fix what fails, then run it again warm to confirm the idempotence and the time bound.
4. **Write `.agents/resume`**, dirty the checkout the ways an agent leaves it (lockfile moved, build output removed, database behind), and prove each repair.
5. **Declare the services** the product needs to be usable, start them through your own file, and validate one real flow against them.
6. **Add the dev sign-in and the seed** where the product has accounts and data, and prove a fresh agent's path: setup, start, sign in as a seeded persona, reach a screen or API result a person would recognize.
7. **Write the AGENTS.md section** with the measured durations of what you ran, and test it once end-to-end from a clean copy with no hints.
8. In a project that already partially conforms, repair the gaps only; never rewrite working conventions into the skill's shape for uniformity.

The contract is tested like code: the proof that it works is a run of it, in the cleanest environment you can make, not a reading of its text. Report the runs and their times.
