// 대기 글 취소 실제 시험(12-09): 시험 tmux 세션(unqtest)에 진짜 Claude Code(Haiku)를 띄워 앞에서 90초 걸리는 명령을 돌리게 하고
// (sleep 단독 명령은 Claude Code 가 막는다),
// 그 사이 폰처럼 보낸 글 둘이 대기열 표시로 오는지, '취소'를 누르면 고른 글만 빠지고 나머지는 그대로 대기하는지,
// 이미 없는 글·맥 입력창에 쓰던 글이 있을 때는 빼지 않고 까닭을 알리는지 본다. 훅은 이 실행에만(--settings), 시험 브리지(8795).
// 진짜 모델을 한 번 부른다(명령을 시키는 첫 글). 대기 글은 명령이 끝나기 전에 세션을 닫아 모델로 가지 않게 한다.
// 실행: node claude-remote/test/unqueue-e2e.mjs
// 작성: 서문교
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
const require = createRequire(new URL("../../server/package.json", import.meta.url));
const WebSocket = require("ws");

const REPO = new URL("../..", import.meta.url).pathname;
const S = "unqtest", PORT = 8795, TOKEN = "unq-e2e-token", DIR = "/tmp/unqtest";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }).trim(); } catch { return ""; } };
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 250) => { for (let t = 0; t < ms; t += step) { const v = fn(); if (v) return v; await sleep(step); } return null; };

rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
const node = process.execPath, hook = `${REPO}claude-remote/pi-remote-hook.mjs`;
const H = { matcher: "", hooks: [{ type: "command", command: `"${node}" "${hook}"`, timeout: 5 }] };
const events = ["SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop"];
writeFileSync(`${DIR}-hooks.json`, JSON.stringify({ hooks: Object.fromEntries(events.map((e) => [e, [H]])) }));
const claude = execFileSync("/bin/zsh", ["-lc", "whence -p claude"], { encoding: "utf8" }).trim();

execFileSync("sh", [`${REPO}claude-remote/test/stop-test-feeds.sh`, S]);
tm("kill-session", "-t", `=${S}`);
tm("new-session", "-d", "-s", S, "-x", "160", "-y", "45", "-c", DIR);
tm("new-window", "-t", S, "-c", DIR, `${claude} --model haiku --permission-mode manual --setting-sources project,local --settings ${DIR}-hooks.json --allowedTools 'Bash(python3:*)'`);
const target = `${S}:1`;
const pane = tm("display", "-p", "-t", target, "#{pane_id}");
const sock = `${process.env.HOME}/.cache/pi-remote/feed/${pane.replace(/\W/g, "")}.sock`;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const scr = tm("capture-pane", "-p", "-t", target);
  if (/Yes, I trust this folder/.test(scr)) { tm("send-keys", "-t", target, "Down"); await sleep(300); tm("send-keys", "-t", target, "Enter"); }
  if (existsSync(sock)) break;
}
ok(existsSync(sock), `Claude Code 시작 훅이 이 탭의 연결부를 띄움(${pane})`);

let log = "";
const bridge = spawn(node, ["bridge.mjs"], {
  cwd: `${REPO}server`,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, PI_REMOTE_TOKEN: TOKEN, PORT: String(PORT), HOST: "127.0.0.1", PI_TMUX_SESSION: S,
    PI_REMOTE_SESSION_DIR: `${DIR}-sessions`, PI_REMOTE_PUSH_FILE: `${DIR}-push.json`, PI_REMOTE_PUSH_DRYRUN: "1", PI_REMOTE_USAGE_FIRST_MS: "600000" },
  stdio: ["ignore", "pipe", "pipe"],
});
bridge.stdout.on("data", (d) => (log += d)); bridge.stderr.on("data", (d) => (log += d));
const screen = () => tm("capture-pane", "-p", "-t", target);
try {
  await waitFor(() => /브리지 시작/.test(log), 10000);
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/?token=${TOKEN}&cols=120&rows=40`);
  const ev = [];
  ws.on("message", (d, bin) => { if (bin) return; try { const m = JSON.parse(d.toString()); if (m.type === "chat") ev.push(m.d); } catch { /* 줄 단위가 아닌 글 */ } });
  await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  ws.send(JSON.stringify({ type: "select-window", index: 1 }));
  const snap = await waitFor(() => ev.find((e) => e.t === "snapshot"), 10000);
  ok(snap?.agent === "claude" && snap.unqueue === true, "연결부가 대기 글 취소를 받는다고 알림(앱이 '취소'를 보임)");

  // 1) 앞에서 오래 도는 일을 시킴 → 작업 중
  ws.send(JSON.stringify({ type: "pi-send", text: "Use the Bash tool to run exactly this command in the foreground (not in the background): python3 -c 'import time; time.sleep(90)'  After it finishes, reply with one word: done.", mode: "auto" }));
  ok(await waitFor(() => ev.some((e) => e.t === "working" && e.value === true), 30000), "작업 중");
  // 도구 줄에는 명령이나 그 설명이 보여 '실행 중' 줄만 본다
  const running = () => /⎿\s+Running/.test(screen());
  ok(await waitFor(running, 40000), "맥 Claude Code 가 90초 걸리는 명령을 앞에서 돌림");
  if (!running()) console.log(screen().split("\n").filter((l) => l.trim()).slice(-12).join("\n"));
  await sleep(1500);

  // 2) 작업 중에 글 둘 → Claude Code 대기열. 연결부가 붙여 넣은 시각으로 글을 채워 앱에 대기 표시로 보냄
  ws.send(JSON.stringify({ type: "pi-send", text: "취소 시험 하나", mode: "auto" }));
  await sleep(1200);
  ws.send(JSON.stringify({ type: "pi-send", text: "취소 시험 둘", mode: "auto" }));
  const lastQueue = () => [...ev].reverse().find((e) => e.t === "queue")?.items ?? null;
  const qText = () => JSON.stringify((lastQueue() ?? []).map((q) => q.text));
  ok(await waitFor(() => qText() === '["취소 시험 하나","취소 시험 둘"]', 15000), `대기열 표시에 두 글(전에는 글이 없어 앱에 '곧 전달돼요'만 남음) → ${qText()}`);
  ok(/Queued/.test(screen()), "맥 화면에도 대기 중");

  // 3) '하나' 취소 → 맥 대기열에서 '하나'만 빠지고 '둘'은 다시 대기, 입력창은 빔
  const one = lastQueue().find((q) => q.text === "취소 시험 하나");
  ws.send(JSON.stringify({ type: "unqueue", id: one.id, text: one.text }));
  ok(await waitFor(() => qText() === '["취소 시험 둘"]', 12000), `고른 글만 빠짐 → ${qText()}`);
  await sleep(800);
  const scr = screen();
  ok(!/취소 시험 하나/.test(scr.split("\n").filter((l) => !/time\.sleep|Use the Bash/.test(l)).join("\n")) && /취소 시험 둘/.test(scr) && /Queued/.test(scr), "맥 화면: '하나'는 없고 '둘'은 대기 중");
  ok(/Press up to edit queued messages|❯\s*$/m.test(scr), "맥 입력창은 비어 있음");
  ok(!ev.some((e) => e.t === "notice" && /취소하지 못했어요|되돌려 두었어요/.test(e.text ?? "")), "성공하면 따로 알리지 않음");

  const two = lastQueue().find((q) => q.text === "취소 시험 둘");

  // 4) 이미 없는 글을 취소 → 아무것도 건드리지 않고 알림
  ev.length = 0;
  ws.send(JSON.stringify({ type: "unqueue", id: one.id, text: one.text }));
  ok(await waitFor(() => ev.some((e) => e.t === "notice" && /이미 전달돼서 취소하지 못했어요/.test(e.text ?? "")), 5000), "없는 글: '이미 전달돼서 취소하지 못했어요'");

  // 5) 맥 입력창에 쓰던 글이 있으면 건드리지 않음
  tm("send-keys", "-t", target, "-l", "draft words");
  await sleep(600);
  ev.length = 0;
  ws.send(JSON.stringify({ type: "unqueue", id: two.id, text: two.text }));
  ok(await waitFor(() => ev.some((e) => e.t === "notice" && /입력창에 쓰던 글이 있어/.test(e.text ?? "")), 5000), "쓰던 글이 있으면 빼지 않고 알림");
  ok(/draft words/.test(screen()) && /취소 시험 둘/.test(screen()), "쓰던 글과 대기 글이 그대로");
  tm("send-keys", "-t", target, "C-u");
  await sleep(600);

  // 6) 남은 '둘'도 취소 → 대기열이 빔(이 글들은 모델로 가지 않음)
  ws.send(JSON.stringify({ type: "unqueue", id: two.id, text: two.text }));
  ok(await waitFor(() => qText() === "[]", 12000), `마지막 글도 빠짐 → ${qText()}`);
  await sleep(800);
  ok(!/Queued/.test(screen()), "맥 화면에 대기 중인 글 없음");
  ok(running(), "그동안 맥 작업은 멈추지 않음");
  ws.close();
} catch (e) {
  ok(false, `시험 중 오류: ${e.message}`);
} finally {
  bridge.kill("SIGTERM");
  tm("kill-session", "-t", `=${S}`);   // 명령이 끝나기 전에 닫아 남은 일이 모델로 가지 않게
  execFileSync("sh", [`${REPO}claude-remote/test/stop-test-feeds.sh`, S]);
  rmSync(DIR, { recursive: true, force: true });
  for (const f of [`${DIR}-hooks.json`, `${DIR}-push.json`]) rmSync(f, { force: true });
  rmSync(`${DIR}-sessions`, { recursive: true, force: true });
}
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
