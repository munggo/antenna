// 앱 터미널 색을 맥의 iTerm2 기본 프로필에서 읽는지 시험(server/iterm-colors.mjs).
// 진짜 iTerm2 설정은 쓰지 않는다: 가짜 plist 파일(내용은 보지 않음, 바뀜 판단용)과 plutil 대신 부르는 함수로 흉내 낸다
//   node test/iterm-colors.test.mjs
// 작성: 서문교
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { profileColors, readItermColors } from "../server/iterm-colors.mjs";

let fail = 0, n = 0;
const ok = (c, name) => { n++; console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };
const TMP = mkdtempSync(join(tmpdir(), "antenna-iterm-"));

const col = (r, g, b) => ({ "Red Component": r, "Green Component": g, "Blue Component": b, "Color Space": "sRGB" });
function profile(guid, base, extra = {}) {
  const p = { Guid: guid, Name: guid, "Background Color": col(0, 0, 0), "Foreground Color": col(base, base, base), "Cursor Color": col(1, 0, 0) };
  for (let i = 0; i < 16; i++) p[`Ansi ${i} Color`] = col(i / 15, 0, 1 - i / 15);
  return { ...p, ...extra };
}

// 1. 프로필 → 색
const c = profileColors(profile("a", 0.733));
ok(c?.bg === "#000000" && c?.fg === "#BBBBBB" && c?.cursor === "#FF0000", "바탕·글자·커서를 #RRGGBB 로");
ok(c?.ansi.length === 16 && c.ansi[0] === "#0000FF" && c.ansi[15] === "#FF0000", "ANSI 16색 차례대로");
ok(profileColors({ ...profile("a", 0.5), "Ansi 3 Color": undefined }) === null, "색이 하나라도 빠지면 null(앱 기본 색)");
ok(profileColors(null) === null && profileColors({}) === null, "빈 프로필은 null");
const noCursor = profile("a", 0.5);
delete noCursor["Cursor Color"];
ok(profileColors(noCursor)?.cursor === profileColors(noCursor)?.fg, "커서 색이 없으면 글자 색");
const dark = profile("a", 0.5, { "Use Separate Colors for Light and Dark Mode": true, "Background Color (Dark)": col(0.1, 0.1, 0.1), "Background Color (Light)": col(1, 1, 1) });
ok(profileColors(dark)?.bg === "#1A1A1A", "밝은·어두운 색을 따로 쓰면 어두운 쪽(없는 색은 기본 칸)");
ok(profileColors({ ...profile("a", 0.5), "Foreground Color": col(2, -1, 0.5) })?.fg === "#FF0080", "범위를 넘는 값은 0~1 로 자름");

// 2. 설정 파일에서 기본 프로필 고르기(plutil 대신 가짜 함수)
const plist = join(TMP, "com.googlecode.iterm2.plist");
writeFileSync(plist, "x");
let calls = 0;
const fake = (profiles, guid) => (_bin, args) => {
  calls++;
  const key = args[1];
  if (key === "Default Bookmark Guid") { if (!guid) throw new Error("없음"); return guid + "\n"; }
  const i = Number(key.split(".")[1]);
  if (i >= profiles.length) throw new Error("없음");
  return JSON.stringify(profiles[i]);
};
const two = [profile("g1", 0.2), profile("g2", 0.8)];
ok(readItermColors({ plist, run: fake(two, "g2") })?.fg === "#CCCCCC", "Default Bookmark Guid 의 프로필");
utimesSync(plist, new Date(), new Date(Date.now() + 5000));
ok(readItermColors({ plist, run: fake(two, "") })?.fg === "#333333", "기본 프로필 표시가 없으면 첫 프로필");
calls = 0;
readItermColors({ plist, run: fake(two, "") });
ok(calls === 0, "설정 파일이 그대로면 다시 읽지 않음");
utimesSync(plist, new Date(), new Date(Date.now() + 10000));
ok(readItermColors({ plist, run: () => { throw new Error("plutil 실패"); } }) === null, "읽지 못하면 null");
ok(readItermColors({ plist: join(TMP, "none.plist") }) === null, "iTerm2 설정이 없으면 null");

rmSync(TMP, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : `모두 통과(${n}가지)`);
process.exit(fail ? 1 : 0);
