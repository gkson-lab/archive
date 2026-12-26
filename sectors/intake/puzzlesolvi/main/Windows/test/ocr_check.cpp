// reads the text in a picture with the app's own reader and prints it
#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#include <cstdio>
#include "../ocr.h"
int main() {
  setvbuf(stdout, nullptr, _IONBF, 0);
  Gdiplus::GdiplusStartupInput in; ULONG_PTR t; Gdiplus::GdiplusStartup(&t, &in, nullptr);
  Gdiplus::Bitmap b(L"screen.png"); Gdiplus::BitmapData d; Gdiplus::Rect r(0, 0, b.GetWidth(), b.GetHeight());
  b.LockBits(&r, Gdiplus::ImageLockModeRead, PixelFormat32bppARGB, &d);
  printf("ocr there: %d\n", canReadText()); printf("%s", readText((const uint8_t *)d.Scan0, d.Width, d.Height).c_str()); return 0;
}
