#pragma once
#include <cstdint>
#include <string>
/// windows' own offline text recognition. bgra pixels in, utf-8 lines out. empty if no ocr language is installed.
std::string readText(const uint8_t *bgra, int width, int height);
bool canReadText();
extern std::string readNote;
