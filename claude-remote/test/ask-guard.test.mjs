// 글로만 물은 답 잡기 시험: node claude-remote/test/ask-guard.test.mjs
// 보는 것: 마지막 줄이 물음표로 끝나는 답만 잡고('끝나요.'·인용·코드 블록·이미 이어 간 차례는 아님),
// 훅이 Antenna 탭에서 그런 답이면 질문 도구로 다시 묻게 하는 안내를 내고 연결부에는 넘기지 않으며, 그 밖의 끝은 그대로 연결부에 넘김.
// 훅은 따로 띄운 tmux 서버의 가짜 'claude' 칸과 가짜 홈의 가짜 연결부 소켓으로 돌린다(쓰는 antenna 세션·폰에는 닿지 않음)
// 작성: 서문교
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { askNudge, textQuestion } from "../ask-guard.mjs";

let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };
const stop = (text, extra = {}) => ({ hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: text, ...extra });

// 판정
ok(textQuestion(stop("VPN 파일을 본인만 읽게 바꾸고, 개인 민감한 값을 키체인으로 옮길까요?")), "승인을 묻는 답");
ok(textQuestion(stop("정리했습니다.\n\n이 18:00 일정을 지울까요, 점심 시간으로 옮길까요?\n")), "여러 줄 답의 마지막 줄이 질문(끝 빈 줄 무시)");
ok(textQuestion(stop("Want me to try a different approach, or will you run `sleep 90` yourself?")), "영어 질문");
ok(textQuestion(stop("**이 답글을 보낼까요?**")), "굵게 꾸민 질문");
ok(textQuestion(stop("(바꿀까요？)")), "전각 물음표·닫는 괄호");
ok(!textQuestion(stop("결국 아버지와 아들이 서로 이야기를 나누며 끝나요.")), "'끝나요.' 같은 말은 아님");
ok(!textQuestion(stop("고쳤습니다. 맥 앱을 다시 설치했습니다.")), "보고로 끝난 답은 아님");
ok(!textQuestion(stop("보낼 글:\n\n> 내일 회의 몇 시가 좋으세요?")), "인용으로 끝나면 아님(보낼 글 초안)");
ok(!textQuestion(stop("예시:\n```\nwhat?\n```")), "코드 블록으로 끝나면 아님");
ok(!textQuestion(stop("옮길까요?", { stop_hook_active: true })), "훅 때문에 이미 이어 간 차례는 다시 잡지 않음");
ok(!textQuestion(stop("")), "빈 답은 아님");
ok(!textQuestion({ hook_event_name: "SubagentStop", last_assistant_message: "옮길까요?" }), "하위 에이전트 끝은 아님");
ok(!textQuestion(null), "입력 없음");
const nudge = JSON.parse(askNudge());
ok(nudge.hookSpecificOutput?.hookEventName === "Stop" && /AskUserQuestion/.test(nudge.hookSpecificOutput.additionalContext), "안내: Stop 의 이어 가기 글로 질문 도구를 씀");
const en = JSON.parse(askNudge((ko, enText) => enText));
ok(/^Your reply ends with a question/.test(en.hookSpecificOutput.additionalContext), "안내: 영어 화면이면 영어로");

// 훅을 실제로 실행
const HOOK = join(dirname(fileURLToPath(import.meta.url)), "../pi-remote-hook.mjs");
const TMUX = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].find((p) => existsSync(p));
const home = mkdtempSync(join(tmpdir(), "ask-guard-"));
// 칸의 앞자리 프로그램 이름이 'claude' 로 보이게 기다리기만 하는 작은 프로그램을 그 이름으로 빌드한다
// (/bin/sleep 을 복사하면 서명 탓에 맥이 바로 끄고, 바로가기는 'sleep' 으로 보임)
const fakeClaude = join(home, "claude");
const built = spawnSync("xcrun", ["clang", "-x", "c", "-", "-o", fakeClaude], { input: "#include <unistd.h>\nint main(void){ for(;;) pause(); }\n" }).status === 0;
if (!TMUX || !built) {
  console.log(`건너뜀: ${TMUX ? "C 컴파일러" : "tmux"}가 없어 훅 실행 시험은 하지 않음`);
} else {
  const sock = `askguard${process.pid}`;
  const tm = (...a) => spawnSync(TMUX, ["-L", sock, "-f", "/dev/null", ...a], { encoding: "utf8" });
  tm("new-session", "-d", "-s", "t", "-x", "80", "-y", "24", `exec ${fakeClaude}`);
  for (let i = 0; i < 30 && tm("display", "-p", "-t", "t", "#{pane_current_command}").stdout.trim() !== "claude"; i++) await new Promise((r) => setTimeout(r, 100));
  const paneId = tm("display", "-p", "-t", "t", "#{pane_id}").stdout.trim();
  const socketPath = tm("display", "-p", "-t", "t", "#{socket_path}").stdout.trim();
  // 가짜 연결부: 훅이 넘긴 줄을 모으고 '받았음'으로 답함
  const feedDir = join(home, ".cache/pi-remote/feed");
  mkdirSync(feedDir, { recursive: true });
  const got = [];
  const server = createServer((c) => {
    c.setEncoding("utf8");
    let buf = "";
    c.on("data", (d) => {
      buf += d;
      if (buf.includes("\n")) { got.push(JSON.parse(buf.split("\n")[0])); c.write("{\"ok\":true}\n"); }
    });
  });
  await new Promise((r) => server.listen(join(feedDir, `${paneId.replace(/\W/g, "")}.sock`), r));
  const env = { ...process.env, HOME: home, TMUX: `${socketPath},0,0`, TMUX_PANE: paneId, PI_REMOTE_LANG: "ko" };
  // 훅은 기다리지 않고 띄운다(spawnSync 로 기다리면 이 프로세스가 멈춰 가짜 연결부가 답하지 못함)
  const runAsync = (e) => new Promise((res) => {
    const p = spawn(process.execPath, [HOOK], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (code) => setTimeout(() => res({ out, code }), 100));
    p.stdin.end(JSON.stringify(e));
  });
  if (!paneId || !socketPath) {
    ok(false, "시험용 tmux 칸을 만들지 못함");
  } else {
    const q = await runAsync(stop("열린 파일 두 개를 본인만 읽게 바꿀까요?", { session_id: "t1", cwd: home }));
    let ctx = "";
    try { ctx = JSON.parse(q.out).hookSpecificOutput.additionalContext; } catch { /* 출력 없음 */ }
    ok(/AskUserQuestion/.test(ctx) && got.length === 0, "훅: 질문으로 끝난 답이면 질문 도구로 다시 묻게 하고 연결부에는 넘기지 않음");
    const d = await runAsync(stop("다 고쳤습니다.", { session_id: "t1", cwd: home }));
    ok(d.out.trim() === "" && got.some((l) => l.event?.hook_event_name === "Stop" && l.event?.last_assistant_message === "다 고쳤습니다."), "훅: 보고로 끝난 답은 아무것도 내지 않고 연결부에 넘김");
    const again = await runAsync(stop("옮길까요?", { session_id: "t1", cwd: home, stop_hook_active: true }));
    ok(again.out.trim() === "" && got.some((l) => l.event?.last_assistant_message === "옮길까요?"), "훅: 이미 이어 간 차례면 그대로 연결부에 넘김");
  }
  server.close();
  tm("kill-server");
}
rmSync(home, { recursive: true, force: true });

console.log(fail ? `\n실패 ${fail}개` : "\n모두 통과");
process.exit(fail ? 1 : 0);
