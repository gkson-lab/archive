#!/usr/bin/env bash
# Double-click to start openbot on a Mac. Finder runs it in Terminal, which builds the app the first time and opens it.
# The first time, macOS may ask whether to open it: right-click it, choose Open, then Open again.
exec "$(dirname "$0")/start.sh" "$@"
