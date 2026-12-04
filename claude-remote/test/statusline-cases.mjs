// 상태 줄 도우미(statusline.mjs)와 그 설치(install.sh 의 statusLine) 시험.
// 임시 폴더만 쓴다(가짜 홈. 이 맥의 ~/.claude·공유 사용량 파일은 건드리지 않는다)
// 실행: node claude-remote/test/statusline-cases.mjs
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "statusline.mjs");
const T = mkdtempSync(join(tmpdir(), "statusline-"));
const ACC = join(T, "claude-accounts.json");
const NEXT = join(T, "statusline-next.json");
const TRANSCRIPT = join(T, "t.jsonl");
writeFileSync(TRANSCRIPT, "{}\n");
let total = 0, fail = 0;
const ok = (cond, name) => { total++; if (!cond) { fail++; console.log(`실패: ${name}`); } };
const read = () => { try { return JSON.parse(readFileSync(ACC, "utf8")); } catch { return null; } };
// Claude Code 가 상태 줄에 넘기는 입력(사용률·초기화 시각만 필요한 만큼)
const input = (five, week, extra = {}) => JSON.stringify({
  transcript_path: TRANSCRIPT, model: { display_name: "Opus" },
  rate_limits: { five_hour: { used_percentage: five, resets_at: 2000000000 }, seven_day: { used_percentage: week, resets_at: 2000500000 } }, ...extra,
});
// 상태 줄을 부른 Claude Code 의 환경: 계정을 가르는 것만 주고 나머지는 지움
function run(stdin, env = {}) {
  const e = { PATH: process.env.PATH, HOME: join(T, "home"), PI_ACCOUNTS_CACHE: ACC, PI_STATUSLINE_NEXT: NEXT, ...env };
  return spawnSync(process.execPath, [SCRIPT], { input: stdin, env: e, encoding: "utf8", timeout: 10000 });
}
const at = (sec) => utimesSync(TRANSCRIPT, sec, sec);

// ① 기본 로그인(개인): 5시간·주간 사용률을 0~1 로, 초기화 시각(초)과 대화 기록이 바뀐 시각(ms)과 함께
at(1_760_000_000);
let r = run(input(12, 34));
let d = read();
ok(r.status === 0 && r.stdout === "", "원래 상태 줄이 없으면 아무것도 찍지 않는다");
ok(d?.anthropic?.["5h"]?.util === 0.12 && d.anthropic["7d"]?.util === 0.34, "개인 계정에 5시간·주간 사용률");
ok(d?.anthropic?.["5h"]?.reset === 2000000000 && d.anthropic["7d"]?.reset === 2000500000, "초기화 시각(초)");
ok(d?.anthropic?.["7d"]?.at === 1_760_000_000_000, "기록 시각은 대화 기록이 바뀐 때");

// ② 더 오래된 대화 기록의 값은 새 값을 덮지 않는다(쉬는 탭의 상태 줄이 다시 그려져도)
at(1_759_000_000);
run(input(99, 99));
ok(read()?.anthropic?.["7d"]?.util === 0.34, "옛 대화 기록의 값은 새 값을 덮지 않음");
// 더 최근이면 바뀐다
at(1_760_000_100);
run(input(15, 40));
ok(read()?.anthropic?.["7d"]?.util === 0.40 && read()?.anthropic?.["5h"]?.util === 0.15, "더 최근 값은 덮음");

// ③ 다른 것은 그대로: 다른 계정 값, 같은 계정의 다른 구분(Fable 한도 등)
d = read();
d["anthropic-work"] = { "7d": { util: 0.5, reset: 1, at: 1 } };
d.anthropic["7d:oi"] = { util: 1, reset: 2000500000, at: 5, hit: true };
writeFileSync(ACC, JSON.stringify(d));
at(1_760_000_200);
run(input(16, 41));
d = read();
ok(d["anthropic-work"]?.["7d"]?.util === 0.5 && d.anthropic["7d:oi"]?.hit === true && d.anthropic["7d"].util === 0.41, "다른 계정·다른 구분은 그대로");

// ④ 계정: 회사(토큰 + 표시), 추가 개인(설정 폴더 + 표시), 표시 없이 설정 폴더만 → 개인
at(1_760_000_300);
run(input(1, 2), { CLAUDE_CODE_OAUTH_TOKEN: "sk-test", PI_CLAUDE_ACCOUNT: "work" });
ok(read()?.["anthropic-work"]?.["7d"]?.util === 0.02, "회사 계정 탭은 회사 계정에");
run(input(3, 4), { CLAUDE_CONFIG_DIR: join(T, "home", ".claude-personal2"), PI_CLAUDE_ACCOUNT: "personal2" });
ok(read()?.["anthropic-personal2"]?.["7d"]?.util === 0.04, "추가 개인 탭은 추가 개인 계정에");
at(1_760_000_400);
run(input(5, 6), { CLAUDE_CONFIG_DIR: join(T, "other") });
ok(read()?.anthropic?.["7d"]?.util === 0.06, "표시 없이 설정 폴더만 따로 준 것은 개인");
ok(!readFileSync(ACC, "utf8").includes("sk-test"), "토큰 값은 어디에도 적지 않음");

// ⑤ 사용률이 없으면(구독이 아니거나 첫 응답 전) 적지 않음, 망가진 입력에도 멈추지 않음
rmSync(ACC);
r = run(JSON.stringify({ transcript_path: TRANSCRIPT, model: { display_name: "Opus" } }));
ok(r.status === 0 && !existsSync(ACC), "사용률이 없으면 적지 않음");
r = run("not json");
ok(r.status === 0 && r.stdout === "" && !existsSync(ACC), "망가진 입력에도 멈추지 않음");
r = run(input(1, 2, { transcript_path: join(T, "없는 기록.jsonl") }));
ok(r.status === 0 && !existsSync(ACC), "대화 기록이 아직 없으면 적지 않음");

// ⑥ 원래 상태 줄: 같은 입력을 받아 찍은 것을 그대로 보여 줌
const SEEN = join(T, "seen.json");
writeFileSync(NEXT, JSON.stringify({ type: "command", command: `cat > '${SEEN}'; printf 'mine \\033[32mline\\033[0m'` }));
at(1_760_000_500);
const stdin = input(7, 8);
r = run(stdin);
ok(r.status === 0 && r.stdout === "mine \u001b[32mline\u001b[0m", "원래 상태 줄의 출력을 그대로");
ok(readFileSync(SEEN, "utf8") === stdin, "원래 상태 줄은 같은 입력을 받음");
ok(read()?.anthropic?.["7d"]?.util === 0.08, "원래 상태 줄이 있어도 사용률은 적음");
rmSync(NEXT);

// ── 설치(install.sh): 가짜 홈의 ~/.claude/settings.json 의 statusLine ──
const INSTALL = join(HERE, "..", "install.sh");
function install(home, mode) {
  const args = [INSTALL, ...(mode ? [mode] : [])];
  return spawnSync("/bin/sh", args, { env: { PATH: process.env.PATH, HOME: home, PI_REMOTE_NODE: process.execPath }, encoding: "utf8", timeout: 30000 });
}
const settingsOf = (home) => JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
const ourCmd = (home) => `"${process.execPath}" "${home}/.claude/pi-remote/statusline.mjs"`;
const fresh = (name, settings) => {
  const home = join(T, name);
  mkdirSync(join(home, ".claude"), { recursive: true });
  if (settings) writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify(settings));
  return home;
};

// ⑦ 상태 줄이 없던 맥: 도우미만(원래 것 없음)
let home = fresh("h1", { model: "opus" });
r = install(home);
let s = settingsOf(home);
ok(r.status === 0, `설치 성공(${r.stderr.trim().slice(-200)})`);
ok(s.statusLine?.type === "command" && s.statusLine.command === ourCmd(home) && s.model === "opus", "상태 줄이 없으면 도우미를 넣음(다른 설정은 그대로)");
ok(!existsSync(join(home, ".claude", "pi-remote", "statusline-next.json")), "원래 상태 줄이 없으면 남겨 둘 것도 없음");
ok(existsSync(join(home, ".claude", "pi-remote", "statusline.mjs")), "도우미 파일을 둠");
r = install(home, "--remove");
ok(r.status === 0 && settingsOf(home).statusLine === undefined, "빼면 상태 줄도 뺌");

// ⑧ 상태 줄을 쓰던 맥: 원래 것을 남겨 두고 이어 부름 → 다시 설치해도 하나 → 빼면 원래대로
const mine = { type: "command", command: "echo 'my line'", padding: 2 };
home = fresh("h2", { statusLine: mine });
install(home);
s = settingsOf(home);
const nextFile = join(home, ".claude", "pi-remote", "statusline-next.json");
ok(s.statusLine?.command === ourCmd(home) && s.statusLine.padding === 2, "원래 상태 줄 대신 도우미(여백 설정은 그대로)");
ok(JSON.stringify(JSON.parse(readFileSync(nextFile, "utf8"))) === JSON.stringify(mine), "원래 상태 줄을 남겨 둠");
r = spawnSync(process.execPath, [join(home, ".claude", "pi-remote", "statusline.mjs")], { input: "{}", encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, PI_ACCOUNTS_CACHE: join(home, "acc.json") } });
ok(r.stdout === "my line\n", "설치한 도우미가 원래 상태 줄을 그대로 보여 줌");
install(home);
ok(settingsOf(home).statusLine?.command === ourCmd(home) && JSON.stringify(JSON.parse(readFileSync(nextFile, "utf8"))) === JSON.stringify(mine), "다시 설치해도 원래 상태 줄을 덮지 않음");
install(home, "--remove");
ok(JSON.stringify(settingsOf(home).statusLine) === JSON.stringify(mine) && !existsSync(nextFile), "빼면 원래 상태 줄로 되돌림");

// ⑨ 이미 사용량을 적는 상태 줄(공유 파일을 쓰는 스크립트): 건드리지 않음
home = fresh("h3");
const own = join(home, "my-statusline.py");
writeFileSync(own, "ACCOUNTS_FILE = 'claude-accounts.json'\nprint('x')\n");
const theirs = { type: "command", command: `python3 ${own}` };
writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ statusLine: theirs }));
r = install(home);
ok(JSON.stringify(settingsOf(home).statusLine) === JSON.stringify(theirs) && !existsSync(join(home, ".claude", "pi-remote", "statusline-next.json")), "이미 사용량을 적는 상태 줄은 그대로");
ok(/이미 사용량을 적어 그대로 둠/.test(r.stdout), "그대로 둔 것을 알림");
install(home, "--remove");
ok(JSON.stringify(settingsOf(home).statusLine) === JSON.stringify(theirs), "빼도 남의 상태 줄은 그대로");

rmSync(T, { recursive: true, force: true });
console.log(fail ? `${total}가지 가운데 ${fail}가지 실패` : `${total}가지 통과`);
process.exit(fail ? 1 : 0);
