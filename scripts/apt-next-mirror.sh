#!/bin/bash
# apt-next-mirror.sh - runs one apt-get download in a Linux package check's
# Ubuntu container, moving on to the next mirror when the one in use is slow
# (docs/linux-packages.md, "The checks"). scripts/linux-store-case.sh runs it.
#
# usage: apt-next-mirror.sh <apt folder> <apt-get argument>...
#
# <apt folder> holds mirrors.txt, the mirror list the container's sources
# name, and archives/ and lists/, where apt keeps what it downloads.
#
# apt's mirror method moves to the next mirror only when one fails, so a
# mirror that keeps answering slowly stays in use: alpha.102's Ubuntu 26.04
# check fetched from its runner's own EC2 mirror at 72-145 kB/s for two
# hours. So every $window seconds this reads how much apt has kept in the
# folder, and a window that brought less than $floor KiB a second ends
# apt-get, drops the mirror in use - the first the list names - and runs it
# again; apt keeps the files it finished and picks up its part-downloaded
# ones. The last mirror is never dropped, since there is nothing to move to.
# A mirror in the runner's own cloud serves more than 10 MB/s, so a healthy
# one finishes any of the check's downloads long before a window shows it
# slow.
#
# Run only a command that downloads and unpacks nothing, `update` or
# `install --download-only`: an unpack downloads nothing and would read as a
# slow mirror.
#
# APT_MIRROR_WINDOW_SECONDS and APT_MIRROR_FLOOR_KIB change the window and
# the floor, for tests/apt-next-mirror.test.ts.
set -euo pipefail

folder="$1"
shift
window="${APT_MIRROR_WINDOW_SECONDS:-60}"
floor="${APT_MIRROR_FLOOR_KIB:-1024}"
list="$folder/mirrors.txt"

kept() { du -sk "$folder/archives" "$folder/lists" | awk '{ total += $1 } END { print total + 0 }'; }
mirrors() { if [[ -f "$list" ]]; then grep -c . "$list" || true; else echo 0; fi; }

while :; do
  apt-get "$@" &
  pid=$!
  slow=""
  before="$(kept)"
  waited=0
  while kill -0 "$pid" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
    ((waited >= window)) || continue
    now="$(kept)"
    if ((now - before < floor * window && $(mirrors) > 1)); then
      slow=1
      kill -TERM "$pid" 2>/dev/null || true
      break
    fi
    before="$now"
    waited=0
  done
  status=0
  wait "$pid" || status=$?
  [[ -n "$slow" ]] || exit "$status"
  rest="$(tail -n +2 "$list")"
  echo "apt-next-mirror: $(head -n 1 "$list" | cut -f 1) sent $(((now - before) / window)) KiB/s for ${window}s, below ${floor} KiB/s; moving to the next mirror" >&2
  printf '%s\n' "$rest" > "$list"
done
