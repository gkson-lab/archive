#pragma once
#include <string>
#include <vector>
/// a second, stronger stockfish running as its own program. where there isn't one, the built-in one does the work.
namespace external {
struct Line { int cp = 0, mate = 0; std::vector<std::string> pv; };
struct Result { std::vector<Line> lines; std::string best; int depth = 0; };
bool start(const std::string &path);
void stop();
bool running();
const std::string &name();
/// when an answer counts as found, so a search can end early. soft: the usual time. ms is only used up while a mate that must be there is missing.
/// game: any move as good as the best will do, so close calls don't hold it up. all: every move gets a grade, so depth is what counts.
struct Settle { int soft = 0, mate = 0; bool game = false, all = false; };
/// elo 0 is full strength
bool search(const std::string &fen, int ms, int depth, int count, const std::string &only, int elo, Result &out, const Settle *settle = nullptr);
}
