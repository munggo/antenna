import AppKit
import QuickLookThumbnailing
import SwiftUI
import UniformTypeIdentifiers

/// 맥에서 사진·영상 붙이기: 파일 고르기·끌어다 놓기·⌘V 로 받은 사진을 줄여 입력창 첨부칸에(폰의 사진 보관함·붙여넣기와 같은 길).
/// 영상 파일은 폰과 같이 장면을 뽑고 줄여 올린다(VideoAttach.swift, 12-08)
@MainActor
enum MacAttach {
    /// 그림 데이터들(사진 파일 내용·클립보드 그림)을 줄여 첨부칸에. 그림이 아니면 경고음
    static func add(datas: [Data], to session: TerminalSession) {
        Task {
            for data in datas {
                let made = await Task.detached(priority: .userInitiated) { () -> (Data, Data)? in
                    guard let full = ImageShrink.jpeg(from: data),
                          let preview = ImageShrink.jpeg(from: full, maxPixel: 300, quality: 0.8) else { return nil }
                    return (full, preview)
                }.value
                if let (full, preview) = made { session.addAttachment(full: full, preview: preview) } else { NSSound.beep() }
            }
        }
    }

    /// 사진·영상 파일 고르기 창(여러 개)
    static func pickFiles(to session: TerminalSession) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.image, .movie]
        panel.begin { result in
            guard result == .OK else { return }
            Task { @MainActor in addFiles(panel.urls, to: session) }
        }
    }

    /// 파일들을 첨부칸에: 영상은 장면을 뽑아서, 사진은 줄여서, 그 밖의 파일·폴더는 섬네일 칩으로(보낼 때 경로 글)
    static func addFiles(_ urls: [URL], to session: TerminalSession) {
        let media = urls.filter(isMedia)
        for v in media.filter(isVideo) { session.addVideo(v, owned: false) }
        add(datas: media.filter { !isVideo($0) }.compactMap { try? Data(contentsOf: $0) }, to: session)
        for u in urls where !isMedia(u) { addFile(u, to: session) }
    }

    /// 사진·영상이 아닌 파일·폴더: 아이콘으로 칩을 바로 붙이고, Quick Look 섬네일(PDF 첫 장·문서 등)이 나오면 그것으로 바꾼다
    static func addFile(_ url: URL, to session: TerminalSession) {
        let id = session.addFileAttachment(url.path, preview: square(NSWorkspace.shared.icon(forFile: url.path)))
        let req = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: 58, height: 58), scale: 2, representationTypes: .thumbnail)
        QLThumbnailGenerator.shared.generateBestRepresentation(for: req) { rep, _ in
            guard let rep, let data = square(rep.nsImage) else { return }
            Task { @MainActor in session.setAttachmentPreview(id, data) }
        }
    }

    /// 그림을 116×116 PNG 안에 비율대로 맞춰 그린다(남는 곳은 투명). 칩이 58pt 라 2배
    nonisolated static func square(_ image: NSImage, side: Int = 116) -> Data? {
        guard image.size.width > 0, image.size.height > 0,
              let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8,
                                         samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                         bytesPerRow: 0, bitsPerPixel: 0),
              let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
        let s = CGFloat(side), k = min(s / image.size.width, s / image.size.height)
        let w = image.size.width * k, h = image.size.height * k
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = ctx
        image.draw(in: NSRect(x: (s - w) / 2, y: (s - h) / 2, width: w, height: h))
        NSGraphicsContext.restoreGraphicsState()
        return rep.representation(using: .png, properties: [:])
    }

    nonisolated static func isVideo(_ url: URL) -> Bool {
        UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) == true
    }

    /// 첨부칸에 붙일 수 있는 파일(사진·영상)
    nonisolated static func isMedia(_ url: URL) -> Bool {
        guard let t = UTType(filenameExtension: url.pathExtension) else { return false }
        return t.conforms(to: .image) || t.conforms(to: .movie)
    }

    /// 창에 끌어다 놓은 것: 파일은 첨부칸에(사진·영상은 미리보기, 그 밖의 파일은 섬네일 칩), 그림이면 첨부. 받을 것이 하나라도 있었으면 true
    static func drop(_ providers: [NSItemProvider], to session: TerminalSession) -> Bool {
        var took = false
        for p in providers {
            if p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                took = true
                p.loadDataRepresentation(forTypeIdentifier: UTType.fileURL.identifier) { data, _ in
                    guard let data, let url = URL(dataRepresentation: data, relativeTo: nil) else { return }
                    Task { @MainActor in addFiles([url], to: session) }
                }
            } else if p.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                took = true
                p.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    guard let data else { return }
                    Task { @MainActor in add(datas: [data], to: session) }
                }
            }
        }
        return took
    }
}

/// 맥에서 파일 저장: 저장할 곳을 고르는 창을 띄워 복사(사진·아티팩트)
enum MacSave {
    static func save(_ url: URL) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = url.lastPathComponent
        panel.canCreateDirectories = true
        panel.begin { result in
            guard result == .OK, let dest = panel.url else { return }
            try? FileManager.default.removeItem(at: dest)
            do { try FileManager.default.copyItem(at: url, to: dest) } catch { NSSound.beep() }
        }
    }
}

/// 사진 크게 보기(맥): 창 위에 내려오는 시트. ←·→ 로 넘기고, 저장하고, Esc 로 닫는다
struct MacImageViewer: View {
    @EnvironmentObject private var thumbs: ThumbStore
    @Environment(\.dismiss) private var dismiss
    let paths: [String]
    @State private var index: Int

    init(paths: [String], start: String) {
        let list = paths.contains(start) ? paths : [start]
        self.paths = list
        _index = State(initialValue: list.firstIndex(of: start) ?? 0)
    }

    private var path: String { paths[min(index, paths.count - 1)] }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text(paths.count > 1 ? "\(index + 1) / \(paths.count)" : " ")
                    .font(.system(size: 13, weight: .medium)).foregroundColor(Theme.muted)
                Spacer()
                Button("저장…") { thumbs.bestFile(path) { u in if let u { MacSave.save(u) } else { NSSound.beep() } } }
                    .keyboardShortcut("s", modifiers: .command)
                Button("닫기") { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            ZStack {
                Color.black.opacity(0.92)
                if let img = thumbs.image(path, .full) ?? thumbs.image(path, .large) ?? thumbs.image(path, .small) {
                    Image(nsImage: img).resizable().scaledToFit().padding(12)
                } else {
                    ProgressView().controlSize(.small)
                }
                if paths.count > 1 {
                    HStack {
                        arrow("chevron.left", enabled: index > 0) { index -= 1 }
                            .keyboardShortcut(.leftArrow, modifiers: [])
                        Spacer()
                        arrow("chevron.right", enabled: index < paths.count - 1) { index += 1 }
                            .keyboardShortcut(.rightArrow, modifiers: [])
                    }
                    .padding(.horizontal, 12)
                }
            }
        }
        .frame(minWidth: 640, idealWidth: 960, minHeight: 480, idealHeight: 720)
        .onAppear(perform: load)
        .onChange(of: index) { _ in load() }
    }

    private func load() {
        thumbs.request(path, path.hasPrefix("toolimg-") ? .large : .full, fresh: ThumbStore.isMacFile(path))
    }

    private func arrow(_ icon: String, enabled: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 18, weight: .semibold))
                .foregroundColor(.white.opacity(enabled ? 0.9 : 0.25))
                .frame(width: 40, height: 40)
                .background(Circle().fill(Color.white.opacity(0.12)))
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}
