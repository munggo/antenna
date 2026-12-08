import Charts
import SwiftUI

/// 하루 사용량(주간 한도 대비 %p, 맥 브리지가 계산)
struct DailyUsage: Codable, Equatable, Identifiable {
    let date: String   // yyyy-MM-dd
    let used: Double
    var id: String { date }
    var day: Date { UsageFormat.dayFormatter.date(from: date) ?? Date() }
}

/// 주간 사용률 기록 한 점
struct UsagePoint: Identifiable, Equatable {
    let time: Date
    let week: Double
    var id: Date { time }
}

enum UsageFormat {
    static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    static let weekday = [String(localized: "일"), String(localized: "월"), String(localized: "화"), String(localized: "수"), String(localized: "목"), String(localized: "금"), String(localized: "토")]

    static func weekdayName(_ d: Date) -> String { weekday[Calendar.current.component(.weekday, from: d) - 1] }

    /// '11/16(월) 16:00 초기화'
    static func reset(_ iso: String?) -> String? {
        guard let iso, let d = UsageSheet.parseDate(iso) else { return nil }
        let c = Calendar.current.dateComponents([.month, .day, .hour, .minute], from: d)
        return String(format: String(localized: "%d/%d(%@) %02d:%02d 초기화"), c.month ?? 0, c.day ?? 0, weekdayName(d), c.hour ?? 0, c.minute ?? 0)
    }
}

/// 그래프 계열 하나(계정)
struct UsageSeries: Identifiable {
    let label: String
    let color: Color
    let points: [UsagePoint]
    var id: String { label }
}

/// 하루 사용량 막대 하나(계정별)
struct DailyBar: Identifiable {
    let date: String
    let used: Double
    let label: String
    let color: Color
    var id: String { "\(label)-\(date)" }
    var day: Date { UsageFormat.dayFormatter.date(from: date) ?? Date() }
}

extension UsageInfo.Limit {
    /// 모델별 주간 한도면 그 모델 이름(week:Fable → Fable, 회사 계정은 work:7d:Fable → Fable). 모든 모델 한도·세션이면 nil
    var weekModel: String? {
        guard let key else { return nil }
        for p in ["week:", "work:7d:"] where key.hasPrefix(p) {
            let m = key.dropFirst(p.count)
            return m.isEmpty ? nil : m.prefix(1).uppercased() + m.dropFirst()
        }
        return nil
    }
}

extension UsageInfo {
    /// 모델별 주간 한도를 그리는 색(서랍 고리의 안쪽 고리·사용량 화면의 막대). 계정 색(주황·청록)과 따로
    static let modelColor = Theme.purple
    /// 모델별 주간 한도 가운데 가장 많이 쓴 것(먼저 차는 것). outer(바깥 고리로 그리는 한도)와 같은 것은 뺀다
    static func modelWeek(_ limits: [Limit]?, outer: Limit?) -> Limit? {
        (limits ?? []).filter { $0.weekModel != nil && $0.key != outer?.key }.max { $0.percent < $1.percent }
    }

    /// 모든 모델 주간 한도(없으면 첫 주간 한도)
    var weekLimit: Limit? { limits?.first { $0.key == "week" } ?? limits?.first { !$0.session } }
    /// 모델별 주간 한도(계정을 나눠 주지 않는 예전 브리지: 회사 계정 것은 빼고)
    var modelWeekLimit: Limit? { Self.modelWeek(limits?.filter { $0.key?.hasPrefix("work:") != true }, outer: weekLimit) }
    /// 최근 7일 주간 % 기록
    var weekPoints: [UsagePoint] { Self.points(history) }
    static func points(_ history: [[Double?]]?) -> [UsagePoint] {
        let since = Date().addingTimeInterval(-7 * 86400)
        return (history ?? []).compactMap { row in
            guard row.count >= 3, let t = row[0], let w = row[2] else { return nil }
            let time = Date(timeIntervalSince1970: t / 1000)
            return time >= since ? UsagePoint(time: time, week: w) : nil
        }
    }
    /// 계정별 주간 선(계정 정보가 없으면 한 선)
    var chartSeries: [UsageSeries] {
        if let a = accounts, !a.isEmpty { return a.map { UsageSeries(label: $0.label, color: $0.color, points: $0.weekPoints) } }
        return [UsageSeries(label: String(localized: "주간"), color: Theme.accent, points: weekPoints)]
    }
    /// 계정별 하루 사용량 막대
    var dailyBars: [DailyBar] {
        if let a = accounts, !a.isEmpty {
            return a.flatMap { acc in (acc.daily ?? []).map { DailyBar(date: $0.date, used: $0.used, label: acc.label, color: acc.color) } }
        }
        return (daily ?? []).map { DailyBar(date: $0.date, used: $0.used, label: "", color: Theme.accent) }
    }
}

/// 사용량 화면: 7일 동안 주간 사용률(계정별 선, 한 계정이면 면도)
struct WeeklyUsageChart: View {
    let series: [UsageSeries]

    var body: some View {
        Chart {
            ForEach(series) { s in
                ForEach(s.points) { p in
                    if series.count == 1 {
                        AreaMark(x: .value("시각", p.time), y: .value("주간", p.week))
                            .foregroundStyle(LinearGradient(colors: [s.color.opacity(0.35), s.color.opacity(0.03)], startPoint: .top, endPoint: .bottom))
                            .interpolationMethod(.stepEnd)
                    }
                    LineMark(x: .value("시각", p.time), y: .value("주간", p.week), series: .value("계정", s.label))
                        .foregroundStyle(s.color)
                        .lineStyle(StrokeStyle(lineWidth: 2))
                        .interpolationMethod(.stepEnd)
                    if s.points.count < 3 {
                        PointMark(x: .value("시각", p.time), y: .value("주간", p.week)).foregroundStyle(s.color).symbolSize(18)
                    }
                }
            }
        }
        .chartXScale(domain: Date().addingTimeInterval(-7 * 86400)...Date())
        .chartYScale(domain: 0...100)
        .chartYAxis {
            AxisMarks(position: .leading, values: [0, 25, 50, 75, 100]) { v in
                AxisGridLine().foregroundStyle(Theme.border)
                AxisValueLabel { Text("\(v.as(Int.self) ?? 0)%").font(.system(size: 10)).foregroundColor(Theme.muted) }
            }
        }
        .chartXAxis {
            AxisMarks(values: .stride(by: .day)) { v in
                AxisGridLine().foregroundStyle(Theme.border.opacity(0.5))
                AxisValueLabel {
                    if let d = v.as(Date.self) { Text(UsageFormat.weekdayName(d)).font(.system(size: 10)).foregroundColor(Theme.muted) }
                }
            }
        }
        .frame(height: 170)
        .accessibilityIdentifier("weeklyChart")
    }
}

/// 범례: ● 개인 ● 회사
struct ChartLegend: View {
    let series: [UsageSeries]
    var body: some View {
        HStack(spacing: 14) {
            ForEach(series) { s in
                HStack(spacing: 5) {
                    Circle().fill(s.color).frame(width: 8, height: 8)
                    Text(s.label).font(.system(size: Typo.caption + 1)).foregroundColor(Theme.muted)
                }
            }
        }
    }
}

/// 날짜별 하루 사용량 막대(계정이 여럿이면 나란히). compact 면 서랍 카드용(축 없이 작게)
struct DailyUsageChart: View {
    let bars: [DailyBar]
    var compact = false

    var body: some View {
        let multi = Set(bars.map(\.label)).count > 1
        Chart(bars) { d in
            BarMark(x: .value("날짜", d.date), y: .value("사용", d.used))
                .foregroundStyle(Calendar.current.isDateInToday(d.day) ? d.color : d.color.opacity(0.55))
                .cornerRadius(compact ? 1.5 : 3)
                .position(by: .value("계정", multi ? d.label : String(localized: "하나", comment: "그래프 묶음 이름(계정이 하나일 때, 접근성 이름에 들어감)")))
        }
        .chartXAxis {
            if compact {
                AxisMarks { _ in }
            } else {
                AxisMarks { v in
                    AxisValueLabel {
                        if let s = v.as(String.self), let d = UsageFormat.dayFormatter.date(from: s) {
                            Text(UsageFormat.weekdayName(d)).font(.system(size: 11)).foregroundColor(Theme.muted)
                        }
                    }
                }
            }
        }
        .chartYAxis {
            if compact {
                AxisMarks { _ in }
            } else {
                AxisMarks(position: .leading) { v in
                    AxisGridLine().foregroundStyle(Theme.border)
                    AxisValueLabel { Text("\(v.as(Double.self).map { String(format: "%.0f", $0) } ?? "")").font(.system(size: 10)).foregroundColor(Theme.muted) }
                }
            }
        }
        .frame(height: compact ? 28 : 120)
        .accessibilityIdentifier(compact ? "dailyMiniChart" : "dailyChart")
    }
}

/// 서랍 아래 작은 카드: 계정별 이번 주 사용률 막대 · 초기화 시각(회사는 'N시간 전 기준'). 누르면 사용량 화면.
/// 모델별 주간 한도(예: Fable)가 있는 계정은 막대 아래에 'Fable 74%' 가 붙는다
struct UsageMiniCard: View {
    let usage: UsageInfo?
    let onOpen: () -> Void
    /// 계정 이름 칸 폭: 가장 긴 이름에 맞춰 막대가 줄마다 같은 곳에서 시작(영어 'Personal' 이 잘리던 것, 12-08)
    @State private var labelW: CGFloat = 52

    private struct Cell: Identifiable {
        let label: String; let color: Color; let percent: Double?; let note: String?
        let model: UsageInfo.Limit?
        var id: String { label }
    }
    private var cells: [Cell] {
        if let a = usage?.accounts, !a.isEmpty {
            return a.map { Cell(label: $0.label, color: $0.color, percent: $0.weekLimit?.percent,
                                note: $0.staleText ?? UsageFormat.reset($0.weekLimit?.resetsAt), model: $0.modelWeekLimit) }
        }
        return [Cell(label: String(localized: "이번 주"), color: Theme.accent, percent: usage?.weekLimit?.percent,
                     note: UsageFormat.reset(usage?.weekLimit?.resetsAt), model: usage?.modelWeekLimit)]
    }

    var body: some View {
        let cells = cells
        // 계정마다 한 줄: 이름 · 막대 · %, 그 아래 모델별 한도와 초기화 때(12-08 디자인 C안, 고리 대신 막대)
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 9) {
                Text("이번 주 사용량").font(.system(size: Typo.caption, weight: .semibold)).foregroundColor(Theme.text)
                ForEach(cells) { c in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 10) {
                            Text(c.label)
                                .font(.system(size: Typo.caption))
                                .foregroundColor(Theme.text)
                                .lineLimit(1)
                                .fixedSize()
                                .background(GeometryReader { g in
                                    Color.clear.preference(key: MiniLabelWidthKey.self, value: g.size.width)
                                })
                                .frame(width: labelW, alignment: .leading)
                            MiniBar(percent: c.percent, color: c.color)
                            Text(c.percent.map { "\(Int($0.rounded()))%" } ?? "–")
                                .font(.system(size: Typo.caption, weight: .semibold).monospacedDigit())
                                .foregroundColor((c.percent ?? 0) >= 90 ? Theme.red : Theme.text)
                                .frame(minWidth: 34, alignment: .trailing)
                        }
                        if c.model != nil || c.note != nil {
                            let m = c.model
                            (Text(m.map { "\($0.weekModel ?? "") \(Int($0.percent.rounded()))%" } ?? "")
                                .foregroundColor((m?.percent ?? 0) >= 90 ? Theme.red : UsageInfo.modelColor)
                             + Text(m != nil && c.note != nil ? " · " : "").foregroundColor(Theme.muted)
                             + Text(c.note ?? "").foregroundColor(Theme.muted))
                                .font(.system(size: Typo.caption - 1))
                                .lineLimit(1)
                                .padding(.leading, labelW + 10)
                        }
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.border))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onPreferenceChange(MiniLabelWidthKey.self) { w in
            let v = min(max(w, 28), 140)
            if abs(v - labelW) >= 1 { labelW = v }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("usageMiniCard")
    }
}

/// 서랍 사용량 카드의 가는 막대. 90% 넘으면 빨강
private struct MiniBar: View {
    let percent: Double?
    let color: Color
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.surfaceHigh)
                Capsule()
                    .fill((percent ?? 0) >= 90 ? Theme.red : color)
                    .frame(width: g.size.width * CGFloat(min(max(percent ?? 0, 0), 100)) / 100)
            }
        }
        .frame(height: 6)
    }
}

/// 서랍 사용량 카드의 가장 긴 계정 이름 폭
private struct MiniLabelWidthKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
