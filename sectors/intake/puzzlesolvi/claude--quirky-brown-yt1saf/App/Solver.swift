import ActivityKit
import AVFoundation
import SwiftUI

/// Frames in, advice out. The core (Core/) reads the board and grades moves, this keeps it fed and tells the live activity.
@MainActor
final class Solver: ObservableObject {
    @Published private(set) var advice = Advice()
    @Published private(set) var recording = false
    @Published private(set) var problem: String?
    @Published private(set) var learned = false
    @AppStorage("popOut") var popOut = true
    @AppStorage("thinkMs") var thinkMs = 1000

    private let server = FrameServer()
    private let core = Core()
    private var activity: Activity<MoveAttributes>?
    private var updates: Task<Void, Never>?
    private let stayAwake = StayAwake()

    init() {
        core.onAdvice = { [weak self] a, learned in Task { @MainActor in self?.show(a, learned: learned) } }
        server.onFrame = { [core] in core.take($0) }
        server.onLink = { [weak self] on in Task { @MainActor in self?.linkChanged(on) } }
        core.thinkMs = thinkMs
        server.start()
        // an activity left over from a crash or a force quit has nobody to update it
        Task { for a in Activity<MoveAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) } }
        #if targetEnvironment(simulator)
        Demo.run()
        #endif
    }

    func becameActive() {
        stayAwake.start()
        if recording { startActivity() }
    }
    func setThink(_ ms: Int) { thinkMs = ms; core.thinkMs = ms }
    func flip() { core.run { ps_flip() } }
    func swapTurn() { core.run { ps_swap_turn() } }
    func forgetPieces() { core.run { ps_forget_pieces() }; learned = false }

    private func linkChanged(_ on: Bool) {
        recording = on
        if on { stayAwake.start(); startActivity() } else {
            let a = activity; activity = nil; advice = Advice(); core.reset()
            Task { await a?.end(nil, dismissalPolicy: .immediate) }
        }
    }

    private func startActivity() {
        guard activity == nil else { return }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            problem = "live activities are off. turn them on in settings, puzzlesolvi."; return
        }
        do {
            activity = try Activity.request(attributes: MoveAttributes(), content: .init(state: advice, staleDate: nil))
            problem = nil
        } catch { problem = "couldn't start the live activity. come back to this screen once while recording." }
    }

    private func show(_ a: Advice, learned new: Bool) {
        if new { learned = true }
        guard a != advice else { return }
        let fresh = a.phase == .yours && (advice.phase != .yours || a.board != advice.board)
        advice = a
        guard let activity else { return }
        let alert: AlertConfiguration? = popOut && fresh && a.best != nil
            ? AlertConfiguration(title: "\(a.best!.san)", body: "\(a.best!.grade), \(a.best!.score)", sound: .named("quiet.wav")) : nil
        let before = updates      // keep them in order
        updates = Task { await before?.value; await activity.update(.init(state: a, staleDate: nil), alertConfiguration: alert) }
    }
}

/// Everything that touches the C core, on one queue.
final class Core {
    var onAdvice: ((Advice, Bool) -> Void)?
    var thinkMs = 1000
    private let queue = DispatchQueue(label: "core", qos: .userInitiated)
    private let lock = NSLock()
    private var waiting: Data?
    private var lastFrame: Data?
    private var turn = 0
    private var current = Advice()
    private var misses = 0

    private struct State: Decodable { var status: String, fen: String, whiteBottom: Bool, mine: Bool, learned: Bool }
    private struct Result: Decodable { var mine: Bool, over: String, played: String, playedGrade: String, lines: [Move] }

    init() {
        queue.async {
            let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            ps_init(dir.appendingPathComponent("pieces2.bin").path)
        }
    }

    /// Only the newest frame matters. Older ones that didn't get a turn are dropped.
    func take(_ jpeg: Data) {
        lock.lock(); let idle = waiting == nil; waiting = jpeg; lock.unlock()
        if idle { queue.async { self.step() } }
    }
    func reset() { queue.async { self.current = Advice(); self.lastFrame = nil } }
    func run(_ change: @escaping () -> Void) {
        queue.async { change(); if !self.current.board.isEmpty { self.think(learned: false) } }
    }

    private func step() {
        lock.lock(); let f = waiting; waiting = nil; lock.unlock()
        guard let f else { return }
        lastFrame = f; turn += 1; read(f)
    }

    private func read(_ jpeg: Data) {
        guard let s: State = pixels(jpeg, { px, w, h, stride in decode(ps_frame(px, Int32(w), Int32(h), Int32(stride))) }) else { return }
        switch s.status {
        case "new": misses = 0; think(learned: s.learned)
        case "same", "held":                      // held: a piece in the hand, or something passing over. the advice stands
            misses = 0
            if current.phase == .waiting || current.phase == .unknown { think(learned: s.learned) }
        case "moving": lookAgain()
        default:                                  // a menu or a banner over the board for a moment is not a lost board
            misses += 1
            if misses < 4 { lookAgain() } else if misses == 4 {
                current = Advice(phase: s.status == "unknown" ? .unknown : .waiting); onAdvice?(current, false)
            }
        }
    }

    /// A still screen sends nothing new, but a board has to be seen twice to count.
    private func lookAgain() {
        let mine = turn
        queue.asyncAfter(deadline: .now() + 0.4) {
            guard mine == self.turn, let f = self.lastFrame else { return }
            self.turn += 1; self.read(f)
        }
    }

    private func think(learned: Bool) {
        guard let r: Result = decode(ps_analyze(Int32(thinkMs))), let s: State = decode(ps_state()), !s.fen.isEmpty else { return }
        var a = Advice(phase: !r.over.isEmpty ? .over : r.mine ? .yours : .theirs)
        a.board = String(s.fen.split(separator: " ")[0]); a.whiteBottom = s.whiteBottom
        a.played = r.played; a.playedGrade = r.playedGrade; a.over = r.over
        // the best move first, then anything brilliant or great, then the rest
        if let best = r.lines.first {
            let rest = r.lines.dropFirst(), special = rest.filter { ["brilliant", "great"].contains($0.grade) }
            a.moves = [best] + special + rest.filter { !special.contains($0) }
        }
        current = a; onAdvice?(a, learned)
    }

    private func decode<T: Decodable>(_ c: UnsafeMutablePointer<CChar>?) -> T? {
        guard let c else { return nil }
        defer { ps_free(c) }
        return try? JSONDecoder().decode(T.self, from: Data(bytes: c, count: strlen(c)))
    }

    private func pixels<T>(_ jpeg: Data, _ body: (UnsafePointer<UInt8>, Int, Int, Int) -> T?) -> T? {
        guard let img = UIImage(data: jpeg)?.cgImage else { return nil }
        let w = img.width, h = img.height
        guard h > w, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let d = ctx.data else { return nil }
        return body(d.assumingMemoryBound(to: UInt8.self), w, h, ctx.bytesPerRow)
    }
}

/// iOS suspends an app a few seconds after you leave it. Playing silence keeps the solver running behind the game,
/// mixed so it never interrupts your own audio.
final class StayAwake {
    private var player: AVAudioPlayer?
    private var watch: NSObjectProtocol?
    func start() {
        if watch == nil {
            watch = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
                if n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.ended.rawValue { self?.start() }
            }
        }
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, options: [.mixWithOthers]); try? s.setActive(true)
        if player == nil, let u = Bundle.main.url(forResource: "quiet", withExtension: "wav") {
            player = try? AVAudioPlayer(contentsOf: u); player?.numberOfLoops = -1
        }
        player?.play()
    }
}

#if targetEnvironment(simulator)
/// The simulator can't record its screen, so ci plays saved screenshots through the same socket.
enum Demo {
    static func run() {
        guard let dir = ProcessInfo.processInfo.environment["PS_DEMO"] else { return }
        let sender = FrameSender(); sender.start()
        DispatchQueue.global().async {
            let files = ((try? FileManager.default.contentsOfDirectory(atPath: dir)) ?? []).filter { $0.hasSuffix(".jpg") }.sorted()
            Thread.sleep(forTimeInterval: 3)
            for f in files { if let d = FileManager.default.contents(atPath: dir + "/" + f) { sender.send(d) { _ in } }; Thread.sleep(forTimeInterval: 7) }
            withExtendedLifetime(sender) { Thread.sleep(forTimeInterval: 600) }
        }
    }
}
#endif
