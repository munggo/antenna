// 뒤 탭 명령줄(claude-remote/bg-launch.mjs 맨 아래, 비서·AI 가 일을 맡길 때): 인자 풀기, 부른 탭의 세션에 새 탭이 열리고
// 시킨 칸·시킨 쪽(ai)이 적히는지, 잘못된 부름(폴더 없음·tmux 밖·모르는 인자·빈 할 일)은 탭을 열지 않는지.
// 탭 이름('⚙️ ' + --name 또는 할 일 앞부분, 옛 'bg ' 이름 읽기)과 번호(50부터 빈 번호, 동시에 열어도 겹치지 않음, 12-08)
// 시험 세션(bgclitest)만 만들고 끝나면 지운다. 새 탭에서는 진짜 도구 대신 바로 끝나는 명령(PI_BG_CLAUDE_CMD=true)을 켠다.
// 실행: node claude-remote/test/bg-cli.test.mjs
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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

const run = (args, input, env = {}) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8", env: { ...process.env, PI_BG_CLAUDE_CMD: "true", PI_BG_PI_CMD: "true", ...env } });
const indexes = () => (tm("list-windows", "-t", `=${S}`, "-F", "#{window_index}") ?? "").split("\n").filter(Boolean).map(Number);
const count = () => indexes().length;
const runAsync = (args, input, env = {}) => new Promise((res) => {
  const c = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, PI_BG_CLAUDE_CMD: "sleep 30", ...env } });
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
  } catch (e) {
    ok(false, `시험 중 오류: ${e.message}`);
  } finally {
    tm("kill-session", "-t", `=${S}`);
  }
}
rmSync(D, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
