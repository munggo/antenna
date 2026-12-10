import Foundation
import QuickLookThumbnailing
import UIKit
import UniformTypeIdentifiers

/// 폰에서 파일 첨부(12-10 사용자 '앱에서 파일 첨부'): + 메뉴 '파일 첨부' → 파일 앱에서 고른 것을
/// 사진은 사진처럼(줄여서), 영상은 영상처럼, 그 밖의 파일은 칩으로 붙여 맥에 원래 이름으로 올린다(server/file-upload.mjs).
/// 보낼 때는 맥에 저장된 경로가 글로 들어간다(맥 앱에서 끌어다 놓은 파일 칩과 같은 모양). 여러 개를 고르면 하나씩 차례로 올린다
extension TerminalSession {
    @MainActor
    func addPickedFiles(_ urls: [URL]) {
        for url in urls {
            let type = UTType(filenameExtension: url.pathExtension)
            if type?.conforms(to: .movie) == true {
                addPickedVideo(url)
            } else if type?.conforms(to: .image) == true {
                addPickedImage(url)
            } else {
                addPickedFile(url)
            }
        }
    }

    /// 사진: 사진 보관함에서 고른 것처럼 줄여 올린다. 줄이지 못하는 그림(SVG 등)은 파일로
    @MainActor
    private func addPickedImage(_ url: URL) {
        let id = reserveAttachment()
        Task { @MainActor in
            let made = try? await FileAttach.read(url) { u -> (Data, Data?)? in
                guard let full = ImageShrink.jpeg(from: try Data(contentsOf: u)) else { return nil }
                return (full, ImageShrink.jpeg(from: full, maxPixel: 300, quality: 0.8))
            }
            guard let made = made ?? nil else {
                if updateAttachment(id, { _ in }) {   // 그사이 칸을 빼지 않았으면 파일로 붙임
                    removeAttachment(id)
                    addPickedFile(url)
                }
                return
            }
            if let preview = made.1 { setAttachmentPreview(id, preview) }
            uploadAttachment(id, full: made.0)
        }
    }

    /// 영상: 임시 사본을 받아 영상 첨부 흐름에(장면·줄이기·받아쓰기, VideoAttach.swift)
    @MainActor
    private func addPickedVideo(_ url: URL) {
        let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("antenna-pick-\(UUID().uuidString).\(ext)")
        Task { @MainActor in
            do {
                try await FileAttach.read(url) { try FileManager.default.copyItem(at: $0, to: copy) }
                addVideo(copy, owned: true)
            } catch {
                chat.showNotice(String(localized: "영상을 받지 못했어요"))
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            }
        }
    }

    /// 그 밖의 파일: 이름과 아이콘으로 칩을 바로 띄우고 → 임시 사본(iCloud 에만 있으면 이때 내려받음) → Quick Look 섬네일 →
    /// 조각으로 맥에 올림(칸에 %). 다 올라가면 칩의 경로가 맥에 저장된 경로가 된다
    @MainActor
    private func addPickedFile(_ url: URL) {
        let name = url.lastPathComponent
        let id = reserveAttachment()
        let icon = FileAttach.icon
        updateAttachment(id) {
            $0.file = name
            $0.preview = icon
        }
        let before = FileAttach.queue
        let job = Task { @MainActor in
            await before?.value   // 앞에 고른 파일이 다 올라간 뒤에(맥은 한 연결에서 넷까지만 함께 받음)
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("antenna-file-\(UUID().uuidString)", isDirectory: true)
            defer {
                try? FileManager.default.removeItem(at: dir)
                videoTasks[id] = nil
            }
            guard !Task.isCancelled else { return }
            let copy = dir.appendingPathComponent(name)
            do {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                try await FileAttach.read(url) { src in
                    if (try? src.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true { throw FileAttach.Failure.folder }
                    try FileManager.default.copyItem(at: src, to: copy)
                }
            } catch {
                guard !Task.isCancelled else { return }
                failAttachment(id)
                chat.showNotice(error as? FileAttach.Failure == .folder
                    ? String(localized: "폴더는 첨부할 수 없어요")
                    : String(localized: "파일을 읽지 못했어요: \(name)"))
                UINotificationFeedbackGenerator().notificationOccurred(.error)
                return
            }
            if let thumb = await FileAttach.thumbnail(copy) { setAttachmentPreview(id, thumb) }
            guard !Task.isCancelled, updateAttachment(id, { $0.state = .uploading }) else { return }
            do {
                let path = try await uploadChunked(copy, kind: "file", extra: ["name": name],
                                                   failText: String(localized: "파일을 올리지 못했어요")) { p in
                    self.updateAttachment(id) { $0.progress = p }
                }
                updateAttachment(id) {
                    $0.file = path
                    $0.progress = 1
                    $0.state = .ready(path)
                }
            } catch is CancellationError {
                return
            } catch {
                updateAttachment(id) { $0.state = .failed }
                chat.showNotice(FileAttach.reason(error))
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            }
        }
        videoTasks[id] = job
        FileAttach.queue = job
    }
}

enum FileAttach {
    enum Failure: Error { case folder }

    /// 마지막에 고른 파일의 올리기 작업(다음 파일은 이것이 끝난 뒤에 시작)
    @MainActor static var queue: Task<Void, Never>?

    /// 파일 앱에서 고른 것을 읽는다: 허락 범위를 열고, 파일 조정자로 읽어(iCloud 에만 있는 파일은 이때 내려받음) body 에 넘긴다.
    /// 화면(메인) 밖에서 돈다
    static func read<T>(_ url: URL, _ body: @escaping (URL) throws -> T) async throws -> T {
        try await Task.detached(priority: .userInitiated) {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            var coordError: NSError?
            var result: Result<T, Error> = .failure(CocoaError(.fileReadUnknown))
            NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordError) { src in
                result = Result { try body(src) }
            }
            if let coordError { throw coordError }
            return try result.get()
        }.value
    }

    /// 섬네일을 받기 전 칩 그림(문서 아이콘)
    @MainActor static let icon: Data? = {
        let conf = UIImage.SymbolConfiguration(pointSize: 44, weight: .regular)
        guard let img = UIImage(systemName: "doc.fill", withConfiguration: conf)?.withTintColor(.systemGray, renderingMode: .alwaysOriginal) else { return nil }
        return square(img)
    }()

    /// Quick Look 섬네일(PDF 첫 장·문서·압축 파일 아이콘 등). 못 만들면 nil
    static func thumbnail(_ url: URL) async -> Data? {
        let req = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: 58, height: 58), scale: 2, representationTypes: [.icon, .thumbnail])
        guard let rep = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: req) else { return nil }
        return square(rep.uiImage)
    }

    /// 그림을 116×116 PNG 안에 비율대로 맞춰 그린다(남는 곳은 투명). 칩이 58pt 라 2배
    static func square(_ image: UIImage, side: CGFloat = 116) -> Data? {
        guard image.size.width > 0, image.size.height > 0 else { return nil }
        let k = min(side / image.size.width, side / image.size.height)
        let w = image.size.width * k, h = image.size.height * k
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).pngData { _ in
            image.draw(in: CGRect(x: (side - w) / 2, y: (side - h) / 2, width: w, height: h))
        }
    }

    /// 사용자에게 보일 까닭
    static func reason(_ error: Error) -> String {
        switch error {
        case VoiceError.offline: return String(localized: "맥에 연결이 끊겨 파일을 올리지 못했어요")
        case VoiceError.timeout: return String(localized: "파일을 올리는 데 너무 오래 걸려요")
        default:
            let m = error.localizedDescription
            return m.isEmpty ? String(localized: "파일을 올리지 못했어요") : m
        }
    }

    #if DEBUG
    /// 화면 시험용 파일(PI_REMOTE_TEST=attach-file): 이름에 빈칸·한글, 조각 셋으로 나뉘는 크기(약 1.1MB). 첫 줄로 맥에 간 내용을 확인
    static func testFile() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("시험 보고서.txt")
        var text = "antenna 파일 첨부 시험\n"
        while text.utf8.count < 1_100_000 { text += "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde\n" }
        try? text.write(to: url, atomically: true, encoding: .utf8)
        return url
    }
    #endif
}
