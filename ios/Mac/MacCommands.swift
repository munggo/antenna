import AppKit
import SwiftUI

/// 메뉴(단축키)와 창이 함께 쓰는 화면 상태
final class MacUIState: ObservableObject {
    /// ⌘K 탭 찾기 창
    @Published var finding = false
    /// ⌘T 새 탭(무엇을 켤지 고르기) 창
    @Published var choosingTool = false
    /// 사용량·메모리 창, 새 대화 확인(위 줄 '더 보기'와 메뉴 막대 '대화' 메뉴가 함께 씀)
    @Published var showUsage = false
    @Published var showMemory = false
    @Published var confirmNewChat = false

    /// 채팅·터미널 보기(폰 앱과 같은 설정 이름: 화면 쪽은 @AppStorage 로 같은 값을 봄)
    static let viewModeKey = "pi-remote.viewMode"

    static func toggleViewMode() {
        let d = UserDefaults.standard
        d.set(d.string(forKey: viewModeKey) == "terminal" ? "chat" : "terminal", forKey: viewModeKey)
    }
}

/// 메뉴 막대의 '파일'·'탭' 메뉴와 단축키: ⌘0~⌘9 는 그 번호의 탭(맥 tmux 창 번호 그대로), ⇧⌘] / ⇧⌘[ 다음·이전 탭,
/// ⌘K 탭 찾기, ⌘T 새 탭, ⌘I 채팅↔터미널(I 는 인터페이스), ⌘L 입력창으로, ⌘. 멈추기
struct MacCommands: Commands {
    @ObservedObject var session: TerminalSession
    @ObservedObject var ui: MacUIState
    @AppStorage(MacUIState.viewModeKey) private var viewMode = "chat"

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("새 탭…") { newTab() }
                .keyboardShortcut("t")
                .disabled(session.status != .connected)
        }
        CommandMenu("탭") {
            Button("탭 찾기…") { ui.finding = true }
                .keyboardShortcut("k")
                .disabled(session.windows.isEmpty)
            Button("다음 탭") { step(1) }
                .keyboardShortcut("]", modifiers: [.command, .shift])
                .disabled(session.windows.count < 2)
            Button("이전 탭") { step(-1) }
                .keyboardShortcut("[", modifiers: [.command, .shift])
                .disabled(session.windows.count < 2)
            Divider()
            Button(viewMode == "terminal" ? "채팅으로 보기" : "터미널로 보기") { MacUIState.toggleViewMode() }
                .keyboardShortcut("i")
                .disabled(!session.chatAvailable)
            Button("입력창으로") { session.inputFocused = true }
                .keyboardShortcut("l")
                .disabled(!session.chatAvailable || viewMode == "terminal")
            Button("멈추기") { session.interrupt() }
                .keyboardShortcut(".")
                .disabled(!session.isWorking)
            Divider()
            // 0~9번 탭: 있는 번호만(10번부터는 탭 찾기나 왼쪽 목록으로)
            ForEach(session.windows.filter { $0.index < 10 }) { w in
                Button("\(w.index)  \(w.name)") { session.selectWindow(w.index) }
                    .keyboardShortcut(KeyEquivalent(Character(String(w.index))), modifiers: .command)
            }
        }
        // 폰 앱 위 줄 메뉴의 대화 일(새 대화·지난 대화·사용량·메모리)
        CommandMenu("대화") {
            Button("새 대화…") { ui.confirmNewChat = true }
                .disabled(!session.chatAvailable || session.isWorking)
            Button("지난 대화…") { session.showSessions = true }
            Divider()
            Button("사용량") { ui.showUsage = true }
            Button("메모리") { ui.showMemory = true }
        }
        // 보기 메뉴: 글자 크기(폰 앱 메뉴와 같은 네 가지, 같은 설정)
        CommandGroup(after: .toolbar) {
            MacTextScalePicker()
        }
    }

    private func newTab() {
        if session.newTabTools.isEmpty { session.newWindow() } else { ui.choosingTool = true }
    }

    private func step(_ d: Int) {
        guard let next = MacTabs.neighbor(of: session.windows, step: d) else { return }
        session.selectWindow(next)
    }
}

/// 탭 순서·찾기 계산(Mac/MacKeys.swift 의 MacTabs)이 tmux 탭 목록을 그대로 받게
extension TmuxWindow: MacTabItem {}

/// ⌘K 탭 찾기: 찾는 말을 쓰고 ↑↓ 로 고르고 ⏎ 로 옮김, Esc 로 닫음
struct MacTabFinder: View {
    @EnvironmentObject private var session: TerminalSession
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var picked = 0

    private var list: [TmuxWindow] { MacTabs.matches(session.windows, query: query) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundColor(Theme.muted)
                MacSearchField(text: $query, placeholder: String(localized: "탭 이름이나 번호"),
                               onMove: { d in
                                   let n = list.count
                                   if n > 0 { picked = min(max(picked + d, 0), n - 1) }
                               },
                               onSubmit: { if list.indices.contains(picked) { go(list[picked]) } },
                               onCancel: { dismiss() })
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 2) {
                        ForEach(Array(list.enumerated()), id: \.element.id) { i, w in
                            row(w, on: i == picked)
                                .id(w.id)
                                .contentShape(Rectangle())
                                .onTapGesture { go(w) }
                        }
                        if list.isEmpty {
                            Text("맞는 탭이 없어요").font(.system(size: 13)).foregroundColor(Theme.muted).padding(20)
                        }
                    }
                    .padding(8)
                }
                .onChange(of: picked) { i in if list.indices.contains(i) { proxy.scrollTo(list[i].id) } }
            }
            .frame(height: min(CGFloat(max(list.count, 1)) * 40 + 16, 380))
        }
        .frame(width: 520)
        .background(Theme.bg)
        .onChange(of: query) { _ in picked = 0 }
    }

    private func row(_ w: TmuxWindow, on: Bool) -> some View {
        HStack(spacing: 10) {
            Circle().fill(w.dotColor).frame(width: 8, height: 8)
            Text("\(w.index)").font(.system(size: 13, weight: .semibold).monospacedDigit()).foregroundColor(Theme.muted)
                .frame(width: 22, alignment: .trailing)
            Text(w.name).font(.system(size: 14)).foregroundColor(Theme.text).lineLimit(1)
            Spacer()
            if !w.model.isEmpty { Text(w.model).font(.system(size: 12)).foregroundColor(Theme.muted).lineLimit(1) }
            if w.index < 10 { Text("⌘\(w.index)").font(.system(size: 12).monospacedDigit()).foregroundColor(Theme.muted) }
        }
        .padding(.horizontal, 10)
        .frame(height: 38)
        .background(RoundedRectangle(cornerRadius: 8).fill(on ? Theme.surfaceHigh : .clear))
    }

    private func go(_ w: TmuxWindow) {
        session.selectWindow(w.index)
        dismiss()
    }
}

/// ⌘T 새 탭: 무엇을 켤지 고른다(사용자 결정 11-18: 열 때마다 고름). 숫자 키로 바로 고르고 ⏎ 는 첫 항목
struct MacNewTabSheet: View {
    @EnvironmentObject private var session: TerminalSession
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("새 탭에서 켤 것").font(.system(size: 15, weight: .semibold)).foregroundColor(Theme.text)
            ForEach(Array(session.newTabTools.enumerated()), id: \.element.id) { i, tool in
                Button { open(tool) } label: {
                    HStack {
                        Text(tool.title).font(.system(size: 14)).foregroundColor(Theme.text)
                        Spacer()
                        Text("\(i + 1)").font(.system(size: 12).monospacedDigit()).foregroundColor(Theme.muted)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .keyboardShortcut(i < 9 ? KeyEquivalent(Character(String(i + 1))) : KeyEquivalent(" "), modifiers: [])
            }
            HStack {
                Spacer()
                Button("취소") { dismiss() }.keyboardShortcut(.cancelAction)
                if let first = session.newTabTools.first {
                    Button("\(first.title) 열기") { open(first) }.keyboardShortcut(.defaultAction)
                }
            }
            .padding(.top, 4)
        }
        .padding(18)
        .frame(width: 360)
        .background(Theme.bg)
    }

    private func open(_ tool: TabTool) {
        session.newWindow(tool)
        dismiss()
    }
}

/// 찾는 칸: ↑↓·⏎·Esc 를 받는 한 줄 입력(macOS 13 에서도 화살표를 받으려고 AppKit 칸을 씀)
struct MacSearchField: NSViewRepresentable {
    @Binding var text: String
    var placeholder: String
    var onMove: (Int) -> Void
    var onSubmit: () -> Void
    var onCancel: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSTextField {
        let f = NSTextField()
        f.isBordered = false
        f.drawsBackground = false
        f.focusRingType = .none
        f.font = .systemFont(ofSize: 15)
        f.placeholderString = placeholder
        f.delegate = context.coordinator
        f.stringValue = text
        DispatchQueue.main.async { f.window?.makeFirstResponder(f) }
        return f
    }

    func updateNSView(_ f: NSTextField, context: Context) {
        context.coordinator.parent = self
        if f.stringValue != text, (f.currentEditor() as? NSTextView)?.hasMarkedText() != true { f.stringValue = text }
    }

    final class Coordinator: NSObject, NSTextFieldDelegate {
        var parent: MacSearchField
        init(_ parent: MacSearchField) { self.parent = parent }

        func controlTextDidChange(_ n: Notification) {
            guard let f = n.object as? NSTextField else { return }
            parent.text = f.stringValue
        }

        func control(_ control: NSControl, textView: NSTextView, doCommandBy sel: Selector) -> Bool {
            switch sel {
            case #selector(NSResponder.moveUp(_:)): parent.onMove(-1); return true
            case #selector(NSResponder.moveDown(_:)): parent.onMove(1); return true
            case #selector(NSResponder.insertNewline(_:)):
                if textView.hasMarkedText() { return false }
                parent.text = textView.string
                parent.onSubmit()
                return true
            case #selector(NSResponder.cancelOperation(_:)): parent.onCancel(); return true
            default: return false
            }
        }
    }
}

/// 글자 크기(대화 글의 배율, Typo.scale): 폰 앱 메뉴와 같은 네 가지. 바꾸면 창이 대화·입력창을 새로 그린다(MacMainView 의 .id)
struct MacTextScalePicker: View {
    @AppStorage(Typo.scaleKey) private var textScale: Double = 1

    var body: some View {
        Picker(selection: Binding(get: { textScale }, set: { Typo.scale = CGFloat($0); textScale = $0 })) {
            Text("아주 작게").tag(0.8)
            Text("작게").tag(0.9)
            Text("기본").tag(1.0)
            Text("크게").tag(1.15)
        } label: {
            Label("글자 크기", systemImage: "textformat.size")
        }
        .pickerStyle(.menu)
    }
}
