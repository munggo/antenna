import CryptoKit
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// 입력창에 붙인 사진. 고르자마자 칸부터 보이고(받는 중), 줄인 뒤 맥에 미리 올리고, 보낼 때 글과 함께 pi 에 넣는다.
struct Attachment: Identifiable, Equatable {
    enum State: Equatable {
        case preparing          // 고른 사진을 받아 줄이는 중
        case uploading
        case ready(String)      // 맥에 저장된 경로
        case failed
    }
    let id: String
    var preview: Data?          // 입력창 썸네일용 작은 JPEG(사진을 받기 전에는 없음)
    var state: State
    /// 영상이면 그 정보(12-08). 준비가 끝나면 state 의 경로는 맥에 저장한 영상
    var video: VideoInfo?
    /// 사진·영상이 아닌 맥 파일·폴더의 경로(맥 앱에서 끌어다 놓은 것, 12-09). 맥에 이미 있어 올리지 않고, 보낼 때 경로 글로 들어간다.
    /// preview 는 그 파일의 Quick Look 섬네일이나 아이콘.
    /// 폰의 파일 앱에서 고른 것(12-10)은 올리는 동안 원래 이름, 맥에 올라가면 맥에 저장된 경로(FileAttach.swift)
    var file: String? = nil
    /// 폰에서 고른 파일을 맥에 올리는 진행(0~1, 칸에 % 로 보임)
    var progress: Double = 0

    var path: String? { if case .ready(let p) = state { return p } else { return nil } }
    /// 함께 넣을 사진 경로: 사진은 자기, 영상은 장면 사진들, 파일 칩은 없음
    var imagePaths: [String] {
        guard file == nil, let p = path else { return [] }
        return video.map { $0.frames.map(\.path) } ?? [p]
    }
}

/// 영상 첨부의 진행과 결과(VideoAttach.swift 가 채움)
struct VideoInfo: Equatable {
    var duration: Double = 0
    /// 맥에 올린 장면 사진(시각, 경로)
    var frames: [VideoFrame] = []
    /// 받아쓴 소리(소리가 없거나 받아쓰지 못했으면 nil)
    var speech: String?
    /// 줄이고 올리는 진행(0~1)
    var progress: Double = 0
    /// 실패했을 때 까닭
    var error: String?
}

struct VideoFrame: Equatable {
    let time: Double
    let path: String
}

/// 입력창에 붙인 것들을 보낼 글로: 사진은 글 앞에 '@경로', 영상은 묶음 글(VideoPrep.block).
/// images 는 확장(pi)에 함께 넘길 사진 경로(영상은 장면 사진). 영상이 없으면 예전과 같은 모양('@경로 @경로 글')
enum AttachmentText {
    static func compose(_ list: [Attachment], body: String) -> (text: String, images: [String]) {
        let ready = list.filter { $0.path != nil }
        let photos = ready.filter { $0.video == nil && $0.file == nil }.compactMap { $0.path.map { "@\($0)" } }
            + ready.compactMap(\.file).map(quoted)   // 파일 칩은 경로 글 그대로(입력칸에 경로를 넣던 예전과 같은 글)
        let videos = ready.compactMap { a -> String? in
            guard let v = a.video, let p = a.path else { return nil }
            return VideoPrep.block(path: p, duration: v.duration, frames: v.frames.map { ($0.time, $0.path) }, speech: v.speech)
        }
        let images = ready.flatMap(\.imagePaths)
        if videos.isEmpty {
            return ((photos + (body.isEmpty ? [] : [body])).joined(separator: " "), images)
        }
        let head = photos.joined(separator: " ")
        let parts = (head.isEmpty ? [] : [head]) + videos + (body.isEmpty ? [] : [body])
        return (parts.joined(separator: "\n"), images)
    }

    /// 빈칸이 든 경로는 따옴표로 묶는다(글 속에서 한 덩어리로 읽히게)
    static func quoted(_ path: String) -> String {
        path.contains(where: \.isWhitespace) ? "\"\(path)\"" : path
    }
}

/// 글 속 사진 경로(@…/.cache/pi-remote/img-숫자.jpg, ![](…)) 를 찾아 그림으로 바꿔 보여주기 위한 도구
enum ImageTokens {
    private static let pathPattern = #"/[^\s()]*?/\.cache/pi-remote/img-\d+\.(?:jpe?g|png)"#
    private static let token = try! NSRegularExpression(
        pattern: #"(?:!\[[^\]]*\]\((\#(pathPattern))\)|@(\#(pathPattern)))\s*"#)
    /// pi 가 사진을 받으면 모델에게 알려주려고 덧붙이는 크기 안내 → 말풍선에선 숨김
    private static let piImageNote = try! NSRegularExpression(
        pattern: #"\s*\[Image: original \d+x\d+, displayed at \d+x\d+\.[^\]]*\]"#)

    /// pi 가 붙인 사진 크기 안내를 지운다(영상 묶음을 읽기 전에)
    static func stripNotes(_ text: String) -> String {
        piImageNote.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: (text as NSString).length), withTemplate: "")
    }

    /// 글에서 사진 경로를 뽑고, 경로를 지운 나머지 글을 돌려준다
    static func split(_ text: String) -> (paths: [String], text: String) {
        let ns = text as NSString
        var paths: [String] = []
        for m in token.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            for g in 1...2 where m.range(at: g).location != NSNotFound {
                paths.append(ns.substring(with: m.range(at: g)))
            }
        }
        // 같은 사진이 여러 번 붙어 있으면 한 번만(순서 유지)
        var seen = Set<String>()
        paths = paths.filter { seen.insert($0).inserted }
        var rest = token.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: ns.length), withTemplate: "")
        rest = piImageNote.stringByReplacingMatches(in: rest, range: NSRange(location: 0, length: (rest as NSString).length), withTemplate: "")
        return (paths, rest.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

/// 썸네일 저장소. 기기에 저장해 두고, 없으면 맥에서 받아온다(브리지 thumb 요청).
/// 전체화면으로 보고 있는 사진
struct ViewingImage: Identifiable, Equatable { let id: String }   // id = 사진 경로

final class ThumbStore: ObservableObject {
    enum Size: String { case small, large, full }   // 말풍선 / 답변 속 그림 / 전체화면 확대용 원본

    /// 탭해서 전체화면으로 열린 사진(채팅 화면이 이 값으로 전체화면 보기를 띄운다)
    @Published var viewing: ViewingImage?

    @Published private(set) var images: [String: UIImage] = [:]   // 키: "파일이름|크기"
    /// 맥에 없다고 확인된 사진(읽은 사진이 기록에 없을 때 등) → 자리를 비워 두지 않고 숨김
    @Published private(set) var missing = Set<String>()
    /// 맥에 썸네일을 요청하는 함수(세션이 연결)
    var fetch: ((_ path: String, _ size: Size) -> Void)?
    private var requested = Set<String>()
    private let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("thumbs")
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    /// 맥의 일반 그림 파일인지(답 속 경로를 눌러 본 것, 11-25). 폰에서 올린 사진(…/.cache/pi-remote/img-숫자)·도구가 읽은 사진(toolimg-)이 아닌 것
    static func isMacFile(_ path: String) -> Bool {
        let name = (path as NSString).lastPathComponent
        if name.hasPrefix("toolimg-") { return false }
        let uploaded = name.range(of: #"^img-\d+\.(?:jpe?g|png)$"#, options: [.regularExpression, .caseInsensitive]) != nil
        // 맥 연결부(server/bridge.mjs 의 makeThumb)와 같은 가름: 폴더 없이 이름만이거나 사진 폴더(…/.cache/pi-remote)에 있으면 올린 사진
        return !(uploaded && (!path.contains("/") || (path as NSString).deletingLastPathComponent.hasSuffix("/.cache/pi-remote")))
    }

    private func key(_ path: String, _ size: Size) -> String {
        // 맥의 일반 그림은 폴더가 달라도 이름이 같을 수 있어 경로 전체로 가른다
        guard Self.isMacFile(path) else { return "\((path as NSString).lastPathComponent)|\(size.rawValue)" }
        let digest = SHA256.hash(data: Data(path.utf8)).prefix(10).map { String(format: "%02x", $0) }.joined()
        return "mac-\(digest)|\(size.rawValue)"
    }

    /// 맥이 그림을 주지 못한 까닭(키: 경로). 전체 화면 보기가 '받는 중' 대신 이 글을 보인다
    @Published private(set) var errors: [String: String] = [:]

    /// 맥이 그림을 주지 못함(없는 파일·그림이 아님 등) → 까닭을 남기고 다시 요청할 수 있게
    func fail(_ path: String, _ size: Size, _ why: String) {
        requested.remove(key(path, size))
        errors[path] = why
    }

    private func file(_ key: String) -> URL {
        dir.appendingPathComponent(key.replacingOccurrences(of: "|", with: "-") + ".jpg")
    }

    func image(_ path: String, _ size: Size) -> UIImage? {
        let k = key(path, size)
        if let img = images[k] { return img }
        if let data = try? Data(contentsOf: file(k)), let img = UIImage(data: data) {
            DispatchQueue.main.async { self.images[k] = img }
            return img
        }
        // 큰 그림이 없으면 작은 그림이라도
        if size == .large { return images[key(path, .small)] }
        return nil
    }

    /// 받아 둔 그림 파일(없으면 nil). 저장하기에 씀
    func fileURL(_ path: String, _ size: Size) -> URL? {
        let u = file(key(path, size))
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    /// 화면에 처음 보일 때 호출: 기기에 없으면 맥에 한 번만 요청.
    /// fresh 면 받아 둔 것이 있어도 다시 받는다(맥의 일반 그림은 같은 경로에 다시 만들어질 수 있어서. 받는 동안은 받아 둔 것을 보임)
    func request(_ path: String, _ size: Size, fresh: Bool = false) {
        let k = key(path, size)
        if fresh {
            requested.remove(k)
            errors[path] = nil
        } else {
            guard images[k] == nil, !FileManager.default.fileExists(atPath: file(k).path) else { return }
        }
        guard !requested.contains(k) else { return }
        requested.insert(k)
        fetch?(path, size)
    }

    /// 받은(또는 직접 만든) 썸네일 저장
    func store(_ path: String, _ size: Size, data: Data) {
        let k = key(path, size)
        try? data.write(to: file(k), options: .atomic)
        if let img = UIImage(data: data) { images[k] = img }
        errors[path] = nil
    }

    /// 요청 실패(연결 끊김 등) → 나중에 다시 요청할 수 있게
    func forget(_ path: String, _ size: Size) { requested.remove(key(path, size)) }

    func markMissing(_ path: String) { missing.insert(path) }
    func isMissing(_ path: String) -> Bool { missing.contains(path) }
}

/// 사진(채팅 속 사진·pi 가 읽은 사진)을 파일로: 받아 둔 가장 선명한 그림 파일, 없으면 받아 온 뒤(폰의 저장 메뉴·맥의 사진 저장이 씀)
extension ThumbStore {
    func bestFile(_ path: String, _ done: @escaping (URL?) -> Void) {
        let tool = path.hasPrefix("toolimg-")
        let want: Size = tool ? .large : .full
        func pick() -> URL? {
            for s in [want, .large, .small] { if let u = fileURL(path, s) { return u } }
            return nil
        }
        if let u = fileURL(path, want) { done(named(u, path)); return }
        request(path, want)
        var tries = 0
        func poll() {
            if let u = fileURL(path, want) { done(named(u, path)); return }
            tries += 1
            if tries > 40 { done(pick().map { named($0, path) }); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { poll() }
        }
        poll()
    }

    /// 저장할 때 보일 이름(캐시 이름 'img-1-full.jpg' → 'img-1.jpg')
    private func named(_ src: URL, _ path: String) -> URL {
        let base = ((path as NSString).lastPathComponent as NSString).deletingPathExtension
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("save-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dst = dir.appendingPathComponent("\(base).jpg")
        return (try? FileManager.default.copyItem(at: src, to: dst)) != nil ? dst : src
    }
}

/// 사진 한 장(말풍선·답변 속). 기기에 없으면 맥에서 받아와 표시.
struct ThumbView: View {
    @EnvironmentObject private var thumbs: ThumbStore
    let path: String
    var size: ThumbStore.Size = .small
    var fit = false     // 답변 속 큰 그림은 잘리지 않게 전체를 보여줌
    var tappable = true // 탭하면 전체화면(단계 상세 창 안에서는 끔: 창 위에 또 띄울 수 없음)
    var axId = "bubbleThumb"

    var body: some View {
        Group {
            if let img = thumbs.image(path, size) {
                if fit {
                    Image(uiImage: img).resizable().scaledToFit()
                } else {
                    Image(uiImage: img).resizable().scaledToFill()
                }
            } else {
                ZStack {
                    Theme.surfaceHigh
                    Image(systemName: "photo").foregroundColor(Theme.muted)
                }
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { if tappable { thumbs.viewing = ViewingImage(id: path) } }   // 탭 → 전체화면 보기
        #if os(iOS)
        // 길게 누르기 → 저장(사진 앱·pi-remote 폴더·다른 위치)
        .contextMenu {
            if tappable {
                SaveMenuItems(media: true, host: "main") { use in
                    thumbs.bestFile(path) { u in
                        if let u { use(u) } else { SaveCenter.shared.say(String(localized: "사진을 아직 받지 못했어요. 잠시 뒤 다시 해 주세요")) }
                    }
                }
            }
        }
        #else
        // 맥: 오른쪽 클릭 → 저장할 곳을 골라 저장
        .contextMenu {
            if tappable {
                Button("사진 저장…") { thumbs.bestFile(path) { u in if let u { MacSave.save(u) } } }
            }
        }
        #endif
        .onAppear { thumbs.request(path, size) }
        .accessibilityIdentifier(axId)
    }
}

/// 말풍선 위 사진들(오른쪽 정렬). 한 줄에 최대 3장, 넘치면 다음 줄로.
/// (한 줄에 다 늘어놓으면 사진이 많을 때 화면보다 넓어져 화면 전체가 옆으로 밀렸음)
/// 말풍선의 영상 칸(12-08): 가운데 장면 그림에 ▶·길이, 아래에 받아쓴 소리. 누르면 장면 사진들을 크게 본다
struct VideoTile: View {
    let block: VideoTokens.Block
    static let width: CGFloat = 220

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .bottomLeading) {
                if let first = block.frames.first {
                    ThumbView(path: first, axId: "bubbleVideo")
                } else {
                    Theme.surfaceHigh
                }
                Image(systemName: "play.circle.fill")
                    .font(.system(size: 34))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, Color.black.opacity(0.45))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .allowsHitTesting(false)
                HStack(spacing: 4) {
                    Image(systemName: "video.fill").font(.system(size: 10))
                    Text(verbatim: block.duration)
                    if block.frames.count > 1 { Text("· 장면 \(block.frames.count)장") }
                }
                .font(.system(size: Typo.caption, weight: .semibold).monospacedDigit())
                .foregroundColor(.white)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(Capsule().fill(Color.black.opacity(0.55)))
                .padding(7)
                .allowsHitTesting(false)
            }
            .frame(width: Self.width, height: Self.width * 9 / 16)
            .clipped()
            if !block.speech.isEmpty {
                Foldable(guess: Fold.guessBubble(block.speech), fade: Theme.bubble) {
                    HStack(alignment: .top, spacing: 6) {
                        Image(systemName: "waveform").font(.system(size: 11)).foregroundColor(Theme.muted).padding(.top, 2)
                        Text(block.speech)
                            .font(.system(size: Typo.caption + 1))
                            .foregroundColor(Theme.text)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(width: Self.width, alignment: .leading)
                .background(Theme.bubble)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bubbleVideoTile")
        .accessibilityLabel(Text("영상 \(block.duration)"))
    }
}

struct ThumbRow: View {
    let paths: [String]
    static let side: CGFloat = 88

    var body: some View {
        let cols = Array(repeating: GridItem(.fixed(Self.side), spacing: 6), count: min(max(paths.count, 1), 3))
        LazyVGrid(columns: cols, alignment: .trailing, spacing: 6) {
            ForEach(Array(paths.enumerated()), id: \.offset) { _, p in
                ThumbView(path: p)
                    .frame(width: Self.side, height: Self.side)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
        .fixedSize()
    }
}
