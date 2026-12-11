import AppKit
import SwiftUI

/// 맥 입력 칸(입력창 안의 글 넣는 곳).
/// - ⏎ 보내기 · ⇧⏎·⌥⏎·⌃⏎ 줄바꿈 · 한글 조합 중 ⏎ 는 입력기가 조합을 끝낸 뒤에 보냄(조합 글자가 빠지지 않게)
/// - Esc: 일하는 중이면 멈추기(입력창 쪽이 정함)
/// - 1줄에서 시작해 `maxLines` 줄까지 자라고, 넘치면 안에서 스크롤
/// - ⌘V: 클립보드에 사진이 있으면 첨부로, 글이면 꾸밈 없는 글로
/// - 파일을 끌어다 놓으면 경로 글 대신 첨부칸에(사진·영상은 미리보기, 그 밖의 파일·폴더는 섬네일 칩, 12-09 사용자)
/// SwiftUI 의 TextField 는 맥에서 ⏎ 가 줄바꿈이 아니라 제출이고 한글 조합과도 부딪혀서 글 보기를 직접 쓴다
struct MacComposerField: NSViewRepresentable {
    @Binding var text: String
    /// 지금 글이 어느 탭 것인지(입력창의 draftKey). 바뀌면 한글을 조합하던 중이어도 그 탭의 글로 바꾼다
    var draftKey = ""
    /// 입력 칸이 키 입력을 받을지(session.inputFocused)
    var focused: Bool
    var onFocusChange: (Bool) -> Void
    var onSubmit: () -> Void
    var onPasteImages: ([Data]) -> Void
    /// 끌어다 놓은 파일들
    var onDropFiles: ([URL]) -> Void = { _ in }
    /// 파일을 끌고 입력칸 위에 들어옴·나감(입력창 테두리 강조)
    var onDropHover: (Bool) -> Void = { _ in }
    /// Esc 를 눌렀을 때. 처리했으면 true
    var onEscape: () -> Bool = { false }
    /// 한글 조합이 시작·끝날 때(조합 중인 글자는 text 에 아직 없음. 빈 칸 안내 글을 숨기는 데 씀)
    var onComposingChange: (Bool) -> Void = { _ in }
    var maxLines = 8

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let tv = ComposerTextView()
        tv.delegate = context.coordinator
        tv.string = text
        tv.onFocus = { on in DispatchQueue.main.async { context.coordinator.parent.onFocusChange(on) } }
        tv.onPasteImages = { datas in context.coordinator.parent.onPasteImages(datas) }
        tv.onDropFiles = { urls in context.coordinator.parent.onDropFiles(urls) }
        tv.onDropHover = { on in DispatchQueue.main.async { context.coordinator.parent.onDropHover(on) } }
        tv.onComposingChange = { on in context.coordinator.composingChanged(on) }
        tv.wantsFocus = focused

        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = false
        scroll.autohidesScrollers = true
        scroll.documentView = tv
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let tv = scroll.documentView as? ComposerTextView else { return }
        // 탭을 옮김: 한글을 조합하던 중이면 그 글자까지 옛 탭 글로 맡기고(조합 중인 글자는 입력창 글에 아직 없음) 입력기의 조합을 끝낸 뒤
        // 새 탭의 글로 바꾼다. 조합을 끝내며 생기는 글 바뀜은 입력창 글(이제 새 탭 것)에 다시 쓰지 않는다
        let oldKey = context.coordinator.draftKey
        if oldKey != draftKey {
            context.coordinator.draftKey = draftKey
            if !oldKey.isEmpty, tv.hasMarkedText() {
                TabDrafts.put(oldKey, tv.string)
                context.coordinator.muted = true
                tv.inputContext?.discardMarkedText()
                tv.unmarkText()
                context.coordinator.muted = false
            }
        }
        // 바깥에서 바뀐 글(보낸 뒤 비우기·되감은 메시지 넣기·탭 옮기기). 조합 중에는 건드리지 않는다
        if tv.string != text, !tv.hasMarkedText() {
            tv.string = text
            tv.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
        }
        tv.wantsFocus = focused
        if let w = tv.window {
            let isFirst = w.firstResponder === tv
            if focused, !isFirst {
                DispatchQueue.main.async { if tv.wantsFocus { w.makeFirstResponder(tv) } }
            } else if !focused, isFirst {
                DispatchQueue.main.async { if !tv.wantsFocus, w.firstResponder === tv { w.makeFirstResponder(nil) } }
            }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView scroll: NSScrollView, context: Context) -> CGSize? {
        guard let tv = scroll.documentView as? ComposerTextView else { return nil }
        let width = proposal.width.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 320
        let line = tv.lineHeight
        let height = min(max(tv.contentHeight(width: width), line), line * CGFloat(maxLines))
        return CGSize(width: width, height: ceil(height))
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: MacComposerField
        /// 마지막으로 그린 글의 탭(바뀌면 조합을 끝내고 글을 바꿈)
        var draftKey: String
        /// 탭을 옮기며 조합을 끝내는 동안: 글 바뀜을 입력창 글에 쓰지 않음
        var muted = false

        init(_ parent: MacComposerField) {
            self.parent = parent
            draftKey = parent.draftKey
        }

        func textDidChange(_ notification: Notification) {
            guard !muted, let tv = notification.object as? NSTextView else { return }
            parent.text = tv.string
        }

        func composingChanged(_ on: Bool) {
            // 탭을 옮기며 조합을 끝내는 것은 화면을 고치는 도중(updateNSView)이라 다음 차례에 알린다
            if muted { DispatchQueue.main.async { self.parent.onComposingChange(on) } } else { parent.onComposingChange(on) }
        }

        func textView(_ tv: NSTextView, doCommandBy sel: Selector) -> Bool {
            switch sel {
            case #selector(NSResponder.insertNewline(_:)):
                switch MacReturnKey.action(markedText: tv.hasMarkedText(), flags: NSApp.currentEvent?.modifierFlags ?? []) {
                case .leaveToInputMethod:
                    return false
                case .newline:
                    tv.insertNewlineIgnoringFieldEditor(nil)
                    return true
                case .submit:
                    parent.text = tv.string
                    parent.onSubmit()
                    return true
                }
            case #selector(NSResponder.insertLineBreak(_:)), #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:)):
                // ⌃⏎ 등: 줄 나눔 문자(U+2028) 대신 보통 줄바꿈으로
                tv.insertNewlineIgnoringFieldEditor(nil)
                return true
            case #selector(NSResponder.cancelOperation(_:)):
                return parent.onEscape()
            default:
                return false
            }
        }
    }
}

final class ComposerTextView: NSTextView {
    var onFocus: ((Bool) -> Void)?
    var onPasteImages: (([Data]) -> Void)?
    var onDropFiles: (([URL]) -> Void)?
    var onDropHover: ((Bool) -> Void)?
    /// 한글 조합이 시작·끝날 때. 조합 중에는 글 바뀜 알림(textDidChange)이 오지 않아 따로 알린다
    var onComposingChange: ((Bool) -> Void)?
    private var composing = false
    /// 창에 붙는 순간 키 입력을 받을지(창이 아직 없을 때 포커스를 달라고 한 경우)
    var wantsFocus = false
    /// 글 보기가 붙들지 않는 글 저장소를 대신 붙든다(TextKit 1 을 직접 짜서 씀: 높이를 줄 수로 재려고)
    private let storage: NSTextStorage
    private let bodyFont: NSFont
    /// 한 줄 높이
    let lineHeight: CGFloat
    /// 줄 높이를 영문 줄에 맞춤: 한글만 있는 줄(애플 SD 산돌고딕 Neo)은 17.5 로 영문이 섞인 줄(20)보다 낮아,
    /// 쓰는 글자에 따라 입력창이 들썩였다. 맞춘 뒤에도 한글 줄 사이에는 글꼴이 0.5 쯤을 더 얹는다(눈에 띄지 않음)
    private let lineStyle: NSParagraphStyle

    init() {
        let font = NSFont.systemFont(ofSize: Typo.body)
        let line = ceil(NSLayoutManager().defaultLineHeight(for: font))
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = line
        style.maximumLineHeight = line
        bodyFont = font
        lineHeight = line
        lineStyle = style
        let s = NSTextStorage(), lm = NSLayoutManager()
        let tc = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        tc.widthTracksTextView = true
        tc.lineFragmentPadding = 0
        s.addLayoutManager(lm)
        lm.addTextContainer(tc)
        storage = s
        super.init(frame: .zero, textContainer: tc)
        isRichText = false
        importsGraphics = false
        allowsUndo = true
        drawsBackground = false
        self.font = bodyFont
        textColor = NSColor(Theme.text)
        defaultParagraphStyle = lineStyle
        typingAttributes = [.font: bodyFont, .foregroundColor: NSColor(Theme.text), .paragraphStyle: lineStyle]
        insertionPointColor = NSColor(Theme.accent)
        textContainerInset = .zero
        minSize = .zero
        maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        isVerticallyResizable = true
        isHorizontallyResizable = false
        autoresizingMask = [.width]
        // 명령·경로를 쓰는 칸이라 저절로 고치기는 모두 끈다
        isAutomaticQuoteSubstitutionEnabled = false
        isAutomaticDashSubstitutionEnabled = false
        isAutomaticTextReplacementEnabled = false
        isAutomaticSpellingCorrectionEnabled = false
        isContinuousSpellCheckingEnabled = false
        isAutomaticLinkDetectionEnabled = false
        setAccessibilityIdentifier("composerInput")
    }

    override init(frame frameRect: NSRect, textContainer container: NSTextContainer?) {
        let font = NSFont.systemFont(ofSize: Typo.body)
        storage = NSTextStorage()
        bodyFont = font
        lineHeight = ceil(NSLayoutManager().defaultLineHeight(for: font))
        lineStyle = .default
        super.init(frame: frameRect, textContainer: container)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) 은 쓰지 않음") }

    /// 바깥에서 넣은 글(보낸 뒤 비우기·되감은 메시지)도 고정 줄 높이로
    override var string: String {
        get { super.string }
        set {
            super.string = newValue
            storage.addAttribute(.paragraphStyle, value: lineStyle, range: NSRange(location: 0, length: storage.length))
        }
    }

    // 입력기가 조합 글자를 넣고(setMarkedText) 확정하거나(insertText) 끝낼 때(unmarkText)마다 조합 여부를 다시 본다.
    // 조합 글자를 지워 없애면 입력기가 빈 글로 setMarkedText 를 불러 조합이 끝난다
    override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
        super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
        reportComposing()
    }

    override func unmarkText() {
        super.unmarkText()
        reportComposing()
    }

    override func insertText(_ string: Any, replacementRange: NSRange) {
        super.insertText(string, replacementRange: replacementRange)
        reportComposing()
    }

    private func reportComposing() {
        let on = hasMarkedText()
        guard on != composing else { return }
        composing = on
        onComposingChange?(on)
    }

    /// 주어진 폭에서 글이 차지하는 높이(글 보기의 배치는 건드리지 않고 따로 잰다)
    func contentHeight(width: CGFloat) -> CGFloat {
        let s = NSTextStorage(string: string, attributes: [.font: bodyFont, .paragraphStyle: lineStyle])
        let lm = NSLayoutManager()
        let tc = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
        tc.lineFragmentPadding = 0
        s.addLayoutManager(lm)
        lm.addTextContainer(tc)
        lm.ensureLayout(for: tc)
        // 끝이 줄바꿈이면 그 뒤 빈 줄(배치기가 따로 두는 줄)까지
        return max(lm.usedRect(for: tc).maxY, lm.extraLineFragmentUsedRect.maxY)
    }

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok { onFocus?(true) }
        return ok
    }

    override func resignFirstResponder() -> Bool {
        let ok = super.resignFirstResponder()
        if ok { onFocus?(false) }
        return ok
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        guard wantsFocus, let w = window else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, self.wantsFocus, self.window === w else { return }
            w.makeFirstResponder(self)
        }
    }

    override func paste(_ sender: Any?) {
        if let datas = MacPaste.imageDatas(NSPasteboard.general) {
            onPasteImages?(datas)
            return
        }
        super.paste(sender)
    }

    /// 끌어다 놓기: 글 보기는 파일을 받으면 경로를 글로 넣는다. 대신 채팅 화면에 놓을 때처럼 첨부칸에 붙인다
    /// (사진·영상은 미리보기, 그 밖의 파일·폴더는 섬네일 칩). 파일 없이 그림만 끌어 온 것(브라우저 그림 등)도 첨부로
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        onDropHover?(false)
        let pb = sender.draggingPasteboard
        let urls = (pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
        if !urls.isEmpty {
            onDropFiles?(urls)
            return true
        }
        if let datas = MacPaste.imageDatas(pb) {
            onPasteImages?(datas)
            return true
        }
        return super.performDragOperation(sender)
    }

    /// 첨부칸에 붙일 것(파일·그림)을 끌고 있는지
    private func carriesAttachment(_ sender: NSDraggingInfo) -> Bool {
        sender.draggingPasteboard.availableType(from: [.fileURL, .png, .tiff]) != nil
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        let op = super.draggingEntered(sender)
        guard carriesAttachment(sender) else { return op }
        onDropHover?(true)
        return .copy
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        let op = super.draggingUpdated(sender)
        return carriesAttachment(sender) ? .copy : op
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        super.draggingExited(sender)
        onDropHover?(false)
    }
}
