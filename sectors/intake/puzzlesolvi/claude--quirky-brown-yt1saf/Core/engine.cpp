// tracks the game from what the reader sees, asks stockfish, and grades moves.
#include "include/puzzlesolvi.h"
#include "vision.h"
#include "external.h"
#include "stockfish/bitboard.h"
#include "stockfish/endgame.h"
#include "stockfish/movegen.h"
#include "stockfish/position.h"
#include "stockfish/search.h"
#include "stockfish/thread.h"
#include "stockfish/tt.h"
#include "stockfish/uci.h"
#include <cmath>
#include <cstring>
#include <algorithm>
#include <chrono>
#include <iostream>
#include <map>
#include <random>
#include <regex>
#include <sstream>

namespace PSQT { void init(); }

namespace {
struct Null : std::streambuf { int overflow(int c) override { return c; } } nullbuf;
struct Line { std::string uci, san, grade; int cp = 0, mate = 0; double win = 0; };
struct Analysis { std::vector<Line> lines; int depth = 0; };
struct Played { std::string from, uci, san; int capSq = -1; };

vision::Reader reader;
bool ready = false, whiteBottom = true, tracked = false;
std::string fen, pending;          // current position, and a placement seen once
int pendingCount = 0; bool numbered = false;            // numbered: the board prints which way round it is
std::string odd; std::chrono::steady_clock::time_point oddSince;     // a placement no move explains, and since when
Played last;
std::map<std::string, Analysis> cache;
std::string want; bool puzzle = false, bullet = false; int elo = 0;          // elo 0: full strength
std::map<std::string, std::string> weak;                                 // what it settled on per position, so the advice doesn't flicker
struct Goal { char side = 0; int mate = 0; bool sacrifice = false; char piece = 0; std::string name, quote; } goal;

double winChance(int cp) { return 100 / (1 + std::exp(-0.00368 * cp)); }
std::string field(const std::string &f, int n) { std::istringstream s(f); std::string t; while (n-- >= 0) s >> t; return t; }

struct Pos {                       // a position with its own state stack
  std::deque<StateInfo> st; Position p;
  explicit Pos(const std::string &f) { st.emplace_back(); p.set(f, false, &st.back(), Threads.main()); }
  void push(Move m) { st.emplace_back(); p.do_move(m, st.back()); }
};

bool legalFen(const std::string &f) {
  std::string b = field(f, 0); int k = 0, K = 0;
  for (char c : b) { k += c == 'k'; K += c == 'K'; if (c == '?') return false; }
  if (k != 1 || K != 1) return false;
  std::string first = b.substr(0, b.find('/')), end = b.substr(b.rfind('/') + 1);
  if ((first + end).find_first_of("pP") != std::string::npos) return false;
  for (char c : {'p', 'P'}) if (std::count(b.begin(), b.end(), c) > 8) return false;
  int n = 0; for (char c : b) n += isalpha(c) != 0;
  if (n > 32) return false;
  Pos q(f); Color us = q.p.side_to_move();
  return !(q.p.attackers_to(q.p.square<KING>(~us)) & q.p.pieces(us));
}

std::string san(const std::string &f, Move m) {
  Pos q(f); Position &p = q.p; std::string s;
  Square a = from_sq(m), b = to_sq(m); PieceType pt = type_of(p.piece_on(a));
  if (type_of(m) == CASTLING) s = b > a ? "O-O" : "O-O-O";
  else {
    if (pt == PAWN) { if (p.capture(m)) s += char('a' + file_of(a)); }
    else {
      s += " PNBRQK"[pt];
      bool other = false, sameF = false, sameR = false;
      for (const auto &e : MoveList<LEGAL>(p)) {
        Move o = e; if (o == m || to_sq(o) != b || type_of(o) == CASTLING || type_of(p.piece_on(from_sq(o))) != pt) continue;
        other = true; sameF |= file_of(from_sq(o)) == file_of(a); sameR |= rank_of(from_sq(o)) == rank_of(a);
      }
      if (other) { if (!sameF || sameR) s += char('a' + file_of(a)); if (sameF) s += char('1' + rank_of(a)); }
    }
    if (p.capture(m)) s += 'x';
    s += UCI::square(b);
    if (type_of(m) == PROMOTION) { s += '='; s += " PNBRQK"[promotion_type(m)]; }
  }
  q.push(m);
  if (p.checkers()) s += MoveList<LEGAL>(p).size() ? "+" : "#";
  return s;
}

// most material the side to move can win by one capture
int loot(Position &p) {
  int best = 0;
  for (const auto &m : MoveList<LEGAL>(p)) if (p.capture(m) && type_of(m) == NORMAL) {
    int lo = 0; for (int t : {100, 400, 700, 1200, 2400}) if (p.see_ge(m, Value(t))) lo = t;
    best = std::max(best, lo);
  }
  return best;
}
bool sacrifice(const std::string &f, Move m) {
  Pos q(f); int got = type_of(m) == NORMAL && q.p.capture(m) ? int(PieceValue[MG][q.p.piece_on(to_sq(m))]) : 0;
  if (type_of(m) != NORMAL) return false;
  int before = 0;
  if (!q.p.checkers()) {
    std::istringstream s(f); std::string a, b, c; s >> a >> b >> c;
    Pos o(a + (b == "w" ? " b " : " w ") + c + " - 0 1"); before = loot(o.p);
  }
  q.push(m); int after = loot(q.p);
  return after - got >= 400 && after - before - got >= 400;
}

std::string grade(const std::string &f, Move m, double win, const Analysis &a, int legal, int recapSq) {
  if (legal == 1) return "forced";
  const Line &top = a.lines[0]; double loss = std::max(0., top.win - win);
  bool isTop = top.uci == UCI::move(m, false);
  // a slower mate or a lesser win is still fine, but giving up a mate is not "best"
  if (loss <= 2 && win >= 50 && (a.lines.size() < 2 || a.lines[1].win < 97) && sacrifice(f, m)) return "brilliant";
  if (isTop && a.lines.size() > 1 && top.win - a.lines[1].win >= 12) {
    Pos q(f); bool loose = q.p.capture(m) && q.p.see_ge(m, Value(100));
    if (!loose && int(to_sq(m)) != recapSq) return "great";
  }
  if (isTop || (loss <= .25 && top.mate <= 0)) return "best";
  if (loss <= 2) return "excellent";
  if (loss <= 5) return "good";
  if (loss >= 10 && top.win >= 75 && win >= 40) return "miss";
  if (loss <= 10) return "inaccuracy";
  return loss <= 20 ? "mistake" : "blunder";
}

using RootLines = std::vector<Search::RootMove>;
RootLines search(const std::string &f, int ms, int depth, int count, Move only = MOVE_NONE) {
  auto *old = std::cout.rdbuf(&nullbuf);
  Options["MultiPV"] = std::to_string(count);
  StateListPtr states(new std::deque<StateInfo>(1));
  Position p; p.set(f, false, &states->back(), Threads.main());
  Search::LimitsType lim; lim.startTime = now(); lim.movetime = ms; lim.depth = depth; if (only) lim.searchmoves.push_back(only);
  Threads.start_thinking(p, states, lim, false);
  Threads.main()->wait_for_search_finished();
  std::cout.rdbuf(old);
  RootLines rm(Threads.main()->rootMoves.begin(), Threads.main()->rootMoves.end());
  if (int(rm.size()) > count) rm.erase(rm.begin() + count, rm.end());
  return rm;
}
Line toLine(const Search::RootMove &r) {
  Line l; Value v = r.score != -VALUE_INFINITE ? r.score : r.previousScore;
  if (v == -VALUE_INFINITE) return l;
  l.uci = UCI::move(r.pv[0], false);
  if (std::abs(v) >= VALUE_MATE - MAX_PLY) { l.mate = (v > 0 ? VALUE_MATE - v + 1 : -VALUE_MATE - v) / 2; l.win = v > 0 ? 100 : 0; l.cp = v > 0 ? 10000 : -10000; }
  else { l.cp = v * 100 / PawnValueEg; l.win = winChance(l.cp); }
  return l;
}

// the strong engine if it's there, else the one in here
RootLines think(const std::string &f, int ms, int depth, int count, int &reached, Move only = MOVE_NONE, const external::Settle *settle = nullptr) {
  external::Result r;
  if (external::search(f, ms, depth, count, only ? UCI::move(only, false) : "", 0, r, settle)) {
    RootLines rm; reached = r.depth;
    for (auto &l : r.lines) {
      Pos q(f); std::vector<Move> pv; for (std::string u : l.pv) { Move m = UCI::to_move(q.p, u); if (!m) break; pv.push_back(m); q.push(m); }
      if (pv.empty()) continue;
      bool twice = false; for (auto &o : rm) twice |= o.pv[0] == pv[0]; if (twice) continue;
      Search::RootMove m(pv[0]); m.pv = pv;
      m.score = l.mate > 0 ? VALUE_MATE - 2 * l.mate + 1 : l.mate < 0 ? -VALUE_MATE - 2 * l.mate : Value(std::max(-14000, std::min(14000, l.cp)) * int(PawnValueEg) / 100);
      rm.push_back(m);
    }
    if (!rm.empty()) return rm;
  }
  auto rm = search(f, settle ? settle->soft : ms, depth, count, only); reached = Threads.main()->completedDepth; return rm;
}

const int SLIP_TOP = 1350;
double slipOverride = -1;
double slips(int rating) {
  if (slipOverride >= 0) return slipOverride;
  static const double t[][2] = {{1350, 0}, {1182, .1}, {1003, .2}, {734, .35}, {571, .5}, {323, .7}, {171, .85}, {44, 1}};     // measured, 80 games a step
  for (int i = 1; i < 8; i++) if (rating >= t[i][0]) return t[i][1] + (rating - t[i][0]) / (t[i - 1][0] - t[i][0]) * (t[i - 1][1] - t[i][1]);
  return 1;
}
std::mt19937 dice{std::random_device{}()};
// what a player of this strength might play. stockfish can hold itself back to 1320. below that, a share of the moves
// are picked on a one-move look with plenty of noise. Tests/tune_elo.cpp measured how much noise makes which rating
Move human(const std::string &f, int rating, int ms) {
  if (rating >= 1320 && external::running()) {
    // it picks its move at one depth, set by the rating. searching on after that changes nothing (stockfish's search.h, Skill)
    int shown = std::min(3190, rating); double e = (shown - 1320) / 1870., level = std::max(0., std::min(19., ((37.2473 * e - 40.8525) * e + 22.2943) * e - .311438));
    external::Result r; if (external::search(f, std::max(50, ms), 1 + int(level), 1, "", shown, r) && !r.best.empty()) { Pos q(f); if (Move m = UCI::to_move(q.p, r.best)) return m; }
  }
  double slip = rating >= SLIP_TOP ? 0 : slips(rating);
  if (std::uniform_real_distribution<>(0, 1)(dice) < slip) {
    auto all = search(f, 0, 1, 250); double top = toLine(all[0]).cp; std::vector<double> w; for (auto &r : all) w.push_back(std::exp(-std::min(2000., top - toLine(r).cp) / 400));
    return all[std::discrete_distribution<size_t>(w.begin(), w.end())(dice)].pv[0];
  }
  Options["UCI_LimitStrength"] = std::string("true"); Options["UCI_Elo"] = std::to_string(std::max(1350, std::min(2850, rating)));
  auto r = search(f, rating > 1400 ? std::max(50, ms) : 0, rating > 1400 ? 0 : 3, 1); Options["UCI_LimitStrength"] = std::string("false"); return r[0].pv[0];
}

// a trap: a reply that looks good, because it takes something that seems free or tops a quick glance, but loses the thread
bool tricky(const std::string &f, Move m) {
  Pos q(f); q.push(m); if (MoveList<LEGAL>(q.p).size() < 2) return false;
  std::string g = q.p.fen();
  TT.clear();                       // a glance must not remember what the deep search found
  auto glance = search(g, 0, 1, 250); auto real = search(g, 0, 11, 1);
  Move good = real[0].pv[0]; Line t = toLine(real[0]); int plain = 0; std::vector<Move> bait;
  for (auto &r : glance) if (r.pv[0] == good) plain = toLine(r).cp;
  if (glance[0].pv[0] != good && toLine(glance[0]).cp - plain >= 80) bait.push_back(glance[0].pv[0]);
  for (auto &r : glance) { Move c = r.pv[0]; if (c != good && type_of(c) == NORMAL && q.p.capture(c) && toLine(r).cp >= plain - 30 && bait.size() < 3) bait.push_back(c); }
  for (Move c : bait) { Line b = toLine(search(g, 0, 11, 1, c)[0]); if (t.win - b.win >= 18 && t.cp - b.cp >= 150) return true; }
  return false;
}

// the asked-for grade, else the closest one there is
int choose(const Analysis &a, bool &exact) {
  exact = true; if (want.empty() || want == "best" || a.lines.empty()) return 0;
  static const std::map<std::string, std::vector<std::string>> near = {
    {"brilliant", {"great", "tricky", "best"}}, {"great", {"brilliant", "best"}}, {"tricky", {"brilliant", "great", "best"}},
    {"good", {"excellent", "inaccuracy", "best"}}, {"mistake", {"miss", "inaccuracy", "blunder", "good"}}, {"blunder", {"miss", "mistake", "inaccuracy", "good"}}};
  auto find = [&](const std::string &g) { for (size_t i = 0; i < a.lines.size(); i++) if (a.lines[i].grade == g) return int(i); return -1; };
  int i = want == "blunder" && a.lines.back().grade == "blunder" ? int(a.lines.size()) - 1 : find(want);
  if (i >= 0) return i;
  exact = false; auto n = near.find(want);
  if (n != near.end()) for (auto &g : n->second) if ((i = find(g)) >= 0) return i;
  return 0;
}
// puzzles have one answer. a hint only decides between moves that are as good
int solution(const Analysis &a, const std::vector<Move> &moves) {
  if (a.lines.empty()) return 0;
  const Line &top = a.lines[0]; Pos q(fen);
  auto equal = [&](const Line &l) { return top.mate > 0 ? l.mate > 0 && l.mate <= std::max(top.mate, goal.mate) : top.win - l.win <= 2; };
  for (size_t i = 0; i < a.lines.size(); i++) if (goal.sacrifice && equal(a.lines[i]) && a.lines[i].grade == "brilliant") return int(i);
  for (size_t i = 0; i < a.lines.size(); i++) if (goal.piece && equal(a.lines[i]) && " PNBRQK"[type_of(q.p.piece_on(from_sq(moves[i])))] == goal.piece) return int(i);
  return 0;
}

Goal readGoal(const std::string &raw) {
  Goal g; std::string t, low; for (char c : raw) t += c == '\r' || c == '"' || c == '\\' ? ' ' : c;
  for (char c : t) low += c == '\n' ? ' ' : char(tolower((unsigned char)c));
  std::vector<std::pair<size_t, size_t>> hits; std::smatch m;
  auto look = [&](const char *re) { if (!std::regex_search(low, m, std::regex(re))) return false; hits.push_back({m.position(0), m.position(0) + m.length(0)}); return true; };
  if (look("\\b(white|black) t[o0] (move|play)") || look("\\b(white|black)'?s (turn|move)\\b")) g.side = m[1].str()[0];
  else if (look("\\b(best|move|moves|line|win|mate|checkmate|playing|play|solve)\\b[^.!?]{0,24}\\b(for|as|with) (white|black)\\b")) g.side = m[3].str()[0];
  if (look("mate in (\\d|one|two|three|four|five)\\b")) {
    std::string n = m[1]; const char *w[] = {"", "one", "two", "three", "four", "five"};
    g.mate = isdigit(n[0]) ? n[0] - '0' : 0; for (int i = 1; i < 6; i++) if (n == w[i]) g.mate = i;
    if (g.mate) g.name = "mate in " + std::to_string(g.mate);
  } else if (look("(find|deliver|force|for|is a|the) (the |a )?(check)?mate\\b")) { g.mate = 9; g.name = "checkmate"; }
  else if (look("\\bwin(ning)? (the |a |some |their )?(material|queen|rook|bishop|knight|piece|pawn|exchange)\\b")) g.name = "win " + (m[2].str() == "some " ? "" : m[2].str()) + m[3].str();
  else if (look("\\b(save the game|equality|equal|hold the draw|find a draw)\\b")) g.name = "hold on";
  if (look("\\bsacrific")) g.sacrifice = true;
  if (look("\\b(use|move|bring|play|with|activate) (your|the) (queen|rook|bishop|knight|king|pawn)\\b")) { std::string n = m[3]; g.piece = n == "knight" ? 'N' : char(toupper(n[0])); }
  // quote the lines it came from, as they stand on screen
  std::sort(hits.begin(), hits.end()); size_t end = 0;
  for (auto &h : hits) {
    size_t a = t.rfind('\n', h.first), b = t.find('\n', h.second); a = a == std::string::npos ? 0 : a + 1; if (b == std::string::npos) b = t.size();
    if (b <= end) continue; if (a < end) a = end;
    std::string q = t.substr(a, b - a); for (char &c : q) if ((unsigned char)c < 32) c = ' ';
    while (!q.empty() && q[0] == ' ') q.erase(0, 1);
    if (g.quote.size() + q.size() > 160) break;
    g.quote += (g.quote.empty() ? "" : " ") + q; end = b;
  }
  return g;
}

std::string place(const std::array<char, 64> &c, bool wb) {
  std::string s;
  for (int r = 0; r < 8; r++) {
    int e = 0;
    for (int f = 0; f < 8; f++) {
      int i = r * 8 + f; char p = c[wb ? i : 63 - i];
      if (p == '.') { e++; continue; }
      if (e) { s += char('0' + e); e = 0; }
      s += p;
    }
    if (e) s += char('0' + e);
    if (r < 7) s += '/';
  }
  return s;
}
std::string expand(const std::string &b) { std::string s; for (char c : b) { if (isdigit(c)) s += std::string(c - '0', '.'); else if (c != '/') s += c; } return s; }

std::string rights(const std::string &b) {
  std::string e = expand(b), s;
  if (e[60] == 'K') { if (e[63] == 'R') s += 'K'; if (e[56] == 'R') s += 'Q'; }
  if (e[4] == 'k') { if (e[7] == 'r') s += 'k'; if (e[0] == 'r') s += 'q'; }
  return s.empty() ? "-" : s;
}
bool guessWhiteBottom(const std::array<char, 64> &c) {
  double w = 0, b = 0, nw = 0, nb = 0;
  for (int i = 0; i < 64; i++) {
    double k = tolower(c[i]) == 'p' ? 2 : tolower(c[i]) == 'k' ? 1.5 : .3;
    if (isupper(c[i])) { w += k * (i / 8); nw += k; } else if (islower(c[i])) { b += k * (i / 8); nb += k; }
  }
  return !nw || !nb || w / nw >= b / nb;
}
int capSquare(const std::string &f, Move m) { Pos q(f); return q.p.capture(m) ? int(to_sq(m)) : -1; }

// want may hold '?' where something covers a piece
bool fits(const std::string &want, const std::string &f) {
  std::string a = expand(want), b = expand(field(f, 0));
  for (size_t i = 0; i < 64; i++) if (a[i] != b[i] && (a[i] != '?' || b[i] == '.')) return false;
  return true;
}
// the new placement may be one or two moves on from the last one
bool follow(const std::string &from, const std::string &want, bool two = true) {
  if (from.empty()) return false;
  Pos q(from); std::vector<Move> one; int hits = 0; Played l; std::string to;
  for (const auto &e : MoveList<LEGAL>(q.p)) one.push_back(e);
  for (Move m : one) {
    q.push(m);
    if (fits(want, q.p.fen()) && !hits++) { l = {from, UCI::move(m, false), san(from, m), capSquare(from, m)}; to = q.p.fen(); }
    q.p.undo_move(m); q.st.pop_back();
  }
  if (!hits && two) for (Move m : one) {
    q.push(m); std::string mid = q.p.fen();
    for (const auto &e : MoveList<LEGAL>(q.p)) {
      Move n = e; q.push(n);
      if (fits(want, q.p.fen()) && !hits++) { l = {mid, UCI::move(n, false), san(mid, n), capSquare(mid, n)}; to = q.p.fen(); }
      q.p.undo_move(n); q.st.pop_back();
    }
    q.p.undo_move(m); q.st.pop_back();
    if (hits && want.find('?') == std::string::npos) break;
  }
  if (!hits || (hits > 1 && want.find('?') != std::string::npos)) return false;
  last = l; fen = to; return true;
}
// how long to keep believing the last position when no move explains what's on screen. 0: it really is another position
double patience(const std::string &want, const vision::Reading &r) {
  std::string a = expand(want), b = expand(field(fen, 0)); int gone = 0, added = 0, odd = 0;
  for (int i = 0; i < 64; i++) if (a[i] != b[i]) { if (a[i] == '.') gone++; else if (a[i] == '?') odd++; else added++; }
  if (!added && !odd) return gone == 1 ? 60 : 15;        // a piece in the hand, or a popup over part of the board
  if (added > 2 || (added && gone > 3)) return 0;          // whole new pieces about: another puzzle, another game
  if (odd > 2) return 5;
  if (odd) return 3;
  if (gone + added > 3) return 0;
  int lit = 0, empty = 0; for (int i = 0; i < 64; i++) if (r.lit[i]) { lit++; empty += r.cells[i] == '.'; }
  return lit == 2 && empty == 1 && !odd && gone < 2 ? .5 : 4;   // hovering over a square it can't go to, unless the highlight says it was played
}

void fresh(const std::string &want, const vision::Reading &r) {
  last = {}; char turn = whiteBottom ? 'w' : 'b';
  if (r.start) turn = 'w';
  else if (!puzzle) {                            // two lit squares, one empty: whoever stands on the other just moved
    int lit = 0, empty = 0; char on = 0;
    for (int i = 0; i < 64; i++) if (r.lit[i]) { lit++; if (r.cells[i] == '.') empty++; else on = r.cells[i]; }
    if (lit == 2 && empty == 1) turn = isupper(on) ? 'b' : 'w';
  }
  for (char t : {turn, turn == 'w' ? 'b' : 'w'}) {
    std::string f = want + ' ' + t + ' ' + rights(want) + " - 0 1";
    if (legalFen(f)) { fen = f; return; }
  }
  fen.clear();
}
char *out(const std::ostringstream &s) { return strdup(s.str().c_str()); }

std::string state(const char *status, const vision::Reading *r) {
  std::ostringstream s;
  s << "{\"status\":\"" << status << "\",\"fen\":\"" << fen << "\",\"whiteBottom\":" << (whiteBottom ? "true" : "false")
    << ",\"mine\":" << (!fen.empty() && (field(fen, 1) == "w") == whiteBottom ? "true" : "false")
    << ",\"learned\":" << (r && r->learned ? "true" : "false") << ",\"unknown\":" << (r ? r->unknown : 0) << ",\"covered\":" << (r ? r->covered : 0)
    << ",\"lastMove\":\"" << last.uci << "\"";
  if (r && r->board.ok) s << ",\"board\":[" << r->board.x << "," << r->board.y << "," << r->board.size << "]";
  s << "}";
  return s.str();
}
}  // namespace

extern "C" {
void ps_init(const char *path) {
  if (!ready) {
    auto *old = std::cout.rdbuf(&nullbuf);
    UCI::init(Options); PSQT::init(); Bitboards::init(); Position::init(); Bitbases::init(); Endgames::init();
    Options["Threads"] = std::string("2");   // starts the pool, which the hash table needs
    Options["Hash"] = std::string("32"); Search::clear();
    std::cout.rdbuf(old); ready = true;
  }
  reader.load(path ? path : ""); fen.clear(); pending.clear(); last = {}; cache.clear();
}

void ps_set_desktop(int on) { reader.anywhere = on; }

char *ps_frame(const uint8_t *px, int w, int h, int stride) {
  vision::Reading r = reader.read({px, w, h, stride});
  if (!r.board.ok || r.pieces < 2) { pending.clear(); return strdup(state("noboard", &r).c_str()); }
  bool tracking = !fen.empty() && !r.start;
  auto settle = [&] { r.cells = r.filled; r.unknown = int(std::count(r.cells.begin(), r.cells.end(), '?')); };      // no game to check against: fill in what the rules settle
  if (!tracking) settle();
  if (r.unknown && !tracking) { pending.clear(); return strdup(state(r.unknown > 2 ? "unknown" : "moving", &r).c_str()); }
  std::string seen(r.cells.begin(), r.cells.end());
  if (seen != pending) { pending = seen; pendingCount = 1; }
  else pendingCount++;
  numbered = r.whiteBottom >= 0;
  if (tracking && numbered && bool(r.whiteBottom) != whiteBottom && pendingCount > 2 && !r.unknown) { tracking = false; fen.clear(); }     // turned round
  std::string want = place(r.cells, whiteBottom);
  if (!fen.empty() && fits(want, fen)) { odd.clear(); return strdup(state("same", &r).c_str()); }
  if (pendingCount < 2 && !r.learned) return strdup(state("moving", &r).c_str());
  if (tracking) {
    std::string back = last.from, swapped = field(fen, 0) + (field(fen, 1) == "w" ? " b " : " w ") + rights(field(fen, 0)) + " - 0 1";
    if (!back.empty() && fits(want, back)) { fen = back; last = {}; odd.clear(); return strdup(state("new", &r).c_str()); }     // put back where it came from
    std::string was = fen; Played before = last;
    if (follow(fen, want, false) || follow(back, want, false) || (last.from.empty() && legalFen(swapped) && follow(swapped, want, false)) || follow(fen, want)) {
      // sites light up a move once it's played. until then the piece is only being held over the square
      int sq = (last.uci[2] - 'a') + 8 * ('8' - last.uci[3]); if (!whiteBottom) sq = 63 - sq;
      bool any = false; for (bool l : r.lit) any |= l;
      auto t = std::chrono::steady_clock::now(); if (odd != want) { odd = want; oddSince = t; }
      if (any && !r.lit[sq] && std::chrono::duration<double>(t - oddSince).count() < 1.5) { fen = was; last = before; return strdup(state("held", &r).c_str()); }
      odd.clear(); return strdup(state("new", &r).c_str()); }
    double wait = patience(want, r); auto t = std::chrono::steady_clock::now();
    if (odd.empty()) oddSince = t; odd = want;       // any run of looks that make no sense counts, not only identical ones
    if (std::chrono::duration<double>(t - oddSince).count() < wait) return strdup(state("held", &r).c_str());
    if (settle(), r.unknown) { fen.clear(); return strdup(state(r.unknown > 2 ? "unknown" : "moving", &r).c_str()); }
  }
  odd.clear();
  // a puzzle puts the solver at the bottom, and says which side that is. halfway through a game the board doesn't turn round
  if (r.start) whiteBottom = r.startWhiteBottom;
  else if (numbered) whiteBottom = r.whiteBottom;
  else if (puzzle && goal.side) whiteBottom = goal.side == 'w';
  else {
    int apart = 0; std::string a = expand(want), b = fen.empty() ? "" : expand(field(fen, 0)); if (!b.empty()) for (int i = 0; i < 64; i++) apart += a[i] != b[i];
    if (b.empty() || apart > 12) whiteBottom = guessWhiteBottom(r.cells);
  }
  want = place(r.cells, whiteBottom);
  if (!fen.empty() && field(fen, 0) == want) return strdup(state("same", &r).c_str());
  if (r.start) cache.clear();
  fresh(want, r);
  return strdup(state(!fen.empty() ? "new" : "moving", &r).c_str());      // named the pieces, but no position looks like that
}

char *ps_state(void) { return strdup(state("same", nullptr).c_str()); }

char *ps_analyze(int ms) {
  std::ostringstream s;
  if (fen.empty()) return strdup("{\"lines\":[]}");
  Pos root(fen); int legal = int(MoveList<LEGAL>(root.p).size());
  Analysis a; std::string pv; int pick = 0; bool exact = true;
  if (legal) {
    // anything but the best move means every legal move needs a grade
    bool mine = (field(fen, 1) == "w") == whiteBottom, all = mine && !puzzle && !want.empty() && want != "best";
    int count = std::min(legal, puzzle ? (goal.sacrifice || goal.piece ? 3 : 2) : all ? 250 : bullet ? 2 : 3), reached = 0;
    int whole = ms;
    if (!puzzle && !all && !bullet) ms = std::max(std::min(ms, 150), ms * 3 / 10);     // longer finds no better moves in a game (Tests/tools/game_speed.cpp). a puzzle can need it
    if (!mine) ms = std::min(ms, puzzle || bullet ? 40 : 100);          // the bot may answer any moment
    external::Settle settle; settle.soft = all ? ms * 3 / 5 : ms; settle.mate = mine ? goal.mate : 0; settle.game = !puzzle; settle.all = all;
    // a search ends when the answer is clear. only a puzzle that promises a mate may go on past its time, until it's found
    auto rm = think(fen, legal == 1 ? 50 : settle.mate ? ms * 3 : settle.soft, 0, count, reached, MOVE_NONE, legal == 1 ? nullptr : &settle);
    if (puzzle && settle.mate && legal > 1 && !external::running()) {     // the built-in engine has no such search
      int m = toLine(rm[0]).mate;
      if (m < 1 || m > goal.mate) { auto again = think(fen, ms * 3, 0, 1, reached); int k = toLine(again[0]).mate; if (k > 0 && (m < 1 || k < m)) rm = again; }
    }
    a.depth = reached;
    std::vector<Move> moves;
    for (auto &r : rm) { Line l = toLine(r); if (l.uci.empty()) continue; l.san = san(fen, r.pv[0]); a.lines.push_back(l); moves.push_back(r.pv[0]); }
    int budget = !mine ? 0 : all ? 8 : 2;
    for (size_t i = 0; i < a.lines.size(); i++) {
      std::string g = grade(fen, moves[i], a.lines[i].win, a, legal, last.capSq);
      if (!want.empty() && !bullet && !puzzle && g != "forced" && g != "brilliant" && g != "great" && a.lines[0].win - a.lines[i].win <= 5 && budget-- > 0 && tricky(fen, moves[i])) g = "tricky";
      a.lines[i].grade = g;
    }
    if (puzzle) pick = solution(a, moves); else pick = choose(a, exact);
    if (elo && !puzzle && !all && mine && legal > 1) {
      if (weak.size() > 200) weak.clear();
      std::string key = fen + " " + std::to_string(elo); if (!weak.count(key)) weak[key] = UCI::move(human(fen, elo, whole / 2), false);
      pick = -1; for (size_t i = 0; i < a.lines.size(); i++) if (a.lines[i].uci == weak[key]) pick = int(i);
      if (pick < 0) {
        Pos q(fen); std::string u = weak[key]; Move m = UCI::to_move(q.p, u); auto one = think(fen, std::max(40, ms / 8), 0, 1, reached, m); Line l = toLine(one[0]); l.win = std::min(l.win, a.lines[0].win); l.san = san(fen, m); l.grade = grade(fen, m, l.win, a, legal, last.capSq);
        a.lines.push_back(l); moves.push_back(m); rm.push_back(one[0]); pick = int(a.lines.size()) - 1;
      }
    }
    if (!want.empty() || puzzle) { Pos q(fen); std::string f = fen; int n = 0; for (auto &r : rm) if (r.pv[0] == moves[pick]) for (Move m : r.pv) { if (n++ == 9) break; pv += (n > 1 ? " " : "") + san(f, m); q.push(m); f = q.p.fen(); } }
  }
  if (cache.size() > 64) cache.clear();
  cache[fen] = a;

  std::string playedGrade;
  auto it = cache.find(last.from);
  if (!last.from.empty() && it != cache.end() && !it->second.lines.empty()) {
    Pos q(last.from); std::string u = last.uci; Move m = UCI::to_move(q.p, u);
    double win = legal ? 100 - (a.lines.empty() ? 50 : a.lines[0].win) : (root.p.checkers() ? 100 : 50);
    for (auto &l : it->second.lines) if (l.uci == last.uci) win = l.win;
    if (m) playedGrade = grade(last.from, m, win, it->second, int(MoveList<LEGAL>(q.p).size()), -1);
  }
  bool white = field(fen, 1) == "w";
  s << "{\"fen\":\"" << fen << "\",\"mine\":" << (white == whiteBottom ? "true" : "false") << ",\"depth\":" << a.depth
    << ",\"over\":\"" << (legal ? "" : root.p.checkers() ? "checkmate" : "stalemate") << "\",\"played\":\"" << last.san
    << "\",\"playedGrade\":\"" << playedGrade << "\",\"pick\":" << pick << ",\"exact\":" << (exact ? "true" : "false") << ",\"pv\":\"" << pv << "\",\"lines\":[";
  for (size_t i = 0; i < a.lines.size(); i++) {
    auto &l = a.lines[i]; if (i) s << ',';
    s << "{\"uci\":\"" << l.uci << "\",\"san\":\"" << l.san << "\",\"grade\":\"" << l.grade << "\",\"cp\":" << l.cp << ",\"mate\":" << l.mate << "}";
  }
  s << "]}";
  return out(s);
}
void ps_set_mode(const char *w, int p) { want = w ? w : ""; puzzle = p; if (!p) goal = {}; }
char *ps_puzzle(const char *t) {
  goal = readGoal(t ? t : ""); std::ostringstream s;
  if (puzzle && goal.side && !fen.empty() && last.uci.empty()) {      // not followed from an earlier move yet, so the text decides
    if (!numbered && whiteBottom != (goal.side == 'w')) ps_flip();
    if (!fen.empty() && field(fen, 1)[0] != goal.side) ps_swap_turn();
  }
  s << "{\"side\":\"" << (goal.side == 'w' ? "white" : goal.side == 'b' ? "black" : "") << "\",\"goal\":\"" << goal.name << "\",\"hint\":\""
    << (goal.sacrifice ? "sacrifice" : goal.piece ? std::string(1, goal.piece) : "") << "\",\"quote\":\"" << goal.quote << "\"}";
  return out(s);
}
void ps_flip(void) {
  whiteBottom = !whiteBottom; last = {}; if (fen.empty()) return;
  std::string e = expand(field(fen, 0)); std::array<char, 64> c; for (int i = 0; i < 64; i++) c[i] = e[63 - i];
  std::string b = place(c, true), f = b + (whiteBottom ? " w " : " b ") + rights(b) + " - 0 1"; fen = legalFen(f) ? f : "";
}
void ps_swap_turn(void) {
  if (fen.empty()) return; last = {};
  std::string b = field(fen, 0), f = b + (field(fen, 1) == "w" ? " b " : " w ") + rights(b) + " - 0 1"; if (legalFen(f)) fen = f;
}
void ps_lost(void) { fen.clear(); odd.clear(); pending.clear(); last = {}; }
void ps_set_bullet(int on) { bullet = on; }
void ps_set_elo(int e) { elo = e >= 100 && e < 3200 ? e : 0; }
int ps_engine(const char *path) { external::stop(); return *path && external::start(path); }
const char *ps_engine_name(void) { static std::string n; n = external::running() ? external::name() : "built-in stockfish 11"; return n.c_str(); }
void ps_forget_pieces(void) { reader.forget(); }
int ps_piece_sets(void) { return int(reader.sets()); }
void ps_free(char *s) { free(s); }
}
