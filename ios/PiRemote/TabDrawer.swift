import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// 탭(tmux 창)의 pi 상태 색·글자. 맥 tmux 탭의 점 색과 같은 뜻.
enum TabStatus {
    static func color(_ s: String) -> Color {
        switch s {
        case "working": return Theme.accent        // 작업 중: 주황
        case "asking": return Theme.purple         // 답을 기다림: 보라
        case "yourturn": return Theme.green        // 끝남(아직 안 봄): 초록
        default: return Theme.muted.opacity(0.45)  // 쉬는 중
        }
    }

    static func label(_ s: String) -> String {
        switch s {
        case "working": return String(localized: "작업 중")
        case "asking": return String(localized: "답을 기다려요")
        case "yourturn": return String(localized: "끝났어요")
        default: return ""
        }
    }
}

/// 서랍 '맡긴 일' 칸의 글: 이름은 앞의 '⚙️ '(옛 탭은 'bg ')를 뗀 할 일, 그 아래 "작업 중 · 12분 · 메인 작업에서 시킴" 처럼
enum BackgroundText {
    /// 걸린 시간: "40초", "12분", "1시간 5분", "2일"
    static func duration(_ sec: Int) -> String {
        let s = max(0, sec)
        if s < 60 { return String(localized: "\(s)초") }
        if s < 3600 { return String(localized: "\(s / 60)분") }
        if s < 86400 {
            let m = s % 3600 / 60
            return m == 0 ? String(localized: "\(s / 3600)시간") : String(localized: "\(s / 3600)시간 \(m)분")
        }
        return String(localized: "\(s / 86400)일")
    }

    static func title(_ w: TmuxWindow) -> String {
        let n = stripMark(w.name)
        return n.isEmpty ? String(localized: "창 \(w.index)") : n
    }

    /// 뒤 탭 이름 앞 표시를 뗌: '⚙️ '(claude-remote/bg-launch.mjs BG_MARK), 변형 선택자 없는 '⚙ ', 12-08 전의 'bg '
    static func stripMark(_ name: String) -> String {
        for p in ["⚙️ ", "⚙ ", "bg "] where name.hasPrefix(p) { return String(name.dropFirst(p.count)) }
        return name
    }

    /// 뒤에서 도는 일(맥 연결부가 적은 "셸 1개 · 에이전트 2개")을 "백그라운드 작업 3" 처럼 종류를 따지지 않고 합한 수로. 없으면 ""
    static func jobs(_ s: String) -> String {
        if s.isEmpty { return "" }
        let n = s.split(separator: "·").compactMap { Int($0.filter(\.isNumber)) }.reduce(0, +)
        return n > 0 ? String(localized: "백그라운드 작업 \(n)") : String(localized: "백그라운드 작업")
    }
    /// 뒤에서 도는 일 수(맥 탭 줄의 작은 표시). 수를 모르면 1
    static func jobCount(_ s: String) -> Int {
        if s.isEmpty { return 0 }
        return max(1, s.split(separator: "·").compactMap { Int($0.filter(\.isNumber)) }.reduce(0, +))
    }

    /// 생각 깊이 → 짧은 한글(맥 화면의 '백그라운드: …' 줄과 같은 낱말, claude-remote/bg-launch.mjs thinkingKo). 모르는 값은 ""
    static func thinking(_ level: String) -> String {
        switch level {
        case "off": return String(localized: "생각 끔")
        case "minimal": return String(localized: "최소")
        case "low": return String(localized: "낮음")
        case "medium": return String(localized: "보통")
        case "high": return String(localized: "높음")
        case "xhigh": return String(localized: "매우 높음")
        case "max": return String(localized: "최대")
        default: return ""
        }
    }

    /// 상태(걸린 시간·끝난 때) · 시킨 쪽. now: 1970년부터 초. 뒤에서 도는 일은 줄 아래 따로 누르는 '백그라운드 작업 N ›'
    static func line(_ w: TmuxWindow, now: Int) -> String {
        guard let b = w.bg else { return "" }
        var parts: [String] = []
        switch w.status {
        case "working": parts.append(b.started > 0 ? String(localized: "작업 중 · \(duration(now - b.started))") : String(localized: "작업 중"))
        case "asking": parts.append(String(localized: "답을 기다려요"))
        default:
            if b.done > 0 { parts.append(now - b.done < 60 ? String(localized: "끝남 · 방금") : String(localized: "끝남 · \(duration(now - b.done)) 전")) }
            else if w.status == "yourturn" { parts.append(String(localized: "끝났어요")) }
            else { parts.append(String(localized: "쉬는 중")) }
        }
        let who = origin(by: b.by, from: b.from, fromName: b.fromName)
        if !who.isEmpty { parts.append(who) }
        return parts.joined(separator: " · ")
    }

    /// 시킨 쪽: "비서의 AI가 시킴"·"폰에서 시킴"·"단축어로 시킴"·"메인에서 시킴". 모르면 ""(서랍 줄과 맡긴 일 결과함이 같이 씀)
    static func origin(by: String, from: Int?, fromName: String) -> String {
        let src = fromName.isEmpty ? (from.map { String(localized: "창 \($0)") } ?? "") : fromName
        switch by {
        case "ai": return src.isEmpty ? String(localized: "AI가 시킴") : String(localized: "\(src)의 AI가 시킴")
        case "phone": return String(localized: "폰에서 시킴")
        case "shortcut": return String(localized: "단축어로 시킴")   // 단축어 동작 '맥의 AI 에게 일 시키기'(시킨 탭이 없음)
        default: return src.isEmpty ? "" : String(localized: "\(src)에서 시킴")
        }
    }
}

/// 왼쪽 위 서랍 버튼(☰). 다른 탭에 있는 상태마다 색 점을 오른쪽 위에 살짝 겹쳐 보인다(최대 3개).
/// 가장 급한 상태(답을 기다림 보라 > 끝남 초록 > 작업 중 주황)가 모서리 맨 위.
/// 지금 보는 탭은 화면에 이미 보이므로 빼고, 자세한 건 서랍에서 본다.
/// 백그라운드 탭은 답을 기다릴 때만 넣는다(일하는 동안 주황 점이 늘 켜져 있지 않게. 끝나면 폰 알림과 시킨 탭의 결과 요약으로 알려 줌)
struct TabDrawerButton: View {
    let windows: [TmuxWindow]
    let action: () -> Void

    private var others: [TmuxWindow] { windows.filter { !$0.active && ($0.bg == nil || $0.status == "asking") } }

    /// 알림 점에 쓸 상태들(급한 순서). 없으면 점 없음
    private var badges: [String] {
        ["asking", "yourturn", "working"].filter { s in others.contains { $0.status == s } }
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: "line.3.horizontal")
                .font(.system(size: 16, weight: .semibold))
                .foregroundColor(Theme.text)
                .frame(width: 40, height: 40)
                .background(Circle().fill(Theme.surfaceHigh))
                .overlay(alignment: .topTrailing) {
                    if !badges.isEmpty {
                        // 왼쪽부터 덜 급한 순서, 오른쪽(모서리)일수록 위에 겹침
                        HStack(spacing: -5) {
                            ForEach(Array(badges.reversed().enumerated()), id: \.element) { i, s in
                                Circle()
                                    .fill(TabStatus.color(s))
                                    .frame(width: 11, height: 11)
                                    .overlay(Circle().stroke(Theme.bg, lineWidth: 2))
                                    .zIndex(Double(i))
                            }
                        }
                        .offset(x: 1, y: -1)
                    }
                }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("drawerButton")
        .accessibilityLabel(summary)
        .accessibilityValue("\(windows.count)")
    }

    /// "탭 목록, 다른 탭: 답을 기다림 1, 작업 중 1"(VoiceOver·시험용)
    private var summary: String {
        let parts = [("asking", String(localized: "답을 기다림")), ("yourturn", String(localized: "끝남")), ("working", String(localized: "작업 중"))].compactMap { key, name -> String? in
            let n = others.filter { $0.status == key }.count
            return n > 0 ? "\(name) \(n)" : nil
        }
        return parts.isEmpty ? String(localized: "탭 목록") : String(localized: "탭 목록, 다른 탭: ") + parts.joined(separator: ", ")
    }
}

/// 새 탭에서 무엇을 켤지 고르는 항목들(메뉴 안에 넣어 쓴다: 서랍의 + 와 … 메뉴의 '새 창 열기'). 사용자 결정 11-18: 열 때마다 고름
struct NewTabChoices: View {
    @ObservedObject var session: TerminalSession

    var body: some View {
        ForEach(session.newTabTools) { tool in
            Button(tool.title) {
                session.newWindow(tool)
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
        }
    }
}

/// 왼쪽 서랍(Claude 앱 방식): 탭을 세로로 이름·상태와 함께. 맨 위 새 탭, 아래 지난 대화·연결 설정.
/// - 탭을 누르면 그 탭으로, 길게 누르면 이름 바꾸기·닫기
/// - 백그라운드 탭(/bgtab·AI·폰이 맡긴 일)은 아래 '맡긴 일' 칸에 따로(12-09 '백그라운드'에서 바꿈: 탭 아래 '백그라운드 작업 N'과 헷갈려서): 할 일·상태·걸린 시간·시킨 탭, 끝난 탭은 30분 뒤 저절로 닫힘(지금 닫기 단추)
/// - 탭 안에서 뒤에서 도는 일(Claude Code 의 셸·에이전트 등)이 있으면 그 줄 아래 합한 수로 "백그라운드 작업 3 ›".
///   누르면 그 탭으로 가서 작업 목록(이름·걸린 시간·셸의 최근 출력, 종료)을 연다
struct TabDrawer: View {
    @ObservedObject var session: TerminalSession
    let onSelect: (Int) -> Void
    let onJobs: (TmuxWindow) -> Void
    let onRename: (TmuxWindow) -> Void
    let onCloseWindow: (TmuxWindow) -> Void
    let onCloseFinished: () -> Void
    let onPastSessions: () -> Void
    /// 연결 설정(폰). 맥 앱은 같은 맥에 붙어 있어 nil 로 줄을 뺀다
    let onSettings: (() -> Void)?
    let onUsage: () -> Void
    /// 새 탭(+). 맥 앱은 자기 고르기 창(⌘T 와 같은 창)을 연다. nil 이면 폰처럼 + 에서 바로 메뉴
    var onNewTab: (() -> Void)? = nil
    /// 맡긴 일 결과함 열기(12-09). nil 이면 결과함 줄을 뺀다
    var onDelegated: (() -> Void)? = nil

    /// 비서 탭은 맨 위에 따로 고정하므로 보통 탭 목록에서는 뺀다(12-08)
    private var assistantTab: TmuxWindow? { session.windows.first { $0.assistant && $0.bg == nil } }
    private var mainTabs: [TmuxWindow] { session.windows.filter { $0.bg == nil && !$0.assistant } }
    private var bgTabs: [TmuxWindow] { session.windows.filter { $0.bg != nil } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("탭")
                    .font(.system(size: Typo.title, weight: .semibold))
                    .foregroundColor(Theme.text)
                Spacer()
                // 새 탭: 누르면 무엇을 켤지 고른다. 고를 것을 알려 주지 않는 예전 맥 브리지에서는 전처럼 바로 연다
                if let onNewTab {
                    Button(action: onNewTab) { newTabIcon }
                        .buttonStyle(.plain)
                        .help(String(localized: "새 탭 (⌘T)"))
                        .accessibilityLabel(Text("새 탭"))
                        .accessibilityIdentifier("drawerNewTab")
                } else if session.newTabTools.isEmpty {
                    Button {
                        session.newWindow()
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    } label: { newTabIcon }
                    .accessibilityIdentifier("drawerNewTab")
                } else {
                    Menu { NewTabChoices(session: session) } label: { newTabIcon }
                        .accessibilityIdentifier("drawerNewTab")
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 10)

            ScrollView {
                VStack(spacing: 2) {
                    // 비서 탭은 늘 맨 위(기다릴 때도 자리는 그대로, 상태 글만 보라). 그 아래 다른 탭들과 띄움
                    if let a = assistantTab {
                        row(a).padding(.bottom, mainTabs.isEmpty ? 0 : 8)
                    }
                    // 답·허락을 기다리는 탭은 맨 위 '기다리는 탭' 묶음으로(12-08 디자인 C안). 없으면 전처럼 번호 차례만
                    let waiting = mainTabs.filter { $0.status == "asking" }
                    if waiting.isEmpty {
                        ForEach(mainTabs) { w in row(w) }
                    } else {
                        sectionTitle(String(localized: "기다리는 탭 \(waiting.count)"), color: Theme.purple, id: "drawerWaitingTitle")
                        ForEach(waiting) { w in row(w) }
                        let others = mainTabs.filter { $0.status != "asking" }
                        if !others.isEmpty {
                            sectionTitle(String(localized: "다른 탭"), color: Theme.muted, id: "drawerOtherTitle")
                                .padding(.top, 10)
                            ForEach(others) { w in row(w) }
                        }
                    }
                    // 맡긴 일 탭이 모두 닫혀도 모아 둔 결과가 있으면 칸을 남겨 결과함으로 가게
                    if !bgTabs.isEmpty || (onDelegated != nil && session.delegatedCount > 0) { backgroundSection }
                }
                .padding(.horizontal, 8)
            }

            Rectangle().fill(Theme.border).frame(height: 1)
            let usageItems = UsageSummary.items(session.usage)
            // 탭 목록 바로 아래: 계정마다 이번 주 사용량 가로 막대(12-08 사용자, 12-09 지난 대화 위로 옮김. 맥 사이드바도 같음)
            if !usageItems.isEmpty {
                UsageBars(items: usageItems, onTap: onUsage)
                    .padding(.horizontal, 8)
                    #if os(macOS)
                    .help(UsageSummary.detail(usageItems))   // 맥: 마우스를 올리면 모델별 한도·초기화 때
                    #endif
                Rectangle().fill(Theme.border).frame(height: 1)
            }
            VStack(spacing: 2) {
                // 사용량을 아직 받지 못했으면 메뉴 줄로(사용량 화면으로 가는 길은 남김). 받으면 위 막대가 그 자리를 맡음
                if usageItems.isEmpty {
                    menuRow(String(localized: "사용량"), icon: "chart.bar", id: "drawerUsage", action: onUsage)
                }
                menuRow(String(localized: "지난 대화"), icon: "clock.arrow.circlepath", id: "drawerPast", action: onPastSessions)
                if let onSettings {
                    menuRow(String(localized: "연결 설정"), icon: "gearshape", id: "drawerSettings", action: onSettings,
                            status: connectionBadge)
                }
            }
            .padding(8)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Theme.bg.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("drawer")
    }

    /// 묶음 머리 글('기다리는 탭 2'·'다른 탭')
    private func sectionTitle(_ text: String, color: Color, id: String) -> some View {
        Text(text)
            .font(.system(size: Typo.caption + 1, weight: .semibold))
            .foregroundColor(color)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .accessibilityIdentifier(id)
    }

    /// 연결 설정 줄 오른쪽의 연결 상태(연결됨 초록 · 연결 중 회색). 그 밖에는 위 줄 상태가 알려 줌
    private var connectionBadge: (String, Color)? {
        switch session.status {
        case .connected: return (String(localized: "연결됨"), Theme.green)
        case .connecting: return (String(localized: "연결 중"), Theme.muted)
        default: return nil
        }
    }

    private var newTabIcon: some View {
        Image(systemName: "plus")
            .font(.system(size: 17, weight: .semibold))
            .foregroundColor(Theme.text)
            .frame(width: 40, height: 40)
            .background(Circle().fill(Theme.surfaceHigh))
    }

    /// 아래 '맡긴 일' 칸: 머리(개수·끝난 탭 지금 닫기)와 줄들. 걸린 시간은 서랍이 열려 있는 동안 30초마다 다시 셈
    private var backgroundSection: some View {
        let finished = bgTabs.filter(\.finishedBackground).count
        return VStack(spacing: 2) {
            HStack(spacing: 8) {
                Text(bgTabs.isEmpty ? String(localized: "맡긴 일") : String(localized: "맡긴 일 \(bgTabs.count)"))
                    .font(.system(size: Typo.caption + 1, weight: .semibold))
                    .foregroundColor(Theme.muted)
                    .accessibilityIdentifier("drawerBgTitle")
                Spacer(minLength: 0)
                // 끝난 탭은 30분 쉬면 맥이 저절로 닫는다(12-08). 그 전에 치우고 싶을 때만 누르는 작은 글자 단추
                if finished > 0 {
                    Button(action: onCloseFinished) {
                        HStack(spacing: 4) {
                            Image(systemName: "xmark").font(.system(size: 10, weight: .bold))
                            Text("끝난 \(finished)개 지금 닫기")
                        }
                        .font(.system(size: Typo.caption + 1, weight: .medium))
                        .foregroundColor(Theme.accent)
                        .padding(.vertical, 4)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help(Text("끝난 탭은 30분 쉬면 저절로 닫혀요"))
                    .accessibilityIdentifier("bgCloseFinished")
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 14)
            .padding(.bottom, 4)
            if let onDelegated, session.delegatedCount > 0 { inboxRow(onDelegated) }
            TimelineView(.periodic(from: .now, by: 30)) { ctx in
                let now = Int(ctx.date.timeIntervalSince1970)
                VStack(spacing: 2) {
                    ForEach(bgTabs) { w in row(w, now: now) }
                }
            }
        }
    }

    /// '맡긴 일' 칸 머리 아래 결과함 줄: 안 본 결과가 있으면 주황 '새 결과 N', 없으면 모아 둔 수
    private func inboxRow(_ action: @escaping () -> Void) -> some View {
        let unread = session.delegatedUnread
        return Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: unread > 0 ? "tray.full.fill" : "tray.full")
                    .font(.system(size: 15))
                    .foregroundColor(unread > 0 ? Theme.accent : Theme.muted)
                    .frame(width: 22)
                Text("결과함")
                    .font(.system(size: Typo.row))
                    .foregroundColor(Theme.text)
                Spacer(minLength: 4)
                if unread > 0 {
                    Text("새 결과 \(unread)")
                        .font(.system(size: Typo.caption, weight: .semibold))
                        .foregroundColor(.white)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Theme.accent))
                } else {
                    Text("\(session.delegatedCount)개")
                        .font(.system(size: Typo.caption))
                        .foregroundColor(Theme.muted)
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(Theme.muted)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(unread > 0 ? String(localized: "결과함, 새 결과 \(unread)") : String(localized: "결과함")))
        .accessibilityIdentifier("delegatedOpen")
    }

    /// 탭 한 줄: 상태 그림, 이름, 그 아래 글(보통 탭: 상태, 백그라운드 탭: BackgroundText.line과 그 아래 모델·생각 깊이).
    /// 뒤에서 도는 일이 있으면 그 아래 따로 누르는 '백그라운드 작업 N ›'(줄 단추 안에 단추를 겹치지 않게 둘로 나눔)
    private func row(_ w: TmuxWindow, now: Int = 0) -> some View {
        let isBg = w.bg != nil
        #if os(macOS)
        // 맥: 보통 탭은 한 줄(상태는 왼쪽 그림 색, 마우스를 올리면 글), 뒤에서 도는 일은 같은 줄의 작은 표시(12-08 사용자: 목록이 세로로 김)
        let compact = !isBg
        #else
        let compact = false
        #endif
        let title = isBg ? BackgroundText.title(w) : (w.name.isEmpty ? String(localized: "창 \(w.index)") : w.name)
        let sub = isBg ? BackgroundText.line(w, now: now) : compact ? "" : TabStatus.label(w.status)
        let jobs = BackgroundText.jobs(w.jobs)
        let subColor: Color = {
            if w.status == "working" || w.status == "asking" { return TabStatus.color(w.status) }
            if isBg { return Theme.muted }   // 끝남·쉬는 중인 백그라운드 줄은 흐린 글
            return TabStatus.color(w.status)   // 끝났어요는 초록
        }()
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                onSelect(w.index)
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            } label: {
                HStack(spacing: 12) {
                    statusIcon(w).frame(width: 22, height: 22)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                            .font(.system(size: Typo.row, weight: w.active ? .semibold : .regular))
                            .foregroundColor(Theme.text)
                            .lineLimit(1)
                        if !sub.isEmpty {
                            Text(sub)
                                .font(.system(size: Typo.caption + 1, weight: w.status == "asking" ? .semibold : .regular))
                                .foregroundColor(subColor)
                                .lineLimit(2)
                        }
                    }
                    Spacer(minLength: 0)
                    modelColumn(w)
                    #if os(macOS)
                    // 같은 줄 작업 표시 자리(표시는 줄 단추 위에 따로 얹어 누를 수 있게: 단추 안에 단추를 겹치지 않음)
                    if compact, !jobs.isEmpty { Color.clear.frame(width: 38, height: 1) }
                    // 맥: ⌘0~⌘9 로 그 탭(메뉴 막대 '탭' 메뉴와 같은 번호)
                    if w.index < 10 {
                        Text(verbatim: "⌘\(w.index)")
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundColor(Theme.muted.opacity(0.7))
                    }
                    #endif
                }
                .padding(.horizontal, 12)
                .padding(.top, compact ? 8 : 10)
                .padding(.bottom, compact ? 8 : jobs.isEmpty ? 10 : 2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("tab-\(w.index)")
            .accessibilityValue(w.active ? "선택됨" : "")
            #if os(macOS)
            .help(compact ? TabStatus.label(w.status) : "")
            .overlay(alignment: .trailing) {
                if compact, !jobs.isEmpty {
                    Button { onJobs(w) } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "gearshape.2").font(.system(size: 10, weight: .semibold))
                            Text(verbatim: "\(BackgroundText.jobCount(w.jobs))").font(.system(size: 11, weight: .semibold).monospacedDigit())
                        }
                        .foregroundColor(Theme.accent)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Capsule().fill(Theme.accent.opacity(0.12)))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help(jobs)
                    .padding(.trailing, w.index < 10 ? 44 : 12)   // ⌘번호 앞
                    .accessibilityIdentifier("tab-jobs-\(w.index)")
                }
            }
            #endif
            if !jobs.isEmpty, !compact {
                Button {
                    onJobs(w)
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                } label: {
                    HStack(spacing: 4) {
                        Text(jobs)
                        Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold))
                    }
                    .font(.system(size: Typo.caption + 1))
                    .foregroundColor(Theme.accent)
                    .padding(.leading, 12 + 22 + 12)   // 상태 그림 칸만큼 들여 이름과 줄을 맞춤
                    .padding(.trailing, 12)
                    .padding(.top, 2)
                    .padding(.bottom, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("tab-jobs-\(w.index)")
            }
        }
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(w.active ? (w.status == "asking" ? Theme.purpleChip : Theme.surfaceHigh) : .clear))
        .opacity(w.finishedBackground && !w.active ? 0.6 : 1)   // 끝난 백그라운드 탭은 흐리게
        .contextMenu {
            Button { onRename(w) } label: { Label("이름 바꾸기", systemImage: "pencil") }
            if w.bg == nil {
                if w.assistant {
                    Button { session.setAssistant(w.index, on: false) } label: { Label("비서에서 빼기", systemImage: "sparkles") }
                } else {
                    Button { session.setAssistant(w.index, on: true) } label: { Label("비서로 정하기", systemImage: "sparkles") }
                }
            }
            Button(role: .destructive) { onCloseWindow(w) } label: {
                Label("창 닫기", systemImage: "xmark.square")
            }
        }
    }

    /// 그 탭의 모델·생각 깊이: 줄 맨 오른쪽 작은 두 줄(위 'Opus 5.5', 아래 '매우 높음'). 모르면 없음(12-09 사용자: 각 세션 맨 오른쪽 끝)
    @ViewBuilder private func modelColumn(_ w: TmuxWindow) -> some View {
        if !w.model.isEmpty {
            let depth = BackgroundText.thinking(w.thinking)
            VStack(alignment: .trailing, spacing: 1) {
                Text(verbatim: InputBar.modelName(w.model))
                if !depth.isEmpty { Text(verbatim: depth) }
            }
            .font(.system(size: Typo.caption - 2))
            .foregroundColor(Theme.muted)
            .lineLimit(1)
            .fixedSize()
        }
    }

    @ViewBuilder
    private func statusIcon(_ w: TmuxWindow) -> some View {
        switch w.status {
        case "working":
            ProgressView().tint(Theme.accent).scaleEffect(0.75)
        case "asking":
            Image(systemName: "questionmark.circle.fill")
                .font(.system(size: 17))
                .foregroundColor(Theme.purple)
        default:
            if w.assistant {
                // 비서 탭: 쉬거나 끝났을 때 반짝이 표시(끝나고 아직 안 봤으면 초록)
                Image(systemName: "sparkles")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundColor(w.status == "yourturn" ? Theme.green : Theme.accent)
            } else if (w.bg?.done ?? 0) > 0 {
                // 끝난 백그라운드 탭(결과는 시킨 탭에 보냄)
                Image(systemName: "checkmark.circle")
                    .font(.system(size: 16))
                    .foregroundColor(Theme.green)
            } else if w.status == "yourturn" {
                Circle().fill(Theme.green).frame(width: 9, height: 9)
            } else {
                Circle().stroke(Theme.muted.opacity(0.5), lineWidth: 1.5).frame(width: 9, height: 9)
            }
        }
    }

    private func menuRow(_ title: String, icon: String, id: String, action: @escaping () -> Void,
                         status: (String, Color)? = nil) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 16))
                    .foregroundColor(Theme.muted)
                    .frame(width: 22)
                Text(title)
                    .font(.system(size: Typo.row))
                    .foregroundColor(Theme.text)
                Spacer(minLength: 8)
                if let (label, color) = status {
                    HStack(spacing: 5) {
                        Circle().fill(color).frame(width: 7, height: 7)
                        Text(label).font(.system(size: Typo.caption, weight: .medium))
                    }
                    .foregroundColor(color)
                    .accessibilityIdentifier("\(id)Status")
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}

/// 서랍 높이 재기(사용량 카드를 둘 자리가 있는지)

/// 위 줄의 '승인 기다림'·'답 기다림' 알약(12-08 디자인 C안: 사용자를 기다리는 것은 모두 보라).
/// 기다리는 것이 없으면 그리지 않는다. 폰 위 줄(제목 아래)과 맥 창 도구 막대가 함께 쓴다
struct WaitingPill: View {
    @ObservedObject var meta: ChatMeta
    /// 맥이 알려 온 이 탭 상태가 '답을 기다림'(asking)인지. 대화 기록이 없는 탭(터미널만)에서도 뜨게
    var tabAsking: Bool = false

    var body: some View {
        if let label = Self.label(meta: meta, tabAsking: tabAsking) {
            HStack(spacing: 4) {
                Image(systemName: "questionmark.circle.fill").font(.system(size: 11, weight: .semibold))
                Text(label).font(.system(size: 12.5, weight: .semibold)).lineLimit(1)
            }
            .foregroundColor(Theme.purple)
            .padding(.leading, 6)
            .padding(.trailing, 8)
            .padding(.vertical, 2)
            .background(Capsule().fill(Theme.purpleChip))
            .fixedSize()
            .accessibilityIdentifier("waitingPill")
        }
    }

    static func label(meta: ChatMeta, tabAsking: Bool) -> String? {
        if !meta.approvals.isEmpty { return String(localized: "승인 기다림") }
        if !meta.questions.isEmpty || tabAsking { return String(localized: "답 기다림") }
        return nil
    }
}

/// 맡긴 일 결과함(12-09 사용자: 맡긴 일 결과를 놓치지 않게, 알림을 누르면 그것만 따로 보기).
/// 새것부터, 안 본 것은 주황 점. 누르면 결과 전문이 펼쳐지고 본 것으로. 알림으로 열면 그 결과가 펼쳐져 있다.
/// 맡긴 일 탭이 아직 열려 있으면 '그 탭 열기', 시킨 탭이 있으면 그 탭으로. 결과는 맥이 7일 모아 둔다(server/delegated.mjs)
struct DelegatedInbox: View {
    @ObservedObject var session: TerminalSession
    @Environment(\.dismiss) private var dismiss
    @State private var open: Set<String> = []

    var body: some View {
        NavigationStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.bg)
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                #if os(macOS)
                .navigationTitle(Text("맡긴 일 결과"))
                #endif
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        CloseCircle(id: "delegatedClose") { dismiss() }
                    }
                    ToolbarItem(placement: .principal) {
                        Text("맡긴 일 결과")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundColor(Theme.text)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        if session.delegatedUnread > 0 {
                            Button("모두 읽음") { session.markDelegatedRead("all") }
                                .font(.system(size: 15, weight: .medium))
                                .accessibilityIdentifier("delegatedReadAll")
                        }
                    }
                }
        }
        .tint(Theme.text)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .modifier(SheetStyle())
        .onAppear { session.requestDelegated() }
        .onChange(of: session.status) { s in
            if s == .connected { session.requestDelegated() }   // 연결이 늦게 붙으면 그때 불러옴
        }
        .onDisappear { session.delegatedFocus = nil }
    }

    @ViewBuilder
    private var content: some View {
        if let items = session.delegatedItems {
            if items.isEmpty {
                Text("맡긴 일 결과가 없어요")
                    .font(.system(size: Typo.row))
                    .foregroundColor(Theme.muted)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            Text("결과는 맥에 7일 남아요")
                                .font(.system(size: Typo.caption))
                                .foregroundColor(Theme.muted)
                                .padding(.horizontal, 20)
                                .padding(.vertical, 8)
                            ForEach(items) { it in
                                row(it).id(it.id)
                                Rectangle().fill(Theme.border).frame(height: 0.5).padding(.leading, 20)
                            }
                        }
                        .padding(.bottom, 24)
                    }
                    .onAppear { focus(items, proxy) }
                    .onChange(of: items) { list in focus(list, proxy) }
                }
            }
        } else {
            ProgressView()
        }
    }

    /// 알림으로 열었으면 그 결과를 펼치고 그리로 내림(한 번만)
    private func focus(_ items: [DelegatedItem], _ proxy: ScrollViewProxy) {
        guard let want = session.delegatedFocus, let it = Self.focused(want, in: items) else { return }
        let id = it.id
        session.delegatedFocus = nil
        open.insert(id)
        if !it.read { session.markDelegatedRead(id) }
        DispatchQueue.main.async { withAnimation { proxy.scrollTo(id, anchor: .top) } }
    }

    /// 펼칠 결과: 결과 번호, 또는 채팅의 결과 카드가 준 'match:<탭>|<이름>'(목록은 새것부터라 처음 맞는 것이 가장 최근)
    static func focused(_ want: String, in items: [DelegatedItem]) -> DelegatedItem? {
        guard want.hasPrefix("match:") else { return items.first { $0.id == want } }
        let rest = want.dropFirst("match:".count)
        guard let bar = rest.firstIndex(of: "|") else { return nil }
        let window = Int(rest[..<bar]) ?? -1
        let name = String(rest[rest.index(after: bar)...])
        return items.first { $0.name == name && (window < 0 || $0.window == window) } ?? items.first { $0.name == name }
    }

    /// 접힌 결과의 미리보기: 빈 줄·코드 울타리를 건너뛴 첫 줄에서 꾸밈 기호(제목 #·목록 -·인용 >·굵게 **·코드 `)를 뗀 글
    static func previewLine(_ text: String) -> String? {
        for raw in text.split(separator: "\n") {
            var s = raw.trimmingCharacters(in: .whitespaces)
            if s.isEmpty || s.hasPrefix("```") || s.allSatisfy({ "-=*_|".contains($0) }) { continue }
            s = s.replacingOccurrences(of: #"^(#{1,6}|[-*+]|\d+[.)]|>)\s+"#, with: "", options: .regularExpression)
            s = s.replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "`", with: "")
            if !s.isEmpty { return s }
        }
        return nil
    }

    private func toggle(_ it: DelegatedItem) {
        if open.contains(it.id) { open.remove(it.id) } else {
            open.insert(it.id)
            if !it.read { session.markDelegatedRead(it.id) }
        }
    }

    /// "끝남 · 3시간 전 · 12분 걸림 · 비서의 AI가 시킴"
    private func meta(_ it: DelegatedItem, now: Int) -> String {
        let ago = now - Int(it.at / 1000)
        var parts = [it.ok ? String(localized: "끝남") : String(localized: "멈춤"),
                     ago < 60 ? String(localized: "방금") : String(localized: "\(BackgroundText.duration(ago)) 전")]
        if it.durationSec >= 60 { parts.append(String(localized: "\(BackgroundText.duration(it.durationSec)) 걸림")) }
        let who = BackgroundText.origin(by: it.by, from: it.from, fromName: it.fromName)
        if !who.isEmpty { parts.append(who) }
        return parts.joined(separator: " · ")
    }

    /// 아직 열려 있는 그 맡긴 일 탭(번호가 다른 탭에 다시 쓰였을 수 있어 이름도 견줌)
    private func liveTab(_ it: DelegatedItem) -> TmuxWindow? {
        guard let w = it.window else { return nil }
        return session.windows.first { $0.index == w && $0.bg != nil && BackgroundText.stripMark($0.name) == it.name }
    }

    /// 시킨 탭(아직 있으면)
    private func originTab(_ it: DelegatedItem) -> TmuxWindow? {
        guard let f = it.from else { return nil }
        return session.windows.first { $0.index == f && (it.fromName.isEmpty || $0.name == it.fromName) }
    }

    private func row(_ it: DelegatedItem) -> some View {
        let expanded = open.contains(it.id)
        return VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation(.easeOut(duration: 0.15)) { toggle(it) } } label: {
                HStack(alignment: .top, spacing: 10) {
                    Circle()
                        .fill(it.read ? Color.clear : Theme.accent)
                        .frame(width: 8, height: 8)
                        .padding(.top, 7)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(it.name.isEmpty ? String(localized: "맡긴 일") : it.name)
                            .font(.system(size: Typo.row, weight: it.read ? .regular : .semibold))
                            .foregroundColor(Theme.text)
                            .multilineTextAlignment(.leading)
                        TimelineView(.periodic(from: .now, by: 30)) { ctx in
                            Text(meta(it, now: Int(ctx.date.timeIntervalSince1970)))
                                .font(.system(size: Typo.caption))
                                .foregroundColor(it.ok ? Theme.muted : Theme.red)
                        }
                        if !expanded, let first = Self.previewLine(it.text) {
                            Text(first)
                                .font(.system(size: Typo.caption + 1))
                                .foregroundColor(Theme.muted)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                    }
                    Spacer(minLength: 0)
                    Image(systemName: expanded ? "chevron.up" : "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(Theme.muted)
                        .padding(.top, 5)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(expanded ? "delegatedRowOpen" : "delegatedRow")
            if expanded {
                MarkdownView(text: it.text.isEmpty ? String(localized: "결과 글이 없어요") : it.text)
                    .padding(.leading, 18)
                    .accessibilityIdentifier("delegatedText")
                HStack(spacing: 8) {
                    if let w = liveTab(it) {
                        pill(String(localized: "그 탭 열기"), icon: "arrow.up.right.square", id: "delegatedOpenTab") {
                            dismiss()
                            session.selectWindow(w.index)
                        }
                    }
                    if let f = originTab(it) {
                        pill(String(localized: "\(f.name.isEmpty ? String(localized: "창 \(f.index)") : f.name) 탭으로"), icon: "arrowshape.turn.up.left", id: "delegatedOrigin") {
                            dismiss()
                            session.selectWindow(f.index)
                        }
                    }
                    Spacer(minLength: 0)
                    CopyButton(text: it.text, label: String(localized: "결과 복사"))
                }
                .padding(.leading, 18)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    private func pill(_ title: String, icon: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: icon).font(.system(size: 12, weight: .semibold))
                Text(title).lineLimit(1)
            }
            .font(.system(size: Typo.caption + 1, weight: .medium))
            .foregroundColor(Theme.text)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Capsule().fill(Theme.surfaceHigh))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}
