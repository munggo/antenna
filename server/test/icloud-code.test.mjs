// iCloud 암호 확장 확인 코드 넣기 시험: node server/test/icloud-code.test.mjs
// 보는 것: 창 감지, 코드 찾기(빈칸·자리 표시·여럿), 넣는 조건(크롬이 앞·쓰는 중이 아님·1분 안·한 번만·새 코드), 숫자만 넣음,
// 실제 맥은 읽기만(창이 없을 때 빈 값, 앞 프로그램 이름, 스크립트 문법). 키는 보내지 않는다
// 작성: 서문교
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { CHROME_ID, READ_JXA, TYPE_AS, codeWindows, createCodeWatch, findCode, frontApp, readHelperCode, typeCode } from "../icloud-code.mjs";

let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1. 창 감지
const helper = (owner = "암호 확장 보조 프로그램", w = 380, h = 180) => ({ owner, w, h });
ok(codeWindows([helper(), { owner: "Google Chrome", w: 1400, h: 900 }]).length === 1, "한국어 이름의 확인 코드 창을 찾음");
ok(codeWindows([helper("Passwords Extension Helper")]).length === 1 && codeWindows([helper("PasswordManagerBrowserExtensionHelper")]).length === 1, "영어·프로그램 이름도 찾음");
ok(codeWindows([helper(undefined, 30, 20)]).length === 0, "작은 표시는 창으로 보지 않음");
ok(codeWindows([{ owner: "Passwords", w: 800, h: 600 }, null, "x"]).length === 0 && codeWindows(null).length === 0, "다른 프로그램·이상한 값은 무시");
// 12-10 실제 맥: 창 목록에 이름이 빠져 번호로 채운 이름은 '암호 확장 보조 프로그램(Google Chrome)' 이었다
ok(codeWindows([{ owner: "암호 확장 보조 프로그램(Google Chrome)", bundle: "com.apple.PasswordManagerBrowserExtensionHelper", w: 480, h: 228 }]).length === 1, "이름이 빠져 번들 ID 로 채운 창도 찾음");
ok(codeWindows([{ bundle: "com.apple.Passwords", w: 480, h: 228 }]).length === 0, "다른 번들 ID 는 무시");

// 2. 코드 찾기
const texts = (code) => ["Chrome에서 암호 자동 완성 활성화", "암호 자동 완성을 활성화하려면 이 확인 코드를 Chrome 확장 프로그램에 입력하십시오.", code, "확인 코드", "완료"];
ok(findCode(texts("789 305")) === "789305", "'789 305' → 789305");
ok(findCode(texts("7 8 9   3 0 5")) === "789305", "자리마다 빈칸이 있어도 찾음");
ok(findCode([...texts("789 305"), "789305"]) === "789305", "같은 코드가 값·이름으로 두 번 나와도 하나");
ok(findCode(texts("1 2 3   4 5 6")) === null, "화면 파일의 자리 표시(123456)는 코드로 보지 않음");
ok(findCode([...texts("789 305"), "111 222"]) === null, "코드가 둘이면 넣지 않음");
ok(findCode(texts("")) === null && findCode(texts("7893051")) === null && findCode(null) === null, "없거나 일곱 자리면 null");

// 3. 넣는 조건
function rig({ code = "789 305", front = CHROME_ID, idle = 10 } = {}) {
  const s = { code, front, idle, t: 1000, typed: [], logs: [], reads: 0 };
  s.tick = createCodeWatch({
    readCode: async () => { s.reads++; return texts(s.code); },
    frontApp: async () => s.front,
    idleSec: () => s.idle,
    type: async (c) => { s.typed.push(c); },
    log: (t) => s.logs.push(t),
    now: () => s.t,
  });
  return s;
}
const W = [helper()];
{
  const s = rig();
  await s.tick([{ owner: "Google Chrome", w: 1400, h: 900 }]);
  ok(s.reads === 0 && s.typed.length === 0, "창이 없으면 읽지도 넣지도 않음");
  await s.tick(W);
  ok(same(s.typed, ["789305"]), "창이 뜨고 크롬이 앞이면 코드를 넣음");
  ok(!s.logs.join("\n").includes("789"), "기록에 코드 값을 남기지 않음");
  await s.tick(W);
  await s.tick(W);
  ok(s.typed.length === 1, "같은 코드는 한 번만 넣음");
  ok(s.logs.filter((l) => l.includes("아직 떠 있음")).length === 1, "넣은 뒤에도 창이 남으면 한 번만 기록");
  await s.tick([]);
  ok(s.logs.some((l) => l.includes("닫힘")), "창이 닫히면 기록");
  await s.tick(W);
  ok(s.typed.length === 2, "창이 닫혔다 다시 뜨면 다시 넣음");
}
{
  const s = rig({ front: "com.googlecode.iterm2" });
  await s.tick(W);
  await s.tick(W);
  ok(s.typed.length === 0, "크롬이 앞이 아니면 넣지 않음(다른 앱에 숫자가 들어가지 않게)");
  ok(s.logs.filter((l) => l.includes("크롬이 앞에 있지 않아")).length === 1, "기다린다는 기록은 한 번만");
  s.front = CHROME_ID;
  await s.tick(W);
  ok(s.typed.length === 1, "크롬이 앞으로 오면 넣음");
}
{
  const s = rig({ idle: 0.4 });
  await s.tick(W);
  ok(s.typed.length === 0, "키보드·마우스를 막 쓰는 중이면 미룸");
  s.idle = 3;
  await s.tick(W);
  ok(s.typed.length === 1, "손을 떼면 다음 차례에 넣음");
}
{
  const s = rig({ idle: null });
  await s.tick(W);
  ok(s.typed.length === 1, "쉬는 시간을 모르면 넣음");
}
{
  const s = rig({ front: "com.apple.finder" });
  await s.tick(W);
  s.t += 61_000;
  s.front = CHROME_ID;
  await s.tick(W);
  ok(s.typed.length === 0 && s.logs.some((l) => l.includes("1분")), "코드가 뜬 지 1분이 지나면 넣지 않음");
  s.code = "456 012";
  await s.tick(W);
  ok(same(s.typed, ["456012"]), "창이 그대로여도 새 코드가 뜨면 넣음");
}
{
  const s = rig({ code: "" });
  await s.tick(W);
  await s.tick(W);
  ok(s.typed.length === 0 && s.logs.filter((l) => l.includes("읽지 못함")).length === 1, "코드를 못 읽으면 넣지 않고 한 번만 기록");
}
{
  let release;
  const s = { typed: 0 };
  const tick = createCodeWatch({
    readCode: () => new Promise((r) => { release = () => r(texts("789 305")); }),
    frontApp: async () => CHROME_ID,
    type: async () => { s.typed++; },
  });
  const a = tick(W);
  await tick(W);   // 앞 차례가 아직 도는 중
  release();
  await a;
  ok(s.typed === 1, "앞 차례가 도는 동안의 차례는 건너뜀");
}

// 4. 숫자만 넣음(키를 보내기 전에 거름)
ok(await typeCode("12345") === false && await typeCode('1" & do shell script "x') === false && await typeCode(null) === false, "숫자 6자리가 아니면 넣지 않음");

// 5. 실제 맥(읽기만)
const dir = mkdtempSync(`${tmpdir()}/icloud-code-`);
try {
  execFileSync("/usr/bin/osacompile", ["-l", "JavaScript", "-e", READ_JXA, "-o", `${dir}/r.scpt`], { stdio: "ignore" });
  execFileSync("/usr/bin/osacompile", ["-e", TYPE_AS, "-o", `${dir}/t.scpt`], { stdio: "ignore" });
  ok(true, "읽기·넣기 스크립트 문법");
} catch {
  ok(false, "읽기·넣기 스크립트 문법");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const none = await readHelperCode("com.example.none-such-app");
ok(Array.isArray(none) && none.length === 0, "없는 프로그램이면 빈 목록");
const front = await frontApp();
ok(/^[\w.-]+$/.test(front), `앞 프로그램 이름을 읽음(${front})`);

console.log(fail ? `\n실패 ${fail}개` : "\n모두 통과");
process.exit(fail ? 1 : 0);
