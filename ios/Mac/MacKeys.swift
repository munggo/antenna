import AppKit
import UniformTypeIdentifiers

// 맥 앱의 키·탭·붙여 넣기 판단. 앱을 띄우지 않고 테스트할 수 있게 다른 앱 파일에 기대지 않는다

/// 탭 목록 계산에 쓰는 탭 모양(TmuxWindow 가 따름)
protocol MacTabItem {
    var index: Int { get }
    var active: Bool { get }
    var name: String { get }
    var model: String { get }
}

enum MacTabs {
    /// 지금 탭에서 d 칸 떨어진 탭 번호(끝에서 넘으면 반대쪽 끝으로). 탭이 없으면 nil
    static func neighbor<T: MacTabItem>(of windows: [T], step d: Int) -> Int? {
        let sorted = windows.sorted { $0.index < $1.index }
        guard !sorted.isEmpty else { return nil }
        let at = sorted.firstIndex(where: \.active) ?? 0
        let n = sorted.count
        return sorted[((at + d) % n + n) % n].index
    }

    /// 탭 찾기: 번호·이름·모델에 찾는 말이 들어간 탭(번호 순). 찾는 말이 탭 번호와 똑같으면 그 탭을 맨 앞에
    static func matches<T: MacTabItem>(_ windows: [T], query: String) -> [T] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let sorted = windows.sorted { $0.index < $1.index }
        guard !q.isEmpty else { return sorted }
        var hits = sorted.filter { "\($0.index) \($0.name) \($0.model)".lowercased().contains(q) }
        if let exact = hits.firstIndex(where: { String($0.index) == q }) {
            hits.insert(hits.remove(at: exact), at: 0)
        }
        return hits
    }
}

/// 입력 칸의 ⏎
enum MacReturnKey {
    enum Action: Equatable {
        /// 조합 중인 글이 남아 있음: 입력기에 맡긴다(일본어 등은 ⏎ 로 변환을 확정)
        case leaveToInputMethod
        /// ⇧⏎·⌥⏎·⌃⏎: 줄바꿈
        case newline
        /// 보내기
        case submit
    }

    static func action(markedText: Bool, flags: NSEvent.ModifierFlags) -> Action {
        if markedText { return .leaveToInputMethod }
        if !flags.intersection([.shift, .option, .control]).isEmpty { return .newline }
        return .submit
    }
}

enum MacPaste {
    /// 클립보드의 사진: Finder 에서 복사한 사진 파일, 또는 그림(글보다 그림이 먼저 실린 경우). 사진이 아니면 nil(글로 붙여 넣음)
    static func imageDatas(_ pb: NSPasteboard) -> [Data]? {
        let fileOptions: [NSPasteboard.ReadingOptionKey: Any] = [
            .urlReadingFileURLsOnly: true,
            .urlReadingContentsConformToTypes: [UTType.image.identifier],
        ]
        if let urls = pb.readObjects(forClasses: [NSURL.self], options: fileOptions) as? [URL], !urls.isEmpty {
            let datas = urls.compactMap { try? Data(contentsOf: $0) }
            return datas.isEmpty ? nil : datas
        }
        // 문서 프로그램은 글에 그림 표현을 함께 싣기도 해서, 실린 순서(앞이 원래 모양)로 정한다
        let types = pb.types ?? []
        let imageTypes: [NSPasteboard.PasteboardType] = [.png, .tiff, .init(UTType.jpeg.identifier), .init(UTType.heic.identifier)]
        guard let imageAt = types.firstIndex(where: imageTypes.contains) else { return nil }
        if let textAt = types.firstIndex(of: .string), textAt < imageAt { return nil }
        return pb.data(forType: types[imageAt]).map { [$0] }
    }
}
