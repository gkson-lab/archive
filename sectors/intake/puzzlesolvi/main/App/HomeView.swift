import ReplayKit
import SwiftUI

struct HomeView: View {
    @EnvironmentObject private var solver: Solver
    @State private var askForget = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                HStack(alignment: .firstTextBaseline) {
                    Text("puzzlesolvi").font(.system(size: 34, design: .serif)).foregroundStyle(Ink.text)
                    Spacer()
                    Text(solver.recording ? "watching" : "off").font(.system(size: 15)).foregroundStyle(solver.recording ? Ink.accent : Ink.muted)
                }
                .padding(.horizontal, 16)

                MiniBoard(advice: solver.advice, arrows: 3)     // edge to edge, like the board you're playing on

                VStack(alignment: .leading, spacing: 24) {
                    moves
                    if let p = solver.problem { Text(p).font(.system(size: 15)).foregroundStyle(Ink.error) }
                    StartButton(recording: solver.recording)
                    settings
                }
                .padding(.horizontal, 16)
            }
            .padding(.vertical, 16)
        }
        .background(Ink.canvas)
    }

    @ViewBuilder private var moves: some View {
        let a = solver.advice
        VStack(alignment: .leading, spacing: 12) {
            Text(!solver.recording ? "press start, then open a chess puzzle or a game against a bot." : a.phase == .unknown
                 ? "i haven't seen these pieces before. open a new game once, from the starting position, and i'll learn them."
                 : solver.learned && a.phase == .yours ? "learned this piece set. your move." : a.headline + ".")
                .font(.system(size: 17)).foregroundStyle(Ink.muted).fixedSize(horizontal: false, vertical: true)
            if a.phase == .theirs, !a.playedGrade.isEmpty { row(a.played, a.playedGrade, "your last move") }
            if a.phase == .yours {
                ForEach(a.moves.prefix(6), id: \.uci) { row($0.san, $0.grade, $0.score) }
            }
        }
    }

    private func row(_ san: String, _ grade: String, _ detail: String) -> some View {
        HStack(spacing: 12) {
            GradeBadge(grade: grade, size: 24)
            Text(san).font(.system(size: 20, weight: .semibold)).foregroundStyle(Ink.text)
            Text(grade).font(.system(size: 15)).foregroundStyle(Grade(grade).color)
            Spacer()
            Text(detail).font(.system(size: 15)).monospacedDigit().foregroundStyle(Ink.muted)
        }
        .accessibilityElement(children: .combine)
    }

    private var settings: some View {
        VStack(alignment: .leading, spacing: 0) {
            Toggle("pop out on every new move", isOn: solver.$popOut).tint(Ink.accent).frame(minHeight: 52)
            Rectangle().fill(Ink.line).frame(height: 1)
            HStack {
                Text("thinking time"); Spacer()
                Picker("thinking time", selection: Binding(get: { solver.thinkMs }, set: { solver.setThink($0) })) {
                    Text("0.5 s").tag(500); Text("1 s").tag(1000); Text("3 s").tag(3000)
                }
                .pickerStyle(.segmented).frame(width: 180)
            }
            .frame(minHeight: 52)
            Rectangle().fill(Ink.line).frame(height: 1)
            action("board is upside down") { solver.flip() }.disabled(solver.advice.board.isEmpty)
            Rectangle().fill(Ink.line).frame(height: 1)
            action("it's the other side's turn") { solver.swapTurn() }.disabled(solver.advice.board.isEmpty)
            Rectangle().fill(Ink.line).frame(height: 1)
            action(askForget ? "press again to forget" : "forget learned piece sets", color: askForget ? Ink.error : Ink.text) {
                if askForget { solver.forgetPieces(); askForget = false } else {
                    askForget = true
                    Task { try? await Task.sleep(for: .seconds(3)); askForget = false }
                }
            }
        }
        .font(.system(size: 17)).foregroundStyle(Ink.text)
    }
    private func action(_ title: String, color: Color = Ink.text, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(title).foregroundStyle(color).frame(maxWidth: .infinity, minHeight: 52, alignment: .leading).contentShape(Rectangle()) }
    }
}

/// iOS only lets its own button start a screen recording, so that button sits invisibly over ours.
private struct StartButton: View {
    let recording: Bool
    var body: some View {
        Text(recording ? "stop watching" : "start watching")
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(recording ? Ink.text : Ink.canvas)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(recording ? Ink.raise : Ink.accent, in: Capsule())
            .overlay(Picker().accessibilityLabel(recording ? "stop watching" : "start watching"))
    }

    private struct Picker: UIViewRepresentable {
        func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
            let v = Wide(frame: CGRect(x: 0, y: 0, width: 300, height: 52))
            v.showsMicrophoneButton = false
            // read the id from the installed extension: sideloaders rename bundle ids
            let plugins = Bundle.main.builtInPlugInsURL.flatMap { try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) } ?? []
            v.preferredExtension = plugins.first { $0.lastPathComponent == "Broadcast.appex" }.flatMap { Bundle(url: $0)?.bundleIdentifier }
            return v
        }
        func updateUIView(_ v: RPSystemBroadcastPickerView, context: Context) {}
    }
    private final class Wide: RPSystemBroadcastPickerView {
        override func layoutSubviews() {
            super.layoutSubviews()
            for case let b as UIButton in subviews { b.frame = bounds; b.setImage(nil, for: .normal); b.setImage(nil, for: .highlighted) }
        }
    }
}
