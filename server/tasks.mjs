/**
 * 단축어로 시킨 일(앱의 단축어 동작 '맥의 AI 에게 일 시키기'): 폰이 짧은 접속('/push')으로 보낸 할 일을 새 백그라운드 탭에서 시작한다.
 * - 폰의 사건(시간·도착·충전·NFC 등)에 걸어 둔 단축어 자동화가 앱을 뒤에서 깨워 보낸다. 앱을 열지 않으므로 '보는 탭'이 없다
 *   → 어느 도구(Claude Code | pi)로, 어느 폴더에서 시작할지를 요청에 싣는다(폴더를 비우면 홈 폴더. 앱의 '새 탭'과 같음)
 * - 탭은 폰의 '백그라운드로 보내기'와 같은 실행기(claude-remote/bg-launch.mjs)로 연다. 시킨 쪽은 'shortcut':
 *   끝나면 그 탭의 연결부가 걸린 시간과 상관없이 폰에 알리고, 앱 서랍의 '백그라운드' 칸에 '단축어로 시킴'으로 보인다
 * - 앱은 맥 주소 후보마다 같은 요청을 보낸다(먼저 닿는 길을 모름) → 요청 번호(id)가 같은 것은 한 번만 실행하고 같은 답을 돌려준다
 * - 단축어 '비서에게 말하기'(12-08)는 새 탭을 열지 않고 비서 탭(@assistant)에 말을 넣는다(createAssistantSayer)
 * 작성: 서문교
 */
import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { tr } from "../pi-extension/lib/lang.mjs";   // 폰에 보내는 글의 언어(PI_REMOTE_LANG)

/** 같은 요청 번호를 기억하는 시간(앱은 12초 안에 그만두므로 넉넉히) */
const KEEP_MS = 5 * 60_000;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const MAX_TASK = 100_000;

/** 요청의 폴더 글 → 절대 경로. 비어 있으면 홈 폴더, '~'·'~/x' 와 상대 경로('works/x')는 홈 폴더 아래로 */
export function resolveFolder(input, home) {
  const s = String(input ?? "").trim();
  if (!s || s === "~") return home;
  if (s.startsWith("~/")) return resolve(home, s.slice(2));
  return isAbsolute(s) ? resolve(s) : resolve(home, s);
}

const isFolder = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * 요청 처리기를 만든다 → start(요청) 은 폰에 돌려줄 답:
 *   { type: "task-started", id, window, name } | { type: "task-failed", id, reason, message }
 * launch: 탭을 여는 함수(bg-launch.mjs 의 launchBackground).
 * 그 도구가 맥에 깔려 있는지는 여기서 가리지 않는다: 새 탭의 로그인 셸이 찾으므로 브리지가 아는 자리와 다를 수 있다(앱의 '새 탭'도 같음)
 */
export function createTaskStarter({ launch, home, session, now = Date.now, log = () => {} }) {
  const seen = new Map();   // 요청 번호 → { at, reply }
  const run = (m, id) => {
    const fail = (reason, message) => ({ type: "task-failed", id, reason, message });
    const text = typeof m.text === "string" ? m.text.trim().slice(0, MAX_TASK) : "";
    if (!text) return fail("empty", tr("할 일이 비어 있어요", "The task is empty"));
    const agent = m.agent === undefined || m.agent === "" ? "claude" : m.agent;
    if (agent !== "claude" && agent !== "pi") return fail("agent", tr(`모르는 도구예요: ${String(agent).slice(0, 40)}`, `Unknown tool: ${String(agent).slice(0, 40)}`));
    const cwd = resolveFolder(m.cwd, home);
    if (!isFolder(cwd)) return fail("folder", tr(`그 폴더가 맥에 없어요: ${String(m.cwd ?? "").trim().slice(0, 200)}`, `That folder isn't on the Mac: ${String(m.cwd ?? "").trim().slice(0, 200)}`));
    try {
      const r = launch({ agent, cwd, task: text, originPane: "", by: "shortcut", session });
      log(`단축어로 시킨 일: 탭 ${r.window}(${r.name}, ${agent}, ${cwd})`);
      return { type: "task-started", id, window: r.window, name: r.name };
    } catch (e) {
      return fail("launch", tr(`맥에서 새 탭을 열지 못했어요: ${e.message}`, `Couldn't open a new tab on the Mac: ${e.message}`));
    }
  };
  return function start(m) {
    const id = String(m?.id ?? "");
    if (!ID_RE.test(id)) return { type: "task-failed", id: "", reason: "bad-request", message: tr("요청 번호가 잘못됐어요", "Invalid request ID") };
    for (const [k, v] of seen) if (now() - v.at > KEEP_MS) seen.delete(k);
    const done = seen.get(id);
    if (done) return done.reply;
    const reply = run(m, id);
    seen.set(id, { at: now(), reply });
    return reply;
  };
}

/**
 * 단축어 '비서에게 말하기': 폰이 짧은 접속으로 보낸 말을 비서 탭에 넣는다 → say(요청) 은 폰에 돌려줄 답의 약속:
 *   { type: "assistant-said", id, window, name } | { type: "task-failed", id, reason, message }
 * find(): 비서 탭 { index, name, key } 또는 null. deliver(칸, 글): "sent"(연결부가 받음) | "pasted"(입력에 붙여 넣음) | "failed" 의 약속
 * 주소 후보마다 같은 요청이 오므로 같은 번호는 한 번만 넣고 같은 답을 돌려준다(위 createTaskStarter 와 같음)
 */
export function createAssistantSayer({ find, deliver, now = Date.now, log = () => {} }) {
  const seen = new Map();   // 요청 번호 → { at, reply(약속) }
  const run = async (m, id) => {
    const fail = (reason, message) => ({ type: "task-failed", id, reason, message });
    const text = typeof m.text === "string" ? m.text.trim().slice(0, MAX_TASK) : "";
    if (!text) return fail("empty", tr("할 말이 비어 있어요", "The message is empty"));
    const w = find();
    if (!w) return fail("no-assistant", tr("맥에 비서 탭이 없어요. Antenna 앱 서랍에서 탭을 길게 눌러 '비서로 정하기'를 골라 주세요",
      "There's no assistant tab on the Mac. In the Antenna drawer, long-press a tab and choose 'Make assistant'"));
    const how = await deliver(w.key, text);
    if (how !== "sent" && how !== "pasted") return fail("deliver", tr("비서 탭에 넣지 못했어요", "Couldn't deliver it to the assistant tab"));
    log(`비서에게 말하기: 탭 ${w.index}(${w.name}, ${how === "sent" ? "연결부" : "붙여 넣기"})`);
    return { type: "assistant-said", id, window: w.index, name: w.name };
  };
  return function say(m) {
    const id = String(m?.id ?? "");
    if (!ID_RE.test(id)) return Promise.resolve({ type: "task-failed", id: "", reason: "bad-request", message: tr("요청 번호가 잘못됐어요", "Invalid request ID") });
    for (const [k, v] of seen) if (now() - v.at > KEEP_MS) seen.delete(k);
    const done = seen.get(id);
    if (done) return done.reply;
    const reply = run(m, id);
    seen.set(id, { at: now(), reply });
    return reply;
  };
}
