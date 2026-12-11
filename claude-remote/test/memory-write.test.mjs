// 추가 계정 탭의 자기 메모 쓰기 승인 시험: node claude-remote/test/memory-write.test.mjs
// 보는 것: projects 가 바로가기인 가짜 계정 폴더에서 그 대화 자신의 메모 폴더 .md 를 Edit·Write 하는 승인 요청만 허용으로 봄
// (다른 프로젝트 메모·.md 아닌 파일·셸 명령·다른 이벤트·'..'·메모 안 바로가기로 밖에 나가는 것·상대 경로는 아님),
// 훅이 실제로 허용 답을 내고 그 밖의 승인 요청에는 아무것도 내지 않음
// 작성: 서문교
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOW, ownMemoryWrite } from "../memory-write.mjs";

let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };

// 가짜 홈: 메인 계정 .claude/projects/P/memory, 추가 계정 .claude-personal2/projects → .claude/projects (login-dir.mjs 와 같은 모양)
const home = mkdtempSync(join(tmpdir(), "memory-write-"));
const main = join(home, ".claude/projects");
const cfg2 = join(home, ".claude-personal2");
mkdirSync(join(main, "P/memory"), { recursive: true });
mkdirSync(join(main, "Q/memory"), { recursive: true });
mkdirSync(join(home, "elsewhere"));
mkdirSync(cfg2);
symlinkSync(main, join(cfg2, "projects"));
symlinkSync(join(home, "elsewhere"), join(main, "P/memory/link"));
writeFileSync(join(main, "P/memory/MEMORY.md"), "- 줄\n");
const transcript = join(cfg2, "projects/P/abc.jsonl");
const ev = (tool, file, extra = {}) => ({ hook_event_name: "PermissionRequest", transcript_path: transcript, tool_name: tool, tool_input: { file_path: file, content: "x" }, ...extra });
const mem = join(cfg2, "projects/P/memory");

ok(ownMemoryWrite(ev("Write", `${mem}/new-note.md`)), "새 메모 파일 Write 는 허용");
ok(ownMemoryWrite(ev("Edit", `${mem}/MEMORY.md`)), "메모 목록 Edit 는 허용");
ok(ownMemoryWrite(ev("Write", join(main, "P/memory/real-path.md"))), "바로가기를 푼 실제 경로로 와도 허용");
ok(ownMemoryWrite(ev("Write", `${mem}/sub/deeper.md`)), "메모 폴더 안 새 하위 폴더도 허용");
ok(!ownMemoryWrite(ev("Write", join(cfg2, "projects/Q/memory/x.md"))), "다른 프로젝트 메모는 아님");
ok(!ownMemoryWrite(ev("Write", `${mem}/script.sh`)), ".md 가 아니면 아님");
ok(!ownMemoryWrite(ev("Write", `${mem}/../../Q/memory/x.md`)), "'..' 로 메모 폴더 밖이면 아님");
ok(!ownMemoryWrite(ev("Write", `${mem}/link/escape.md`)), "메모 안 바로가기로 밖에 나가면 아님");
ok(!ownMemoryWrite(ev("Write", "memory/x.md")), "상대 경로는 아님");
ok(!ownMemoryWrite(ev("Bash", `${mem}/x.md`, { tool_input: { command: `echo x >> ${mem}/x.md` } })), "셸 명령은 아님");
ok(!ownMemoryWrite(ev("Write", `${mem}/x.md`, { hook_event_name: "PreToolUse" })), "승인 요청이 아니면 아님");
ok(!ownMemoryWrite(ev("Write", `${mem}/x.md`, { transcript_path: "" })), "대화 기록 경로가 없으면 아님");
ok(!ownMemoryWrite(null), "빈 입력은 아님");

// 훅이 실제로 내는 답(탭 밖에서 불린 것처럼 TMUX_PANE 없이, 가짜 홈으로)
const HOOK = join(dirname(fileURLToPath(import.meta.url)), "../pi-remote-hook.mjs");
const run = (e) => {
  const env = { ...process.env, HOME: home };
  delete env.TMUX_PANE;
  delete env.TMUX;
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(e), env, encoding: "utf8", timeout: 10_000 });
};
const yes = run({ ...ev("Write", `${mem}/hook.md`), session_id: "s1" });
ok(yes.status === 0 && yes.stdout === ALLOW, `훅이 자기 메모 쓰기에 허용 답을 냄(${yes.stdout.slice(0, 80)})`);
const no = run({ ...ev("Write", join(home, "elsewhere/x.md")), session_id: "s1" });
ok(no.status === 0 && no.stdout === "", "훅이 다른 파일 승인 요청에는 아무것도 내지 않음");
const bash = run({ ...ev("Bash", `${mem}/x.md`, { tool_input: { command: "ls" } }), session_id: "s1" });
ok(bash.status === 0 && bash.stdout === "", "훅이 셸 명령 승인 요청에는 아무것도 내지 않음");

rmSync(home, { recursive: true, force: true });
console.log(fail ? `\n실패 ${fail}개` : "\n모두 통과");
process.exit(fail ? 1 : 0);
