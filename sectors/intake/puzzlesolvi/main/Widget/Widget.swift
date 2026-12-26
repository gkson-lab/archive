import ActivityKit
import SwiftUI
import WidgetKit

@main
struct PuzzlesolviWidgets: WidgetBundle {
    var body: some Widget { MoveActivity() }
}

struct MoveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MoveAttributes.self) { ctx in
            Panel(advice: ctx.state, board: 124)
                .padding(16)
                .activityBackgroundTint(Ink.canvas)
                .activitySystemActionForegroundColor(Ink.text)
        } dynamicIsland: { ctx in
            let a = ctx.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) { Panel(advice: a, board: 88, tight: true).padding(.horizontal, 4) }
            } compactLeading: {
                Mark(advice: a)
            } compactTrailing: {
                Text(a.short).font(.system(size: 15, weight: .bold)).foregroundStyle(a.tint).lineLimit(1).minimumScaleFactor(0.7)
            } minimal: {
                // while recording, ios keeps the island for itself and this is what's left, so it carries the move
                Text(a.short).font(.system(size: 13, weight: .heavy)).foregroundStyle(a.tint).lineLimit(1).minimumScaleFactor(0.5)
            }
            .keylineTint(a.tint)
        }
    }
}

private extension Advice {
    var tint: Color { phase == .yours ? Grade(best?.grade ?? "").color : phase == .theirs && !playedGrade.isEmpty ? Grade(playedGrade).color : Ink.muted }
    var short: String {
        switch phase {
        case .yours: best?.san ?? "..."
        case .theirs: playedGrade.isEmpty ? "bot" : played
        case .over: "end"
        case .unknown: "?"
        default: "..."
        }
    }
}

private struct Mark: View {
    let advice: Advice
    var body: some View {
        if advice.phase == .yours, let m = advice.best { GradeBadge(grade: m.grade, size: 22) }
        else if advice.phase == .theirs, !advice.playedGrade.isEmpty { GradeBadge(grade: advice.playedGrade, size: 22) }
        else { Image(systemName: "viewfinder").foregroundStyle(Ink.muted) }
    }
}

private struct Panel: View {
    let advice: Advice
    let board: CGFloat
    var tight = false       // the open island is 160pt tall at most, camera included
    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            if !advice.board.isEmpty { MiniBoard(advice: advice).frame(width: board, height: board) }
            VStack(alignment: .leading, spacing: tight ? 3 : 6) {
                if !tight || advice.phase != .yours { Text(advice.headline).font(.system(size: 13)).foregroundStyle(Ink.muted) }
                switch advice.phase {
                case .yours:
                    if let m = advice.best {
                        HStack(spacing: 8) {
                            GradeBadge(grade: m.grade, size: 24)
                            Text(m.san).font(.system(size: tight ? 24 : 28, weight: .bold)).foregroundStyle(Ink.text).lineLimit(1).minimumScaleFactor(0.6)
                        }
                        Text("\(m.grade), \(m.score)").font(.system(size: 13)).foregroundStyle(Grade(m.grade).color).lineLimit(1)
                    }
                    ForEach(advice.worthPlaying.dropFirst().prefix(tight ? 1 : 2), id: \.uci) { m in
                        HStack(spacing: 6) {
                            GradeBadge(grade: m.grade, size: 15)
                            Text(m.san).foregroundStyle(Ink.text)
                            Spacer(minLength: 4)
                            Text(m.score).foregroundStyle(Ink.muted).monospacedDigit()
                        }
                        .font(.system(size: 14, weight: .medium)).lineLimit(1)
                    }
                case .theirs where !advice.playedGrade.isEmpty:
                    HStack(spacing: 8) {
                        GradeBadge(grade: advice.playedGrade, size: 24)
                        Text(advice.played).font(.system(size: tight ? 24 : 28, weight: .bold)).foregroundStyle(Ink.text).lineLimit(1).minimumScaleFactor(0.6)
                    }
                    Text("you played: \(advice.playedGrade)").font(.system(size: 13)).foregroundStyle(Grade(advice.playedGrade).color).lineLimit(1)
                case .unknown:
                    Text("open a new game once so i can learn these pieces.").font(.system(size: 15)).foregroundStyle(Ink.text)
                case .waiting:
                    Text("open a chess puzzle or a game against a bot.").font(.system(size: 15)).foregroundStyle(Ink.text)
                default: EmptyView()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
