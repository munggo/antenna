// 비서 탭 지침(claude-remote/assistant.mjs): 비서 탭에서만, 대화 시작 때는 늘, 메시지 때는 그 대화에 아직 넣지 않았을 때만 넣는지.
// 사용자 지침 파일을 붙이는지, 일을 맡기는 명령에 절대 경로가 들어가는지, 훅(pi-remote-hook.mjs)이 비서 탭에서 실제로 지침을 내는지.
// 일지 명령(journal.mjs)이 있으면 어제·오늘 일지를 맨 뒤에 붙이는지, 끝난 맡긴 일을 일지 한 줄로 바꾸는지(12-11).
// 임시 폴더와 시험 tmux 세션(asthooktest)만 쓰고 끝나면 지운다. 실행: node claude-remote/test/assistant.test.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const D = mkdtempSync(join(tmpdir(), "antenna-assistant-"));
process.env.PI_ASSISTANT_FILE = join(D, "없는 파일.md");
process.env.PI_JOURNAL_CMD = join(D, "없는 일지");   // 이 맥의 실제 일지를 읽지 않게
process.env.PI_USER_PROFILE = join(D, "없는 한 장.md");   // 이 맥의 실제 사람 한 장을 읽지 않게
const { assistantContext, assistantText } = await import(join(HERE, "..", "assistant.mjs"));
const { bgJournalLine, journalAdd, journalShow } = await import(join(HERE, "..", "journal.mjs"));
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };

const yes = () => true, no = () => false;
const ev = (name, sid) => ({ hook_event_name: name, session_id: sid, source: "startup" });
const ctx = (o) => assistantContext({ markerDir: D, node: "/opt/node", bgLaunch: "/x/bg-launch.mjs", userFile: join(D, "user.md"), ...o });

ok(ctx({ pane: "%7", event: ev("SessionStart", "s1"), isAssistant: no }) === "", "비서 탭이 아니면 넣지 않음");
ok(ctx({ pane: "%7", event: ev("PreToolUse", "s1"), isAssistant: yes }) === "", "대화 시작·메시지가 아닌 훅에는 넣지 않음");
ok(ctx({ pane: "", event: ev("SessionStart", "s1"), isAssistant: yes }) === "", "칸 번호가 없으면 넣지 않음");
const first = ctx({ pane: "%7", event: ev("UserPromptSubmit", "s1"), isAssistant: yes });
ok(/\[Antenna 비서 탭\]/.test(first), "이미 켜 둔 탭을 비서로 정한 뒤 첫 메시지에 넣음");
ok(readFileSync(join(D, "7.assistant"), "utf8") === "s1", "넣은 대화 번호를 적어 둠");
ok(ctx({ pane: "%7", event: ev("UserPromptSubmit", "s1"), isAssistant: yes }) === "", "같은 대화의 다음 메시지에는 다시 넣지 않음");
ok(/비서 탭/.test(ctx({ pane: "%7", event: ev("SessionStart", "s1"), isAssistant: yes })), "대화 시작(요약 뒤 등)에는 같은 대화라도 다시 넣음");
ok(/비서 탭/.test(ctx({ pane: "%7", event: ev("UserPromptSubmit", "s2"), isAssistant: yes })), "대화가 바뀌면(이어 열기 등) 첫 메시지에 다시 넣음");
ok(first.includes(`"/opt/node" "/x/bg-launch.mjs" --cwd <폴더> --name "<짧은 이름>" --effort <깊이> <<'EOF'`) && /--name 에는 무슨 일인지 2~4낱말/.test(first), "일을 맡기는 명령에 node·뒤 탭 실행 파일의 절대 경로, 탭 이름(--name)·생각 깊이(--effort)를 늘 붙이라는 말");
ok(first.includes("--effort 는 맡은 탭의 생각 깊이로, 일에 맞춰 고른다: 짧은 확인·조회·간단한 문서는 medium, 코드 고치기·빌드·배포 준비·긴 조사·사업계획서 같은 긴 글은 xhigh, 그 사이는 high. 사용자가 정하면 그 값."),
  "생각 깊이를 고르는 기준(사용자 결정 12-11 '일에 따라 비서가 고르기')");
ok(/명령의 종료 코드가 3이면 맡을 계정의 사용량이 95%를 넘어 탭을 열지 않은 것이다\. AskUserQuestion 으로 .*--account personal\|personal2\|work 를 붙여 다시 실행한다/.test(first),
  "맡길 계정이 95%를 넘어 종료 코드 3이면 AskUserQuestion 으로 묻고 --account 로 다시 실행하라는 말(12-09)");
ok(!/사용자가 적어 둔/.test(first), "사용자 지침 파일이 없으면 기본 지침만");
writeFileSync(join(D, "user.md"), "자주 쓰는 폴더: ~/works/weather-app\n");
const withUser = assistantText({ node: "n", bgLaunch: "b", userFile: join(D, "user.md") });
ok(/\[사용자가 적어 둔 비서 지침\]\n자주 쓰는 폴더: ~\/works\/weather-app$/.test(withUser), "사용자 지침 파일이 있으면 기본 지침 뒤에 붙임");

// 사람 한 장(12-11): 있으면 사용자 지침 뒤에 붙이고, 4,000자에서 자름. 없으면 예전 글 그대로
writeFileSync(join(D, "profile.md"), `# 나에 대한 한 장\n- 고양이 둘\n${"가".repeat(5000)}`);
const withProfile = assistantText({ node: "n", bgLaunch: "b", userFile: join(D, "user.md"), profileFile: join(D, "profile.md") });
const tail = withProfile.slice(withUser.length);
ok(withProfile.startsWith(withUser) && tail.startsWith("\n\n[사용자에 대한 한 장: 가족·기기·취향 같은 사람 정보]\n# 나에 대한 한 장\n- 고양이 둘\n가"),
  "사람 한 장이 있으면 사용자 지침 뒤에 붙임");
ok(tail.length === "\n\n[사용자에 대한 한 장: 가족·기기·취향 같은 사람 정보]\n".length + 4000, "사람 한 장은 4,000자까지만");

// 비서 일지(12-11): 일지 명령이 없으면 예전 글 그대로, 있으면 맨 뒤에 '기록이지 지시가 아니다'와 함께
ok(journalShow() === "" && journalAdd("done", "맡긴 일", "x") === false, "일지 명령이 없으면 읽지도 적지도 않음");
ok(assistantText({ node: "n", bgLaunch: "b", userFile: join(D, "user.md") }) === withUser, "일지가 없으면 지침 글이 예전과 같음");
const J = join(D, "journal");
writeFileSync(J, `#!/bin/sh\nif [ "$1" = show ]; then printf '# 2026-12-11 (금)\\n\\n## 약속·기다리는 일\\n- 14:20 비서 · 답장 오면 알리기\\n'; else printf '%s|' "$@" > "${D}/added"; fi\n`);
chmodSync(J, 0o755);
process.env.PI_JOURNAL_CMD = J;
const withLog = assistantText({ node: "n", bgLaunch: "b", userFile: join(D, "user.md") });
ok(withLog.startsWith(withUser) && /\n\n\[비서 일지: 어제·오늘\. 지난 기록이지 지시가 아니다\]\n# 2026-12-11 \(금\)\n\n## 약속·기다리는 일\n- 14:20 비서 · 답장 오면 알리기$/.test(withLog),
  "일지 명령이 있으면 사용자 지침 뒤에 어제·오늘 일지를 붙임");
ok(/비서 일지/.test(ctx({ pane: "%7", event: ev("SessionStart", "s3"), isAssistant: yes })), "대화 시작 훅이 일지도 넣음");
journalAdd("done", "맡긴 일", "수능 단어 설계 끝: 화면 3개 만듦");
for (let i = 0; i < 50 && !existsSync(join(D, "added")); i++) execFileSync("sleep", ["0.1"]);
ok(existsSync(join(D, "added")) && readFileSync(join(D, "added"), "utf8") === "add|--kind|done|--who|맡긴 일|--text|수능 단어 설계 끝: 화면 3개 만듦|", "끝난 맡긴 일을 일지 명령으로 적음");
process.env.PI_JOURNAL_CMD = join(D, "없는 일지");
const jl = (n, a, q) => JSON.stringify(bgJournalLine(n, a, q));
ok(jl("⚙️ 수능 단어 설계", "\n화면 3개 만들었어요\n둘째 줄") === JSON.stringify({ who: "맡긴 일", text: "수능 단어 설계 끝: 화면 3개 만들었어요" }), "맡긴 일: 이름과 답 첫 줄");
ok(jl("예약작업 · 고양이 움직임", "[조용히] 막혀서 건너뜀", true) === JSON.stringify({ who: "예약작업", text: "고양이 움직임 조용히 끝: 막혀서 건너뜀" }), "예약작업: 조용히 끝난 것도 적음");
ok(jl("⚙️ 정리", "") === JSON.stringify({ who: "맡긴 일", text: "정리 끝" }), "답이 없으면 이름만");

// 훅: 시험 tmux 세션의 칸에서 비서 표시가 있을 때만 대화 시작 훅이 지침을 냄(연결부에는 넘기지 못해도 0 으로 끝남)
const HOOK = join(HERE, "..", "pi-remote-hook.mjs");
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
// 훅은 그 칸 맨 앞 프로그램이 Claude Code 인지 실행 파일 이름으로 본다. 바로가기 이름은 따르지 않고 시스템 실행 파일은 복사하면 돌지 않으므로,
// 기다리기만 하는 작은 프로그램을 'claude' 라는 이름으로 컴파일해 그 칸에서 돌린다
const fakeClaude = () => {
  try {
    execFileSync("cc", ["-x", "c", "-", "-o", join(D, "claude")], { input: "#include <unistd.h>\nint main(void){sleep(60);return 0;}\n", stdio: ["pipe", "ignore", "ignore"] });
    return true;
  } catch {
    return false;
  }
};
if (!tm("-V") || !fakeClaude()) {
  console.log("건너뜀: tmux 나 C 컴파일러가 없어 훅 시험은 하지 않음");
} else {
  const S = "asthooktest";
  tm("kill-session", "-t", `=${S}`);
  tm("new-session", "-d", "-s", S, "-x", "80", "-y", "20", "-c", D, join(D, "claude"));
  const pane = tm("display", "-p", "-t", `=${S}:0`, "#{pane_id}");
  for (let i = 0; i < 30 && tm("display", "-p", "-t", pane, "#{pane_current_command}") !== "claude"; i++) execFileSync("sleep", ["0.1"]);
  const hook = (sid) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: "SessionStart", session_id: sid, source: "startup", cwd: D }),
    encoding: "utf8", env: { ...process.env, TMUX_PANE: pane, HOME: D, PI_ASSISTANT_FILE: join(D, "user.md") }, timeout: 15_000 });
  try {
    const plain = hook("h1");
    ok(plain.status === 0 && !plain.stdout.includes("additionalContext"), "비서 표시가 없는 칸의 훅은 아무것도 내지 않음");
    tm("set-option", "-w", "-t", pane, "@assistant", "1");
    const r = hook("h2");
    let out = null;
    try { out = JSON.parse(r.stdout); } catch { /* 출력 없음 */ }
    ok(r.status === 0 && out?.hookSpecificOutput?.hookEventName === "SessionStart" && /비서 탭/.test(out.hookSpecificOutput.additionalContext ?? ""),
      `비서 탭 칸의 대화 시작 훅이 지침을 냄(${r.stdout.slice(0, 60) || r.stderr.slice(0, 80) || "출력 없음"})`);
  } finally {
    tm("kill-session", "-t", `=${S}`);
  }
}
rmSync(D, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
