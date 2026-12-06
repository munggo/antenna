// Claude 의 맥 화면 도구(claude-remote/mac-screen.mjs) 시험: 동작 글 → 브리지 명령(사진 픽셀 → 0~1), 키 이름, 폰 알림.
// 맥 화면을 찍거나 누르지 않는다. 실행: node claude-remote/test/mac-screen.test.mjs
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const T = mkdtempSync("/tmp/ams-");   // 맥의 소켓 경로는 104자까지라 짧은 곳에
process.env.HOME = T;   // 알림 소켓을 가짜 홈에서 찾게(가져오기 전에 바꿈)
const { notifyPhone, parseAction, parseKey } = await import("../mac-screen.mjs");
let total = 0, fail = 0;
const ok = (c, n) => { total++; if (!c) { fail++; console.log(`실패: ${n}`); } };
const throws = (f) => { try { f(); return false; } catch { return true; } };
const J = (v) => JSON.stringify(v);

// 키 이름
ok(J(parseKey("cmd+shift+G")) === '{"key":"g","mods":["cmd","shift"]}', "보조 키+글자(대소문자 무시)");
ok(J(parseKey("esc")) === '{"key":"escape","mods":[]}' && parseKey("enter").key === "return" && parseKey("backspace").key === "delete", "흔한 다른 이름(esc·enter·backspace)");
ok(J(parseKey("ctrl+opt+alt+left")) === '{"key":"left","mods":["control","option"]}', "보조 키 다른 이름·겹친 것은 한 번");
ok(throws(() => parseKey("f13")) && throws(() => parseKey("hyper+a")) && throws(() => parseKey("")), "모르는 키·보조 키는 오류");

// 동작 → 명령(사진 1600×1000 기준)
const W = 1600, H = 1000;
ok(J(parseAction("click 800 250", W, H)) === '[{"type":"click","x":0.5,"y":0.25,"button":"left","count":1}]', "클릭: 사진 픽셀 → 0~1");
ok(parseAction("rclick 0 0", W, H)[0].button === "right" && parseAction("dclick 1 1", W, H)[0].count === 2, "오른쪽 클릭·더블 클릭");
ok(J(parseAction("click 3200 -5", W, H)[0]) === '{"type":"click","x":1,"y":0,"button":"left","count":1}', "사진 밖 위치는 끝으로");
const drag = parseAction("drag 0 0 1600 1000", W, H).filter((m) => m.type);
ok(drag[0].phase === "begin" && drag.at(-1).phase === "end" && drag.at(-1).x === 1 && drag.length === 12, "끌기: 시작·중간 10번·끝");
ok(J(parseAction("scroll 800 500 -300", W, H)) === '[{"type":"scroll","x":0.5,"y":0.5,"dx":0,"dy":-300}]', "스크롤");
ok(J(parseAction("key cmd+space", W, H)) === '[{"type":"key","key":"space","mods":["cmd"]}]', "키");
ok(J(parseAction("text hello  세상 ", W, H)) === '[{"type":"text","text":"hello  세상"}]', "글은 첫 칸 뒤 그대로(앞뒤 빈칸만 뺌)");
ok(J(parseAction("wake", W, H)) === '[{"type":"wake"}]' && parseAction("wait 1.5", W, H)[0].wait === 1500 && parseAction("wait 99", W, H)[0].wait === 30000, "깨우기·기다리기(30초까지)");
ok(["click 1", "click a b", "text", "jump 1 2", "drag 1 2 3"].every((s) => throws(() => parseAction(s, W, H))), "모자라거나 모르는 동작은 오류");

// 폰 알림: 브리지 알림 소켓에 한 줄
const sockDir = join(T, ".cache/pi-remote");
const { mkdirSync } = await import("node:fs");
mkdirSync(sockDir, { recursive: true });
const got = [];
const srv = createServer((c) => { let b = ""; c.on("data", (d) => { b += d; }); c.on("end", () => got.push(b)); });
await new Promise((r) => srv.listen(join(sockDir, "notify-sess.sock"), r));
const sent = await notifyPhone("암호 창이 떠 있어요", { env: { PI_REMOTE_LANG: "ko" }, info: { session: "sess", win: 3 } });
await new Promise((r) => setTimeout(r, 200));
const m = got[0] ? JSON.parse(got[0]) : {};
ok(sent && m.kind === "prompt" && m.body === "암호 창이 떠 있어요" && m.window === 3 && m.title === "맥에서 확인이 필요해요" && m.open === "screen-secret", "알림 소켓에 알림 한 줄(제목·글·탭 번호·맥 화면 열기)");
ok((await notifyPhone("x", { env: {}, info: { session: "none", win: 1 } })) === false, "브리지가 없으면 알리지 못했다고 돌려줌");
srv.close();
rmSync(T, { recursive: true, force: true });
console.log(fail ? `${fail}가지 실패 / ${total}가지` : `${total}가지 통과`);
process.exit(fail ? 1 : 0);
