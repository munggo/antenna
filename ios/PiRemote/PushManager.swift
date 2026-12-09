import UIKit
import UserNotifications

/// 폰 알림(Apple 푸시)
/// - 처음 켤 때 알림 권한을 묻고, 기기 주소(device token)를 받아 세션이 맥 브리지에 등록
/// - 지금 보고 있는 탭의 알림은 숨기고(이미 화면에 보임), 다른 탭에서 온 알림은 보여 준다
/// - 알림을 누르면 그 탭으로 이동
/// - 앱이 앞으로 나올 때마다 알림 센터에 쌓인 이 앱의 알림을 모두 지운다(2026-11-30 사용자 요청 "한번 안테나 앱을 열면
///   알림센터에서도 싹 사라지면 좋겠거든"). 앱을 보는 동안 온 다른 탭 알림도 배너로만 띄우고 알림 센터에는 남기지 않는다
final class PushManager: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = PushManager()

    /// Apple 푸시 기기 주소(16진수). 생기면 세션이 브리지에 등록
    @Published private(set) var token: String?
    /// 알림을 눌러 열어야 할 tmux 창 번호
    @Published var pendingWindow: Int?
    /// 알림을 눌러 맥 화면을 가려진 입력창과 함께 열어야 함(맥이 비밀번호를 물을 때 Claude 의 맥 화면 도구가 보냄)
    @Published var pendingMacScreen = false
    /// 맡긴 일 결과 알림을 누름: 결과함을 열고 이 결과를 펼침(12-09)
    @Published var pendingDelegated: String?
    /// 지금 화면에 보이는 tmux 창 번호(세션이 갱신)
    var currentWindow: Int?
    /// 아이폰 설정에서 이 앱 알림의 배너가 꺼져 있음(잠금 화면에만 뜸, 12-09 사용자 보고). 앱 위쪽 카드로 알린다
    @Published private(set) var bannersOff = false
    /// 이번에 켠 동안 배너 안내 카드를 닫았는지
    @Published var bannerHintClosed = false

    #if DEBUG
    static let env = "sandbox"       // Xcode 로 설치한 앱은 개발용 푸시 서버
    #else
    static let env = "production"
    #endif

    func start() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // 처음 켤 때도 앱이 앞으로 나오면 이 신호가 온다(start 는 그 전에 불림)
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.clearDelivered()
            self?.checkSettings()
        }
        #if DEBUG
        // 화면 시험: 알림 권한 창이 화면을 가리지 않게 묻지 않음
        if ProcessInfo.processInfo.environment["PI_REMOTE_NO_PUSH"] == "1" { return }
        #endif
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            guard granted else { return }
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    func didRegister(_ deviceToken: Data) {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
    }

    /// 앱을 보고 있을 때 온 알림: 모두 위에서 내려오는 배너로(12-09 사용자: 보고 있는 탭 것도). 알림 센터에는 남기지 않음.
    /// 아이콘 숫자만 바꾸는 알림(글 없음)은 숫자만
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let c = notification.request.content
        completionHandler(c.title.isEmpty && c.body.isEmpty ? [.badge] : [.banner, .sound, .badge])
    }

    /// 아이폰 알림 설정 읽기: 허용했는데 배너가 꺼져 있으면 안내 카드
    func checkSettings() {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            let off = s.authorizationStatus == .authorized && s.alertStyle == .none
            DispatchQueue.main.async { if self.bannersOff != off { self.bannersOff = off } }
        }
    }

    /// 아이폰 설정의 이 앱 알림 화면 열기
    func openSettings() {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
    }

    /// 앱 아이콘 숫자(확인 안 한 탭 수). 앱이 열려 있을 때 탭 목록으로 맞춘다(닫혀 있을 때는 맥이 알림으로 맞춤)
    private var lastBadge = -1
    func setBadge(_ n: Int) {
        guard n >= 0, n != lastBadge else { return }
        lastBadge = n
        if #available(iOS 17.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(n)
        } else {
            UIApplication.shared.applicationIconBadgeNumber = n
        }
    }

    /// 알림 센터에 쌓인 이 앱의 알림을 모두 지움(앱을 열었으니 이미 본 것으로)
    func clearDelivered() {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { delivered in
            guard !delivered.isEmpty else { return }
            center.removeAllDeliveredNotifications()
            NSLog("[push] 알림 센터 비움: %d개", delivered.count)
        }
    }

    /// 알림을 누름: 그 탭으로
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        // 맡긴 일 결과 알림은 그 탭이 아니라 결과함으로(아래)
        if let window = info["window"] as? Int, info["open"] as? String != "delegated" {
            DispatchQueue.main.async { self.pendingWindow = window }
        }
        if info["open"] as? String == "screen-secret" {
            DispatchQueue.main.async { self.pendingMacScreen = true }
        }
        if info["open"] as? String == "delegated" {
            let id = info["delegated"] as? String ?? ""
            DispatchQueue.main.async { self.pendingDelegated = id }
        }
        completionHandler()
    }
}

/// 기기 주소를 받으려면 앱 대리자가 필요(SwiftUI 앱에 붙임)
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        PushManager.shared.start()
        LiveActivities.start()   // 맥 pi 작업 표시 토큰 등록(백그라운드로 깨어났을 때도)
        #if DEBUG
        ShortcutSelfTest.runIfAsked()   // 화면 시험: 단축어 동작을 한 번 실행(PI_REMOTE_TEST_TASK)
        #endif
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushManager.shared.didRegister(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("[push] 기기 주소 등록 실패: \(error.localizedDescription)")
    }
}
