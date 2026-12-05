#!/usr/bin/env bash
# Double-click to start openbot on a Mac. Finder opens it in Terminal; closing that window stops openbot.
# The first time, macOS may ask whether to open it: right-click it, choose Open, then Open again.
exec "$(dirname "$0")/start.sh" "$@"
