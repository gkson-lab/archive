// how strong is human() at each share of slips? plays matches between neighbours and adds up the rating gaps, from stockfish's own 1350 down.
// make build/tune_elo && build/tune_elo SEED GAMES A B: score of slip share A against slip share B
#include "../../Core/engine.cpp"
int main(int c, char **v) {
  ps_init(""); dice.seed(atoi(v[1])); int games = atoi(v[2]); double s[2] = {atof(v[3]), atof(v[4])}, score = 0;
  for (int g = 0; g < games; g++) {
    std::string f = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"; double r = .5;
    for (int ply = 0; ply < 240; ply++) {
      Pos q(f); auto l = MoveList<LEGAL>(q.p); if (!l.size()) { if (q.p.checkers()) r = (ply + g) % 2 ? 1 : 0; break; }
      if (q.p.rule50_count() > 99 || q.p.count<ALL_PIECES>() < 3) break;
      if (ply < 4) { auto it = l.begin(); std::advance(it, dice() % l.size()); q.push(*it); }
      else { slipOverride = s[(ply + g) % 2]; q.push(human(f, 1300, 0)); }
      f = q.p.fen();
      if (ply == 239) { Line e = toLine(search(f, 0, 6, 1)[0]); double w = e.win > 80 ? 1 : e.win < 20 ? 0 : .5; r = (ply + 1 + g) % 2 == 0 ? w : 1 - w; }
    }
    score += r;
  }
  double p = std::max(.01, std::min(.99, score / games)); printf("%.2f v %.2f: %.3f gap %.0f\n", s[0], s[1], p, -400 * std::log10(1 / p - 1)); fflush(stdout); std::_Exit(0);
}
