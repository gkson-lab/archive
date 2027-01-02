#!/bin/sh
# the core as one wasm file, for a browser. needs emscripten on the path. the browser gives it one thread, so a search runs where it's called
set -e; cd "$(dirname "$0")/.."; B=build/web; rm -rf $B; mkdir -p $B; cp -r Core $B/
python3 - $B <<'P'
import sys; b=sys.argv[1]
def r(p,*rs):
    s=open(b+p).read()
    for x,y in rs: assert s.count(x)==1,(p,x,s.count(x)); s=s.replace(x,y)
    open(b+p,'w').write(s)
r('/Core/engine.cpp',('Options["Threads"] = std::string("2")','Options["Threads"] = std::string("1")'))
r('/Core/stockfish/thread.cpp',('idx(n), stdThread(&Thread::idle_loop, this) {','idx(n) { searching = false; return;'),
  ('  exit = true;\n  start_searching();\n  stdThread.join();','  exit = true;'),
  ('void Thread::start_searching() {\n','void Thread::start_searching() {\n  searching = true; search(); searching = false; return;\n'))
import re; p=b+'/Core/stockfish/tt.cpp'; s=open(p).read(); s,n=re.subn(r'void TranspositionTable::clear\(\) \{.*?\n\}\n','void TranspositionTable::clear() { std::memset(table, 0, clusterCount * sizeof(Cluster)); }\n',s,flags=re.S); assert n==1; open(p,'w').write(s)
P
em++ -std=c++17 -O3 -msimd128 -DNDEBUG -DIS_64BIT -DUSE_POPCNT -w -fno-rtti -I$B/Core $B/Core/*.cpp $B/Core/stockfish/*.cpp $B/Core/stockfish/syzygy/*.cpp -o Web/site/core.js \
  -sMODULARIZE -sEXPORT_NAME=Core -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=128MB -sSTACK_SIZE=4MB -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 \
  -sEXPORTED_FUNCTIONS=_ps_init,_ps_frame,_ps_state,_ps_analyze,_ps_set_mode,_ps_puzzle,_ps_flip,_ps_swap_turn,_ps_set_desktop,_ps_set_elo,_ps_lost,_ps_free,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString,HEAPU8
ls -la Web/site
