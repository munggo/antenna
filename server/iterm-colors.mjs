/**
 * 맥의 iTerm2 기본 프로필 색을 읽어 앱 터미널 화면에 같은 색을 쓰게 한다(12-09 사용자: 'iTerm2 에서 설정한 색과 거의 같게').
 * 결과: { bg, fg, cursor, ansi: [16개] } (#RRGGBB). iTerm2 가 없거나 읽지 못하면 null(앱은 자기 기본 색).
 * 설정 파일이 바뀌지 않았으면 지난 결과를 그대로 쓴다(접속할 때마다 부름)
 * 작성: 서문교
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const ITERM_PLIST = join(homedir(), "Library/Preferences/com.googlecode.iterm2.plist");

const hex = (c) => {
  if (!c || typeof c !== "object" || !("Red Component" in c)) return null;
  const v = (k) => Math.round(Math.max(0, Math.min(1, Number(c[`${k} Component`]) || 0)) * 255).toString(16).padStart(2, "0");
  return `#${v("Red")}${v("Green")}${v("Blue")}`.toUpperCase();
};

/** 프로필 하나(plist 를 JSON 으로 옮긴 것) → 색 묶음. 밝은·어두운 화면 색을 따로 쓰는 프로필이면 어두운 쪽(앱 터미널은 늘 어두움) */
export function profileColors(p) {
  if (!p || typeof p !== "object") return null;
  const dark = p["Use Separate Colors for Light and Dark Mode"] === true;
  const get = (name) => hex((dark && p[`${name} (Dark)`]) || p[name]);
  const ansi = Array.from({ length: 16 }, (_, i) => get(`Ansi ${i} Color`));
  const bg = get("Background Color"), fg = get("Foreground Color");
  if (!bg || !fg || ansi.some((a) => !a)) return null;
  return { bg, fg, cursor: get("Cursor Color") ?? fg, ansi };
}

let cache = { key: "", value: null };

/** 기본 프로필(Default Bookmark Guid, 없으면 첫 프로필)의 색. run 은 시험에서 바꿔 끼움 */
export function readItermColors({ plist = ITERM_PLIST, run = execFileSync } = {}) {
  let key;
  try {
    const st = statSync(plist);
    key = `${plist}:${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
  if (cache.key === key) return cache.value;
  const plutil = (...a) => run("/usr/bin/plutil", [...a, "-o", "-", plist], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
  let value = null;
  try {
    let guid = "";
    try { guid = String(plutil("-extract", "Default Bookmark Guid", "raw")).trim(); } catch { /* 없으면 첫 프로필 */ }
    let first = null;
    for (let i = 0; i < 100; i++) {
      let p;
      try { p = JSON.parse(plutil("-extract", `New Bookmarks.${i}`, "json")); } catch { break; }
      if (i === 0) first = p;
      if (guid && p?.Guid === guid) { first = p; break; }
    }
    value = profileColors(first);
  } catch {
    value = null;
  }
  cache = { key, value };
  return value;
}
