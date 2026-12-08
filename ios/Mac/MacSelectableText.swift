import AppKit
import SwiftUI

/// 답 글의 이어진 덩어리(문단·제목·목록 줄)를 맥 글 보기 하나로 그린다: 끌어서 여러 문단에 걸쳐 고르고 ⌘C 로 복사한다.
/// 대화창 안이면 대화창의 고르기 묶음(MacChatSelection)에 들어가, 한 덩어리에서 시작한 끌기가 다른 덩어리·코드 칸·표·내 말풍선까지 이어진다.
/// 폰의 SelectableText(UITextView)와 같은 이름·같은 입력이라 MarkdownView 를 그대로 함께 쓴다(맥에만 있는 설정은 기본값이 있음)
struct SelectableText: NSViewRepresentable {
    let content: MarkdownText.Content
    /// 글 폭에 맞춰 줄인다(말풍선). 아니면 받은 폭을 다 쓴다
    var hugsWidth = false
    /// 복사할 때 탭을 빈칸으로(목록 표시 뒤의 칸 띄움). 코드·표는 그대로 둔다
    var tabsAsSpaces = true
    /// 묶음으로 복사할 때 위 덩어리와 빈 줄 없이 줄만 바꿔 잇는다(표의 머리줄 아래)
    var tight = false
    /// 오른쪽 클릭 메뉴 맨 위에 더할 것(말풍선의 '메시지 복사'·'여기서 다시 하기')
    var extraMenu: [MacMenuAction] = []

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> MacSelectableTextView {
        let v = MacSelectableTextView()
        v.delegate = context.coordinator
        return v
    }

    func updateNSView(_ v: MacSelectableTextView, context: Context) {
        context.coordinator.openURL = context.environment.openURL
        v.hugsWidth = hugsWidth
        v.tabsAsSpaces = tabsAsSpaces
        v.tight = tight
        v.extraMenu = extraMenu
        v.join(context.environment.macChatSelection)
        v.show(content)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView v: MacSelectableTextView, context: Context) -> CGSize? {
        v.hugsWidth = hugsWidth
        v.show(content)
        return v.fittingSize(width: proposal.width)
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        /// 화면의 링크 열기(맥 그림 경로는 앱의 그림 보기, 나머지는 브라우저 등. ChatView 가 정함)
        var openURL: OpenURLAction?

        func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
            guard let url = (link as? URL) ?? (link as? String).flatMap(URL.init(string:)) else { return false }
            if let openURL { openURL(url) } else { NSWorkspace.shared.open(url) }
            return true
        }
    }
}

/// 오른쪽 클릭 메뉴에 더할 항목
struct MacMenuAction {
    let title: String
    let run: () -> Void
}

final class MacSelectableTextView: NSTextView {
    /// 글 보기가 붙들지 않는 글 저장소를 대신 붙든다(TextKit 1 을 직접 짜서 씀)
    private let storage: NSTextStorage
    private(set) var shown: MarkdownText.Content?
    private var sized: (width: CGFloat, hug: Bool, size: CGSize)?
    var hugsWidth = false
    var tabsAsSpaces = true
    var tight = false
    var extraMenu: [MacMenuAction] = []
    /// 들어 있는 대화창 고르기 묶음(없으면 이 글 보기 혼자 고름)
    private(set) weak var group: MacChatSelection?
    /// 묶음이 고른 곳으로 칠해 둔 범위와 그때의 색(진한·흐린)
    private var painted: (range: NSRange, active: Bool)?
    /// 복사할 곳(시험은 따로 쓰는 대지로 바꾼다: 사용자의 클립보드를 건드리지 않게)
    static var pasteboard: NSPasteboard = .general

    init() {
        let s = NSTextStorage(), lm = NSLayoutManager()
        let tc = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        tc.widthTracksTextView = true
        tc.lineFragmentPadding = 0
        s.addLayoutManager(lm)
        lm.addTextContainer(tc)
        storage = s
        super.init(frame: .zero, textContainer: tc)
        isEditable = false
        isSelectable = true
        isRichText = true
        drawsBackground = false
        textContainerInset = .zero
        // 크기는 SwiftUI 가 정한다(글 보기가 스스로 늘어나지 않게)
        isVerticallyResizable = false
        isHorizontallyResizable = false
        isAutomaticLinkDetectionEnabled = false
        linkTextAttributes = [.foregroundColor: MarkdownText.Colors.accent, .cursor: NSCursor.pointingHand]
    }

    override init(frame frameRect: NSRect, textContainer container: NSTextContainer?) {
        storage = NSTextStorage()
        super.init(frame: frameRect, textContainer: container)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) 은 쓰지 않음") }

    /// 글 길이(글자 수, NSString 기준)
    var length: Int { storage.length }

    /// 글이 바뀌었을 때만 새로 넣는다(넣으면 고른 영역이 풀리므로, 쓰는 중인 답이 자라도 고른 곳은 되살림)
    func show(_ c: MarkdownText.Content) {
        if shown?.key == c.key { return }
        let keep = selectedRange()
        if painted != nil {
            layoutManager?.removeTemporaryAttribute(.backgroundColor, forCharacterRange: NSRange(location: 0, length: storage.length))
            painted = nil
        }
        storage.setAttributedString(c.text)
        shown = c
        if keep.length > 0, NSMaxRange(keep) <= c.text.length { setSelectedRange(keep) }
        sized = nil
        group?.repaint(self)
    }

    /// 주어진 폭에서 글이 차지하는 크기(폭을 모르면 한 줄로 늘어놓은 폭, 말풍선은 가장 긴 줄의 폭). 글 보기의 배치를 흔들지 않게 따로 재고, 폭마다 기억한다
    func fittingSize(width: CGFloat?) -> CGSize {
        let w = width.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? .greatestFiniteMagnitude
        if let sized, sized.width == w, sized.hug == hugsWidth { return sized.size }
        let s = NSTextStorage(attributedString: shown?.text ?? NSAttributedString())
        let lm = NSLayoutManager()
        let tc = NSTextContainer(size: CGSize(width: w, height: .greatestFiniteMagnitude))
        tc.lineFragmentPadding = 0
        s.addLayoutManager(lm)
        lm.addTextContainer(tc)
        lm.ensureLayout(for: tc)
        let used = lm.usedRect(for: tc)
        let fit = w == .greatestFiniteMagnitude || hugsWidth ? min(w, ceil(used.width)) : w
        let size = CGSize(width: fit, height: ceil(used.height))
        sized = (w, hugsWidth, size)
        return size
    }

    // MARK: - 대화창 묶음 고르기

    func join(_ g: MacChatSelection?) {
        guard g !== group else { return }
        group?.remove(self)
        group = g
        g?.add(self)
    }

    /// 꾸밈 없는 글(목록 표시 뒤의 칸 띄움은 빈칸으로. 코드·표는 그대로)
    func plain(_ r: NSRange) -> String {
        let s = storage.attributedSubstring(from: r).string
        return tabsAsSpaces ? s.replacingOccurrences(of: "\t", with: " ") : s
    }

    /// 창 좌표의 점 → 그 자리의 글자 사이 위치
    func index(atWindowPoint p: NSPoint) -> Int {
        let i = characterIndexForInsertion(at: convert(p, from: nil))
        return min(max(i, 0), storage.length)
    }

    /// 묶음이 고른 곳을 배경색으로 칠한다(배치기의 임시 꾸밈이라 글은 그대로). nil 이면 지움
    func paint(_ range: NSRange?, active: Bool) {
        guard let lm = layoutManager else { return }
        var r: NSRange?
        if let range, range.length > 0, NSMaxRange(range) <= storage.length { r = range }
        if let p = painted, let r, p.range == r, p.active == active { return }
        if painted == nil, r == nil { return }
        lm.removeTemporaryAttribute(.backgroundColor, forCharacterRange: NSRange(location: 0, length: storage.length))
        painted = nil
        guard let r else { return }
        painted = (r, active)
        let color = active ? NSColor.selectedTextBackgroundColor : NSColor.unemphasizedSelectedTextBackgroundColor
        lm.addTemporaryAttribute(.backgroundColor, value: color, forCharacterRange: r)
    }

    /// 칠해 둔 범위(시험용)
    var paintedRange: NSRange? { painted?.range }

    /// 그 자리가 링크 글자 위인지(링크는 글 보기가 열도록 맡김)
    private func linkUnder(_ event: NSEvent) -> Bool {
        guard let lm = layoutManager, let tc = textContainer, storage.length > 0 else { return false }
        let p = convert(event.locationInWindow, from: nil)
        let gi = lm.glyphIndex(for: p, in: tc)
        guard lm.boundingRect(forGlyphRange: NSRange(location: gi, length: 1), in: tc).contains(p) else { return false }
        let ci = lm.characterIndexForGlyph(at: gi)
        return ci < storage.length && storage.attribute(.link, at: ci, effectiveRange: nil) != nil
    }

    /// 한 번 눌러 끌기(⇧ 는 이어 고르기)는 묶음이 맡아 위아래 글 보기까지 이어 고른다. 두 번·세 번 누르기(낱말·문단)와 링크는 글 보기가 그대로
    override func mouseDown(with event: NSEvent) {
        let mods = event.modifierFlags.intersection([.command, .option, .control, .shift])
        guard let group, event.clickCount == 1, mods.isEmpty || mods == .shift, !linkUnder(event) else {
            if event.clickCount > 1 || !event.modifierFlags.contains(.control) { group?.clear() }
            super.mouseDown(with: event)
            return
        }
        window?.makeFirstResponder(self)
        group.track(event, from: self, extend: mods == .shift)
    }

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok, let group { DispatchQueue.main.async { group.repaintAll() } }
        return ok
    }

    override func resignFirstResponder() -> Bool {
        let ok = super.resignFirstResponder()
        if ok, let group { DispatchQueue.main.async { group.repaintAll() } }
        return ok
    }

    /// 복사는 꾸밈 없는 글로. 묶음으로 고른 것이 있으면 위에서부터 이어서(덩어리 사이는 빈 줄)
    override func copy(_ sender: Any?) {
        if let text = group?.copiedText() {
            Self.put(text)
            return
        }
        let r = selectedRange()
        guard r.length > 0, NSMaxRange(r) <= storage.length else { return super.copy(sender) }
        Self.put(plain(r))
    }

    static func put(_ text: String) {
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
    }

    /// ⌘A: 대화창 글 전체
    override func selectAll(_ sender: Any?) {
        if let group, let w = window {
            setSelectedRange(NSRange(location: 0, length: 0))
            group.selectAll(in: w)
            return
        }
        super.selectAll(sender)
    }

    override func validateUserInterfaceItem(_ item: NSValidatedUserInterfaceItem) -> Bool {
        if item.action == #selector(copy(_:)), group?.hasSelection == true { return true }
        return super.validateUserInterfaceItem(item)
    }

    override func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        if menuItem.action == #selector(copy(_:)), group?.hasSelection == true { return true }
        return super.validateMenuItem(menuItem)
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = super.menu(for: event) ?? NSMenu()
        guard !extraMenu.isEmpty else { return menu }
        for (i, a) in extraMenu.enumerated() { menu.insertItem(ClosureMenuItem(a), at: i) }
        menu.insertItem(.separator(), at: extraMenu.count)
        return menu
    }
}

/// 누르면 함수를 부르는 메뉴 항목
private final class ClosureMenuItem: NSMenuItem {
    private let run: () -> Void

    init(_ a: MacMenuAction) {
        run = a.run
        super.init(title: a.title, action: #selector(fire), keyEquivalent: "")
        target = self
    }

    required init(coder: NSCoder) { fatalError("init(coder:) 은 쓰지 않음") }

    @objc private func fire() { run() }
}

/// 맥 대화창의 글 고르기 묶음(12-08 사용자: 마우스로 긁어 복사하려는데 덩어리마다 영역이 따로라 전부 긁어지지 않음).
/// 대화창 안의 글 보기(답 문단·코드 칸·표·내 말풍선·명령 줄·알림 줄)가 여기에 들어오고, 한 글 보기에서 시작한 끌기가 창에서 위아래로 놓인 차례대로
/// 다른 글 보기까지 이어 고른다. 고른 곳은 글 보기마다 배경색으로 칠하고, ⌘C 는 위에서부터 이어 복사한다(덩어리 사이는 빈 줄).
/// 끌다가 대화 칸 위·아래 밖으로 나가면 대화 칸을 굴린다. 다른 곳을 누르면 고른 것을 푼다
final class MacChatSelection: ObservableObject {
    private let views = NSHashTable<MacSelectableTextView>.weakObjects()
    private var paintedViews = NSHashTable<MacSelectableTextView>.weakObjects()
    private weak var anchorView: MacSelectableTextView?
    private var anchorIndex = 0
    private weak var focusView: MacSelectableTextView?
    private var focusIndex = 0
    private var clickMonitor: Any?
    private var keyObservers: [NSObjectProtocol] = []
    /// 끄는 중(대화창이 새 내용을 따라 내려가 글이 손 밑에서 움직이지 않게)
    private(set) var dragging = false
    /// 끌기를 시작할 때(대화창이 따라가기를 멈춤)
    var onDragStart: (() -> Void)?

    deinit {
        if let clickMonitor { NSEvent.removeMonitor(clickMonitor) }
        for o in keyObservers { NotificationCenter.default.removeObserver(o) }
    }

    func add(_ v: MacSelectableTextView) { views.add(v) }
    func remove(_ v: MacSelectableTextView) { views.remove(v) }

    var hasSelection: Bool { !picks().isEmpty }

    /// 그 창에 놓인 글 보기들을 위에서 아래(같은 높이면 왼쪽부터) 차례로
    private func ordered(in window: NSWindow) -> [MacSelectableTextView] {
        var placed: [(view: MacSelectableTextView, frame: NSRect)] = []
        for v in views.allObjects where v.window === window && !v.isHiddenOrHasHiddenAncestor {
            placed.append((v, v.convert(v.bounds, to: nil)))
        }
        placed.sort { a, b in
            if abs(a.frame.maxY - b.frame.maxY) > 0.5 { return a.frame.maxY > b.frame.maxY }
            return a.frame.minX < b.frame.minX
        }
        return placed.map { $0.view }
    }

    /// 고른 곳: (글 보기, 범위)를 위에서 아래 차례로
    func picks() -> [(view: MacSelectableTextView, range: NSRange)] {
        guard let a = anchorView, let f = focusView, let w = a.window, f.window === w else { return [] }
        let list = ordered(in: w)
        guard let ia = list.firstIndex(where: { $0 === a }), let jf = list.firstIndex(where: { $0 === f }) else { return [] }
        if ia == jf {
            let lo = min(anchorIndex, focusIndex, a.length)
            let hi = min(max(anchorIndex, focusIndex), a.length)
            return hi > lo ? [(a, NSRange(location: lo, length: hi - lo))] : []
        }
        let anchorFirst = ia < jf
        let top = anchorFirst ? a : f, topIndex = anchorFirst ? anchorIndex : focusIndex
        let bottom = anchorFirst ? f : a, bottomIndex = anchorFirst ? focusIndex : anchorIndex
        var out: [(view: MacSelectableTextView, range: NSRange)] = []
        let t0 = min(topIndex, top.length)
        if top.length > t0 { out.append((top, NSRange(location: t0, length: top.length - t0))) }
        for v in list[(min(ia, jf) + 1)..<max(ia, jf)] where v.length > 0 {
            out.append((v, NSRange(location: 0, length: v.length)))
        }
        let b1 = min(bottomIndex, bottom.length)
        if b1 > 0 { out.append((bottom, NSRange(location: 0, length: b1))) }
        return out
    }

    /// 복사할 글(고른 것이 없으면 nil). 덩어리 사이는 빈 줄, 표의 머리줄과 나머지 줄 사이는 줄 바꿈 하나
    func copiedText() -> String? {
        let ps = picks()
        guard !ps.isEmpty else { return nil }
        var out = ""
        for (k, p) in ps.enumerated() {
            if k > 0 { out += p.view.tight ? "\n" : "\n\n" }
            out += p.view.plain(p.range)
        }
        return out
    }

    /// 창이 앞에 있고 묶음의 글 보기가 키 입력을 받고 있으면 진한 색, 아니면 흐린 색
    private var active: Bool {
        guard let w = anchorView?.window, w.isKeyWindow, let fr = w.firstResponder as? MacSelectableTextView else { return false }
        return fr.group === self
    }

    func repaintAll() {
        let ps = picks()
        let on = active
        let now = NSHashTable<MacSelectableTextView>.weakObjects()
        for p in ps {
            p.view.paint(p.range, active: on)
            now.add(p.view)
        }
        for v in paintedViews.allObjects where !now.contains(v) { v.paint(nil, active: on) }
        paintedViews = now
    }

    /// 글이 새로 들어간 글 보기만 다시 칠함(쓰는 중인 답이 자라도 고른 곳이 남게)
    func repaint(_ v: MacSelectableTextView) {
        guard anchorView != nil, let p = picks().first(where: { $0.view === v }) else { return }
        v.paint(p.range, active: active)
        paintedViews.add(v)
    }

    func clear() {
        guard anchorView != nil || focusView != nil || paintedViews.count > 0 else { return }
        anchorView = nil
        focusView = nil
        repaintAll()
        if let clickMonitor { NSEvent.removeMonitor(clickMonitor) }
        clickMonitor = nil
    }

    func selectAll(in window: NSWindow) {
        let list = ordered(in: window)
        guard let first = list.first, let last = list.last else { return }
        anchorView = first
        anchorIndex = 0
        focusView = last
        focusIndex = last.length
        watchWindowKey()
        repaintAll()
        watchClicks()
    }

    /// 창 좌표의 점 → (글 보기, 글자 사이 위치). 글 보기 사이 빈 곳이면 아래 글 보기의 처음, 맨 아래보다 아래면 마지막 글 보기의 끝.
    /// 글 보기 옆 여백이면 그 높이의 글 보기 안으로 당겨 잰다
    private func hit(_ p: NSPoint, in w: NSWindow) -> (view: MacSelectableTextView, index: Int)? {
        let list = ordered(in: w)
        for v in list {
            let f = v.convert(v.bounds, to: nil)
            if p.y > f.maxY { return (v, 0) }
            if p.y >= f.minY {
                let q = NSPoint(x: min(max(p.x, f.minX + 0.5), f.maxX - 0.5), y: p.y)
                return (v, v.index(atWindowPoint: q))
            }
        }
        guard let last = list.last else { return nil }
        return (last, last.length)
    }

    /// 끌기: 마우스를 놓을 때까지 따라가며 고른 곳을 늘린다. 대화 칸 밖으로 나가 있으면 잠깐마다 대화 칸을 굴린다
    func track(_ down: NSEvent, from start: MacSelectableTextView, extend: Bool) {
        guard let w = start.window else { return }
        // 두 번 눌러 고른 낱말 같은 글 보기 자체의 고른 곳은 푼다(묶음의 고른 곳과 겹쳐 보이지 않게)
        for v in views.allObjects where v.selectedRange().length > 0 {
            v.setSelectedRange(NSRange(location: v.selectedRange().location, length: 0))
        }
        let p0 = down.locationInWindow
        if extend, let a = anchorView, a.window === w, let f = hit(p0, in: w) {
            focusView = f.view
            focusIndex = f.index
        } else {
            anchorView = start
            anchorIndex = start.index(atWindowPoint: p0)
            focusView = start
            focusIndex = anchorIndex
        }
        watchWindowKey()
        repaintAll()
        dragging = true
        onDragStart?()
        defer {
            dragging = false
            if hasSelection { watchClicks() } else { clear() }
        }
        let clip = Self.chatClip(of: start)
        var last = p0
        let follow = { [weak self] in
            guard let self else { return }
            if let clip, let e = NSEvent.mouseEvent(with: .leftMouseDragged, location: last, modifierFlags: [],
                                                    timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber,
                                                    context: nil, eventNumber: 0, clickCount: 1, pressure: 1) {
                clip.autoscroll(with: e)
            }
            if let f = self.hit(last, in: w), f.view !== self.focusView || f.index != self.focusIndex {
                self.focusView = f.view
                self.focusIndex = f.index
                self.repaintAll()
            }
        }
        // 마우스를 움직이지 않아도 대화 칸 밖에 있으면 계속 굴림
        let timer = Timer(timeInterval: 0.05, repeats: true) { _ in
            guard let clip else { return }
            let r = clip.convert(clip.bounds, to: nil)
            if last.y > r.maxY || last.y < r.minY { follow() }
        }
        RunLoop.current.add(timer, forMode: .common)
        defer { timer.invalidate() }
        while let e = w.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]) {
            last = e.locationInWindow
            if e.type == .leftMouseUp { break }
            follow()
        }
        if let f = hit(last, in: w) {
            focusView = f.view
            focusIndex = f.index
        }
        repaintAll()
    }

    /// 글 보기를 담은 대화 칸: 세로 막대가 있는 가장 가까운 스크롤 칸(코드 칸·표의 가로 스크롤은 건너뜀), 없으면 가장 바깥 스크롤 칸
    static func chatClip(of v: NSView) -> NSClipView? {
        var outer: NSScrollView?
        var s = v.superview
        while let cur = s {
            if let sv = cur as? NSScrollView {
                if sv.hasVerticalScroller { return sv.contentView }
                outer = sv
            }
            s = cur.superview
        }
        return outer?.contentView
    }

    /// 고른 것이 있는 동안: 대화 글·스크롤바가 아닌 곳을 누르면 고른 것을 푼다
    private func watchClicks() {
        guard clickMonitor == nil else { return }
        clickMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] e in
            guard let self, let w = e.window, let cv = w.contentView else { return e }
            let p = cv.superview.map { $0.convert(e.locationInWindow, from: nil) } ?? e.locationInWindow
            let hit = cv.hitTest(p)
            if hit is MacSelectableTextView || hit is NSScroller { return e }
            self.clear()
            return e
        }
    }

    /// 창이 앞으로 오거나 뒤로 가면 고른 곳의 색을 진하게·흐리게
    private func watchWindowKey() {
        guard keyObservers.isEmpty else { return }
        for name in [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification] {
            let o = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.repaintAll()
            }
            keyObservers.append(o)
        }
    }
}

private struct MacChatSelectionKey: EnvironmentKey {
    static let defaultValue: MacChatSelection? = nil
}

extension EnvironmentValues {
    /// 맥 대화창의 글 고르기 묶음(ChatView 가 넣음). 없으면 글 보기가 혼자 고른다
    var macChatSelection: MacChatSelection? {
        get { self[MacChatSelectionKey.self] }
        set { self[MacChatSelectionKey.self] = newValue }
    }
}

// MARK: - 맥 대화창의 다른 글(코드·표·말풍선·명령 줄)

extension MarkdownText {
    /// 꾸밈 없는 글(내 말풍선·알림 줄)
    static func plain(_ s: String, font: NSFont, color: NSColor, lineSpacing: CGFloat = 0) -> Content {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = lineSpacing
        let text = NSAttributedString(string: s, attributes: [.font: font, .foregroundColor: color, .paragraphStyle: style])
        return Content(key: s, text: text, pieces: [])
    }

    /// 코드·명령 줄(고정폭 글꼴)
    static func code(_ s: String, size: CGFloat, color: NSColor = Colors.text) -> Content {
        plain(s, font: .monospacedSystemFont(ofSize: size, weight: .regular), color: color)
    }

    /// 표: 칸은 탭으로 나누고 열마다 탭 위치를 맞춘다(복사하면 칸이 탭으로 나뉜 줄이 됨).
    /// 머리줄 아래에 선을 그리려고 머리줄과 나머지 줄을 따로 돌려준다(같은 탭 위치라 열이 맞음). width 는 표 전체 폭
    static func table(_ rows: [[String]]) -> (header: Content, body: Content, width: CGFloat) {
        let size = Typo.table
        let cols = rows.map(\.count).max() ?? 0
        var cells: [[NSAttributedString]] = []
        for (r, row) in rows.enumerated() {
            let color = r == 0 ? Colors.text : Colors.text.withAlphaComponent(0.9)
            cells.append(row.map { inline($0, size: size, weight: r == 0 ? .semibold : .regular, color: color) })
        }
        var widths = [CGFloat](repeating: 0, count: cols)
        for row in cells {
            for (i, c) in row.enumerated() { widths[i] = max(widths[i], ceil(c.size().width)) }
        }
        let gap: CGFloat = 18
        var stops: [NSTextTab] = []
        var x: CGFloat = 0
        for w in widths.dropLast() {
            x += w + gap
            stops.append(NSTextTab(textAlignment: .left, location: x))
        }
        let total = widths.reduce(0, +) + gap * CGFloat(max(cols - 1, 0))
        let plainFont = NSFont.systemFont(ofSize: size)
        func block(_ rs: ArraySlice<[NSAttributedString]>, key: String) -> Content {
            let out = NSMutableAttributedString()
            for (k, row) in rs.enumerated() {
                let start = out.length
                for (i, c) in row.enumerated() {
                    if i > 0 { out.append(NSAttributedString(string: "\t", attributes: [.font: plainFont])) }
                    out.append(c)
                }
                let lastRow = k == rs.count - 1
                if !lastRow { out.append(NSAttributedString(string: "\n", attributes: [.font: plainFont])) }
                let style = NSMutableParagraphStyle()
                style.tabStops = stops
                style.defaultTabInterval = gap
                style.paragraphSpacing = lastRow ? 0 : 8
                out.addAttribute(.paragraphStyle, value: style, range: NSRange(location: start, length: out.length - start))
            }
            return Content(key: key, text: out, pieces: [])
        }
        let keyOf: (ArraySlice<[String]>) -> String = { $0.map { $0.joined(separator: "\t") }.joined(separator: "\n") }
        return (block(cells.prefix(1), key: keyOf(rows.prefix(1))),
                block(cells.dropFirst(), key: keyOf(rows.dropFirst())),
                total)
    }
}
