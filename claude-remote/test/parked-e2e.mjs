// 대화가 뒤 작업으로 넘어감 실제 시험(12-02 ajust 탭: 질문 창이 떠 있을 때 맥에서 눌린 ctrl+b 로 대화가 뒤 작업으로 넘어갔고,
// 탭의 Claude Code 는 그 작업을 보여 주기만 해 훅이 연결부에 오지 않아 '답을 기다림'(보라)이 남고 그 뒤 답도 폰에 안 보였다).
// 사용자 결정 12-02: 넘어가면 보라를 지우고 폰에 탭으로 되돌릴지 묻는다.
// 키로 넘기는 상황은 시험 세션에서 재현되지 않아(질문 창·명령 중 모두. 명령 중에는 그 명령만 뒤 셸로 감), 실제 뒤 작업(claude --bg)을 만들고
// 시험 탭 대화 기록 끝에 그때와 같은 'continued-in' 줄을 붙인다. 그 뒤(알아채기·멈추기·끄기·다시 켜기)는 실제와 같다.
// 시험 tmux 세션(pipark)의 셸에서 Claude Code(Haiku, 수동 권한)를 켠다. 개인 계정을 조금 씀.
//  1) 넘어감 → 폰에 '되돌리기' 카드(보라) → 되돌리기: 뒤 작업을 멈추고 같은 대화·계정·모델로 탭에서 다시 켜고 이어 씀, 보라 없음
//  2) 다시 넘어감 → '그대로 두기': 보라가 지워지고 다시 묻지 않음
// 연결부는 설치본이 뜨므로 install.sh 뒤에 돌린다. 실행: node claude-remote/test/parked-e2e.mjs (포트 8796, 3분쯤)
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const require = createRequire(new URL("../../server/package.json", import.meta.url));
const WebSocket = require("ws");

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const { procAccount } = await import(`${REPO}/claude-remote/claude-account.mjs`);
const S = "pipark", PORT = 8796, TOKEN = "cc-park-token", DIR = "/tmp/cctest-park", ACCT = "/tmp/cctest-park-acct.json", HOOKS = "/tmp/cctest-park-hooks.json";
const BOUT = "/tmp/cctest-park-bridge.out";
const CLAUDE = `${process.env.HOME}/.local/bin/claude`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }); } catch { return ""; } };
const scr = () => tm("capture-pane", "-p", "-t", `${S}:1`);
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 500) => { for (let t = 0; t < ms; t += step) { const v = fn(); if (v) return v; await sleep(step); } return null; };
const fut = Math.floor(Date.now() / 1000) + 86400;
writeFileSync(ACCT, JSON.stringify({ anthropic: { "7d": { util: 0.5, reset: fut, at: Date.now() } } }));   // 95% 카드는 뜨지 않게

const proc = () => {
  const shell = tm("display", "-p", "-t", `${S}:1`, "#{pane_pid}").trim();
  let pids = [];
  try { pids = execFileSync("pgrep", ["-P", shell], { encoding: "utf8" }).split("\n").filter(Boolean); } catch {}
  for (const pid of pids) {
    const f = `${process.env.HOME}/.claude/sessions/${pid}.json`;
    if (!existsSync(f)) continue;
    try {
      const s = JSON.parse(readFileSync(f, "utf8"));
      const account = procAccount(execFileSync("ps", ["eww", "-o", "command=", "-p", pid], { encoding: "utf8" }));
      return { pid, account, sid: s.sessionId, parked: s.parkedJobId ?? "" };
    } catch {
      continue;
    }
  }
  return null;
};
const dump = (n = 14) => console.log(scr().split("\n").filter((l) => l.trim() && !/sk-ant/.test(l)).slice(-n).map((l) => "     | " + l.slice(0, 110)).join("\n"));
const convFile = (sid) => {
  const dir = `${process.env.HOME}/.claude/projects`;
  for (const d of execFileSync("ls", [dir], { encoding: "utf8" }).split("\n").filter(Boolean)) {
    const f = `${dir}/${d}/${sid}.jsonl`;
    if (existsSync(f)) return f;
  }
  return null;
};
const rows = (sid) => { const f = convFile(sid); return f ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } }) : []; };
const text = (r) => { const c = r?.message?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b?.text ?? "").join(" ") : ""; };
const answers = (sid, re) => rows(sid).filter((r) => r.type === "assistant" && re.test(text(r))).length;
const ask = async (t) => {
  tm("send-keys", "-t", `${S}:1`, "-l", t);
  await sleep(600);
  for (let k = 0; k < 4; k++) {
    tm("send-keys", "-t", `${S}:1`, "Enter");
    await sleep(1500);
    if (!scr().split("\n").filter((l) => l.trim()).slice(-6).join("\n").includes(t.slice(0, 30)) || /esc to interrupt/i.test(scr())) return;
  }
};
const trust = async () => {
  for (let i = 0; i < 40; i++) {
    const s = scr();
    if (/Yes, I trust this folder/.test(s)) { tm("send-keys", "-t", `${S}:1`, "Down"); await sleep(300); tm("send-keys", "-t", `${S}:1`, "Enter"); }
    if (/(⏸|⏵⏵) [a-z ]+ on/.test(s)) return true;
    await sleep(500);
  }
  return false;
};
const agents = () => { try { return JSON.parse(execFileSync(CLAUDE, ["agents", "--json"], { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "ignore"] })); } catch { return []; } };
const jobs = new Set();
const stopJob = (job) => { try { execFileSync(CLAUDE, ["stop", job], { stdio: "ignore", timeout: 30000 }); } catch {} };
/** 실제 뒤 작업을 만들고 그 답이 끝날 때까지 기다림 → {id, sessionId} */
const startBg = async (word) => {
  const before = new Set(agents().map((a) => a.id));
  try {
    execFileSync(CLAUDE, ["--bg", "--model", "haiku", "--setting-sources", "project,local", "--permission-mode", "manual", `Reply with exactly one word: ${word}`],
      { cwd: DIR, encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    console.log(`     | claude --bg 실패: ${String(e.stderr ?? e.message).slice(0, 200)}`);
  }
  const a = await waitFor(() => agents().find((x) => !before.has(x.id) && String(x.cwd ?? "").includes("cctest-park") && /^[0-9a-f-]{36}$/.test(String(x.sessionId ?? ""))), 30000, 1000);
  if (!a) return null;
  jobs.add(a.id);
  await waitFor(() => answers(a.sessionId, new RegExp(`\\b${word}\\b`, "i")) > 0, 60000, 1000);
  return a;
};
/** 그때 Claude Code 가 남긴 것과 같은 줄: 이 대화가 뒤 작업(to)으로 넘어감 */
const park = (sid, to) => appendFileSync(convFile(sid), `${JSON.stringify({ type: "continued-in", timestamp: new Date().toISOString(), sessionId: sid, continuedInSessionId: to })}\n`);

// ── 준비: 시험 폴더, 이 실행에만 쓰는 훅, 시험 브리지, 셸 탭 ──
execFileSync("sh", [`${REPO}/claude-remote/test/stop-test-feeds.sh`, S], { stdio: "ignore" });
tm("kill-session", "-t", S);
try { execFileSync("sh", ["-c", `lsof -ti tcp:${PORT} | xargs kill 2>/dev/null`]); } catch {}
rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
const NODE = process.execPath;
const H = { matcher: "", hooks: [{ type: "command", command: `"${NODE}" "${REPO}/claude-remote/pi-remote-hook.mjs"`, timeout: 5 }] };
writeFileSync(HOOKS, JSON.stringify({ hooks: Object.fromEntries(["SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop"].map((k) => [k, [H]])) }));
const bout = openSync(BOUT, "w");
const bridge = spawn(NODE, ["bridge.mjs"], {
  cwd: `${REPO}/server`,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, PI_REMOTE_TOKEN: TOKEN, PORT: String(PORT), PI_TMUX_SESSION: S,
    PI_REMOTE_SESSION_DIR: "/tmp/pipark-sessions", PI_REMOTE_PUSH_FILE: "/tmp/pipark-push.json", PI_REMOTE_PUSH_DRYRUN: "1" },
  stdio: ["ignore", bout, bout],
});
process.on("exit", () => {
  for (const j of jobs) stopJob(j);
  try { bridge.kill(); } catch {}
  try { execFileSync("sh", [`${REPO}/claude-remote/test/stop-test-feeds.sh`, S], { stdio: "ignore" }); } catch {}
  tm("kill-session", "-t", S);
});
tm("new-session", "-d", "-s", S, "-x", "160", "-y", "45", "-c", DIR);
tm("new-window", "-t", S, "-c", DIR, "-e", `PI_ACCOUNTS_CACHE=${ACCT}`, "-e", "PI_REMOTE_PARK_TICK_MS=2000");
await sleep(3000);
const ARGS = ["--model", "haiku", "--setting-sources", "project,local", "--settings", HOOKS, "--permission-mode", "manual"];
tm("send-keys", "-t", `${S}:1`, "C-u"); await sleep(300);
tm("send-keys", "-t", `${S}:1`, "-l", `claude ${ARGS.join(" ")}`); tm("send-keys", "-t", `${S}:1`, "Enter");
ok(await trust(), "셸에서 claude 켬");
const tabOpt = (k) => tm("show-options", "-w", "-v", "-t", `${S}:1`, k).trim();
let p = await waitFor(() => proc(), 20000);
ok(p?.account === "personal", `개인 계정으로 켜짐(${p?.account})`);
if (!p) { dump(); process.exit(1); }

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/?token=${TOKEN}&cols=120&rows=40`);
const ev = [];
ws.on("message", (d, bin) => { if (!bin) try { const m = JSON.parse(d.toString()); if (m.type === "chat") ev.push(m.d); } catch {} });
await new Promise((r) => ws.on("open", r));
ws.send(JSON.stringify({ type: "select-window", index: 1 }));
await waitFor(() => ev.find((e) => e.t === "snapshot"), 15000);
const since = () => { const n = ev.length; return () => ev.slice(n); };
const card = (list, re, ms) => waitFor(() => list().filter((e) => e.t === "question" && re.test(e.question?.id ?? "")).map((e) => e.question).at(-1), ms);
const pick = (q, i) => ws.send(JSON.stringify({ type: "question-answer", id: q.id, answers: [q.options[i].label], other: "" }));
const notice = (list, re, ms = 60000) => waitFor(() => list().find((e) => e.t === "notice" && re.test(e.text))?.text, ms);

await ask("Reply with exactly one word: pong");
ok(!!(await waitFor(() => answers(p.sid, /\bpong\b/i) > 0, 60000)), "대화 한 번(pong)");
await waitFor(() => !/esc to interrupt/i.test(scr()), 30000);

// 1) 넘어감 → 카드(보라) → 되돌리기
const bg = await startBg("bravo");
ok(!!bg && bg.id === bg.sessionId.slice(0, 8), `1) 뒤 작업을 만듦(${bg?.id}, 번호는 대화 번호 앞 8자)`);
if (!bg) process.exit(1);
let l = since();
park(p.sid, bg.sessionId);
let pc = await card(l, /^cc-p-/, 15000);
ok(!!pc && pc.options[0].label === "탭으로 되돌리기", "1) 넘어간 것을 알아채 폰에 되돌릴지 묻는 카드");
ok(tabOpt("@pi_status") === "asking", `1) 카드가 떠 있는 동안 탭은 '답을 기다림'(${tabOpt("@pi_status")})`);
if (!pc) { dump(); process.exit(1); }
l = since();
pick(pc, 0);
ok(!!(await notice(l, /이 탭으로 되돌렸어요/, 90000)), "1) 되돌림 알림");
ok(!agents().some((a) => a.id === bg.id && a.status !== "stopped" && a.state !== "stopped" && a.pid), "1) 뒤 작업은 멈춤");
const p2 = await waitFor(() => { const x = proc(); return x && x.pid !== p.pid && x.sid === bg.sessionId ? x : null; }, 20000);
ok(!!p2 && p2.account === "personal", `1) 넘어간 대화(${String(p2?.sid).slice(0, 8)})가 같은 계정으로 탭에서 다시 켜짐`);
ok(!!(await waitFor(() => /haiku/i.test(scr()), 10000)), "1) 켤 때 정한 모델(Haiku) 그대로");
await waitFor(() => /(⏸|⏵⏵) [a-z ]+ on/.test(scr()) && !/esc to interrupt/i.test(scr()), 20000);
const l2 = since();
await ask("What single word did you reply with last time? Reply with that one word only.");
ok(!!(await waitFor(() => l2().some((e) => e.t === "working" && e.value === false) && answers(bg.sessionId, /\bbravo\b/i) >= 2, 90000)),
  "1) 되돌린 대화를 이어 씀(앞 답을 앎)·폰에 끝남이 옴");
ok(tabOpt("@pi_status") !== "asking", `1) 보라가 남지 않음(${tabOpt("@pi_status") || "빈 값"})`);

// 2) 다시 넘어감 → '그대로 두기'
const bg2 = await startBg("charlie");
ok(!!bg2, "2) 뒤 작업을 하나 더 만듦");
if (bg2) {
  l = since();
  park(bg.sessionId, bg2.sessionId);
  pc = await card(l, /^cc-p-/, 15000);
  ok(!!pc, "2) 되돌릴지 묻는 카드");
  if (pc) {
    pick(pc, 1);
    await waitFor(() => l().some((e) => e.t === "question-done" && e.id === pc.id), 5000);
    await sleep(1500);
    ok(tabOpt("@pi_status") !== "asking", `2) 그대로 두기: 보라가 지워짐(${tabOpt("@pi_status") || "빈 값"})`);
    const l3 = since();
    await sleep(8000);
    ok(!l3().some((e) => e.t === "question" && /^cc-p-/.test(e.question?.id ?? "")), "2) 다시 묻지 않음");
    ok(proc()?.pid === p2?.pid, "2) 탭의 Claude Code 는 그대로");
  }
}
const hooksLog = `${process.env.HOME}/.cache/pi-remote/feed/${tm("display", "-p", "-t", `${S}:1`, "#{pane_id}").trim().replace(/\W/g, "")}.hooks.log`;
if (existsSync(hooksLog)) console.log(readFileSync(hooksLog, "utf8").split("\n").filter((x) => /뒤 작업|넘어감/.test(x)).slice(-8).map((x) => "     | " + x).join("\n"));
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
