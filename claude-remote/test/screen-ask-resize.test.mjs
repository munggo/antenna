// 맥 화면 창 카드가 창이 잘려 그려져도 닫혔다 열리지 않는지 시험(모델을 부르지 않음).
// 12-09 사용자 보고: 여러 개 고르기 질문 창이 '맥 화면' 카드로 떴는데, 카드가 뜨면 폰 터미널이 줄어 Claude Code 가 창을 잘라 그리고
// ('↑ 2 more lines', 제목이 밀려남) 연결부가 그걸 다른 창으로 읽어 카드를 닫았다가, 터미널이 커지면 다시 여는 일을 7초마다 되풀이했다.
// 시험 tmux 세션(asktest)에 Claude Code 2.1.340 과 같은 모양의 창을 그리는 가짜 프로그램(낮으면 잘라 그림, 숫자 키로 체크)을 띄우고,
// 연결부를 가짜 홈으로 따로 띄워 소켓으로 카드를 받는다. 쓰는 tmux 세션과 쓰는 연결부는 건드리지 않는다.
// 실행: node claude-remote/test/screen-ask-resize.test.mjs
import { execFileSync, spawn } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const FEED = join(dirname(fileURLToPath(import.meta.url)), "..", "claude-feed.mjs");
const { screenDialog, sameScreenDialog } = await import(FEED);
const S = "asktest", ROOT = `/tmp/antenna-askresize-${process.pid}`, HOME = `${ROOT}/home`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 200) => { for (let t = 0; t < ms; t += step) { const v = fn(); if (v) return v; await sleep(step); } return fn(); };
mkdirSync(`${HOME}/.cache/pi-remote/feed`, { recursive: true });
// 연결부는 칸의 프로그램이 30초 가까이 Claude Code 가 아니면 스스로 끝난다. 가짜 창을 'claude' 이름(node 의 하드 링크)으로 띄워
// 느린 때(다른 시험과 함께 돌 때)에도 시험 도중 끝나지 않게(못 만들면 node 그대로)
let RUN = process.execPath;
try { linkSync(process.execPath, `${ROOT}/claude`); RUN = `${ROOT}/claude`; } catch { /* 다른 디스크 등 */ }

// 가짜 질문 창: 높이가 14줄 넘으면 다 그리고, 낮으면 Claude Code 처럼 첫 항목과 Submit 만 남기고 '↑ 3 more lines'.
// 숫자 키 1~4 는 체크를 바꾸고(커서는 그대로), 체크 상태는 파일에 적는다. Esc 면 끝남
const ASK = `${ROOT}/ask.mjs`, STATE = `${ROOT}/state`;
writeFileSync(ASK, `import { writeFileSync } from "node:fs";
const opts = [["브리지", "연결부(브리지) 설치"], ["맥 앱", "맥 앱 설치"], ["폰", "폰 앱 설치"], ["TestFlight", "TestFlight 로 빌드 설치"]];
const on = opts.map(() => false);
const box = (i) => (on[i] ? "[✔]" : "[ ]");
const draw = () => {
  const rows = process.stdout.rows ?? 30;
  const guide = "  ↑/↓ to navigate · Space to toggle · Esc to cancel";
  const full = ["─".repeat(70), "  Ask · 설치", "", "  무엇을 설치할까요?",
    ...opts.flatMap(([l, d], i) => [(i === 0 ? "  ❯ " : "    ") + (i + 1) + ". " + box(i) + " " + l, "           " + d]),
    "    5. [ ] Type something else", "       Submit", "", guide];
  const cut = ["  무엇을 설치할까요?", "  ↓ 1. " + box(0) + " " + opts[0][0], "           " + opts[0][1], "       Submit", " ↑ 3 more lines", guide];
  process.stdout.write("\\x1b[2J\\x1b[H" + (rows > 14 ? full : cut).join("\\r\\n"));
};
process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (k) => {
  if (k === "\\x1b") { process.stdout.write("\\x1b[2J\\x1b[H"); process.exit(0); }
  const n = Number(k);
  if (n >= 1 && n <= opts.length) { on[n - 1] = !on[n - 1]; writeFileSync(${JSON.stringify(STATE)}, on.map((v) => (v ? 1 : 0)).join("")); }
  draw();
});
process.stdout.on("resize", draw);
draw();
`);

// 가짜 끄기 창(12-10 한 탭, Claude Code 2.1.341 실제 화면을 높이별로 찍은 모양): 키 안내가 소문자('esc to cancel')이고,
// 14줄 이하면 제목·첫 작업 줄이 잘려 '… +1 item' 과 '↓ 2. Stay', 8줄 이하면 '… +1 item' 과 1번만 남음. 1 이면 'exit', Esc 면 'stay' 를 적고 끝남
const EXIT = `${ROOT}/exit.mjs`, EXIT_STATE = `${ROOT}/exit-state`;
writeFileSync(EXIT, `import { writeFileSync } from "node:fs";
const t1 = "scheduled task · runs once in 5m · 스크럼 발표 메모 아티팩트 다시 올리기: Artifact r…";
const t2 = "scheduled task · runs once in 1m · 수시 확인(매일 08:00~20:00, 5~25분 임의 간격): \`/…";
const guide = "  enter to confirm · esc to cancel";
const draw = () => {
  const rows = process.stdout.rows ?? 30;
  const full = ["❯ /clear", "", "▔".repeat(90), "  Background work is running", "  The following will stop when you exit:", "", "  " + t1, "  " + t2, "",
    "  ❯ 1. Exit and stop tasks", "    2. Stay", "", guide];
  const mid = ["  " + t2, "  … +1 item", "", "  ❯ 1. Exit and stop tasks", "  ↓ 2. Stay", "", guide];
  const low = ["  … +1 item", "", "  ❯ 1. Exit and stop tasks", "", guide];
  process.stdout.write("\\x1b[2J\\x1b[H" + (rows > 14 ? full : rows > 8 ? mid : low).join("\\r\\n"));
};
process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (k) => {
  const r = k === "1" ? "exit" : k === "\\x1b" ? "stay" : "";
  if (!r) return;
  writeFileSync(${JSON.stringify(EXIT_STATE)}, r);
  process.stdout.write("\\x1b[2J\\x1b[H");
  process.exit(0);
});
process.stdout.on("resize", draw);
draw();
`);

tm("kill-session", "-t", `=${S}`);
tm("new-session", "-d", "-s", S, "-x", "100", "-y", "30", "-c", "/tmp");
tm("resize-window", "-t", `${S}:`, "-x", "100", "-y", "30");   // 크기를 손으로 정해 둠(쓰는 사람의 화면 폭·높이에 따라가지 않게)
const pane = tm("display", "-p", "-t", `${S}:`, "#{pane_id}");
const tag = pane.replace(/\W/g, "");
const SOCK = `${HOME}/.cache/pi-remote/feed/${tag}.sock`;
const feed = spawn(process.execPath, [FEED, pane], { env: { ...process.env, HOME }, stdio: "ignore" });
await waitFor(() => existsSync(SOCK), 5000);
const cards = [], updates = [], done = [];
const c = createConnection(SOCK);
let buf = "";
c.setEncoding("utf8");
c.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const l = buf.slice(0, i); buf = buf.slice(i + 1);
    try {
      const m = JSON.parse(l);
      if (m.t === "question" && /^cc-s-/.test(m.question?.id ?? "") && !cards.some((q) => q.id === m.question.id)) cards.push(m.question);
      if (m.t === "question-update") updates.push(m.question);
      if (m.t === "question-done") done.push(m.id);
    } catch { /* 반쪽 줄 */ }
  }
});
c.on("error", () => {});
await new Promise((r) => c.on("connect", r));
const cmd = (o) => c.write(`${JSON.stringify(o)}\n`);
// 폭도 함께 정함(높이만 주면 tmux 가 폭을 마지막으로 붙은 화면(쓰는 사람의 폰·맥 터미널)에 맞춰 시험이 흔들림)
const height = (y) => tm("resize-window", "-t", `${S}:`, "-x", "100", "-y", String(y));

try {
  tm("send-keys", "-t", pane, "-l", `clear; ${RUN} ${ASK}`);
  tm("send-keys", "-t", pane, "Enter");
  const q = await waitFor(() => cards[0], 30000);
  // 연결부와 같은 판단을 시험 쪽에서도 0.1초마다 해 보고, 다른 창으로 읽히는 화면이 있으면 실패 때 보여 줌
  const card = (() => { const d = screenDialog(tm("capture-pane", "-p", "-t", pane) ?? ""); return d && { title: d.title, lines: d.lines, url: d.url, input: !!d.input }; })();
  const odd = new Set();
  const watch = setInterval(() => {
    const scr = tm("capture-pane", "-p", "-t", pane) ?? "";
    if (card && screenDialog(scr) && !sameScreenDialog(card, scr)) odd.add(scr);
  }, 100);
  ok(/^맥 화면: Ask · 설치/.test(q?.question ?? ""), `여러 개 고르기 창이 카드로(${String(q?.question ?? "").split("\n")[0]})`);

  // 1) 카드가 뜬 뒤 창이 낮아져 잘려 그려짐(폰 터미널이 카드만큼 줄어든 때): 카드는 그대로(닫았다 열지 않음)
  height(9);
  await sleep(1000);
  ok(/↑ 3 more lines/.test(tm("capture-pane", "-p", "-t", pane) ?? ""), "창이 잘려 그려짐(시험 준비)");
  await sleep(6000);
  ok(!done.includes(q?.id) && cards.length === 1, `잘려도 카드를 닫지 않고 새로 열지도 않음(닫힘 ${done.length}번, 카드 ${cards.length}개)`);
  clearInterval(watch);
  if (done.includes(q?.id) || odd.size) console.log(`[다른 창으로 읽힌 화면 ${odd.size}개]\n${[...odd].join("\n-----\n")}\n[처음 카드 글]\n${q?.question}`);

  // 2) 다시 커진 창에서 맥 사용자가 2번을 체크: 카드는 그대로, 글만 바뀜([✔] 맥 앱)
  height(30);
  await sleep(800);
  tm("send-keys", "-t", pane, "2");
  const up = await waitFor(() => updates.find((u) => u.id === q?.id && u.options.some((o) => o.label.includes("[✔] 맥 앱"))), 6000);
  ok(Boolean(up), `맥에서 체크하면 같은 카드의 선택지가 바뀜(${(updates.at(-1)?.options ?? []).map((o) => o.label).join(", ")})`);
  ok(!done.includes(q?.id) && cards.length === 1, "체크해도 카드를 닫지 않음");

  // 3) 다시 잘린 채로 폰에서 처음 받은 글의 1번을 고름: 같은 창이라 맥 창에 '1'이 들어가 1번이 체크됨(2번 체크는 그대로)
  height(9);
  await sleep(1200);
  const first = (q?.options ?? []).find((o) => /^1\. /.test(o.label))?.label;
  cmd({ cmd: "question-answer", id: q?.id, answers: [first] });
  ok(await waitFor(() => existsSync(STATE) && readFileSync(STATE, "utf8") === "1100", 5000), `잘린 창에서도 폰에서 고른 1번이 맥 창에 체크됨(${existsSync(STATE) ? readFileSync(STATE, "utf8") : "-"})`);

  // 4) 2.1.341 끄기 창(12-10 한 탭: 카드가 뜨면 폰 터미널이 줄어 창이 잘리고, 소문자 키 안내를 못 읽어 '같은 창' 판단이 꺼져
  //    카드가 3초마다 닫혔다 열렸고 폰에서 누른 답이 버려졌다). 낮아져도(12줄·6줄) 카드는 그대로, 잘린 창에서 고른 1번이 맥 창에 들어감
  height(30);
  tm("send-keys", "-t", pane, "Escape");   // 앞 창을 끝냄
  await sleep(1500);
  const n0 = cards.length, d0 = done.length;
  tm("send-keys", "-t", pane, "-l", `clear; ${RUN} ${EXIT}`);
  tm("send-keys", "-t", pane, "Enter");
  const x = await waitFor(() => cards.length > n0 && cards.at(-1), 30000);
  ok(/^맥 화면: Background work is running/.test(x?.question ?? ""), `끄기 창이 카드로(${String(x?.question ?? "").split("\n")[0]})`);
  for (const y of [12, 6]) {
    height(y);
    await sleep(1000);
    ok(/… \+1 item/.test(tm("capture-pane", "-p", "-t", pane) ?? ""), `${y}줄: 창이 잘려 그려짐(시험 준비)`);
    await sleep(6000);
    ok(!done.includes(x?.id) && cards.length === n0 + 1, `${y}줄로 잘려도 카드를 닫지 않고 새로 열지도 않음(닫힘 ${done.length - d0}번, 새 카드 ${cards.length - n0}개)`);
  }
  const stop = (x?.options ?? []).find((o) => /Exit and stop tasks/.test(o.label))?.label;
  cmd({ cmd: "question-answer", id: x?.id, answers: [stop] });
  ok(await waitFor(() => existsSync(EXIT_STATE) && readFileSync(EXIT_STATE, "utf8") === "exit", 5000), `잘린 끄기 창에서 폰에서 고른 '${stop}' 이 맥 창에 들어감(${existsSync(EXIT_STATE) ? readFileSync(EXIT_STATE, "utf8") : "-"})`);
} finally {
  // 실패하면 시험용 연결부의 기록(카드를 언제 열고 닫았는지)을 보여 줌
  if (fail) try { console.log(readFileSync(`${HOME}/.cache/pi-remote/feed/${tag}.hooks.log`, "utf8")); } catch { /* 기록 없음 */ }
  tm("send-keys", "-t", pane, "Escape");
  c.destroy();
  feed.kill();
  tm("kill-session", "-t", `=${S}`);
  rmSync(ROOT, { recursive: true, force: true });
}
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
