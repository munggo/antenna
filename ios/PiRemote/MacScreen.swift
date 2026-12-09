import SwiftUI
import UIKit

/// 맥 화면(⋯ › 맥 화면): 맥 화면을 보고 탭·끌기·글자·단축키로 조작한다.
/// 브리지의 '/screen'(server/screen.mjs)에 따로 붙는다. 터미널 연결과 같은 토큰·인증서 지문을 쓴다.
/// - 장면(JPEG)을 그린 뒤에야 다음 장면을 달라고 한다(ack): 느린 망에서도 밀리지 않는다
/// - 맥 설정에서 켠 맥(PI_REMOTE_SCREEN=1)만. 권한(화면 기록·손쉬운 사용)은 맥 앞에서 한 번 켠다
final class MacScreenModel: NSObject, ObservableObject {
    enum State: Equatable {
        case connecting, building, off, live, failed(String), closed
    }

    @Published var state: State = .connecting
    @Published var image: UIImage?
    /// 맥이 화면 기록을 허락했는지(없으면 화면이 안 옴)
    @Published var canSee = true
    /// 맥이 손쉬운 사용(조작)을 허락했는지(없으면 보기만)
    @Published var canControl = true
    /// 권한 단추를 눌러 맥에 연 설정 창("screen" 화면 기록 | "input" 손쉬운 사용). 열었으면 넣는 방법을 보여 준다
    @Published var settingsPane: String?
    /// 맥 화면 크기(점). 스크롤 양을 맥 기준으로 바꿀 때 쓴다
    private(set) var screenSize = CGSize(width: 1512, height: 982)

    private var task: URLSessionWebSocketTask?
    private var urlSession: URLSession?
    private var generation = 0

    func connect(request: URLRequest, fingerprint: String) {
        disconnect()
        generation += 1
        let gen = generation
        state = .connecting
        settingsPane = nil
        let s = URLSession(configuration: .ephemeral,
                           delegate: fingerprint.isEmpty ? nil : PinnedDelegate(fingerprint: fingerprint),
                           delegateQueue: nil)
        let t = s.webSocketTask(with: request)
        t.maximumMessageSize = 16 * 1024 * 1024
        urlSession = s
        task = t
        t.resume()
        receive(t, gen)
    }

    func disconnect() {
        generation += 1
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        urlSession?.invalidateAndCancel()
        urlSession = nil
    }

    private func receive(_ t: URLSessionWebSocketTask, _ gen: Int) {
        t.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure:
                let code = t.closeCode.rawValue
                DispatchQueue.main.async {
                    guard gen == self.generation else { return }
                    switch self.state {
                    case .off, .failed: return   // 까닭을 이미 알림
                    default: break
                    }
                    self.state = [4001, 4003].contains(code)
                        ? .failed(String(localized: "연결 토큰이 맞지 않아요. 앱을 다시 짝지어 주세요."))
                        : .closed
                }
            case .success(let msg):
                switch msg {
                case .data(let d):
                    let img = UIImage(data: d)?.preparingForDisplay()
                    DispatchQueue.main.async {
                        guard gen == self.generation else { return }
                        if let img {
                            self.image = img
                            if self.state != .live { self.state = .live }
                        }
                        self.send(["type": "ack"])   // 그렸으니 다음 장면
                    }
                case .string(let s):
                    DispatchQueue.main.async {
                        guard gen == self.generation else { return }
                        self.handle(s)
                    }
                @unknown default:
                    break
                }
                self.receive(t, gen)
            }
        }
    }

    private func handle(_ text: String) {
        guard let d = text.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any],
              let type = o["type"] as? String else { return }
        switch type {
        case "screen-off":
            state = .off
        case "screen-building":
            state = .building
        case "screen-perm":
            canSee = o["screen"] as? Bool ?? false
            canControl = o["input"] as? Bool ?? false
            if state == .connecting || state == .building { state = .live }
        case "screen-settings":
            settingsPane = o["pane"] as? String ?? "screen"
        case "screen-info":
            if let w = (o["sw"] as? NSNumber)?.doubleValue, let h = (o["sh"] as? NSNumber)?.doubleValue, w > 0, h > 0 {
                screenSize = CGSize(width: w, height: h)
            }
            state = .live
        case "screen-error":
            switch o["reason"] as? String ?? "" {
            case "build": state = .failed(String(localized: "맥에서 화면 도우미를 컴파일하지 못했어요. 맥에 Xcode 가 있어야 해요."))
            case "helper-exit", "helper-start": state = .failed(String(localized: "맥 화면 도우미가 멈췄어요."))
            case "capture", "stopped", "no-display": state = .failed(String(localized: "맥 화면을 찍지 못했어요."))
            default: break   // 모르는 키 등은 넘어감
            }
        default:
            break
        }
    }

    private func send(_ obj: [String: Any]) {
        guard let t = task, let d = try? JSONSerialization.data(withJSONObject: obj),
              let s = String(data: d, encoding: .utf8) else { return }
        t.send(.string(s)) { _ in }
    }

    // MARK: - 조작(위치는 0~1)

    func click(_ p: CGPoint, right: Bool = false, count: Int = 1) {
        send(["type": "click", "x": p.x, "y": p.y, "button": right ? "right" : "left", "count": count])
    }
    func drag(_ phase: String, _ p: CGPoint) {
        send(["type": "drag", "phase": phase, "x": p.x, "y": p.y])
    }
    /// 아래로 끌면(dy > 0) 위쪽 내용이 보인다. dx·dy 는 맥 화면의 점
    func scroll(at p: CGPoint, dx: CGFloat, dy: CGFloat) {
        send(["type": "scroll", "x": p.x, "y": p.y, "dx": dx.rounded(), "dy": dy.rounded()])
    }
    func typeText(_ text: String) {
        guard !text.isEmpty else { return }
        send(["type": "text", "text": text])
    }
    /// 비밀번호: 맥이 실제 키보드처럼 한 글자씩 넣는다(12-09: 잠금 화면에서 한 번에 넣은 비밀번호가 틀렸다고 나옴)
    func typeSecret(_ text: String) {
        guard !text.isEmpty else { return }
        send(["type": "text", "text": text, "secret": true])
    }
    func key(_ name: String, mods: [String] = []) {
        send(["type": "key", "key": name, "mods": mods])
    }
    func wake() { send(["type": "wake"]) }
    func requestPermission() { send(["type": "request-perm"]) }
}

// MARK: - 화면

struct MacScreenView: View {
    @ObservedObject var session: TerminalSession
    /// 가려진 입력창을 연 채로 시작(맥이 비밀번호를 물어 온 알림으로 연 때): 키보드 위 '암호'에서 Face ID 로 고르면 됨
    var startSecret = false
    @StateObject private var model = MacScreenModel()
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var typing = false
    @State private var text = ""
    @State private var secure = false
    /// 폰에 Face ID 로 저장해 둔 맥 로그인 비밀번호가 있는지(🔐sudo 탭에서 저장. 있으면 입력 줄에 Face ID 단추)
    @State private var macPwSaved = MacPassword.isSaved
    @FocusState private var focused: Bool

    /// 특수 키 줄: (보이는 글, 키 이름, 보조 키)
    private static let keys: [(String, String, [String])] = [
        ("esc", "escape", []), ("⇥", "tab", []), ("⏎", "return", []), ("⌫", "delete", []),
        ("←", "left", []), ("↑", "up", []), ("↓", "down", []), ("→", "right", []),
        ("⌘⇥", "tab", ["cmd"]), ("⌘␣", "space", ["cmd"]), ("⌘L", "l", ["cmd"]), ("⌘T", "t", ["cmd"]),
        ("⌘C", "c", ["cmd"]), ("⌘V", "v", ["cmd"]), ("⌘A", "a", ["cmd"]), ("⌘Z", "z", ["cmd"]), ("⌘W", "w", ["cmd"]),
    ]

    var body: some View {
        VStack(spacing: 0) {
            topBar
            ZStack {
                Color.black
                if let img = model.image, model.canSee {
                    MacScreenCanvas(image: img, model: model)
                        .accessibilityIdentifier("macScreenCanvas")
                }
                overlay
            }
            .clipped()
            if typing { inputRow }
            keyBar
        }
        .background(Color.black.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .onAppear {
            connect()
            if startSecret {
                typing = true
                secure = true
                // 화면이 다 뜬 뒤에 초점을 줘야 키보드가 올라온다
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { focused = true }
            }
        }
        .onDisappear { model.disconnect() }
        .onChange(of: scenePhase) { phase in
            if phase == .active, model.state == .closed { connect() }
        }
        .onChange(of: session.activeHost) { host in
            if host != nil, model.state == .closed || model.state == .connecting { connect() }
        }
    }

    private func connect() {
        guard let (req, fp) = session.screenRequest() else {
            model.state = .failed(String(localized: "맥에 연결돼 있지 않아요."))
            return
        }
        model.connect(request: req, fingerprint: fp)
    }

    // MARK: 위 단추줄

    private var topBar: some View {
        HStack(spacing: 16) {
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 17, weight: .semibold))
            }
            .accessibilityIdentifier("macScreenClose")
            VStack(alignment: .leading, spacing: 1) {
                Text("맥 화면").font(.system(size: Typo.title, weight: .medium))
                Text(statusText)
                    .font(.system(size: Typo.subtitle))
                    .foregroundColor(Theme.muted)
                    .accessibilityIdentifier("macScreenStatus")
            }
            Spacer()
            Button { model.wake() } label: {
                Image(systemName: "sun.max").font(.system(size: 17))
            }
            .accessibilityLabel(Text("화면 깨우기"))
            .accessibilityIdentifier("macScreenWake")
            Button {
                typing.toggle()
                focused = typing
            } label: {
                Image(systemName: typing ? "keyboard.chevron.compact.down" : "keyboard").font(.system(size: 17))
            }
            .accessibilityLabel(Text("글 입력"))
            .accessibilityIdentifier("macScreenKeyboard")
        }
        .foregroundColor(.white)
        .padding(.horizontal, 16)
        .frame(height: 48)
    }

    private var statusText: String {
        switch model.state {
        case .connecting: return String(localized: "연결하는 중")
        case .building: return String(localized: "준비하는 중")
        case .off: return String(localized: "꺼져 있음")
        case .live: return model.canControl ? String(localized: "탭: 클릭 · 길게 눌러 끌기 · 두 손가락 탭: 오른쪽 클릭") : String(localized: "보기만 가능(조작 권한 없음)")
        case .failed: return String(localized: "연결 안 됨")
        case .closed: return String(localized: "끊김")
        }
    }

    // MARK: 상태 안내

    @ViewBuilder private var overlay: some View {
        switch model.state {
        case .connecting:
            notice(icon: nil, title: String(localized: "맥에 연결하는 중"), detail: nil)
        case .building:
            notice(icon: nil, title: String(localized: "맥에서 화면 도우미를 준비하는 중이에요"),
                   detail: String(localized: "처음 한 번만 컴파일해요. 1분 안쪽이면 끝나요."))
        case .off:
            notice(icon: "display.trianglebadge.exclamationmark", title: String(localized: "이 맥은 맥 화면이 꺼져 있어요"),
                   detail: String(localized: "맥 설정(~/.config/pi-remote/env)에 PI_REMOTE_SCREEN=1 을 넣고 브리지를 다시 켜면 쓸 수 있어요."))
        case .failed(let why):
            notice(icon: "exclamationmark.triangle", title: why, detail: nil, action: (String(localized: "다시 연결"), connect))
        case .closed:
            notice(icon: "wifi.slash", title: String(localized: "연결이 끊겼어요"), detail: nil, action: (String(localized: "다시 연결"), connect))
        case .live:
            if !model.canSee {
                if model.settingsPane == nil {
                    notice(icon: "lock.display", title: String(localized: "맥에서 화면 기록 권한을 켜야 해요"),
                           detail: String(localized: "맥 앞에서 해야 해요. 단추를 누르면 맥에 설정 창이 열려요."),
                           action: (String(localized: "맥에 설정 창 열기"), model.requestPermission))
                } else {
                    notice(icon: "lock.display", title: String(localized: "맥에서 화면 기록 권한을 켜야 해요"),
                           detail: String(localized: "맥에 설정 창을 열고 폴더 경로를 복사해 두었어요. 목록에 'Antenna 연결부'가 있으면 골라서 − 로 지우고, + → Command+Shift+G → Command+V → Return → 'Antenna 연결부' → 열기. 켠 뒤 다시 연결해 주세요."),
                           action: (String(localized: "다시 연결"), connect))
                }
            } else if model.image == nil {
                notice(icon: "moon.zzz", title: String(localized: "맥 화면을 기다리는 중이에요"),
                       detail: String(localized: "맥 화면이 꺼져 있으면 깨워 보세요."), action: (String(localized: "화면 깨우기"), model.wake))
            } else if !model.canControl {
                VStack {
                    HStack(spacing: 8) {
                        if model.settingsPane == "input" {
                            Text(String(localized: "맥에 설정 창을 열고 폴더 경로를 복사해 두었어요. 목록에 'Antenna 연결부'가 있으면 골라서 − 로 지우고, + → Command+Shift+G → Command+V → Return → 'Antenna 연결부' → 열기. 켠 뒤 다시 연결해 주세요.")).font(.system(size: 12))
                            Button("다시 연결", action: connect).font(.system(size: 13, weight: .semibold))
                        } else {
                            Text("조작 권한(손쉬운 사용)이 없어 보기만 돼요").font(.system(size: 13))
                            Button("설정 열기", action: model.requestPermission).font(.system(size: 13, weight: .semibold))
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.black.opacity(0.75)))
                    .foregroundColor(.white)
                    .padding(.horizontal, 12)
                    .padding(.top, 8)
                    Spacer()
                }
            }
        }
    }

    private func notice(icon: String?, title: String, detail: String?, action: (String, () -> Void)? = nil) -> some View {
        VStack(spacing: 12) {
            if let icon {
                Image(systemName: icon).font(.system(size: 34)).foregroundColor(Theme.muted)
            } else {
                ProgressView().tint(.white)
            }
            Text(title).font(.system(size: 16, weight: .semibold)).multilineTextAlignment(.center)
            if let detail {
                Text(detail).font(.system(size: 14)).foregroundColor(Theme.muted).multilineTextAlignment(.center)
            }
            if let action {
                Button(action.0, action: action.1)
                    .font(.system(size: 15, weight: .semibold))
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .background(Capsule().fill(Theme.accent))
                    .foregroundColor(.white)
                    .accessibilityIdentifier("macScreenAction")
            }
        }
        .foregroundColor(.white)
        .padding(28)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("macScreenNotice")
    }

    // MARK: 글 입력

    private var inputRow: some View {
        VStack(alignment: .leading, spacing: 4) {
            // 가려 쓸 때: 띄어쓰기 안내(4자리씩 띄운 것은 빼고 보냄, 12-09)
            if secure { SecretSpaceHint(text: $text) }
            inputFields
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color(white: 0.12))
        .foregroundColor(.white)
    }

    private var inputFields: some View {
        HStack(spacing: 10) {
            Button { secure.toggle() } label: {
                Image(systemName: secure ? "eye.slash" : "eye").foregroundColor(Theme.muted)
            }
            .accessibilityLabel(Text(secure ? "글 보이기" : "글 가리기"))
            .accessibilityIdentifier("macScreenSecure")
            Group {
                if secure {
                    SecureField("비밀번호처럼 가려서 입력", text: $text)
                        .textContentType(.password)
                } else {
                    TextField("맥에 입력할 글", text: $text)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                }
            }
            .focused($focused)
            .submitLabel(.send)
            .onSubmit(sendText)
            .accessibilityIdentifier("macScreenText")
            if macPwSaved {
                // 맥이 로그인 비밀번호를 물을 때(잠금 풀기·관리자 권한 창): Face ID 한 번으로 저장한 비밀번호를 맥의 지금 칸에 넣고 Enter 를 한 번 누른다
                // (12-10 사용자 '암호가 입력되면 자동으로 엔터 한번'. 그 전에는 엉뚱한 칸일까 봐 Enter 를 뺐었다). 맥 도우미가 차례로 처리해
                // Enter 는 마지막 글자 뒤에 들어간다. 비밀번호는 폰 입력칸·기록에 남지 않음
                Button {
                    Task { @MainActor in
                        guard let pw = await MacPassword.read() else { return }
                        model.typeSecret(pw)
                        model.key("return")
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                    }
                } label: {
                    Image(systemName: "faceid").font(.system(size: 20, weight: .medium)).foregroundColor(Theme.accent)
                }
                .accessibilityLabel(Text("Face ID 로 맥 비밀번호 넣기"))
                .accessibilityIdentifier("macScreenMacPw")
                .contextMenu {
                    // 저장한 것이 틀렸을 때(12-09 사용자): 지우고, 다음 🔐sudo 탭에서 직접 넣어 맞으면 다시 저장
                    Button(role: .destructive) {
                        MacPassword.delete()
                        macPwSaved = false
                    } label: { Label("저장한 맥 비밀번호 지우기", systemImage: "trash") }
                }
            }
            Button(action: sendText) {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 26))
                    .foregroundColor(text.isEmpty ? Theme.muted : Theme.accent)
            }
            .disabled(text.isEmpty)
            .accessibilityLabel(Text("맥에 입력"))
            .accessibilityIdentifier("macScreenSend")
        }
    }

    private func sendText() {
        // 가려 쓴 글(비밀번호)은 앞뒤 빈칸·4자리씩 띄운 띄어쓰기를 뺀다. 보이게 쓴 글은 그대로
        if secure { model.typeSecret(SecretText.clean(text)) } else { model.typeText(text) }
        text = ""
        focused = true
    }

    // MARK: 특수 키

    private var keyBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(Self.keys.enumerated()), id: \.offset) { _, k in
                    Button { model.key(k.1, mods: k.2); UIImpactFeedbackGenerator(style: .light).impactOccurred() } label: {
                        Text(k.0)
                            .font(.system(size: 15, weight: .medium, design: .rounded))
                            .frame(minWidth: 40, minHeight: 36)
                            .padding(.horizontal, 4)
                            .background(RoundedRectangle(cornerRadius: 8).fill(Color(white: 0.2)))
                    }
                    .accessibilityIdentifier("macScreenKey-\(k.2.joined())\(k.1)")
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        }
        .foregroundColor(.white)
        .background(Color(white: 0.08))
        .disabled(!model.canControl || model.state != .live)
    }
}

// MARK: - 손동작을 받는 화면(UIKit)

/// 탭=클릭, 두 번 탭=더블 클릭, 두 손가락 탭=오른쪽 클릭, 한 손가락 끌기=스크롤,
/// 길게 누른 뒤 끌기=마우스 끌기, 벌리기=확대, (확대한 채로) 두 손가락 끌기=화면 이동
struct MacScreenCanvas: UIViewRepresentable {
    let image: UIImage
    let model: MacScreenModel

    func makeUIView(context: Context) -> MacScreenScrollView {
        let v = MacScreenScrollView()
        v.model = model
        v.setImage(image)
        return v
    }

    func updateUIView(_ v: MacScreenScrollView, context: Context) {
        v.model = model
        if v.imageView.image !== image { v.setImage(image) }
    }
}

final class MacScreenScrollView: UIScrollView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    let imageView = UIImageView()
    weak var model: MacScreenModel?
    private var lastBounds: CGSize = .zero
    private var scrollStart: CGPoint = .zero
    private var pending: CGPoint = .zero
    private var lastSent = Date.distantPast

    init() {
        super.init(frame: .zero)
        delegate = self
        minimumZoomScale = 1
        maximumZoomScale = 6
        bouncesZoom = true
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        backgroundColor = .black
        delaysContentTouches = false
        panGestureRecognizer.minimumNumberOfTouches = 2   // 화면 이동은 두 손가락(한 손가락은 맥 스크롤)
        imageView.contentMode = .scaleToFill
        imageView.isUserInteractionEnabled = true
        addSubview(imageView)

        let double = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
        double.numberOfTapsRequired = 2
        let single = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        single.require(toFail: double)
        let two = UITapGestureRecognizer(target: self, action: #selector(twoFingerTapped(_:)))
        two.numberOfTouchesRequired = 2
        let press = UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:)))
        press.minimumPressDuration = 0.35
        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
        pan.maximumNumberOfTouches = 1
        pan.require(toFail: press)
        for g in [double, single, two, press, pan] as [UIGestureRecognizer] { addGestureRecognizer(g) }
        isAccessibilityElement = true
        accessibilityTraits = .allowsDirectInteraction
    }

    required init?(coder: NSCoder) { fatalError() }

    /// 새 장면: 크기가 같으면 그림만 바꿔 확대·위치를 지키고, 다르면 다시 맞춘다
    func setImage(_ img: UIImage) {
        let resized = imageView.image?.size != img.size
        imageView.image = img
        if resized {
            setZoomScale(1, animated: false)
            fitImage()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if bounds.size != lastBounds {
            lastBounds = bounds.size
            setZoomScale(1, animated: false)
            fitImage()
        }
    }

    private func fitImage() {
        guard let img = imageView.image, img.size.width > 0, bounds.width > 0 else { return }
        let s = min(bounds.width / img.size.width, bounds.height / img.size.height)
        let size = CGSize(width: img.size.width * s, height: img.size.height * s)
        imageView.transform = .identity
        imageView.frame = CGRect(origin: .zero, size: size)
        contentSize = size
        center()
    }

    private func center() {
        let dx = max(0, (bounds.width - contentSize.width) / 2)
        let dy = max(0, (bounds.height - contentSize.height) / 2)
        contentInset = UIEdgeInsets(top: dy, left: dx, bottom: dy, right: dx)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { center() }

    /// 손가락 위치 → 맥 화면의 0~1 위치(그림 밖이면 nil)
    private func unit(_ g: UIGestureRecognizer) -> CGPoint? {
        let p = g.location(in: imageView)
        let b = imageView.bounds
        guard b.width > 0, b.height > 0, b.contains(p) else { return nil }
        return CGPoint(x: p.x / b.width, y: p.y / b.height)
    }

    private func tick() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }

    @objc private func tapped(_ g: UITapGestureRecognizer) {
        guard let p = unit(g) else { return }
        model?.click(p)
        tick()
    }

    @objc private func doubleTapped(_ g: UITapGestureRecognizer) {
        guard let p = unit(g) else { return }
        model?.click(p, count: 2)
        tick()
    }

    @objc private func twoFingerTapped(_ g: UITapGestureRecognizer) {
        guard let p = unit(g) else { return }
        model?.click(p, right: true)
        tick()
    }

    @objc private func pressed(_ g: UILongPressGestureRecognizer) {
        let p = g.location(in: imageView)
        let b = imageView.bounds
        guard b.width > 0, b.height > 0 else { return }
        let u = CGPoint(x: min(max(p.x / b.width, 0), 1), y: min(max(p.y / b.height, 0), 1))
        switch g.state {
        case .began:
            model?.drag("begin", u)
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case .changed: model?.drag("move", u)
        case .ended, .cancelled, .failed: model?.drag("end", u)
        default: break
        }
    }

    /// 한 손가락 끌기 = 맥 스크롤. 맥 화면 점으로 바꿔 20분의 1초마다 모아 보낸다
    @objc private func panned(_ g: UIPanGestureRecognizer) {
        guard let model else { return }
        let b = imageView.bounds
        guard b.width > 0, b.height > 0 else { return }
        switch g.state {
        case .began:
            let p = g.location(in: imageView)
            scrollStart = CGPoint(x: min(max(p.x / b.width, 0), 1), y: min(max(p.y / b.height, 0), 1))
            pending = .zero
            g.setTranslation(.zero, in: imageView)
        case .changed, .ended:
            let t = g.translation(in: imageView)
            g.setTranslation(.zero, in: imageView)
            pending.x += t.x / b.width * model.screenSize.width
            pending.y += t.y / b.height * model.screenSize.height
            if g.state == .ended || Date().timeIntervalSince(lastSent) > 0.05 {
                if abs(pending.x) >= 1 || abs(pending.y) >= 1 {
                    model.scroll(at: scrollStart, dx: pending.x, dy: pending.y)
                    pending = .zero
                    lastSent = Date()
                }
            }
        default:
            break
        }
    }
}
