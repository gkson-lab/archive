# builds the core as a command line tool for the tests: make -j4 && python3 Tests/test_core.py
CXX ?= clang++
FLAGS = -std=c++17 -O2 -DNDEBUG -DIS_64BIT -DUSE_PTHREADS -w -pthread -MMD
SRC = $(wildcard Core/*.cpp Core/stockfish/*.cpp Core/stockfish/syzygy/*.cpp Tests/*.cpp)
OBJ = $(SRC:%.cpp=build/%.o)
build/cli: $(OBJ)
	$(CXX) -pthread $^ -o $@
build/%.o: %.cpp
	@mkdir -p $(@D)
	$(CXX) $(FLAGS) -c $< -o $@
-include $(OBJ:.o=.d)

# the windows app, one file: make -j4 windows
WINCXX ?= x86_64-w64-mingw32-g++-posix
WINDRES ?= x86_64-w64-mingw32-windres
WSRC = $(wildcard Core/*.cpp Core/stockfish/*.cpp Core/stockfish/syzygy/*.cpp Windows/*.cpp)
WOBJ = $(WSRC:%.cpp=build/win/%.o)
windows: build/puzzlesolvi.exe build/ocr_check.exe
build/puzzlesolvi.exe: $(WOBJ) build/win/app.res
	$(WINCXX) -static -s -mwindows $^ -o $@ -lgdiplus -lgdi32 -lole32 -luuid -lshell32 -lruntimeobject
build/ocr_check.exe: Windows/test/ocr_check.cpp Windows/ocr.cpp
	$(WINCXX) -g -O2 -w -static $^ -o $@ -lgdiplus -lgdi32 -lole32 -lruntimeobject
build/win/app.res: Windows/app.rc $(wildcard Windows/*.manifest)
	@mkdir -p $(@D)
	$(WINDRES) $< -O coff -o $@
build/win/%.o: %.cpp
	@mkdir -p $(@D)
	$(WINCXX) $(FLAGS) -mpopcnt -DUSE_POPCNT -DUSE_SSE2 -c $< -o $@
-include $(WOBJ:.o=.d)

build/tune_elo build/puzzle_speed build/game_speed: build/%: Tests/tools/%.cpp Core/engine.cpp build/cli
	$(CXX) $(FLAGS) $< $(filter-out build/Tests/%.o build/Core/engine.o,$(OBJ)) -o $@

build/game_speed.exe: Tests/tools/game_speed.cpp Core/engine.cpp build/puzzlesolvi.exe
	$(WINCXX) $(FLAGS) -mpopcnt -DUSE_POPCNT -DUSE_SSE2 $< $(filter-out %/engine.o %/main.o %/ocr.o %/app.o %.res %/app.res.o,$(filter-out build/win/Windows/%,$(WOBJ))) -static -o $@
