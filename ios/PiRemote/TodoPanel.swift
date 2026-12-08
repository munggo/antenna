import SwiftUI

/// pi 의 할 일 목록 항목(todo_write)
struct TodoItem: Codable, Equatable, Hashable {
    let content: String
    let status: String          // pending | in_progress | completed
    let activeForm: String?
}

/// 입력창 위 할 일 칸: 접히면 '할 일 2/5 · 지금: …' 한 줄, 누르면 목록
struct TodoPanel: View {
    let todos: [TodoItem]
    @State private var open = false

    private var done: Int { todos.filter { $0.status == "completed" }.count }
    private var current: TodoItem? { todos.first { $0.status == "in_progress" } }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.easeOut(duration: 0.18)) { open.toggle() } } label: {
                HStack(spacing: 10) {
                    Text("할 일 \(done)/\(todos.count)")
                        .font(.system(size: Typo.row - 2, weight: .semibold))
                        .foregroundColor(Theme.text)
                        .fixedSize()
                    // 한 칸에 하나: 끝남 초록 · 하는 중 클레이 · 남음 옅게(12-08 디자인 C안)
                    HStack(spacing: 3) {
                        ForEach(Array(todos.enumerated()), id: \.offset) { _, t in
                            Capsule()
                                .fill(t.status == "completed" ? Theme.green : t.status == "in_progress" ? Theme.accent : Theme.surfaceHigh)
                                .frame(height: 4)
                        }
                    }
                    .frame(width: min(CGFloat(todos.count) * 20, 110))
                    .accessibilityHidden(true)
                    if let c = current {
                        Text(c.activeForm ?? c.content)
                            .font(.system(size: Typo.row - 2))
                            .foregroundColor(Theme.muted)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: open ? "chevron.down" : "chevron.up")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundColor(Theme.muted)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todoPanel")
            .accessibilityValue("\(done)/\(todos.count)")

            if open {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(todos.enumerated()), id: \.offset) { _, t in
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: t.status == "completed" ? "checkmark.circle.fill" : t.status == "in_progress" ? "circle.dashed" : "circle")
                                .font(.system(size: 14))
                                .foregroundColor(t.status == "pending" ? Theme.muted : t.status == "completed" ? Theme.green : Theme.accent)
                            Text(t.content)
                                .font(.system(size: Typo.row - 1, weight: t.status == "in_progress" ? .semibold : .regular))
                                .foregroundColor(t.status == "completed" ? Theme.muted : Theme.text)
                                .strikethrough(t.status == "completed", color: Theme.muted)
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 0)
                        }
                    }
                }
                .padding(.leading, 2)
                .accessibilityIdentifier("todoList")
            }
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 4)
    }
}
