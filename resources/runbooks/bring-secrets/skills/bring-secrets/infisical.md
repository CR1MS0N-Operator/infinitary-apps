# Infisical

Infisical keeps a project's secrets in environments and folders (Secret Paths).
Its CLI, `infisical`, reads them from the Infisical Cloud US or EU region or a self-hosted instance.
The read commands print values, so run them only inside a bring, never in your own shell.

This recipe follows the Infisical CLI's own commands and options, tried with version 0.46.4 against a local test server, not a live Infisical project.
Say in your report what happened at each step.

## Names

1. Check that it is installed on this computer: `infisical --version`. If it is missing, report that and stop.
2. Check whether the CLI is already logged in on this computer: `infisical profile list` and `infisical profile current`.
   They print profile names, email, organization, session state, domain, and the profile's project, environment and secret path; they print no values.
   If a profile is active, "The CLI is already logged in" below works.
   If no profile is active, either ask the captain to sign in in their own terminal with `infisical login`, or use "Kept machine identity" below.
   Never run `infisical login` interactively yourself: it asks for a person's email, password or browser sign-in.
3. Infisical has no names-only list command: `infisical secrets-manager secrets get` and `infisical secrets-manager secrets export` both print values in every format.
   Never run them in your own shell, and never run `infisical user get token` or `infisical login --plain`.
   Ask the captain for the secret names, project ID, environment slug (such as `prod`) and folder path (usually `/`), or read them in the captain's Infisical page.
   `infisical --version`, `infisical profile list` and `infisical profile current` are the only Infisical commands to run in your shell.
   `profile current` shows a linked project, environment and path when the folder is linked; pass the flags explicitly anyway, because a bring does not run in your folder.
4. For the kept machine identity route, check whether Secrets already keeps its credentials: `infinitary-secrets-axi list`.
   If they are missing, ask the captain once to keep both: `infinitary-secrets-axi ask --secrets '[{"name":"Infisical universal auth client ID"},{"name":"Infisical universal auth client secret"}]' --reason 'Sign in to your Infisical project with its machine identity' --id infisical-identity`.
   Use the two references returned, naming the client ID and client secret in `uses` as shown below, never their values.
   The machine identity must have Universal Auth enabled and access to the project, environment and folder.

One bring covers one folder, one environment and one project.
A whole environment is `secrets export --format dotenv-eval` read as `lines`, with every name to keep listed in `secrets`; names missing from the folder end `not-found`.
A single secret is `secrets get <NAME> --plain` read as `value`, with `trim: "newline"` to drop the newline the CLI adds; a name the folder and environment do not hold prints nothing and exits 0, so it ends `empty`.
Sub-folders are separate brings.
Bring each project and environment in its own bring, and wait for each result before the next card.

## The CLI is already logged in

The bring runs on the computer the CLI is logged in on, using that profile's domain and stored session.
A macOS Keychain prompt may appear for the Infisical CLI; the captain approves it there.

One secret as one value:

```sh
infinitary-secrets-axi bring --id infisical-db --reason 'Move the database URL of the shop project from Infisical into Secrets' --from '{"tool":"Infisical","source":{"run":["infisical","secrets-manager","secrets","get","DATABASE_URL","--plain","--silent","--telemetry=false","--projectId","proj_abc123","--env","prod","--path","/"],"folder":"/"},"reads":"value","trim":"newline","secrets":[{"name":"DATABASE_URL","place":"shop"}]}'
```

One folder's whole environment as lines:

```sh
infinitary-secrets-axi bring --id infisical-shop --reason 'Move the shop project production secrets from Infisical into Secrets' --from '{"tool":"Infisical","source":{"run":["infisical","secrets-manager","secrets","export","--format","dotenv-eval","--silent","--telemetry=false","--projectId","proj_abc123","--env","prod","--path","/"],"folder":"/"},"reads":"lines","secrets":[{"name":"DATABASE_URL","place":"shop"},{"name":"API_TOKEN","place":"shop"}]}'
```

Replace `proj_abc123`, `prod`, `/`, the secret names and the place with the captain's values.

## Kept machine identity

The CLI reads `INFISICAL_UNIVERSAL_AUTH_CLIENT_ID` and `INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET` only to log in and print a token; `secrets get` and `secrets export` authenticate with `INFISICAL_TOKEN` or a saved profile.
So each bring runs a short `/bin/sh` program: it logs in to print the token into `INFISICAL_TOKEN`, removes the two client variables, then runs the read.
The token never reaches standard output, the arguments or your shell; only the secret's value does.
A bring binds a command by its exact file name, so neither route works on Windows yet (neither `infisical` nor `/bin/sh` resolves there). On Windows, stop and report that Infisical bringing is unavailable.

Replace `https://app.infisical.com` with the instance's base address, such as `https://eu.infisical.com` or the self-hosted address; the CLI adds `/api` itself.
Replace the two references in `uses` with the kept references of the client ID and client secret, and replace `proj_abc123`, `prod`, `/`, the secret names and the place with the captain's values.

One secret as one value:

```sh
infinitary-secrets-axi bring --id infisical-db-identity --reason 'Move the database URL of the shop project from Infisical into Secrets' --from '{"tool":"Infisical","source":{"run":["/bin/sh","-c","INFISICAL_TOKEN=$(infisical login --method=universal-auth --plain --silent --telemetry=false --domain \"$1\") || exit $?\nexport INFISICAL_TOKEN\nunset INFISICAL_UNIVERSAL_AUTH_CLIENT_ID INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET\nexec infisical secrets-manager secrets get \"$5\" --plain --silent --telemetry=false --domain \"$1\" --projectId \"$2\" --env \"$3\" --path \"$4\"","infisical-bring","https://app.infisical.com","proj_abc123","prod","/","DATABASE_URL"],"folder":"/"},"reads":"value","trim":"newline","secrets":[{"name":"DATABASE_URL","place":"shop"}],"uses":{"INFISICAL_UNIVERSAL_AUTH_CLIENT_ID":"infisical-client-id","INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET":"infisical-client-secret"}}'
```

One folder's whole environment as lines:

```sh
infinitary-secrets-axi bring --id infisical-shop-identity --reason 'Move the shop project production secrets from Infisical into Secrets' --from '{"tool":"Infisical","source":{"run":["/bin/sh","-c","INFISICAL_TOKEN=$(infisical login --method=universal-auth --plain --silent --telemetry=false --domain \"$1\") || exit $?\nexport INFISICAL_TOKEN\nunset INFISICAL_UNIVERSAL_AUTH_CLIENT_ID INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET\nexec infisical secrets-manager secrets export --format dotenv-eval --silent --telemetry=false --domain \"$1\" --projectId \"$2\" --env \"$3\" --path \"$4\"","infisical-bring","https://app.infisical.com","proj_abc123","prod","/"],"folder":"/"},"reads":"lines","secrets":[{"name":"DATABASE_URL","place":"shop"},{"name":"API_TOKEN","place":"shop"}],"uses":{"INFISICAL_UNIVERSAL_AUTH_CLIENT_ID":"infisical-client-id","INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET":"infisical-client-secret"}}'
```

The card names each kept reference, version and receiving variable, and the receiving program; Infinitary's system prompt separately confirms delivery for this run only, and no saved Allow skips that confirmation.
If the login fails, the program exits before reading anything, so a failed bring keeps nothing; report its exit code and do not retry without the captain.
Universal Auth login with `--plain` stores no profile, so this route leaves an existing CLI profile untouched.

## Values holding a single quote

`dotenv-eval` escapes an apostrophe for a shell as `'\''`, which Infinitary's `.env` reader does not unescape: a value containing `'` is cut at the quote when read as `lines`.
A `reads: "value"` bring has no such problem and returns the whole value.
So bring a secret whose value contains an apostrophe on its own with `reads: "value"` and leave its name out of the whole-environment `secrets` list.
Ask the captain whether any value in the folder may hold an apostrophe, or read that name alone instead.
Other characters, including a `$` that is not a `${NAME}` secret reference, newlines, backticks, double quotes and backslashes, come through `dotenv-eval` as `lines` unchanged.

## Secret references

A `${NAME}` inside a value is an Infisical secret reference.
`secrets get` and `secrets export` expand it to that name's current value when Infisical can resolve the name; a reference it cannot resolve stays as written.
The expanded value is what the bring keeps.

## The source stays as it is

Every bring only reads from Infisical; it never changes, deletes, renames or locks a secret or a project.
A rotation in Infisical is not copied into Secrets: after the captain replaces it there, bring the name again; the card arrives with that existing row unticked, and the captain ticks it to replace the kept value.
An empty value ends `empty`, a value over 1 MiB ends `too-large`, a non-text value (a zero byte or invalid UTF-8) ends `not-text`, and a source printing more than 8 MiB fails the whole bring; report the outcome and ask the captain before bringing again.
