import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

#if os(iOS) // 글 보기는 폰 것(맥 앱은 Mac/MacSelectableText.swift). 아래 MarkdownText 는 함께 씀
/// 답 글의 이어진 덩어리(문단·제목·목록 줄)를 UIKit 글 보기 하나로 그려, 꾹 눌러 고른 영역을 여러 문단에 걸쳐 넓힐 수 있게 한다.
/// SwiftUI `Text` 의 글 고르기는 그 `Text` 하나 안에서만 넓어져서, 문단마다 `Text` 로 그리던 때에는
/// 고른 영역을 위아래 문단으로 넓힐 수 없었다(사용자 보고 12-01).
/// 보이스오버·화면 시험에는 전처럼 문단·제목·목록 줄이 따로따로 보인다(`MarkdownText.Piece`).
struct SelectableText: UIViewRepresentable {
    let content: MarkdownText.Content

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SelectableTextHost {
        let host = SelectableTextHost()
        host.textView.delegate = context.coordinator
        host.openLink = { [weak coordinator = context.coordinator] url in coordinator?.open(url) }
        return host
    }

    func updateUIView(_ host: SelectableTextHost, context: Context) {
        context.coordinator.openURL = context.environment.openURL
        host.show(content)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView host: SelectableTextHost, context: Context) -> CGSize? {
        host.show(content)
        return host.textView.fittingSize(width: proposal.width)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        /// 화면의 링크 열기(맥 그림 경로는 앱의 그림 보기, 나머지는 브라우저 등. ChatView 가 정함)
        var openURL: OpenURLAction?

        func open(_ url: URL) {
            if let openURL { openURL(url) } else { UIApplication.shared.open(url) }
        }

        @available(iOS 17.0, *)
        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            guard case .link(let url) = textItem.content else { return defaultAction }
            return UIAction { [weak self] _ in self?.open(url) }
        }

        /// iOS 16(17부터는 위의 것을 씀)
        func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange,
                      interaction: UITextItemInteraction) -> Bool {
            guard interaction == .invokeDefaultAction else { return true }
            open(URL)
            return false
        }
    }
}

/// 글 보기를 감싸는 칸. 보이스오버·화면 시험에는 이 칸이 문단·제목·목록 줄을 따로따로 내보이고, 글 보기 자체는 접근성에서 숨긴다:
/// 글 보기가 접근성에 드러나면(통째로든 문단마다든) 화면 시험이 요소를 한 번 찾을 때마다 0.7초쯤 걸렸다(SwiftUI 글은 0.06초, 12-01 잼)
final class SelectableTextHost: UIView {
    let textView = SelectableTextView()
    var openLink: ((URL) -> Void)?
    private var pieces: [PieceElement]?
    private var piecesSize: CGSize = .zero

    init() {
        super.init(frame: .zero)
        textView.accessibilityElementsHidden = true
        addSubview(textView)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) 은 쓰지 않음") }

    func show(_ c: MarkdownText.Content) {
        if textView.show(c) { pieces = nil }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        textView.frame = bounds
    }

    override var isAccessibilityElement: Bool {
        get { false }
        set {}
    }

    override var accessibilityElements: [Any]? {
        get {
            if pieces == nil || piecesSize != bounds.size {
                pieces = makePieces()
                piecesSize = bounds.size
            }
            return pieces
        }
        set {}
    }

    private func makePieces() -> [PieceElement] {
        guard let shown = textView.shown else { return [] }
        return shown.pieces.map { p in
            let e = PieceElement(accessibilityContainer: self)
            e.accessibilityLabel = p.label
            e.accessibilityTraits = .staticText
            e.link = p.link
            e.open = openLink
            e.accessibilityFrameInContainerSpace = textView.rect(for: p.range)
            return e
        }
    }
}

final class SelectableTextView: UITextView {
    /// 글 보기가 붙들지 않는 글 저장소를 대신 붙든다(TextKit 1 을 직접 짜서 씀: 보이스오버용 문단 자리를 재려고)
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
        isScrollEnabled = false
        backgroundColor = .clear
        textContainerInset = .zero
        dataDetectorTypes = []
        tintColor = MarkdownText.Colors.accent
        linkTextAttributes = [.foregroundColor: MarkdownText.Colors.accent]
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) 은 쓰지 않음") }

    /// 글이 바뀌었을 때만 새로 넣는다(넣으면 고른 영역이 풀리므로, 쓰는 중인 답이 자라도 고른 곳은 되살림). 바꿨으면 true
    @discardableResult
    func show(_ c: MarkdownText.Content) -> Bool {
        if shown?.key == c.key { return false }
        let keep = selectedRange
        attributedText = c.text
        shown = c
        if keep.length > 0, NSMaxRange(keep) <= c.text.length { selectedRange = keep }
        sized = nil
        return true
    }

    func fittingSize(width: CGFloat?) -> CGSize? {
        let w = width.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? .greatestFiniteMagnitude
        if let sized, sized.width == w { return sized.size }
        let fit = sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude))
        let size = CGSize(width: w == .greatestFiniteMagnitude ? ceil(fit.width) : w, height: ceil(fit.height))
        sized = (w, size)
        return size
    }

    /// 복사는 꾸밈 없는 글로(목록 표시 뒤의 칸 띄움은 빈칸으로)
    override func copy(_ sender: Any?) {
        guard selectedRange.length > 0, let t = attributedText, NSMaxRange(selectedRange) <= t.length else { return super.copy(sender) }
        UIPasteboard.general.string = t.attributedSubstring(from: selectedRange).string.replacingOccurrences(of: "\t", with: " ")
    }

    /// 글 범위가 차지하는 자리(여러 줄이면 줄들을 합친 것)
    func rect(for range: NSRange) -> CGRect {
        layoutManager.ensureLayout(for: textContainer)
        let glyphs = layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
        var r = CGRect.null
        layoutManager.enumerateEnclosingRects(forGlyphRange: glyphs, withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0),
                                              in: textContainer) { rect, _ in r = r.union(rect) }
        return r.isNull ? .zero : r.offsetBy(dx: frame.minX + textContainerInset.left, dy: frame.minY + textContainerInset.top)
    }
}

/// 문단 하나. 링크가 있으면 보이스오버로 두 번 누를 때 첫 링크를 연다
private final class PieceElement: UIAccessibilityElement {
    var link: URL?
    var open: ((URL) -> Void)?

    override func accessibilityActivate() -> Bool {
        guard let link, let open else { return false }
        open(link)
        return true
    }
}
#endif

/// 마크다운 블록 → 글 보기에 넣을 꾸민 글. 모양(글자 크기·줄 간격·문단 사이 16)은 SwiftUI 로 그리던 때와 같게 맞춘다
enum MarkdownText {
    struct Piece {
        let range: NSRange
        let label: String
        let link: URL?
    }

    struct Content {
        /// 원문(바뀌었는지 싸게 견주려고)
        let key: String
        let text: NSAttributedString
        let pieces: [Piece]
        /// 덩어리 위에 둘 여백(맨 앞이 제목이면 4. 배치기는 맨 앞 문단의 위 여백을 무시해서 MarkdownView 가 붙임)
        var topInset: CGFloat = 0
    }

    enum Colors {
        static let text = UIColor(Theme.text)
        static let muted = UIColor(Theme.muted)
        static let accent = UIColor(Theme.accent)
        static let codeInline = UIColor(Theme.codeInline)
    }

    /// 블록 사이 간격(MarkdownView 의 VStack 간격과 같음)
    static let blockSpacing: CGFloat = 16

    /// 문단·제목·목록 줄이 이어진 덩어리
    static func flow(_ blocks: [MDBlock]) -> Content {
        var key = ""
        let out = NSMutableAttributedString()
        var pieces: [Piece] = []
        for (i, block) in blocks.enumerated() {
            let last = i == blocks.count - 1
            let start = out.length
            var labelStart = start
            var label = ""
            let style = paragraphStyle()
            let body: NSAttributedString
            switch block {
            case .paragraph(let s):
                key += "p\u{1}\(s)\u{2}"
                style.lineSpacing = Typo.bodyLineSpacing
                body = inline(s, size: Typo.body, weight: .regular, color: Colors.text)
            case .heading(let level, let s):
                key += "h\(level)\u{1}\(s)\u{2}"
                style.paragraphSpacingBefore = 4
                body = inline(s, size: level <= 1 ? Typo.h1 : level == 2 ? Typo.h2 : Typo.h3, weight: .semibold, color: Colors.text)
            case .listItem(let marker, let indent, let s):
                key += "l\(indent)\(marker)\u{1}\(s)\u{2}"
                // 표시는 오른쪽을 14 에 맞추고, 글은 표시 뒤 8 에서(넘친 줄도 거기서 시작)
                let font = UIFont.systemFont(ofSize: Typo.body)
                let markerWidth = ceil((marker as NSString).size(withAttributes: [.font: font]).width)
                let lead = CGFloat(indent) * 16
                style.lineSpacing = Typo.bodyLineSpacing
                style.firstLineHeadIndent = lead + max(0, 14 - markerWidth)
                style.headIndent = lead + max(14, markerWidth) + 8
                style.tabStops = [NSTextTab(textAlignment: .natural, location: style.headIndent)]
                out.append(NSAttributedString(string: "\(marker)\t", attributes: [.font: font, .foregroundColor: Colors.text]))
                labelStart = out.length
                if marker != "•" { label = "\(marker) " }   // 번호·할 일 표시는 읽어 줌
                body = inline(s, size: Typo.body, weight: .regular, color: Colors.text)
            default:
                continue
            }
            out.append(body)
            label += body.string
            pieces.append(Piece(range: NSRange(location: labelStart, length: out.length - labelStart), label: label,
                                link: firstLink(body)))
            if !last { out.append(NSAttributedString(string: "\n", attributes: [.font: UIFont.systemFont(ofSize: Typo.body)])) }
            applyStyle(style, to: out, from: start, last: last)
        }
        var content = Content(key: key, text: out, pieces: pieces)
        if case .heading = blocks.first { content.topInset = 4 }
        return content
    }

    /// 인용 하나(앞의 세로 막대는 MarkdownView 가 그림)
    static func quote(_ s: String) -> Content {
        let body = NSMutableAttributedString(attributedString: inline(s, size: Typo.quote, weight: .regular, color: Colors.muted))
        let style = paragraphStyle()
        style.lineSpacing = 5.5
        applyStyle(style, to: body, from: 0, last: true)
        return Content(key: "q\u{1}\(s)", text: body,
                       pieces: [Piece(range: NSRange(location: 0, length: body.length), label: body.string, link: firstLink(body))])
    }

    /// 한국어는 낱말 단위로 줄을 바꾼다(SwiftUI Text·UILabel 의 기본. 글 보기는 기본이 글자 단위라 '넓/힙니다'처럼 끊겼음)
    private static func paragraphStyle() -> NSMutableParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.lineBreakStrategy = .standard
        return style
    }

    /// 블록 하나(줄바꿈이 든 문단이면 여러 줄)에 문단 모양을 입힌다. 블록 안의 줄바꿈은 줄 간격만,
    /// 블록의 끝 줄 뒤에는 블록 사이 간격(배치기가 끝 줄 뒤에도 줄 간격을 붙여서 그만큼 뺌). 덩어리의 맨 끝에는 붙이지 않는다
    private static func applyStyle(_ style: NSMutableParagraphStyle, to out: NSMutableAttributedString, from start: Int, last: Bool) {
        let range = NSRange(location: start, length: out.length - start)
        out.addAttribute(.paragraphStyle, value: style.copy(), range: range)
        let ns = out.string as NSString
        // 블록의 끝 줄: 블록 사이의 줄바꿈을 빼고 마지막 줄바꿈 뒤부터
        let bodyEnd = last ? NSMaxRange(range) : NSMaxRange(range) - 1
        let inner = ns.range(of: "\n", options: .backwards, range: NSRange(location: start, length: bodyEnd - start))
        let lastLine = inner.location == NSNotFound ? range
            : NSRange(location: NSMaxRange(inner), length: NSMaxRange(range) - NSMaxRange(inner))
        let end = style.mutableCopy() as! NSMutableParagraphStyle
        end.paragraphSpacing = last ? 0 : max(0, blockSpacing - style.lineSpacing)
        if inner.location != NSNotFound { end.paragraphSpacingBefore = 0 }
        out.addAttribute(.paragraphStyle, value: end, range: lastLine)
        if inner.location != NSNotFound {
            // 블록 안의 앞 줄들: 문단 사이 간격 없이 줄 간격만(SwiftUI Text 의 줄바꿈처럼)
            let head = style.mutableCopy() as! NSMutableParagraphStyle
            head.paragraphSpacing = 0
            out.addAttribute(.paragraphStyle, value: head, range: NSRange(location: start, length: lastLine.location - start))
            // 둘째 줄부터는 제목 위 여백을 다시 붙이지 않음
            if lastLine.location > start {
                let mid = head.mutableCopy() as! NSMutableParagraphStyle
                mid.paragraphSpacingBefore = 0
                let firstBreak = ns.range(of: "\n", options: [], range: NSRange(location: start, length: lastLine.location - start))
                let midStart = NSMaxRange(firstBreak)
                if midStart < lastLine.location {
                    out.addAttribute(.paragraphStyle, value: mid, range: NSRange(location: midStart, length: lastLine.location - midStart))
                }
            }
        }
    }

    /// 줄 안의 꾸밈(굵게·기울임·코드·링크·취소선). 해석은 MarkdownParser.inline 과 같은 InlineMarkdown
    static func inline(_ s: String, size: CGFloat, weight: UIFont.Weight, color: UIColor) -> NSAttributedString {
        let attr = InlineMarkdown.parse(s)
        let out = NSMutableAttributedString()
        for run in attr.runs {
            let str = String(attr[run.range].characters)
            let intent = run.inlinePresentationIntent ?? []
            var a: [NSAttributedString.Key: Any] = [.foregroundColor: color]
            if intent.contains(.code) {
                a[.font] = UIFont.monospacedSystemFont(ofSize: Typo.inlineCode, weight: .regular)
                a[.foregroundColor] = Colors.codeInline
            } else {
                var font = UIFont.systemFont(ofSize: size, weight: intent.contains(.stronglyEmphasized) ? .bold : weight)
                #if os(iOS)
                if intent.contains(.emphasized),
                   let d = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) {
                    font = UIFont(descriptor: d, size: size)
                }
                #else
                if intent.contains(.emphasized) { font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask) }
                #endif
                a[.font] = font
            }
            if intent.contains(.strikethrough) { a[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if let link = run.link {
                a[.link] = link
                // 맥의 그림 경로(누르면 앱에서 그림 보기): 밑줄로 누를 수 있다고 보임
                if InlineMarkdown.imagePath(link) != nil { a[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            }
            out.append(NSAttributedString(string: str, attributes: a))
        }
        return out
    }

    private static func firstLink(_ s: NSAttributedString) -> URL? {
        var found: URL?
        s.enumerateAttribute(.link, in: NSRange(location: 0, length: s.length)) { v, _, stop in
            if let u = v as? URL { found = u; stop.pointee = true }
        }
        return found
    }
}
