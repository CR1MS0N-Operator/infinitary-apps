#!/bin/sh
# The program a mirror's Rex session runs (docs/rex-mirror.md, "What a pane
# shows"). It does two things and nothing else:
#
#   - prints what the core appends to the render stream, so the pane shows the
#     crewmate's commands and output as they land, and the status report the
#     core writes there;
#   - reads each line a person types in the pane and appends it to the typed
#     stream, which the core forwards into the app's own steer lane. Nothing
#     typed here reaches an agent: the pane has no line to one.
#
# The two files arrive in REX_MIRROR_RENDER and REX_MIRROR_TYPED, so no path is
# quoted onto a command line. Rex restores the session and runs this again
# after a restart, and tail reads the file whole, so the pane picks up where it
# was.

set -u

render=${REX_MIRROR_RENDER:-}
typed=${REX_MIRROR_TYPED:-}
if [ -z "$render" ] || [ -z "$typed" ]; then
  printf 'The mirror pane has no render stream to read.\n'
  exit 1
fi

tail -n +1 -F -- "$render" </dev/null &
follower=$!
trap 'kill "$follower" 2>/dev/null; exit 0' INT TERM EXIT

while IFS= read -r line; do
  printf '%s\n' "$line" >>"$typed"
done
