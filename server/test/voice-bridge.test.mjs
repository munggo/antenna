// 음성 입력을 실제 tmux·시험 브리지로 시험: 앱이 보내는 voice-warm·voice 에 브리지가 받아쓰기 프로그램을 띄워 voice-text 로 답하는지.
// 받아쓰기 프로그램은 진짜 Whisper 대신 test/fake-stt.mjs(정해 둔 답을 순서대로: 글 → 셸 명령 → 빈 글 → 오류)
// - 마이크를 누르면(voice-warm) 미리 띄우고, 여러 번 눌러도 한 번만 띄움
// - 받아쓴 글이 요청 id 로 돌아옴, 녹음·언어·힌트가 받아쓰기 프로그램에 감, 이상한 언어 값은 넘기지 않음
// - 빈 녹음·받아쓰기 오류는 error 로, 녹음 파일은 바로 지움(폴더는 나만 읽기), 받아쓴 글은 브리지 기록에 남기지 않음
// - 브리지가 꺼지면 받아쓰기 프로그램도 끝남(남는 프로세스 없음)
// 시험 세션(voicetest)·포트 8793·가짜 홈을 만들고 끝나면 지운다. 쓰는 브리지와 쓰는 tmux 세션은 건드리지 않는다.
// 실행: node server/test/voice-bridge.test.mjs
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(SERVER, "..");
const WebSocket = createRequire(join(SERVER, "package.json"))("ws");
const S = "voicetest", PORT = 8793, ROOT = `/tmp/antenna-voice-${process.pid}`, HOME = `${ROOT}/home`, W = `${ROOT}/w`, TOKEN = "v".repeat(64);
const VOICE_DIR = `${HOME}/.cache/pi-remote/voice`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
const lines = (p) => (existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean) : []);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };

mkdirSync(HOME, { recursive: true });
mkdirSync(W, { recursive: true });
const FAKE = `${ROOT}/fake-stt.sh`;
writeFileSync(FAKE, `#!/bin/sh\nexec "${process.execPath}" "${REPO}/test/fake-stt.mjs" "$@"\n`);
chmodSync(FAKE, 0o755);
tm("kill-session", "-t", `=${S}`);
tm("new-session", "-d", "-s", S, "-x", "100", "-y", "30", "-c", "/tmp");
let bridge = null;
let sttPid = 0;
try {
  bridge = spawn(process.execPath, ["bridge.mjs"], {
    cwd: SERVER,
    env: { PATH: process.env.PATH, LANG: "ko_KR.UTF-8", HOME, PI_BIN: `${ROOT}/no-such/pi`, PI_PKG: `${ROOT}/no-such/pi-pkg`, PI_REMOTE_TOKEN: TOKEN, HOST: "127.0.0.1", PORT: String(PORT),
      PI_TMUX_SESSION: S, PI_REMOTE_PUSH_DRYRUN: "1", PI_REMOTE_PUSH_FILE: `${ROOT}/push.json`, PI_REMOTE_TABS_FILE: `${ROOT}/tabs.json`,
      PI_REMOTE_USAGE_DIR: `${ROOT}/usage`, PI_ACCOUNTS_CACHE: `${ROOT}/accounts.json`, PI_REMOTE_CRASH_LOG: `${ROOT}/crash.log`,
      PI_REMOTE_STT_CMD: FAKE, FAKE_STT_DIR: W },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  bridge.stdout.on("data", (d) => (log += d));
  bridge.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 40 && !/브리지 시작/.test(log); i++) await sleep(250);
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/?token=${TOKEN}&cols=100&rows=30`);
  await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  const replies = new Map();   // 요청 id → voice-text 메시지
  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    try { const m = JSON.parse(data.toString()); if (m.type === "voice-text") replies.set(m.id, m); } catch { /* 줄 단위가 아닌 글 */ }
  });
  const waitFor = async (fn, ms) => { for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); } return !!fn(); };
  const say = (id, extra = {}) => ws.send(JSON.stringify({ type: "voice", id, name: "voice.m4a", lang: "ko", data: Buffer.from("fake-audio").toString("base64"), ...extra }));
  const answer = async (id) => (await waitFor(() => replies.has(id), 8000)) ? replies.get(id) : null;

  // 1) 마이크를 누르면 미리 띄움, 여러 번 눌러도 한 번만
  ws.send(JSON.stringify({ type: "voice-warm" }));
  ok(await waitFor(() => lines(`${W}/voice-started`).length === 1, 8000), "voice-warm 이 오면 받아쓰기 프로그램을 미리 띄움");
  sttPid = Number(lines(`${W}/voice-started`)[0] || 0);
  ws.send(JSON.stringify({ type: "voice-warm" }));
  ws.send(JSON.stringify({ type: "voice-warm" }));
  await sleep(800);
  ok(lines(`${W}/voice-started`).length === 1, "여러 번 눌러도 한 번만 띄움");

  // 2) 받아쓴 글이 요청 id 로 돌아옴, 녹음·언어·힌트가 감
  say("a1");
  const a1 = await answer("a1");
  ok(a1?.text === "시험으로 받아쓴 글" && !a1.error, `받아쓴 글이 같은 id 로 돌아옴(${JSON.stringify(a1)})`);
  const r1 = JSON.parse(lines(`${W}/voice-reqs`)[0] || "{}");
  ok(r1.size === 10 && r1.lang === "ko" && r1.hint === true, `녹음(10바이트)·언어(ko)·힌트가 받아쓰기 프로그램에 감(${JSON.stringify(r1)})`);
  ok(existsSync(VOICE_DIR) && readdirSync(VOICE_DIR).length === 0, "받아쓴 뒤 녹음 파일을 지움");
  ok(existsSync(VOICE_DIR) && (statSync(VOICE_DIR).mode & 0o777) === 0o700, "녹음 폴더는 나만 읽을 수 있음(0700)");

  // 3) 다음 답들: 셸 명령 글, 빈 글(말소리 없음), 받아쓰기 오류
  say("a2");
  const a2 = await answer("a2");
  ok(a2?.text?.startsWith("echo 음성시험"), `두 번째 답(${JSON.stringify(a2?.text)})`);
  say("a3");
  const a3 = await answer("a3");
  ok(a3 && a3.text === "" && !a3.error, `말소리가 없으면 빈 글(오류 아님, ${JSON.stringify(a3)})`);
  say("a4");
  const a4 = await answer("a4");
  ok(a4?.error?.includes("흉내 오류") && a4.text === undefined, `받아쓰기 오류는 error 로(${JSON.stringify(a4)})`);

  // 4) 이상한 언어 값은 넘기지 않음, 빈 녹음은 받아쓰지 않고 error
  say("a5", { lang: "ko; rm -rf" });
  await answer("a5");
  const r5 = JSON.parse(lines(`${W}/voice-reqs`).at(-1) || "{}");
  ok(r5.lang === null, `언어 값이 이상하면 넘기지 않음(${JSON.stringify(r5)})`);
  const before = lines(`${W}/voice-reqs`).length;
  say("e1", { data: "" });
  const e1 = await answer("e1");
  ok(!!e1?.error && e1.text === undefined, `빈 녹음은 error(${JSON.stringify(e1)})`);
  ok(lines(`${W}/voice-reqs`).length === before, "빈 녹음은 받아쓰기 프로그램에 보내지 않음");

  // 5) 받아쓴 글은 기록에 남기지 않음(받아쓴 크기·걸린 시간만)
  ok(/받아씀:/.test(log) && !log.includes("시험으로 받아쓴 글") && !log.includes("음성시험"), "브리지 기록에 받아쓴 글이 없음");
  ok(lines(`${W}/voice-started`).length === 1 && alive(sttPid), "요청을 여러 번 받아도 같은 프로그램 하나로 받아씀");
  ws.close();
} catch (e) {
  ok(false, `시험 중 오류: ${e.message}`);
} finally {
  bridge?.kill("SIGTERM");
  if (sttPid) {
    let gone = false;
    for (let i = 0; i < 50 && !gone; i++) { await sleep(100); gone = !alive(sttPid); }
    ok(gone, "브리지가 꺼지면 받아쓰기 프로그램도 끝남");
    if (!gone) { try { process.kill(sttPid, "SIGKILL"); } catch {} }
  }
  tm("kill-session", "-t", `=${S}`);
  rmSync(ROOT, { recursive: true, force: true });
}
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
