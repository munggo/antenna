import AppKit
import SwiftUI

// 폰 앱과 함께 쓰는 파일(Theme·Attachments·TerminalSession·채팅 화면·입력창)이 색·이미지·글꼴·클립보드 등을 UIKit 이름으로 쓴다.
// 맥에서는 같은 일을 하는 AppKit 타입으로 이어 준다(폰 쪽 코드는 그대로 두려고)
typealias UIColor = NSColor
typealias UIImage = NSImage
typealias UIFont = NSFont
/// 폰 코드의 UIApplication.didBecomeActiveNotification 등(맥의 앱 객체가 같은 이름을 가짐)
typealias UIApplication = NSApplication

extension NSColor {
    /// 폰의 UIColor { traits in … } 와 같은 동적 색: 맥의 밝은·어두운 모드를 따른다
    struct Traits {
        enum Style { case light, dark }
        let userInterfaceStyle: Style
    }

    convenience init(_ provider: @escaping (Traits) -> NSColor) {
        self.init(name: nil) { appearance in
            let dark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            return provider(Traits(userInterfaceStyle: dark ? .dark : .light))
        }
    }
}

extension NSFont {
    /// 폰의 UIFont.lineHeight 와 같은 값(한 줄 높이)
    var lineHeight: CGFloat { ceil(ascender - descender + leading) }
}

extension NSImage {
    /// 폰의 UIImage.jpegData 와 같은 일
    func jpegData(compressionQuality q: CGFloat) -> Data? {
        guard let cg = cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        return NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: q])
    }
}

extension Image {
    /// 폰 코드의 Image(uiImage:)
    init(uiImage: NSImage) { self.init(nsImage: uiImage) }
}

/// 폰 코드가 접기 기준 등을 화면 크기에서 정한다: 맥은 지금 화면의 크기
struct UIScreen {
    static let main = UIScreen()
    var bounds: CGRect { NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900) }
}

// 진동(햅틱): 맥에는 없으므로 아무것도 하지 않는다
final class UIImpactFeedbackGenerator {
    enum FeedbackStyle { case light, medium, heavy, soft, rigid }
    init(style: FeedbackStyle = .medium) {}
    func impactOccurred() {}
    func prepare() {}
}

final class UINotificationFeedbackGenerator {
    enum FeedbackType { case success, warning, error }
    func notificationOccurred(_ type: FeedbackType) {}
    func prepare() {}
}

final class UISelectionFeedbackGenerator {
    func selectionChanged() {}
    func prepare() {}
}

/// 클립보드(폰 코드가 쓰는 만큼): 맥의 NSPasteboard
final class UIPasteboard {
    static let general = UIPasteboard()
    /// 맥에는 클립보드가 바뀌었다는 알림이 없다(앱이 앞으로 올 때 다시 확인함). 이 이름으로는 아무것도 오지 않는다
    static let changedNotification = Notification.Name("PlatformCompat.pasteboardChanged")
    private var pb: NSPasteboard { .general }

    var string: String? {
        get { pb.string(forType: .string) }
        set {
            pb.clearContents()
            if let newValue { pb.setString(newValue, forType: .string) }
        }
    }
    var changeCount: Int { pb.changeCount }
    var hasImages: Bool { pb.canReadObject(forClasses: [NSImage.self], options: nil) }
    var images: [NSImage]? { pb.readObjects(forClasses: [NSImage.self], options: nil) as? [NSImage] }
}
