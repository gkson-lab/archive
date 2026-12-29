#!/bin/sh
# makes a copy of the page that needs nothing outside its own folder: sh mittens/pack.sh out  ->  out/mittens/
set -eu
here=$(cd "$(dirname "$0")" && pwd); chess="$here/../chess"; out="${1:?where to}/mittens"
[ -e "$out" ] && { echo "$out already exists"; exit 1; }
mkdir -p "$out/chess/css" "$out/chess/js" "$out/chess/arena/engines"
for f in index.html mittens.js; do sed 's#\.\./chess/#chess/#g' "$here/$f" > "$out/$f"; done
cp "$here/mittens.css" "$here/brain.js" "$out/"
cp "$chess/css/chess.css" "$chess/css/live.css" "$out/chess/css/"; cp "$chess/js/core.js" "$out/chess/js/"
cp -r "$chess/fonts" "$chess/pieces" "$out/chess/"
cp "$chess"/arena/engines/stockfish* "$out/chess/arena/engines/"
find "$out" -type f | wc -l
