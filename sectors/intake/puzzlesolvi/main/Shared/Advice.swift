import ActivityKit
import SwiftUI

struct Move: Codable, Hashable {
    var uci: String, san: String, grade: String, cp: Int, mate: Int

    var score: String {
        if mate != 0 { return mate > 0 ? "mate in \(mate)" : "mated in \(-mate)" }
        return String(format: "%+.1f", Double(cp) / 100)
    }
}

struct Advice: Codable, Hashable {
    enum Phase: String, Codable { case waiting, thinking, yours, theirs, over, unknown }
    var phase: Phase = .waiting
    var board = ""              // fen placement, empty until a board has been read
    var whiteBottom = true
    var moves: [Move] = []
    var played = "", playedGrade = "", over = ""

    var best: Move? { moves.first }
    /// The best move and any others worth playing. Blunders are listed in the app, never suggested.
    var worthPlaying: [Move] {
        moves.enumerated().filter { $0.offset == 0 || ["brilliant", "great", "best", "excellent", "good"].contains($0.element.grade) }.map(\.element)
    }

    var headline: String {
        switch phase {
        case .waiting: "looking for a board"
        case .unknown: "new piece set"
        case .thinking: "thinking"
        case .yours: "your move"
        case .theirs: "bot's move"
        case .over: over
        }
    }
}

struct MoveAttributes: ActivityAttributes {
    typealias ContentState = Advice
}

enum Ink {
    static let canvas = Color(hex: 0x0b0b0d), panel = Color(hex: 0x121215), raise = Color(hex: 0x1a1a1f)
    static let text = Color(hex: 0xf3f1ec), muted = Color(hex: 0xa6a3ab), line = Color(hex: 0x2a2a31)
    static let accent = Color(hex: 0x8fd3ff), error = Color(hex: 0xff8fa3)
    static let light = Color(hex: 0xdcd8cf), dark = Color(hex: 0x65707f)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255)
    }
}

/// Same names, colours and marks as gk chess.
struct Grade {
    let color: Color, mark: String, symbol: Bool
    init(_ name: String) {
        let t: (UInt32, String, Bool) = switch name {
        case "brilliant": (0x2ad1c9, "!!", false)
        case "great": (0x6ea8ff, "!", false)
        case "best": (0x8bd35b, "star.fill", true)
        case "excellent": (0x5fc98c, "hand.thumbsup.fill", true)
        case "good": (0xa8c48e, "checkmark", true)
        case "forced": (0xa6a3ab, "arrow.right", true)
        case "inaccuracy": (0xf2c94c, "?!", false)
        case "mistake": (0xf59e4c, "?", false)
        case "miss": (0xff7aa2, "xmark", true)
        case "blunder": (0xff5c5c, "??", false)
        default: (0xa6a3ab, "ellipsis", true)
        }
        color = Color(hex: t.0); mark = t.1; symbol = t.2
    }
}

struct GradeBadge: View {
    let grade: String
    var size: CGFloat = 22
    var body: some View {
        let g = Grade(grade)
        ZStack {
            Circle().fill(g.color)
            Group { if g.symbol { Image(systemName: g.mark) } else { Text(g.mark) } }
                .font(.system(size: size * (g.symbol ? 0.46 : 0.58), weight: .heavy))
                .foregroundStyle(Ink.canvas)
        }
        .frame(width: size, height: size)
        .accessibilityLabel(grade)
    }
}

struct MiniBoard: View {
    let advice: Advice
    var arrows = 1

    private func cells() -> [Character] {
        var out: [Character] = []
        for c in advice.board where c != "/" { if let n = c.wholeNumberValue { out += Array(repeating: ".", count: n) } else { out.append(c) } }
        return out.count == 64 ? out : Array(repeating: ".", count: 64)
    }
    private func spot(_ sq: Substring) -> CGPoint? {
        let a = Array(sq.utf8); guard a.count == 2 else { return nil }
        let f = Int(a[0]) - 97, r = 8 - (Int(a[1]) - 48)
        return advice.whiteBottom ? CGPoint(x: f, y: r) : CGPoint(x: 7 - f, y: 7 - r)
    }

    var body: some View {
        Canvas { ctx, size in
            let s = size.width / 8, cells = cells()
            for i in 0..<64 {
                let box = CGRect(x: CGFloat(i % 8) * s, y: CGFloat(i / 8) * s, width: s, height: s)
                ctx.fill(Path(box), with: .color((i / 8 + i % 8) % 2 == 0 ? Ink.light : Ink.dark))
                let p = cells[advice.whiteBottom ? i : 63 - i]
                if p != "." { ctx.draw(Image((p.isUppercase ? "w" : "b") + p.uppercased()), in: box) }
            }
            for m in advice.worthPlaying.prefix(arrows).reversed() {
                guard let a = spot(m.uci.prefix(2)), let b = spot(m.uci.dropFirst(2).prefix(2)) else { continue }
                let p = CGPoint(x: (a.x + 0.5) * s, y: (a.y + 0.5) * s), q = CGPoint(x: (b.x + 0.5) * s, y: (b.y + 0.5) * s)
                let d = max(hypot(q.x - p.x, q.y - p.y), 1), u = CGPoint(x: (q.x - p.x) / d, y: (q.y - p.y) / d), h = s * 0.42
                let neck = CGPoint(x: q.x - u.x * h, y: q.y - u.y * h)
                var shaft = Path(); shaft.move(to: p); shaft.addLine(to: neck)
                var head = Path(); head.move(to: q)
                head.addLine(to: CGPoint(x: neck.x - u.y * h * 0.8, y: neck.y + u.x * h * 0.8))
                head.addLine(to: CGPoint(x: neck.x + u.y * h * 0.8, y: neck.y - u.x * h * 0.8)); head.closeSubpath()
                let c = Grade(m.grade).color
                ctx.stroke(shaft, with: .color(Ink.canvas), lineWidth: s * 0.3); ctx.stroke(head, with: .color(Ink.canvas), lineWidth: s * 0.12)
                ctx.stroke(shaft, with: .color(c), lineWidth: s * 0.18); ctx.fill(head, with: .color(c))
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityLabel(advice.best.map { "board, best move \($0.san)" } ?? "board")
    }
}
