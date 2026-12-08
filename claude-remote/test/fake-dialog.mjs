// 시험용 가짜 Claude Code 확인 창(모델을 부르지 않음). tmux 칸에서 이름이 버전 번호 꼴인 node(예: 9.9.9)로 띄운다(연결부가 Claude Code 로 여김).
//   node fake-dialog.mjs <폴더>
// <폴더>/show 에 창 종류를 쓰면 그 창을 그린다.
//   nav: 아티팩트 지우기 확인('❯ No' / '  Yes', 번호 없음. 실제 Claude Code 에서는 승인 훅으로 온다)
//   num: 명령 승인('❯ 1. Yes' / '2. Yes, and don't ask again …' / '3. No')
// 창에서 받은 키는 <폴더>/keys.txt 에 한 줄씩(Down·Up·Enter·Esc·글자), 고른 답은 <폴더>/answer.txt 에(고른 줄 글 또는 cancel) 적고
// 입력 화면으로 돌아간다. 연결부 시험 claude-remote/test/card-resend.test.mjs 가 쓴다. 작성: 서문교
import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

const dir = process.argv[2];
const LINE = "─".repeat(60);
let dlg = null;   // { kind, items, cursor }
const idle = ["⏺ 답", "", LINE, "❯ ", LINE, "  ⏵⏵ auto mode on (shift+tab to cycle)"];
const draw = () => {
  const mark = (i) => (i === dlg.cursor ? " ❯ " : "   ");
  const rows = !dlg ? idle : dlg.kind === "nav"
    ? ['⏺ Artifact(delete "시험" · https://claude.ai/artifact/abc)', "  ⎿  Waiting…", "", LINE, ' Permanently delete "시험"?', "",
      ...dlg.items.map((it, i) => `${mark(i)}${it}`), "", " Tab to amend · Esc to cancel"]
    : ["⏺ Bash(touch /tmp/x)", "  ⎿  Waiting…", "", LINE, " Bash command", "", "   touch /tmp/x", "   Create file", "", " Do you want to proceed?",
      ...dlg.items.map((it, i) => `${mark(i)}${i + 1}. ${it}`), "", " Esc to cancel · Tab to amend · ctrl+e to explain"];
  process.stdout.write(`\x1b[H\x1b[2J${rows.join("\r\n")}`);
};
const answer = (a) => {
  writeFileSync(`${dir}/answer.txt`, a);
  dlg = null;
  draw();
};
process.stdin.setRawMode(true);
process.stdin.on("data", (d) => {
  const s = String(d);
  const name = s === "\x1b" ? "Esc" : /^\x1b[[O]B$/.test(s) ? "Down" : /^\x1b[[O]A$/.test(s) ? "Up" : s === "\r" ? "Enter" : s;
  if (!dlg) return;
  appendFileSync(`${dir}/keys.txt`, `${name}\n`);
  if (name === "Esc") return answer("cancel");
  if (name === "Down") dlg.cursor = Math.min(dlg.items.length - 1, dlg.cursor + 1);
  else if (name === "Up") dlg.cursor = Math.max(0, dlg.cursor - 1);
  else if (name === "Enter") return answer(dlg.items[dlg.cursor]);
  else if (dlg.kind === "num" && /^[1-9]$/.test(name) && Number(name) <= dlg.items.length) return answer(dlg.items[Number(name) - 1]);
  draw();
});
setInterval(() => {
  const f = `${dir}/show`;
  if (!existsSync(f)) return;
  const kind = readFileSync(f, "utf8").trim();
  unlinkSync(f);
  dlg = kind === "num"
    ? { kind, items: ["Yes", "Yes, and don't ask again for touch commands in /tmp", "No"], cursor: 0 }
    : { kind: "nav", items: ["No", "Yes"], cursor: 0 };
  draw();
}, 100);
draw();
