import AppKit
import Combine
import CryptoKit
import Foundation
import Security

/// 같은 맥의 브리지에 붙을 값(포트·인증서 지문·기기 토큰)을 맥 설정에서 읽고 연결한다.
/// 토큰이 없거나 브리지가 받지 않으면 맥 화면 도구(claude-remote/mac-screen.mjs)와 같은 길로 스스로 짝짓는다:
/// 한 번 쓰는 코드의 해시를 <설정 폴더>/pairing.json 에 쓰고(server/devices.mjs 형식),
/// 폰 앱과 같은 짝짓기(ConnectionSettings.apply)로 이 앱 전용 기기 토큰을 받는다.
final class MacLink: ObservableObject {
    let settings = ConnectionSettings()
    let session = TerminalSession()
    /// 연결하지 못한 까닭(화면에 보임). 문제가 없으면 nil
    @Published var problem: String?
    /// 답을 기다리는 탭이 있음(메뉴 막대 아이콘의 점)
    @Published private(set) var waiting = false

    private var subs = Set<AnyCancellable>()
    /// 다시 짝짓기는 연결될 때까지 한 번만(받은 토큰도 거절되면 멈추고 알림)
    private var repaired = false

    /// 브리지 설정 폴더(~/.config/pi-remote)
    private let dir: URL = {
        #if DEBUG
        // 시험용: 시험 브리지의 설정 파일(PI_REMOTE_ENV, 브리지와 같은 이름)이 있는 폴더
        if let env = ProcessInfo.processInfo.environment["PI_REMOTE_ENV"] { return URL(fileURLWithPath: env).deletingLastPathComponent() }
        #endif
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/pi-remote")
    }()

    init() {
        session.$windows.map { $0.contains { $0.status == "asking" } }.removeDuplicates().assign(to: &$waiting)
    }

    func start() {
        guard subs.isEmpty else { return }
        setUpTerminal()
        guard let fingerprint = certFingerprint() else {
            problem = String(localized: "이 맥의 브리지 인증서를 찾지 못했어요. 브리지를 설치했는지 확인해 주세요")
            return
        }
        var port = readEnv()["PORT"].flatMap { Int($0) == nil ? nil : $0 } ?? "8787"
        #if DEBUG
        if let p = ProcessInfo.processInfo.environment["PI_REMOTE_PORT"], Int(p) != nil { port = p }
        #endif
        settings.hosts = ["127.0.0.1"]
        settings.port = port
        settings.fingerprint = fingerprint
        // 짝짓기로 토큰을 받으면 연결(폰 앱 ContentView 와 같은 방식). '$token' 은 값이 바뀌기 직전에 알려서
        // 그때 연결하면 아직 빈 토큰으로 붙어 거절되고 다시 짝지어 기기가 둘 생긴다(12-07 시험). pairedAt 은 저장의 마지막에 바뀐다
        settings.$pairedAt.compactMap { $0 }.sink { [weak self] _ in
            guard let self else { return }
            self.session.disconnect()
            self.session.connect(using: self.settings)
        }.store(in: &subs)
        settings.$pairNotice.compactMap { $0 }.sink { [weak self] _ in
            self?.problem = String(localized: "브리지와 짝짓지 못했어요. 브리지가 켜져 있는지 확인해 주세요")
        }.store(in: &subs)
        session.$status.sink { [weak self] status in
            guard status == .connected else { return }
            self?.repaired = false
            self?.problem = nil
        }.store(in: &subs)
        session.onAuthRejected = { [weak self] in self?.repair() }
        if settings.token.isEmpty {
            pair()
        } else {
            session.connect(using: settings)
        }
    }

    /// 브리지가 토큰을 받지 않음(기기를 끊었거나 다른 브리지의 토큰): 한 번 다시 짝짓는다
    private func repair() {
        guard !repaired else {
            problem = String(localized: "브리지가 이 앱을 받지 않아요. 브리지 기기 목록을 확인해 주세요")
            return
        }
        repaired = true
        settings.token = ""
        pair()
    }

    /// 이 앱 전용 기기로 짝짓기: 코드(5분)의 해시를 브리지가 보는 파일에 쓰고, 그 코드를 브리지에 내 토큰을 받는다
    private func pair() {
        var bytes = [UInt8](repeating: 0, count: 16)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return }
        let code = bytes.map { String(format: "%02x", $0) }.joined()
        let hash = SHA256.hash(data: Data(code.utf8)).map { String(format: "%02x", $0) }.joined()
        let expiresAt = Int(Date().timeIntervalSince1970 * 1000) + 5 * 60 * 1000
        let file = dir.appendingPathComponent("pairing.json")
        let tmp = dir.appendingPathComponent("pairing.json.tmp")
        guard let data = try? JSONSerialization.data(withJSONObject: ["hash": hash, "expiresAt": expiresAt]),
              FileManager.default.createFile(atPath: tmp.path, contents: data, attributes: [.posixPermissions: 0o600]),
              rename(tmp.path, file.path) == 0 else {
            problem = String(localized: "브리지와 짝짓지 못했어요. 브리지가 켜져 있는지 확인해 주세요")
            return
        }
        settings.apply(PairLink(token: nil, code: code, fingerprint: settings.fingerprint, hosts: ["127.0.0.1"], port: settings.port))
    }

    /// 맥에서는 터미널에 바로 치고, 마우스로 tmux 를 다룬다(폰은 드래그를 스크롤로 쓰려고 마우스 보내기를 끔).
    /// 글꼴은 iTerm2 기본 프로필과 같은 MesloLGS NF 12pt(tmux 상태 줄 기호가 깨지지 않게), 없으면 시스템 고정폭
    private func setUpTerminal() {
        let view = session.terminalView
        view.allowMouseReporting = true
        view.font = NSFont(name: "MesloLGS-NF-Regular", size: 12) ?? NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
    }

    /// 브리지 인증서(<설정 폴더>/tls/cert.pem)의 SHA-256 지문. 브리지(server/tls.mjs)가 짝짓기 QR 에 싣는 값과 같다
    private func certFingerprint() -> String? {
        guard let pem = try? String(contentsOf: dir.appendingPathComponent("tls/cert.pem"), encoding: .utf8),
              let begin = pem.range(of: "-----BEGIN CERTIFICATE-----"),
              let end = pem.range(of: "-----END CERTIFICATE-----", range: begin.upperBound..<pem.endIndex),
              let der = Data(base64Encoded: String(pem[begin.upperBound..<end.lowerBound]), options: .ignoreUnknownCharacters)
        else { return nil }
        return SHA256.hash(data: der).map { String(format: "%02x", $0) }.joined()
    }

    /// 맥 설정(<설정 폴더>/env)의 KEY=값 줄들(claude-remote/mac-screen.mjs 의 readEnv 와 같은 규칙)
    private func readEnv() -> [String: String] {
        guard let text = try? String(contentsOf: dir.appendingPathComponent("env"), encoding: .utf8) else { return [:] }
        var env: [String: String] = [:]
        let re = try? NSRegularExpression(pattern: #"^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$"#)
        for line in text.split(separator: "\n").map(String.init) {
            let ns = line as NSString
            guard let m = re?.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { continue }
            var value = ns.substring(with: m.range(at: 2))
            if value.hasPrefix("\"") || value.hasPrefix("'") { value.removeFirst() }
            if value.hasSuffix("\"") || value.hasSuffix("'") { value.removeLast() }
            env[ns.substring(with: m.range(at: 1))] = value
        }
        return env
    }
}
