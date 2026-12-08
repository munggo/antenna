// 뒤 탭 명령줄(claude-remote/bg-launch.mjs 맨 아래, 비서·AI 가 일을 맡길 때): 인자 풀기, 부른 탭의 세션에 새 탭이 열리고
// 시킨 칸·시킨 쪽(ai)이 적히는지, 잘못된 부름(폴더 없음·tmux 밖·모르는 인자·빈 할 일)은 탭을 열지 않는지.
// 시험 세션(bgclitest)만 만들고 끝나면 지운다. 새 탭에서는 진짜 도구 대신 바로 끝나는 명령(PI_BG_CLAUDE_CMD=true)을 켠다.
// 실행: node claude-remote/test/bg-cli.test.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bg-launch.mjs");
const { parseCliArgs } = await import(CLI);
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

const run = (args, input, env = {}) => spawnSync(process.execPath, [CLI, ...args], { input, encoding: "utf8", env: { ...process.env, PI_BG_CLAUDE_CMD: "true", PI_BG_PI_CMD: "true", ...env } });
const count = () => (tm("list-windows", "-t", `=${S}`, "-F", "#{window_index}") ?? "").split("\n").filter(Boolean).length;

if (!tm("-V")) {
  console.log("건너뜀: tmux 가 없어 실제 탭 시험은 하지 않음");
} else {
  tm("kill-session", "-t", `=${S}`);
  tm("new-session", "-d", "-s", S, "-x", "100", "-y", "30", "-c", D, "-n", "비서");
  try {
    const pane = tm("display", "-p", "-t", `=${S}:0`, "#{pane_id}");
    const r = run(["--cwd", D], "  테스트 고치기\n두 번째 줄  ", { TMUX_PANE: pane });
    ok(r.status === 0 && /뒤 탭 \d+\(bg 테스트 고치기/.test(r.stdout), `부른 탭의 세션에 새 탭을 열고 알림(${r.stdout.trim() || r.stderr.trim()})`);
    ok(count() === 2, `탭이 하나 늘어남(${count()})`);
    const win = Number((r.stdout.match(/뒤 탭 (\d+)/) ?? [])[1]);
    const opt = (k) => tm("show-options", "-w", "-v", "-t", `=${S}:${win}`, k) ?? "";
    ok(opt("@bg_by") === "ai" && opt("@bg_origin") === pane && opt("@bg_from") === pane, `시킨 쪽 ai, 시킨 칸은 부른 탭(${opt("@bg_by")}, ${opt("@bg_origin")})`);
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
