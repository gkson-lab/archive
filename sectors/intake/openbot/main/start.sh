#!/usr/bin/env bash
# Starts openbot on Linux (and on a Mac, through start.command): installs Bun the first time if it's missing, then
# runs scripts/start.ts, which sets up the rest and opens openbot in the browser.
# Usage: ./start.sh            (arguments go to the engine, for example ./start.sh --port 4800)
cd "$(dirname "$0")" || exit 1

pause() {
  # Keep the window open long enough to read what happened, when there's a person at a terminal.
  if [ -t 0 ]; then read -r -p "$1" _; fi
}

export PATH="$HOME/.bun/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  echo "openbot runs on Bun (bun.sh), which isn't installed yet."
  pause "Press Enter to install it, or close this window to stop. "
  curl -fsSL https://bun.sh/install | bash
  # The installer puts bun in ~/.bun/bin, which is already on PATH above.
  if ! command -v bun >/dev/null 2>&1; then
    echo
    echo "Bun couldn't be installed. It needs curl and unzip; install those and try again,"
    echo "or install Bun yourself from https://bun.sh."
    pause "Press Enter to close. "
    exit 1
  fi
fi

bun scripts/start.ts "$@"
status=$?
if [ "$status" -ne 0 ] && [ "$status" -ne 130 ]; then
  echo
  pause "openbot stopped with an error (see above). Press Enter to close. "
fi
exit "$status"
