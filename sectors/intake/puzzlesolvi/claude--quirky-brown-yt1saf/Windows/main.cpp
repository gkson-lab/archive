// puzzlesolvi for windows. an overlay: an arrow on the game, and a small bar docked to the board that says the move.
#define UNICODE
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <windowsx.h>
#include <objidl.h>
#include <algorithm>
using std::max; using std::min;
#include <gdiplus.h>
#include <shlobj.h>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include "../Core/include/puzzlesolvi.h"
#include "ocr.h"
using namespace Gdiplus;
#ifndef WDA_EXCLUDEFROMCAPTURE
#define WDA_EXCLUDEFROMCAPTURE 0x11
#endif

namespace {
struct Move { std::string uci, san, grade; int cp = 0, mate = 0; };
struct Advice {
  std::string status = "noboard", board, played, playedGrade, over;
  bool whiteBottom = true, mine = false, thinking = false, learned = false;
  std::vector<Move> moves; RECT where{};
  int pick = 0; bool exact = true; std::string pv, goal, hint, quote;
  const Move *move() const { return pick < int(moves.size()) ? &moves[pick] : nullptr; }
};

// the core speaks a small fixed json, so this is all the parsing it needs
std::string text(const std::string &j, const std::string &key) {
  size_t a = j.find("\"" + key + "\":"); if (a == std::string::npos) return "";
  a += key.size() + 3;
  if (j[a] == '"') return j.substr(a + 1, j.find('"', a + 1) - a - 1);
  return j.substr(a, j.find_first_of(",}]", a) - a);
}
bool flag(const std::string &j, const char *k) { return text(j, k) == "true"; }
std::string take(char *c) { std::string s = c ? c : ""; ps_free(c); return s; }

const COLORREF kCanvas = RGB(0x0b, 0x0b, 0x0d);
Color rgb(unsigned h, BYTE a = 255) { return Color(a, h >> 16 & 255, h >> 8 & 255, h & 255); }
const unsigned kText = 0xf3f1ec, kMuted = 0xa6a3ab, kLine = 0x2a2a31, kRaise = 0x1a1a1f, kAccent = 0x8fd3ff, kDark = 0x0b0b0d;
struct Grade { unsigned color; const wchar_t *mark; };
Grade gradeOf(const std::string &g) {      // same names and colours as gk chess
  if (g == "brilliant") return {0x2ad1c9, L"!!"}; if (g == "great") return {0x6ea8ff, L"!"};
  if (g == "best") return {0x8bd35b, L"\u2605"};  if (g == "excellent") return {0x5fc98c, L"\u2713\u2713"};
  if (g == "tricky") return {0xc79bff, L"!?"};
  if (g == "good") return {0xa8c48e, L"\u2713"};  if (g == "forced") return {0xa6a3ab, L"\u2192"};
  if (g == "inaccuracy") return {0xf2c94c, L"?!"}; if (g == "mistake") return {0xf59e4c, L"?"};
  if (g == "miss") return {0xff7aa2, L"\u2715"};  if (g == "blunder") return {0xff5c5c, L"??"};
  return {0xa6a3ab, L"..."};
}
std::wstring wide(const std::string &s) { int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0); std::wstring w(n, 0); MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), &w[0], n); return w; }
std::wstring score(const Move &m) {
  wchar_t b[32];
  if (m.mate) swprintf(b, 32, m.mate > 0 ? L"mate in %d" : L"mated in %d", std::abs(m.mate)); else swprintf(b, 32, L"%+.1f", m.cp / 100.0);
  return b;
}

HWND win, overlay; float dpi = 1;
std::mutex lock; std::condition_variable wake; std::vector<std::function<void()>> todo;
Advice shown; std::atomic<bool> quit{false}, paused{false}, arrow{true}, puzzle{false}, bullet{false}; std::atomic<int> speed{1}, want{0}, elo{3200};          // 3200: everything it has
const int kSpeed[] = {300, 1000, 4000}; const wchar_t *kSpeedName[] = {L"fast", L"normal", L"deep"};
const char *kWant[] = {"best", "brilliant", "great", "tricky", "good", "mistake", "blunder"};
std::wstring settingsFile; bool docked = true, canArrow = true;
std::wstring testOut, logOut; std::atomic<int> tookMs{0}; std::string report = "nothing seen yet"; LARGE_INTEGER grabbed{};

// ---- the solver thread ----
void publish(const Advice &a) { { std::lock_guard<std::mutex> g(lock); shown = a; } PostMessage(win, WM_APP, 0, 0); }

void think(Advice &a) {
  a.thinking = true; publish(a);
  std::string j = take(ps_analyze(bullet ? 80 : kSpeed[speed])), s = take(ps_state()), fen = text(s, "fen");
  a.thinking = false; a.moves.clear();
  a.board = fen.substr(0, fen.find(' ')); a.whiteBottom = flag(s, "whiteBottom"); a.mine = flag(j, "mine");
  a.played = text(j, "played"); a.playedGrade = text(j, "playedGrade"); a.over = text(j, "over");
  size_t p = j.find("\"lines\":[");
  while (p != std::string::npos && (p = j.find("{\"uci\"", p)) != std::string::npos) {
    std::string l = j.substr(p, j.find('}', p) - p + 1);
    a.moves.push_back({text(l, "uci"), text(l, "san"), text(l, "grade"), atoi(text(l, "cp").c_str()), atoi(text(l, "mate").c_str())}); p++;
  }
  a.pick = atoi(text(j, "pick").c_str()); a.exact = flag(j, "exact"); a.pv = text(j, "pv");
  LARGE_INTEGER t, f; QueryPerformanceCounter(&t); QueryPerformanceFrequency(&f); tookMs = int((t.QuadPart - grabbed.QuadPart) * 1000 / f.QuadPart);
  if (!logOut.empty()) if (FILE *o = _wfopen(logOut.c_str(), L"a")) { fprintf(o, "%lu %s %s %s mine %d took %d [%s] [%s] words %s\n", GetTickCount(), a.board.c_str(), a.move() ? a.move()->san.c_str() : "-", a.move() ? a.move()->grade.c_str() : "-", a.mine, tookMs.load(), ps_engine_name(), a.goal.c_str(), readNote.c_str()); fclose(o); }
  publish(a);
}

// the puzzle's own words: what's written beside, above and below the board. true if they changed
bool readPuzzle(Advice &a, const uint32_t *px, int W, int H, int vx, int vy, uint64_t &seen) {
  int S = a.where.right - a.where.left, bx = a.where.left - vx, by = a.where.top - vy; if (S < 100) return false;
  int x0 = max(0, bx - S * 9 / 10), x1 = min(W, bx + S * 19 / 10), y0 = max(0, by - S / 4), y1 = min(H, by + S * 5 / 4), w = x1 - x0, h = y1 - y0;
  std::vector<uint32_t> t(size_t(w) * h); uint64_t sum = 14695981039346656037ull;
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
    int X = x + x0, Y = y + y0; bool board = X >= bx - 2 && X < bx + S + 2 && Y >= by - 2 && Y < by + S + 2;
    uint32_t p = board ? 0 : px[size_t(Y) * W + X]; t[size_t(y) * w + x] = 0xff000000 | (p & 0xff00) | (p >> 16 & 255) | (p & 255) << 16;
    if (!((x | y) & 3)) sum = (sum ^ (p & 0xf0f0f0)) * 1099511628211ull;
  }
  bool same = sum == seen; seen = sum; std::string said;
  if (!same) { said = readText((uint8_t *)t.data(), w, h); if (said.empty()) said = readText((uint8_t *)t.data(), w, h); static int tries = 0; if (!said.empty()) tries = 0; else if (++tries < 4) seen = 0; }          // came back with nothing: try again on the next look
  SecureZeroMemory(t.data(), t.size() * 4);
  if (same || said.empty()) return false;
  std::string j = take(ps_puzzle(said.c_str())), goal = text(j, "goal"), quote = text(j, "quote"), hint = text(j, "hint");
  bool changed = goal != a.goal || quote != a.quote; a.goal = goal; a.quote = quote; a.hint = hint; return changed;
}

void setMode() { ps_set_mode(kWant[want], puzzle); ps_set_bullet(bullet); ps_set_elo(elo); }

// the display windows calls number 1, or the lowest there is. the others are never looked at
RECT displayOne() {
  struct Find { int least = 1 << 30; RECT r{0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)}; } f;
  EnumDisplayMonitors(nullptr, nullptr, [](HMONITOR m, HDC, LPRECT, LPARAM p) -> BOOL {
    MONITORINFOEXW i{}; i.cbSize = sizeof i; auto &f = *(Find *)p; if (!GetMonitorInfoW(m, &i)) return TRUE;
    const wchar_t *d = wcsstr(i.szDevice, L"DISPLAY"); int n = d ? _wtoi(d + 7) : 0; if (n > 0 && n < f.least) { f.least = n; f.r = i.rcMonitor; } return TRUE; }, LPARAM(&f));
  return f.r;
}
bool seesOwnArrow(const Advice &a, const uint32_t *px, int W, int H, int vx, int vy);
void solve() {
  wchar_t dir[MAX_PATH]; SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, dir);
  std::wstring d = std::wstring(dir) + L"\\puzzlesolvi"; CreateDirectoryW(d.c_str(), nullptr);
  wchar_t brief[MAX_PATH]; GetShortPathNameW(d.c_str(), brief, MAX_PATH);          // the core opens files by ansi path
  char path[MAX_PATH]; WideCharToMultiByte(CP_ACP, 0, brief, -1, path, MAX_PATH, nullptr, nullptr);
  ps_init((std::string(path) + "\\pieces2.bin").c_str()); ps_set_desktop(1); setMode();
  wchar_t me[MAX_PATH], small[MAX_PATH]; GetModuleFileNameW(nullptr, me, MAX_PATH); std::wstring strong = std::wstring(me, wcsrchr(me, L'\\') + 1) + L"stockfish.exe";
  if (GetShortPathNameW(strong.c_str(), small, MAX_PATH)) { char e[MAX_PATH]; WideCharToMultiByte(CP_ACP, 0, small, -1, e, MAX_PATH, nullptr, nullptr); std::string path = e; if (!testOut.empty()) ps_engine(e); else std::thread([path] { ps_engine(path.c_str()); }).detach(); }       // the built-in engine answers until it has loaded

  HDC screen = GetDC(nullptr), mem = CreateCompatibleDC(screen); HBITMAP bmp = nullptr; uint32_t *bits = nullptr; int W = 0, H = 0;
  Advice a; int misses = 0; uint64_t words = 0; DWORD lastRead = 0, lastFull = 0; bool wasPuzzle = false, still = false, lost = false, busy = false; uint64_t looked = 0;
  int black = 0;
  while (!quit) {
    std::vector<std::function<void()>> jobs;
    { std::unique_lock<std::mutex> g(lock); wake.wait_for(g, std::chrono::milliseconds(a.board.empty() ? 200 : bullet || busy ? 25 : 60), [] { return quit || !todo.empty(); }); jobs.swap(todo); }
    if (quit) break;
    for (auto &f : jobs) f();
    if (!jobs.empty()) { still = false; if (!a.board.empty()) think(a); }
    if (paused) continue;
    RECT one = displayOne(); int x = one.left, y = one.top, w = one.right - one.left, h = one.bottom - one.top;          // never any other display
    if (w != W || h != H) {
      BITMAPINFO bi{}; bi.bmiHeader = {sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB};
      HBITMAP n = CreateDIBSection(mem, &bi, DIB_RGB_COLORS, (void **)&bits, nullptr, 0); if (!n) continue;
      SelectObject(mem, n); if (bmp) DeleteObject(bmp); bmp = n; W = w; H = h;
    }
    // once the board is found only the board gets looked at, which is much quicker. the rest stays black
    bool full = a.board.empty() || lost || puzzle != wasPuzzle || (puzzle && GetTickCount() - lastFull > 1200); RECT k = {0, 0, w, h};
    if (full) lastFull = GetTickCount(); else k = {max(0L, a.where.left - x - 4), max(0L, a.where.top - y - 4), min(LONG(w), a.where.right - x + 4), min(LONG(h), a.where.bottom - y + 4)};
    if (k.right <= k.left || k.bottom <= k.top) { a = {}; ps_lost(); continue; }
    if (!BitBlt(mem, k.left, k.top, k.right - k.left, k.bottom - k.top, screen, x + k.left, y + k.top, SRCCOPY)) continue;       // screen locked, or a uac prompt
    GdiFlush(); if (!still) QueryPerformanceCounter(&grabbed); uint64_t sum = 14695981039346656037ull;
    for (LONG r = k.top; r < k.bottom; r++) { uint32_t *q = bits + size_t(r) * w; for (LONG c = k.left; c < k.right; c++) { uint32_t p = q[c]; sum = (sum ^ p) * 1099511628211ull; q[c] = (p & 0xff00ff00) | (p >> 16 & 255) | (p & 255) << 16; } }
    auto wipe = [&] { for (LONG r = k.top; r < k.bottom; r++) SecureZeroMemory(bits + size_t(r) * w + k.left, size_t(k.right - k.left) * 4); };
    if (!full && still && sum == looked) { wipe(); continue; }          // nothing changed since the last look
    looked = sum;
    if (canArrow && seesOwnArrow(a, bits, w, h, x, y)) { canArrow = false; wipe(); still = false; a = {}; ps_lost(); publish(a); continue; }
    if (full && a.board.empty()) {          // all one colour, black: windows or a graphics driver is keeping the picture back
      bool dark = true; for (size_t i = 0; dark && i < size_t(w) * h; i += 997) dark = !(bits[i] & 0xffffff);
      if (dark) { wipe(); if (++black == 4) { a.status = "black"; publish(a); } continue; }
      black = 0; if (a.status == "black") { a.status = ""; publish(a); }
    }
    std::string s = take(ps_frame((uint8_t *)bits, w, h, w * 4)), st = text(s, "status"); still = st == "same"; busy = st == "moving" || st == "new"; lost = st != "same" && st != "new";          // anything odd: look at the whole display next time { std::lock_guard<std::mutex> g(lock); report = s; }
    size_t b = s.find("\"board\":["); float bx = 0, by = 0, bs = 0;
    if (b != std::string::npos) sscanf(s.c_str() + b + 9, "%f,%f,%f", &bx, &by, &bs);
    RECT at = {LONG(x + bx), LONG(y + by), LONG(x + bx + bs), LONG(y + by + bs)};
    if (!full && bs > 0 && (at.left - x < k.left || at.top - y < k.top || at.right - x > k.right || at.bottom - y > k.bottom)) {      // the board moved or grew, and only a part of it was in the grab
      wipe(); ps_lost(); a = {}; still = false; publish(a); continue; }
    bool fresh = st == "new", reworded = false;
    if (fresh) a.where = at;
    if (puzzle != wasPuzzle) { wasPuzzle = puzzle; words = 0; a.goal = a.quote = a.hint = ""; }
    if (puzzle && fresh && !full) lastRead = lastFull = 0;         // only the board was in the grab. get the words on the next look
    else if (puzzle && full && (fresh || (st == "same" && GetTickCount() - lastRead > 1200))) { reworded = readPuzzle(a, bits, w, h, x, y, words); lastRead = GetTickCount(); }
    wipe();         // read, so gone. a grab never outlives the read, or touches the disk
    if (flag(s, "learned")) a.learned = true;
    if (st == "new") { misses = 0; a.status = st; think(a); }
    else if (st == "held") misses = 0;                 // a piece in your hand, or a popup. the last move still stands
    else if (st == "same") {
      misses = 0; bool moved = std::abs(at.left - a.where.left) > 1 || std::abs(at.top - a.where.top) > 1 || std::abs(at.right - a.where.right) > 2;
      a.status = st; if (moved) a.where = at;
      if (a.board.empty() || reworded) think(a); else if (moved) publish(a);
    } else if (++misses == (st == "moving" ? 12 : 4) * (bullet ? 5 : 2)) { bool l = a.learned; a = {}; ps_lost(); a.learned = l; a.status = st == "moving" ? "unclear" : st; publish(a); }
  }
  if (bmp) DeleteObject(bmp); DeleteDC(mem); ReleaseDC(nullptr, screen);
}
void ask(std::function<void()> f) { { std::lock_guard<std::mutex> g(lock); todo.push_back(f); } wake.notify_one(); }

// ---- drawing ----
PointF spot(const Advice &a, const char *q) { float f = q[0] - 'a', r = '8' - q[1]; return a.whiteBottom ? PointF(f, r) : PointF(7 - f, 7 - r); }
// is the arrow the app drew itself in the picture? then windows isn't hiding it from us, and it must go
bool seesOwnArrow(const Advice &a, const uint32_t *px, int W, int H, int vx, int vy) {
  const Move *m = a.move(); if (!m || a.board.empty() || !IsWindowVisible(overlay)) return false;
  float s = (a.where.right - a.where.left) / 8.f; PointF p = spot(a, m->uci.c_str()), q = spot(a, m->uci.c_str() + 2); unsigned c = gradeOf(m->grade).color; int hits = 0;
  for (float t : {.1f, .2f, .3f, .4f, .5f}) {
    int X = int(a.where.left - vx + (p.X + .5f + (q.X - p.X) * t) * s), Y = int(a.where.top - vy + (p.Y + .5f + (q.Y - p.Y) * t) * s); if (X < 0 || Y < 0 || X >= W || Y >= H) return false;
    uint32_t k = px[size_t(Y) * W + X]; hits += std::abs(int(k & 255) - int(c >> 16 & 255)) < 32 && std::abs(int(k >> 8 & 255) - int(c >> 8 & 255)) < 32 && std::abs(int(k >> 16 & 255) - int(c & 255)) < 32;
  }
  return hits > 3;
}

void drawArrow(Graphics &g, const Advice &a, const Move &m, float x, float y, float s) {
  PointF p = spot(a, m.uci.c_str()), q = spot(a, m.uci.c_str() + 2);
  p = {x + (p.X + .5f) * s, y + (p.Y + .5f) * s}; q = {x + (q.X + .5f) * s, y + (q.Y + .5f) * s};
  float d = max(1.f, std::hypot(q.X - p.X, q.Y - p.Y)), ux = (q.X - p.X) / d, uy = (q.Y - p.Y) / d, h = s * .42f, t = s * .085f;
  PointF n(q.X - ux * h, q.Y - uy * h);
  auto o = [&](PointF c, float k) { return PointF(c.X - uy * k, c.Y + ux * k); };
  PointF v[7] = {o(p, t), o(n, t), o(n, h * .75f), q, o(n, -h * .75f), o(n, -t), o(p, -t)};
  Pen edge(rgb(kDark), max(2.f, s * .06f)); edge.SetLineJoin(LineJoinRound); SolidBrush fill(rgb(gradeOf(m.grade).color));
  g.DrawPolygon(&edge, v, 7); g.FillPolygon(&fill, v, 7);
}
void label(Graphics &g, const std::wstring &s, float x, float y, float w, float px, unsigned color, bool bold = false, StringAlignment al = StringAlignmentNear, const wchar_t *face = L"Segoe UI", float h = 0) {
  Font f(face, px, bold ? FontStyleBold : FontStyleRegular, UnitPixel); SolidBrush b(rgb(color)); StringFormat sf; sf.SetAlignment(al);
  if (h) sf.SetLineAlignment(StringAlignmentCenter);
  g.DrawString(s.c_str(), -1, &f, RectF(x, y, w, h ? h : px * 4), &sf, &b);
}
void badge(Graphics &g, const std::string &grade, float x, float y, float d) {
  Grade k = gradeOf(grade); SolidBrush b(rgb(k.color)); g.FillEllipse(&b, x, y, d, d);
  label(g, k.mark, x - d, y, d * 3, d * (wcslen(k.mark) > 1 && k.mark[0] == 0x2713 ? .42f : .55f), kDark, true, StringAlignmentCenter, L"Segoe UI Symbol", d);
}

const int kW = 432, kH = 192;                 // client size at 96 dpi
enum Id { None, Speed0, Want0 = 10, Puzzle = 20, Bullet, More, Close, Slider = 30 };
struct Chip { int id; RectF r; const wchar_t *name; bool on, dim; };
std::vector<Chip> chips() {
  std::vector<Chip> v; float x = 12;
  static const wchar_t *names[] = {L"best", L"brilliant", L"great", L"tricky", L"good", L"mistake", L"blunder"}; static const float w[] = {44, 66, 50, 52, 50, 66, 66};
  for (int i = 0; i < 7; i++) { v.push_back({Want0 + i, RectF(x, 80, w[i], 28), names[i], want == i && !puzzle, puzzle || bullet}); x += w[i] + 2.3f; }
  x = 12; for (int i = 0; i < 3; i++) { float n = i == 1 ? 62.f : 50.f; v.push_back({Speed0 + i, RectF(x, 152, n, 28), kSpeedName[i], speed == i && !bullet, bullet}); x += n + 2; }
  v.push_back({Bullet, RectF(kW - 12 - 104 - 62, 152, 58, 28), L"bullet", bullet, false}); v.push_back({Puzzle, RectF(kW - 12 - 104, 152, 104, 28), L"puzzle mode", puzzle, false});
  v.push_back({More, RectF(kW - 72, 8, 30, 28), L"\u2026", false, false}); v.push_back({Close, RectF(kW - 40, 8, 30, 28), L"\u2715", false, false});
  return v;
}
// the rating it plays like
const RectF kTrack(100, 128, 250, 4);
bool eloCounts() { return !puzzle && (want == 0 || bullet); }
int eloAt(float x) { return max(100, min(3200, 100 + int((x - kTrack.X) / kTrack.Width * 31 + .5f) * 100)); }
void pill(Graphics &g, const RectF &r, unsigned color) {
  GraphicsPath p; p.AddArc(r.X, r.Y, r.Height, r.Height, 90, 180); p.AddArc(r.X + r.Width - r.Height, r.Y, r.Height, r.Height, 270, 180); p.CloseFigure(); SolidBrush b(rgb(color)); g.FillPath(&b, &p);
}
std::wstring numbered(const Advice &a) {       // "1. Qb8+ Nxb8 2. Rd8#"
  std::wstring o; int n = 0; size_t i = 0; std::string p = a.pv;
  while (i < p.size() && n < 9) { size_t e = p.find(' ', i); if (e == std::string::npos) e = p.size(); if (n % 2 == 0) o += (n ? L"  " : L"") + std::to_wstring(n / 2 + 1) + L". "; else o += L" "; o += wide(p.substr(i, e - i)); n++; i = e + 1; }
  return o;
}
const wchar_t *pieceName(const std::string &h) { return h == "Q" ? L"queen" : h == "R" ? L"rook" : h == "B" ? L"bishop" : h == "N" ? L"knight" : h == "K" ? L"king" : L"pawn"; }

void paint(Graphics &g, const Advice &a) {
  g.ScaleTransform(dpi, dpi); g.SetSmoothingMode(SmoothingModeAntiAlias); g.SetTextRenderingHint(TextRenderingHintAntiAliasGridFit);
  SolidBrush bg(rgb(kDark)); g.FillRectangle(&bg, 0, 0, kW, kH);
  const Move *m = a.move(); std::wstring head, under;
  if (paused) head = L"paused";
  else if (a.status == "unknown") { head = L"not sure what's there"; under = L"some pieces aren't clear, so no move. start a new game once and i'll learn them, or use the neo pieces."; }
  else if (a.status == "black") { head = L"windows shows me black"; under = L"i can't see display 1 at all. something is blocking screen capture."; }
  else if (a.status == "unclear") { head = L"can't see the whole board"; under = L"one or two pieces aren't clear, so no move. close anything that's over the board."; }
  else if (a.board.empty()) { head = a.thinking ? L"thinking" : L"looking for a board"; if (!a.thinking) under = L"open a chess puzzle or a bot game on display 1."; }
  else if (!a.over.empty()) head = wide(a.over);
  else if (a.thinking) head = a.goal.empty() ? L"thinking" : L"solving: " + wide(a.goal);
  else if (a.mine && m) {
    badge(g, m->grade, 14, 10, 28); label(g, wide(m->san), 50, 8, 130, 24, kText, true, StringAlignmentNear, L"Segoe UI", 32);
    label(g, wide(m->grade) + L", " + score(*m), 176, 8, 180, 14, gradeOf(m->grade).color, false, StringAlignmentNear, L"Segoe UI", 32);
    if (puzzle) {
      under = numbered(a);
      if (!a.quote.empty()) under = L"\u201c" + wide(a.quote) + L"\u201d  " + under;
    } else if (elo < 3200 && eloCounts()) under = L"how a " + std::to_wstring(elo) + (a.pick ? L" might play it. best was " + wide(a.moves[0].san) + L", " + score(a.moves[0]) + L"." : L" might play it. it's also the best move.");
    else if (!a.exact) under = std::wstring(L"no ") + wide(kWant[want]) + L" move here. this is the closest.";
    else if (want) under = L"best was " + wide(a.moves[0].san) + L", " + score(a.moves[0]) + L".";
    else { under = L"then "; int n = 0; for (auto &o : a.moves) if (&o != m && o.grade != "blunder" && o.grade != "miss" && o.grade != "mistake" && n++ < 3) under += (n > 1 ? L", " : L"") + wide(o.san) + L" " + score(o); if (!n) under = L"everything else is worse."; }
  } else if (!a.playedGrade.empty()) {
    badge(g, a.playedGrade, 14, 10, 28); label(g, wide(a.played), 50, 8, 130, 24, kText, true, StringAlignmentNear, L"Segoe UI", 32);
    label(g, L"you played: " + wide(a.playedGrade), 176, 8, 180, 14, gradeOf(a.playedGrade).color, false, StringAlignmentNear, L"Segoe UI", 32); under = L"waiting for the bot.";
  } else { head = L"bot's move"; under = L"wrong? the \u2026 menu can swap sides."; }
  if (!head.empty()) label(g, head, 14, 8, 300, 20, kText, true, StringAlignmentNear, L"Segoe UI", 32);
  { Font f(L"Segoe UI", 13, FontStyleRegular, UnitPixel); SolidBrush b(rgb(kMuted)); StringFormat sf; sf.SetTrimming(StringTrimmingEllipsisWord); g.DrawString(under.c_str(), -1, &f, RectF(12, 41, kW - 24, 36), &sf, &b); }
  { bool on = eloCounts(); float f = (elo - 100) / 3100.f; RectF t = kTrack, d = kTrack; d.Width = max(t.Height, t.Width * f);
    label(g, L"plays like", 18, 114, 80, 13, on ? kText : 0x5a5760, false, StringAlignmentNear, L"Segoe UI", 32); pill(g, t, 0x3a3840); pill(g, d, on ? kAccent : 0x5a5760);
    SolidBrush b(rgb(on ? kText : 0x5a5760)); g.FillEllipse(&b, t.X + t.Width * f - 8, t.Y + 2 - 8, 16.f, 16.f);
    label(g, elo >= 3200 ? L"3200" : std::to_wstring(elo), 366, 114, 60, 13, on ? kText : 0x5a5760, true, StringAlignmentNear, L"Segoe UI", 32); }
  for (auto &c : chips()) {
    if (c.on) pill(g, c.r, c.id >= Want0 && c.id < Puzzle ? gradeOf(kWant[c.id - Want0]).color : kAccent);
    label(g, c.name, c.r.X - 6, c.r.Y, c.r.Width + 12, 13, c.on ? kDark : c.dim ? 0x5a5760 : c.id >= More ? kMuted : kText, c.on, StringAlignmentCenter, c.id >= More ? L"Segoe UI Symbol" : L"Segoe UI", c.r.Height);
  }
}

// sits under the board, else over it, else beside it, until it's dragged somewhere
void dock(const Advice &a) {
  int S = a.where.right - a.where.left; if (!docked || S < 50) return;
  MONITORINFO mi{}; mi.cbSize = sizeof mi; GetMonitorInfoW(MonitorFromRect(&a.where, MONITOR_DEFAULTTONEAREST), &mi); RECT k = mi.rcWork;
  int w = int(kW * dpi), h = int(kH * dpi), gap = int(8 * dpi), x = a.where.left, y = a.where.bottom + gap;
  if (y + h > k.bottom) y = a.where.top - h - gap;
  if (y < k.top) { y = a.where.top; x = a.where.left - w - gap; if (x < k.left) x = a.where.right + gap; if (x + w > k.right) { x = k.right - w; y = k.bottom - h; } }
  x = max(int(k.left), min(x, int(k.right) - w)); SetWindowPos(win, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE);
}

void drawOverlay(const Advice &a) {
  int S = a.where.right - a.where.left; const Move *m = a.move();
  if (!arrow || !canArrow || paused || a.thinking || !a.mine || !m || a.board.empty() || S < 50) { ShowWindow(overlay, SW_HIDE); return; }
  Bitmap b(S, S, PixelFormat32bppPARGB);
  { Graphics g(&b); g.SetSmoothingMode(SmoothingModeAntiAlias); float s = S / 8.f;
    std::vector<const Move *> draw{m}; if (!puzzle && !want) for (auto &o : a.moves) if (&o != m && draw.size() < 2 && (o.grade == "brilliant" || o.grade == "great" || o.grade == "tricky")) draw.push_back(&o);
    for (size_t i = draw.size(); i-- > 0;) {
      drawArrow(g, a, *draw[i], 0, 0, s); PointF q = spot(a, draw[i]->uci.c_str() + 2);
      badge(g, draw[i]->grade, min((q.X + .68f) * s, S - s * .4f), max(0.f, (q.Y - .06f) * s), s * .4f);
    } }
  HBITMAP h; b.GetHBITMAP(Color(0, 0, 0, 0), &h); HDC sc = GetDC(nullptr), dc = CreateCompatibleDC(sc); HGDIOBJ old = SelectObject(dc, h);
  POINT to = {a.where.left, a.where.top}, from = {0, 0}; SIZE z = {S, S}; BLENDFUNCTION f = {AC_SRC_OVER, 0, 235, AC_SRC_ALPHA};
  UpdateLayeredWindow(overlay, sc, &to, &z, dc, &from, 0, &f, ULW_ALPHA); ShowWindow(overlay, SW_SHOWNOACTIVATE);
  SetWindowPos(overlay, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  if (!testOut.empty()) { CLSID png; CLSIDFromString(L"{557cf406-1a04-11d3-9a73-0000f81ef32e}", &png); b.Save((testOut + L".arrow.png").c_str(), &png, nullptr); }
  SelectObject(dc, old); DeleteObject(h); DeleteDC(dc); ReleaseDC(nullptr, sc);
}

// ---- windows ----
void savePicture(const Advice &a) {           // for ci: write what the window shows, and quit
  Bitmap b(int(kW * dpi), int(kH * dpi), PixelFormat32bppARGB); { Graphics g(&b); paint(g, a); }
  CLSID png; CLSIDFromString(L"{557cf406-1a04-11d3-9a73-0000f81ef32e}", &png); b.Save(testOut.c_str(), &png, nullptr);
  FILE *f = _wfopen((testOut + L".txt").c_str(), L"w");
  fprintf(f, "%s %s %s at %ld,%ld,%ld overlay %d\n", a.board.c_str(), a.move() ? a.move()->san.c_str() : "-", a.move() ? a.move()->grade.c_str() : "-", a.where.left, a.where.top, a.where.right - a.where.left, IsWindowVisible(overlay) != 0);
  RECT r; GetWindowRect(win, &r);
  fprintf(f, "bar at %ld,%ld goal [%s] quote [%s] pv [%s] ocr %d (%s) took %d ms engine [%s]\n", r.left, r.top, a.goal.c_str(), a.quote.c_str(), a.pv.c_str(), canReadText(), readNote.c_str(), tookMs.load(), ps_engine_name());
  fclose(f); SetTimer(win, 9, 1500, nullptr);
}
Advice now() { std::lock_guard<std::mutex> g(lock); return shown; }
void refresh() { drawOverlay(now()); InvalidateRect(win, nullptr, FALSE); }
int number(const wchar_t *k, int d) { return int(GetPrivateProfileIntW(L"overlay", k, d, settingsFile.c_str())); }
void remember() {
  auto put = [](const wchar_t *k, int v) { WritePrivateProfileStringW(L"overlay", k, std::to_wstring(v).c_str(), settingsFile.c_str()); };
  if (testOut.empty()) { put(L"speed", speed); put(L"want", want); put(L"puzzle", puzzle); put(L"arrow", arrow); put(L"bullet", bullet); put(L"elo", elo); }
}
int hit(POINT p) { for (auto &c : chips()) if (c.r.Contains(p.x / dpi, p.y / dpi)) return c.id; float x = p.x / dpi, y = p.y / dpi; return y > 114 && y < 146 && x > kTrack.X - 14 && x < kTrack.X + kTrack.Width + 14 ? int(Slider) : int(None); }
void menu() {
  HMENU m = CreatePopupMenu(); UINT no = now().board.empty() ? MF_GRAYED : 0;
  AppendMenuW(m, !canArrow ? MF_GRAYED : arrow ? MF_CHECKED : 0, 1, canArrow ? L"arrow on the game" : L"arrow on the game (needs windows 10 2004)"); AppendMenuW(m, docked ? MF_CHECKED : 0, 2, L"stay next to the board");
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr); AppendMenuW(m, no, 3, L"board is upside down"); AppendMenuW(m, no, 4, L"it's the other side's turn");
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr); HMENU sure = CreatePopupMenu(); AppendMenuW(sure, 0, 5, L"yes, forget them"); AppendMenuW(m, MF_POPUP, UINT_PTR(sure), L"forget learned piece sets"); AppendMenuW(m, 0, 6, L"copy what i see (for a bug report)");
  POINT p = {int((kW - 72) * dpi), int(36 * dpi)}; ClientToScreen(win, &p); SetForegroundWindow(win);
  switch (TrackPopupMenu(m, TPM_RETURNCMD | TPM_NONOTIFY, p.x, p.y, 0, win, nullptr)) {
    case 1: arrow = !arrow; remember(); break; case 2: docked = !docked; dock(now()); break;
    case 3: ask([] { ps_flip(); }); break; case 4: ask([] { ps_swap_turn(); }); break; case 5: ask([] { ps_forget_pieces(); }); break;
    case 6: { std::string t; { std::lock_guard<std::mutex> g(lock); t = report; } t += "\r\nwords " + readNote + std::string(", engine ") + ps_engine_name() + ", screen " + std::to_string(displayOne().right - displayOne().left) + "x" + std::to_string(displayOne().bottom - displayOne().top) + " of " + std::to_string(GetSystemMetrics(SM_CMONITORS)) + (canArrow ? ", arrow hidden" : ", arrow off") + ", scale " + std::to_string(dpi);
      if (OpenClipboard(win)) { EmptyClipboard(); HGLOBAL c = GlobalAlloc(GMEM_MOVEABLE, t.size() + 1); memcpy(GlobalLock(c), t.c_str(), t.size() + 1); GlobalUnlock(c); SetClipboardData(CF_TEXT, c); CloseClipboard(); } break; }
  }
  DestroyMenu(m); refresh();
}
void click(int id) {
  if (id >= Speed0 && id < Speed0 + 3) { speed = id - Speed0; bullet = false; }
  else if (id >= Want0 && id < Want0 + 7) { want = id - Want0; puzzle = bullet = false; }
  else if (id == Puzzle) { puzzle = !puzzle; bullet = false; }
  else if (id == Bullet) { bullet = !bullet; puzzle = false; if (bullet) want = 0; }
  else if (id == More) return menu();
  else if (id == Close) { DestroyWindow(win); return; }
  else return;
  remember(); ask(setMode); refresh();
}
LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
    case WM_APP: { Advice a = now(); drawOverlay(a); dock(a); InvalidateRect(h, nullptr, FALSE);
      if (!testOut.empty() && a.move() && !a.thinking) savePicture(a); return 0; }
    case WM_TIMER: KillTimer(h, w); if (w == 9) DestroyWindow(h); return 0;
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: { PAINTSTRUCT p; HDC d = BeginPaint(h, &p); RECT r; GetClientRect(h, &r); Bitmap b(max(1L, r.right), max(1L, r.bottom));
      { Graphics g(&b); paint(g, now()); } Graphics(d).DrawImage(&b, Rect(0, 0, b.GetWidth(), b.GetHeight()), 0, 0, b.GetWidth(), b.GetHeight(), UnitPixel); EndPaint(h, &p); return 0; }
    case WM_NCHITTEST: { POINT p = {GET_X_LPARAM(l), GET_Y_LPARAM(l)}; ScreenToClient(h, &p); return hit(p) ? HTCLIENT : HTCAPTION; }   // drag it by any empty part
    case WM_NCLBUTTONDBLCLK: return 0;
    case WM_NCRBUTTONUP: case WM_RBUTTONUP: menu(); return 0;
    case WM_EXITSIZEMOVE: docked = false; return 0;
    case WM_LBUTTONDOWN: if (hit({GET_X_LPARAM(l), GET_Y_LPARAM(l)}) == Slider) { SetCapture(h); if (!eloCounts()) { puzzle = false; want = 0; } elo = eloAt(GET_X_LPARAM(l) / dpi); InvalidateRect(h, nullptr, FALSE); } return 0;
    case WM_MOUSEMOVE: if (GetCapture() == h) { elo = eloAt(GET_X_LPARAM(l) / dpi); InvalidateRect(h, nullptr, FALSE); } return 0;
    case WM_LBUTTONUP: if (GetCapture() == h) { ReleaseCapture(); remember(); ask(setMode); refresh(); return 0; } click(hit({GET_X_LPARAM(l), GET_Y_LPARAM(l)})); return 0;
    case WM_MOUSEACTIVATE: return MA_NOACTIVATE;       // the game keeps the keyboard
    case WM_SETCURSOR: SetCursor(LoadCursor(nullptr, LOWORD(l) == HTCLIENT ? IDC_HAND : IDC_SIZEALL)); return TRUE;
    case WM_DPICHANGED: { dpi = HIWORD(w) / 96.f; RECT *r = (RECT *)l; SetWindowPos(h, nullptr, r->left, r->top, int(kW * dpi), int(kH * dpi), SWP_NOZORDER | SWP_NOACTIVATE); return 0; }
    case WM_SIZE: paused = w == SIZE_MINIMIZED; if (overlay) drawOverlay(now()); return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
  }
  return DefWindowProcW(h, m, w, l);
}
}  // namespace

LONG WINAPI crashed(EXCEPTION_POINTERS *e) {
  wchar_t b[200]; swprintf(b, 200, L"puzzlesolvi stopped working. error %08lx at %llx. start it again, and send this text if it keeps happening.", e->ExceptionRecord->ExceptionCode, (unsigned long long)((char *)e->ExceptionRecord->ExceptionAddress - (char *)GetModuleHandleW(nullptr)));
  if (testOut.empty()) MessageBoxW(nullptr, b, L"puzzlesolvi", MB_ICONERROR | MB_TOPMOST); return EXCEPTION_EXECUTE_HANDLER;
}
int WINAPI WinMain(HINSTANCE inst, HINSTANCE, LPSTR, int show) {
  SetUnhandledExceptionFilter(crashed);
  int argc; LPWSTR *argv = CommandLineToArgvW(GetCommandLineW(), &argc); 
  wchar_t dir[MAX_PATH]; SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, dir); std::wstring home = std::wstring(dir) + L"\\puzzlesolvi"; CreateDirectoryW(home.c_str(), nullptr); settingsFile = home + L"\\settings.ini"; DeleteFileW((home + L"\\pieces.bin").c_str());      // pieces learned by older versions, some of them wrong
  speed = max(0, min(2, number(L"speed", 1))); want = max(0, min(6, number(L"want", 0))); puzzle = number(L"puzzle", 0) != 0; arrow = number(L"arrow", 1) != 0; bullet = number(L"bullet", 0) != 0; elo = max(100, min(3200, number(L"elo", 3200)));
  if (argc > 2 && !wcscmp(argv[1], L"--log")) { logOut = argv[2]; puzzle = argc > 3 && _wtoi(argv[3]); }
  if (argc > 2 && !wcscmp(argv[1], L"--picture")) { testOut = argv[2]; want = argc > 3 ? _wtoi(argv[3]) : 0; puzzle = argc > 4 && _wtoi(argv[4]); bullet = argc > 5 && _wtoi(argv[5]); elo = argc > 6 ? _wtoi(argv[6]) : 3200; }     // for ci
  GdiplusStartupInput in; ULONG_PTR token; GdiplusStartup(&token, &in, nullptr);
  WNDCLASSW wc{}; wc.lpfnWndProc = proc; wc.hInstance = inst; wc.hIcon = LoadIcon(inst, MAKEINTRESOURCE(1)); wc.lpszClassName = L"puzzlesolvi"; wc.hbrBackground = CreateSolidBrush(kCanvas); RegisterClassW(&wc);
  WNDCLASSW ov{}; ov.lpfnWndProc = DefWindowProcW; ov.hInstance = inst; ov.lpszClassName = L"puzzlesolvi-arrow"; RegisterClassW(&ov);
  dpi = GetDpiForSystem() / 96.f; int w = int(kW * dpi), h = int(kH * dpi); RECT area; { MONITORINFO mi{}; mi.cbSize = sizeof mi; RECT one = displayOne(); GetMonitorInfoW(MonitorFromRect(&one, MONITOR_DEFAULTTOPRIMARY), &mi); area = mi.rcWork; }
  win = CreateWindowExW(WS_EX_TOPMOST | WS_EX_APPWINDOW, L"puzzlesolvi", L"puzzlesolvi", WS_POPUP | WS_MINIMIZEBOX | WS_SYSMENU, (area.left + area.right - w) / 2, area.bottom - h - 24, w, h, nullptr, nullptr, inst, nullptr);
  overlay = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"puzzlesolvi-arrow", L"", WS_POPUP, 0, 0, 10, 10, nullptr, nullptr, inst, nullptr);
  // the app must not read its own arrow, so both windows stay out of screen captures. where windows can't do that, there's no arrow
  canArrow = SetWindowDisplayAffinity(win, WDA_EXCLUDEFROMCAPTURE) && SetWindowDisplayAffinity(overlay, WDA_EXCLUDEFROMCAPTURE);
  if (HMODULE dwm = LoadLibraryW(L"dwmapi.dll")) if (auto f = (HRESULT(WINAPI *)(HWND, DWORD, LPCVOID, DWORD))(void *)GetProcAddress(dwm, "DwmSetWindowAttribute")) { COLORREF edge = RGB(0x7a, 0x77, 0x82); f(win, 34, &edge, sizeof edge); }
  ShowWindow(win, show); std::thread t(solve);
  MSG m; while (GetMessageW(&m, nullptr, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }
  quit = true; wake.notify_one(); t.join(); GdiplusShutdown(token); ExitProcess(0);
}
