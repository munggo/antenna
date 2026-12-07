import AppKit
import SwiftUI

/// 답 글의 이어진 덩어리(문단·제목·목록 줄)를 맥 글 보기 하나로 그린다: 끌어서 여러 문단에 걸쳐 고르고 ⌘C 로 복사한다.
/// 폰의 SelectableText(UITextView)와 같은 이름·같은 입력이라 MarkdownView 를 그대로 함께 쓴다
struct SelectableText: NSViewRepresentable {
    let content: MarkdownText.Content

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> MacSelectableTextView {
        let v = MacSelectableTextView()
        v.delegate = context.coordinator
        return v
    }

    func updateNSView(_ v: MacSelectableTextView, context: Context) {
        context.coordinator.openURL = context.environment.openURL
        v.show(content)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView v: MacSelectableTextView, context: Context) -> CGSize? {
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

final class MacSelectableTextView: NSTextView {
    /// 글 보기가 붙들지 않는 글 저장소를 대신 붙든다(TextKit 1 을 직접 짜서 씀)
    private let storage: NSTextStorage
    private(set) var shown: MarkdownText.Content?
    private var sized: (width: CGFloat, size: CGSize)?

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

    /// 글이 바뀌었을 때만 새로 넣는다(넣으면 고른 영역이 풀리므로, 쓰는 중인 답이 자라도 고른 곳은 되살림)
    func show(_ c: MarkdownText.Content) {
        if shown?.key == c.key { return }
        let keep = selectedRange()
        storage.setAttributedString(c.text)
        shown = c
        if keep.length > 0, NSMaxRange(keep) <= c.text.length { setSelectedRange(keep) }
        sized = nil
    }

    /// 주어진 폭에서 글이 차지하는 크기(폭을 모르면 한 줄로 늘어놓은 폭). 글 보기의 배치를 흔들지 않게 따로 재고, 폭마다 기억한다
    func fittingSize(width: CGFloat?) -> CGSize {
        let w = width.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? .greatestFiniteMagnitude
        if let sized, sized.width == w { return sized.size }
        let s = NSTextStorage(attributedString: shown?.text ?? NSAttributedString())
        let lm = NSLayoutManager()
        let tc = NSTextContainer(size: CGSize(width: w, height: .greatestFiniteMagnitude))
        tc.lineFragmentPadding = 0
        s.addLayoutManager(lm)
        lm.addTextContainer(tc)
        lm.ensureLayout(for: tc)
        let used = lm.usedRect(for: tc)
        let size = CGSize(width: w == .greatestFiniteMagnitude ? ceil(used.width) : w, height: ceil(used.height))
        sized = (w, size)
        return size
    }

    /// 복사는 꾸밈 없는 글로(목록 표시 뒤의 칸 띄움은 빈칸으로)
    override func copy(_ sender: Any?) {
        let r = selectedRange()
        guard r.length > 0, NSMaxRange(r) <= storage.length else { return super.copy(sender) }
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(storage.attributedSubstring(from: r).string.replacingOccurrences(of: "\t", with: " "), forType: .string)
    }
}
