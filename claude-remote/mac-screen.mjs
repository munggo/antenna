#!/usr/bin/env node
/**
 * Claude 가 맥 화면을 직접 보고 누르는 도구(맥 화면 기능을 켠 맥에서만: PI_REMOTE_SCREEN=1).
 * 사용자에게 순서를 안내하는 대신 Claude 가 시스템 설정·앱 창·파일 창 같은 화면 일을 한다.
 * 브리지의 /screen 에 이 맥 안에서(127.0.0.1) 붙으므로 맥 권한은 브리지(Antenna 연결부)의 것을 쓴다.
 *
 *   mac-screen shot [사진.jpg]                 화면을 찍어 저장(기본 ~/.cache/pi-remote/mac-screen.jpg)
 *   mac-screen do [--out 사진.jpg] <동작>...   동작을 차례로 한 뒤 화면을 찍어 저장
 *     동작(따옴표로 하나씩): "click X Y" · "rclick X Y" · "dclick X Y" · "drag X1 Y1 X2 Y2" · "scroll X Y DY"
 *                          · "key 이름" (예: return, escape, cmd+space, cmd+shift+g) · "text 글" · "wake" · "wait 초"
 *     X·Y 는 찍은 사진의 픽셀 위치(사진 크기는 출력에 나옴). scroll 의 DY 는 음수면 아래 내용, 양수면 위 내용
 *   mac-screen notify "글"                     폰에 알림(맥이 비밀번호·Touch ID·잠금 풀기를 물을 때. 그건 사용자가 한다).
 *                                              누르면 폰에 맥 화면이 가려진 입력창과 함께 열려 Face ID 로 암호를 골라 넣는다
 *
 * 처음 쓸 때 이 도구 전용 기기로 짝지어 토큰을 ~/.config/pi-remote/mac-screen-token(600)에 둔다.
 * 지운 토큰(deploy/pair.sh 의 기기 끊기)은 다음에 다시 짝짓는다. 이 맥의 인증서 지문이 맞을 때만 붙는다
 * 작성: 서문교
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HOME;
const ENV_FILE = process.env.PI_REMOTE_ENV || `${HOME}/.config/pi-remote/env`;
const CONFIG_DIR = dirname(ENV_FILE);
const TOKEN_FILE = join(CONFIG_DIR, "mac-screen-token");
const KEY_NAMES = new Set(["return", "tab", "space", "delete", "escape", "forwarddelete", "left", "right", "down", "up", "home", "end", "pageup", "pagedown",
  ..."abcdefghijklmnopqrstuvwxyz0123456789"]);
const MOD_NAMES = { cmd: "cmd", command: "cmd", shift: "shift", option: "option", opt: "option", alt: "option", control: "control", ctrl: "control" };

/** "key" 동작의 이름 → {key, mods}. 예: "cmd+shift+g" → {key:"g", mods:["cmd","shift"]} */
export function parseKey(spec) {
  const parts = String(spec).toLowerCase().split("+").map((s) => s.trim()).filter(Boolean);
  let key = parts.pop();
  if (key === "esc") key = "escape";
  if (key === "enter") key = "return";
  if (key === "backspace") key = "delete";
  if (!KEY_NAMES.has(key)) throw new Error(`모르는 키: ${spec}`);
  const mods = [];
  for (const p of parts) {
    const m = MOD_NAMES[p];
    if (!m) throw new Error(`모르는 보조 키: ${p}`);
    if (!mods.includes(m)) mods.push(m);
  }
  return { key, mods };
}

/**
 * 동작 하나(문자열) → 브리지에 보낼 글 목록(또는 {wait:ms}). w·h: 사진 크기(픽셀)
 * 위치는 사진 픽셀을 0~1 로 바꾼다
 */
export function parseAction(str, w, h) {
  const s = String(str).trim();
  const sp = s.indexOf(" ");
  const verb = (sp < 0 ? s : s.slice(0, sp)).toLowerCase();
  const rest = sp < 0 ? "" : s.slice(sp + 1);
  const nums = (n) => {
    const v = rest.trim().split(/\s+/).map(Number);
    if (v.length !== n || v.some((x) => !Number.isFinite(x))) throw new Error(`숫자 ${n}개가 필요해요: ${s}`);
    return v;
  };
  const nx = (x) => Math.min(1, Math.max(0, x / w));
  const ny = (y) => Math.min(1, Math.max(0, y / h));
  switch (verb) {
    case "click":
    case "rclick":
    case "dclick": {
      const [x, y] = nums(2);
      return [{ type: "click", x: nx(x), y: ny(y), button: verb === "rclick" ? "right" : "left", count: verb === "dclick" ? 2 : 1 }];
    }
    case "drag": {
      const [x1, y1, x2, y2] = nums(4);
      const out = [{ type: "drag", phase: "begin", x: nx(x1), y: ny(y1) }];
      for (let i = 1; i <= 10; i++) out.push({ type: "drag", phase: "move", x: nx(x1 + ((x2 - x1) * i) / 10), y: ny(y1 + ((y2 - y1) * i) / 10) }, { wait: 30 });
      out.push({ type: "drag", phase: "end", x: nx(x2), y: ny(y2) });
      return out;
    }
    case "scroll": {
      const [x, y, dy] = nums(3);
      return [{ type: "scroll", x: nx(x), y: ny(y), dx: 0, dy }];
    }
    case "key":
      return [{ type: "key", ...parseKey(rest) }];
    case "text":
      if (!rest) throw new Error("넣을 글이 없어요");
      return [{ type: "text", text: rest }];
    case "wake":
      return [{ type: "wake" }];
    case "wait": {
      const [sec] = nums(1);
      return [{ wait: Math.min(30, Math.max(0, sec)) * 1000 }];
    }
    default:
      throw new Error(`모르는 동작: ${s}`);
  }
}

function readEnv() {
  const env = {};
  try {
    for (const line of readFileSync(ENV_FILE, "utf8").split("\n")) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* 설정 파일이 없으면 기본값 */
  }
  return env;
}

function tmuxInfo() {
  try {
    const [session, win] = execFileSync("tmux", ["display", "-p", ...(process.env.TMUX_PANE ? ["-t", process.env.TMUX_PANE] : []), "#S\t#I"], { encoding: "utf8" }).trim().split("\t");
    return { session, win: Number(win) };
  } catch {
    return { session: process.env.PI_TMUX_SESSION || "antenna", win: undefined };
  }
}

/** 폰 알림(브리지 알림 소켓). 보냈으면 true */
export function notifyPhone(text, { env = readEnv(), info = tmuxInfo() } = {}) {
  const ko = (env.PI_REMOTE_LANG || "ko") === "ko";
  const path = `${HOME}/.cache/pi-remote/notify-${info.session}.sock`;
  if (!existsSync(path)) return Promise.resolve(false);
  return new Promise((res) => {
    const c = createConnection(path);
    const t = setTimeout(() => { c.destroy(); res(false); }, 1500);
    c.on("error", () => { clearTimeout(t); res(false); });
    c.on("connect", () => c.end(`${JSON.stringify({ kind: "prompt", title: ko ? "맥에서 확인이 필요해요" : "The Mac needs you", body: text, window: info.win, open: "screen-secret" })}\n`, () => { clearTimeout(t); res(true); }));
  });
}

async function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === "notify") {
    if (!args.length) throw new Error("알릴 글이 없어요");
    const sent = await notifyPhone(args.join(" "));
    console.log(sent ? "폰에 알렸어요" : "브리지 알림 소켓이 없어 알리지 못했어요");
    return;
  }
  if (cmd !== "shot" && cmd !== "do") {
    console.error('쓰기: mac-screen shot [사진.jpg] | mac-screen do [--out 사진.jpg] "click X Y" "text 글" "key return" ... | mac-screen notify "글"');
    process.exit(2);
  }
  let out = `${HOME}/.cache/pi-remote/mac-screen.jpg`;
  let actions = args;
  if (cmd === "shot" && args[0]) out = args[0];
  if (cmd === "do" && args[0] === "--out") { out = args[1]; actions = args.slice(2); }
  if (cmd === "shot") actions = [];

  const env = readEnv();
  const require = createRequire(join(HERE, "../server/package.json"));
  const WebSocket = require("ws");
  const { createDeviceStore } = await import(pathToFileURL(join(HERE, "../server/devices.mjs")).href);
  const { ensureCert } = await import(pathToFileURL(join(HERE, "../server/tls.mjs")).href);
  const port = Number(env.PORT || 8787);
  const fingerprint = ensureCert(join(CONFIG_DIR, "tls"))?.fingerprint;
  const opts = { rejectUnauthorized: false, handshakeTimeout: 5000 };
  const pinned = (ws) => {
    const fp = ws._socket?.getPeerCertificate?.()?.fingerprint256?.replace(/:/g, "").toLowerCase();
    return !fingerprint || fp === fingerprint;
  };

  const pair = () => new Promise((res, rej) => {
    const code = createDeviceStore(CONFIG_DIR).startPairing().code;
    const ws = new WebSocket(`wss://127.0.0.1:${port}/pair`, opts);
    ws.on("error", rej);
    ws.on("open", () => {
      if (!pinned(ws)) { ws.close(); return rej(new Error("이 맥의 인증서와 다른 곳이에요")); }
      ws.send(JSON.stringify({ type: "pair", code, name: env.PI_REMOTE_LANG === "en" ? "Claude (Mac Screen tool)" : "Claude(맥 화면 도구)" }));
    });
    ws.on("message", (d) => {
      const r = JSON.parse(String(d));
      ws.close();
      if (!r.token) return rej(new Error(`짝짓기 실패: ${r.reason ?? "?"}`));
      mkdirSync(CONFIG_DIR, { recursive: true });
      writeFileSync(TOKEN_FILE, r.token, { mode: 0o600 });
      res(r.token);
    });
  });

  const session = (token) => new Promise((res, rej) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}/screen`, { ...opts, headers: { Authorization: `Bearer ${token}` } });
    const st = { ws, frames: [], perm: null, info: null, error: null, off: false };
    ws.on("error", rej);
    ws.on("close", (code) => { st.closed = code; if (code === 4001 || code === 4003) rej(Object.assign(new Error("token"), { token: true })); });
    ws.on("message", (d, bin) => {
      if (bin) { st.frames.push(Buffer.from(d)); return; }
      const m = JSON.parse(String(d));
      if (m.type === "screen-perm") st.perm = m;
      else if (m.type === "screen-info") st.info = m;
      else if (m.type === "screen-error") st.error = m.reason;
      else if (m.type === "screen-off") st.off = true;
    });
    ws.on("open", () => {
      if (!pinned(ws)) { ws.close(); return rej(new Error("이 맥의 인증서와 다른 곳이에요")); }
      res(st);
    });
  });

  let token = existsSync(TOKEN_FILE) ? readFileSync(TOKEN_FILE, "utf8").trim() : await pair();
  let st;
  try {
    st = await session(token);
  } catch (e) {
    if (!e.token) throw e;
    unlinkSync(TOKEN_FILE);
    token = await pair();
    st = await session(token);
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (cond, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end && !cond()) await sleep(50);
    return cond();
  };
  await until(() => st.off || st.error || (st.info && st.frames.length) || st.closed, 12000);
  const finish = (code) => { st.ws.close(); process.exitCode = code; };
  if (st.off) { console.error("이 맥은 맥 화면이 꺼져 있어요(PI_REMOTE_SCREEN=1 이 없음)"); return finish(1); }
  if (st.perm && !st.perm.screen) { console.error("브리지(Antenna 연결부)에 화면 기록 권한이 없어요"); return finish(1); }
  if (st.error) { console.error(`맥 화면 오류: ${st.error}`); return finish(1); }
  if (!st.info || !st.frames.length) { console.error("맥 화면을 받지 못했어요"); return finish(1); }
  const { w, h } = st.info;
  const steps = actions.flatMap((a) => parseAction(a, w, h));
  if (steps.length && st.perm && !st.perm.input) { console.error("브리지(Antenna 연결부)에 손쉬운 사용(조작) 권한이 없어요"); return finish(1); }
  for (const m of steps) {
    if (m.wait != null) await sleep(m.wait);
    else { st.ws.send(JSON.stringify(m)); await sleep(m.type === "drag" ? 0 : 250); }
  }
  if (steps.length) await sleep(800);
  // 다음 장면을 달라고 하고, 화면이 그대로라 안 오면 마지막 장면을 쓴다
  const n = st.frames.length;
  st.ws.send(JSON.stringify({ type: "ack" }));
  await until(() => st.frames.length > n, 2500);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, st.frames[st.frames.length - 1]);
  console.log(`사진: ${out} (${w}×${h} 픽셀, 위치는 이 크기 기준)${steps.length ? ` · 동작 ${actions.length}개 함` : ""}`);
  finish(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`오류: ${e.message}`);
    process.exit(1);
  });
}
