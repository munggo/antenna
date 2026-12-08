import AVFoundation
import SwiftUI

/// 음성 입력의 녹음기(폰·맥 공용). 마이크를 AAC(16kHz 모노 24kbps, 1분에 약 180KB)로 녹음해 맥으로 보내고,
/// 맥의 Whisper 가 받아쓴다(server/voice.mjs). 아이폰 받아쓰기는 쓰지 않는다(사용자 12-08: 한국어 속 영어 용어를 잘 못 받아씀).
/// 상태: 쉼 → 녹음 중(눌러 시작, 다시 눌러 끝, 그사이 일시 정지·이어서 녹음) → 받아쓰는 중 → 쉼.
@MainActor
final class VoiceRecorder: NSObject, ObservableObject {
    /// 녹음 중인지만. 받아쓰기는 녹음이 끝나면 세션의 일(VoiceJob)로 넘어가 입력창을 막지 않는다
    enum Phase: Equatable { case idle, recording }

    @Published private(set) var phase: Phase = .idle
    /// 지금 이어 녹음하는 토막을 시작한 때(지난 시간 표시). 일시 정지 중이면 nil
    @Published private(set) var started: Date?
    /// 일시 정지 중인지(12-08 사용자: 말하다 생각할 틈). 녹음 중(phase .recording) 안에서만 참
    @Published private(set) var paused = false
    /// 앞 토막들에 녹음한 시간(일시 정지 전까지). 지난 시간 = 이것 + 지금 토막
    @Published private(set) var recordedBefore: TimeInterval = 0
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
                    guard self?.paused == false else { return }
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
        guard phase == .recording, !paused, let r = recorder else { return }
        // 이어서 녹음하면 처음의 10분 한도(record(forDuration:))가 이어지지 않을 수 있어 직접 잰다
        if !r.isRecording || recordedBefore + Date().timeIntervalSince(started ?? Date()) >= Self.maxSeconds {
            onAutoStop?()   // 10분이 찼거나 끊김: 녹음된 데까지 받아씀
            return
        }
        r.updateMeters()
        let db = r.averagePower(forChannel: 0)   // -160(조용) ~ 0(가장 큼). 조용한 방 -50 아래 → 0, 보통 말소리 -30~-10
        meter.push(CGFloat((db + 50) / 45))
    }

    /// 일시 정지: 녹음 파일은 그대로 두고 마이크 입력만 멈춘다(지난 시간도 멈춤). 이어서 녹음하면 같은 파일 뒤에 붙는다
    func pause() {
        guard phase == .recording, !paused else { return }
        #if DEBUG
        if !Self.fakeMic { recorder?.pause() }
        #else
        recorder?.pause()
        #endif
        recordedBefore += Date().timeIntervalSince(started ?? Date())
        started = nil
        paused = true
        meter.push(0)
    }

    /// 이어서 녹음. 다시 시작하지 못하면 false(그때까지 녹음한 것은 그대로라 끝내고 받아쓸 수 있음)
    @discardableResult
    func resume() -> Bool {
        guard phase == .recording, paused else { return false }
        #if DEBUG
        if !Self.fakeMic, recorder?.record() != true { return false }
        #else
        if recorder?.record() != true { return false }
        #endif
        started = Date()
        paused = false
        return true
    }

    /// 녹음 끝 → 녹음 데이터. 녹음 중이 아니면 nil(일시 정지 중이어도 그때까지 녹음한 것)
    func finish() -> Data? {
        #if DEBUG
        if Self.fakeMic, phase == .recording {
            stopMeter()
            started = nil
            paused = false
            recordedBefore = 0
            phase = .idle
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
        paused = false
        recordedBefore = 0
        phase = .idle
        return data?.isEmpty == false ? data : nil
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
        paused = false
        recordedBefore = 0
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
    /// 지금 토막을 시작한 때(일시 정지 중이면 nil) · 앞 토막들에 녹음한 시간 · 일시 정지 중인지
    let started: Date?
    var before: TimeInterval = 0
    var paused = false

    private func clock(_ s: Int) -> String { String(format: "%d:%02d", s / 60, s % 60) }

    var body: some View {
        HStack(spacing: 8) {
            Group {
                if paused {
                    Image(systemName: "pause.fill").font(.system(size: 11, weight: .bold)).foregroundColor(Theme.muted)
                } else {
                    Circle().fill(Theme.red).frame(width: 10, height: 10)
                }
            }
            .frame(width: 14, height: 18)
            TimelineView(.periodic(from: started ?? Date(), by: 1)) { ctx in
                let s = max(0, Int(before + (started.map { ctx.date.timeIntervalSince($0) } ?? 0)))
                Text(verbatim: clock(s))
                    .font(.system(size: Typo.row, weight: .medium).monospacedDigit())
                    .foregroundColor(paused ? Theme.muted : Theme.text)
                    .lineLimit(1)
                    .fixedSize()   // 막대가 폭을 먼저 받아도 시간은 줄이거나 꺾지 않음(12-08: 큰 ↑ 로 좁아져 '0:0/1' 로 꺾임)
            }
            VoiceLevelBars(meter: meter)
                .opacity(paused ? 0.35 : 1)   // 멈춘 동안은 흐리게(막대도 더 흐르지 않음)
                .layoutPriority(1)   // 오른쪽 빈칸보다 먼저 폭을 받아 160pt 까지 채움
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(paused ? Text("일시 정지됨") : Text("녹음 중"))
        .accessibilityValue(paused ? Text(verbatim: clock(Int(before))) : Text(verbatim: ""))
        .accessibilityIdentifier("voiceRecording")
    }
}

/// 소리 크기 막대: 오른쪽이 지금, 왼쪽으로 흘러감. 조용하면 낮은 점만 남는다.
/// 남는 폭만큼만 그린다(최대 160pt): 좁은 폰·큰 글자에서도 연필·↑ 단추를 밀어내지 않게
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

/// 받아쓰는 중이거나 받아쓰지 못한 음성 하나: 어느 탭에서 녹음했는지, 끝나면 바로 보낼지(↑). 받아쓰는 사이 입력창은 그대로 쓸 수 있다.
/// 바로 보내기가 실패하면 녹음을 남겨 두어 다시 시도할 수 있다(12-08 사용자)
struct VoiceJob: Identifiable, Equatable {
    enum State: Equatable { case transcribing, failed(String) }
    let id: String
    /// 녹음한 탭(입력창의 draftKey, 칸 번호를 모르는 예전 맥이면 빈 글)
    let tab: String
    let sendNow: Bool
    var state: State = .transcribing
    let audio: Data
    /// ↑ 를 누를 때 입력창에 있던 글·맥에 올라간 사진: 받아쓴 글과 함께 보내고, 버리면 그 탭 입력창에 되돌린다
    let prefix: String
    let photos: [Attachment]

    static func == (a: VoiceJob, b: VoiceJob) -> Bool { a.id == b.id && a.state == b.state }
}

/// 음성으로 보낸 글: 대화의 내 메시지에 '음성 명령' 표시를 붙이려고 기기에 최근 100개를 둔다(AI 에게는 받아쓴 글만 감)
enum VoiceSaid {
    private static let key = "pi-remote.voiceSaid"
    private static var list: [String] = UserDefaults.standard.stringArray(forKey: key) ?? []

    static func add(_ s: String) {
        list.removeAll { $0 == s }
        list.append(s)
        list = Array(list.suffix(100))
        UserDefaults.standard.set(list, forKey: key)
    }

    /// 이 메시지 글에 음성으로 보낸 글이 들어 있는지
    static func matches(_ text: String) -> Bool {
        guard !list.isEmpty, !text.isEmpty else { return false }
        return list.contains { text.contains($0) }
    }
}

extension TerminalSession {
    private static let draftKeyKey = "pi-remote.draftKey"
    private static let draftKey = "pi-remote.draft"

    /// 녹음 끝 → 맥에서 받아쓰기(입력창은 막지 않음)
    @MainActor
    func startVoiceJob(audio: Data, tab: String, sendNow: Bool, prefix: String, photos: [Attachment]) {
        let job = VoiceJob(id: UUID().uuidString, tab: tab, sendNow: sendNow, audio: audio, prefix: prefix, photos: photos)
        voiceJobs.append(job)
        runVoiceJob(job.id)
    }

    /// 받아쓰지 못한 음성을 남겨 둔 녹음으로 다시 받아쓰기
    @MainActor
    func retryVoiceJob(_ id: String) {
        guard let i = voiceJobs.firstIndex(where: { $0.id == id }), voiceJobs[i].state != .transcribing else { return }
        voiceJobs[i].state = .transcribing
        runVoiceJob(id)
    }

    /// 버리기·그만두기: 받아쓰기를 멈추고 녹음을 버린다. ↑ 로 비운 글·사진은 그 탭 입력창에 되돌린다
    @MainActor
    func discardVoiceJob(_ id: String) {
        voiceTasks.removeValue(forKey: id)?.cancel()
        guard let i = voiceJobs.firstIndex(where: { $0.id == id }) else { return }
        let job = voiceJobs.remove(at: i)
        restoreAttachments(job.photos, tab: job.tab)
        if !job.prefix.isEmpty { addToInput(job.prefix, tab: job.tab, atEnd: false) }
    }

    /// 음성 입력 안내를 입력창 안에 몇 초
    @MainActor
    func showVoiceNote(_ s: String) {
        voiceNote = s
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
            if self?.voiceNote == s { self?.voiceNote = nil }
        }
    }

    @MainActor
    private func runVoiceJob(_ id: String) {
        guard let job = voiceJobs.first(where: { $0.id == id }) else { return }
        voiceTasks[id] = Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let said = try await self.transcribe(job.audio, lang: VoiceRecorder.language)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                self.voiceTasks[id] = nil
                guard !said.isEmpty else { return self.voiceFailed(id, String(localized: "말소리를 듣지 못했어요")) }
                guard self.voiceJobs.contains(where: { $0.id == id }) else { return }   // 그사이 버림
                self.voiceJobs.removeAll { $0.id == id }
                self.deliverVoice(said, job)
            } catch is CancellationError {
            } catch {
                self.voiceTasks[id] = nil
                self.voiceFailed(id, String(localized: "받아쓰지 못했어요: \(error.localizedDescription)"))
            }
        }
    }

    /// 바로 보내기는 녹음을 남겨 두고 실패로 표시(다시 시도·버리기), 채우기는 안내만
    @MainActor
    private func voiceFailed(_ id: String, _ message: String) {
        guard let i = voiceJobs.firstIndex(where: { $0.id == id }) else { return }
        if voiceJobs[i].sendNow {
            voiceJobs[i].state = .failed(message)
        } else {
            voiceJobs.remove(at: i)
            showVoiceNote(message)
        }
    }

    /// 받아쓴 글 쓰기. ↑: 녹음한 탭을 보고 있으면 보통 보내기와 같고, 다른 탭으로 옮겼으면 브리지가 녹음한 탭에 넣는다
    /// (예전 브리지는 탭을 정해 보낼 수 없어 그 탭 입력창에 넣어 둠). ■: 녹음한 탭의 입력창 글 뒤에 붙인다
    @MainActor
    private func deliverVoice(_ said: String, _ job: VoiceJob) {
        guard job.sendNow else {
            addToInput(said, tab: job.tab, atEnd: true)
            if job.tab == currentDraftTab {
                #if os(macOS)
                inputFocused = true   // 맥: 바로 고치거나 ⏎ 로 보내게. 폰은 키보드가 화면을 가리지 않게 그대로
                #endif
            } else {
                showVoiceNote(String(localized: "받아쓴 글을 '\(tabTitle(job.tab))' 탭 입력창에 넣어 두었어요"))
            }
            return
        }
        VoiceSaid.add(said)
        let body = job.prefix.isEmpty ? said : job.prefix + " " + said
        if job.tab == (chat.meta.tabKey ?? "") {
            if let q = chat.meta.questions.first, q.allowsOther {
                // 질문 카드가 떠 있으면 받아쓴 글이 그 질문의 답(기타). 사진은 함께 가지 않으므로 입력창에 되돌림
                answerQuestion(q.id, answers: [], other: body)
                restoreAttachments(job.photos, tab: job.tab)
            } else {
                sendMessage(body, mode: UserDefaults.standard.string(forKey: "pi-remote.sendMode2") ?? "auto", with: job.photos)
            }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } else if canSendToTab {
            sendToTab(body, with: job.photos, key: job.tab)
            showVoiceNote(String(localized: "받아쓴 글을 '\(tabTitle(job.tab))' 탭에 보냈어요"))
        } else {
            addToInput(body, tab: job.tab, atEnd: false)
            restoreAttachments(job.photos, tab: job.tab)
            showVoiceNote(String(localized: "받아쓴 글을 '\(tabTitle(job.tab))' 탭 입력창에 넣어 두었어요"))
        }
    }

    /// 입력창 글이 지금 어느 탭 것인지(입력창의 draftKey)
    private var currentDraftTab: String { UserDefaults.standard.string(forKey: Self.draftKeyKey) ?? "" }

    /// 그 탭 입력창 글에 붙임(atEnd: 뒤에, 아니면 앞에). 지금 입력창의 탭이면 떠 있는 입력창을 고치고, 다른 탭이면 맡겨 둔 글을
    private func addToInput(_ s: String, tab: String, atEnd: Bool) {
        let join = { (old: String) -> String in
            if old.isEmpty { return s }
            if atEnd { return old + (old.hasSuffix(" ") || old.hasSuffix("\n") ? "" : " ") + s }
            return s + " " + old
        }
        if tab == currentDraftTab {
            if let editInput {
                editInput(join)
            } else {
                let d = UserDefaults.standard
                d.set(join(d.string(forKey: Self.draftKey) ?? ""), forKey: Self.draftKey)
            }
        } else {
            TabDrafts.put(tab, join(TabDrafts.take(tab)))
        }
    }

    /// 안내에 쓸 탭 이름(모르면 번호)
    private func tabTitle(_ key: String) -> String {
        guard let w = windows.first(where: { $0.key == key }) else { return key }
        return w.name.isEmpty ? "\(w.index)" : w.name
    }
}
