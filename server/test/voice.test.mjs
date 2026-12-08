// 음성 입력(voice.mjs) 시험: uv 찾기, 언어 코드 거르기, 힌트 문장, 받아쓰기 프로그램 관리
// (한 번만 띄우기·동시 요청·죽으면 다시 띄우기·시간 초과·쓰지 않으면 끄기·묶음째 끄기), 녹음 파일 지우기, 기록에 글을 남기지 않기.
// 진짜 Whisper 대신 흉내 프로그램을 쓴다(모델을 띄우지 않음). 실행: node server/test/voice.test.mjs
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createVoice, findUv, voiceHint, voiceLang, VOICE_MAX_BYTES } from "../voice.mjs";

const T = mkdtempSync(join(tmpdir(), "antenna-voice-"));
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
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };

// ── 흉내 받아쓰기 프로그램: 녹음 내용으로 동작을 고른다(die 면 죽고, slow 면 답하지 않고, err 면 오류)
const FAKE = join(T, "fake-stt.mjs");
writeFileSync(FAKE, `
import { readFileSync, statSync, appendFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const log = process.env.FAKE_LOG;
appendFileSync(log, "start " + process.pid + "\\n");
// uv 밑의 파이썬처럼 자식 프로세스 하나를 둔다(묶음째 끄는지 보려고)
const kid = spawn("sleep", ["60"], { stdio: "ignore" });
appendFileSync(log, "kid " + kid.pid + "\\n");
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
setTimeout(() => say({ ready: true, ms: 1 }), Number(process.env.FAKE_READY_MS || 0));
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const q = JSON.parse(line);
  let body = "";
  try { body = readFileSync(q.path, "utf8"); } catch (e) { return say({ id: q.id, error: "파일 없음" }); }
  const mode = (statSync(q.path).mode & 0o777).toString(8);
  if (body === "die") { process.stderr.write("Traceback\\nRuntimeError: 흉내로 죽음\\n"); process.exit(3); }
  if (body === "slow") return;
  if (body === "err") return say({ id: q.id, error: "흉내 오류" });
  say({ id: q.id, text: "글:" + body + "|" + q.lang + "|" + q.hint + "|" + mode + "|" + q.path.split(".").pop(), ms: 1, peak: 0.1 });
});
rl.on("close", () => { kid.kill(); process.exit(0); });
`);
const LOG = join(T, "fake.log");
const starts = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter((l) => l.startsWith("start ")).length : 0);
const kids = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter((l) => l.startsWith("kid ")).map((l) => Number(l.slice(4))) : []);
const DIR = join(T, "voice");
const WORDS = join(T, "words.txt");
const logs = [];
function make(extra = {}, env = {}) {
  return createVoice({
    command: [process.execPath, FAKE], dir: DIR, wordsFile: WORDS, log: (m) => logs.push(m),
    env: { ...process.env, FAKE_LOG: LOG, ...env }, ...extra,
  });
}
const audio = (s) => Buffer.from(s, "utf8");

// ── uv 찾기
{
  const has = (set) => (p) => set.includes(p);
  ok(findUv({ PI_REMOTE_UV: "/x/uv" }, has(["/x/uv", "/h/.local/bin/uv"]), "/h") === "/x/uv", "uv: 설정한 경로가 먼저");
  ok(findUv({}, has(["/h/.local/bin/uv", "/opt/homebrew/bin/uv"]), "/h") === "/h/.local/bin/uv", "uv: 설치 프로그램 자리(~/.local/bin)");
  ok(findUv({ PATH: "/a:/b" }, has(["/b/uv"]), "/h") === "/b/uv", "uv: PATH 에서");
  ok(findUv({ PATH: "/a" }, has([]), "/h") === null, "uv: 없으면 null");
}

// ── 언어 코드·힌트
{
  ok(voiceLang("ko") === "ko" && voiceLang("en") === "en", "언어: ko·en 그대로");
  ok(voiceLang("ko-KR") === null && voiceLang("../x") === null && voiceLang(3) === null && voiceLang(undefined) === null, "언어: 이상한 값은 null(모델이 알아냄)");
  ok(voiceHint("ko", WORDS).includes("TestFlight") && voiceHint("ko", WORDS).includes("커밋"), "힌트: 한국어 기본 문장");
  ok(voiceHint("en", WORDS).startsWith("Asking Claude Code"), "힌트: 영어 기본 문장");
  ok(voiceHint("ja", WORDS) === "" && voiceHint(null, WORDS) === "", "힌트: 기본 문장이 없는 언어는 빈 힌트");
  writeFileSync(WORDS, "# 메모 줄\n노션\n\n  Supabase  \n");
  const h = voiceHint("ko", WORDS);
  ok(h.endsWith("노션, Supabase") && !h.includes("메모 줄"), "힌트: 낱말 파일을 뒤에 붙이고 메모·빈 줄은 뺌");
  ok(voiceHint("ja", WORDS) === "노션, Supabase", "힌트: 기본 문장이 없어도 낱말은 씀");
  writeFileSync(WORDS, Array.from({ length: 80 }, (_, i) => `낱말${i}`).join("\n"));
  const long = voiceHint("ko", WORDS);
  ok(long.length === 400 && long.endsWith("낱말79"), "힌트: 400자로 줄이되 뒤(사용자 낱말)를 남김");
  writeFileSync(WORDS, "");
}

// ── 받아쓰기: 성공, 녹음 파일 지우기·권한, 한 번만 띄우기
{
  const v = make();
  v.warm();
  await until(() => starts() === 1);
  const r = await v.transcribe({ data: audio("안녕"), name: "voice.m4a", lang: "ko" });
  const [body, lang, hint, mode, ext] = r.text.slice(2).split("|");
  ok(body === "안녕" && lang === "ko" && hint.includes("TestFlight"), "받아쓰기: 글·언어·힌트가 프로그램에 감");
  ok(mode === "600" && ext === "m4a", "받아쓰기: 녹음 파일은 나만 읽게(600) 저장");
  ok((statSync(DIR).mode & 0o777) === 0o700, "받아쓰기: 녹음 폴더는 나만(700)");
  ok(readdirSync(DIR).length === 0, "받아쓰기: 받아쓴 뒤 녹음 파일을 지움");
  ok(starts() === 1, "받아쓰기: 미리 띄운 프로그램을 그대로 씀(한 번만 띄움)");
  const both = await Promise.all([v.transcribe({ data: audio("하나") }), v.transcribe({ data: audio("둘"), lang: "ko-KR" })]);
  ok(both[0].text.startsWith("글:하나|null|") && both[1].text.startsWith("글:둘|null|"), "동시 두 개: 각자 맞는 글, 언어가 없거나 이상하면 null");
  ok(starts() === 1, "동시 두 개: 프로그램은 하나");
  const caf = await v.transcribe({ data: audio("c"), name: "rec.caf" });
  const exe = await v.transcribe({ data: audio("e"), name: "x.exe" });
  ok(caf.text.endsWith("|caf") && exe.text.endsWith("|m4a"), "확장자: 아는 것만 쓰고 나머지는 m4a");
  ok(!logs.some((l) => l.includes("안녕") || l.includes("하나")), "기록: 받아쓴 글은 남기지 않음(길이만)");
  ok(logs.some((l) => /받아씀: 0KB → \d+자/.test(l)), "기록: 크기·글자 수·걸린 시간");
  const e1 = await rejects(v.transcribe({ data: Buffer.alloc(0) }));
  const e2 = await rejects(v.transcribe({ data: Buffer.alloc(VOICE_MAX_BYTES + 1) }));
  ok(/비었어요|empty/.test(e1?.message) && /너무 길어요|too long/.test(e2?.message), "빈 녹음·너무 큰 녹음은 오류");
  const e3 = await rejects(v.transcribe({ data: audio("err") }));
  ok(e3?.message === "흉내 오류" && v.state().running, "프로그램이 알린 오류는 그대로, 프로그램은 계속 돎");
  v.stop("시험");
  await until(() => kids().every((p) => !alive(p)));
  ok(!v.state().running && kids().every((p) => !alive(p)), "끄기: 입력을 닫으면 프로그램이 스스로 끝남");
}

// ── 프로그램이 죽으면: 그 요청은 오류, 다음 요청은 새로 띄움
{
  rmSync(LOG, { force: true });
  const v = make();
  const e = await rejects(v.transcribe({ data: audio("die") }));
  ok(/멈췄어요|stopped/.test(e?.message) && e.message.includes("흉내로 죽음"), "죽음: 까닭(마지막 오류 줄)과 함께 오류");
  ok(readdirSync(DIR).length === 0, "죽음: 녹음 파일은 지움");
  const r = await v.transcribe({ data: audio("다시") });
  ok(r.text.startsWith("글:다시") && starts() === 2, "죽음: 다음 요청은 새로 띄워 받아씀");
  v.stop();
}

// ── 시간 초과: 답이 없으면 오류, 준비가 너무 늦으면 묶음째 끔
{
  rmSync(LOG, { force: true });
  const v = make({ replyMs: 300 });
  const e = await rejects(v.transcribe({ data: audio("slow") }));
  ok(/너무 오래|too long/.test(e?.message) && readdirSync(DIR).length === 0, "답 없음: 오류, 녹음 파일은 지움");
  const r = await v.transcribe({ data: audio("뒤") });
  ok(r.text.startsWith("글:뒤"), "답 없음: 그 뒤 요청은 받아씀");
  v.stop();

  rmSync(LOG, { force: true });
  const late = make({ readyMs: 300 }, { FAKE_READY_MS: "5000" });
  const e2 = await rejects(late.transcribe({ data: audio("x") }));
  ok(/준비가 너무 오래|too long/.test(e2?.message), "준비가 늦음: 오류");
  ok(await until(() => kids().length === 1 && !alive(kids()[0]), 3000), "준비가 늦음: 자식 프로세스까지 묶음째 끔(uv 밑의 파이썬이 남지 않게)");
  ok(!late.state().running, "준비가 늦음: 다음 요청 때 새로 띄움");
}

// ── 쓰지 않으면 끄기, 받아쓰는 중이면 미루기, 끈 직후 요청
{
  rmSync(LOG, { force: true });
  const v = make({ idleMs: 300 });
  await v.transcribe({ data: audio("a") });
  ok(v.state().running, "쉬기: 받아쓴 직후에는 떠 있음");
  ok(await until(() => !v.state().running, 3000), "쉬기: 정한 시간 동안 안 쓰면 끔");
  ok(await until(() => kids().every((p) => !alive(p)), 3000), "쉬기: 끈 뒤 프로세스가 남지 않음");
  ok(logs.some((l) => l.includes("1시간 쓰지 않음")), "쉬기: 끈 까닭을 기록");

  rmSync(LOG, { force: true });
  const busy = make({ idleMs: 200, replyMs: 1500 });
  const slow = rejects(busy.transcribe({ data: audio("slow") }));
  await sleep(600);
  ok(busy.state().running && busy.state().pending === 1, "쉬기: 받아쓰는 중이면 끄지 않고 미룸");
  await slow;
  busy.stop();

  rmSync(LOG, { force: true });
  const again = make();
  await again.transcribe({ data: audio("a") });
  again.stop("시험");
  const r = await again.transcribe({ data: audio("b") });
  ok(r.text.startsWith("글:b") && starts() === 2, "끈 직후 요청: 새로 띄워 받아씀");
  again.stop();
}

// ── 프로그램을 못 띄우면(없는 경로) 오류로
{
  const v = createVoice({ command: [join(T, "없는-프로그램")], dir: DIR, wordsFile: WORDS, log: () => {} });
  const e = await rejects(v.transcribe({ data: audio("x") }));
  ok(/멈췄어요|stopped/.test(e?.message) && readdirSync(DIR).length === 0, "못 띄움: 오류, 녹음 파일은 지움");
  v.warm();   // 미리 띄우기 실패는 기록만(브리지가 죽지 않음)
  await sleep(100);
  ok(true, "못 띄움: 미리 띄우기는 조용히 실패");
}

rmSync(T, { recursive: true, force: true });
console.log(fail ? `${total}가지 가운데 ${fail}가지 실패` : `${total}가지 통과`);
process.exit(fail ? 1 : 0);
