import SwiftTerm
import SwiftUI

/// 맥 앱 창(Claude 앱처럼): 왼쪽 탭 목록(새 탭·상태 점), 가운데 그 탭의 채팅(Claude Code·pi) 또는 터미널.
/// 채팅이 되는 탭은 채팅이 기본이고 ⌘I 나 위 단추로 터미널과 바꾼다. 셸·Codex·Gemini CLI 탭은 터미널만(폰 앱과 같은 방식)
struct MacMainView: View {
    @EnvironmentObject private var link: MacLink
    @EnvironmentObject private var session: TerminalSession
    @EnvironmentObject private var ui: MacUIState
    /// 폰 앱과 같은 설정 이름(⌘I 메뉴도 이 값을 바꿈)
    @AppStorage(MacUIState.viewModeKey) private var viewMode = "chat"
    @State private var renameTarget: TmuxWindow?
    @State private var renameText = ""
    @State private var closeTarget: TmuxWindow?
    /// 가운데 칸(채팅·터미널) 높이. 질문 카드 최대 높이를 여기서 정한다(창 크기로만 바뀜: 카드 내용·초점과 엮이지 않게)
    @State private var detailHeight: CGFloat = 0

    private var showChat: Bool { session.chatAvailable && viewMode == "chat" }
    private var active: TmuxWindow? { session.windows.first(where: \.active) }
    private var pageColor: SwiftUI.Color { showChat ? Theme.bg : Theme.terminalBg }

    var body: some View {
        NavigationSplitView {
            MacSidebar(renameTarget: $renameTarget, renameText: $renameText, closeTarget: $closeTarget)
                .navigationSplitViewColumnWidth(min: 200, ideal: 240, max: 360)
        } detail: {
            detail
        }
        .navigationTitle(active.map { $0.name.isEmpty ? "\($0.index)" : $0.name } ?? "Antenna")
        .navigationSubtitle(subtitle)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                if session.chatAvailable {
                    Picker("보기", selection: $viewMode) {
                        Label("채팅", systemImage: "text.bubble").tag("chat")
                        Label("터미널", systemImage: "terminal").tag("terminal")
                    }
                    .pickerStyle(.segmented)
                    .labelStyle(.iconOnly)
                    .help("채팅·터미널 바꾸기 (⌘I)")
                }
            }
        }
        // 창 위 줄을 본문과 같은 색으로(흰 제목 줄 없이)
        .toolbarBackground(pageColor, for: .windowToolbar)
        .toolbarBackground(.visible, for: .windowToolbar)
        .sheet(isPresented: $ui.finding) { MacTabFinder().environmentObject(session) }
        .sheet(isPresented: $ui.choosingTool) { MacNewTabSheet().environmentObject(session) }
        .alert("창 이름 바꾸기", isPresented: Binding(get: { renameTarget != nil }, set: { if !$0 { renameTarget = nil } })) {
            TextField("이름", text: $renameText)
            Button("취소", role: .cancel) { renameTarget = nil }
            Button("바꾸기") {
                let name = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
                if let w = renameTarget, !name.isEmpty { session.renameWindow(w.index, to: name) }
                renameTarget = nil
            }
        }
        .confirmationDialog(closeTarget.map { "'\($0.name.isEmpty ? "창 \($0.index)" : $0.name)' 창을 닫을까요?" } ?? "",
                            isPresented: Binding(get: { closeTarget != nil }, set: { if !$0 { closeTarget = nil } }),
                            titleVisibility: .visible) {
            Button("창 닫기", role: .destructive) {
                if let w = closeTarget { session.closeWindow(w.index) }
                closeTarget = nil
            }
            Button("취소", role: .cancel) { closeTarget = nil }
        } message: {
            Text(session.windows.count <= 1 ? "마지막 창은 닫을 수 없어요." : "이 창에서 실행 중인 작업도 함께 종료돼요.")
        }
        // 브리지는 앱이 터미널을 보고 있다고 할 때만 tmux 창을 앱 크기로 맞춘다. 맥 앱은 창이 앞에 있고 터미널 보기일 때만 본다고 알린다:
        // 뒤에 있거나(iTerm2 등 다른 앱을 쓰는 중) 채팅을 보는 중이면 그쪽 화면 크기를 바꾸지 않게. 창을 닫아도(앱은 메뉴 막대에 남음) 안 보는 것으로
        .onAppear {
            updateVisible()
            focusForMode()
        }
        .onDisappear { session.setTerminalVisible(false) }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in updateVisible() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in updateVisible() }
        .onChange(of: showChat) { _ in
            updateVisible()
            focusForMode()
        }
        .onChange(of: active?.index) { _ in focusForMode() }
        // 아티팩트 카드를 누름: 같은 맥의 파일이라 받아 오지 않고 기본 앱으로 연다
        .onReceive(ArtifactCenter.shared.$open) { ref in
            guard let ref else { return }
            NSWorkspace.shared.open(URL(fileURLWithPath: (ref.path as NSString).expandingTildeInPath))
            DispatchQueue.main.async { ArtifactCenter.shared.open = nil }
        }
    }

    private var detail: some View {
        ZStack {
            pageColor.ignoresSafeArea()
            // 터미널은 늘 배치해 크기·내용을 유지하고, 채팅일 때는 가린다
            MacTerminalHost(view: session.terminalView)
                .padding(6)
                .opacity(showChat ? 0 : 1)
                .allowsHitTesting(!showChat)
            if showChat {
                VStack(spacing: 0) {
                    ChatView(store: session.chat, session: session, thumbs: session.thumbs, meta: session.chat.meta)
                    InputBar(session: session, chat: session.chat, meta: session.chat.meta)
                        // 입력창도 대화 본문 폭에 맞춰 가운데에
                        .frame(maxWidth: 792)
                        .frame(maxWidth: .infinity)
                        .layoutPriority(1)
                        // 질문 카드의 스크롤 칸은 가운데 칸 높이의 40%까지(입력창 초점과 상관없이)
                        .environment(\.cardMaxHeight, (detailHeight * 0.4).rounded())
                }
                // 사진을 창에 끌어다 놓으면 첨부
                .onDrop(of: [.fileURL, .image], isTargeted: nil) { MacAttach.drop($0, to: session) }
            }
            if let problem = link.problem {
                Text(problem)
                    .foregroundStyle(.white)
                    .padding()
                    .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 8))
            }
        }
        .background(GeometryReader { g in
            Color.clear.preference(key: DetailHeightKey.self, value: g.size.height)
        })
        .onPreferenceChange(DetailHeightKey.self) { h in
            if abs(h - detailHeight) >= 1 { detailHeight = h }
        }
    }

    /// 제목 아래 작은 글: 그 탭의 모델·생각 깊이
    private var subtitle: String {
        guard let w = active else { return "" }
        return [w.model, w.thinking].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func updateVisible() {
        session.setTerminalVisible(NSApp.isActive && !showChat)
    }

    /// 보기에 맞춰 키 입력을 받을 곳: 채팅이면 입력창, 터미널이면 터미널(가려진 터미널이 키를 먹지 않게)
    private func focusForMode() {
        if showChat {
            session.inputFocused = true
        } else {
            session.inputFocused = false
            DispatchQueue.main.async {
                let tv = session.terminalView
                if let w = tv.window, w.firstResponder !== tv { w.makeFirstResponder(tv) }
            }
        }
    }
}

/// 왼쪽 탭 목록: 새 탭, tmux 탭(상태 점·번호·이름·모델, 오른쪽 클릭으로 이름 바꾸기·닫기), 아래 연결 상태.
/// 탭 찾기는 목록에서 뺐다(12-08 사용자). ⌘K 메뉴로는 그대로 연다
private struct MacSidebar: View {
    @EnvironmentObject private var session: TerminalSession
    @EnvironmentObject private var ui: MacUIState
    @AppStorage(MacUIState.viewModeKey) private var viewMode = "chat"
    @Binding var renameTarget: TmuxWindow?
    @Binding var renameText: String
    @Binding var closeTarget: TmuxWindow?

    var body: some View {
        VStack(spacing: 0) {
            List(selection: selected) {
                Section {
                    action("새 탭", icon: "plus", key: "⌘T") {
                        if session.newTabTools.isEmpty { session.newWindow() } else { ui.choosingTool = true }
                    }
                    .disabled(session.status != .connected)
                }
                Section("탭") {
                    ForEach(session.windows) { w in
                        MacTabRow(window: w)
                            .tag(w.index)
                            .contextMenu {
                                Button("이름 바꾸기") {
                                    renameText = w.name
                                    renameTarget = w
                                }
                                Button("창 닫기") { closeTarget = w }
                            }
                    }
                }
            }
            .listStyle(.sidebar)
            .background(ListLeavesKeyFocus())
            Divider()
            HStack(spacing: 6) {
                Circle().fill(statusColor).frame(width: 7, height: 7)
                Text(statusText).font(.system(size: 12)).foregroundColor(Theme.muted).lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
        }
    }

    /// 목록에서 고른 탭 = 지금 보는 tmux 창. 고르면 브리지에 그 창으로 바꿔 달라고 하고, 채팅이면 바로 그 탭의 입력창이 키 입력을 받는다
    /// (맥이 탭을 바꿨다고 알려 올 때까지 기다리지 않음. 터미널 보기면 터미널이 그대로 받음)
    private var selected: Binding<Int?> {
        Binding(get: { session.windows.first(where: \.active)?.index },
                set: {
                    guard let i = $0 else { return }
                    session.selectWindow(i)
                    if session.chatAvailable, viewMode == "chat" { session.inputFocused = true }
                })
    }

    private func action(_ title: LocalizedStringKey, icon: String, key: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 8) {
                Image(systemName: icon).frame(width: 16)
                Text(title)
                Spacer()
                Text(key).font(.system(size: 11)).foregroundColor(Theme.muted)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var statusColor: SwiftUI.Color {
        switch session.status {
        case .connected: return session.isWorking ? Theme.accent : Theme.green
        case .connecting: return Theme.muted
        default: return Theme.red
        }
    }

    private var statusText: String {
        switch session.status {
        case .connected: return session.isWorking ? String(localized: "작업 중") : String(localized: "연결됨")
        case .connecting: return String(localized: "연결 중")
        case .closed: return String(localized: "종료됨")
        case .idle: return String(localized: "대기")
        case .failed(let m): return String(localized: "실패: \(m)")
        }
    }
}

/// 탭 한 줄: 상태 점 + 이름 + 모델, 오른쪽에 단축키(⌘0~⌘9)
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
            Spacer(minLength: 4)
            if window.index < 10 {
                Text("⌘\(window.index)").font(.system(size: 11).monospacedDigit()).foregroundStyle(.tertiary)
            }
        }
        .padding(.vertical, 2)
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

/// 왼쪽 탭 목록이 키 입력을 가져가지 않게 한다(12-08 사용자 보고: 탭을 누른 뒤 친 글이 입력창에 제대로 안 들어가고, 입력창을 눌러야 됨).
/// 누른 순간 목록이 첫 응답자가 되어, 맥이 탭을 바꿨다고 알려 올 때까지(0.1~0.3초) 친 글쇠가 목록의 '글자로 줄 찾기'로 갔고,
/// 이미 고른 탭을 다시 누르면 목록이 키 입력을 계속 쥐고 있었다. 목록은 마우스로 고르기만 하고, 키 입력은 입력창·터미널이 그대로 받는다
private struct ListLeavesKeyFocus: NSViewRepresentable {
    func makeNSView(context: Context) -> Probe { Probe() }
    func updateNSView(_ probe: Probe, context: Context) {
        DispatchQueue.main.async { probe.apply() }
    }

    /// 목록 뒤에 놓이는 빈 뷰: 가까운 조상부터 올라가며 그 아래의 목록(NSTableView)을 찾아 첫 응답자가 되지 않게 한다
    final class Probe: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            DispatchQueue.main.async { [weak self] in self?.apply() }
        }

        func apply() {
            var v = superview
            var up = 0
            while let s = v, up < 6 {
                if let t = Self.table(in: s) {
                    if !t.refusesFirstResponder { t.refusesFirstResponder = true }
                    return
                }
                v = s.superview
                up += 1
            }
        }

        private static func table(in v: NSView) -> NSTableView? {
            if let t = v as? NSTableView { return t }
            for s in v.subviews {
                if let t = table(in: s) { return t }
            }
            return nil
        }
    }
}

/// 가운데 칸(채팅·터미널) 높이 재기
private struct DetailHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
