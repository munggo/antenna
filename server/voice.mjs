// 음성 입력: 폰·맥 앱이 보낸 녹음을 이 맥에서 글로 받아쓴다(server/stt/whisper.py, Whisper large-v3-turbo).
// - 받아쓰기 프로그램은 처음 쓸 때 띄운다. 앱은 마이크를 누르는 순간 voice-warm 을 보내, 말하는 동안 모델이 뜬다(약 3초).
// - 1시간 쓰지 않으면 끈다(떠 있는 동안 메모리 약 2GB, 사용자 12-08 결정).
// - 받은 녹음은 받아쓰고 바로 지운다. 받아쓴 글은 기록에 남기지 않는다(길이·걸린 시간만).
// - 힌트 문장: 앱 언어별 기본 문장 뒤에 ~/.config/pi-remote/voice-words.txt 의 낱말(줄마다 하나, # 은 메모)을 붙인다.
//   Whisper 는 힌트에 나온 낱말의 표기(TestFlight·Claude Code 같은 영어 이름)를 따라 쓴다.
// - 애플 실리콘 맥과 uv(파이썬 실행 도구)가 있어야 한다. 처음 한 번은 uv 가 패키지를 깔고 모델(약 1.5GB)을 받는다.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tr } from "../pi-extension/lib/lang.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const STT_SCRIPT = join(HERE, "stt", "whisper.py");
export const VOICE_IDLE_MS = 60 * 60 * 1000;
/** 처음 띄울 때의 한도: 처음 한 번은 패키지 설치와 모델 받기(약 1.5GB)가 있다 */
const READY_MS = 15 * 60 * 1000;
/** 받아쓰기 하나의 한도(10분 녹음도 30초 안팎) */
const REPLY_MS = 3 * 60 * 1000;
/** 받을 녹음 크기 한도(앱의 10분 녹음은 AAC 24kbps 로 약 1.8MB) */
export const VOICE_MAX_BYTES = 8 * 1024 * 1024;

const HINTS = {
  ko: "Claude Code 에게 커밋, 푸시, 빌드, TestFlight, GitHub PR, 훅, 아티팩트, 브리지 로그 확인을 말로 시킨다.",
  en: "Asking Claude Code to commit, push, build, upload to TestFlight, open a GitHub PR, check hooks and bridge logs.",
};
/** Whisper 는 힌트의 앞쪽을 잘라 낸다(약 220 토큰까지). 사용자 낱말이 잘리지 않게 전체 길이를 줄인다 */
const HINT_MAX = 400;

/** uv 찾기: 설정(PI_REMOTE_UV) → 설치 프로그램이 넣는 자리들 → PATH. launchd 로 돌 때는 PATH 가 빈약하다 */
export function findUv(env = process.env, exists = existsSync, home = homedir()) {
  const list = [env.PI_REMOTE_UV, join(home, ".local/bin/uv"), "/opt/homebrew/bin/uv", "/usr/local/bin/uv", join(home, ".cargo/bin/uv")];
  for (const p of String(env.PATH || "").split(":")) if (p) list.push(join(p, "uv"));
  return list.find((p) => p && exists(p)) || null;
}

/** 앱이 보낸 언어 코드(ko·en …)만 받는다. 그 밖의 값이면 null(Whisper 가 언어를 알아냄) */
export function voiceLang(v) {
  return typeof v === "string" && /^[a-z]{2,3}$/.test(v) ? v : null;
}

/** 힌트 문장: 언어별 기본 문장 + 사용자 낱말 파일 */
export function voiceHint(lang, wordsFile) {
  let words = [];
  try {
    words = readFileSync(wordsFile, "utf8").split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
  } catch {}
  const parts = [HINTS[lang] || "", words.join(", ")].filter(Boolean);
  const hint = parts.join(" ");
  return hint.length > HINT_MAX ? hint.slice(hint.length - HINT_MAX) : hint;
}

function killGroup(child, sig = "SIGKILL") {
  try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch {} }
}

const EXT = new Set(["m4a", "mp4", "aac", "caf", "wav", "aiff"]);

export function createVoice(opts = {}) {
  const log = opts.log || ((m) => console.log(`[pi-remote] ${m}`));
  const idleMs = opts.idleMs ?? VOICE_IDLE_MS;
  const readyMs = opts.readyMs ?? READY_MS;
  const replyMs = opts.replyMs ?? REPLY_MS;
  const env = opts.env || process.env;
  const dir = opts.dir || join(homedir(), ".cache", "pi-remote", "voice");
  const wordsFile = opts.wordsFile || join(homedir(), ".config", "pi-remote", "voice-words.txt");
  let proc = null;
  let starting = null;      // 준비되면 풀리는 약속
  let idleTimer = null;
  let seq = 0;
  let tail = "";            // 받아쓰기 프로그램의 마지막 오류 출력(멈췄을 때 까닭으로)
  const pending = new Map(); // id → { resolve, reject, timer }

  function command() {
    if (opts.command) return opts.command;
    if (process.platform !== "darwin" || process.arch !== "arm64") {
      throw new Error(tr("받아쓰기는 애플 실리콘 맥에서만 돼요", "Transcription needs a Mac with Apple silicon"));
    }
    const uv = findUv(env);
    if (!uv) throw new Error(tr("맥에 uv 가 없어 받아쓰지 못해요(설명서의 '음성 입력'을 보세요)", "uv isn't installed on the Mac, so speech can't be transcribed (see 'Voice input' in the setup guide)"));
    return [uv, "run", "--quiet", "--script", STT_SCRIPT];
  }

  function failAll(err) {
    for (const [id, w] of pending) {
      clearTimeout(w.timer);
      pending.delete(id);
      w.reject(err);
    }
  }

  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (pending.size) return touch();   // 받아쓰는 중이면 미룸
      stop("1시간 쓰지 않음");
    }, idleMs);
    idleTimer.unref?.();
  }

  function start() {
    if (proc) return starting;
    const [cmd, ...args] = command();
    // 따로 묶음(프로세스 그룹)으로 띄워 끌 때 uv 와 그 밑의 파이썬을 함께 끈다(uv 만 죽으면 파이썬이 남아 메모리를 잡음).
    // 브리지가 꺼져도 입력 통로가 닫혀 파이썬은 스스로 끝난다
    const child = spawn(cmd, args, {
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...env, PYTHONUNBUFFERED: "1", PATH: [dirname(cmd), "/usr/bin", "/bin", env.PATH].filter(Boolean).join(":") },
    });
    proc = child;
    tail = "";
    const t0 = Date.now();
    let ready, fail;
    starting = new Promise((res, rej) => { ready = res; fail = rej; });
    starting.catch(() => {});   // 기다리는 쪽이 없을 때(미리 띄우기) 처리되지 않은 거부가 되지 않게
    const readyTimer = setTimeout(() => {
      fail(new Error(tr("받아쓰기 준비가 너무 오래 걸려요", "Getting transcription ready took too long")));
      killGroup(child);
    }, readyMs);
    log(`받아쓰기 띄움(pid ${child.pid})`);

    // 프로그램이 죽은 뒤 쓰면 나는 오류(EPIPE)가 브리지를 끄지 않게. 그 요청은 'exit' 에서 오류로 끝난다
    child.stdin.on("error", () => {});
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        if (o.ready) {
          clearTimeout(readyTimer);
          log(`받아쓰기 준비됨(${Date.now() - t0}ms)`);
          ready();
          continue;
        }
        const w = pending.get(o.id);
        if (!w) continue;
        clearTimeout(w.timer);
        pending.delete(o.id);
        if (typeof o.error === "string") w.reject(new Error(o.error));
        else w.resolve({ text: String(o.text ?? ""), ms: o.ms ?? null, peak: o.peak ?? null });
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (s) => { tail = (tail + s).slice(-2000); });
    const gone = (why) => {
      if (proc !== child) return;
      clearTimeout(readyTimer);
      proc = null;
      starting = null;
      const last = tail.trim().split("\n").filter((l) => !/Fetching|it\/s\]/.test(l)).pop() || why;
      const err = new Error(tr(`받아쓰기가 멈췄어요: ${last}`, `Transcription stopped: ${last}`).slice(0, 300));
      fail(err);
      failAll(err);
    };
    child.on("error", (e) => gone(e.message));
    child.on("exit", (code, sig) => {
      if (proc === child) log(`받아쓰기 끝남(코드 ${code ?? sig})`);
      gone(`exit ${code ?? sig}`);
    });
    return starting;
  }

  /** 마이크를 누른 순간: 말하는 동안 모델을 띄워 둔다 */
  function warm() {
    try {
      start();
      touch();
    } catch (e) {
      log(`받아쓰기를 띄우지 못함: ${e.message}`);
    }
  }

  async function transcribe({ data, name, lang } = {}) {
    if (!data?.length) throw new Error(tr("녹음이 비었어요", "The recording is empty"));
    if (data.length > VOICE_MAX_BYTES) throw new Error(tr("녹음이 너무 길어요", "The recording is too long"));
    const ready = start();   // 떠 있으면 그대로, uv 가 없으면 여기서 오류
    touch();
    const ext = String(name || "").split(".").pop().toLowerCase();
    const id = `v${Date.now()}-${++seq}`;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${id}.${EXT.has(ext) ? ext : "m4a"}`);
    writeFileSync(file, data, { mode: 0o600 });
    try {
      return await run(ready, id, file, lang, data.length);
    } finally {
      try { unlinkSync(file); } catch {}
      touch();
    }
  }

  /** 맥에 있는 파일의 소리를 받아쓴다(폰에서 올린 영상, 12-08). 파일은 지우지 않는다 */
  async function transcribeFile({ path, lang } = {}) {
    const ready = start();
    touch();
    try {
      return await run(ready, `v${Date.now()}-${++seq}`, path, lang, statSync(path).size);
    } finally {
      touch();
    }
  }

  /** 띄운 받아쓰기 프로그램에 파일 하나를 맡기고 답을 기다린다 */
  async function run(ready, id, file, lang, bytes) {
    const t0 = Date.now();
    await ready;
    const lng = voiceLang(lang);
    const r = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(tr("받아쓰기가 너무 오래 걸려요", "Transcription took too long")));
      }, replyMs);
      if (!proc) return reject(new Error(tr("받아쓰기가 멈췄어요", "Transcription stopped")));
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ id, path: file, lang: lng, hint: voiceHint(lng, wordsFile) }) + "\n");
    });
    log(`받아씀: ${Math.round(bytes / 1024)}KB → ${r.text.length}자, ${Date.now() - t0}ms(받아쓰기 ${r.ms}ms), 가장 큰 소리 ${r.peak}`);
    return r;
  }

  /** 받아쓰기 프로그램 끄기: 입력을 닫으면 스스로 끝난다(5초 안에 안 끝나면 강제로) */
  function stop(why = "") {
    clearTimeout(idleTimer);
    const child = proc;
    if (!child) return;
    log(`받아쓰기 끔${why ? `(${why})` : ""}`);
    proc = null;      // 끄는 동안 들어온 요청은 새로 띄운다
    starting = null;
    child.stdin.end();
    setTimeout(() => { if (child.exitCode === null && child.signalCode === null) killGroup(child); }, 5000).unref?.();
  }

  return { warm, transcribe, transcribeFile, stop, state: () => ({ running: !!proc, pending: pending.size }) };
}
