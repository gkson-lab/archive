#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
/// all calls must come from one serial queue. returned strings are json, free with ps_free.
void ps_init(const char *templates_path);
/// look for the board anywhere on a big screen, not just where a phone puts it.
void ps_set_desktop(int on);
/// one screen frame, rgba8.
char *ps_frame(const uint8_t *rgba, int width, int height, int stride);
/// the current position, same json as ps_frame.
char *ps_state(void);
/// search the current position for `ms` and grade the moves.
char *ps_analyze(int ms);
/// which kind of move to pick: best, brilliant, great, tricky, good, mistake or blunder. adds "pick", "exact" and "pv"
/// to ps_analyze. "" is the plain mode the phone uses. in puzzle mode the pick is always the solution.
void ps_set_mode(const char *want, int puzzle);
/// what the screen says about the puzzle, read by ocr. sets the side, the goal and any hint.
char *ps_puzzle(const char *text);
/// turn the board round when it guessed the wrong side.
void ps_flip(void);
/// swap whose turn it is, when it guessed wrong.
void ps_swap_turn(void);
/// a stronger uci engine to use, as a path to its program. 1 if it started. without one the built-in engine does it all.
int ps_engine(const char *path);
const char *ps_engine_name(void);
/// the board went away. whatever comes next is read from scratch.
void ps_lost(void);
/// quick answers for bullet: fewer lines, no slow grading.
void ps_set_bullet(int on);
/// play like this rating, 100 to 3199. anything else is full strength.
void ps_set_elo(int elo);
void ps_forget_pieces(void);
int ps_piece_sets(void);
void ps_free(char *s);
#ifdef __cplusplus
}
#endif
