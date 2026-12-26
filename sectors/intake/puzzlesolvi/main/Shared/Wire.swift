import Foundation
import Network

/// The recorder extension and the app are separate processes. They talk over a loopback socket, so the
/// app needs no app group and still works after a sideloader renames its bundle ids. Nothing leaves the phone.
enum Wire {
    static let port: NWEndpoint.Port = 47821
    static let maxFrame = 4_000_000
}

final class FrameSender {
    private let queue = DispatchQueue(label: "sender")
    private var link: NWConnection?
    private var busy = false
    private var downSince = Date()
    private var closed = false
    var onGone: (() -> Void)?

    func start() { queue.async { self.connect() } }
    func stop() { queue.async { self.closed = true; self.link?.cancel() } }

    private func connect() {
        guard !closed else { return }
        let c = NWConnection(host: "127.0.0.1", port: Wire.port, using: .tcp)
        link = c; busy = true
        c.stateUpdateHandler = { [weak self, weak c] state in
            guard let self, let c, c === self.link else { return }
            switch state {
            case .ready: self.busy = false; self.downSince = .distantFuture
            case .failed, .waiting: self.retry()
            default: break
            }
        }
        c.start(queue: queue)
    }

    private func retry() {
        link?.cancel(); link = nil; busy = true
        if downSince == .distantFuture { downSince = Date() }
        if Date().timeIntervalSince(downSince) > 4 { closed = true; onGone?(); return }
        queue.asyncAfter(deadline: .now() + 0.5) { self.connect() }
    }

    /// Returns through `done` whether the frame was taken. A frame is dropped when the last one is still going out.
    func send(_ jpeg: Data, done: @escaping (Bool) -> Void) {
        queue.async {
            guard let link = self.link, !self.busy else { return done(false) }
            self.busy = true
            var size = UInt32(jpeg.count).bigEndian
            link.send(content: Data(bytes: &size, count: 4) + jpeg, completion: .contentProcessed { [weak self] error in
                guard let self, link === self.link else { return }
                if error == nil { self.busy = false } else { self.retry() }
                done(error == nil)
            })
        }
    }
}
