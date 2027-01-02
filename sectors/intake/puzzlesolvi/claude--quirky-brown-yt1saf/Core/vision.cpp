#include "vision.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace vision {
extern const unsigned char kSeed[];
extern const unsigned int kSeedLen;

namespace {
struct RGB { float r, g, b; };
float lum(const RGB &c) { return .299f * c.r + .587f * c.g + .114f * c.b; }
float dist(const RGB &a, const RGB &b) {
  float x = a.r - b.r, y = a.g - b.g, z = a.b - b.b;
  return std::sqrt(x * x + y * y + z * z);
}
RGB at(const Image &im, float x, float y) {
  int xi = std::clamp(int(x), 0, im.w - 1), yi = std::clamp(int(y), 0, im.h - 1);
  const uint8_t *p = im.px + yi * im.stride + xi * 4;
  return {float(p[0]), float(p[1]), float(p[2])};
}
float median(std::vector<float> &v) {
  std::nth_element(v.begin(), v.begin() + v.size() / 2, v.end());
  return v[v.size() / 2];
}

// share of near-corner samples that fit a two-tone checkerboard
float score(const Image &im, float x, float y, float size, float inset, bool quick) {
  float s = size / 8;
  std::vector<float> v[2];
  v[0].reserve(128); v[1].reserve(128);
  for (int r = 0; r < 8; r++)
    for (int c = 0; c < 8; c++) {
      auto add = [&](float fx, float fy) { v[(r + c) & 1].push_back(lum(at(im, x + (c + fx) * s, y + (r + fy) * s))); };
      add(1 - inset, inset);
      add(inset, 1 - inset);
      if (!quick) { add(inset, inset); add(1 - inset, 1 - inset); }
    }
  std::vector<float> a = v[0], b = v[1];
  float ma = median(a), mb = median(b), d = ma - mb;   // a8 / h1 corners are always light
  if (d < 14) return 0;
  float tol = std::max(8.f, d * .3f);
  int ok = 0;
  for (float q : v[0]) ok += std::fabs(q - ma) < tol;
  for (float q : v[1]) ok += std::fabs(q - mb) < tol;
  return float(ok) / float(v[0].size() + v[1].size());
}
float fine(const Image &im, float x, float y, float size) {
  return score(im, x, y, size, .04f, false) + score(im, x, y, size, .1f, false);
}

// corner cells hold printed coordinates, so they never count
bool corner(int r, int c) {
  int a = std::min(r, N - 1 - r), b = std::min(c, N - 1 - c);
  return a < 5 && b < 4;
}

// arrows people and coaches draw: strong orange, red, green or blue, whatever lies under them
bool painted(const RGB &p) {
  float hi = std::max({p.r, p.g, p.b}), lo = std::min({p.r, p.g, p.b}); if (hi - lo < 100) return false;
  static const RGB ink[] = {{255, 170, 0}, {248, 85, 63}, {159, 207, 63}, {72, 193, 249}};
  auto flat = [](const RGB &c) { float m = (c.r + c.g + c.b) / 3; RGB d{c.r - m, c.g - m, c.b - m}; float n = std::sqrt(d.r * d.r + d.g * d.g + d.b * d.b) + 1e-3f; return RGB{d.r / n, d.g / n, d.b / n}; };
  RGB a = flat(p); for (auto &c : ink) { RGB q = flat(c); if (a.r * q.r + a.g * q.g + a.b * q.b > .95f) return true; }
  return false;
}
// how this screen shows the board: its contrast (dim, washed out) and how rough the squares are (wood, marble)
struct Light { float contrast = 1, rough = 0; bool arrows = false; RGB white{255, 255, 255};       // night light turns white orange, which is no arrow
  bool paint(const RGB &p) const { return painted({std::min(255.f, p.r * 255 / white.r), std::min(255.f, p.g * 255 / white.g), std::min(255.f, p.b * 255 / white.b)}); } };
Light lightOf(const Image &im, const Board &b) {
  std::vector<float> l, e, ch[3]; float s = b.size / 8;
  for (int i = 0; i < 160; i++) for (int j = 0; j < 160; j++) { RGB p = at(im, b.x + (j + .5f) * b.size / 160, b.y + (i + .5f) * b.size / 160); l.push_back(lum(p)); ch[0].push_back(p.r); ch[1].push_back(p.g); ch[2].push_back(p.b); }
  std::sort(l.begin(), l.end()); Light o; o.contrast = std::clamp((l[l.size() * 99 / 100] - l[l.size() / 100]) / 165, .3f, 1.f);
  for (int i = 0; i < 64; i++) {
    float x = b.x + i % 8 * s, y = b.y + i / 8 * s; RGB m = at(im, x + .05f * s, y + .5f * s);
    for (float q : {.3f, .4f, .6f, .7f}) { e.push_back(dist(at(im, x + .05f * s, y + q * s), m)); e.push_back(dist(at(im, x + q * s, y + .05f * s), m)); }
  }
  float w[3]; for (int c = 0; c < 3; c++) { auto n = ch[c].begin() + ch[c].size() * 98 / 100; std::nth_element(ch[c].begin(), n, ch[c].end()); w[c] = std::max(40.f, *n); }
  o.white = {w[0], w[1], w[2]};
  o.rough = median(e); return o;
}

Feature feature(const Image &im, const Board &b, int row, int col, RGB &bg, const Light &light) {
  float low = std::max(14 * light.contrast, light.rough * 2.2f), wide = 26 * light.contrast;
  float s = b.size / 8, x0 = b.x + col * s, y0 = b.y + row * s;
  // own background: the most agreed-on of the edge samples, so highlights don't matter
  RGB e[8]; int n = 0;
  for (float q : {.05f, .95f})
    for (float p : {.05f, .95f}) { e[n++] = at(im, x0 + p * s, y0 + q * s); }
  for (float q : {.3f, .7f}) { e[n++] = at(im, x0 + .04f * s, y0 + q * s); e[n++] = at(im, x0 + .96f * s, y0 + q * s); }
  float best = 1e9;
  for (int i = 0; i < 8; i++) {
    float t = 0;
    for (int j = 0; j < 8; j++) t += std::min(60.f, dist(e[i], e[j]));
    if (t < best) { best = t; bg = e[i]; }
  }
  Feature f; float fill = 0; int cells = 0; bool plain = !light.paint(bg);
  float mm[N * N], ll[N * N]; bool outside = false;
  // three looks a cell each way. what an outline closes in belongs to the piece, even where it has the colour of the square
  constexpr int F = N * 3; static thread_local float ink[F * F], tone[F * F]; static thread_local uint8_t over[F * F], met[F * F]; static const float sub[3] = {.17f, .5f, .83f};
  for (int r = 0; r < F; r++)
    for (int c = 0; c < F; c++) {
      RGB p = at(im, x0 + s * (.05f + .9f * (c / 3 + sub[c % 3]) / N), y0 + s * (.05f + .9f * (r / 3 + sub[r % 3]) / N)); int i = r * F + c;
      ink[i] = std::clamp((dist(p, bg) - low) / wide, 0.f, 1.f); tone[i] = lum(p); met[i] = 0; over[i] = light.arrows && plain && ink[i] > 0 && light.paint(p); if (over[i]) ink[i] = 0;
    }
  std::vector<int> part;
  for (int i = 0; i < F * F; i++) if (!met[i] && ink[i] < .3f) {
    part.assign(1, i); met[i] = 1; int top = F, bottom = 0, left = F, right = 0;
    for (size_t k = 0; k < part.size(); k++) {
      int r = part[k] / F, c = part[k] % F; top = std::min(top, r); bottom = std::max(bottom, r); left = std::min(left, c); right = std::max(right, c);
      auto go = [&](int y, int x) { int q = y * F + x; if (y >= 0 && x >= 0 && y < F && x < F && !met[q] && ink[q] < .3f) { met[q] = 1; part.push_back(q); } };
      go(r - 1, c); go(r + 1, c); go(r, c - 1); go(r, c + 1);
    }
    bool open = top < 2 || left < 2 || bottom > F - 3 || right > F - 3 || (bottom - top > F * .7f && right - left > F * .7f);       // the square itself, also inside a ring or a frame
    if (!open && part.size() > 8) for (int q : part) if (!over[q]) ink[q] = 1;
  }
  for (int r = 0; r < N; r++)
    for (int c = 0; c < N; c++) {
      float m = 0, l = 0; int k = 0, hid = 0;
      for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) { int q = (r * 3 + y) * F + c * 3 + x; if (over[q]) hid++; else { m += ink[q]; l += tone[q]; k++; } }
      if (hid > 1) { f.hide[r * N + c] = 1; m = l = 0; } else { m /= k; l /= k; }
      if (corner(r, c)) m = 0; else { fill += m; cells++; }
      mm[r * N + c] = m; ll[r * N + c] = l;
      if (m > .35f && std::max(std::abs(2 * r - N + 1), std::abs(2 * c - N + 1)) > N * .5f) outside = true;
    }
  // thin outlines land differently at every board size, so compare soft shapes
  for (int r = 0; r < N; r++)
    for (int c = 0; c < N; c++) {
      float m = 0, l = 0, w = 0;
      for (int y = std::max(0, r - 1); y <= std::min(N - 1, r + 1); y++)
        for (int x = std::max(0, c - 1); x <= std::min(N - 1, c + 1); x++) { if (f.hide[y * N + x]) continue; float k = (y == r ? 2 : 1) * (x == c ? 2 : 1), q = mm[y * N + x]; m += k * q; l += k * q * ll[y * N + x]; w += k; }
      f.mask[r * N + c] = uint8_t(w > 0 ? m / w * 255 : 0); f.lum[r * N + c] = m > 0 ? uint8_t(l / m) : 0;
    }
  f.under = lum(bg);
  f.fill = outside ? fill / cells : 0;     // a legal-move dot never leaves the middle
  return f;
}

float compare(const Feature &a, const Feature &b) {
  float best = 9;
  for (int dy = -1; dy <= 1; dy++)
    for (int dx = -1; dx <= 1; dx++) {
      float num = 0, den = 1;
      for (int r = 1; r < N - 1; r++)
        for (int c = 1; c < N - 1; c++) {
          int i = r * N + c, j = (r + dy) * N + c + dx; if (a.hide[i]) continue;
          float p = a.mask[i] / 255.f, q = b.mask[j] / 255.f;
          num += std::fabs(p - q) + std::min(p, q) * std::min(1.f, std::fabs(float(a.lum[i]) - b.lum[j]) / 110.f);
          den += std::max(p, q);
        }
      best = std::min(best, num / den);
    }
  return best;
}
// the darkest and lightest ink there is, to put a dim or washed out screen on the scale of a known set
std::pair<float, float> inkRange(const std::vector<const Feature *> &v) {
  std::vector<float> l; for (auto *f : v) for (int i = 0; i < N * N; i++) if (f->mask[i] > 190) l.push_back(f->lum[i]);
  if (l.size() < 40) return {0, 255};
  std::sort(l.begin(), l.end()); return {l[l.size() / 25], l[l.size() - 1 - l.size() / 25]};
}
float inkLum(const Feature &f) {
  float a = 0, b = 1e-3f;
  for (int i = 0; i < N * N; i++) { a += f.mask[i] * float(f.lum[i]); b += f.mask[i]; }
  return a / b;
}
const char *kBack = "rnbqkbnr";

// every place and size on a big screen. each level halves the picture, so boards are always 160 to 320 px in the search
std::vector<Board> sweep(const Image &im) {
  int w = im.w, h = im.h; float scale = 1;
  std::vector<uint8_t> g(size_t(w) * h);
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
    const uint8_t *p = im.px + size_t(y) * im.stride + x * 4; g[size_t(y) * w + x] = uint8_t((p[0] * 77 + p[1] * 150 + p[2] * 29) >> 8);
  }
  std::vector<std::pair<float, Board>> all;      // the best look at each separate place
  for (;;) {
    for (float S = scale == 1 ? 200.f : 160.f; S < 326 && S <= std::min(w, h); S *= 1.015f) {
      // pairs of neighbours, light then dark, spread over the board. nearly every place fails in the first few
      static const int at[14][2] = {{0,0},{7,7},{3,3},{0,6},{6,0},{4,2},{2,4},{7,1},{1,7},{5,5},{2,0},{4,6},{1,3},{6,4}};
      int off[14][4]; float s = S / 8;
      for (int i = 0; i < 14; i++) {
        int r = at[i][0], c = at[i][1], d = c == 7 ? -1 : 1;
        auto o = [&](float cc, float rr) { return int(rr * s) * w + int(cc * s); };
        off[i][0] = o(c + .91f, r + .09f); off[i][1] = o(c + d + .91f, r + .09f);
        off[i][2] = o(c + .09f, r + .91f); off[i][3] = o(c + d + .09f, r + .91f);
      }
      int step = std::max(1, int(S * .011f));
      for (int y = 0; y + S < h; y += step) for (int x = 0; x + S < w; x += step) {
        const uint8_t *p = g.data() + size_t(y) * w + x; int bad = 0;
        for (int i = 0; i < 14 && bad < 6; i++) bad += (p[off[i][0]] - p[off[i][1]] < 12) + (p[off[i][2]] - p[off[i][3]] < 12);
        if (bad >= 6) continue;
        float q = score(im, x * scale, y * scale, S * scale, .09f, true);
        if (q > .74f) q += .1f * score(im, x * scale, y * scale, S * scale, .04f, false);
        if (q <= .74f) continue;
        Board t{x * scale, y * scale, S * scale, true}; bool near = false;
        for (auto &o : all) {
          const Board &u = o.second; float a = std::max(0.f, std::min(t.x + t.size, u.x + u.size) - std::max(t.x, u.x)) * std::max(0.f, std::min(t.y + t.size, u.y + u.size) - std::max(t.y, u.y));
          if (a > .5f * std::max(t.size * t.size, u.size * u.size)) { near = true; if (q > o.first) o = {q, t}; break; }
        }
        if (!near) all.push_back({q, t});
      }
    }
    if (std::min(w, h) < 326) break;
    int W = w / 2, H = h / 2; std::vector<uint8_t> n(size_t(W) * H);
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      const uint8_t *p = g.data() + size_t(2 * y) * w + 2 * x; n[size_t(y) * W + x] = uint8_t((p[0] + p[1] + p[w] + p[w + 1]) / 4);
    }
    g.swap(n); w = W; h = H; scale *= 2;
  }
  std::sort(all.begin(), all.end(), [](auto &a, auto &b) { return a.first > b.first; });
  std::vector<Board> out; for (auto &a : all) if (out.size() < 12) out.push_back(a.second);
  return out;
}
// sit exactly on the lines between the squares. corners alone leave a few pixels of doubt
void snap(const Image &im, Board &b) {
  float s = b.size / 8, reach = std::max(2.f, s * .06f), at0[2], step[2];
  for (int axis = 0; axis < 2; axis++) {
    float o = axis ? b.y : b.x, other = axis ? b.x : b.y; double n = 0, k1 = 0, k2 = 0, p1 = 0, kp = 0;
    for (int k = 1; k < 8; k++) {
      std::vector<float> found;
      for (int q = 0; q < 8; q++) for (float in : {.07f, .13f, .87f, .93f}) {
        float line = o + k * s, along = other + (q + in) * s, best = 9; int where = 0; float sign = ((k + q) & 1) ? 1 : -1;
        for (int d = -int(reach) - 1; d <= int(reach) + 1; d++) {
          auto l = [&](float t) { return lum(axis ? at(im, along, std::floor(line) + t) : at(im, std::floor(line) + t, along)); };
          float jump = sign * (l(d - 1) - l(d)) ; if (jump > best) { best = jump; where = d; }
        }
        if (best > 9) found.push_back(std::floor(line) + where);
      }
      if (found.size() < 8) continue;
      float m = median(found); int agree = 0; for (float v : found) agree += std::fabs(v - m) < 1.1f; if (agree * 10 < int(found.size()) * 6) continue;
      n++; k1 += k; k2 += k * k; p1 += m; kp += k * m;
    }
    double det = n * k2 - k1 * k1; if (n < 4 || det < 1) return;
    step[axis] = float((n * kp - k1 * p1) / det); at0[axis] = float((p1 - step[axis] * k1) / n);
  }
  if (std::fabs(step[0] - step[1]) > s * .02f || std::fabs(step[0] - s) > s * .03f || std::fabs(at0[0] - b.x) > s * .12f || std::fabs(at0[1] - b.y) > s * .12f) return;
  b.x = at0[0]; b.y = at0[1]; b.size = (step[0] + step[1]) * 4;
}
}  // namespace

static Board refine(const Image &im, Board best) {
  float W = float(im.w), f = fine(im, best.x, best.y, best.size);
  for (float step : {std::max(3.f, best.size / 200), 1.5f, .75f, .5f})
    for (int pass = 0; pass < 4; pass++) {
      Board from = best; bool moved = false;
      for (int dx = -1; dx <= 1; dx++) for (int dy = -1; dy <= 1; dy++) for (int ds = -1; ds <= 1; ds++) {
        Board t = {from.x + dx * step, from.y + dy * step, from.size + ds * step, true};
        if (t.x < -1 || t.y < 0 || t.x + t.size > W + 1 || t.y + t.size > im.h) continue;
        float q = fine(im, t.x, t.y, t.size);
        if (q > f + 1e-4f) { f = q; best = t; moved = true; }
      }
      if (!moved) break;
    }
  // sit in the middle of the plateau
  auto slack = [&](float dx, float dy) { float k = 0; while (k < 8 && fine(im, best.x + dx * (k + .5f), best.y + dy * (k + .5f), best.size) >= f - .02f) k += .5f; return k; };
  best.x += (slack(1, 0) - slack(-1, 0)) / 2;
  best.y += (slack(0, 1) - slack(0, -1)) / 2;
  best.ok = f > 1.5f;
  if (best.ok) snap(im, best);
  return best;
}

Board findBoard(const Image &im, const Board &hint, bool anywhere) {
  if (hint.ok && fine(im, hint.x, hint.y, hint.size) > 1.45f) return hint;
  Board best;
  if (anywhere) {      // previews and finished games are boards too. the one being played is the biggest
    for (auto &c : sweep(im)) { if (best.ok && c.size < best.size) continue; Board t = refine(im, c); if (t.ok && t.size > best.size) best = t; }
    return best;
  }
  float top = .74f, W = float(im.w);
  auto scan = [&](float x, float S) {
    for (float y = 0; y + S <= im.h; y += 3) {
      float q = score(im, x, y, S, .09f, true);
      if (q > top) { top = q; best = {x, y, S, true}; }
    }
  };
  for (float S = W; S >= W * .55f; S -= 5) {
    scan((W - S) / 2, S);
    if (W - S > 8) { scan(0, S); scan(W - S, S); }
  }
  return best.ok ? refine(im, best) : best;
}

// the printed rank numbers: a 1 has far less ink than an 8, wherever the site puts them
static int numbers(const Image &im, const Board &b, const std::array<RGB, 64> &bg) {
  float s = b.size / 8;
  for (float x0 : {.015f, 7.8f}) {
    float ink[8];
    for (int r = 0; r < 8; r++) {
      RGB here = bg[r * 8 + (x0 > 1 ? 7 : 0)], other = bg[r * 8 + (x0 > 1 ? 6 : 1)]; float span = std::max(20.f, std::fabs(lum(here) - lum(other))); ink[r] = 0;
      for (int i = 0; i < 24; i++) for (int j = 0; j < 20; j++) ink[r] += std::min(1.f, std::fabs(lum(at(im, b.x + (x0 + .185f * (j + .5f) / 20) * s, b.y + (r + .015f + .235f * (i + .5f) / 24) * s)) - lum(here)) / span) / 480;
    }
    float least = 9; int k = 0; for (int r = 0; r < 8; r++) if (ink[r] < least) { least = ink[r]; k = r; }
    if (least < .03f || (k != 0 && k != 7)) continue;
    if (ink[7 - k] > least * 1.3f && ink[7 - k] < .7f) return k == 7;
  }
  return -1;
}

Reading Reader::read(const Image &im) {
  Reading out;
  out.cells.fill('.'); out.lit.fill(false);
  last_ = findBoard(im, last_, anywhere);
  // a page can put the board off centre, next to a score bar. looking everywhere is slow, so only now and then
  if (last_.ok || anywhere) misses_ = 0;
  else if (misses_++ % 6 == 0) { last_ = findBoard(im, {}, true); if (last_.size < im.w * .5f) last_.ok = false; }
  out.board = last_;
  if (!last_.ok) return out;

  std::array<Feature, 64> f; std::array<RGB, 64> bg; std::array<bool, 64> full{};
  Light light = lightOf(im, last_);
  // paint on a few squares is an arrow. paint on most pieces is just how the pieces look
  { int on = 0, busy = 0; float s = last_.size / 8;
    for (int i = 0; i < 64; i++) { int n = 0, ink = 0; RGB b = at(im, last_.x + (i % 8 + .05f) * s, last_.y + (i / 8 + .05f) * s); if (light.paint(b)) continue;
      for (int k = 0; k < 144; k++) { RGB p = at(im, last_.x + (i % 8 + (k % 12 + .5f) / 12) * s, last_.y + (i / 8 + (k / 12 + .5f) / 12) * s); n += light.paint(p); ink += dist(p, b) > 40 * light.contrast; }
      on += n > 5; busy += ink > 12; }
    light.arrows = on && on * 5 < busy * 3; }
  for (int i = 0; i < 64; i++) {
    f[i] = feature(im, last_, i / 8, i % 8, bg[i], light);
    full[i] = f[i].fill > .1f;
    out.pieces += full[i];
  }
  std::array<bool, 64> covered{}; std::array<int, 64> dark{};
  // a square whose background is off its tone is a highlight
  for (int tone = 0; tone < 2; tone++) {
    std::vector<float> r, g, b;
    for (int i = 0; i < 64; i++) if (((i / 8 + i % 8) & 1) == tone) { r.push_back(bg[i].r); g.push_back(bg[i].g); b.push_back(bg[i].b); }
    RGB m{median(r), median(g), median(b)};
    for (int i = 0; i < 64; i++) if (((i / 8 + i % 8) & 1) == tone) out.lit[i] = dist(bg[i], m) > 26;
    // black along the edges, where hardly a piece reaches, is a window lying over the squares. what's under it can't be known
    if (lum(m) > 60) for (int i = 0; i < 64; i++) if (((i / 8 + i % 8) & 1) == tone) {
      float s = last_.size / 8, x = last_.x + i % 8 * s, y = last_.y + i / 8 * s; int n = 0;
      for (float q : {.05f, .95f}) for (float p : {.05f, .3f, .7f, .95f}) n += lum(at(im, x + (p < .1f || p > .9f ? p : q) * s, y + (p < .1f || p > .9f ? q : p) * s)) < 24;
      dark[i] = n;
    }
  }
  // a window is bigger than a square, so its rim is only believed next to a square that's half black, or along three squares in a row
  for (int i = 0; i < 64; i++) {
    bool by = false; for (int k = 0; k < 64; k++) by |= dark[k] > 3 && k != i && std::abs(k / 8 - i / 8) < 2 && std::abs(k % 8 - i % 8) < 2;
    for (int d : {1, 8}) for (int a = -2; a < 1; a++) { int n = 0; for (int q = a; q < a + 3; q++) { int k = i + q * d; n += k >= 0 && k < 64 && (d == 8 || k / 8 == i / 8) && dark[k] > 1; } by |= n == 3; }
    covered[i] = by && dark[i] > 1; out.covered += covered[i];
  }

  out.whiteBottom = numbers(im, last_, bg);

  // the opening position is recognisable without knowing any piece, and names all of them
  bool shape = true;
  for (int i = 0; i < 64; i++) shape &= full[i] == (i / 8 < 2 || i / 8 > 5);
  if (shape) {
    float up = 0, down = 0;
    for (int i = 0; i < 16; i++) { up += inkLum(f[i]) / 16; down += inkLum(f[48 + i]) / 16; }
    bool same = std::fabs(up - down) > 25;
    for (int c = 1; c < 8 && same; c++) same = compare(f[8 + c], f[8]) < .38f || compare(f[8 + c], f[9]) < .38f;
    for (int row : {0, 56}) for (int c = 0; c < 3 && same; c++) same = compare(f[row + c], f[row + 7 - c]) < .45f;
    if (same) {
      out.start = true; out.startWhiteBottom = down > up;
      PieceSet set;
      for (int i = 0; i < 64; i++) if (full[i]) {
        int r = i / 8, c = i % 8;
        char p = (r == 1 || r == 6) ? 'p' : kBack[out.startWhiteBottom ? c : 7 - c];
        if ((r > 3) == out.startWhiteBottom) p = char(p - 32);
        out.cells[i] = p; set.push_back({p, f[i]});
      }
      float nearest = 9;
      for (auto &s : sets_) {
        float t = 0;
        for (size_t k = 0; k < set.size(); k++) {
          float d = 9;
          for (auto &q : s) if (q.piece == set[k].piece) d = std::min(d, compare(set[k].f, q.f));
          t += d / set.size();
        }
        nearest = std::min(nearest, t);
      }
      if (nearest > .1f) {
        if (sets_.size() >= builtin_ + 8) sets_.erase(sets_.begin() + builtin_);
        sets_.push_back(set); out.learned = true; save();
      }
      out.filled = out.cells; return out;
    }
  }

  static const char names[] = "kqrbnpKQRBNP";
  using Costs = std::array<std::array<float, 12>, 64>;
  float bestTotal = 1e9; size_t best = 0; Costs cost; std::vector<float> close(sets_.size(), 9e9f); std::array<Feature, 64> seen = f;
  auto match = [&](size_t k) {
    float total = 0; int unknown = 0; std::array<char, 64> cells; cells.fill('.'); Costs c;
    for (int i = 0; i < 64; i++) if (full[i]) {
      c[i].fill(9); for (auto &q : sets_[k]) { float &t = c[i][strchr(names, q.piece) - names]; t = std::min(t, compare(seen[i], q.f)); }
      int p = int(std::min_element(c[i].begin(), c[i].end()) - c[i].begin()); float d = c[i][p];
      float next = 9; for (int q = 0; q < 12; q++) if (q != p) next = std::min(next, c[i][q]);
      bool sure = (d < .6f && next - d > .06f) || (d < .42f && next - d > .015f);      // two pieces fit about as well: that's not reading, that's guessing
      cells[i] = sure ? names[p] : '?'; unknown += !sure; total += std::min(d, 1.f);
    }
    close[k] = std::min(close[k], total);
    if (total < bestTotal) { bestTotal = total; best = k; out.cells = cells; out.unknown = unknown; cost = c; }
  };
  if (used_ < sets_.size()) match(used_);
  if (out.unknown || bestTotal > .15f * out.pieces) for (size_t k = 0; k < sets_.size(); k++) if (k != used_) match(k);
  if (out.unknown || bestTotal > .13f * out.pieces) {      // night light, hdr, a dim screen: same shapes, other brightness
    std::vector<const Feature *> v; for (int i = 0; i < 64; i++) if (full[i]) v.push_back(&f[i]);
    auto a = inkRange(v);
    std::vector<size_t> order(sets_.size()); for (size_t k = 0; k < order.size(); k++) order[k] = k;
    std::sort(order.begin(), order.end(), [&](size_t x, size_t y) { return close[x] < close[y]; }); if (order.size() > 5) order.resize(5);      // brightness hardly changes which shapes fit
    if (a.second - a.first > 25) for (size_t k : order) {
      v.clear(); for (auto &q : sets_[k]) v.push_back(&q.f);
      auto b = inkRange(v); float m = (b.second - b.first) / (a.second - a.first);
      for (int i = 0; i < 64; i++) if (full[i]) for (int n = 0; n < N * N; n++) if (f[i].mask[n]) seen[i].lum[n] = uint8_t(std::clamp(b.first + (f[i].lum[n] - a.first) * m, 0.f, 255.f));
      match(k);
    }
    // then learn how this screen shifts brightness from the clearest pieces, and read again
    for (int pass = 0; pass < 2; pass++) {
      double n = 0, x = 0, y = 0, xx = 0, xy = 0;
      for (int i = 0; i < 64; i++) if (full[i] && out.cells[i] != '?') {
        const Feature *t = nullptr; float d = 9; for (auto &q : sets_[best]) if (q.piece == out.cells[i]) { float c = compare(seen[i], q.f); if (c < d) { d = c; t = &q.f; } }
        if (t) for (int k = 0; k < N * N; k++) if (f[i].mask[k] > 200 && t->mask[k] > 200) { double a = f[i].lum[k], b = t->lum[k]; n++; x += a; y += b; xx += a * a; xy += a * b; }
      }
      double det = n * xx - x * x; if (n < 200 || det < 1) break;
      float m = float((n * xy - x * y) / det), c = float((y - m * x) / n); if (m < .5f || m > 5) break;
      for (int i = 0; i < 64; i++) if (full[i]) for (int k = 0; k < N * N; k++) if (f[i].mask[k]) seen[i].lum[k] = uint8_t(std::clamp(f[i].lum[k] * m + c, 0.f, 255.f));
      match(best);
    }
  }
  used_ = best;
  // on wood or marble a faint patch that looks like no piece at all is only the grain
  if (light.rough > 3 && out.unknown * 6 < out.pieces) for (int i = 0; i < 64; i++) if (out.cells[i] == '?' && f[i].fill < .22f && *std::min_element(cost[i].begin(), cost[i].end()) > .7f) { out.cells[i] = '.'; full[i] = false; out.unknown--; out.pieces--; }
  for (int i = 0; i < 64; i++) if (covered[i] && out.cells[i] != '?') { out.cells[i] = '?'; out.unknown++; }
  out.filled = out.cells;
  if (out.unknown * 2 > out.pieces) return out;
  // a doubtful square only gets a name when the rules of chess leave one: the king that's missing, or no pawn on the last rows
  int kings[2] = {0, 0}; for (char c : out.cells) { kings[0] += c == 'k'; kings[1] += c == 'K'; }
  for (int i = 0; i < 64; i++) if (out.cells[i] == '?' && !covered[i]) {
    auto c = cost[i]; for (int side : {0, 1}) { if (kings[side]) c[side * 6] = 9; if (i < 8 || i > 55) c[side * 6 + 5] = 9; }
    int p = int(std::min_element(c.begin(), c.end()) - c.begin()); float d = c[p]; c[p] = 9;
    float gap = *std::min_element(c.begin(), c.end()) - d; if ((d < .6f && gap > .06f) || (d < .42f && gap > .015f)) out.filled[i] = names[p];
  }
  return out;
}

static std::vector<PieceSet> parse(const unsigned char *d, size_t n, int per) {
  const size_t rec = 1 + 2 * N * N; std::vector<PieceSet> v;
  for (size_t o = 0; o + per * rec <= n; o += per * rec) {
    PieceSet s(per);
    for (int k = 0; k < per; k++) {
      const unsigned char *p = d + o + k * rec;
      s[k].piece = char(p[0]);
      memcpy(s[k].f.mask.data(), p + 1, N * N); memcpy(s[k].f.lum.data(), p + 1 + N * N, N * N);
    }
    v.push_back(s);
  }
  return v;
}
void Reader::load(const std::string &path) {
  path_ = path; sets_ = parse(kSeed, kSeedLen, 24); builtin_ = sets_.size();
  if (FILE *fp = fopen(path.c_str(), "rb")) {
    std::vector<unsigned char> d; unsigned char buf[4096]; size_t n;
    while ((n = fread(buf, 1, sizeof buf, fp)) > 0) d.insert(d.end(), buf, buf + n);
    fclose(fp);
    for (auto &s : parse(d.data(), d.size(), 32)) sets_.push_back(s);
  }
}
void Reader::save() const {
  if (path_.empty()) return;
  FILE *fp = fopen(path_.c_str(), "wb"); if (!fp) return;
  for (size_t i = builtin_; i < sets_.size(); i++) for (auto &s : sets_[i]) {
    fputc(s.piece, fp); fwrite(s.f.mask.data(), 1, N * N, fp); fwrite(s.f.lum.data(), 1, N * N, fp);
  }
  fclose(fp);
}
void Reader::forget() { sets_.resize(builtin_); used_ = 0; save(); }
}
