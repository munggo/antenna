import AVFoundation
import SwiftUI

/// 음성 입력의 녹음기(폰·맥 공용). 마이크를 AAC(16kHz 모노 24kbps, 1분에 약 180KB)로 녹음해 맥으로 보내고,
/// 맥의 Whisper 가 받아쓴다(server/voice.mjs). 아이폰 받아쓰기는 쓰지 않는다(사용자 12-08: 한국어 속 영어 용어를 잘 못 받아씀).
/// 상태: 쉼 → 녹음 중(눌러 시작, 다시 눌러 끝) → 받아쓰는 중 → 쉼.
@MainActor
final class VoiceRecorder: NSObject, ObservableObject {
    enum Phase: Equatable { case idle, recording, transcribing }

    @Published private(set) var phase: Phase = .idle
    /// 녹음을 시작한 때(지난 시간 표시)
    @Published private(set) var started: Date?
    /// 최근 소리 크기(0~1). 녹음 중 0.1초마다 바뀌어서 입력창 전체가 다시 그려지지 않게 따로 둔다(그 표시만 지켜봄)
    let meter = VoiceMeter()
    /// 10분이면 저절로 끝내고 받아쓴다(맥은 8MB 까지 받음, 10분은 약 1.8MB)
    static let maxSeconds: TimeInterval = 600
    /// 녹음이 저절로 끝났을 때(10분이 참·전화가 옴): 녹음된 데까지 받아쓰게
    var onAutoStop: (() -> Void)?

    private var recorder: AVAudioRecorder?
    private var fileURL: URL?
    private var meterTimer: Timer?

    #if DEBUG
    /// 앱 화면 시험(PI_REMOTE_FAKE_MIC=1): 마이크·권한 없이 녹음하는 척한다(받아쓰기는 시험 브리지의 test/fake-stt.mjs 가 함)
    private static let fakeMic = ProcessInfo.processInfo.environment["PI_REMOTE_FAKE_MIC"] == "1"
    #endif

    /// 녹음 시작. 마이크 권한이 없으면 VoiceError.denied
    func start() async throws {
        guard phase == .idle else { return }
        #if DEBUG
        if Self.fakeMic {
            started = Date()
            phase = .recording
            // 말하는 것처럼 오르내리는 소리 크기(막대가 보이는지 화면 사진으로 봄)
            let t0 = Date()
            meterTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    let t = Date().timeIntervalSince(t0)
                    self?.meter.push(CGFloat(0.15 + 0.8 * abs(sin(t * 3.1)) * abs(sin(t * 1.3 + 0.5))))
                }
            }
            return
        }
        #endif
        guard await Self.permission() else { throw VoiceError.denied }
        guard phase == .idle else { return }   // 권한을 묻는 사이 다시 눌렸으면
        #if os(iOS)
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try s.setActive(true)
        #endif
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("voice-\(UUID().uuidString).m4a")
        var settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 16000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 24000,
        ]
        var r = try? AVAudioRecorder(url: url, settings: settings)
        if r?.record(forDuration: Self.maxSeconds) != true {
            // 기기가 이 비트레이트를 받지 않으면 기본값으로 한 번 더
            settings.removeValue(forKey: AVEncoderBitRateKey)
            r = try? AVAudioRecorder(url: url, settings: settings)
            guard r?.record(forDuration: Self.maxSeconds) == true else {
                deactivate()
                throw VoiceError.failed(String(localized: "녹음을 시작하지 못했어요"))
            }
        }
        r?.isMeteringEnabled = true
        recorder = r
        fileURL = url
        started = Date()
        phase = .recording
        meterTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    private func tick() {
        guard phase == .recording, let r = recorder else { return }
        if !r.isRecording {
            onAutoStop?()   // 10분이 찼거나 끊김: 녹음된 데까지 받아씀
            return
        }
        r.updateMeters()
        let db = r.averagePower(forChannel: 0)   // -160(조용) ~ 0(가장 큼). 조용한 방 -50 아래 → 0, 보통 말소리 -30~-10
        meter.push(CGFloat((db + 50) / 45))
    }

    /// 녹음 끝 → 녹음 데이터(받아쓰는 중으로 바뀜). 녹음 중이 아니면 nil
    func finish() -> Data? {
        #if DEBUG
        if Self.fakeMic, phase == .recording {
            stopMeter()
            started = nil
            phase = .transcribing
            return Data("fake-audio".utf8)
        }
        #endif
        guard phase == .recording, let r = recorder, let url = fileURL else { return nil }
        r.stop()
        stopMeter()
        deactivate()
        let data = try? Data(contentsOf: url)
        try? FileManager.default.removeItem(at: url)
        recorder = nil
        fileURL = nil
        started = nil
        phase = (data?.isEmpty == false) ? .transcribing : .idle
        return data?.isEmpty == false ? data : nil
    }

    /// 받아쓰기가 끝났을 때(성공·실패·취소 모두)
    func done() {
        if phase == .transcribing { phase = .idle }
    }

    /// 녹음 버리기
    func cancel() {
        guard phase == .recording else { return }
        recorder?.stop()
        recorder?.deleteRecording()
        stopMeter()
        deactivate()
        recorder = nil
        fileURL = nil
        started = nil
        phase = .idle
    }

    private func stopMeter() {
        meterTimer?.invalidate()
        meterTimer = nil
        meter.reset()
    }

    /// 녹음 세션을 닫아 다른 앱의 음악 등이 다시 나오게(폰)
    private func deactivate() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    static func permission() async -> Bool {
        #if os(iOS)
        if #available(iOS 17, *) { return await AVAudioApplication.requestRecordPermission() }
        return await withCheckedContinuation { c in
            AVAudioSession.sharedInstance().requestRecordPermission { c.resume(returning: $0) }
        }
        #else
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
        default: return false
        }
        #endif
    }

    /// 받아쓸 언어: 기기의 첫 선호 언어(ko-KR → ko). 앱 화면 언어와 달라도 말은 보통 기기 언어로 한다
    static var language: String {
        let first = Locale.preferredLanguages.first ?? "ko"
        return String(first.prefix { $0 != "-" && $0 != "_" }).lowercased()
    }

    #if DEBUG
    /// 화면 시험: 마이크 없이 상태만 바꿔 그려 본다
    func setForTest(_ p: Phase, started: Date? = nil, level: CGFloat = 0) {
        phase = p
        self.started = started
        meter.push(level)
    }
    #endif
}

/// 녹음 중 소리 크기(이 값을 보는 작은 표시만 다시 그려짐). history 는 최근 소리 크기(0.1초마다 하나, 오래된 것이 앞)로
/// 녹음 중 줄의 막대가 된다: 말하면 막대가 오르내려 마이크에 소리가 들어가는지 보인다(사용자 12-08)
@MainActor
final class VoiceMeter: ObservableObject {
    static let bars = 36   // 막대 칸의 최대 폭(160pt)에 들어가는 수
    @Published private(set) var history: [CGFloat] = Array(repeating: 0, count: VoiceMeter.bars)

    func push(_ v: CGFloat) {
        history.removeFirst()
        history.append(max(0, min(1, v)))
    }

    func reset() {
        history = Array(repeating: 0, count: Self.bars)
    }
}

enum VoiceError: LocalizedError {
    case denied, offline, timeout, failed(String)

    var errorDescription: String? {
        switch self {
        case .denied:
            #if os(iOS)
            return String(localized: "마이크를 쓸 수 없어요. 설정 › Antenna 에서 마이크를 켜 주세요")
            #else
            return String(localized: "마이크를 쓸 수 없어요. 시스템 설정 › 개인정보 보호 및 보안 › 마이크에서 Antenna 를 켜 주세요")
            #endif
        case .offline: return String(localized: "맥에 연결돼 있지 않아 받아쓰지 못했어요")
        case .timeout: return String(localized: "받아쓰기가 너무 오래 걸려요")
        case .failed(let m): return m.isEmpty ? String(localized: "받아쓰지 못했어요") : m
        }
    }
}

/// 녹음 중 표시: 빨간 점, 지난 시간(0:12), 최근 소리 크기 막대(말하면 오르내림: 마이크에 소리가 들어가는지 보임)
struct RecordingClock: View {
    @ObservedObject var meter: VoiceMeter
    let started: Date?

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(Theme.red)
                .frame(width: 10, height: 10)
                .frame(width: 14, height: 18)
            TimelineView(.periodic(from: started ?? Date(), by: 1)) { ctx in
                let s = max(0, Int(ctx.date.timeIntervalSince(started ?? ctx.date)))
                Text(verbatim: String(format: "%d:%02d", s / 60, s % 60))
                    .font(.system(size: Typo.row, weight: .medium).monospacedDigit())
                    .foregroundColor(Theme.text)
            }
            VoiceLevelBars(meter: meter)
                .layoutPriority(1)   // 오른쪽 빈칸보다 먼저 폭을 받아 160pt 까지 채움
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("녹음 중"))
        .accessibilityIdentifier("voiceRecording")
    }
}

/// 소리 크기 막대: 오른쪽이 지금, 왼쪽으로 흘러감. 조용하면 낮은 점만 남는다.
/// 남는 폭만큼만 그린다(최대 160pt): 좁은 폰·큰 글자에서도 ■·↑ 단추를 밀어내지 않게
struct VoiceLevelBars: View {
    @ObservedObject var meter: VoiceMeter
    private let height: CGFloat = 22
    private let bar: CGFloat = 2.5
    private let gap: CGFloat = 2

    var body: some View {
        GeometryReader { g in
            let n = max(0, min(meter.history.count, Int((g.size.width + gap) / (bar + gap))))
            let shown = Array(meter.history.suffix(n))
            HStack(alignment: .center, spacing: gap) {
                ForEach(shown.indices, id: \.self) { i in
                    Capsule()
                        .fill(Theme.red.opacity(0.85))
                        .frame(width: bar, height: max(3, shown[i] * height))
                }
            }
            .frame(width: g.size.width, height: height, alignment: .leading)
        }
        .frame(maxWidth: 160, minHeight: height, maxHeight: height)
        .accessibilityIdentifier("voiceLevel")
    }
}
