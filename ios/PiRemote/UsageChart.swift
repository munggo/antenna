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

    /// 막대 안에 넣는 짧은 리셋 때: 'Thu 15:00'(12-09 사용자: 리셋 요일·시간을 막대 안에, 요일은 영어 줄임말로)
    static func shortReset(_ iso: String?) -> String? {
        guard let iso, let d = UsageSheet.parseDate(iso) else { return nil }
        let c = Calendar.current.dateComponents([.weekday, .hour, .minute], from: d)
        let day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][((c.weekday ?? 1) - 1 + 7) % 7]
        return String(format: "%@ %02d:%02d", day, c.hour ?? 0, c.minute ?? 0)
    }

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

/// 이번 주 사용량을 계정마다 하나씩(서랍·사이드바의 막대가 씀). 자세한 것(모델별·초기화 때)은 detail 로(읽어 주는 글·맥 마우스 올림 글)
enum UsageSummary {
    struct Item { let label: String; let week: Double?; let model: Double?; let modelName: String?; let note: String?; var reset: String? = nil }

    /// 계정마다 하나(개인·추가 개인·회사). 아직 값이 없는 계정도 넣어 빈 막대로 보인다(12-08 사용자 '3개')
    static func items(_ usage: UsageInfo?) -> [Item] {
        guard let u = usage else { return [] }
        if let a = u.accounts, !a.isEmpty {
            return a.map {
                Item(label: $0.label, week: $0.weekLimit?.percent,
                     model: $0.modelWeekLimit?.percent, modelName: $0.modelWeekLimit?.weekModel,
                     note: $0.staleText ?? UsageFormat.reset($0.weekLimit?.resetsAt), reset: UsageFormat.shortReset($0.weekLimit?.resetsAt))
            }
        }
        guard let w = u.weekLimit else { return [] }
        return [Item(label: String(localized: "이번 주"), week: w.percent, model: u.modelWeekLimit?.percent,
                     modelName: u.modelWeekLimit?.weekModel, note: UsageFormat.reset(w.resetsAt), reset: UsageFormat.shortReset(w.resetsAt))]
    }

    static func pct(_ v: Double?) -> String { v.map { "\(Int($0.rounded()))%" } ?? "–" }

    /// 자세히(맥은 마우스를 올렸을 때, 폰은 읽어 주기): 계정마다 '개인 43% · Fable 74% · 5일 뒤 초기화'
    static func detail(_ items: [Item], separator: String = "\n") -> String {
        items.map { it in
            var s = "\(it.label) \(pct(it.week))"
            if let m = it.model { s += " · \(it.modelName ?? "") \(pct(m))" }
            if let n = it.note { s += " · \(n)" }
            return s
        }.joined(separator: separator)
    }
}

/// 서랍(폰)·사이드바(맥) 맨 아래 이번 주 사용량(12-08 사용자: 한 줄 글은 작아 안 보임 → 계정마다 가로 막대 하나).
/// 12-09 사용자: 막대 하나에 전체를 연한 클레이로 채우고, Fable 은 막대 안쪽 아래의 가는 진한 주황 선. 막대 안 오른쪽에 리셋 요일·시간,
/// 오른쪽에 전체 % 만(Fable % 는 숫자로 쓰지 않음). 자세한 값은 읽어 주는 글과 맥의 마우스 올림 글에 있고, 누르면 자세한 사용량 화면
struct UsageBars: View {
    let items: [UsageSummary.Item]
    let onTap: () -> Void

    private static let allColor = Theme.usageAll
    private static let modelColor = Theme.usageModel   // Fable 은 막대 안 가는 선: 전체보다 조금 진한 주황
    /// 모델별 한도 이름(범례): 가진 계정의 것 하나(없으면 범례에서 뺌)
    private var modelName: String? { items.lazy.compactMap { $0.model == nil ? nil : ($0.modelName ?? "") }.first }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 10) {
                    Text("이번 주 사용량")
                        .font(.system(size: Typo.caption + 1, weight: .semibold))
                        .foregroundColor(Theme.muted)
                    Spacer(minLength: 4)
                    // 모델 먼저, 전체는 오른쪽 끝(12-09 사용자: 줄 끝 % 가 전체라 그 위에 '전체'가 오게)
                    if let m = modelName { legend(m.isEmpty ? String(localized: "모델") : m, Self.modelColor, line: true) }
                    legend(String(localized: "전체"), Self.allColor, line: false)
                }
                ForEach(Array(items.enumerated()), id: \.offset) { _, it in row(it) }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: String(localized: "사용량") + ", " + UsageSummary.detail(items, separator: ", ")))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("drawerUsage")
    }

    /// 범례: 전체는 둥근 칸(막대 채움), 모델별 한도는 선(막대 안 선)
    private func legend(_ text: String, _ color: Color, line: Bool) -> some View {
        HStack(spacing: 4) {
            Capsule().fill(color).frame(width: 12, height: line ? 2.5 : 7)
            Text(verbatim: text).font(.system(size: Typo.caption)).foregroundColor(Theme.muted)
        }
    }

    private func row(_ it: UsageSummary.Item) -> some View {
        HStack(spacing: 10) {
            Text(verbatim: it.label)
                .font(.system(size: Typo.caption + 1))
                .foregroundColor(it.week == nil ? Theme.muted : Theme.text)
                .lineLimit(1)
                .frame(width: 58, alignment: .leading)
            bar(it)
            number(it.week)
        }
    }

    /// 전체 사용량 숫자(Fable 숫자는 빼고, 12-09 사용자). 값이 없으면 흐린 '–'. 많이 써도 강조하지 않고 같은 모양(12-09 사용자)
    /// 숫자는 크게, '%' 는 작게(숫자가 먼저 읽히게)
    private func number(_ v: Double?) -> some View {
        Group {
            if let v {
                (Text(verbatim: "\(Int(v.rounded()))").font(.system(size: Typo.caption + 1, weight: .semibold).monospacedDigit())
                 + Text(verbatim: "%").font(.system(size: Typo.caption - 2, weight: .medium)))
                    .foregroundColor(Theme.accent)   // 숫자는 읽히게 진한 클레이
            } else {
                Text(verbatim: "–").font(.system(size: Typo.caption + 1)).foregroundColor(Theme.muted)
            }
        }
        .lineLimit(1)
        .fixedSize()
        .frame(minWidth: 36, alignment: .trailing)
    }

    /// 둥근 빈 막대(바탕) 안에 전체 사용량을 연한 색으로 채우고, Fable 은 막대 안쪽 아래에 가는 선(길이가 Fable %)으로 그린다(12-09 사용자).
    /// 막대 안 오른쪽에 리셋 요일·시간. 값이 없는 계정은 막대를 흐리게
    private func bar(_ it: UsageSummary.Item) -> some View {
        GeometryReader { g in
            let w = g.size.width, h = g.size.height
            let ratio = { (v: Double?) in max(0, min(1, (v ?? 0) / 100)) }
            let allW = ratio(it.week) * w
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.surfaceHigh)
                // 채운 부분은 왼쪽만 둥글게(막대 모양을 따름). 끝까지 둥글게 하면 작은 값이 동그라미처럼 보였다
                Rectangle().fill(Self.allColor).frame(width: allW)
                // 리셋 요일·시간: 채운 부분 위는 조금 진한 글, 빈 칸 위는 흐린 글로 나눠 그림
                if let r = it.reset {
                    let label = Text(verbatim: r)
                        .font(.system(size: Typo.caption - 4, weight: .medium).monospacedDigit())
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.trailing, h / 2 + 1)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                        .offset(y: it.model == nil ? 0 : -1)
                    label.foregroundColor(Theme.muted)
                    label.foregroundColor(Theme.text.opacity(0.6))   // 연한 막대 위는 조금 진한 글(검정은 튀어서, 12-09 사용자)
                        .mask(alignment: .leading) { Rectangle().frame(width: allW) }
                }
                // Fable: 막대 맨 아래 가장자리의 띠(막대 모양대로 잘려 막대의 일부로 보이게)
                if let m = it.model, m > 0 {
                    Rectangle().fill(Self.modelColor)
                        .frame(width: ratio(m) * w, height: 2.5)
                        .frame(maxHeight: .infinity, alignment: .bottom)
                }
            }
            .clipShape(Capsule())
            .opacity(it.week == nil ? 0.6 : 1)
        }
        .frame(height: 12)   // 계정 이름 글자보다 살짝 얇게(12-09 사용자)
    }
}
