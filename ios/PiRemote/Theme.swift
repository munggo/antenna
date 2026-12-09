import SwiftUI
import SwiftTerm
#if canImport(UIKit)
import UIKit
#endif

/// Claude 앱 분위기의 색상. 폰의 라이트/다크 설정을 자동으로 따른다.
/// - 다크: 거의 검정에 가까운 회색 배경 + 밝은 글자
/// - 라이트: 밝은 회백색 배경 + 거의 검정 글자
/// 12-08 디자인 C안: 따뜻한 종이 바탕은 그대로, 클레이를 조금 진하게, 사용자를 기다리는 것은 모두 보라.
/// 작업 중은 클레이, 끝남은 초록, 셸은 회색.
enum Theme {
    static let bg = dyn(light: 0xF7F6F3, dark: 0x141413)          // 화면 배경
    static let bgElevated = dyn(light: 0xEFEDE8, dark: 0x1B1A18)  // 코드 블록·표·도구 출력
    static let surface = dyn(light: 0xFFFFFF, dark: 0x24231F)     // 입력창·토큰 입력
    static let bubble = dyn(light: 0xEAE7E0, dark: 0x2E2C28)      // 내 메시지 말풍선
    static let surfaceHigh = dyn(light: 0xEFEDE8, dark: 0x2E2C28) // 칩·원형 버튼·선택된 탭
    static let border = SwiftUI.Color(UIColor { t in
        t.userInterfaceStyle == .dark ? UIColor.white.withAlphaComponent(0.08)
                                      : UIColor.black.withAlphaComponent(0.10)
    })
    static let text = dyn(light: 0x1A1915, dark: 0xF4F2EC)
    static let muted = dyn(light: 0x6B675E, dark: 0xA29E94)
    static let accent = dyn(light: 0xB5532F, dark: 0xD98A66)      // 클레이(작업 중·주 단추)
    static let green = dyn(light: 0x3F7D3A, dark: 0x8DC07E)
    static let purple = dyn(light: 0x6D4FB8, dark: 0xB39BEA)    // 사용자를 기다림(허락·질문·답): 카드·탭·위 줄 모두 이 색 하나
    static let usageAll = dyn(light: 0xEDB49A, dark: 0x8F5E4A)  // 사용량 막대: 전체(클레이를 연하게, 12-09 사용자 '파스텔 느낌')
    static let usageModel = dyn(light: 0xD5805C, dark: 0xC97A57) // 사용량 막대 안 모델별 한도 선: 전체보다 조금 진한 주황(12-09 사용자)
    static let purpleTint = dyn(light: 0xF6F2FC, dark: 0x262130)  // 기다림 카드 바탕
    static let purpleLine = dyn(light: 0xDDD2F3, dark: 0x3E3556)  // 기다림 카드 테두리·옅은 막대
    static let purpleChip = dyn(light: 0xEFE8FA, dark: 0x312A42)  // 위 줄 '승인 기다림' 알약·선택된 탭
    static let teal = dyn(light: 0x2E7D8C, dark: 0x6FB7C4)      // 회사 계정(사용량 그래프)
    static let red = dyn(light: 0xC0453A, dark: 0xE5675A)
    static let codeInline = dyn(light: 0xB5532F, dark: 0xEBA37E)  // 문장 안 `코드`

    // 터미널(SwiftTerm)은 맥 pi 화면을 그대로 옮기므로 라이트 모드에서도 어둡게 유지
    static let terminalBg = SwiftUI.Color(hex: 0x151515)
    static let uiBg = UIColor(hex: 0x151515)
    static let uiText = UIColor(hex: 0xF9F9F7)

    private static func dyn(light: UInt32, dark: UInt32) -> SwiftUI.Color {
        SwiftUI.Color(UIColor { t in
            t.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light)
        })
    }

    /// SwiftTerm 터미널 ANSI 팔레트(따뜻한 톤, 어두운 배경용).
    static func terminalColors() -> [SwiftTerm.Color] {
        let hexes: [UInt32] = [
            0x1F1E1D, 0xE5675A, 0x8BBF7A, 0xE0B46A, // black red green yellow
            0x7FA7D9, 0xC49BD9, 0x79C2C0, 0xD6D3CA, // blue magenta cyan white
            0x5A5852, 0xF07F72, 0xA3D191, 0xF0C47E, // bright black..yellow
            0x96BBE8, 0xD4B0E6, 0x92D6D3, 0xF5F4EE, // bright blue..white
        ]
        return hexes.map(termColor)
    }

    /// 0xRRGGBB → 터미널 색
    static func termColor(_ h: UInt32) -> SwiftTerm.Color {
        SwiftTerm.Color(red: UInt16((h >> 16 & 0xff)) * 257, green: UInt16((h >> 8 & 0xff)) * 257, blue: UInt16((h & 0xff)) * 257)
    }
}

/// 글자 크기. Claude 앱 화면을 재서 맞춘 값(본문 17pt, 줄 높이 약 27pt).
/// 대화 글(본문~안내 문구)은 메뉴 › 글자 크기에서 고른 배율을 곱한다(12-04 '글자가 크다'는 의견, 기본 100% 는 원래 크기).
/// 칩·상단 제목·탭 이름은 높이가 정해진 자리에 있어 배율을 곱하지 않는다.
enum Typo {
    static let scaleKey = "pi-remote.textScale"
    /// 화면은 배율이 바뀌면 다시 그려야 따라온다(TerminalScreen 이 대화·입력창을 새로 그림)
    static var scale: CGFloat = {
        let v = UserDefaults.standard.double(forKey: scaleKey)
        return v > 0 ? CGFloat(v) : 1
    }()

    static var body: CGFloat { 17 * scale }           // 답변 본문·내 메시지·목록·입력창
    static var bodyLineSpacing: CGFloat { 7 * scale }
    static var quote: CGFloat { 16 * scale }
    static var h1: CGFloat { 22 * scale }
    static var h2: CGFloat { 20 * scale }
    static var h3: CGFloat { 18 * scale }
    static var inlineCode: CGFloat { 15.5 * scale }
    static var code: CGFloat { 14 * scale }            // 코드 블록·도구 명령
    static var codeSmall: CGFloat { 13 * scale }       // 도구 출력
    static var table: CGFloat { 15 * scale }
    static var row: CGFloat { 16 * scale }             // "명령어 N개 실행함"·작업 중 줄
    static var caption: CGFloat { 13 * scale }         // 안내·보조 문구
    static let chip: CGFloat = 15            // 모델·생각 깊이 칩
    static let title: CGFloat = 17           // 상단 제목
    static let subtitle: CGFloat = 14        // 상단 연결 상태
    static let tab: CGFloat = 14
}

extension SwiftUI.Color {
    init(hex: UInt32) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xff) / 255,
            green: Double((hex >> 8) & 0xff) / 255,
            blue: Double(hex & 0xff) / 255,
            opacity: 1
        )
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xff) / 255,
            green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255,
            alpha: 1
        )
    }
}

/// 위 두 모서리만 둥근 사각형(폰 입력창 칸이 카드를 담을 때 아래에서 올라온 시트 모양, 12-08 디자인 C안)
struct TopRoundedRect: Shape {
    var radius: CGFloat
    func path(in r: CGRect) -> Path {
        let c = min(radius, r.width / 2, r.height)
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.minY + c))
        p.addArc(center: CGPoint(x: r.minX + c, y: r.minY + c), radius: c, startAngle: .degrees(180), endAngle: .degrees(270), clockwise: false)
        p.addLine(to: CGPoint(x: r.maxX - c, y: r.minY))
        p.addArc(center: CGPoint(x: r.maxX - c, y: r.minY + c), radius: c, startAngle: .degrees(270), endAngle: .degrees(0), clockwise: false)
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
        p.closeSubpath()
        return p
    }
}
