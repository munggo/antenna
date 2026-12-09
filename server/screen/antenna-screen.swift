// Antenna 맥 화면 도우미: 맥 화면을 찍어 JPEG 로 내보내고, 받은 클릭·끌기·스크롤·글자·단축키를 맥에 넣는다.
// 브리지(server/screen.mjs)가 앱에서 '맥 화면'을 연 동안만 띄운다. 맥 권한(화면 기록·손쉬운 사용)은 이것을 띄운
// 브리지(Antenna 연결부)의 것을 따른다.
//
// 입력(표준 입력): 한 줄에 JSON 하나
//   {"t":"want"}                                   다음 장면을 보내도 됨(앱이 앞 장면을 받음). 화면이 바뀌었을 때만 보낸다
//   {"t":"click","x":0~1,"y":0~1,"button":"left"|"right","count":1|2}
//   {"t":"drag","phase":"begin"|"move"|"end","x":0~1,"y":0~1}
//   {"t":"scroll","x":0~1,"y":0~1,"dx":점,"dy":점}  아래로 끌면(dy>0) 위쪽 내용이 보이게
//   {"t":"text","s":"글"}                          글자 그대로(한글 포함). 줄바꿈은 Return
//   {"t":"key","key":"return"|"tab"|…|"a"~"z","mods":["cmd","shift","option","control"]}
//   {"t":"wake"}                                   꺼진 화면 깨우기
// 출력(표준 출력): [길이 4바이트(빅엔디언, 종류 포함)][종류 1바이트][내용]. 종류 1 = JSON, 2 = JPEG
//   {"t":"perm","screen":bool,"input":bool} · {"t":"info","w":그림 폭,"h":높이,"sw":화면 폭(점),"sh":높이(점)} · {"t":"error",...}
// 옵션: --max-edge 1600 --fps 8 --quality 0.6
//   --dry-run   맥에 넣지 않고 할 일만 {"t":"did",...} 로 알림(시험용)   --no-capture  화면을 찍지 않음(시험용)
// 작성: 서문교
import AppKit
import ApplicationServices
import Carbon
import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import IOKit.pwr_mgt
import ScreenCaptureKit

signal(SIGPIPE, SIG_IGN)

// MARK: - 옵션

func option(_ name: String) -> String? {
    let a = CommandLine.arguments
    guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
    return a[i + 1]
}
let maxEdge = max(320, min(4000, Int(option("--max-edge") ?? "") ?? 1600))
let fps = max(1, min(30, Int(option("--fps") ?? "") ?? 8))
let quality = max(0.2, min(0.95, Double(option("--quality") ?? "") ?? 0.6))
let dryRun = CommandLine.arguments.contains("--dry-run")
let noCapture = CommandLine.arguments.contains("--no-capture")

// MARK: - 내보내기

let outQueue = DispatchQueue(label: "antenna.screen.out")
func emit(_ kind: UInt8, _ payload: Data) {
    outQueue.async {
        var len = UInt32(payload.count + 1).bigEndian
        var d = Data(bytes: &len, count: 4)
        d.append(kind)
        d.append(payload)
        do {
            try FileHandle.standardOutput.write(contentsOf: d)
        } catch {
            exit(0)   // 브리지가 닫음
        }
    }
}
func emitJSON(_ obj: [String: Any]) {
    if let d = try? JSONSerialization.data(withJSONObject: obj) { emit(1, d) }
}

// MARK: - 권한

// 권한을 묻는 창은 띄우지 않는다: 그 창으로 목록에 오른 항목은 동작하지 않는다(screen.mjs 머리 주석). 설정 창 열기는 브리지가 한다
func permissions() -> [String: Any] {
    ["t": "perm", "screen": CGPreflightScreenCaptureAccess(), "input": AXIsProcessTrusted()]
}

// MARK: - 화면 찍기

final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    private var stream: SCStream?
    private let ctx = CIContext()
    private let lock = NSLock()
    private var latest: CVPixelBuffer?   // 아직 보내지 않은 마지막 장면
    private var wanted = true            // 앱이 다음 장면을 받을 준비가 됨
    private let frames = DispatchQueue(label: "antenna.screen.frames")

    func start() async {
        do {
            // 맥 화면이 꺼져(잠자기) 있으면 화면 목록이 비어 온다: 한 번 깨우고 6초까지 다시 찾는다
            var found: SCDisplay?
            for attempt in 0..<12 {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                found = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? content.displays.first
                if found != nil { break }
                if attempt == 0 { wake() }
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            guard let display = found else {
                emitJSON(["t": "error", "reason": "no-display"])
                return
            }
            let cfg = SCStreamConfiguration()
            let wPts = Double(display.width), hPts = Double(display.height)
            let f = min(2.0, Double(maxEdge) / max(wPts, hPts))
            cfg.width = max(2, Int((wPts * f / 2).rounded()) * 2)
            cfg.height = max(2, Int((hPts * f / 2).rounded()) * 2)
            cfg.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
            cfg.showsCursor = true
            cfg.pixelFormat = kCVPixelFormatType_32BGRA
            cfg.queueDepth = 5
            let s = SCStream(filter: SCContentFilter(display: display, excludingWindows: []), configuration: cfg, delegate: self)
            try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: frames)
            try await s.startCapture()
            stream = s
            emitJSON(["t": "info", "w": cfg.width, "h": cfg.height, "sw": wPts, "sh": hPts])
        } catch {
            emitJSON(["t": "error", "reason": "capture", "detail": error.localizedDescription])
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sb.isValid,
              let atts = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = atts.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let pb = sb.imageBuffer else { return }
        lock.lock()
        let send = wanted
        if send { wanted = false; latest = nil } else { latest = pb }
        lock.unlock()
        if send { encode(pb) }
    }

    /// 앱이 앞 장면을 받음: 쌓인 장면이 있으면 바로, 없으면 다음 바뀐 장면을 보낸다
    func want() {
        frames.async { [self] in
            lock.lock()
            let pb = latest
            latest = nil
            wanted = pb == nil
            lock.unlock()
            if let pb { encode(pb) }
        }
    }

    private func encode(_ pb: CVPixelBuffer) {
        let img = CIImage(cvPixelBuffer: pb)
        let opts = [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality]
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let jpeg = ctx.jpegRepresentation(of: img, colorSpace: space, options: opts) else { return }
        emit(2, jpeg)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emitJSON(["t": "error", "reason": "stopped", "detail": error.localizedDescription])
    }
}

// MARK: - 넣기(마우스·키보드)

let source = CGEventSource(stateID: .hidSystemState)

func clamp01(_ v: Any?) -> Double? {
    guard let n = (v as? NSNumber)?.doubleValue, n.isFinite else { return nil }
    return max(0, min(1, n))
}
/// 0~1 위치 → 맥 주 화면의 점 좌표(왼쪽 위가 0,0)
func point(_ x: Double, _ y: Double) -> CGPoint {
    let b = CGDisplayBounds(CGMainDisplayID())
    return CGPoint(x: (b.minX + b.width * x).rounded(), y: (b.minY + b.height * y).rounded())
}

func did(_ obj: [String: Any]) {
    var o = obj
    o["t"] = "did"
    emitJSON(o)
}

func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }

func mouse(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton, clicks: Int64 = 1) {
    let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: button)
    e?.setIntegerValueField(.mouseEventClickState, value: clicks)
    post(e)
}

func click(_ p: CGPoint, right: Bool, count: Int) {
    if dryRun { return did(["do": "click", "x": p.x, "y": p.y, "button": right ? "right" : "left", "count": count]) }
    mouse(.mouseMoved, p, .left)
    for n in 1...count {
        mouse(right ? .rightMouseDown : .leftMouseDown, p, right ? .right : .left, clicks: Int64(n))
        mouse(right ? .rightMouseUp : .leftMouseUp, p, right ? .right : .left, clicks: Int64(n))
    }
}

func drag(_ phase: String, _ p: CGPoint) {
    if dryRun { return did(["do": "drag", "phase": phase, "x": p.x, "y": p.y]) }
    switch phase {
    case "begin":
        mouse(.mouseMoved, p, .left)
        mouse(.leftMouseDown, p, .left)
    case "move": mouse(.leftMouseDragged, p, .left)
    default: mouse(.leftMouseUp, p, .left)
    }
}

func scroll(_ p: CGPoint, dx: Int32, dy: Int32) {
    if dryRun { return did(["do": "scroll", "x": p.x, "y": p.y, "dx": dx, "dy": dy]) }
    mouse(.mouseMoved, p, .left)
    post(CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0))
}

/// 키 이름 → 맥 가상 키 번호(미국 배열 기준. 단축키용 글자 키도 같은 번호)
let keyCodes: [String: CGKeyCode] = [
    "return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "forwarddelete": 117,
    "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13,
    "e": 14, "r": 15, "y": 16, "t": 17, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46,
    "1": 18, "2": 19, "3": 20, "4": 21, "5": 23, "6": 22, "7": 26, "8": 28, "9": 25, "0": 29,
]
let modifiers: [(name: String, code: CGKeyCode, flag: CGEventFlags)] = [
    ("cmd", 55, .maskCommand), ("shift", 56, .maskShift), ("option", 58, .maskAlternate), ("control", 59, .maskControl),
]

func keyEvent(_ code: CGKeyCode, down: Bool, flags: CGEventFlags) {
    let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
    e?.flags = flags
    post(e)
}

func press(_ name: String, mods: [String]) {
    guard let code = keyCodes[name] else { return emitJSON(["t": "error", "reason": "unknown-key"]) }
    let used = modifiers.filter { mods.contains($0.name) }
    if dryRun { return did(["do": "key", "code": Int(code), "mods": used.map(\.name)]) }
    // 보조 키를 누른 채로(⌘Tab 같은 앱 바꾸기가 먹게) 키를 누르고 뗀 뒤 보조 키를 거꾸로 뗀다
    var flags: CGEventFlags = []
    for m in used {
        flags.insert(m.flag)
        keyEvent(m.code, down: true, flags: flags)
    }
    keyEvent(code, down: true, flags: flags)
    keyEvent(code, down: false, flags: flags)
    for m in used.reversed() {
        flags.remove(m.flag)
        keyEvent(m.code, down: false, flags: flags)
    }
}

/// 지금 키보드 배열(영문 배열)에서 글자 → (가상 키 번호, Shift). 숫자 패드는 뺀다
func asciiKeyMap() -> [Character: (code: CGKeyCode, shift: Bool)] {
    guard let src = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          let raw = TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) else { return [:] }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    var map: [Character: (code: CGKeyCode, shift: Bool)] = [:]
    data.withUnsafeBytes { (buf: UnsafeRawBufferPointer) in
        guard let layout = buf.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return }
        for shift in [false, true] {
            for code in 0..<128 where !(65...92).contains(code) {
                var dead: UInt32 = 0, len = 0
                var chars = [UniChar](repeating: 0, count: 4)
                let mods: UInt32 = shift ? UInt32((shiftKey >> 8) & 0xff) : 0
                let st = UCKeyTranslate(layout, UInt16(code), UInt16(kUCKeyActionDown), mods, UInt32(LMGetKbdType()),
                                        OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, 4, &len, &chars)
                guard st == noErr, len == 1, chars[0] >= 0x20, chars[0] != 0x7f,
                      let ch = String(utf16CodeUnits: chars, count: 1).first, map[ch] == nil else { continue }
                map[ch] = (CGKeyCode(code), shift)
            }
        }
    }
    return map
}

/// 비밀번호 넣기(12-09: 잠금 화면에 Face ID 로 넣은 비밀번호가 틀렸다고 나옴): 실제 키보드처럼 글자마다 그 글자의 키 번호·Shift 로
/// 하나씩 누르고 뗀다. 비밀번호 칸 가운데는 키 번호로 글자를 받는 것이 있어, 여러 글자를 한 번에 담거나 키 번호를 'a'로 두면 틀릴 수 있다.
/// 배열에 없는 글자만 글자를 담아 보낸다. 줄바꿈은 넣지 않는다(Enter 는 따로)
func typeSecret(_ s: String) {
    if dryRun { return did(["do": "secret", "length": s.count]) }   // 시험에서도 글 내용은 내보내지 않는다
    let map = asciiKeyMap()
    for ch in s where ch != "\n" && ch != "\r" {
        let u = Array(String(ch).utf16)
        let hit = map[ch]
        let code = hit?.code ?? 0
        let flags: CGEventFlags = hit?.shift == true ? .maskShift : []
        if hit?.shift == true { keyEvent(56, down: true, flags: .maskShift) }
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
            e?.flags = flags
            e?.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u)
            post(e)
        }
        if hit?.shift == true { keyEvent(56, down: false, flags: []) }
        usleep(15_000)
    }
}

/// 글자 그대로 넣기: 입력 소스(한·영)와 상관없이 그 글자가 들어간다. 줄바꿈은 Return
func typeText(_ s: String) {
    if dryRun { return did(["do": "text", "length": s.count]) }   // 시험에서도 글 내용은 내보내지 않는다
    for (i, line) in s.components(separatedBy: "\n").enumerated() {
        if i > 0 { press("return", mods: []) }
        var chunk: [UniChar] = []
        func flush() {
            guard !chunk.isEmpty else { return }
            for down in [true, false] {
                let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
                e?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
                post(e)
            }
            chunk.removeAll()
        }
        for ch in line {
            let u = Array(String(ch).utf16)
            if chunk.count + u.count > 16 { flush() }
            chunk.append(contentsOf: u)
        }
        flush()
    }
}

var wakeAssertion = IOPMAssertionID(0)
func wake() {
    if dryRun { return did(["do": "wake"]) }
    IOPMAssertionDeclareUserActivity("Antenna 맥 화면" as CFString, kIOPMUserActiveLocal, &wakeAssertion)
}

// MARK: - 명령 받기

let capture = Capture()

func handle(_ m: [String: Any]) {
    switch m["t"] as? String ?? "" {
    case "want":
        capture.want()
    case "click":
        guard let x = clamp01(m["x"]), let y = clamp01(m["y"]) else { return }
        let count = (m["count"] as? NSNumber)?.intValue == 2 ? 2 : 1
        click(point(x, y), right: (m["button"] as? String) == "right", count: count)
    case "drag":
        guard let x = clamp01(m["x"]), let y = clamp01(m["y"]),
              let phase = m["phase"] as? String, ["begin", "move", "end"].contains(phase) else { return }
        drag(phase, point(x, y))
    case "scroll":
        guard let x = clamp01(m["x"]), let y = clamp01(m["y"]) else { return }
        let lim = { (v: Any?) -> Int32 in Int32(max(-5000, min(5000, (v as? NSNumber)?.doubleValue ?? 0)).rounded()) }
        scroll(point(x, y), dx: lim(m["dx"]), dy: lim(m["dy"]))
    case "text":
        guard let s = m["s"] as? String, !s.isEmpty else { return }
        if m["secret"] as? Bool == true { typeSecret(String(s.prefix(256))) } else { typeText(String(s.prefix(4000))) }
    case "key":
        guard let k = m["key"] as? String else { return }
        press(k.lowercased(), mods: (m["mods"] as? [String]) ?? [])
    case "wake":
        wake()
    default:
        break
    }
}

// 표준 입력이 닫히면(브리지가 연결을 닫음) 끝낸다
Thread {
    while let line = readLine(strippingNewline: true) {
        guard let d = line.data(using: .utf8),
              let m = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { continue }
        DispatchQueue.main.async { handle(m) }
    }
    // 앞서 받은 명령을 마저 처리하고 내보낼 것을 다 쓴 뒤 끝냄
    DispatchQueue.main.async {
        outQueue.sync {}
        exit(0)
    }
}.start()

let perm = permissions()
emitJSON(perm)
if !noCapture, perm["screen"] as? Bool == true {
    Task { await capture.start() }
}
dispatchMain()
