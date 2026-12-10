// 계정 전환 중 '끄면 멈추는 작업' 창 실제 시험(12-01 koti 탭: 예약 작업 때문에 /exit 가 막혀 전환이 대화만 비운 채 멈췄고,
// 사용자가 직접 끄자 연결부도 같이 꺼져 바꾸려던 계정으로 켜지 않았다). 사용자 결정 12-01: 그 창이 뜨면 폰에 먼저 묻는다.
// 시험 tmux 세션(piexit)의 셸에서 Claude Code(Haiku)를 켜고 /loop 로 예약 작업을 건 뒤 앱처럼 계정을 고른다. 개인·추가 개인 계정을 조금씩 씀.
//  1) 대화(pong)와 예약 작업  2) 고르면 문서·비우기 뒤 끄기 창 → 폰 카드 → '바꾸지 않기': 그대로·지금 계정으로 고정·비운 대화가 문서를 읽음
//  3) 다시 고르고 '작업 멈추고 바꾸기': 추가 개인으로 켜고 멈춘 작업을 새 세션에 알림
//  4) 남은 전환(대화를 비운 뒤 멈춤)이 있는 채 맥에서 직접 끔: 연결부가 끝나지 않고 바꾸려던 계정으로 켜서 문서로 이어 감
//  5) 남은 전환이 있는 채 다시 전환: 새 문서 끝에 앞 문서를 덧붙임
//  2)에서는 카드가 떠 있는 동안 창 높이를 바꿔 끄기 창을 잘라 그린다(12-10 한 탭: 폰 카드 때문에 맥 탭이 낮아져 제목이 밀려나자
//     '맥에서 창을 닫음'으로 보고 전환을 버렸다). 잘린 창에서 폰 답이 먹는지도 본다
//  6) 맥에서 끄기 창을 닫음(Esc): 고른 계정은 그대로·남은 전환을 남김. 연결부를 끈 채 맥에서 Claude Code 를 끄면 훅이 연결부를 띄워
//     고른 계정으로 다시 켜고 문서와 그 뒤 대화 기록을 넘김
// 실행: node claude-remote/test/exit-work-e2e.mjs (포트 8797, 세션 piexit 를 만들고 끝나면 지움, 15분쯤)
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const require = createRequire(new URL("../../server/package.json", import.meta.url));
const WebSocket = require("ws");

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const { procAccount } = await import(`${REPO}/claude-remote/claude-account.mjs`);
const { exitWorkDialog, exitWorkShown, exitWorkClosed } = await import(`${REPO}/claude-remote/claude-feed.mjs`);
const S = "piexit", PORT = 8797, TOKEN = "cc-exit-token", DIR = "/tmp/cctest-exit", ACCT = "/tmp/cctest-exit-acct.json", HOOKS = "/tmp/cctest-exit-hooks.json";
const BOUT = "/tmp/cctest-exit-bridge.out";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }); } catch { return ""; } };
const scr = (w) => tm("capture-pane", "-p", "-t", `${S}:${w}`);
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 500) => { for (let t = 0; t < ms; t += step) { const v = fn(); if (v) return v; await sleep(step); } return null; };
const fut = Math.floor(Date.now() / 1000) + 86400;
writeFileSync(ACCT, JSON.stringify({ anthropic: { "7d": { util: 0.5, reset: fut, at: Date.now() } } }));   // 95% 카드는 뜨지 않게

const proc = (w) => {
  const shell = tm("display", "-p", "-t", `${S}:${w}`, "#{pane_pid}").trim();
  let pids = [];
  try { pids = execFileSync("pgrep", ["-P", shell], { encoding: "utf8" }).split("\n").filter(Boolean); } catch {}
  for (const pid of pids) {
    const f = `${process.env.HOME}/.claude/sessions/${pid}.json`;
    if (!existsSync(f)) continue;
    try {
      const sid = JSON.parse(readFileSync(f, "utf8")).sessionId;
      const account = procAccount(execFileSync("ps", ["eww", "-o", "command=", "-p", pid], { encoding: "utf8" }));
      return { pid, account, sid };
    } catch {
      continue;
    }
  }
  return null;
};
const dump = (w, n = 14) => console.log(scr(w).split("\n").filter((l) => l.trim() && !/sk-ant/.test(l)).slice(-n).map((l) => "     | " + l.slice(0, 110)).join("\n"));
const ask = async (w, t) => {
  tm("send-keys", "-t", `${S}:${w}`, "-l", t);
  await sleep(600);
  const head = t.slice(0, 30);
  for (let k = 0; k < 4; k++) {
    tm("send-keys", "-t", `${S}:${w}`, "Enter");
    await sleep(1500);
    const input = scr(w).split("\n").filter((l) => l.trim()).slice(-6).join("\n");
    if (!input.includes(head) || /esc to interrupt/i.test(scr(w))) return;
  }
};
const rows = (sid) => {
  const dir = `${process.env.HOME}/.claude/projects`;
  for (const d of execFileSync("ls", [dir], { encoding: "utf8" }).split("\n").filter(Boolean)) {
    const f = `${dir}/${d}/${sid}.jsonl`;
    if (existsSync(f)) return readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  }
  return [];
};
const text = (r) => { const c = r?.message?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b?.text ?? "").join(" ") : ""; };
const userSaid = (sid, part) => rows(sid).some((r) => r.type === "user" && text(r).includes(part));
const answeredAfter = (sid, question, word) => {
  const rs = rows(sid);
  const qi = rs.findIndex((r) => r.type === "user" && text(r).includes(question));
  return qi >= 0 && rs.slice(qi + 1).some((r) => r.type === "assistant" && new RegExp(word, "i").test(text(r)));
};
// 그 대화가 파일을 Read 도구로 읽었는지(답 글에 무엇을 적을지는 모델마다 달라 읽기로 확인)
const readFileIn = (sid, name) => rows(sid).some((r) => r.type === "assistant" && Array.isArray(r.message?.content) && r.message.content.some((b) => b?.type === "tool_use" && String(b.input?.file_path ?? "").endsWith(name)));
const settle = (w) => waitFor(() => !/esc to interrupt/i.test(scr(w)) && /(⏸|⏵⏵) [a-z ]+ on/.test(scr(w)), 120000, 1000);
const HANDOFF_DIR = `${DIR}/.work/handoff`;
const handoffs = () => (existsSync(HANDOFF_DIR) ? execFileSync("ls", [HANDOFF_DIR], { encoding: "utf8" }).split("\n").filter((f) => f.endsWith(".md")).map((f) => `${HANDOFF_DIR}/${f}`) : []);
const trust = async (w) => {
  for (let i = 0; i < 40; i++) {
    const s = scr(w);
    if (/Yes, I trust this folder/.test(s)) { tm("send-keys", "-t", `${S}:${w}`, "Down"); await sleep(300); tm("send-keys", "-t", `${S}:${w}`, "Enter"); }
    if (/(⏸|⏵⏵) [a-z ]+ on/.test(s)) return true;
    await sleep(500);
  }
  return false;
};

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
    PI_REMOTE_SESSION_DIR: "/tmp/piexit-sessions", PI_REMOTE_PUSH_FILE: "/tmp/piexit-push.json", PI_REMOTE_PUSH_DRYRUN: "1" },
  stdio: ["ignore", bout, bout],
});
// 도중에 멈춰도 시험 브리지·세션·연결부를 남기지 않음
process.on("exit", () => {
  try { bridge.kill(); } catch {}
  try { execFileSync("sh", [`${REPO}/claude-remote/test/stop-test-feeds.sh`, S], { stdio: "ignore" }); } catch {}
  tm("kill-session", "-t", S);
});
tm("new-session", "-d", "-s", S, "-x", "160", "-y", "45", "-c", DIR);
tm("new-window", "-t", S, "-c", DIR, "-e", `PI_ACCOUNTS_CACHE=${ACCT}`, "-e", "PI_REMOTE_ACCOUNT_TICK_SEC=3", "-e", "PI_REMOTE_SWITCH_IDLE_SEC=5");
await sleep(3000);
const ARGS = ["--model", "haiku", "--setting-sources", "project,local", "--settings", HOOKS, "--permission-mode", "manual"];
tm("send-keys", "-t", `${S}:1`, "C-u"); await sleep(300);
tm("send-keys", "-t", `${S}:1`, "-l", `claude ${ARGS.join(" ")}`); tm("send-keys", "-t", `${S}:1`, "Enter");
ok(await trust(1), "셸에서 claude 켬");
const PANE = tm("display", "-p", "-t", `${S}:1`, "#{pane_id}").trim().replace(/\W/g, "");
const FEED = `${process.env.HOME}/.cache/pi-remote/feed/${PANE}`;
const LEFT = `${FEED}.switch-left`;
const tabOpt = (k) => tm("show-options", "-w", "-v", "-t", `${S}:1`, k).trim();
let p = await waitFor(() => proc(1), 20000);   // 켜진 직후에는 세션 파일이 아직 없음
ok(p?.account === "personal", `개인 계정으로 켜짐(${p?.account})`);
if (!p) { dump(1); process.exit(1); }

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/?token=${TOKEN}&cols=120&rows=40`);
const ev = [];
ws.on("message", (d, bin) => { if (!bin) try { const m = JSON.parse(d.toString()); if (m.type === "chat") ev.push(m.d); } catch {} });
await new Promise((r) => ws.on("open", r));
ws.send(JSON.stringify({ type: "select-window", index: 1 }));
await waitFor(() => ev.find((e) => e.t === "snapshot"), 15000);
const since = () => { const n = ev.length; return () => ev.slice(n); };
const exitCard = (list, ms = 180000) => waitFor(() => list().filter((e) => e.t === "question" && /^cc-x-/.test(e.question?.id ?? "")).map((e) => e.question).at(-1), ms);
const pick = (q, i) => ws.send(JSON.stringify({ type: "question-answer", id: q.id, answers: [q.options[i].label], other: "" }));
const notice = (list, re, ms = 60000) => waitFor(() => list().find((e) => e.t === "notice" && re.test(e.text))?.text, ms);
// 창의 작업 줄: 'scheduled task · every 30 minutes · reply with …'. 모델이 '7,37 * * * *' 처럼 걸면 주기 칸이 그 표현이 됨
const TICK_RE = /scheduled task · .+ · reply with the single word tick/;
const userRe = (sid, re) => rows(sid).some((r) => r.type === "user" && re.test(text(r)));

// 1) 대화와 예약 작업
await ask(1, "Reply with exactly one word: pong");
ok(await waitFor(() => answeredAfter(p.sid, "Reply with exactly one word: pong", "pong"), 60000), "1) 대화 한 번(pong)");
await settle(1);
await ask(1, "/loop 30m reply with the single word tick");
const cron = await waitFor(() => rows(p.sid).some((r) => JSON.stringify(r).includes("CronCreate")) && !/esc to interrupt/i.test(scr(1)), 90000);
if (!cron) dump(1);
ok(cron, "1) /loop 로 예약 작업을 검(CronCreate)");
await settle(1);
ok(!/·\s*\d+\s+scheduled/i.test(scr(1).split("\n").slice(-3).join("\n")), "1) 예약 작업은 모드 줄에 보이지 않음(전환 전에 기다릴 수 없음)");

// 2) 추가 개인을 고름 → 문서·비우기 → /exit 에 끄기 창 → 폰 카드 → 바꾸지 않기
const ev2 = since();
ws.send(JSON.stringify({ type: "set-account", account: "personal2" }));
const q2 = await exitCard(ev2);
if (!q2) dump(1, 20);
ok(q2 && q2.question.startsWith("추가 개인 계정으로 바꾸려고 Claude Code 를 끄는데, 끄면 멈추는 작업이 있어요:") && new RegExp(`\\n- ${TICK_RE.source}\\n`).test(q2.question), `2) 끄기 창을 폰 카드로 물음(${q2?.question?.split("\n")[1]})`);
ok(q2 && q2.options.map((o) => o.label).join("|") === "작업 멈추고 바꾸기|바꾸지 않기", "2) 선택지: 작업 멈추고 바꾸기 · 바꾸지 않기");
ok(Boolean(exitWorkDialog(scr(1))) && proc(1)?.pid === p.pid, "2) 답할 때까지 맥 창은 그대로(Claude Code 도 그대로)");
const doc2 = handoffs()[0] ?? "";
ok(Boolean(doc2) && existsSync(LEFT) && JSON.parse(readFileSync(LEFT, "utf8")).docPath?.endsWith(doc2.split("/").pop()), "2) 대화를 비운 뒤 남은 전환 기록(문서 경로)");
await sleep(5000);
ok(Boolean(exitWorkDialog(scr(1))) && proc(1)?.pid === p.pid, "2) 5초 더 지나도 물러나지 않고 기다림");
// 폰 카드가 뜨면 폰 터미널이 줄어 맥 탭도 낮아짐: 폰 폭·여러 높이로 바꿔 가며 끄기 창을 잘라 그림(제목이 밀려나 기다리는 동안 깜빡임)
const size = (x, y) => tm("resize-window", "-t", `${S}:1`, "-x", String(x), "-y", String(y));
const hooksLog = () => { try { return readFileSync(`${FEED}.hooks.log`, "utf8"); } catch { return ""; } };
let clipped = 0;
for (const y of [8, 6, 10, 5, 8, 12, 6, 7]) {
  size(50, y);
  await sleep(1300);
  if (exitWorkShown(scr(1)) && !exitWorkDialog(scr(1))) clipped++;
}
ok(clipped >= 4, `2) (시험 준비) 제목이 밀려난 잘린 끄기 창(${clipped}번)`);
ok(proc(1)?.pid === p.pid && !ev2().some((e) => e.t === "question-done" && e.id === q2?.id) && !/끄기 창 답 mac-stay/.test(hooksLog()), "2) 창이 잘려 깜빡여도 '맥에서 닫음'으로 보지 않고 카드를 열어 둠");
ok(!ev2().some((e) => e.t === "question" && /^cc-s-/.test(e.question?.id ?? "")), "2) 그동안 같은 창을 일반 화면 카드로 또 띄우지 않음");
size(50, 6);
await sleep(1200);
ok(exitWorkShown(scr(1)) && !exitWorkDialog(scr(1)), "2) (시험 준비) 잘린 창인 채로 폰에서 답함");
pick(q2, 1);
ok(await waitFor(() => exitWorkClosed(scr(1)), 10000) && proc(1)?.pid === p.pid, "2) 잘린 창에서도 바꾸지 않기 → 창을 닫고 Claude Code 그대로");
size(160, 45);
ok(Boolean(await notice(ev2, /끄면 멈추는 작업이 있어 개인 계정을 그대로 써요\. 바꾸려면 앱에서 계정을 다시 고르세요\(인수인계 문서로 이어 감\)/)), "2) 폰에 안내(그대로, 문서로 이어 감)");
ok(tabOpt("@ai_account_pin") === "personal" && !existsSync(LEFT), `2) 지금 계정으로 고정(${tabOpt("@ai_account_pin")}), 남은 전환 지움`);
const sid2 = proc(1)?.sid;
ok(sid2 && sid2 !== p.sid && Boolean(await waitFor(() => userSaid(sid2, `[계정 전환 취소]`) && userSaid(sid2, `${doc2.split("/").pop()} 를 읽고`), 30000)), "2) 비운 대화에 문서를 읽고 이어 가라는 글");
await settle(1);
ok(await waitFor(() => readFileIn(sid2, doc2.split("/").pop()), 60000), "2) 비운 대화가 인수인계 문서를 읽음");
await sleep(8000);
ok(proc(1)?.pid === p.pid && proc(1)?.account === "personal" && !tabOpt("@ai_account_next"), "2) 그 뒤에도 다시 바꾸려 하지 않음");

// 3) 다시 고르고 '작업 멈추고 바꾸기'(바꾸지 않은 세션에 예약 작업이 남아 있어 다시 물음)
const ev3 = since();
const before3 = new Set(handoffs());
ws.send(JSON.stringify({ type: "set-account", account: "personal2" }));
const q3 = await exitCard(ev3);
ok(q3 && TICK_RE.test(q3.question), "3) 다시 고르면 다시 물음(예약 작업이 남아 있음)");
if (q3) pick(q3, 0);
const p3 = await waitFor(() => { const q = proc(1); return q && q.pid !== p.pid ? q : null; }, 120000);
ok(p3?.account === "personal2", `3) 멈추고 바꾸기 → 추가 개인으로 다시 켬(${p3?.account})`);
const doc3 = handoffs().find((f) => !before3.has(f)) ?? "";
ok(Boolean(p3) && Boolean(await waitFor(() => userRe(p3.sid, new RegExp(`작업을 멈췄습니다\\(${TICK_RE.source}\\)`)) && userSaid(p3.sid, `${doc3.split("/").pop()} 를 먼저 읽으세요`), 30000)), "3) 새 세션에 문서와 멈춘 작업을 알림");
ok(Boolean(await notice(ev3, /앱에서 고른 대로 추가 개인 계정으로 다시 켰어요\(인수인계 문서로 이어 감\)\. 끄면서 작업 1개를 멈췄어요/)), "3) 폰에 안내(멈춘 작업 1개)");
const d3 = doc3 ? readFileSync(doc3, "utf8") : "";
ok(/tick/i.test(d3) && /30/.test(d3), "3) 인수인계 문서에 예약 작업(30분마다 tick)이 적힘");
ok(!existsSync(LEFT), "3) 켰으니 남은 전환 없음");
await settle(1);

// 4) 남은 전환이 있는 채 맥에서 직접 끔(전환이 대화를 비운 뒤 멈춘 상황을 만듦): 바꾸려던 개인 계정으로 켜서 문서로 이어 감
// (떠나는 추가 개인 세션은 답하지 않아도 됨: 시험 쪽이 /exit 를 침. 그 계정이 한도에 걸려 있어도 돎)
const FAKE_DOC = `${DIR}/.work/handoff/fake-left.md`;
writeFileSync(FAKE_DOC, "# 인수인계\n\n- 앞 세션에서 사용자에게 답한 낱말은 walnut 이다.\n");
// 대화 기록 파일 경로(남은 전환의 '앞 대화'를 지금 대화로 두면 '문서 뒤에 이어진 대화' 글이 붙지 않음: 비운 직후 멈춘 상황과 같게)
const tfile = (sid) => {
  const dir = `${process.env.HOME}/.claude/projects`;
  for (const d of execFileSync("ls", [dir], { encoding: "utf8" }).split("\n").filter(Boolean)) if (existsSync(`${dir}/${d}/${sid}.jsonl`)) return `${dir}/${d}/${sid}.jsonl`;
  return "/tmp/none.jsonl";
};
const exitToPersonal = async (doc) => {
  const before = proc(1);
  if (/esc\s+to\s+cancel/i.test(scr(1).split("\n").filter((l) => l.trim()).slice(-3).join(" "))) { tm("send-keys", "-t", `${S}:1`, "Escape"); await sleep(800); }   // 한도 창 등
  tm("send-keys", "-t", `${S}:1`, "-l", "/exit");   // 입력창에 글이 있으면 연결부가 스스로 바꾸기 시작하지 않음
  await sleep(800);
  tm("set-option", "-w", "-t", `${S}:1`, "@ai_account_pin", "personal");
  writeFileSync(LEFT, JSON.stringify({ want: "personal", account: "personal2", args: ARGS, cwd: DIR, docPath: doc, transcript: before ? tfile(before.sid) : "/tmp/none.jsonl", reason: "앱에서 개인 계정을 골라", at: Date.now() }));
  tm("send-keys", "-t", `${S}:1`, "Enter");
  // 앞 세션이 예약 작업을 다시 걸었으면 끄기 창이 뜸 → 맥에서 직접 '끄고 멈추기'
  if (await waitFor(() => exitWorkShown(scr(1)), 6000)) tm("send-keys", "-t", `${S}:1`, "-l", "1");
  return { before, after: await waitFor(() => { const q = proc(1); return q && q.pid !== before?.pid ? q : null; }, 90000) };
};
const ev4 = since();
const { after: p4b } = await exitToPersonal(FAKE_DOC);
ok(p4b?.account === "personal", `4) 맥에서 끈 뒤 바꾸려던 개인 계정으로 켬(${p4b?.account})`);
ok(Boolean(p4b) && Boolean(await waitFor(() => userSaid(p4b.sid, "fake-left.md 를 먼저 읽으세요"), 30000)), "4) 새 세션에 남은 문서를 읽으라는 글");
ok(Boolean(await notice(ev4, /맥에서 끈 뒤 바꾸려던 개인 계정으로 다시 켰어요\(인수인계 문서로 이어 감\)/)), "4) 폰에 안내");
ok(!existsSync(LEFT) && readFileSync(`${FEED}.hooks.log`, "utf8").includes("남은 계정 전환: 맥에서 끈 뒤 personal 로 켬"), "4) 남은 전환을 지우고 기록에 남김");
if (p4b) {
  await settle(1);
  await ask(1, "According to the handoff document, what word did you answer before? Answer with that word only.");
  ok(await waitFor(() => answeredAfter(p4b.sid, "According to the handoff document", "walnut"), 60000), "4) 새 세션이 문서를 읽음(walnut)");
}
await settle(1);

// 5) 남은 전환이 있는 채 다시 바꿈(대화가 있음): 새 문서 끝에 앞 문서를 덧붙임
const EARLIER = `${DIR}/.work/handoff/fake-earlier.md`;
writeFileSync(EARLIER, "# 인수인계\n\n- 시험용 앞 문서\n");
writeFileSync(LEFT, JSON.stringify({ want: "personal", account: "personal2", args: ARGS, cwd: DIR, docPath: EARLIER, transcript: "/tmp/none.jsonl", reason: "시험", at: Date.now() }));
const ev5 = since();
const before5 = new Set(handoffs());
const p5 = proc(1);
ws.send(JSON.stringify({ type: "set-account", account: "personal2" }));
const q5 = await exitCard(ev5, 60000);
if (q5) pick(q5, 0);
const p5b = await waitFor(() => { const q = proc(1); return q && q.pid !== p5?.pid ? q : null; }, 180000);
ok(p5b?.account === "personal2", `5) 추가 개인으로 다시 켬(${p5b?.account}${q5 ? ", 끄기 창도 물음" : ""})`);
const doc5 = handoffs().find((f) => !before5.has(f));
ok(Boolean(doc5) && readFileSync(doc5, "utf8").includes(`## 앞 인수인계 문서(연결부가 덧붙임)\n\n계정 전환이 중간에 멈춰 이 대화를 한 번 비웠습니다. 그 전의 일은 ${EARLIER} 에 있으니`), "5) 새 문서 끝에 앞 문서를 덧붙임");
ok(!existsSync(LEFT), "5) 켰으니 남은 전환 없음");

// 6) 맥에서 끄기 창을 닫음 → 고른 계정 그대로·남은 전환을 남김 → 연결부를 끈 채 맥에서 끔 → 훅이 연결부를 띄워 고른 계정으로 다시 켬
// 떠나는 쪽이 개인이어야 함(예약 작업·문서·이어 가기 답): 4)와 같은 방법으로 먼저 개인으로 돌아옴
await settle(1);
const FAKE_DOC6 = `${DIR}/.work/handoff/fake-left6.md`;
writeFileSync(FAKE_DOC6, "# 인수인계\n\n- 시험용 문서(6단계 준비)\n");
const { after: p6a } = await exitToPersonal(FAKE_DOC6);
ok(p6a?.account === "personal", `6) (시험 준비) 개인으로 돌아옴(${p6a?.account})`);
await settle(1);
const p6 = proc(1);
await ask(1, "/loop 30m reply with the single word tock");
await waitFor(() => p6 && rows(p6.sid).filter((r) => JSON.stringify(r).includes("CronCreate")).length > 0 && !/esc to interrupt/i.test(scr(1)), 90000);
await settle(1);
const ev6 = since();
ws.send(JSON.stringify({ type: "set-account", account: "personal2" }));
const q6 = await exitCard(ev6);
ok(Boolean(q6), "6) 추가 개인을 고르면 끄기 창 카드");
tm("send-keys", "-t", `${S}:1`, "Escape");   // 맥에서 창을 닫음
ok(Boolean(await waitFor(() => /끄기 창 답 mac-stay/.test(hooksLog()), 15000)), "6) 맥에서 닫은 것을 알아봄(mac-stay)");
ok(Boolean(await notice(ev6, /맥에서 끄기 창을 닫아 지금은 개인 계정 그대로예요\. 고른 추가 개인 계정은 그대로 두고 30분 뒤 다시 바꿔 볼게요/)), "6) 폰에 안내(고른 계정 그대로, 30분 뒤 다시)");
ok(tabOpt("@ai_account_pin") === "personal2" && existsSync(LEFT) && JSON.parse(readFileSync(LEFT, "utf8")).stay === true, `6) 고른 계정을 되돌리지 않고(${tabOpt("@ai_account_pin")}) 남은 전환을 남김`);
const sid6 = proc(1)?.sid;
ok(Boolean(sid6) && Boolean(await waitFor(() => userSaid(sid6, "[계정 전환 취소]"), 30000)), "6) 비운 대화에 문서를 읽고 이어 가라는 글");
await settle(1);
await waitFor(() => rows(sid6).some((r) => r.type === "assistant"), 60000);
// 연결부를 끔(굳거나 죽은 때): 훅이 대화 끝을 받아 연결부를 새로 띄워야 함. 폰이 이 탭을 보고 있으면 브리지가 설치본 연결부로
// 되살려 버리므로(feed-revive) 먼저 폰 화면을 셸 탭(0번)으로 옮김
ws.send(JSON.stringify({ type: "select-window", index: 0 }));
await sleep(1500);
execFileSync("sh", [`${REPO}/claude-remote/test/stop-test-feeds.sh`, S], { stdio: "ignore" });
await sleep(3000);
ok(!existsSync(`${FEED}.sock`), "6) (시험 준비) 연결부가 꺼진 채(브리지가 되살리지 않음)");
await sleep(1000);
const evPin = tabOpt("@ai_account_pin");
tm("send-keys", "-t", `${S}:1`, "-l", "/exit");
await sleep(600);
tm("send-keys", "-t", `${S}:1`, "Enter");
if (await waitFor(() => exitWorkShown(scr(1)), 10000)) tm("send-keys", "-t", `${S}:1`, "-l", "1");   // 맥에서 '끄고 멈추기'
const p6b = await waitFor(() => { const q = proc(1); return q && q.pid !== p6?.pid ? q : null; }, 120000);
if (!p6b) dump(1, 20);
ok(p6b?.account === "personal2", `6) 훅이 연결부를 띄워 고른 추가 개인 계정으로 다시 켬(${p6b?.account}, 고른 계정 ${evPin})`);
let miss6 = "";
try { miss6 = readFileSync(`${FEED}.hook-miss.log`, "utf8"); } catch {}
ok(/SessionEnd 남은 계정 전환이 있어 연결부를 띄워 넘김/.test(miss6), "6) 훅 기록: 남은 전환이 있어 연결부를 띄움");
ok(Boolean(p6b) && Boolean(await waitFor(() => userSaid(p6b.sid, "를 먼저 읽으세요") && userSaid(p6b.sid, `문서를 남긴 뒤에도 대화가 이어졌으니 그 기록 `) && userSaid(p6b.sid, `${sid6}.jsonl`), 30000)), "6) 새 세션에 문서와 그 뒤 대화 기록을 넘김");
ok(!existsSync(LEFT), "6) 켰으니 남은 전환 없음");

console.log("받은 폰 안내:\n" + ev.filter((e) => e.t === "notice").map((e) => `   - ${e.text.slice(0, 160)}`).join("\n"));
ws.close();
bridge.kill();
execFileSync("sh", [`${REPO}/claude-remote/test/stop-test-feeds.sh`, S], { stdio: "ignore" });
tm("kill-session", "-t", S);
rmSync(ACCT, { force: true });
for (const f of [`${FEED}.switch-pause`, LEFT]) rmSync(f, { force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
