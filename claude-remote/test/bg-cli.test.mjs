// 뒤 탭 명령줄(claude-remote/bg-launch.mjs 맨 아래, 비서·AI 가 일을 맡길 때): 인자 풀기, 부른 탭의 세션에 새 탭이 열리고
// 시킨 칸·시킨 쪽(ai)이 적히는지, 잘못된 부름(폴더 없음·tmux 밖·모르는 인자·빈 할 일)은 탭을 열지 않는지.
// 탭 이름('⚙️ ' + --name 또는 할 일 앞부분, 옛 'bg ' 이름 읽기)과 번호(50부터 빈 번호, 동시에 열어도 겹치지 않음, 12-08)
// 계정을 켜기 전에 정하기(12-09): 가짜 사용량 파일(PI_ACCOUNTS_CACHE)로 95%를 넘으면 탭을 열지 않고 종료 코드 3과 세 계정 사용량·추천을 내는지,
// --account 로 켜면 그 계정으로 켜고 탭 옵션(고른 계정·그대로 쓰기)을 적는지, 시킨 탭이 떠난 계정을 이어받는지(회사 폴더는 이어받지 않음)
// 시험 세션(bgclitest)만 만들고 끝나면 지운다. 새 탭에서는 진짜 도구 대신 바로 끝나는 명령(PI_BG_CLAUDE_CMD=true)을,
// 계정을 정해 켤 때는 받은 계정만 적고 기다리는 가짜 실행 파일(PI_BG_CLAUDE_AS)을 켠다. 이 맥의 사용량·회사 폴더·로그인과 상관없게 모두 시험용 값.
// 실행: node claude-remote/test/bg-cli.test.mjs
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bg-launch.mjs");
const { parseCliArgs, shortName, stripBgMark, freeBgIndex } = await import(CLI);
const S = "bgclitest";
const D = mkdtempSync(join(tmpdir(), "antenna-bgcli-"));
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };

// 인자
const a1 = parseCliArgs(["--cwd", "~/works/app"], "/Users/x");
ok(a1.cwd === "/Users/x/works/app" && a1.agent === "claude", `'~/…' 폴더는 홈 아래, 도구를 적지 않으면 Claude Code(${JSON.stringify(a1)})`);
ok(parseCliArgs([], "/Users/x").cwd === "/Users/x" && parseCliArgs(["--agent", "pi", "--cwd", "/tmp"], "/h").agent === "pi", "폴더를 적지 않으면 홈, pi 도 고를 수 있음");
let threw = "";
try { parseCliArgs(["--force"]); } catch (e) { threw = e.message; }
ok(/--force/.test(threw), `모르는 인자는 오류(${threw})`);
ok(parseCliArgs(["--cwd", "/tmp", "--name", "수능 단어 설계"], "/h").name === "수능 단어 설계" && parseCliArgs([], "/h").name === "", "--name 으로 탭 이름, 없으면 빈 값");

// 탭 이름
const names = [
  [shortName("  테스트 고치기\n두 번째 줄  "), "⚙️ 테스트 고치기 두 번째…", "이름이 없으면 할 일 앞부분(줄바꿈은 빈칸으로)"],
  [shortName("새 프로젝트 설계를 맡아서 해 줘"), "⚙️ 새 프로젝트 설계를 맡…", "할 일은 12글자까지"],
  [shortName("사진 @/tmp/a.png 정리"), "⚙️ 사진 정리", "할 일 속 사진 경로는 뺌"],
  [shortName("긴 할 일", " 수능\n단어  설계 "), "⚙️ 수능 단어 설계", "--name 이 있으면 그것(줄바꿈·겹친 빈칸은 하나로)"],
  [shortName("일", "⚙️ 수능 단어 설계"), "⚙️ 수능 단어 설계", "이름에 표시가 이미 있어도 한 번만"],
  [shortName("일", "bg 옛 이름"), "⚙️ 옛 이름", "옛 표시 'bg ' 도 바꿈"],
  [shortName("일", "아주아주 긴 이름을 붙여 버린 경우"), "⚙️ 아주아주 긴 이름을 붙여 버린…", "이름은 16글자까지"],
  [shortName("", "  "), "⚙️ 작업", "할 일도 이름도 없으면 '작업'"],
  [stripBgMark("⚙️ 수능 단어 설계"), "수능 단어 설계", "표시 떼기: ⚙️"],
  [stripBgMark("⚙ 수능"), "수능", "표시 떼기: 변형 선택자 없는 ⚙"],
  [stripBgMark("bg 옛 탭"), "옛 탭", "표시 떼기: 옛 'bg '"],
  [stripBgMark("bgm 듣기"), "bgm 듣기", "'bg' 로 시작하는 보통 이름은 그대로"],
];
for (const [got, want, what] of names) ok(got === want, `${what}: «${got}»`);
ok(freeBgIndex(["0", "1", "50", "51", "53"]) === 52 && freeBgIndex([0, 9]) === 50 && freeBgIndex([50, 51, 52, 53, 54, 55, 56, 57, 58, 59]) === 60,
  "번호: 50부터 비어 있는 가장 작은 번호, 50번대가 차면 60부터");

// 계정 판단에 쓰는 것을 모두 시험용으로: 사용량 파일, 회사 폴더 목록(D/work), 직접 로그인 표식(추가 개인·회사 모두 쓸 수 있음),
// 계정을 정해 켤 때의 가짜 실행 파일(받은 계정과 할 일을 as.log 에 적고 기다림)
const USAGE = join(D, "usage.json"), AS_LOG = join(D, "as.log"), WORK = join(D, "work");
mkdirSync(WORK);
writeFileSync(join(D, "work-dirs"), `${WORK}\n`);
for (const a of ["p2", "w"]) {
  mkdirSync(join(D, a));
  writeFileSync(join(D, a, ".pi-login-ready"), "");
}
writeFileSync(join(D, "fake-as.sh"), `#!/bin/sh\nprintf '%s\\t%s\\n' "$1" "$2" >> '${AS_LOG}'\nexec sleep 30\n`);
chmodSync(join(D, "fake-as.sh"), 0o755);
writeFileSync(USAGE, "{}");
const ACC_ENV = { PI_ACCOUNTS_CACHE: USAGE, PI_REMOTE_WORK_DIRS_FILE: join(D, "work-dirs"), PI_PERSONAL2_CONFIG_DIR: join(D, "p2"), PI_WORK_CONFIG_DIR: join(D, "w"), PI_BG_CLAUDE_AS: join(D, "fake-as.sh") };
const run = (args, input, env = {}) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8", env: { ...process.env, PI_BG_CLAUDE_CMD: "true", PI_BG_PI_CMD: "true", ...ACC_ENV, ...env } });
const indexes = () => (tm("list-windows", "-t", `=${S}`, "-F", "#{window_index}") ?? "").split("\n").filter(Boolean).map(Number);
const count = () => indexes().length;
const runAsync = (args, input, env = {}) => new Promise((res) => {
  const c = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, PI_BG_CLAUDE_CMD: "sleep 30", ...ACC_ENV, ...env } });
  let out = "";
  c.stdout.on("data", (d) => { out += d; });
  c.on("close", (status) => res({ status, out }));
  c.stdin.end(input);
});

if (!tm("-V")) {
  console.log("건너뜀: tmux 가 없어 실제 탭 시험은 하지 않음");
} else {
  tm("kill-session", "-t", `=${S}`);
  tm("new-session", "-d", "-s", S, "-x", "100", "-y", "30", "-c", D, "-n", "비서");
  try {
    const pane = tm("display", "-p", "-t", `=${S}:0`, "#{pane_id}");
    const r = run(["--cwd", D], "  테스트 고치기\n두 번째 줄  ", { TMUX_PANE: pane });
    ok(r.status === 0 && /뒤 탭 50\(⚙️ 테스트 고치기/.test(r.stdout), `부른 탭의 세션에 50번 탭을 열고 알림(${r.stdout.trim() || r.stderr.trim()})`);
    ok(count() === 2, `탭이 하나 늘어남(${count()})`);
    const win = Number((r.stdout.match(/뒤 탭 (\d+)/) ?? [])[1]);
    const opt = (k, w = win) => tm("show-options", "-w", "-v", "-t", `=${S}:${w}`, k) ?? "";
    ok(opt("@bg_by") === "ai" && opt("@bg_origin") === pane && opt("@bg_from") === pane, `시킨 쪽 ai, 시킨 칸은 부른 탭(${opt("@bg_by")}, ${opt("@bg_origin")})`);
    const rn = run(["--cwd", D, "--name", "수능 단어 설계"], "수능 영단어 앱의 설계를 맡아 줘", { TMUX_PANE: pane });
    const wn = tm("list-windows", "-t", `=${S}`, "-F", "#{window_index}|#{window_name}|#{@bg_name}|#{automatic-rename}") ?? "";
    ok(rn.status === 0 && /뒤 탭 51\(⚙️ 수능 단어 설계\)/.test(rn.stdout) && wn.includes("51|⚙️ 수능 단어 설계|⚙️ 수능 단어 설계|0"),
      `--name 이 탭 이름·@bg_name 이 되고 다음 빈 번호 51, 셸이 이름을 바꾸지 않음(${rn.stdout.trim()} / ${wn.split("\n").at(-1)})`);
    tm("kill-window", "-t", `=${S}:50`);
    const rg = run(["--cwd", D, "--name", "빈 자리"], "일", { TMUX_PANE: pane });
    ok(/뒤 탭 50\(/.test(rg.stdout), `50번이 비면 다시 50번에(${rg.stdout.trim()})`);
    const two = await Promise.all([1, 2].map((i) => runAsync(["--cwd", D, "--name", `동시 ${i}`], "일", { TMUX_PANE: pane })));
    const got = two.map((x) => Number((x.out.match(/뒤 탭 (\d+)/) ?? [])[1]));
    ok(two.every((x) => x.status === 0) && got.every((n) => n >= 52) && got[0] !== got[1] && count() === 5,
      `동시에 둘을 열어도 서로 다른 번호(${got.join(", ")}), 탭 ${count()}개`);
    ok(JSON.stringify(indexes().filter((n) => n < 50)) === "[0]", `사용자 탭 번호(0~49)는 쓰지 않음(${indexes().join(",")})`);
    const before = count();
    const r2 = run(["--cwd", join(D, "없는폴더")], "일", { TMUX_PANE: pane });
    ok(r2.status === 1 && /폴더가 없어요/.test(r2.stderr) && count() === before, `없는 폴더는 오류, 탭을 열지 않음(${r2.stderr.trim()})`);
    const r3 = run(["--cwd", D], "일", { TMUX_PANE: "" });
    ok(r3.status === 1 && /tmux 탭 안에서만/.test(r3.stderr) && count() === before, "tmux 밖(부른 탭 없음)에서는 오류");
    const r4 = run(["--cwd", D], "   ", { TMUX_PANE: pane });
    ok(r4.status === 1 && /할 일을 적어/.test(r4.stderr) && count() === before, `빈 할 일은 오류(${r4.stderr.trim()})`);

    // ── 계정을 켜기 전에 정하기(12-09) ──
    const fut = Math.floor(Date.now() / 1000) + 86400;
    const usage = (o) => writeFileSync(USAGE, JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, u]) => [k, { "7d": { util: u, reset: fut, at: Date.now() } }]))));
    const winOf = (out) => Number((out.match(/뒤 탭 (\d+)/) ?? [])[1]);
    const asLog = () => (existsSync(AS_LOG) ? readFileSync(AS_LOG, "utf8") : "");
    const waitLog = (re) => { for (let i = 0; i < 50 && !re.test(asLog()); i++) execFileSync("sleep", ["0.1"]); return re.test(asLog()); };
    const optsOf = (w) => ["@ai_account_pin", "@ai_account_keep", "@ai_account_away"].map((k) => opt(k, w)).join("|");

    usage({ anthropic: 0.97, "anthropic-personal2": 0.3, "anthropic-work": 0.1 });
    const n0 = count();
    const a1 = run(["--cwd", D, "--name", "계정 시험"], "계정 시험용 할 일", { TMUX_PANE: pane });
    ok(a1.status === 3 && count() === n0, `개인 97% → 탭을 열지 않고 종료 코드 3(${a1.status}, 탭 ${count()}개)`);
    ok(/탭을 열지 않았어요: 이 일을 맡을 개인 계정의 전체 사용량\(5시간·주간\)이 97%예요/.test(a1.stdout)
      && a1.stdout.includes("- 개인(personal): 97%\n- 추가 개인(personal2): 30% ← 추천\n- 회사(work): 10%")
      && /--account <personal\|personal2\|work> 를 붙여 다시 실행해 주세요\(추천: --account personal2\)/.test(a1.stdout),
    `안내: 세 계정 이름·사용량, 추천, --account 로 다시 실행하라는 말\n${a1.stdout}`);
    ok(!/token|oauth|sk-ant/i.test(a1.stdout + a1.stderr), "안내에 토큰 값·이름이 없음");

    const a2 = run(["--cwd", D, "--name", "추가 개인으로", "--account", "personal2"], "추가 개인 계정 시험", { TMUX_PANE: pane });
    const w2 = winOf(a2.stdout);
    ok(a2.status === 0 && /\(추가 개인 계정\)/.test(a2.stdout) && count() === n0 + 1, `--account personal2 → 탭을 엶(${a2.stdout.trim() || a2.stderr.trim()})`);
    ok(optsOf(w2) === "personal2||", `탭에 고른 계정만 적음(30%라 그대로 쓰기는 없음): ${optsOf(w2)}`);
    ok(waitLog(/^personal2\t추가 개인 계정 시험$/m), `claude-as.sh 에 그 계정과 할 일을 넘겨 켬(${JSON.stringify(asLog())})`);

    const a3 = run(["--cwd", D, "--name", "개인 그대로", "--account", "personal"], "개인 그대로 시험", { TMUX_PANE: pane });
    const w3 = winOf(a3.stdout);
    ok(a3.status === 0 && optsOf(w3) === "personal|personal|" && waitLog(/^personal\t개인 그대로 시험$/m),
      `95%를 넘은 계정을 고르면 고른 계정과 그대로 쓰기를 함께 적음(연결부가 다시 묻지 않게): ${optsOf(w3)}`);

    tm("set-option", "-w", "-t", pane, "@ai_account_away", "personal");
    const a4 = run(["--cwd", D, "--name", "이어받기"], "이어받기 시험", { TMUX_PANE: pane });
    const w4 = winOf(a4.stdout);
    ok(a4.status === 0 && /추가 개인 계정: 시킨 탭이 개인 계정 95%를 넘어 바꿔 둔 대로/.test(a4.stdout) && optsOf(w4) === "||personal" && waitLog(/^personal2\t이어받기 시험$/m),
      `이어받기: 시킨 탭이 개인을 떠났으면 묻지 않고 추가 개인으로 켜고 새 탭에도 떠난 계정을 적음(${a4.stdout.trim()} / ${optsOf(w4)})`);

    const logBefore = asLog();
    const a5 = run(["--cwd", WORK, "--name", "회사 일"], "회사 폴더 시험", { TMUX_PANE: pane });
    const w5 = winOf(a5.stdout);
    ok(a5.status === 0 && !/계정/.test(a5.stdout) && optsOf(w5) === "||" && asLog() === logBefore,
      `회사 폴더 일은 이어받지 않고 예전처럼 셸 함수로 켬(계정 옵션 없음): ${a5.stdout.trim()} / ${optsOf(w5)}`);

    usage({ anthropic: 0.97, "anthropic-personal2": 0.98, "anthropic-work": 0.2 });
    const n1 = count();
    const a6 = run(["--cwd", D, "--name", "둘 다 참"], "이어받은 계정도 참", { TMUX_PANE: pane });
    ok(a6.status === 3 && count() === n1 && /이 일을 맡을 추가 개인 계정의 전체 사용량\(5시간·주간\)이 98%예요/.test(a6.stdout) && /회사\(work\): 20% ← 추천/.test(a6.stdout),
      `이어받은 계정도 95% 이상 → 묻기, 가장 낮은 회사 추천\n${a6.stdout}`);
    tm("set-option", "-w", "-u", "-t", pane, "@ai_account_away");

    const a7 = run(["--cwd", D, "--account", "work"], "회사 계정 시험", { TMUX_PANE: pane, PI_WORK_CONFIG_DIR: join(D, "없음"), PI_WORK_KEYCHAIN: "antenna-test-no-such-item" });
    ok(a7.status === 1 && /회사 계정으로 켤 수 없어요/.test(a7.stderr) && count() === n1, `이 맥에서 쓸 수 없는 계정을 고르면 오류, 탭을 열지 않음(${a7.stderr.trim()})`);
    const a8 = run(["--cwd", D, "--account", "nobody"], "일", { TMUX_PANE: pane });
    const a9 = run(["--cwd", D, "--agent", "pi", "--account", "personal"], "일", { TMUX_PANE: pane });
    ok(a8.status === 1 && /personal·personal2·work 가운데 하나/.test(a8.stderr) && a9.status === 1 && /Claude Code\(--agent claude\)에만/.test(a9.stderr) && count() === n1,
      `모르는 계정·pi 에 --account 는 오류(${a8.stderr.trim()} / ${a9.stderr.trim()})`);
    const a10 = run(["--cwd", D, "--agent", "pi", "--name", "pi 일"], "pi 는 계정을 묻지 않음", { TMUX_PANE: pane });
    ok(a10.status === 0 && count() === n1 + 1, `pi 탭은 사용량과 상관없이 예전처럼 엶(그 확장이 요청마다 물음): ${a10.stdout.trim() || a10.stderr.trim()}`);
    const a11 = run(["--cwd", D], "   ", { TMUX_PANE: pane });
    ok(a11.status === 1 && /할 일을 적어/.test(a11.stderr), "95%를 넘어도 빈 할 일은 묻기 전에 오류");
    writeFileSync(USAGE, "{}");
  } catch (e) {
    ok(false, `시험 중 오류: ${e.message}`);
  } finally {
    tm("kill-session", "-t", `=${S}`);
  }
}
rmSync(D, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
