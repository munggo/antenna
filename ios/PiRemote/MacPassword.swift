import Foundation
import Security
#if os(iOS)
import LocalAuthentication
#endif

/// 맥 로그인 비밀번호: 🔐sudo 탭이 실행 전에 물으면(단계 password) Face ID 한 번으로 넣는다(12-08 사용자 '폰에 저장').
/// 이 폰의 키체인에만 Face ID 잠금으로 둔다: 꺼낼 때마다 Face ID(기기 암호로 대신할 수 없음), 얼굴을 새로 등록하면 못 꺼냄,
/// 아이클라우드·백업으로 넘어가지 않음. 폰은 맥 하나와 짝지어 쓰므로 하나만 둔다(다른 맥과 짝지어 틀리면 탭에서 지우게 함).
/// 맥 앱은 같은 맥이라 쓰지 않는다(늘 저장 안 됨)
enum MacPassword {
    private static let service = "com.munggo.piremote.macpassword"
    private static let account = "mac-login"

    #if DEBUG
    /// 화면 시험: Face ID 없이 메모리에 둔다(PI_REMOTE_TEST_MACPW, 빈 값이면 저장 안 된 채로 시작)
    private static var testValue: String? = ProcessInfo.processInfo.environment["PI_REMOTE_TEST_MACPW"]
    private static var testing: Bool { ProcessInfo.processInfo.environment["PI_REMOTE_TEST_MACPW"] != nil }
    #endif

    #if os(iOS)
    private static var base: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }
    #endif

    /// 저장돼 있는지(Face ID 를 띄우지 않고 항목이 있는지만 봄)
    static var isSaved: Bool {
        #if DEBUG
        if testing { return !(testValue ?? "").isEmpty }
        #endif
        #if os(iOS)
        var q = base
        q[kSecReturnAttributes as String] = true
        let ctx = LAContext()
        ctx.interactionNotAllowed = true
        q[kSecUseAuthenticationContext as String] = ctx
        let st = SecItemCopyMatching(q as CFDictionary, nil)
        return st == errSecSuccess || st == errSecInteractionNotAllowed
        #else
        return false
        #endif
    }

    /// 저장(전 것은 지우고). Face ID 가 등록돼 있지 않으면 실패
    @discardableResult
    static func save(_ password: String) -> Bool {
        #if DEBUG
        if testing { testValue = password; return true }
        #endif
        #if os(iOS)
        delete()
        guard !password.isEmpty,
              let ac = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil)
        else { return false }
        var q = base
        q[kSecValueData as String] = Data(password.utf8)
        q[kSecAttrAccessControl as String] = ac
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
        #else
        return false
        #endif
    }

    static func delete() {
        #if DEBUG
        if testing { testValue = ""; return }
        #endif
        #if os(iOS)
        SecItemDelete(base as CFDictionary)
        #endif
    }

    /// Face ID 로 꺼낸다. 취소·실패·없음이면 nil
    static func read() async -> String? {
        #if DEBUG
        if testing { return (testValue ?? "").isEmpty ? nil : testValue }
        #endif
        #if os(iOS)
        let q: [String: Any] = {
            var q = base
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            let ctx = LAContext()
            ctx.localizedReason = String(localized: "맥 관리자 권한 명령에 넣을 비밀번호를 꺼내요")
            q[kSecUseAuthenticationContext as String] = ctx
            return q
        }()
        // Face ID 창이 뜨는 동안 화면이 멈추지 않게 뒤에서 읽는다
        return await withCheckedContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                var out: AnyObject?
                let st = SecItemCopyMatching(q as CFDictionary, &out)
                cont.resume(returning: st == errSecSuccess ? (out as? Data).flatMap { String(data: $0, encoding: .utf8) } : nil)
            }
        }
        #else
        return nil
        #endif
    }
}
