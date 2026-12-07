import SwiftTerm
import SwiftUI

/// 맥 앱 창: 왼쪽 tmux 탭 목록(상태 점), 오른쪽 그 탭의 터미널
struct MacMainView: View {
    @EnvironmentObject var link: MacLink
    @EnvironmentObject var session: TerminalSession

    var body: some View {
        NavigationSplitView {
            List(selection: selected) {
                ForEach(session.windows) { w in
                    MacTabRow(window: w).tag(w.index)
                }
            }
            .navigationSplitViewColumnWidth(min: 170, ideal: 220)
        } detail: {
            ZStack {
                Theme.terminalBg
                MacTerminalHost(view: session.terminalView)
                    .padding(6)
                if let problem = link.problem {
                    Text(problem).foregroundStyle(.white).padding().background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 8))
                }
            }
        }
        .navigationTitle(session.windows.first(where: \.active)?.name ?? "Antenna")
        // 브리지는 앱이 터미널을 보고 있다고 할 때만 tmux 창을 앱 크기로 맞춘다. 맥 앱은 창이 떠 있고 앞에 있을 때만 본다고 알린다:
        // 뒤에 있으면(iTerm2 등 다른 앱을 쓰는 중) 그쪽 화면 크기를 바꾸지 않게. 창을 닫아도(앱은 메뉴 막대에 남음) 안 보는 것으로
        .onAppear { session.setTerminalVisible(NSApp.isActive) }
        .onDisappear { session.setTerminalVisible(false) }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in session.setTerminalVisible(true) }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in session.setTerminalVisible(false) }
    }

    /// 목록에서 고른 탭 = 지금 보는 tmux 창. 고르면 브리지에 그 창으로 바꿔 달라고 한다
    private var selected: Binding<Int?> {
        Binding(get: { session.windows.first(where: \.active)?.index },
                set: { if let i = $0 { session.selectWindow(i) } })
    }
}

/// 탭 한 줄: 상태 점 + 이름 + 모델
private struct MacTabRow: View {
    let window: TmuxWindow

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(window.dotColor).frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 1) {
                Text(window.name.isEmpty ? "\(window.index)" : window.name).lineLimit(1)
                if !window.model.isEmpty {
                    Text(window.model).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }
    }
}

extension TmuxWindow {
    /// 일하는 중(주황) · 답을 기다림(보라) · 끝남, 아직 안 봄(초록) · 쉬는 중(흐리게). 폰 서랍의 TabStatus.color 와 같은 규칙.
    /// 창의 탭 목록과 메뉴 막대 메뉴가 함께 쓴다
    var dotColor: SwiftUI.Color {
        switch status {
        case "working": return Theme.accent
        case "asking": return Theme.purple
        case "yourturn": return Theme.green
        default: return Theme.muted.opacity(0.45)
        }
    }
}

/// SwiftTerm 맥 터미널 뷰를 SwiftUI 에 놓는다(뷰는 연결과 함께 TerminalSession 이 가진 것)
private struct MacTerminalHost: NSViewRepresentable {
    let view: TerminalView
    func makeNSView(context: Context) -> TerminalView { view }
    func updateNSView(_ nsView: TerminalView, context: Context) {}
}
