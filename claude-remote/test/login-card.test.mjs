// 로그인이 풀려 멈추면 폰 카드로 묻고, 폰에서 다시 로그인까지 하는지: 연결부를 실제로 띄우고 가짜 Claude Code 로 시험(모델을 부르지 않음, 30초쯤).
// 12-10 사용자 보고: 'Login expired · Please run /login' 과 그 뒤 /login 창이 맥 터미널에만 보였다(앱에는 카드·알림이 없었음).
// 1) 기록에 로그인 만료 오류 답이 적히면 '다시 로그인'·'나중에' 카드  2) '다시 로그인'이면 그 탭에 /login 을 넣고, 뜬 로그인 창(키 안내가 소문자)이
//    맥 화면 카드로 이어짐  3) 카드에서 1번 → 주소·코드 칸 카드 → 폰에서 보낸 코드가 맥 칸에 들어감  4) 로그인 성공 알림이 오면 '물어봐요'(보라)가 아님
// 5) '나중에'면 /login 을 넣지 않고 같은 오류에는 다시 묻지 않음  6) 새 글이 들어가면 카드를 닫음
// 시험 세션(logincardtest)·가짜 홈을 만들고 끝나면 지운다. 쓰는 tmux 세션과 쓰는 연결부는 건드리지 않는다.
// 실행: node claude-remote/test/login-card.test.mjs
// 작성: 서문교
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createConnection } from "node:net";
import { appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FEED = join(HERE, "..", "claude-feed.mjs"), FAKE = join(HERE, "fake-claude.mjs");
const S = "logincardtest", ROOT = `/tmp/antenna-logincard-${process.pid}`, HOME = `${ROOT}/home`, DIR = `${ROOT}/fake`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 100) => { for (let t = 0; t < ms; t += step) { const v = fn(); if (v) return v; await sleep(step); } return fn(); };

mkdirSync(`${HOME}/.cache/pi-remote/feed`, { recursive: true });
mkdirSync(`${HOME}/.claude`, { recursive: true });
mkdirSync(`${ROOT}/bin`, { recursive: true });
mkdirSync(DIR, { recursive: true });
// 칸에서 도는 프로그램 이름이 버전 번호 꼴이면 연결부가 Claude Code 로 여긴다
const fakeBin = `${ROOT}/bin/9.9.9`;
try { linkSync(process.execPath, fakeBin); } catch { symlinkSync(process.execPath, fakeBin); }

tm("kill-session", "-t", `=${S}`);
tm("new-session", "-d", "-s", S, "-x", "120", "-y", "30", "-c", "/tmp");
tm("set-option", "-t", S, "window-size", "manual");
tm("resize-window", "-t", `${S}:`, "-x", "120", "-y", "30");
const pane = tm("display", "-p", "-t", `${S}:`, "#{pane_id}");
const tag = pane.replace(/\W/g, "");
// 가짜도 가짜 홈으로(로그인 성공 알림을 이 시험의 연결부 소켓에 보냄)
tm("send-keys", "-t", pane, "-l", `HOME=${HOME} exec ${fakeBin} ${FAKE} ${DIR}`);
tm("send-keys", "-t", pane, "Enter");
await waitFor(() => /^\d+\.\d+\.\d+$/.test(tm("display", "-p", "-t", pane, "#{pane_current_command}") ?? ""), 5000);

const SOCK = `${HOME}/.cache/pi-remote/feed/${tag}.sock`;
const feed = spawn(process.execPath, [FEED, pane], { env: { ...process.env, HOME, PI_REMOTE_LIMIT_TICK_MS: "500" }, stdio: "ignore" });
await waitFor(() => existsSync(SOCK), 5000);
spawnSync(process.execPath, [FAKE, "--feed", DIR, pane], { env: { ...process.env, HOME } });

const cards = [], done = [], notices = [];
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
      if (m.t === "question" && !cards.some((q) => q.id === m.question.id)) cards.push(m.question);
      if (m.t === "question-done") done.push(m.id);
      if (m.t === "notice") notices.push(m.text);
    } catch { /* 반쪽 줄 */ }
  }
});
c.on("error", () => {});
await new Promise((r) => c.on("connect", r));
const cmd = (o) => c.write(`${JSON.stringify(o)}\n`);
const screen = () => tm("capture-pane", "-p", "-t", pane) ?? "";
const typed = () => (existsSync(`${DIR}/typed.txt`) ? readFileSync(`${DIR}/typed.txt`, "utf8") : "");
const open = (re) => cards.find((q) => re.test(q.id) && !done.includes(q.id));
const log = () => { try { return readFileSync(`${HOME}/.cache/pi-remote/feed/${tag}.hooks.log`, "utf8"); } catch { return ""; } };

try {
  await sleep(1500);   // 연결부가 처음 기록을 읽고 그때의 마지막 답을 기준으로 잡음(그 전 오류는 묻지 않음)
  ok(!open(/^cc-g-/), "오류가 없으면 로그인 카드 없음");

  // 1) 로그인 만료 오류 답 → 카드
  writeFileSync(`${DIR}/expire`, "");
  const g = await waitFor(() => open(/^cc-g-/), 6000);
  ok(/로그인이 풀려/.test(g?.question ?? "") && /Login expired/.test(g?.question ?? ""), `로그인 만료면 카드(${String(g?.question ?? "").split("\n")[0]})`);
  ok((g?.options ?? []).map((o) => o.label).join("|") === "다시 로그인|나중에", `선택지 '다시 로그인'·'나중에'(${(g?.options ?? []).map((o) => o.label).join(", ")})`);
  ok(tm("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking", "탭 점이 '묻는 중'(보라)");

  // 2) 다시 로그인 → /login 을 넣고, 뜬 로그인 창이 맥 화면 카드로
  cmd({ cmd: "question-answer", id: g?.id, answers: ["다시 로그인"] });
  ok(await waitFor(() => done.includes(g?.id), 3000), "답하면 로그인 카드는 닫힘");
  ok(await waitFor(() => /\/login/.test(typed()), 4000), "그 탭 입력창에 /login 을 넣음");
  ok(await waitFor(() => /Select login method/.test(screen()), 4000), "맥에 로그인 방법 창이 뜸(시험 준비)");
  const s1 = await waitFor(() => open(/^cc-s-/), 8000);
  ok(/^맥 화면: Login/.test(s1?.question ?? ""), `로그인 창이 맥 화면 카드로(${String(s1?.question ?? "").split("\n")[0]})`);

  // 3) 카드에서 1번 → 주소·코드 칸 카드 → 코드를 보내면 맥 칸에 들어가 로그인 성공
  const first = (s1?.options ?? []).find((o) => /^1\. Claude account/.test(o.label))?.label;
  cmd({ cmd: "question-answer", id: s1?.id, answers: [first] });
  ok(await waitFor(() => /Paste code here/.test(screen()), 4000), `카드에서 고른 1번(${first})이 맥 창에 들어가 주소·코드 칸이 뜸`);
  const s2 = await waitFor(() => cards.find((q) => /^cc-s-/.test(q.id) && q.id !== s1?.id && !done.includes(q.id)), 8000);
  ok(s2?.kind === "input" && /oauth\/authorize/.test(s2?.question ?? ""), `코드 칸 카드는 주소와 함께 글을 받는 카드(${s2?.kind})`);
  cmd({ cmd: "question-answer", id: s2?.id, answers: [], other: "code-123#abc" });
  ok(await waitFor(() => existsSync(`${DIR}/login-code`) && readFileSync(`${DIR}/login-code`, "utf8") === "code-123#abc", 4000), "폰에서 보낸 코드가 맥 칸에 그대로 들어감");
  ok(await waitFor(() => /auth_success/.test(log()), 4000), "로그인 성공 알림이 연결부에 옴(시험 준비)");
  await sleep(800);
  ok(tm("show-options", "-w", "-v", "-t", pane, "@pi_status") !== "asking", `로그인 성공 알림으로 '묻는 중'이 되지 않음(${tm("show-options", "-w", "-v", "-t", pane, "@pi_status")})`);

  // 5) 다시 만료 → '나중에': /login 을 넣지 않고 같은 오류로 다시 묻지 않음
  const typedBefore = typed().split("/login").length;
  writeFileSync(`${DIR}/expire`, "");
  const g2 = await waitFor(() => cards.find((q) => /^cc-g-/.test(q.id) && q.id !== g?.id && !done.includes(q.id)), 6000);
  ok(Boolean(g2), "새 로그인 만료 오류에는 다시 카드");
  cmd({ cmd: "question-answer", id: g2?.id, answers: ["나중에"] });
  await sleep(2500);
  ok(typed().split("/login").length === typedBefore, "'나중에'면 /login 을 넣지 않음");
  ok(cards.filter((q) => /^cc-g-/.test(q.id)).length === 2, `같은 오류에는 다시 묻지 않음(로그인 카드 ${cards.filter((q) => /^cc-g-/.test(q.id)).length}개)`);

  // 6) 다시 만료 → 카드가 뜬 채 맥에서 새 글을 보내 답이 옴: 카드를 닫음
  writeFileSync(`${DIR}/expire`, "");
  const g3 = await waitFor(() => cards.find((q) => /^cc-g-/.test(q.id) && ![g?.id, g2?.id].includes(q.id) && !done.includes(q.id)), 6000);
  ok(Boolean(g3), "세 번째 오류에도 카드(시험 준비)");
  const at = new Date().toISOString();
  appendFileSync(`${DIR}/t.jsonl`, `${JSON.stringify({ type: "user", uuid: "un1", timestamp: at, message: { role: "user", content: "다시 해 줘" } })}\n` +
    `${JSON.stringify({ type: "assistant", uuid: "an1", timestamp: at, message: { id: "mn1", model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: "네, 정리했습니다." }], stop_reason: "end_turn" } })}\n`);
  ok(await waitFor(() => done.includes(g3?.id), 4000), "맥에서 새 글이 들어가 답이 오면 로그인 카드를 닫음");
} finally {
  if (fail) console.log(log());
  c.destroy();
  feed.kill();
  tm("kill-session", "-t", `=${S}`);
  rmSync(ROOT, { recursive: true, force: true });
}
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
