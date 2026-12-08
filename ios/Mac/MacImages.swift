import AppKit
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
            let videos = panel.urls.filter(isVideo)
            let datas = panel.urls.filter { !isVideo($0) }.compactMap { try? Data(contentsOf: $0) }
            Task { @MainActor in
                for v in videos { session.addVideo(v, owned: false) }
                add(datas: datas, to: session)
            }
        }
    }

    nonisolated static func isVideo(_ url: URL) -> Bool {
        UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) == true
    }

    /// 창에 끌어다 놓은 것: 사진 파일이나 그림이면 첨부. 받을 것이 하나라도 있었으면 true
    static func drop(_ providers: [NSItemProvider], to session: TerminalSession) -> Bool {
        var took = false
        for p in providers {
            if p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                took = true
                p.loadDataRepresentation(forTypeIdentifier: UTType.fileURL.identifier) { data, _ in
                    guard let data, let url = URL(dataRepresentation: data, relativeTo: nil) else { return }
                    if isVideo(url) {
                        Task { @MainActor in session.addVideo(url, owned: false) }
                        return
                    }
                    guard UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true,
                          let image = try? Data(contentsOf: url) else { return }
                    Task { @MainActor in add(datas: [image], to: session) }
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
