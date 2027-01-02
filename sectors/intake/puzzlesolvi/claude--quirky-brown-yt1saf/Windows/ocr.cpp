// calls Windows.Media.Ocr directly. mingw has no header for it, so the few interfaces used are declared here,
// ids and order as in the windows sdk (windows.media.ocr.h, windows.graphics.imaging.h, windows.security.cryptography.h).
#define UNICODE
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <inspectable.h>
#include <asyncinfo.h>
#include <roapi.h>
#include <winstring.h>
#include "ocr.h"

// not in an unnamed namespace: the compiler would conclude that nothing implements these, and drop the calls
namespace winrt_abi {
struct Vector : IInspectable { virtual HRESULT STDMETHODCALLTYPE GetAt(UINT32, IInspectable **) = 0; virtual HRESULT STDMETHODCALLTYPE get_Size(UINT32 *) = 0; };
struct Line : IInspectable { virtual HRESULT STDMETHODCALLTYPE get_Words(void **) = 0; virtual HRESULT STDMETHODCALLTYPE get_Text(HSTRING *) = 0; };
struct Result : IInspectable { virtual HRESULT STDMETHODCALLTYPE get_Lines(Vector **) = 0; };
struct Operation : IInspectable { virtual HRESULT STDMETHODCALLTYPE put_Completed(void *) = 0; virtual HRESULT STDMETHODCALLTYPE get_Completed(void **) = 0; virtual HRESULT STDMETHODCALLTYPE GetResults(Result **) = 0; };
struct Engine : IInspectable { virtual HRESULT STDMETHODCALLTYPE RecognizeAsync(IUnknown *, Operation **) = 0; };
struct EngineStatics : IInspectable {
  virtual HRESULT STDMETHODCALLTYPE get_MaxImageDimension(UINT32 *) = 0; virtual HRESULT STDMETHODCALLTYPE get_AvailableRecognizerLanguages(void **) = 0;
  virtual HRESULT STDMETHODCALLTYPE IsLanguageSupported(void *, boolean *) = 0; virtual HRESULT STDMETHODCALLTYPE TryCreateFromLanguage(void *, Engine **) = 0;
  virtual HRESULT STDMETHODCALLTYPE TryCreateFromUserProfileLanguages(Engine **) = 0;
};
struct BitmapStatics : IInspectable {
  virtual HRESULT STDMETHODCALLTYPE Copy(void *, void **) = 0; virtual HRESULT STDMETHODCALLTYPE Convert(void *, int, void **) = 0; virtual HRESULT STDMETHODCALLTYPE ConvertWithAlpha(void *, int, int, void **) = 0;
  virtual HRESULT STDMETHODCALLTYPE CreateCopyFromBuffer(IUnknown *, int, INT32, INT32, IUnknown **) = 0;
};
struct BufferStatics : IInspectable {
  virtual HRESULT STDMETHODCALLTYPE Compare(void *, void *, boolean *) = 0; virtual HRESULT STDMETHODCALLTYPE GenerateRandom(UINT32, void **) = 0; virtual HRESULT STDMETHODCALLTYPE GenerateRandomNumber(UINT32 *) = 0;
  virtual HRESULT STDMETHODCALLTYPE CreateFromByteArray(UINT32, BYTE *, IUnknown **) = 0;
};
}  // namespace winrt_abi
using namespace winrt_abi;

namespace {
const IID kEngine = {0x5bffa85a, 0x3384, 0x3540, {0x99, 0x40, 0x69, 0x91, 0x20, 0xd4, 0x28, 0xa8}};
const IID kBitmap = {0xdf0385db, 0x672f, 0x4a9d, {0x80, 0x6e, 0xc2, 0x44, 0x2f, 0x34, 0x3e, 0x86}};
const IID kBuffer = {0x320b7e22, 0x3cb0, 0x4cdf, {0x86, 0x63, 0x1d, 0x28, 0x91, 0x00, 0x65, 0xeb}};
const IID kAsync = {0x00000036, 0, 0, {0xc0, 0, 0, 0, 0, 0, 0, 0x46}};

template <class T> struct Ref { T *p = nullptr; ~Ref() { if (p) p->Release(); } T **operator&() { return &p; } T *operator->() { return p; } operator bool() const { return p; } };
template <class T> bool factory(const wchar_t *name, const IID &id, Ref<T> &out) {
  HSTRING s; if (FAILED(WindowsCreateString(name, UINT32(wcslen(name)), &s))) return false;
  void *p = nullptr; HRESULT h = RoGetActivationFactory(s, id, &p); WindowsDeleteString(s); out.p = static_cast<T *>(p); return SUCCEEDED(h) && p;
}
Engine *engine() {
  static Engine *e = [] {
    RoInitialize(RO_INIT_MULTITHREADED); Ref<EngineStatics> f; Engine *x = nullptr;
    if (factory(L"Windows.Media.Ocr.OcrEngine", kEngine, f)) f->TryCreateFromUserProfileLanguages(&x);
    return x;
  }();
  return e;
}
}  // namespace

std::string readNote = "not read yet";          // how the last read went, for the bug report
bool canReadText() { return engine() != nullptr; }

std::string readText(const uint8_t *bgra, int w, int h) {
  std::string out; readNote = "no reader"; Engine *e = engine(); if (!e || w < 40 || h < 40) return out;
  readNote = "no bitmap"; Ref<BufferStatics> bufs; Ref<BitmapStatics> maps; Ref<IUnknown> buffer, bitmap; Ref<Operation> op; Ref<IAsyncInfo> info; Ref<Result> result; Ref<Vector> lines; void *raw = nullptr;
  if (!factory(L"Windows.Security.Cryptography.CryptographicBuffer", kBuffer, bufs) || !factory(L"Windows.Graphics.Imaging.SoftwareBitmap", kBitmap, maps)) return out;
  if (FAILED(bufs->CreateFromByteArray(UINT32(w) * h * 4, const_cast<BYTE *>(bgra), &buffer)) || FAILED(maps->CreateCopyFromBuffer(buffer.p, 87 /* bgra8 */, w, h, &bitmap))) return out;
  readNote = "not started";
  if (FAILED(e->RecognizeAsync(bitmap.p, &op)) || FAILED(op->QueryInterface(kAsync, &raw))) return out;
  info.p = static_cast<IAsyncInfo *>(raw);
  AsyncStatus st = AsyncStatus(0);
  for (int i = 0; i < 400 && SUCCEEDED(info->get_Status(&st)) && int(st) == 0; i++) Sleep(10);
  readNote = "ended " + std::to_string(int(st));
  if (int(st) != 1 || FAILED(op->GetResults(&result)) || FAILED(result->get_Lines(&lines))) return out;
  UINT32 n = 0; lines->get_Size(&n); readNote = std::to_string(n) + " lines";
  for (UINT32 i = 0; i < n; i++) {
    Ref<IInspectable> l; HSTRING s = nullptr; if (FAILED(lines->GetAt(i, &l)) || FAILED(static_cast<Line *>(l.p)->get_Text(&s))) continue;
    UINT32 len; const wchar_t *t = WindowsGetStringRawBuffer(s, &len); int k = WideCharToMultiByte(CP_UTF8, 0, t, int(len), nullptr, 0, nullptr, nullptr);
    std::string u(k, 0); WideCharToMultiByte(CP_UTF8, 0, t, int(len), &u[0], k, nullptr, nullptr); out += u + "\n"; WindowsDeleteString(s);
  }
  return out;
}
