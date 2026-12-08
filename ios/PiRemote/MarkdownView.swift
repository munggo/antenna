import SwiftUI

/// 어시스턴트 답변용 간단한 마크다운 표시(폰·맥 앱이 함께 씀).
/// 블록(제목·목록·코드·표·인용·구분선·문단)은 직접 나누고, 줄 안의 꾸밈(굵게·기울임·코드·링크)은
/// iOS 기본 마크다운 해석을 쓴다. 스트리밍 중 닫히지 않은 코드 블록도 코드로 보여준다.
/// 이어진 문단·제목·목록 줄은 글 보기 하나(SelectableText)로 그려, 꾹 눌러 고른 영역을 그 사이에서 위아래로 넓힐 수 있다.
struct MarkdownView: View {
    let text: String
    /// 긴 코드 블록을 접을지(대화 글에서만 켠다. 단계 창·문서 보기에서는 다 보여 줌)
    var foldLongCode = false

    var body: some View {
        VStack(alignment: .leading, spacing: MarkdownText.blockSpacing) {
            ForEach(Array(MarkdownSegment.split(MarkdownParser.parse(text)).enumerated()), id: \.offset) { _, segment in
                switch segment {
                case .flow(let blocks):
                    let content = MarkdownText.flow(blocks)
                    SelectableText(content: content).padding(.top, content.topInset)
                case .block(let block): view(for: block)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func view(for block: MDBlock) -> some View {
        switch block {
        case .paragraph, .heading, .listItem:
            let content = MarkdownText.flow([block])
            SelectableText(content: content).padding(.top, content.topInset)

        case .code(let lang, let code):
            CodeBlockView(lang: lang, code: code, foldable: foldLongCode)

        case .table(let rows):
            TableBlockView(rows: rows)

        case .quote(let s):
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 1.5).fill(Theme.surfaceHigh).frame(width: 3)
                SelectableText(content: MarkdownText.quote(s))
            }

        case .rule:
            Rectangle().fill(Theme.border).frame(height: 1).padding(.vertical, 4)

        case .image(let path):
            ThumbView(path: path, size: .large, fit: true)
                .frame(maxWidth: .infinity, maxHeight: 440)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
}

struct CodeBlockView: View {
    let lang: String
    let code: String
    /// 긴 코드를 접을지(MarkdownView.foldLongCode)
    let foldable: Bool
    /// 스스로 접는 것은 처음 그릴 때 이미 길었던 코드뿐이다(쓰는 중에 자라난 코드는 그대로 두고 '접기'만 붙임). 그 뒤로는 누른 대로
    @State private var folded: Bool
    @State private var anchor = UUID()
    @Environment(\.foldEvents) private var events

    init(lang: String, code: String, foldable: Bool = false) {
        self.lang = lang
        self.code = code
        self.foldable = foldable
        _folded = State(initialValue: foldable && Fold.lineCount(code) > Fold.codeLimitLines)
    }

    var body: some View {
        let long = foldable && Fold.lineCount(code) > Fold.codeLimitLines
        let collapsed = long && folded
        VStack(alignment: .leading, spacing: 0) {
            // 머리줄: 언어 이름 + 복사 버튼
            HStack {
                Text(lang)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(Theme.muted)
                Spacer()
                CopyButton(text: code, label: String(localized: "코드 복사"))
                    .frame(width: 28)
            }
            .padding(.leading, 12)
            .padding(.trailing, 4)
            .padding(.top, 4)
            ScrollView(.horizontal, showsIndicators: false) {
                // 접힌 동안에는 앞의 몇 줄만 그린다(복사는 머리줄의 버튼으로 전체)
                #if os(macOS)
                // 맥: 대화 글 전체 끌어 고르기에 함께 들어가게 글 보기로(줄은 바꾸지 않고 가로로 굴림)
                SelectableText(content: MarkdownText.code(collapsed ? Fold.firstLines(code, Fold.codeFoldedLines) : code, size: Typo.code),
                               tabsAsSpaces: false)
                    .fixedSize(horizontal: true, vertical: false)
                    .padding(12)
                #else
                Text(collapsed ? Fold.firstLines(code, Fold.codeFoldedLines) : code)
                    .font(.system(size: Typo.code, design: .monospaced))
                    .foregroundColor(Theme.text)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: true, vertical: false)
                    .padding(12)
                #endif
            }
            .overlay(alignment: .bottom) {
                if collapsed { FoldFade(color: Theme.bgElevated, height: 48) }
            }
            if long {
                FoldToggle(collapsed: collapsed) {
                    folded = !collapsed
                    events?.send(anchor: anchor, expanded: collapsed)
                }
                .padding(.leading, 12)
                .padding(.bottom, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.bgElevated))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.border))
        .id(anchor)
    }
}

struct TableBlockView: View {
    let rows: [[String]]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            #if os(macOS)
            // 맥: 대화 글 전체 끌어 고르기에 함께 들어가게 글 보기로(칸은 탭으로 나눠 열을 맞춤, 복사하면 탭으로 나뉜 줄)
            let t = MarkdownText.table(rows)
            VStack(alignment: .leading, spacing: 8) {
                SelectableText(content: t.header, tabsAsSpaces: false)
                if rows.count > 1 {
                    Rectangle().fill(Theme.border).frame(width: t.width, height: 1)
                    SelectableText(content: t.body, tabsAsSpaces: false, tight: true)
                }
            }
            .fixedSize(horizontal: true, vertical: false)
            .padding(12)
            #else
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 8) {
                ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            Text(MarkdownParser.inline(cell))
                                .font(.system(size: Typo.table, weight: r == 0 ? .semibold : .regular))
                                .foregroundColor(r == 0 ? Theme.text : Theme.text.opacity(0.9))
                                .fixedSize()
                        }
                    }
                    if r == 0 {
                        Rectangle().fill(Theme.border).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                    }
                }
            }
            .padding(12)
            #endif
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.bgElevated))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.border))
    }
}

// MARK: - 파서

enum MDBlock {
    case paragraph(String)
    case heading(Int, String)
    case listItem(marker: String, indent: Int, text: String)
    case code(lang: String, code: String)
    case table([[String]])
    case quote(String)
    case rule
    case image(String)      // 한 줄이 사진 경로(![](…) 또는 @…)뿐일 때
}

/// 그릴 덩어리: 이어진 문단·제목·목록 줄은 하나로(글 보기 하나에 담아 그 사이를 이어서 고를 수 있게), 나머지 블록은 하나씩
enum MarkdownSegment {
    case flow([MDBlock])
    case block(MDBlock)

    static func split(_ blocks: [MDBlock]) -> [MarkdownSegment] {
        var out: [MarkdownSegment] = []
        var run: [MDBlock] = []
        for b in blocks {
            switch b {
            case .paragraph, .heading, .listItem:
                run.append(b)
            default:
                if !run.isEmpty { out.append(.flow(run)); run = [] }
                out.append(.block(b))
            }
        }
        if !run.isEmpty { out.append(.flow(run)) }
        return out
    }
}

enum MarkdownParser {
    static func parse(_ text: String) -> [MDBlock] {
        var blocks: [MDBlock] = []
        var para: [String] = []
        var table: [[String]] = []
        var quote: [String] = []
        var inCode = false
        var codeLang = ""
        var code: [String] = []

        func flushPara() {
            if !para.isEmpty { blocks.append(.paragraph(para.joined(separator: "\n"))); para = [] }
        }
        func flushTable() {
            if !table.isEmpty { blocks.append(.table(table)); table = [] }
        }
        func flushQuote() {
            if !quote.isEmpty { blocks.append(.quote(quote.joined(separator: "\n"))); quote = [] }
        }
        func flushAll() { flushPara(); flushTable(); flushQuote() }

        for raw in text.components(separatedBy: "\n") {
            let line = raw.replacingOccurrences(of: "\t", with: "    ")
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if inCode {
                if trimmed.hasPrefix("```") {
                    blocks.append(.code(lang: codeLang, code: code.joined(separator: "\n")))
                    inCode = false; code = []
                } else {
                    code.append(line)
                }
                continue
            }
            if trimmed.hasPrefix("```") {
                flushAll()
                inCode = true
                codeLang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                continue
            }
            if trimmed.isEmpty { flushAll(); continue }

            // 표: | a | b |
            if trimmed.hasPrefix("|") {
                flushPara(); flushQuote()
                let cells = splitRow(trimmed)
                if !cells.allSatisfy(isSeparatorCell) { table.append(cells) }
                continue
            }
            flushTable()

            if trimmed.hasPrefix(">") {
                flushPara()
                quote.append(String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces))
                continue
            }
            flushQuote()

            // 한 줄이 사진 경로뿐이면 그림으로(~/.cache/pi-remote/img-* 만)
            let img = ImageTokens.split(trimmed)
            if !img.paths.isEmpty, img.text.isEmpty {
                flushPara()
                for p in img.paths { blocks.append(.image(p)) }
                continue
            }
            if let h = heading(trimmed) { flushPara(); blocks.append(h); continue }
            if isRule(trimmed) { flushPara(); blocks.append(.rule); continue }
            if let item = listItem(line) { flushPara(); blocks.append(item); continue }
            para.append(line)
        }
        if inCode { blocks.append(.code(lang: codeLang, code: code.joined(separator: "\n"))) }
        flushAll()
        return blocks
    }

    /// 줄 안의 꾸밈(굵게·기울임·코드·링크). 코드는 고정폭 + 강조색.
    /// 해석은 InlineMarkdown 이 한다(물결표 하나짜리를 취소선으로 읽지 않게 가려서 넘김).
    static func inline(_ s: String) -> AttributedString {
        var attr = InlineMarkdown.parse(s)
        for run in attr.runs where run.inlinePresentationIntent?.contains(.code) == true {
            attr[run.range].font = .system(size: Typo.inlineCode, design: .monospaced)
            attr[run.range].foregroundColor = Theme.codeInline
        }
        // 맥의 그림 경로(누르면 앱에서 그림 보기): 밑줄로 누를 수 있다고 보임
        for run in attr.runs where run.link.flatMap({ InlineMarkdown.imagePath($0) }) != nil {
            attr[run.range].underlineStyle = .single
        }
        return attr
    }

    private static func heading(_ t: String) -> MDBlock? {
        var level = 0
        for ch in t { if ch == "#" { level += 1 } else { break } }
        guard (1...6).contains(level), t.count > level,
              t[t.index(t.startIndex, offsetBy: level)] == " " else { return nil }
        return .heading(level, String(t.dropFirst(level + 1)))
    }

    private static func isRule(_ t: String) -> Bool {
        let s = t.replacingOccurrences(of: " ", with: "")
        guard s.count >= 3, let c = s.first, "-*_".contains(c) else { return false }
        return s.allSatisfy { $0 == c }
    }

    private static func listItem(_ line: String) -> MDBlock? {
        let lead = line.prefix { $0 == " " }.count
        let rest = line.dropFirst(lead)
        let indent = lead / 2
        for m in ["- ", "* ", "+ "] where rest.hasPrefix(m) {
            let body = String(rest.dropFirst(2))
            // 할 일 목록: - [ ] / - [x]
            if body.hasPrefix("[ ] ") { return .listItem(marker: "☐", indent: indent, text: String(body.dropFirst(4))) }
            if body.lowercased().hasPrefix("[x] ") { return .listItem(marker: "☑", indent: indent, text: String(body.dropFirst(4))) }
            return .listItem(marker: "•", indent: indent, text: body)
        }
        // 1. 또는 1)
        let digits = rest.prefix { $0.isNumber }
        if !digits.isEmpty, digits.count <= 3 {
            let after = rest.dropFirst(digits.count)
            if after.hasPrefix(". ") || after.hasPrefix(") ") {
                return .listItem(marker: "\(digits).", indent: indent, text: String(after.dropFirst(2)))
            }
        }
        return nil
    }

    private static func splitRow(_ t: String) -> [String] {
        var s = t
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        return s.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    private static func isSeparatorCell(_ c: String) -> Bool {
        let s = c.replacingOccurrences(of: ":", with: "")
        return !s.isEmpty && s.allSatisfy { $0 == "-" }
    }
}
