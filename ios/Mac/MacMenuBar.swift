import AppKit
import ServiceManagement
import SwiftUI

/// 메뉴 막대 메뉴(사용자 12-07 '탭 목록 메뉴'): 탭마다 상태 점·이름(모델은 부제목). 고르면 그 탭으로 창을 연다
struct MacMenuBarMenu: View {
    @EnvironmentObject var link: MacLink
    @EnvironmentObject var session: TerminalSession
    @EnvironmentObject var loginItem: MacLoginItem
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        if session.windows.isEmpty {
            Text(link.problem ?? String(localized: "연결 중…"))
        }
        ForEach(session.windows) { w in
            Button {
                session.selectWindow(w.index)
                showWindow()
            } label: {
                Image(nsImage: MacStatusDot.image(w.dotColor)).renderingMode(.original)
                Text(w.name.isEmpty ? "\(w.index)" : w.name)
                if !w.model.isEmpty { Text(w.model) }
            }
        }
        Divider()
        Button("창 열기") { showWindow() }
        Toggle("로그인할 때 열기", isOn: Binding(get: { loginItem.isOn }, set: { loginItem.set($0) }))
            .disabled(!loginItem.installed)
        Divider()
        Button("Antenna 종료") { NSApp.terminate(nil) }
            .keyboardShortcut("q")
    }

    private func showWindow() {
        openWindow(id: MacScene.main)
        NSApp.activate(ignoringOtherApps: true)
    }
}

/// 메뉴 막대 아이콘: 답을 기다리는 탭이 있으면 오른쪽 위에 점. 맥 메뉴 막대 관례대로 한 가지 색(템플릿 이미지)
struct MacMenuBarLabel: View {
    @ObservedObject var link: MacLink

    var body: some View {
        Image(nsImage: link.waiting ? Self.dotted : Self.plain)
    }

    private static let plain = icon(dot: false)
    private static let dotted = icon(dot: true)

    private static func icon(dot: Bool) -> NSImage {
        let symbol = NSImage(systemSymbolName: "antenna.radiowaves.left.and.right", accessibilityDescription: "Antenna")?
            .withSymbolConfiguration(.init(pointSize: 14, weight: .regular)) ?? NSImage()
        let size = NSSize(width: symbol.size.width + (dot ? 4 : 0), height: symbol.size.height)
        let image = NSImage(size: size, flipped: false) { _ in
            symbol.draw(in: NSRect(origin: .zero, size: symbol.size))
            if dot {
                NSColor.black.setFill()
                NSBezierPath(ovalIn: NSRect(x: size.width - 6, y: size.height - 6, width: 6, height: 6)).fill()
            }
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Antenna"
        return image
    }
}

/// 메뉴 항목의 상태 점(색이 보이게 원래 색으로 그림)
enum MacStatusDot {
    static func image(_ color: SwiftUI.Color) -> NSImage {
        let fill = NSColor(color)
        return NSImage(size: NSSize(width: 10, height: 10), flipped: false) { rect in
            fill.setFill()
            NSBezierPath(ovalIn: rect.insetBy(dx: 1, dy: 1)).fill()
            return true
        }
    }
}

/// 로그인할 때 열기(사용자 12-07 '저절로 켜기'): 설치한 앱을 처음 켤 때 한 번 켜고, 그 뒤는 메뉴의 선택을 따른다
final class MacLoginItem: ObservableObject {
    @Published private(set) var isOn = SMAppService.mainApp.status == .enabled
    /// 응용 프로그램 폴더에 설치한 앱만(빌드 폴더에서 띄운 시험 앱이 로그인 항목에 들어가지 않게)
    let installed: Bool = {
        let path = Bundle.main.bundlePath
        return path.hasPrefix("/Applications/") || path.hasPrefix(FileManager.default.homeDirectoryForCurrentUser.path + "/Applications/")
    }()

    func set(_ on: Bool) {
        if on { try? SMAppService.mainApp.register() } else { try? SMAppService.mainApp.unregister() }
        isOn = SMAppService.mainApp.status == .enabled
    }

    func enableOnFirstInstall() {
        let key = "loginItemOffered"
        guard installed, !UserDefaults.standard.bool(forKey: key) else { return }
        UserDefaults.standard.set(true, forKey: key)
        set(true)
    }
}
