// 뒤 탭 명령줄(claude-remote/bg-launch.mjs 맨 아래, 비서·AI 가 일을 맡길 때): 인자 풀기, 부른 탭의 세션에 새 탭이 열리고
// 시킨 칸·시킨 쪽(ai)이 적히는지, 잘못된 부름(폴더 없음·tmux 밖·모르는 인자·빈 할 일)은 탭을 열지 않는지.
// 탭 이름('⚙️ ' + --name 또는 할 일 앞부분, 옛 'bg ' 이름 읽기)과 번호(50부터 빈 번호, 동시에 열어도 겹치지 않음, 12-08)
// 계정을 켜기 전에 정하기(12-09): 가짜 사용량 파일(PI_ACCOUNTS_CACHE)로 95%를 넘으면 탭을 열지 않고 종료 코드 3과 세 계정 사용량·추천을 내는지,
// --account 로 켜면 그 계정으로 켜고 탭 옵션(고른 계정·그대로 쓰기)을 적는지, 시킨 탭이 떠난 계정을 이어받는지(회사 폴더는 이어받지 않음)
// 생각 깊이·모델(12-11): --effort·--model 값 확인(틀리면·pi 면 탭을 열지 않음), 새 탭에 'claude --effort 값 --model 이름 "<할 일>"' 로 넘기고
// @ai_thinking 에 적는지, 옵션이 없으면 예전 그대로인지, 계정을 바꿔 다시 켤 때(relaunchArgs → 새 계정 claude-as.sh) 고른 깊이·모델이 따라가는지
// 시험 세션(bgclitest)만 만들고 끝나면 지운다. 새 탭에서는 진짜 도구 대신 바로 끝나는 명령(PI_BG_CLAUDE_CMD=true)을,
// 계정을 정해 켤 때는 받은 계정만 적고 기다리는 가짜 실행 파일(PI_BG_CLAUDE_AS)을 켠다. 이 맥의 사용량·회사 폴더·로그인과 상관없게 모두 시험용 값.
// 실행: node claude-remote/test/bg-cli.test.mjs
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bg-launch.mjs");
const { parseCliArgs, shortName, stripBgMark, freeBgIndex, shellScript, launchBackground, EFFORTS, CLAUDE_AS } = await import(CLI);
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

// 생각 깊이·모델(12-11)
const err = (args) => { try { parseCliArgs(args, "/h"); return ""; } catch (e) { return e.message; } };
const ae = parseCliArgs(["--cwd", "/tmp", "--effort", "xhigh", "--model", "claude-opus-5-5"], "/h");
const none = parseCliArgs(["--cwd", "/tmp"], "/h");
ok(ae.effort === "xhigh" && ae.model === "claude-opus-5-5" && none.effort === "" && none.model === "", `--effort·--model 을 받고, 없으면 빈 값(${JSON.stringify(ae)})`);
ok(EFFORTS.join() === "low,medium,high,xhigh,max" && EFFORTS.every((e) => parseCliArgs(["--effort", e], "/h").effort === e), "깊이 low·medium·high·xhigh·max 를 모두 받음");
const badEffort = [["--effort", "auto"], ["--effort", "HIGH"], ["--effort", "ultracode"], ["--effort", ""], ["--effort"]].map(err);
ok(badEffort.every((m) => /^--effort 는 low·medium·high·xhigh·max 가운데 하나예요/.test(m)), `틀린 깊이(auto·대문자·ultracode·빈 값·값 없음)는 오류\n  ${badEffort.join("\n  ")}`);
const goodModels = ["fable", "opus", "sonnet", "haiku", "default", "best", "opusplan", "claude-opus-5-5", "claude-fable-5-2", "claude-haiku-4-5-20251001"];
ok(goodModels.every((m) => parseCliArgs(["--model", m], "/h").model === m), `모델 별칭·전체 이름을 받음(${goodModels.join(", ")})`);
const badModels = [["--model", "opsu"], ["--model", "opus[1m]"], ["--model", "Opus"], ["--model", "claude-"], ["--model", "claude-opus 5"], ["--model", "claude-opus-5-5;ls"], ["--model", ""], ["--model"]].map(err);
ok(badModels.every((m) => /^--model 은 별칭/.test(m)), `틀린 모델(오타·[1m]·대문자·빈칸·셸 글자·빈 값·값 없음)은 오류\n  ${badModels.join("\n  ")}`);
const piE = err(["--agent", "pi", "--effort", "high"]), piM = err(["--model", "opus", "--agent", "pi"]);
ok(/^--effort·--model 은 Claude Code\(--agent claude\)에만 써요/.test(piE) && /^--effort·--model 은 Claude Code/.test(piM), `pi 에 --effort·--model 은 오류(${piE} / ${piM})`);
// 새 탭 셸 줄: 옵션이 없으면 고치기 전과 글자까지 같음, 있으면 할 일 앞에 띄어 쓴 꼴로(계정을 정해 켤 때는 계정 뒤에)
for (const k of ["PI_BG_CLAUDE_CMD", "PI_BG_CLAUDE_AS", "PI_BG_PI_CMD"]) delete process.env[k];
const head = `t="$(cat '/f')"; rm -f '/f'; `;
ok(shellScript("claude", "/f", "/bin/zsh") === `${head}claude "$t"; exec /bin/zsh -l` && shellScript("claude", "/f", "/bin/zsh", "", []) === `${head}claude "$t"; exec /bin/zsh -l`
  && shellScript("claude", "/f", "/bin/zsh", "work") === `${head}'${CLAUDE_AS}' work "$t"; exec /bin/zsh -l` && shellScript("pi", "/f", "/bin/zsh") === `${head}pi -- "$t"; exec /bin/zsh -l`,
"옵션이 없으면 셸 줄이 예전 그대로(claude·계정·pi)");
ok(shellScript("claude", "/f", "/bin/zsh", "", ["--effort", "high", "--model", "opus"]) === `${head}claude --effort high --model opus "$t"; exec /bin/zsh -l`
  && shellScript("claude", "/f", "/bin/zsh", "personal2", ["--effort", "xhigh"]) === `${head}'${CLAUDE_AS}' personal2 --effort xhigh "$t"; exec /bin/zsh -l`,
"옵션은 할 일 앞에 '--effort 값'(띄어 쓴 꼴), 계정을 정하면 계정 뒤에");
// 브리지·훅이 부르는 launchBackground 도 값을 확인(탭을 열기 전에)
const lbErr = (o) => { try { launchBackground({ agent: "claude", cwd: "/tmp", task: "일", session: "bgcli-없는-세션", ...o }); return ""; } catch (e) { return e.message; } };
ok(/^생각 깊이·모델은 Claude Code 탭에만/.test(lbErr({ agent: "pi", effort: "high" })) && /^생각 깊이는 low·medium·high·xhigh·max/.test(lbErr({ effort: "auto" }))
  && /^모델은 별칭/.test(lbErr({ model: "opus[1m]" })), "launchBackground 도 pi·틀린 깊이·틀린 모델은 오류");

// 계정 판단에 쓰는 것을 모두 시험용으로: 사용량 파일, 회사 폴더 목록(D/work), 직접 로그인 표식(추가 개인·회사 모두 쓸 수 있음),
// 계정을 정해 켤 때의 가짜 실행 파일(받은 계정과 할 일을 as.log 에 적고 기다림)
const USAGE = join(D, "usage.json"), AS_LOG = join(D, "as.log"), WORK = join(D, "work");
mkdirSync(WORK);
writeFileSync(join(D, "work-dirs"), `${WORK}\n`);
for (const a of ["p2", "w"]) {
  mkdirSync(join(D, a));
  writeFileSync(join(D, a, ".pi-login-ready"), "");
}
// 받은 인자를 모두 탭으로 이어 한 줄에(계정과 할 일만 받으면 예전처럼 '계정\t할 일')
writeFileSync(join(D, "fake-as.sh"), `#!/bin/sh\nIFS="$(printf '\\t')"\nprintf '%s\\n' "$*" >> '${AS_LOG}'\nexec sleep 30\n`);
chmodSync(join(D, "fake-as.sh"), 0o755);
writeFileSync(USAGE, "{}");
// CLAUDECODE 비움: 맡기는 쪽 계정을 모름(12-11 따라가기 전 규칙). 이 시험을 어느 계정 탭에서 돌려도 같은 결과가 나오게. 따라가기는 아래에서 따로
const ACC_ENV = { CLAUDECODE: "", PI_CLAUDE_ACCOUNT: "", PI_ACCOUNTS_CACHE: USAGE, PI_REMOTE_WORK_DIRS_FILE: join(D, "work-dirs"), PI_PERSONAL2_CONFIG_DIR: join(D, "p2"), PI_WORK_CONFIG_DIR: join(D, "w"), PI_BG_CLAUDE_AS: join(D, "fake-as.sh") };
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

    // ── 맡기는 탭의 계정 따라가기(사용자 결정 12-11: 폴더와 상관없이) ──
    const asP2 = { TMUX_PANE: pane, CLAUDECODE: "1", PI_CLAUDE_ACCOUNT: "personal2" };
    const f1 = run(["--cwd", D, "--name", "따라가기 개인 폴더"], "추가 개인 따라가기 개인 폴더", asP2);
    const wf1 = winOf(f1.stdout);
    ok(f1.status === 0 && /\(추가 개인 계정: 맡긴 탭과 같은 계정\)/.test(f1.stdout) && optsOf(wf1) === "personal2||" && waitLog(/^personal2\t추가 개인 따라가기 개인 폴더$/m),
      `추가 개인 탭이 개인 폴더 일을 맡김 → 추가 개인으로 켜고 고른 계정으로 적음(${f1.stdout.trim() || f1.stderr.trim()} / ${optsOf(wf1)})`);
    const f2 = run(["--cwd", WORK, "--name", "따라가기 회사 폴더"], "추가 개인 따라가기 회사 폴더", asP2);
    ok(f2.status === 0 && optsOf(winOf(f2.stdout)) === "personal2||" && waitLog(/^personal2\t추가 개인 따라가기 회사 폴더$/m),
      `추가 개인 탭이 회사 폴더 일을 맡김 → 추가 개인(${f2.stdout.trim() || f2.stderr.trim()})`);
    const f3 = run(["--cwd", D, "--name", "회사 탭이 맡김"], "회사 탭 따라가기", { TMUX_PANE: pane, CLAUDECODE: "1", PI_CLAUDE_ACCOUNT: "work" });
    ok(f3.status === 0 && /\(회사 계정: 맡긴 탭과 같은 계정\)/.test(f3.stdout) && optsOf(winOf(f3.stdout)) === "work||" && waitLog(/^work\t회사 탭 따라가기$/m),
      `회사 탭이 개인 폴더 일을 맡김 → 회사(${f3.stdout.trim() || f3.stderr.trim()})`);
    const f4 = run(["--cwd", D, "--name", "개인 탭이 맡김"], "개인 탭 따라가기", { TMUX_PANE: pane, CLAUDECODE: "1" });
    ok(f4.status === 0 && optsOf(winOf(f4.stdout)) === "||" && waitLog(/^personal\t개인 탭 따라가기$/m),
      `개인 탭(표시 없음)이 개인 폴더 일 → 개인, 계정 옵션 없음(${f4.stdout.trim() || f4.stderr.trim()})`);
    usage({ anthropic: 0.2, "anthropic-personal2": 0.96, "anthropic-work": 0.1 });
    const nf = count();
    const f5 = run(["--cwd", D, "--name", "따라간 계정 참"], "따라간 계정이 96%", asP2);
    ok(f5.status === 3 && count() === nf && /이 일을 맡을 추가 개인 계정의 전체 사용량\(5시간·주간\)이 96%예요/.test(f5.stdout) && /개인\(personal\): 20% ← 추천/.test(f5.stdout),
      `따라간 계정(추가 개인)이 96% → 탭을 열지 않고 묻기, 추천 개인\n${f5.stdout}`);
    const f6 = run(["--cwd", D, "--name", "고른 계정 우선", "--account", "personal"], "고른 계정이 앞섬", asP2);
    ok(f6.status === 0 && optsOf(winOf(f6.stdout)) === "personal||" && waitLog(/^personal\t고른 계정이 앞섬$/m), `--account 가 따라가기보다 앞섬(${f6.stdout.trim() || f6.stderr.trim()})`);
    writeFileSync(USAGE, "{}");

    // ── 생각 깊이·모델(12-11): 새 탭에서 켜는 명령이 받은 인자를 가짜 claude 가 cc.log 에 적음 ──
    const CC_LOG = join(D, "cc.log"), FAKE_CC = join(D, "fake-claude.sh");
    writeFileSync(FAKE_CC, `#!/bin/sh\nprintf '[%s]' "$@" >> '${CC_LOG}'\necho >> '${CC_LOG}'\nexec sleep 30\n`);
    chmodSync(FAKE_CC, 0o755);
    const ccLog = () => (existsSync(CC_LOG) ? readFileSync(CC_LOG, "utf8") : "");
    const waitCc = (re) => { for (let i = 0; i < 100 && !re.test(ccLog()); i++) execFileSync("sleep", ["0.1"]); return re.test(ccLog()); };
    const e1 = run(["--cwd", D, "--name", "깊이 시험", "--effort", "high", "--model", "claude-opus-5-5"], "깊이 시험 할 일", { TMUX_PANE: pane, PI_BG_CLAUDE_CMD: FAKE_CC });
    const we1 = winOf(e1.stdout);
    ok(e1.status === 0 && waitCc(/^\[--effort\]\[high\]\[--model\]\[claude-opus-5-5\]\[깊이 시험 할 일\]$/m),
      `--effort high --model claude-opus-5-5 → 새 탭에서 'claude --effort high --model claude-opus-5-5 "<할 일>"'(${e1.stdout.trim() || e1.stderr.trim()} / ${JSON.stringify(ccLog())})`);
    ok(opt("@ai_thinking", we1) === "high", `고른 깊이를 탭 옵션 @ai_thinking 에 적음(${opt("@ai_thinking", we1)})`);
    const e2 = run(["--cwd", D, "--name", "옵션 없음"], "옵션 없는 할 일", { TMUX_PANE: pane, PI_BG_CLAUDE_CMD: FAKE_CC });
    ok(e2.status === 0 && waitCc(/^\[옵션 없는 할 일\]$/m) && opt("@ai_thinking", winOf(e2.stdout)) === "",
      `옵션이 없으면 예전처럼 할 일만 넘기고 @ai_thinking 도 적지 않음(${JSON.stringify(ccLog())})`);
    const e3 = run(["--cwd", D, "--name", "계정과 깊이", "--account", "personal2", "--effort", "xhigh", "--model", "opus"], "계정과 깊이 할 일", { TMUX_PANE: pane });
    ok(e3.status === 0 && waitLog(/^personal2\t--effort\txhigh\t--model\topus\t계정과 깊이 할 일$/m) && opt("@ai_thinking", winOf(e3.stdout)) === "xhigh",
      `계정을 정해 켤 때도 claude-as.sh <계정> 뒤에 깊이·모델을 넘김(${JSON.stringify(asLog().split("\n").at(-2))})`);
    const n2 = count();
    const e4 = run(["--cwd", D, "--effort", "auto"], "일", { TMUX_PANE: pane });
    const e5 = run(["--cwd", D, "--agent", "pi", "--model", "opus"], "일", { TMUX_PANE: pane });
    const e6 = run(["--cwd", D, "--model", "opus[1m]"], "일", { TMUX_PANE: pane });
    ok(e4.status === 1 && /--effort 는/.test(e4.stderr) && e5.status === 1 && /에만 써요/.test(e5.stderr) && e6.status === 1 && /--model 은/.test(e6.stderr) && count() === n2,
      `틀린 깊이·모델, pi 에 모델은 오류로 끝나고 탭을 열지 않음(${e4.stderr.trim()} / ${e5.stderr.trim()} / ${e6.stderr.trim()})`);
  } catch (e) {
    ok(false, `시험 중 오류: ${e.message}`);
  } finally {
    tm("kill-session", "-t", `=${S}`);
  }
}

// 계정을 바꿔 다시 켤 때(95% 이어받기): 연결부가 그 탭 claude 의 ps 인자에서 켤 때 옵션을 다시 쓰고(relaunchArgs) 새 계정의 claude-as.sh 로 켠다.
// 앞 계정(개인, 계정 깊이 max)이 붙인 '--effort=max' 는 새 계정 깊이로 바뀌고, 이 일에 고른 '--effort high'·'--model …' 은 뒤에 남는다.
// Claude Code 는 실행 옵션의 뒤 값이 이기고(실제 탭 확인), 실행 옵션 --model 이 환경 변수 ANTHROPIC_MODEL 보다 앞선다(문서 model-config)
const { relaunchArgs } = await import(join(dirname(CLI), "claude-feed.mjs"));
const again = relaunchArgs("claude --effort=max --effort high --model claude-opus-5-5 깊이 시험 할 일", "auto");
ok(JSON.stringify(again) === JSON.stringify(["--effort=max", "--effort", "high", "--model", "claude-opus-5-5", "--permission-mode", "auto"]),
  `다시 켤 옵션에 고른 깊이·모델이 남음(${JSON.stringify(again)})`);
const BIN = join(D, "bin"), ENVD = join(D, "account-env");
mkdirSync(BIN);
mkdirSync(ENVD);
writeFileSync(join(BIN, "claude"), "#!/bin/sh\nprintf 'MODEL=%s ARGS=' \"${ANTHROPIC_MODEL:-}\"\nfor a in \"$@\"; do printf '[%s]' \"$a\"; done\necho\n");
chmodSync(join(BIN, "claude"), 0o755);
writeFileSync(join(ENVD, "personal2"), "ANTHROPIC_MODEL=claude-fable-5-2\nCLAUDE_CODE_EFFORT_LEVEL=low\n");
const sw = spawnSync("/bin/sh", [join(dirname(CLI), "claude-as.sh"), "personal2", ...(again ?? [])],
  { encoding: "utf8", env: { PATH: `${BIN}:/usr/bin:/bin`, HOME: D, PI_ACCOUNT_ENV_DIR: ENVD, PI_PERSONAL2_CONFIG_DIR: join(D, "p2") } }).stdout.trim();
ok(sw === "MODEL=claude-fable-5-2 ARGS=[--effort=low][--effort][high][--model][claude-opus-5-5][--permission-mode][auto]",
  `새 계정(계정 깊이 low·모델 fable)으로 켜도 고른 '--effort high'·'--model claude-opus-5-5' 가 뒤에 남음(${sw})`);
rmSync(D, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
