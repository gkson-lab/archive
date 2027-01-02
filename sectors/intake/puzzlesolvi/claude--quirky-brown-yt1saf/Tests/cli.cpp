// feeds raw rgba frames ("w h path" per line on stdin) to the core. commands: analyze MS, flip
#include "../Core/include/puzzlesolvi.h"
#include "../Core/vision.h"
#include <cstdio>
#include <fstream>
#include <iostream>
#include <iterator>
#include <sstream>
#include <vector>
int main(int c, char **v) {
  ps_init(c > 1 ? v[1] : ""); std::string l;
  while (std::getline(std::cin, l)) {
    std::istringstream s(l); std::string a; s >> a; char *r = nullptr;
    if (a == "analyze") { int ms; s >> ms; r = ps_analyze(ms); }
    else if (a == "mode") { std::string w; int p; s >> w >> p; ps_set_mode(w.c_str(), p); continue; }
    else if (a == "puzzle") { std::string t; std::getline(s, t); for (char &c : t) if (c == '|') c = '\n'; r = ps_puzzle(t.c_str()); }
    else if (a == "flip") { ps_flip(); continue; }
    else if (a == "lost") { ps_lost(); continue; }
    else if (a == "desktop") { ps_set_desktop(1); continue; }
    else if (a == "bullet") { int on; s >> on; ps_set_bullet(on); continue; }
    else if (a == "elo") { int e; s >> e; ps_set_elo(e); continue; }
    else if (a == "engine") { std::string p; std::getline(s, p); ps_engine(p.c_str() + 1); puts(ps_engine_name()); fflush(stdout); continue; }
    else if (a == "init") { ps_init(c > 1 ? v[1] : ""); continue; }
    else { int w = std::stoi(a), h; std::string p; s >> h >> p; std::ifstream f(p, std::ios::binary);
      std::vector<char> d((std::istreambuf_iterator<char>(f)), {}); r = ps_frame((uint8_t *)d.data(), w, h, w * 4); }
    puts(r); fflush(stdout); ps_free(r);
  }
}
