// how fast puzzles get solved, and whether the answer is right. build/puzzle_speed ENGINE MS < lines of "fen|uci|mate in n or 0"
#include "../../Core/engine.cpp"
int main(int c, char **v) {
  ps_init(""); ps_engine(v[1]); int ms = atoi(v[2]); std::string l; puzzle = true; want = "best"; (void)c;
  while (std::getline(std::cin, l)) {
    size_t a = l.find('|'), b = l.find('|', a + 1); fen = l.substr(0, a); std::string best = l.substr(a + 1, b - a - 1); goal = {}; goal.mate = atoi(l.c_str() + b + 1);
    whiteBottom = field(fen, 1) == "w"; last = {}; cache.clear();
    if (external::running()) { external::Result r; external::search("8/8/8/8/8/8/k1K5/8 w - - 0 1", 10, 0, 1, "", 0, r); }
    auto t = std::chrono::steady_clock::now(); std::string j = ps_analyze(ms); double s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t).count();
    size_t p = 0; int pick = atoi(j.c_str() + j.find("\"pick\":") + 7); for (int i = 0; i <= pick; i++) p = j.find("{\"uci\":\"", p) + 8;
    std::string got = j.substr(p, j.find('"', p) - p); printf("%s|%s|%s|%.2f|%s\n", got == best ? "ok" : "no", best.c_str(), got.c_str(), s, fen.c_str()); fflush(stdout);
  }
  std::_Exit(0);
}
