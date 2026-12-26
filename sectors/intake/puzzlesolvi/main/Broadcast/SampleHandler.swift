import CoreImage
import ReplayKit

/// Runs while the screen is being recorded. Shrinks frames and hands them to the app, a few a second.
final class SampleHandler: RPBroadcastSampleHandler {
    private let queue = DispatchQueue(label: "frames")
    private let lock = NSLock()
    private var latest: CVPixelBuffer?      // the system stops sending frames when nothing moves, so keep the last
    private let sender = FrameSender()
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var timer: DispatchSourceTimer?

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        sender.onGone = { [weak self] in
            self?.finishBroadcastWithError(NSError(domain: "puzzlesolvi", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "puzzlesolvi isn't open. open it, then press start."]))
        }
        sender.start()
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now(), repeating: 0.33)
        t.setEventHandler { [weak self] in self?.tick() }
        t.resume(); timer = t
    }

    override func broadcastFinished() { timer?.cancel(); sender.stop() }

    override func processSampleBuffer(_ buffer: CMSampleBuffer, with type: RPSampleBufferType) {
        guard type == .video, let px = CMSampleBufferGetImageBuffer(buffer) else { return }
        lock.lock(); latest = px; lock.unlock()
    }

    private func tick() {
        lock.lock(); let px = latest; latest = nil; lock.unlock()
        guard let px else { return }
        autoreleasepool {
            let image = CIImage(cvPixelBuffer: px), k = 590 / image.extent.width
            let small = image.transformed(by: CGAffineTransform(scaleX: k, y: k))
            guard let jpeg = context.jpegRepresentation(of: small, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
                options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.75]) else { return }
            sender.send(jpeg) { [weak self] sent in
                guard let self, !sent else { return }     // try this one again unless a newer frame came in
                self.lock.lock(); if self.latest == nil { self.latest = px }; self.lock.unlock()
            }
        }
    }
}
