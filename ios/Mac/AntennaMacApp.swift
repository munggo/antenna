import SwiftUI

/// 맥 앱(Antenna for Mac). 같은 맥의 브리지에 폰과 같은 길로 붙어 tmux 탭 목록과 채팅·터미널을 보여 준다(iTerm2 대신).
/// 창은 하나이고, 메뉴 막대에 탭 목록 메뉴가 늘 있다(창을 닫아도 앱과 연결은 그대로)
@main
struct AntennaMacApp: App {
    @NSApplicationDelegateAdaptor(MacAppDelegate.self) private var app

    var body: some Scene {
        Window("Antenna", id: MacScene.main) {
            MacMainView()
                .environmentObject(app.link)
                .environmentObject(app.link.session)
                .environmentObject(app.ui)
        }
        .defaultSize(width: 1100, height: 760)
        .windowToolbarStyle(.unified(showsTitle: true))
        .commands {
            SidebarCommands()
            MacCommands(session: app.link.session, ui: app.ui)
        }
        MenuBarExtra {
            MacMenuBarMenu()
                .environmentObject(app.link)
                .environmentObject(app.link.session)
                .environmentObject(app.loginItem)
        } label: {
            MacMenuBarLabel(link: app.link)
        }
    }
}

/// 연결은 창과 따로 앱이 켜질 때 시작한다(창을 닫은 채로도 메뉴 막대의 탭 목록이 살아 있게)
final class MacAppDelegate: NSObject, NSApplicationDelegate {
    let link = MacLink()
    let loginItem = MacLoginItem()
    let ui = MacUIState()

    func applicationDidFinishLaunching(_ notification: Notification) {
        link.start()
        loginItem.enableOnFirstInstall()
    }
}

enum MacScene {
    static let main = "main"
}
