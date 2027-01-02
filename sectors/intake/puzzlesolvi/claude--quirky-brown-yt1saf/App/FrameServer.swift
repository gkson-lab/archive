import Foundation
import Network

/// Takes frames from the recorder extension. Loopback only.
final class FrameServer {
    private let queue = DispatchQueue(label: "server")
    private var listener: NWListener?
    private var link: NWConnection?
    var onFrame: ((Data) -> Void)?
    var onLink: ((Bool) -> Void)?

    func start() {
        queue.async {
            guard self.listener == nil else { return }
            let p = NWParameters.tcp
            p.allowLocalEndpointReuse = true
            p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: Wire.port)
            guard let l = try? NWListener(using: p) else { return self.again() }
            l.newConnectionHandler = { [weak self] c in self?.take(c) }
            l.stateUpdateHandler = { [weak self] s in if case .failed = s { self?.listener?.cancel(); self?.listener = nil; self?.again() } }
            l.start(queue: self.queue); self.listener = l
        }
    }
    private func again() { queue.asyncAfter(deadline: .now() + 1) { self.start() } }

    private func take(_ c: NWConnection) {
        let old = link; link = c; old?.cancel()
        c.stateUpdateHandler = { [weak self, weak c] s in
            guard let self, let c, c === self.link else { return }
            switch s {
            case .ready: self.onLink?(true); self.next(c)
            case .failed, .cancelled: self.drop(c)
            default: break
            }
        }
        c.start(queue: queue)
    }
    private func drop(_ c: NWConnection) { guard c === link else { return }; link = nil; c.cancel(); onLink?(false) }

    private func next(_ c: NWConnection) {
        c.receive(minimumIncompleteLength: 4, maximumLength: 4) { [weak self] head, _, _, _ in
            guard let self, let head, head.count == 4 else { self?.drop(c); return }
            let n = head.reduce(0) { $0 << 8 | Int($1) }
            guard n > 0, n < Wire.maxFrame else { return self.drop(c) }
            c.receive(minimumIncompleteLength: n, maximumLength: n) { body, _, _, _ in
                guard let body, body.count == n else { return self.drop(c) }
                self.onFrame?(body); self.next(c)
            }
        }
    }
}
