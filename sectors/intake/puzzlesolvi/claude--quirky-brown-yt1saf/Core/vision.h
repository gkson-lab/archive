#pragma once
#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace vision {

constexpr int N = 20;  // feature grid per square

struct Image { const uint8_t *px; int w, h, stride; };
struct Board { float x = 0, y = 0, size = 0; bool ok = false; };
struct Feature { std::array<uint8_t, N * N> mask, lum; float fill = 0, under = 0; std::array<uint8_t, N * N> hide{}; };      // hide: an arrow lies over it, so it says nothing
struct Sample { char piece; Feature f; };
using PieceSet = std::vector<Sample>;

struct Reading {
  Board board;
  std::array<char, 64> cells;           // as seen, top-left first. '.' empty, '?' unknown
  std::array<char, 64> filled;          // the same, with the '?' the rules of chess leave one answer for filled in
  std::array<bool, 64> lit;             // highlighted (last move) squares
  int unknown = 0, pieces = 0, covered = 0;      // covered: squares under a black window, such as this app's own
  bool start = false, startWhiteBottom = true, learned = false;
  int whiteBottom = -1;                 // from the printed numbers. -1 when there are none to read
};

class Reader {
 public:
  void load(const std::string &path);
  void save() const;
  void forget();
  Reading read(const Image &im);
  size_t sets() const { return sets_.size(); }
  bool anywhere = false;                // a desktop: the board can be any size, any place
  std::vector<PieceSet> &all() { return sets_; }

 private:
  std::string path_;
  std::vector<PieceSet> sets_;          // sets_[0..builtin_) ship with the app
  size_t builtin_ = 0, used_ = 0;      // used_: the set that matched last, tried first
  Board last_; int misses_ = 0;
};

Board findBoard(const Image &im, const Board &hint, bool anywhere = false);
}
