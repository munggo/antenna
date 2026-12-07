import AppKit

// 폰 앱과 함께 쓰는 파일(Theme·Attachments·TerminalSession)이 색·이미지·글꼴을 UIKit 이름으로 쓴다.
// 맥에서는 같은 일을 하는 AppKit 타입으로 이어 준다(폰 쪽 코드는 그대로 두려고)
typealias UIColor = NSColor
typealias UIImage = NSImage
typealias UIFont = NSFont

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
