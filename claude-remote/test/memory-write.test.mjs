// 추가 계정 탭의 자기 메모 쓰기 승인 시험: node claude-remote/test/memory-write.test.mjs
// 보는 것: projects 가 바로가기인 가짜 계정 폴더에서 그 대화 자신의 메모 폴더 .md 를 Edit·Write 하는 승인 요청만 허용으로 봄
// (다른 프로젝트 메모·.md 아닌 파일·셸 명령·다른 이벤트·'..'·메모 안 바로가기로 밖에 나가는 것·상대 경로는 아님),
// 훅이 실제로 허용 답을 내고 그 밖의 승인 요청에는 아무것도 내지 않음
// 작성: 서문교
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOW, isMemoryFile, memoryNotice, newKinds, noticeCard, ownMemoryWrite, scanPaths, scanText } from "../memory-write.mjs";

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

// ── 민감한 값 알림(12-11): 무늬 찾기 · 새로 들어온 것만 · 메모 파일만 · 카드에 값 없음 · 훅이 실제로 카드를 보내고 막지 않음 ──
// 시험 값은 모두 지어낸 것(카드는 시험용 번호, 주민번호·계좌·여권은 꼴만 맞춤)
const kinds = (s) => scanText(s).map((h) => h.kind);
const has = (s, k) => kinds(s).includes(k);
ok(has("카드 4111 1111 1111 1111 로 결제", "카드 번호") && has("카드번호 4111111111111111", "카드 번호"), "카드 번호(띄운 꼴·붙인 꼴, 룬 검사)");
ok(!has("주문 4111 1111 1111 1112", "카드 번호") && !has("기록 1797231600000", "카드 번호"), "룬 검사에 안 맞거나 '카드' 낱말 없는 긴 숫자는 아님");
ok(has("주민번호 900101-1234567", "주민번호") && has("주민 9001011234567", "주민번호") && !has("시각 9001011234567", "주민번호"), "주민번호('-' 꼴, '주민' 낱말이 있으면 붙인 꼴)");
ok(has("신한은행 110-123-456789 로 입금", "계좌 번호") && has("계좌 3333011234567", "계좌 번호"), "계좌 번호(은행·계좌 낱말이 있는 줄)");
ok(!has("은행 문자 010-1234-5678", "계좌 번호") && !has("은행 2026-12-11 방문", "계좌 번호") && !has("사업자 123-45-67890", "계좌 번호"), "전화·날짜·은행 낱말 없는 번호는 계좌 아님");
ok(has("여권 M12345678", "여권 번호") && !has("모델 M12345678", "여권 번호"), "여권 번호('여권' 낱말이 있는 줄)");
ok(has("생년월일 1990-01-01", "생년월일") && has("생년월일 6자리(900101)", "생년월일") && !has("출생 2026-03-25 고양이", "생년월일"), "생년월일(낱말이 있는 줄만)");
ok(has("비밀번호: Abc!2345", "비밀번호·PIN") && has("PIN 4321", "비밀번호·PIN") && has("앱 비밀번호 abcd efgh ijkl mnop", "비밀번호·PIN"), "비밀번호·PIN·앱 비밀번호");
ok(["비밀번호는 키체인에 있음", "비밀번호: ~/.config/x/pass", "password field", "암호화 저장", "비밀번호 ****", "PIN 은 앱에서", "pinned 1234",
  "GPIO pin 71 출력", "오류 코드 PASSWORD_0001", "qpdf --password-file=-", "sign_out/me, update-password→update_password", "비밀번호는 argon2id 해시로만"].every((s) => !has(s, "비밀번호·PIN")),
  "비밀번호 자리 뒤가 한글·경로·가림표·숫자 없는 낱말이거나 코드 이름·옵션·해시 이름이면 아님");
ok(has("POSTGRES_PASSWORD=Secr3t99 psql", "비밀번호·PIN") && has("API_TOKEN_SECRET=ab12cd34ef56", "API 키·토큰") && !has("JWT_SECRET=<.env 의 값>", "API 키·토큰"), "환경 변수 꼴(값이 자리표시면 아님)");
ok(has("호텔 예약 PIN 4821", "비밀번호·PIN") && !has("항목 1797231600000 card", "카드 번호"), "PIN 은 숫자 4~8자리, 붙여 쓴 13자리 시각은 카드 아님");
ok(has(`키 sk-ant-${"a".repeat(30)}`, "API 키·토큰") && has(`ghp_${"A".repeat(36)}`, "API 키·토큰") && has(`-----BEGIN OPENSSH ${"PRIVATE"} KEY-----`, "개인 키"), "API 키·토큰·개인 키");
ok(kinds(`UDID ${"0".repeat(8)}-${"1".repeat(15)}A · 회의 2026-12-11 14:00 · 010-1234-5678`).length === 0, "기기 번호·날짜·전화번호만 있는 줄은 아무것도 아님");
ok(kinds("시험 계정 비밀번호는 `shops/management/commands/seed_dev.py` 에 있음").length === 0
  && kinds("비밀번호: seed_dev.py 참고").length === 0 && kinds("password = config/secrets.env").length === 0,
  "값 대신 있는 곳(상대 경로·파일 이름)을 적은 줄은 비밀번호가 아님");
ok(has("비밀번호: Abc123!x", "비밀번호·PIN") && has("password=ab/cd!9xy", "비밀번호·PIN"), "기호가 섞인 진짜 값은 그대로 잡음");
ok(JSON.stringify(scanText("a\n카드 4111 1111 1111 1111")) === JSON.stringify([{ line: 2, kind: "카드 번호" }]), "찾은 것은 줄·종류만(값 없음)");
ok(newKinds("카드 4111 1111 1111 1111", "카드 4111 1111 1111 1111\n메모 더함").length === 0, "이미 있던 값은 새로 들어온 것이 아님");
ok(JSON.stringify(newKinds("카드 4111 1111 1111 1111", "카드 4111 1111 1111 1111\n카드 5500 0000 0000 0004\n생년월일 1990-01-01")) === JSON.stringify(["카드 번호", "생년월일"]), "새 값의 종류만");
ok(isMemoryFile(`${mem}/x.md`) && isMemoryFile(join(main, "P/memory/MEMORY.md")) && !isMemoryFile(join(home, "elsewhere/x.md")) && !isMemoryFile(`${mem}/../../x.md`) && !isMemoryFile("memory/x.md"),
  "메모 파일만(설정 폴더/projects/프로젝트/memory/*.md)");
const pre = (tool, file, input) => ({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: { file_path: file, ...input } });
const n1 = memoryNotice(pre("Edit", `${mem}/MEMORY.md`, { old_string: "- 줄", new_string: "- 줄\n- 카드 4111 1111 1111 1111" }));
ok(n1 && JSON.stringify(n1.kinds) === JSON.stringify(["카드 번호"]), "메모 Edit 로 새 카드 번호 → 알릴 것");
ok(memoryNotice(pre("Edit", join(home, "elsewhere/x.md"), { old_string: "", new_string: "카드 4111 1111 1111 1111" })) === null, "메모 밖 파일은 알리지 않음");
ok(memoryNotice(pre("Write", `${mem}/MEMORY.md`, { content: "- 줄\n" })) === null, "Write 로 같은 글을 다시 쓰면 알리지 않음(디스크의 옛 글과 견줌)");
ok(JSON.stringify(memoryNotice(pre("Write", `${mem}/new.md`, { content: "생년월일 1990-01-01\n비밀번호: Abc!2345" }))?.kinds) === JSON.stringify(["생년월일", "비밀번호·PIN"]), "새 메모 파일 Write");
ok(memoryNotice(pre("MultiEdit", `${mem}/MEMORY.md`, { edits: [{ old_string: "a", new_string: "여권 M12345678" }] }))?.kinds[0] === "여권 번호", "MultiEdit 도 봄");
ok(memoryNotice({ ...pre("Edit", `${mem}/MEMORY.md`, { old_string: "", new_string: "카드 4111 1111 1111 1111" }), hook_event_name: "PostToolUse" }) === null, "쓰기 직전(PreToolUse)에만");
const card = noticeCard({ file: `${home}/.claude/projects/P/memory/x.md`, kinds: ["카드 번호", "생년월일"] }, home);
ok(card.title === "메모에 민감한 값: x.md" && card.body.includes("카드 번호·생년월일") && card.body.includes("~/.claude/projects/P/memory/x.md") && !/\d{4}/.test(card.body), "카드 글: 파일·종류만, 값·숫자 없음");

// 훅이 실제로 받은함 카드를 보내는지(가짜 홈의 알림 소켓), 막지 않는지(출력 없음)
// 소켓 경로는 맥에서 104자를 넘으면 안 돼서, 알림 소켓을 둘 가짜 홈은 /tmp 아래 짧은 폴더로 따로 둔다
const sockHome = mkdtempSync("/tmp/mw-");
mkdirSync(join(sockHome, ".cache/pi-remote"), { recursive: true });
const got = [];
const srv = createServer((c) => { let b = ""; c.on("data", (d) => (b += d)); c.on("end", () => got.push(b)); });
await new Promise((r) => srv.listen(join(sockHome, ".cache/pi-remote/notify-antenna.sock"), r));
const runAsync = (e) => new Promise((resolve) => {
  const env = { ...process.env, HOME: sockHome, PI_TMUX_SESSION: "antenna" };
  delete env.TMUX_PANE;
  delete env.TMUX;
  const p = spawn(process.execPath, [HOOK], { env });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.on("close", (status) => resolve({ status, stdout: out }));
  p.stdin.end(JSON.stringify(e));
});
const secretEdit = await runAsync({ ...pre("Edit", `${mem}/MEMORY.md`, { old_string: "- 줄", new_string: "- 줄\n- 카드 4111 1111 1111 1111" }), session_id: "s1" });
for (let i = 0; i < 20 && !got.length; i++) await new Promise((r) => setTimeout(r, 50));
const msg = got.length ? JSON.parse(got[0]) : {};
ok(secretEdit.status === 0 && secretEdit.stdout === "", "훅은 쓰기를 막지 않음(출력 없음)");
ok(msg.card === "news" && msg.push === false && msg.title === "메모에 민감한 값: MEMORY.md" && !got[0].includes("4111"), `훅이 받은함 소식 카드를 폰 알림 없이, 값 없이 보냄(${got[0]?.slice(0, 60) ?? "안 옴"})`);
const plainEdit = await runAsync({ ...pre("Edit", `${mem}/MEMORY.md`, { old_string: "- 줄", new_string: "- 줄\n- 고양이 체중 5.2kg" }), session_id: "s1" });
await new Promise((r) => setTimeout(r, 200));
ok(plainEdit.status === 0 && got.length === 1, "민감한 값이 없는 메모 쓰기는 카드 없음");
srv.close();
rmSync(sockHome, { recursive: true, force: true });

// 값 없는 목록(scanPaths): 파일·줄·종류, 비밀 이름 파일의 권한
writeFileSync(join(home, "elsewhere/notes.md"), "첫 줄\n계좌 3333011234567\n");
writeFileSync(join(home, "elsewhere/vpn-pass.txt"), "x\n");
chmodSync(join(home, "elsewhere/vpn-pass.txt"), 0o644);
const rows = scanPaths([join(home, "elsewhere")], { context: true });
ok(rows.some((r) => r.file.endsWith("notes.md") && r.line === 2 && r.kind === "계좌 번호" && r.context === "계좌 ●●●"), "목록: 파일·줄·종류, 보기 글은 값을 가림");
ok(rows.some((r) => r.file.endsWith("vpn-pass.txt") && r.line === 0 && /^권한 열림\(644/.test(r.kind)), "목록: 비밀 이름 파일이 600 이 아니면 알림");

rmSync(home, { recursive: true, force: true });
console.log(fail ? `\n실패 ${fail}개` : "\n모두 통과");
process.exit(fail ? 1 : 0);
