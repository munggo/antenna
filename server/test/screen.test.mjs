// 맥 화면(screen.mjs) 시험: 켜는 설정, 앱 명령 거르기, 도우미 출력 자르기, 연결 흐름(꺼짐·준비·장면·명령·끝),
// 도우미 컴파일(한 번만·소스가 바뀌면 다시·실패), 진짜 Swift 도우미와 끝까지(맥에 넣지 않는 --dry-run).
// 맥 화면을 찍거나 클릭하지 않는다. 실행: node server/test/screen.test.mjs
import { EventEmitter } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachScreen, createFrameReader, ensureHelper, forApp, handleScreen, HELPER_SOURCE, openSettings, screenEnabled, toHelper } from "../screen.mjs";

const T = mkdtempSync(join(tmpdir(), "antenna-screen-"));
let total = 0, fail = 0;
const ok = (c, n) => { total++; if (!c) { fail++; console.log(`실패: ${n}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(20);
  }
  return cond();
}

/** 웹소켓 흉내: 보낸 것을 모아 둠 */
class FakeWs extends EventEmitter {
  OPEN = 1;
  readyState = 1;
  sent = [];       // 글(JSON)
  binary = [];     // 바이너리
  closeCode = null;
  send(data, opts) {
    if (opts?.binary || Buffer.isBuffer(data)) this.binary.push(Buffer.from(data));
    else this.sent.push(JSON.parse(data));
  }
  close(code) {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closeCode = code ?? 1000;
    this.emit("close");
  }
  app(m) { this.emit("message", Buffer.from(JSON.stringify(m)), false); }
  types() { return this.sent.map((m) => m.type); }
}

// ① 켜는 설정
ok(["1", "true", "ON", " yes "].every((v) => screenEnabled({ PI_REMOTE_SCREEN: v })), "1·true·on·yes 는 켬");
ok(["", "0", "false", "no", undefined].every((v) => !screenEnabled({ PI_REMOTE_SCREEN: v })), "비었거나 0·false·no 는 끔(기본 꺼짐)");

// ② 앱 명령 거르기
ok(JSON.stringify(toHelper({ type: "ack" })) === '{"t":"want"}', "받음(ack) → 다음 장면 요청");
ok(JSON.stringify(toHelper({ type: "click", x: 0.5, y: 0.25, button: "right", count: 2 })) === '{"t":"click","x":0.5,"y":0.25,"button":"right","count":2}', "클릭은 그대로");
ok(JSON.stringify(toHelper({ type: "click", x: 3, y: -1 })) === '{"t":"click","x":1,"y":0,"button":"left","count":1}', "범위 밖 위치는 화면 끝으로, 단추·횟수는 기본값");
ok(toHelper({ type: "click", x: "0.5", y: 0.5 }) === null && toHelper({ type: "click", x: NaN, y: 0.5 }) === null, "숫자가 아닌 위치는 버림");
ok(toHelper({ type: "drag", phase: "begin", x: 0.1, y: 0.2 })?.phase === "begin" && toHelper({ type: "drag", phase: "hold", x: 0, y: 0 }) === null, "끌기 단계는 begin·move·end 만");
ok(JSON.stringify(toHelper({ type: "scroll", x: 0.5, y: 0.5, dx: 1e9, dy: -12.6 })) === '{"t":"scroll","x":0.5,"y":0.5,"dx":5000,"dy":-13}', "스크롤 양은 반올림하고 너무 크면 줄임");
ok(toHelper({ type: "text", text: "가".repeat(5000) })?.s.length === 4000 && toHelper({ type: "text", text: "" }) === null, "글은 4000자까지, 빈 글은 버림");
ok(toHelper({ type: "text", text: "😀".repeat(4001) })?.s === "😀".repeat(4000), "글자를 반으로 자르지 않음(이모지)");
ok(toHelper({ type: "text", text: "pw", secret: true })?.secret === true && toHelper({ type: "text", text: "pw", secret: "yes" })?.secret === undefined, "비밀번호 표시는 true 일 때만 넘김");
ok(JSON.stringify(toHelper({ type: "key", key: "Tab", mods: ["cmd", "fn", "shift"] })) === '{"t":"key","key":"tab","mods":["cmd","shift"]}', "키 이름은 소문자로, 모르는 보조 키는 뺌");
ok(toHelper({ type: "key", key: "f13" }) === null && toHelper({ type: "key", key: "../x" }) === null, "모르는 키는 버림");
ok(toHelper({ type: "wake" })?.t === "wake", "깨우기");
ok(toHelper({ type: "request-perm" }) === null, "권한 단추는 도우미에 넘기지 않음(권한 창은 띄우지 않고 브리지가 설정 창을 엶)");
ok(toHelper({ type: "shell", cmd: "rm" }) === null && toHelper(null) === null, "모르는 명령은 버림");

// ③ 도우미 출력 자르기: 조각나 와도, 한 번에 여러 개 와도
const frame = (kind, body) => { const b = Buffer.from(body); const h = Buffer.alloc(5); h.writeUInt32BE(b.length + 1); h[4] = kind; return Buffer.concat([h, b]); };
const got = [];
const read = createFrameReader((k, b) => got.push([k, b.toString()]));
const both = Buffer.concat([frame(1, '{"t":"perm"}'), frame(2, "JPEGDATA")]);
for (const piece of [both.subarray(0, 3), both.subarray(3, 14), both.subarray(14)]) read(piece);
read(Buffer.concat([frame(1, "a"), frame(1, "b")]));
ok(JSON.stringify(got) === JSON.stringify([[1, '{"t":"perm"}'], [2, "JPEGDATA"], [1, "a"], [1, "b"]]), "조각나거나 붙어 온 묶음을 순서대로 자름");
ok(forApp({ t: "perm", screen: true, input: false })?.type === "screen-perm" && forApp({ t: "info", w: 1, h: 2, sw: 3, sh: 4 })?.sw === 3 && forApp({ t: "x" }) === null, "도우미 알림 → 앱 글");

// ── 가짜 컴파일러·가짜 도우미 ──
const NODE = process.execPath;
const COUNT = join(T, "compiles");
const FAKE_HELPER = join(T, "fake-helper.cjs");
writeFileSync(FAKE_HELPER, `
const out = (k, b) => { b = Buffer.from(b); const h = Buffer.alloc(5); h.writeUInt32BE(b.length + 1); h[4] = k; process.stdout.write(Buffer.concat([h, b])); };
out(1, JSON.stringify({ t: "perm", screen: true, input: true }));
out(1, JSON.stringify({ t: "info", w: 1600, h: 1040, sw: 1512, sh: 982 }));
let n = 0, buf = "";
process.stdin.on("data", (d) => {
  buf += d; let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.t === "want") out(2, Buffer.from([0xff, 0xd8, ++n]));
    else if (m.t === "wake") process.exit(3);
    else out(1, JSON.stringify({ ...(m.t === "text" ? { length: m.s.length } : m), t: "did", do: m.t }));
  }
});
process.stdin.on("end", () => process.exit(0));
`);
const FAKE_SWIFTC = join(T, "fake-swiftc.mjs");
writeFileSync(FAKE_SWIFTC, `
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2), out = a[a.indexOf("-o") + 1], src = a[a.length - 1];
appendFileSync(${JSON.stringify(COUNT)}, "x");
if (readFileSync(src, "utf8").includes("BROKEN")) { console.error("error: broken source"); process.exit(1); }
writeFileSync(out, "#!/bin/sh\\nexec ${NODE} ${FAKE_HELPER.replace(/"/g, '\\"')} \\"$@\\"\\n"); chmodSync(out, 0o755);
`);
const SRC = join(T, "src.swift");
writeFileSync(SRC, "// v1\n");
const DIR = join(T, "bin");
const compiler = [NODE, FAKE_SWIFTC];
const compiles = () => (existsSync(COUNT) ? readFileSync(COUNT, "utf8").length : 0);

// ④ 꺼져 있으면: 알리고 닫음(도우미를 컴파일하지 않음)
let ws = new FakeWs();
await handleScreen(ws, { enabled: false, dir: DIR, source: SRC, compiler });
await until(() => ws.readyState !== 1);
ok(ws.types().join() === "screen-off" && ws.readyState === 3 && compiles() === 0, "맥 설정에서 꺼져 있으면 꺼짐을 알리고 닫음");

// ⑤ 켜져 있으면: 처음엔 컴파일하고 흐름 시작
const logs = [];
ws = new FakeWs();
await handleScreen(ws, { enabled: true, dir: DIR, source: SRC, compiler, log: (t) => logs.push(t) });
await until(() => ws.types().includes("screen-info") && ws.binary.length === 0);
ok(compiles() === 1, "처음 쓸 때 도우미를 컴파일");
ok(ws.types().includes("screen-perm") && ws.sent.find((m) => m.type === "screen-info")?.w === 1600, "권한·화면 크기를 앱에 알림");
ws.app({ type: "ack" });
await until(() => ws.binary.length === 1);
ws.app({ type: "ack" });
await until(() => ws.binary.length === 2);
ok(ws.binary.length === 2 && ws.binary[1][2] === 2, "앱이 받았다고 할 때마다 장면을 바이너리로 보냄");
ws.app({ type: "click", x: 0.5, y: 0.5 });
ws.app({ type: "text", text: "secret-pass-123" });
ws.app({ type: "shell", cmd: "rm -rf /" });
ws.emit("message", Buffer.from([1, 2, 3]), true);
await until(() => ws.sent.filter((m) => m.type === "screen-did").length >= 2);
const dids = ws.sent.filter((m) => m.type === "screen-did");
ok(dids.length === 2 && dids[0].do === "click" && dids[1].do === "text" && dids[1].length === 15, "거른 명령만 도우미에 넘김(모르는 명령·바이너리는 버림)");
ok(!logs.join("\n").includes("secret-pass") && !JSON.stringify(ws.sent).includes("secret-pass"), "입력한 글은 기록·앱 글 어디에도 남기지 않음");
const helpers = () => spawnSync("pgrep", ["-f", FAKE_HELPER], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).length;
ok(helpers() === 1, "열려 있는 동안 도우미 하나");
ws.close();
await until(() => helpers() === 0);
ok(helpers() === 0 && !logs.some((l) => l.includes("도우미가 끝남")), "앱이 닫으면 도우미를 끔(먼저 끝난 것으로 알리지 않음)");
ok(logs.includes("맥 화면 시작") && logs.includes("맥 화면 끝"), "시작·끝만 기록");

// ⑤-2 권한 단추: 빠진 권한의 설정 창을 열고 폴더 경로를 클립보드에(맥에 실제로 열지 않게 run 을 흉내)
{
  const calls = [];
  const run = (cmd, args) => {
    const c = new EventEmitter();
    c.stdin = { on() {}, end: (t) => calls.push([cmd, "입력", t]) };
    calls.push([cmd, ...args]);
    return c;
  };
  const folder = openSettings("input", { exec: "/x/Application Support/Antenna/Antenna 연결부", run });
  ok(folder === "/x/Application Support/Antenna/", "돌려주는 값은 권한을 받을 프로그램이 든 폴더");
  ok(calls.some((c) => c[0] === "/usr/bin/open" && c[1].endsWith("Privacy_Accessibility")), "손쉬운 사용 설정 창을 엶");
  ok(calls.some((c) => c[0] === "/usr/bin/pbcopy" && c[1] === "입력" && c[2] === folder), "폴더 경로를 클립보드에 넣음");
  calls.length = 0;
  openSettings("screen", { exec: "/a/b", run });
  ok(calls.some((c) => c[0] === "/usr/bin/open" && c[1].endsWith("Privacy_ScreenCapture")), "화면 기록 설정 창을 엶");
}
for (const [perm, want] of [[{ screen: false, input: false }, "screen"], [{ screen: true, input: false }, "input"], [{ screen: false, input: true }, "screen"]]) {
  const PH = join(T, `perm-${want}-${perm.screen}.cjs`);
  writeFileSync(PH, `const b = Buffer.from(JSON.stringify(${JSON.stringify({ t: "perm", ...perm })})); const h = Buffer.alloc(5); h.writeUInt32BE(b.length + 1); h[4] = 1;
process.stdout.write(Buffer.concat([h, b])); process.stdin.on("data", (d) => process.stdout.write("")); process.stdin.on("end", () => process.exit(0));`);
  const asked = [];
  ws = new FakeWs();
  attachScreen(ws, { spawnHelper: () => spawn(NODE, [PH], { stdio: ["pipe", "pipe", "ignore"] }), settings: (pane) => { asked.push(pane); return "/f/"; } });
  await until(() => ws.types().includes("screen-perm"));
  ws.app({ type: "request-perm" });
  await until(() => ws.types().includes("screen-settings"));
  const m = ws.sent.find((x) => x.type === "screen-settings");
  ok(asked.join() === want && m?.pane === want && m?.folder === "/f/", `권한(화면 ${perm.screen}·조작 ${perm.input})이면 ${want} 설정 창을 열고 앱에 알림`);
  ws.close();
}

// ⑥ 두 번째부터는 컴파일하지 않음, 도우미가 먼저 끝나면 앱에 알리고 닫음
ws = new FakeWs();
await handleScreen(ws, { enabled: true, dir: DIR, source: SRC, compiler, log: (t) => logs.push(t) });
await until(() => ws.types().includes("screen-info"));
ok(compiles() === 1 && !ws.types().includes("screen-building"), "이미 컴파일한 도우미는 다시 컴파일하지 않음(준비 중 알림도 없음)");
ws.app({ type: "wake" });   // 가짜 도우미는 깨우기를 받으면 끝남
await until(() => ws.readyState === 3);
ok(ws.types().includes("screen-error") && ws.sent.find((m) => m.type === "screen-error").reason === "helper-exit" && ws.closeCode === 1011, "도우미가 먼저 끝나면 앱에 알리고 닫음");

// ⑦ 소스가 바뀌면 다시 컴파일하고 예전 것은 지움, 동시에 열어도 한 번만
writeFileSync(SRC, "// v2\n");
const [a, b] = await Promise.all([ensureHelper({ dir: DIR, source: SRC, compiler }), ensureHelper({ dir: DIR, source: SRC, compiler })]);
ok(a === b && compiles() === 2, "소스가 바뀌면 다시 컴파일(동시에 불러도 한 번)");
ok(readdirSync(DIR).filter((f) => f.startsWith("antenna-screen-")).length === 1, "예전 도우미는 지움");

// ⑧ 컴파일이 실패하면: 앱에 알리고 닫음, 오래 걸리면 준비 중이라고 알림
writeFileSync(SRC, "// BROKEN\n");
ws = new FakeWs();
const slowCompiler = ["/bin/sh", "-c", `sleep 0.6; exec "${NODE}" "${FAKE_SWIFTC}" "$@"`, "sh"];
await handleScreen(ws, { enabled: true, dir: DIR, source: SRC, compiler: slowCompiler, log: (t) => logs.push(t) });
await until(() => ws.readyState === 3);
ok(ws.types().join() === "screen-building,screen-error" && ws.sent[1].reason === "build", "컴파일이 오래 걸리면 준비 중이라고 알리고, 실패하면 알리고 닫음");
ok(logs.some((l) => l.includes("broken source")), "컴파일 실패 까닭을 기록");

// ⑧-2 시험용 도우미(helper)를 주면 컴파일하지 않고 그것을 띄움(앱 화면 시험이 맥 화면을 찍거나 클릭하지 않게)
const WRAP = join(T, "wrap.sh");
writeFileSync(WRAP, `#!/bin/sh\nexec "${NODE}" "${FAKE_HELPER}" "$@"\n`, { mode: 0o755 });
const before = compiles();
ws = new FakeWs();
await handleScreen(ws, { enabled: true, dir: join(T, "unused"), source: SRC, compiler, helper: WRAP });
await until(() => ws.types().includes("screen-info"));
ok(ws.types().includes("screen-info") && compiles() === before && !existsSync(join(T, "unused")), "시험용 도우미를 주면 컴파일하지 않고 그것을 띄움");
ws.close();

// ⑨ 진짜 Swift 도우미(맥에 넣지 않는 --dry-run, 화면도 찍지 않음): 브리지 → 도우미 → 브리지 끝까지
const swiftc = spawnSync("xcrun", ["--find", "swiftc"], { encoding: "utf8" });
if (swiftc.status !== 0) {
  console.log("건너뜀: swiftc 가 없어 진짜 도우미 시험은 하지 않음");
} else {
  const realDir = join(T, "real");
  const bin = await ensureHelper({ dir: realDir, source: HELPER_SOURCE });
  ws = new FakeWs();
  const { spawn } = await import("node:child_process");
  attachScreen(ws, { spawnHelper: () => spawn(bin, ["--dry-run", "--no-capture"], { stdio: ["pipe", "pipe", "ignore"] }) });
  await until(() => ws.types().includes("screen-perm"));
  ws.app({ type: "click", x: 0.5, y: 0.5, count: 2 });
  ws.app({ type: "scroll", x: 0, y: 0, dx: 0, dy: 40 });
  ws.app({ type: "key", key: "space", mods: ["cmd"] });
  ws.app({ type: "text", text: "비밀번호123" });
  ws.app({ type: "text", text: "Pw! 12", secret: true });
  await until(() => ws.sent.filter((m) => m.type === "screen-did").length >= 5);
  const d = ws.sent.filter((m) => m.type === "screen-did");
  ok(d[0]?.do === "click" && d[0].count === 2 && d[0].x > 0 && d[0].y > 0, `진짜 도우미: 클릭 위치를 맥 화면 점으로(${d[0]?.x},${d[0]?.y})`);
  ok(d[1]?.do === "scroll" && d[1].dy === 40, "진짜 도우미: 스크롤");
  ok(d[2]?.do === "key" && d[2].code === 49 && d[2].mods.join() === "cmd", "진짜 도우미: ⌘Space(스포트라이트) 키 번호");
  ok(d[3]?.do === "text" && d[3].length === 7 && !JSON.stringify(ws.sent).includes("비밀번호"), "진짜 도우미: 글은 길이만 알리고 내용은 내보내지 않음");
  ok(d[4]?.do === "secret" && d[4].length === 6 && !JSON.stringify(ws.sent).includes("Pw!"), "진짜 도우미: 비밀번호는 한 글자씩 넣는 쪽으로, 길이만 알림");
  ws.close();
}

rmSync(T, { recursive: true, force: true });
console.log(fail ? `${total}가지 가운데 ${fail}가지 실패` : `${total}가지 통과`);
process.exit(fail ? 1 : 0);
