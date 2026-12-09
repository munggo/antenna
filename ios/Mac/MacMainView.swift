import SwiftTerm
import SwiftUI

/// 맥 앱 창(Claude 앱처럼): 왼쪽 탭 목록(폰 서랍과 같은 줄·백그라운드 칸·이번 주 사용량 막대·지난 대화), 가운데 그 탭의 채팅(Claude Code·pi) 또는 터미널,
/// 위 줄은 폰 앱 위 줄처럼 컨텍스트 고리·아티팩트·채팅↔터미널·더 보기 메뉴.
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
    /// 작업 목록을 연 탭(목록의 '백그라운드 작업 N ›')
    @State private var jobsTab: TmuxWindow?
    @State private var confirmCloseFinished = false
    /// 글자 크기(보기 메뉴·더 보기 메뉴): 바뀌면 대화·입력창·탭 목록을 새로 그려 새 크기로 잰다
    @AppStorage(Typo.scaleKey) private var textScale: Double = 1
    @ObservedObject private var artifacts = ArtifactCenter.shared
    /// 가운데 칸(채팅·터미널) 높이. 질문 카드 최대 높이를 여기서 정한다(창 크기로만 바뀜: 카드 내용·초점과 엮이지 않게)
    @State private var detailHeight: CGFloat = 0

    private var showChat: Bool { session.chatAvailable && viewMode == "chat" }
    /// 🔐sudo·🔐암호 탭을 터미널로 보기로 고른 탭(위 줄 단추). 다른 🔐 탭이 열리면 다시 채팅 모양부터(12-09)
    @State private var toolTermKey: String?
    private var showTool: Bool { session.activeTool.map { $0.key != toolTermKey } ?? false }
    private var hideTerminal: Bool { showChat || showTool }
    private var active: TmuxWindow? { session.windows.first(where: \.active) }
    private var pageColor: SwiftUI.Color { hideTerminal ? Theme.bg : session.terminalBg }

    var body: some View {
        // 컴파일러가 한 식으로 형 검사를 끝내도록 덩어리로 나눔(창 틀 → 창들 → 확인 창)
        withDialogs
        // 브리지는 앱이 터미널을 보고 있다고 할 때만 tmux 창을 앱 크기로 맞춘다. 맥 앱은 창이 앞에 있고 터미널 보기일 때만 본다고 알린다:
        // 뒤에 있거나(iTerm2 등 다른 앱을 쓰는 중) 채팅을 보는 중이면 그쪽 화면 크기를 바꾸지 않게. 창을 닫아도(앱은 메뉴 막대에 남음) 안 보는 것으로
        .onAppear {
            updateVisible()
            focusForMode()
            #if DEBUG
            openForTest()
            #endif
        }
        .onDisappear { session.setTerminalVisible(false) }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in updateVisible() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in updateVisible() }
        .onChange(of: hideTerminal) { _ in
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

    /// 창 틀: 왼쪽 탭 목록 · 가운데 대화/터미널 · 위 줄
    private var frameView: some View {
        NavigationSplitView {
            MacSidebar(renameTarget: $renameTarget, renameText: $renameText, closeTarget: $closeTarget,
                       jobsTab: $jobsTab, confirmCloseFinished: $confirmCloseFinished)
                .id(textScale)
                .navigationSplitViewColumnWidth(min: 220, ideal: 260, max: 360)
        } detail: {
            detail
        }
        .navigationTitle(active.map { $0.name.isEmpty ? "\($0.index)" : $0.name } ?? "Antenna")
        .navigationSubtitle(subtitle)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                // 폰 앱 위 줄과 같은 차례: 컨텍스트 고리(누르면 압축 창) · 아티팩트 📎 · 채팅↔터미널 · 더 보기.
                // 맨 앞에는 사용자를 기다릴 때만 보라 '승인 기다림'·'답 기다림'
                WaitingPill(meta: session.chat.meta, tabAsking: active?.status == "asking")
                if showChat {
                    ContextTopButton(session: session, meta: session.chat.meta)
                        .help(Text("컨텍스트 사용량"))
                    ArtifactsButton(chat: session.chat)
                        .help(Text("이 대화의 아티팩트"))
                }
                if let t = session.activeTool {
                    Picker("보기", selection: Binding(get: { showTool ? "chat" : "terminal" },
                                                     set: { toolTermKey = $0 == "chat" ? nil : t.key })) {
                        Label("채팅", systemImage: "text.bubble").tag("chat")
                        Label("터미널", systemImage: "terminal").tag("terminal")
                    }
                    .pickerStyle(.segmented)
                    .labelStyle(.iconOnly)
                    .help("채팅·터미널 바꾸기")
                } else if session.chatAvailable {
                    Picker("보기", selection: $viewMode) {
                        Label("채팅", systemImage: "text.bubble").tag("chat")
                        Label("터미널", systemImage: "terminal").tag("terminal")
                    }
                    .pickerStyle(.segmented)
                    .labelStyle(.iconOnly)
                    .help("채팅·터미널 바꾸기 (⌘I)")
                }
                moreMenu
            }
        }
        // 창 위 줄을 본문과 같은 색으로(흰 제목 줄 없이)
        .toolbarBackground(pageColor, for: .windowToolbar)
        .toolbarBackground(.visible, for: .windowToolbar)
    }

    /// 위 줄·메뉴가 여는 창들
    private var withSheets: some View {
        frameView
        .sheet(isPresented: $ui.finding) { MacTabFinder().environmentObject(session) }
        .sheet(isPresented: $ui.choosingTool) { MacNewTabSheet().environmentObject(session) }
        .sheet(isPresented: $ui.showUsage) { UsageSheet(session: session).macSheetFrame() }
        .sheet(isPresented: $ui.showMemory) { MemorySheet(session: session, meta: session.chat.meta).macSheetFrame() }
        .sheet(isPresented: $session.showSessions) { SessionsSheet(session: session).macSheetFrame() }
        .sheet(isPresented: $session.showDelegated) { DelegatedInbox(session: session).macSheetFrame() }
        .sheet(item: $jobsTab) { w in
            JobsSheet(session: session, meta: session.chat.meta, store: session.chat, tab: w).macSheetFrame(height: 520)
        }
        // 아티팩트 목록(📎). 고르면 닫힌 뒤 같은 맥의 파일을 기본 앱으로 연다(아래 onReceive)
        .sheet(isPresented: $artifacts.showList, onDismiss: {
            if let r = ArtifactCenter.shared.pendingOpen {
                ArtifactCenter.shared.pendingOpen = nil
                ArtifactCenter.shared.open = r
            }
        }) { ArtifactListSheet(refs: session.chat.artifacts).macSheetFrame() }
    }

    /// 이름 바꾸기·닫기·새 대화 확인 창
    private var withDialogs: some View {
        withSheets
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
        .confirmationDialog("끝난 백그라운드 탭 \(session.windows.filter(\.finishedBackground).count)개를 닫을까요?",
                            isPresented: $confirmCloseFinished, titleVisibility: .visible) {
            Button("지금 닫기", role: .destructive) { session.closeFinishedBackground() }
            Button("취소", role: .cancel) {}
        } message: {
            Text("결과는 시킨 탭에 이미 보냈어요. 그냥 두어도 30분 쉬면 저절로 닫혀요. 그 탭들에서 켜 둔 pi·Claude Code 도 함께 꺼져요.")
        }
        .confirmationDialog("새 대화를 시작할까요?", isPresented: $ui.confirmNewChat, titleVisibility: .visible) {
            Button("새 대화 시작") { session.newConversation() }
            Button("취소", role: .cancel) {}
        } message: {
            // 이 탭에서 도는 것의 이름으로(Claude Code 탭에서는 /clear 로 바뀌어 들어가고, 둘 다 /resume 으로 다시 엶)
            let agent = session.chat.meta.agentName == "Claude" ? "Claude Code" : "pi"
            Text("지금 대화는 \(agent) 기록에 남아요. 맥 \(agent) 에서 /resume 으로 다시 열 수 있어요.")
        }
    }

    private var detail: some View {
        ZStack {
            pageColor.ignoresSafeArea()
            // 터미널은 늘 배치해 크기·내용을 유지하고, 채팅일 때는 가린다
            MacTerminalHost(view: session.terminalView)
                .padding(6)
                .opacity(hideTerminal ? 0 : 1)
                .allowsHitTesting(!hideTerminal)
            if showTool, let t = session.activeTool {
                // 🔐 탭: 채팅 모양 + 아래 입력창 자리의 실행·취소·비밀번호 카드(폰과 같은 카드)
                VStack(spacing: 0) {
                    ToolTabView(session: session, key: t.key, info: t.info, stage: t.stage)
                        .frame(maxWidth: 792)
                        .frame(maxWidth: .infinity)
                    InputBar(session: session, chat: session.chat, meta: session.chat.meta)
                        .id(textScale)
                        .frame(maxWidth: 792)
                        .frame(maxWidth: .infinity)
                        .layoutPriority(1)
                }
            } else if showChat {
                VStack(spacing: 0) {
                    ChatView(store: session.chat, session: session, thumbs: session.thumbs, meta: session.chat.meta)
                        .id(textScale)
                    InputBar(session: session, chat: session.chat, meta: session.chat.meta)
                        .id(textScale)
                        // 입력창도 대화 본문 폭에 맞춰 가운데에
                        .frame(maxWidth: 792)
                        .frame(maxWidth: .infinity)
                        .layoutPriority(1)
                        // 질문 카드의 스크롤 칸은 가운데 칸 높이의 40%까지(입력창 초점과 상관없이)
                        .environment(\.cardMaxHeight, (detailHeight * 0.4).rounded())
                }
                // 파일·사진을 창에 끌어다 놓으면 첨부(끌고 있는 동안 입력창 테두리 강조)
                .onDrop(of: [.fileURL, .image], isTargeted: $session.dropOverChat) { MacAttach.drop($0, to: session) }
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

    /// 위 줄 오른쪽 '더 보기'(폰 앱 위 줄 메뉴에서 맥에 맞는 것): 사용량·메모리·새 대화·지난 대화·글자 크기·이름 바꾸기·창 닫기·실행 중지.
    /// 폰에만 있는 것(연결 토큰·알림·맥 화면)은 뺐다
    private var moreMenu: some View {
        Menu {
            Button { ui.showUsage = true } label: { Label("사용량", systemImage: "chart.bar") }
            Button { ui.showMemory = true } label: { Label("메모리", systemImage: "brain") }
            Divider()
            Button { ui.confirmNewChat = true } label: { Label("새 대화", systemImage: "square.and.pencil") }
                .disabled(!session.chatAvailable || session.isWorking)
            Button { session.showSessions = true } label: { Label("지난 대화", systemImage: "clock.arrow.circlepath") }
            Divider()
            MacTextScalePicker()
            if let w = active {
                Divider()
                Button {
                    renameText = w.name
                    renameTarget = w
                } label: { Label("창 이름 바꾸기", systemImage: "pencil") }
                Button(role: .destructive) { closeTarget = w } label: { Label("창 닫기", systemImage: "xmark.square") }
                    .disabled(session.windows.count <= 1)
            }
            Button(role: .destructive) { session.interrupt() } label: { Label("실행 중지", systemImage: "stop.circle") }
        } label: {
            Label("더 보기 메뉴", systemImage: "ellipsis.circle")
        }
        .help(Text("더 보기 메뉴"))
        .accessibilityIdentifier("moreMenu")
    }

    /// 제목 아래 작은 글: 그 탭의 모델·생각 깊이
    private var subtitle: String {
        guard let w = active else { return "" }
        return [w.model, w.thinking].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    #if DEBUG
    /// 맥 앱 화면 확인(시험 앱만): PI_REMOTE_MAC_SHOW=usage|memory|sessions|newchat 이면 열고 3초 뒤 그 창을 띄운다.
    /// 앱을 앞으로 가져오거나 누르지 않고 창 사진으로 보려고(사용자 화면을 건드리지 않음)
    private func openForTest() {
        guard let s = ProcessInfo.processInfo.environment["PI_REMOTE_MAC_SHOW"] else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            switch s {
            case "usage": ui.showUsage = true
            case "memory": ui.showMemory = true
            case "sessions": session.showSessions = true
            case "newchat": ui.confirmNewChat = true
            default: break
            }
        }
    }
    #endif

    private func updateVisible() {
        session.setTerminalVisible(NSApp.isActive && !hideTerminal)
    }

    /// 보기에 맞춰 키 입력을 받을 곳: 채팅이면 입력창, 터미널이면 터미널(가려진 터미널이 키를 먹지 않게)
    private func focusForMode() {
        if hideTerminal {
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

/// 왼쪽 탭 목록: 폰 앱 서랍(TabDrawer)을 그대로 쓴다. 탭 줄(상태 그림·이름·작업 중/답을 기다려요/끝났어요, 오른쪽 ⌘번호),
/// 백그라운드 칸(끝난 것 모두 닫기·뒤에서 도는 작업 N ›), 이번 주 사용량 막대, 지난 대화. 아래 줄은 연결 상태.
/// 목록이 버튼이라 키 입력을 가져가지 않는다(12-08 사용자 보고: 예전 목록은 누른 뒤 친 글쇠를 '글자로 줄 찾기'로 가져감).
/// 탭 찾기는 목록에서 뺐다(12-08 사용자). ⌘K 메뉴로는 그대로 연다
private struct MacSidebar: View {
    @EnvironmentObject private var session: TerminalSession
    @EnvironmentObject private var ui: MacUIState
    @AppStorage(MacUIState.viewModeKey) private var viewMode = "chat"
    @Binding var renameTarget: TmuxWindow?
    @Binding var renameText: String
    @Binding var closeTarget: TmuxWindow?
    @Binding var jobsTab: TmuxWindow?
    @Binding var confirmCloseFinished: Bool

    var body: some View {
        VStack(spacing: 0) {
            TabDrawer(session: session,
                      onSelect: { i in
                          // 고르면 브리지에 그 창으로 바꿔 달라고 하고, 채팅이면 바로 그 탭의 입력창이 키 입력을 받는다
                          // (맥이 탭을 바꿨다고 알려 올 때까지 기다리지 않음. 터미널 보기면 터미널이 그대로 받음)
                          session.selectWindow(i)
                          if session.chatAvailable, viewMode == "chat" { session.inputFocused = true }
                      },
                      onJobs: { w in
                          // 그 탭으로 가서 작업 목록을 엶(목록은 그 탭의 Claude Code 연결부가 답함)
                          if !w.active { session.selectWindow(w.index) }
                          jobsTab = w
                      },
                      onRename: { w in
                          renameText = w.name
                          renameTarget = w
                      },
                      onCloseWindow: { w in closeTarget = w },
                      onCloseFinished: { confirmCloseFinished = true },
                      onPastSessions: { session.showSessions = true },
                      onSettings: nil,
                      onUsage: { ui.showUsage = true },
                      onNewTab: {
                          // ⌘T 와 같이: 고를 것이 있으면 고르기 창, 없으면(예전 브리지) 바로 새 탭
                          if session.newTabTools.isEmpty { session.newWindow() } else { ui.choosingTool = true }
                      },
                      onDelegated: {
                          session.delegatedFocus = nil
                          session.showDelegated = true
                      })
            Divider()
            HStack(spacing: 6) {
                Circle().fill(statusColor).frame(width: 7, height: 7)
                Text(statusText).font(.system(size: 12)).foregroundColor(Theme.muted).lineLimit(1)
                    .help(statusText)
                Spacer(minLength: 0)
            }
            // 사이드바는 늘 열려 있어 폰처럼 '서랍을 열 때'가 없다: 연결될 때, 앱이 앞으로 올 때, 앞에 있는 동안 2분마다 받아 온다
            // (브리지가 1분 저장). 뒤에 있을 때는 묻지 않는다: 폰이 받거나 브리지가 10분마다 받은 새 값을 브리지가 보내 준다
            .onAppear { if session.status == .connected { session.requestUsage(force: false) } }
            .onChange(of: session.status == .connected) { if $0 { session.requestUsage(force: false) } }
            .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
                if session.status == .connected { session.requestUsage(force: false) }
            }
            .onReceive(Timer.publish(every: 120, on: .main, in: .common).autoconnect()) { _ in
                if session.status == .connected && NSApp.isActive { session.requestUsage(force: false) }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
        }
        .background(Theme.bg)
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

/// 가운데 칸(채팅·터미널) 높이 재기
private struct DetailHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
