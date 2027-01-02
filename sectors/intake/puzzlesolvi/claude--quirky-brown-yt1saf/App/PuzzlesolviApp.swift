import SwiftUI

@main
struct PuzzlesolviApp: App {
    @StateObject private var solver = Solver()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            HomeView().environmentObject(solver).preferredColorScheme(.dark)
                .onChange(of: phase, initial: true) { _, now in if now == .active { solver.becameActive() } }
        }
    }
}
