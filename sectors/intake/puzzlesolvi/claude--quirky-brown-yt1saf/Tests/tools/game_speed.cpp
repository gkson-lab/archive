// how fast a bot game is answered. build/game_speed positions N SEED writes positions from made-up games between club players;
// build/game_speed ENGINE MS WANT ELO < fens: "picked|grade|seconds|fen|every line as uci:win:grade"
#include "../../Core/engine.cpp"
int main(int c, char **v) {
  ps_init("");
  if (std::string(v[1]) == "positions") {
    dice.seed(atoi(v[3])); for (int n = atoi(v[2]); n > 0;) {
      std::string f = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"; int stop = 6 + dice() % 70, ply = 0;
      for (; ply < stop; ply++) { Pos q(f); auto l = MoveList<LEGAL>(q.p); if (l.size() < 2) break; if (ply < 3) { auto it = l.begin(); std::advance(it, dice() % l.size()); q.push(*it); } else { slipOverride = .06; q.push(human(f, 1300, 0)); } f = q.p.fen(); }
      Pos q(f); if (ply == stop && MoveList<LEGAL>(q.p).size() > 1) { puts(f.c_str()); n--; }
    }
    std::_Exit((fflush(stdout), 0));
  }
  ps_engine(v[1]); int ms = atoi(v[2]); std::string l; ps_set_mode(v[3], 0); ps_set_elo(atoi(v[4])); (void)c;
  while (std::getline(std::cin, l)) {
    fen = l; whiteBottom = field(fen, 1) == "w"; last = {}; cache.clear(); weak.clear();
    if (external::running()) { external::Result r; external::search("8/8/8/8/8/8/k1K5/8 w - - 0 1", 10, 0, 1, "", 0, r); }
    auto t = std::chrono::steady_clock::now(); std::string j = ps_analyze(ms); double s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t).count();
    auto &a = cache[fen]; int pick = atoi(j.c_str() + j.find("\"pick\":") + 7); printf("%s|%s|%.3f|%s|", a.lines[pick].uci.c_str(), a.lines[pick].grade.c_str(), s, l.c_str());
    for (auto &x : a.lines) printf("%s:%.1f:%s ", x.uci.c_str(), x.win, x.grade.c_str()); puts(""); fflush(stdout);
  }
  std::_Exit(0);
}
