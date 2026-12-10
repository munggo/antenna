/**
 * iCloud 암호 크롬 확장의 확인 코드를 저절로 넣는다(12-10 사용자: 폰으로 맥 화면을 보다가 이 창에서 멈춤 → "이 화면에서도 너가 자동으로 입력하도록").
 * 크롬의 'iCloud 암호' 확장이 '암호 자동 완성 활성화'를 시작하면 맥은 6자리 확인 코드를 작은 창(암호 확장 보조 프로그램)에 보여 주고,
 * 확장 창의 여섯 칸에 그 코드를 넣어야 이어진다. 폰으로 맥을 다루거나 Claude 탭이 로그인하는 중에는 번거로우므로 브리지가 넣는다.
 * - 감지: 권한 창 감시(mac-prompts)가 5초마다 읽는 창 목록에 그 프로그램의 창(작은 표시가 아닌 것)이 있으면
 * - 코드: 손쉬운 사용(System Events)으로 그 창의 글을 읽어, 빈칸을 뺀 숫자 6자리 하나를 찾는다(없거나 둘 이상이면 넣지 않음)
 * - 넣기: 앞 프로그램이 크롬이고(확장 창의 첫 칸에 커서가 있음) 막 키보드·마우스를 쓰는 중이 아닐 때 한 글자씩 키로 넣는다.
 *   같은 코드는 한 번만, 코드가 뜬 지 1분이 지나면 넣지 않는다(다른 일로 넘어갔을 수 있음). Enter·'완료'는 누르지 않는다
 * - 코드 값은 기록에 남기지 않는다. PI_REMOTE_ICLOUD_CODE=0 이면 끈다(bridge.mjs)
 * 작성: 서문교
 */
import { execFile } from "node:child_process";

export const HELPER_ID = "com.apple.PasswordManagerBrowserExtensionHelper";
/** 창 목록에 찍히는 그 프로그램 이름(맥 언어에 따라 다름) */
export const HELPER_OWNERS = new Set(["PasswordManagerBrowserExtensionHelper", "Passwords Extension Helper", "암호 확장 보조 프로그램"]);
export const CHROME_ID = "com.google.Chrome";
/** 화면 파일의 자리 표시('1 2 3   4 5 6'): 아직 코드가 채워지지 않은 것 */
const PLACEHOLDER = "123456";

/** 창 목록 중 확인 코드 창(작은 표시가 아닌 것). 12-10 실제 맥: 이 창은 목록에 프로그램 이름이 빠져 있어 번들 ID 로 찾는다(mac-prompts JXA 가 채움) */
export function codeWindows(list) {
  return (Array.isArray(list) ? list : []).filter((w) => (HELPER_OWNERS.has(w?.owner) || w?.bundle === HELPER_ID) && w.w >= 200 && w.h >= 100);
}

/** 창의 글들 → 확인 코드(숫자 6자리) | null. 빈칸을 빼고 숫자 6자리뿐인 글이 딱 하나일 때만 */
export function findCode(texts) {
  const hits = new Set();
  for (const t of Array.isArray(texts) ? texts : []) {
    const s = String(t ?? "").replace(/\s+/g, "");
    if (/^\d{6}$/.test(s) && s !== PLACEHOLDER) hits.add(s);
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/**
 * 감시: 창 목록을 받을 때마다 tick(창 목록) 을 부른다.
 * readCode() → 창의 글 배열, frontApp() → 앞 프로그램 번들 ID, idleSec() → 마지막 키보드·마우스 뒤 초(모르면 null),
 * type(code) → 키로 넣기, log(글)
 */
export function createCodeWatch({ readCode, frontApp, idleSec = () => null, type, log = () => {}, now = Date.now, maxAgeMs = 60_000 }) {
  let seen = "";      // 지금 창의 코드
  let since = 0;      // 그 코드를 처음 본 때
  let typed = "";     // 넣은 코드
  let noted = new Set();
  let busy = false;
  const once = (key, text) => {
    if (noted.has(key)) return;
    noted.add(key);
    log(text);
  };
  return async function tick(wins) {
    if (busy) return;
    busy = true;
    try {
      if (!codeWindows(wins).length) {
        if (typed) log("iCloud 암호 확인 코드 창이 닫힘(넣은 뒤)");
        seen = "";
        since = 0;
        typed = "";
        noted = new Set();
        return;
      }
      const code = findCode(await readCode());
      if (!code) return once("nocode", "iCloud 암호 확인 코드 창이 떴지만 코드를 읽지 못함");
      if (code !== seen) {   // 새 코드(확장이 다시 물음)
        seen = code;
        since = now();
        noted = new Set();
      }
      if (code === typed) return once("stay", "확인 코드를 넣었는데 창이 아직 떠 있음");
      if (now() - since > maxAgeMs) return once("old", "확인 코드 창이 1분 넘게 떠 있어 넣지 않음");
      if ((await frontApp()) !== CHROME_ID) return once("front", "확인 코드 창: 크롬이 앞에 있지 않아 기다림");
      const idle = await idleSec();
      if (idle !== null && idle < 1.5) return;   // 키보드·마우스를 막 쓰는 중: 다음 차례에
      await type(code);
      typed = code;
      log("iCloud 암호 확인 코드를 크롬 확장 창에 넣음");
    } finally {
      busy = false;
    }
  };
}

// --- 실제 맥 ---

function osa(args, timeout = 10_000) {
  return new Promise((resolve) => {
    execFile("/usr/bin/osascript", args, { encoding: "utf8", timeout }, (err, out) => resolve(err ? null : out));
  });
}

/** 확인 코드 창의 글(값·이름·설명)을 모두 읽는다. 못 읽으면 [] */
export const READ_JXA = `function run(argv) {
  const out = [];
  const ps = Application("System Events").processes.whose({ bundleIdentifier: argv[0] })();
  for (const p of ps) for (const w of p.windows()) {
    for (const e of [w, ...w.entireContents()]) {
      for (const k of ["value", "name", "description"]) {
        try { const v = e[k](); if (v !== null && v !== undefined && v !== "") out.push(String(v)); } catch (x) {}
      }
    }
  }
  return JSON.stringify(out);
}`;
export async function readHelperCode(id = HELPER_ID) {
  const out = await osa(["-l", "JavaScript", "-e", READ_JXA, id]);
  try {
    return out ? JSON.parse(out) : [];
  } catch {
    return [];
  }
}

/** 앞 프로그램의 번들 ID(권한 필요 없음) */
export async function frontApp() {
  const out = await osa(["-l", "JavaScript", "-e", 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.js'], 5000);
  return out ? out.trim() : "";
}

/** 숫자를 한 글자씩 키로 넣는다(여섯 칸이 한 칸씩 넘어가도록 사이를 둠). 숫자가 아니면 넣지 않음 */
export const TYPE_AS = `on run argv
  tell application "System Events"
    repeat with ch in characters of (item 1 of argv)
      keystroke (ch as text)
      delay 0.08
    end repeat
  end tell
end run`;
export async function typeCode(code) {
  if (!/^\d{6}$/.test(String(code))) return false;
  return (await osa(["-e", TYPE_AS, String(code)])) !== null;
}
