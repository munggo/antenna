/**
 * 맥 화면(앱 ⋯ › 맥 화면): 폰에서 맥 화면을 보고 클릭·끌기·스크롤·글자·단축키로 조작한다.
 * - 맥 설정(~/.config/pi-remote/env)에 PI_REMOTE_SCREEN=1 이 있는 맥에서만 동작한다(기본 꺼짐)
 * - 앱이 '/screen' 으로 따로 붙는다(터미널 연결과 같은 기기 토큰·암호화 연결). 붙어 있는 동안만 화면 도우미
 *   (screen/antenna-screen.swift)를 띄우고, 끊기면 끈다. 맥 권한(화면 기록·손쉬운 사용)은 브리지(Antenna 연결부)의 것을 따른다
 * - 앱의 권한 단추(request-perm)는 macOS 권한 창을 띄우지 않고, 빠진 권한의 설정 창을 열고 'Antenna 연결부'가 든 폴더 경로를
 *   클립보드에 넣는다(사용자가 설정의 + 로 넣음). 권한 창(CGRequestScreenCaptureAccess·AXIsProcessTrustedWithOptions)으로
 *   목록에 올리면 macOS 가 이름의 한글을 풀어쓴 자모로 저장해, 스위치를 켜도 권한을 찾지 못한다(12-06 확인). + 로 넣으면 된다
 * - 장면은 앱이 앞 장면을 받았다고 알려 와야(ack) 다음 것을 보낸다: 느린 망에서도 밀리지 않고, 화면이 그대로면 보내지 않는다
 * - 앱이 보낸 명령은 여기서 걸러 도우미에 넘긴다. 입력한 글(비밀번호일 수 있음)은 어디에도 적지 않는다
 * - 도우미는 처음 쓸 때 이 맥에서 컴파일한다(Xcode 의 swiftc). 소스가 바뀌면 다시 컴파일한다
 *
 * 앱 → 브리지(글): {type:"ack"} · {type:"click",x,y,button,count} · {type:"drag",phase,x,y} · {type:"scroll",x,y,dx,dy}
 *                  · {type:"text",text} · {type:"key",key,mods} · {type:"wake"} · {type:"request-perm"}   (x·y 는 0~1)
 * 브리지 → 앱: 바이너리 = JPEG 장면. 글 = {type:"screen-off"} · {type:"screen-building"} · {type:"screen-perm",screen,input}
 *              · {type:"screen-info",w,h,sw,sh} · {type:"screen-error",reason} · {type:"screen-settings",pane,folder}
 * 작성: 서문교
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HELPER_SOURCE = join(dirname(fileURLToPath(import.meta.url)), "screen", "antenna-screen.swift");

/** 맥 설정에서 맥 화면을 켰는지 */
export function screenEnabled(env = process.env) {
  return /^(1|true|on|yes)$/i.test(String(env.PI_REMOTE_SCREEN ?? "").trim());
}

/** 도우미가 아는 키(단축키용 글자·숫자 포함). 도우미의 keyCodes 와 같게 */
export const KEYS = new Set([
  "return", "tab", "space", "delete", "escape", "forwarddelete", "left", "right", "down", "up", "home", "end", "pageup", "pagedown",
  ..."abcdefghijklmnopqrstuvwxyz0123456789",
]);
const MODS = ["cmd", "shift", "option", "control"];
const MAX_TEXT = 4000;

const unit = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null);
const delta = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-5000, Math.min(5000, Math.round(v))) : 0);

/** 앱이 보낸 명령 → 도우미에 넘길 명령(모르는 것·잘못된 것은 null) */
export function toHelper(m) {
  if (!m || typeof m !== "object") return null;
  switch (m.type) {
    case "ack":
      return { t: "want" };
    case "click": {
      const x = unit(m.x), y = unit(m.y);
      if (x === null || y === null) return null;
      return { t: "click", x, y, button: m.button === "right" ? "right" : "left", count: m.count === 2 ? 2 : 1 };
    }
    case "drag": {
      const x = unit(m.x), y = unit(m.y);
      if (x === null || y === null || !["begin", "move", "end"].includes(m.phase)) return null;
      return { t: "drag", phase: m.phase, x, y };
    }
    case "scroll": {
      const x = unit(m.x), y = unit(m.y);
      if (x === null || y === null) return null;
      return { t: "scroll", x, y, dx: delta(m.dx), dy: delta(m.dy) };
    }
    case "text":
      if (typeof m.text !== "string" || !m.text) return null;
      // secret: 비밀번호(가려 쓴 글·Face ID). 도우미가 실제 키처럼 한 글자씩 넣는다
      return { t: "text", s: [...m.text].slice(0, MAX_TEXT).join(""), ...(m.secret === true ? { secret: true } : {}) };
    case "key": {
      const key = String(m.key ?? "").toLowerCase();
      if (!KEYS.has(key)) return null;
      const mods = Array.isArray(m.mods) ? MODS.filter((x) => m.mods.includes(x)) : [];
      return { t: "key", key, mods };
    }
    case "wake":
      return { t: "wake" };
    default:
      return null;
  }
}

/** 도우미의 출력 묶음([길이 4][종류 1][내용])을 잘라 낸다 → 들어온 순서대로 onMessage(종류, 내용) */
export function createFrameReader(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 5) {
      const n = buf.readUInt32BE(0);
      if (n < 1 || n > 64 * 1024 * 1024) {   // 깨진 묶음: 버리고 그만 읽음
        buf = Buffer.alloc(0);
        return;
      }
      if (buf.length < 4 + n) return;
      onMessage(buf[4], buf.subarray(5, 4 + n));
      buf = buf.subarray(4 + n);
    }
  };
}

const PANES = {
  screen: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_ScreenCapture",
  input: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility",
};

/**
 * 맥에 권한 설정 창(pane: "screen" 화면 기록 | "input" 손쉬운 사용)을 열고, 권한을 받을 프로그램(브리지)이 든 폴더 경로를
 * 클립보드에 넣는다(설정의 + → Command+Shift+G → Command+V). 돌려주는 값: 그 폴더 경로
 */
export function openSettings(pane, { exec = process.execPath, run = spawn } = {}) {
  const folder = `${dirname(exec)}/`;
  run("/usr/bin/open", [PANES[pane] ?? PANES.screen], { stdio: "ignore" }).on("error", () => {});
  const copy = run("/usr/bin/pbcopy", [], { stdio: ["pipe", "ignore", "ignore"] });
  copy.on("error", () => {});
  copy.stdin?.on("error", () => {});
  copy.stdin?.end(folder);
  return folder;
}

/** 도우미가 알린 것(JSON) → 앱에 보낼 글. 앱이 몰라도 되는 것은 null */
export function forApp(o) {
  switch (o?.t) {
    case "perm":
      return { type: "screen-perm", screen: o.screen === true, input: o.input === true };
    case "info":
      return { type: "screen-info", w: o.w, h: o.h, sw: o.sw, sh: o.sh };
    case "error":
      return { type: "screen-error", reason: String(o.reason ?? "unknown") };
    case "did":   // 시험용(--dry-run)
      return { type: "screen-did", ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== "t")) };
    default:
      return null;
  }
}

/**
 * 도우미 실행 파일을 준비한다(없거나 소스가 바뀌었으면 컴파일) → Promise<경로>. 실패하면 Error(message 에 까닭)
 * 이름에 소스 지문을 넣어 바뀐 소스는 새로 컴파일하고, 예전 것은 지운다. 같은 소스를 동시에 컴파일하지 않는다
 */
const building = new Map();
export function ensureHelper({ dir, source = HELPER_SOURCE, compiler = ["xcrun", "swiftc"] }) {
  let hash;
  try {
    hash = createHash("sha256").update(readFileSync(source)).digest("hex").slice(0, 12);
  } catch {
    return Promise.reject(new Error("source-missing"));
  }
  const bin = join(dir, `antenna-screen-${hash}`);
  if (existsSync(bin)) return Promise.resolve(bin);
  if (building.has(bin)) return building.get(bin);
  const p = new Promise((resolve, reject) => {
    mkdirSync(dir, { recursive: true });
    const tmp = `${bin}.${process.pid}.tmp`;
    const [cmd, ...pre] = compiler;
    const c = spawn(cmd, [...pre, "-O", "-o", tmp, source], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    c.on("error", (e) => reject(new Error(`compiler: ${e.code ?? e.message}`)));
    c.on("close", (code) => {
      if (code !== 0 || !existsSync(tmp)) return reject(new Error(`compile failed: ${err.trim().split("\n").pop() ?? code}`));
      renameSync(tmp, bin);
      for (const f of readdirSync(dir)) {
        if (/^antenna-screen-[0-9a-f]{12}$/.test(f) && join(dir, f) !== bin) {
          try {
            unlinkSync(join(dir, f));
          } catch {
            /* 쓰는 중일 수 있음 */
          }
        }
      }
      resolve(bin);
    });
  }).finally(() => building.delete(bin));
  building.set(bin, p);
  return p;
}

/** 열린 /screen 연결에 도우미 하나를 붙인다. spawnHelper() → 자식 프로세스 */
export function attachScreen(ws, { spawnHelper, log = () => {}, settings = openSettings }) {
  const child = spawnHelper();
  let closed = false;
  let perm = null;   // 도우미가 마지막으로 알린 권한
  const sendJSON = (o) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o));
  };
  child.stdout.on("data", createFrameReader((kind, body) => {
    if (ws.readyState !== ws.OPEN) return;
    if (kind === 2) {
      ws.send(body, { binary: true });
    } else if (kind === 1) {
      let o = null;
      try {
        o = JSON.parse(body.toString("utf8"));
      } catch {
        return;
      }
      const m = forApp(o);
      if (m?.type === "screen-perm") perm = m;
      if (m) sendJSON(m);
    }
  }));
  child.stdin.on("error", () => { /* 도우미가 먼저 끝남 */ });
  child.on("error", (e) => {
    log(`맥 화면 도우미를 띄우지 못함: ${e.code ?? e.message}`);
    sendJSON({ type: "screen-error", reason: "helper-start" });
    ws.close(1011, "helper");
  });
  child.on("exit", (code, sig) => {
    if (closed) return;
    log(`맥 화면 도우미가 끝남(${sig ?? code})`);
    sendJSON({ type: "screen-error", reason: "helper-exit" });
    ws.close(1011, "helper");
  });
  ws.on("message", (raw, isBinary) => {
    if (isBinary) return;
    let m = null;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (m?.type === "request-perm") {
      const pane = perm && perm.screen && !perm.input ? "input" : "screen";
      try {
        const folder = settings(pane);
        log(`맥 화면: 권한 설정 창을 엶(${pane})`);
        sendJSON({ type: "screen-settings", pane, folder });
      } catch (e) {
        log(`맥 화면: 설정 창을 열지 못함: ${e.message}`);
      }
      return;
    }
    const cmd = toHelper(m);
    if (cmd && child.stdin.writable) child.stdin.write(`${JSON.stringify(cmd)}\n`);
  });
  ws.on("close", () => {
    closed = true;
    child.stdin.end();
    child.kill("SIGTERM");
  });
  return child;
}

/**
 * /screen 연결 받기: 꺼져 있으면 알리고 닫음, 도우미를 준비해(처음이면 컴파일) 붙인다
 * opts: { enabled, dir, log, source?, compiler?, args?, helper?, settings? }  helper: 컴파일하지 않고 이 실행 파일을 씀(시험용),
 *       settings: 권한 단추를 눌렀을 때 부름(pane) → 폴더 경로(시험용, 기본 openSettings)
 */
export async function handleScreen(ws, { enabled, dir, log = () => {}, source, compiler, args = [], helper = "", settings }) {
  if (!enabled) {
    ws.send(JSON.stringify({ type: "screen-off" }));
    setTimeout(() => ws.close(1000, "off"), 300);
    return;
  }
  let bin;
  const ready = helper ? Promise.resolve(helper) : ensureHelper({ dir, source, compiler });
  const slow = setTimeout(() => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "screen-building" }));
  }, 300);
  try {
    bin = await ready;
  } catch (e) {
    log(`맥 화면 도우미를 준비하지 못함: ${e.message}`);
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "screen-error", reason: "build" }));
    setTimeout(() => ws.close(1011, "build"), 300);
    return;
  } finally {
    clearTimeout(slow);
  }
  if (ws.readyState !== ws.OPEN) return;   // 준비하는 사이에 앱이 닫음
  log("맥 화면 시작");
  ws.on("close", () => log("맥 화면 끝"));
  attachScreen(ws, { spawnHelper: () => spawn(bin, args, { stdio: ["pipe", "pipe", "ignore"] }), log, ...(settings ? { settings } : {}) });
}
