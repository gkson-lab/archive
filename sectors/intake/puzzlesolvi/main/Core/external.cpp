#include "external.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <map>
#include <sstream>
#include <thread>
#ifdef _WIN32
#include <windows.h>
#elif defined(__linux__)
#include <csignal>
#include <poll.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace external {
namespace {
std::atomic<bool> alive{false}; std::string called, rest; int setCount = 0, setElo = -1;
using Clock = std::chrono::steady_clock;
#ifdef _WIN32
HANDLE in = nullptr, out = nullptr, process = nullptr, job = nullptr;
bool launch(const std::string &path) {
  SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, TRUE}; HANDLE cr, cw, pr, pw;
  if (!CreatePipe(&cr, &cw, &sa, 0) || !CreatePipe(&pr, &pw, &sa, 1 << 20)) return false;
  SetHandleInformation(cw, HANDLE_FLAG_INHERIT, 0); SetHandleInformation(pr, HANDLE_FLAG_INHERIT, 0);
  STARTUPINFOA si{}; si.cb = sizeof si; si.dwFlags = STARTF_USESTDHANDLES; si.hStdInput = cr; si.hStdOutput = si.hStdError = pw;
  PROCESS_INFORMATION pi{}; std::string cmd = "\"" + path + "\"";
  bool ok = CreateProcessA(path.c_str(), &cmd[0], nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | BELOW_NORMAL_PRIORITY_CLASS, nullptr, nullptr, &si, &pi);
  CloseHandle(cr); CloseHandle(pw); if (!ok) { CloseHandle(cw); CloseHandle(pr); return false; }
  // it goes when the app goes, even after a crash
  job = CreateJobObjectA(nullptr, nullptr); JOBOBJECT_EXTENDED_LIMIT_INFORMATION li{}; li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &li, sizeof li); AssignProcessToJobObject(job, pi.hProcess);
  ResumeThread(pi.hThread); CloseHandle(pi.hThread); process = pi.hProcess; in = cw; out = pr; return true;
}
bool put(const std::string &s) { DWORD n; return WriteFile(in, s.data(), DWORD(s.size()), &n, nullptr) && n == s.size(); }
int get(char *b, int n) {         // 0: nothing yet, -1: gone
  DWORD have = 0, got = 0; if (!PeekNamedPipe(out, nullptr, 0, nullptr, &have, nullptr)) return -1;
  if (!have) { Sleep(1); return 0; }
  return ReadFile(out, b, std::min<DWORD>(have, n), &got, nullptr) ? int(got) : -1;
}
void end() { if (process) TerminateProcess(process, 0); for (HANDLE *h : {&in, &out, &process, &job}) if (*h) { CloseHandle(*h); *h = nullptr; } }
int memoryMb() { MEMORYSTATUSEX m{}; m.dwLength = sizeof m; GlobalMemoryStatusEx(&m); return int(m.ullTotalPhys >> 20); }
#elif defined(__linux__)
int in = -1, out = -1; pid_t pid = 0;
bool launch(const std::string &path) {
  int a[2], b[2]; if (pipe(a) || pipe(b)) return false; signal(SIGPIPE, SIG_IGN);
  if (!(pid = fork())) { dup2(a[0], 0); dup2(b[1], 1); for (int f : {a[0], a[1], b[0], b[1]}) close(f); execl("/bin/sh", "sh", "-c", path.c_str(), nullptr); _exit(1); }
  close(a[0]); close(b[1]); in = a[1]; out = b[0]; return pid > 0;
}
bool put(const std::string &s) { return write(in, s.data(), s.size()) == ssize_t(s.size()); }
int get(char *b, int n) { pollfd p{out, POLLIN, 0}; if (poll(&p, 1, 5) <= 0) return 0; ssize_t k = read(out, b, n); return k > 0 ? int(k) : -1; }
void end() { if (in >= 0) close(in); if (out >= 0) close(out); if (pid > 0) { kill(pid, SIGKILL); waitpid(pid, nullptr, 0); } in = out = -1; pid = 0; }
int memoryMb() { return int(sysconf(_SC_PHYS_PAGES) / 1024 * sysconf(_SC_PAGE_SIZE) / 1024); }
#else
bool launch(const std::string &) { return false; }
bool put(const std::string &) { return false; }
int get(char *, int) { return -1; }
void end() {}
int memoryMb() { return 0; }
#endif
bool line(std::string &l, Clock::time_point until) {
  for (;;) {
    size_t e = rest.find('\n');
    if (e != std::string::npos) { l = rest.substr(0, e); rest.erase(0, e + 1); if (!l.empty() && l.back() == '\r') l.pop_back(); return true; }
    if (Clock::now() > until) return false;
    char b[8192]; int n = get(b, sizeof b); if (n < 0) return false; rest.append(b, n);
  }
}
bool wait(const std::string &word, int ms) {
  auto until = Clock::now() + std::chrono::milliseconds(ms); std::string l;
  while (line(l, until)) { if (l.rfind("id name ", 0) == 0) called = l.substr(8); if (l == word) return true; }
  return false;
}
}  // namespace

bool start(const std::string &path) {
  stop(); rest.clear(); called.clear(); setCount = 0; setElo = -1;
  if (!launch(path)) return false;
  int threads = std::max(1, int(std::thread::hardware_concurrency()) - 2), hash = std::max(64, std::min(2048, memoryMb() / 8));
  bool ok = put("uci\n") && wait("uciok", 15000) && put("setoption name Threads value " + std::to_string(threads) + "\nsetoption name Hash value " + std::to_string(hash) + "\nisready\n") && wait("readyok", 30000);
  if (!ok) end();
  alive = ok; return ok;
}
void stop() { if (alive) end(); alive = false; }
bool running() { return alive; }
const std::string &name() { return called; }

bool search(const std::string &fen, int ms, int depth, int count, const std::string &only, int elo, Result &r, const Settle *settle) {
  if (!alive) return false;
  std::string c;
  if (count != setCount) c += "setoption name MultiPV value " + std::to_string(setCount = count) + "\n";
  if (elo != setElo) c += std::string("setoption name UCI_LimitStrength value ") + (elo ? "true" : "false") + "\n" + (elo ? "setoption name UCI_Elo value " + std::to_string(elo) + "\n" : ""), setElo = elo;
  c += "position fen " + fen + "\ngo" + (depth ? " depth " + std::to_string(depth) : "") + (ms ? " movetime " + std::to_string(ms) : "") + (only.empty() ? "" : " searchmoves " + only) + "\n";
  std::map<int, Line> m; std::string l; auto until = Clock::now() + std::chrono::milliseconds((ms ? ms : 5000) + 5000);
  auto begin = Clock::now(); int steady = 0, lastDepth = 0; bool told = false; std::string first;
  // the answer is in when there's a mate, or when one move has stayed on top and well clear of the rest
  auto settled = [&](int d) {
    double t = std::chrono::duration<double, std::milli>(Clock::now() - begin).count(); const Line &a = m[1];
    auto win = [](const Line &l) { return l.mate ? (l.mate > 0 ? 100. : 0.) : 100 / (1 + std::exp(-.00368 * l.cp)); };
    // in a game, two moves that are as good may swap places without starting the count again
    bool swap = false; if (settle->game) for (auto &x : m) swap |= x.second.pv[0] == first && win(a) - win(x.second) <= 1.5;
    if (a.pv[0] == first || swap) steady++; else steady = 0;
    first = a.pv[0];
    if (settle->all) return t >= settle->soft || (d >= 12 && t >= settle->soft * .1);
    if (a.mate > 0) return !settle->mate || a.mate <= settle->mate || t >= settle->soft;
    if (settle->mate) return false;
    if (t >= settle->soft) return true;
    if (count < 2 || !m.count(2)) return steady >= 8 && t >= settle->soft * .3;
    double gap = win(a) - win(m[2]);
    if (settle->game && ((d >= 13 && steady >= 5 && gap >= 15 && t >= settle->soft * .05) || (d >= 16 && steady >= 4 && t >= settle->soft * .15))) return true;
    return (d >= 14 && steady >= 6 && gap >= 20 && t >= settle->soft * .08) || (d >= 16 && steady >= 8 && gap >= 10 && t >= settle->soft * .25);
  };
  if (put(c)) while (line(l, until)) {
    std::istringstream s(l); std::string w; s >> w;
    if (w == "bestmove") { s >> r.best; for (auto &x : m) r.lines.push_back(x.second); return true; }
    if (w != "info") continue;
    Line v; int k = 1, d = 0; bool scored = false, bound = false;
    while (s >> w) {
      if (w == "string") break; else if (w == "depth") s >> d; else if (w == "multipv") s >> k;
      else if (w == "score") { s >> w; scored = true; (w == "mate") ? s >> v.mate : s >> v.cp; }
      else if (w == "lowerbound" || w == "upperbound") bound = true;
      else if (w == "pv") while (s >> w) v.pv.push_back(w);
    }
    if (scored && !v.pv.empty() && (!bound || !m.count(k))) {
      m[k] = v; r.depth = d;
      if (settle && !settle->all && !told && !bound && k == 1 && v.mate > 0 && (!settle->mate || v.mate <= settle->mate)) { told = true; if (!put("stop\n")) break; }
      else if (settle && !told && k == count && d > lastDepth) { lastDepth = d; if (settled(d)) { told = true; if (!put("stop\n")) break; } }
    }
  }
  stop(); return false;             // it hung or died. the built-in engine takes over
}
}
