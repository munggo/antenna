// 연결부가 바깥 명령(lsof)에 굳지 않는지, 굳은 연결부를 훅이 다시 띄우는지 시험(모델을 부르지 않음, 1분쯤).
// 12-10: 아이폰 연결 드라이브가 멈추자 lsof 가 끊을 수 없는 대기(U 상태)에 빠지고, execFileSync 로 그것을 기다린 연결부가 1시간 넘게 멈춰
// 끝난 탭이 '작업 중'으로 남았다. 훅은 붙기는 되는데 답이 없으니 기록만 남기고 넘어갔다.
// 1) 느린 명령 도우미(slowRunner): 출력·실패 코드여도 출력, 시간이 지나면 기다리지 않음(그동안 이벤트 루프가 돎), 안 끝난 프로세스가
//    남아 있으면 같은 명령은 새로 부르지 않음(다른 명령은 부름), 그것이 끝나면 다시 부름, 같은 명령 줄을 같이 부르면 한 번만 띄움
// 2) 가짜 lsof(SIGTERM 을 무시하고 오래 잠듦: 예전 execFileSync 는 이것을 끝없이 기다렸다)를 PATH 앞에 둠: 그동안에도 연결부가 훅에 답하고,
//    끝 훅으로 '작업 중'이 풀리고, 폰 화면 자료를 주고, 기다리지 않은 까닭을 기록에 남기고, 살아 있음 표시를 계속 다시 씀
// 3) 훅: 잠깐 멈춘(바쁜) 연결부는 끄지 않음, 살아 있음 표시가 없는(예전 판) 연결부도 끄지 않음,
//    표시가 오래된 굳은 연결부는 SIGKILL 로 끄고 새로 띄워 그 훅을 넘김, 여러 훅이 같이 와도 연결부는 하나
// 4) 새로 뜬 연결부가 SIGTERM 에 꺼지지 않는 예전 연결부를 SIGKILL 로 끄고 기록에 남김
// 따로 띄운 tmux 서버(TMUX_TMPDIR)·가짜 홈만 쓴다. 쓰는 tmux 서버와 쓰는 연결부는 건드리지 않는다(칸 번호도 겹치지 않게 고름).
// 실행: node claude-remote/test/feed-stuck.test.mjs
// 작성: 서문교
import { execFileSync, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createConnection } from "node:net";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FEED = join(HERE, "..", "claude-feed.mjs"), HOOK = join(HERE, "..", "pi-remote-hook.mjs");
const ROOT = `/tmp/antenna-stuck-${process.pid}`, HOME = `${ROOT}/home`;
const TMUX = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].find((p) => existsSync(p)) ?? "tmux";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 200) => { for (let t = 0; t < ms; t += step) { const v = await fn(); if (v) return v; await sleep(step); } return fn(); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// ── 1) 느린 명령 도우미 ──
{
  const { slowRunner } = await import(FEED);
  ok(typeof slowRunner === "function", "1) 느린 명령 도우미가 있음");
  if (typeof slowRunner === "function") {
    const run = slowRunner({ ms: 2000 });
    ok((await run("echo", ["안녕"])) === "안녕\n", "1) 명령의 출력을 돌려줌");
    ok((await run("/bin/sh", ["-c", "echo 찾음; exit 1"])) === "찾음\n", "1) 실패 코드로 끝나도 나온 글은 씀(lsof·pgrep 은 못 찾으면 1)");
    // 끝나지 않는 가짜 프로세스(U 상태처럼 SIGKILL 에도 안 죽음)
    const logs = [];
    const children = [];
    const fakeExec = (cmd) => {
      const c = Object.assign(new EventEmitter(), { cmd, pid: 40000 + children.length, exitCode: null, signalCode: null, killed: [], kill(sig) { this.killed.push(sig); } });
      children.push(c);
      return c;
    };
    const run2 = slowRunner({ ms: 300, log: (m) => logs.push(m), exec: fakeExec });
    let ticks = 0;
    const iv = setInterval(() => ticks++, 20);
    const t0 = Date.now();
    const r1 = await run2("lsof", ["-F", "pn", "+D", "/x"]);
    const waited = Date.now() - t0;
    clearInterval(iv);
    ok(r1 === null && waited >= 280 && waited < 1500, `1) 시간이 지나면 기다리지 않고 '모름'(${waited}ms)`);
    ok(ticks >= 5, `1) 기다리는 동안에도 이벤트 루프가 돎(타이머 ${ticks}번)`);
    ok(children[0].killed.includes("SIGKILL") && logs.some((l) => /0\.3초 안에 끝나지 않아 기다리지 않음.*lsof/.test(l)), "1) 안 끝난 프로세스에 SIGKILL 을 보내고 기록에 남김");
    const t1 = Date.now();
    const r2 = await run2("lsof", ["-t", "/y"]);
    ok(r2 === null && children.length === 1 && Date.now() - t1 < 50, "1) 앞의 lsof 가 남아 있는 동안 lsof 는 새로 부르지 않음(바로 '모름')");
    void run2("pgrep", ["-P", "1"]);
    ok(children.length === 2 && children[1].cmd === "pgrep", "1) 다른 명령(pgrep)은 그대로 부름");
    children[0].exitCode = 0;
    children[0].emit("exit", 0, null);
    void run2("lsof", ["-t", "/y"]);
    ok(children.length === 3 && children[2].cmd === "lsof", "1) 남아 있던 lsof 가 끝나면 다시 부름");
    // 같은 명령 줄을 같이 부르면 한 번만 띄우고 같은 결과
    let n = 0;
    const run3 = slowRunner({ ms: 2000, exec: (cmd, args, opts, cb) => { n++; const c = Object.assign(new EventEmitter(), { pid: 1, exitCode: null, signalCode: null, kill() {} }); setTimeout(() => { c.exitCode = 0; cb(null, "같음\n"); }, 100); return c; } });
    const [a, b] = await Promise.all([run3("ps", ["-ax"]), run3("ps", ["-ax"])]);
    ok(n === 1 && a === "같음\n" && b === "같음\n", "1) 같은 명령 줄을 같이 부르면 한 번만 띄움");
  }
}

// ── 시험 tmux 서버·가짜 Claude Code·가짜 lsof ──
const env = { ...process.env, HOME, TMUX_TMPDIR: `${ROOT}/tmux`, PATH: `${ROOT}/fakebin:${process.env.PATH}`,
  PI_REMOTE_JOBS_TICK_MS: "400", PI_REMOTE_SLOW_CMD_MS: "1500", PI_REMOTE_ALIVE_TICK_MS: "500", PI_REMOTE_STUCK_SEC: "4" };
delete env.TMUX;
delete env.TMUX_PANE;
for (const d of [`${ROOT}/tmux`, `${HOME}/.cache/pi-remote/feed`, `${ROOT}/bin`, `${ROOT}/fakebin`, `${ROOT}/out`]) mkdirSync(d, { recursive: true });
const LSOF_PIDS = `${ROOT}/lsof.pids`;
// 가짜 lsof: 부를 때마다 pid 를 적고 SIGTERM 을 무시한 채 10분 잠듦(exec 라 pid 가 그대로)
writeFileSync(`${ROOT}/fakebin/lsof`, `#!/bin/sh\necho $$ >> ${LSOF_PIDS}\ntrap '' TERM\nexec /bin/sleep 600\n`, { mode: 0o755 });
const tm = (...a) => { try { return execFileSync(TMUX, a, { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
// 가짜 Claude Code: 프로그램 이름이 버전 번호 꼴(실제 Claude Code 도 '2.1.332' 처럼 보임). 화면만 그리고 가만히 있음
const BIN = `${ROOT}/bin/9.9.9`;
try { linkSync(process.execPath, BIN); } catch { symlinkSync(process.execPath, BIN); }
writeFileSync(`${ROOT}/fake.mjs`, `process.stdout.write("\\x1b[2J\\x1b[H⏺ 가짜 Claude Code\\r\\n❯ "); setInterval(() => {}, 1e9);\n`);
// 쓰는 쪽 칸 번호(쓰는 tmux 서버의 칸, 도는 연결부의 칸)와 겹치지 않는 시험 칸 고르기(연결부는 뜰 때 같은 칸 번호의 다른 연결부를 끔)
const used = new Set();
try { for (const p of execFileSync(TMUX, ["list-panes", "-a", "-F", "#{pane_id}"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n")) if (p) used.add(p.trim()); } catch { /* 쓰는 tmux 없음 */ }
try { for (const l of execFileSync("pgrep", ["-fl", "claude-feed\\.mjs %[0-9]+$"], { encoding: "utf8" }).split("\n")) { const m = l.match(/(%\d+)$/); if (m) used.add(m[1]); } } catch { /* 도는 연결부 없음 */ }
tm("new-session", "-d", "-s", "stuck", "-x", "100", "-y", "30", "sleep 3600");
let pane = tm("display", "-p", "-t", "stuck:", "#{pane_id}");
while (pane && used.has(pane)) pane = tm("new-window", "-d", "-t", "stuck:", "-P", "-F", "#{pane_id}", "sleep 3600");
tm("respawn-pane", "-k", "-t", pane, `${BIN} ${ROOT}/fake.mjs`);
const tag = pane.replace(/\W/g, "");
const FD = `${HOME}/.cache/pi-remote/feed`;
const SOCK = `${FD}/${tag}.sock`, LOG = `${FD}/${tag}.hooks.log`, MISS = `${FD}/${tag}.hook-miss.log`, ALIVE = `${FD}/${tag}.alive`;
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
const pids = () => { try { return execFileSync("pgrep", ["-f", `claude-feed\\.mjs ${pane}$`], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number); } catch { return []; } };
const status = () => tm("show-options", "-w", "-v", "-t", pane, "@pi_status") ?? "";
// 대화 기록: 뒤에서 도는 셸 하나(연결부가 그 출력 파일을 연 프로세스를 lsof 로 찾음)
const TR = `${ROOT}/t.jsonl`, OUT = `${ROOT}/out/job.output`;
writeFileSync(OUT, "진행\n");
const at = (s) => new Date(Date.now() - s * 1000).toISOString();
writeFileSync(TR, [
  { type: "assistant", uuid: "a1", timestamp: at(60), message: { id: "m1", content: [{ type: "tool_use", id: "tb", name: "Bash", input: { command: "sleep 600", description: "긴 시험 돌리기", run_in_background: true } }], stop_reason: "tool_use" } },
  { type: "user", uuid: "u1", timestamp: at(60), toolUseResult: { backgroundTaskId: "bshx" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tb", content: `Command running in background with ID: bshx. Output is being written to: ${OUT}. You will be notified when it completes.` }] } },
].map((o) => JSON.stringify(o)).join("\n") + "\n");
const SID = "cccc3333-0000-0000-0000-000000000000";
// 훅을 진짜처럼 부름(그 칸의 Claude Code 가 부른 것처럼 TMUX_PANE 을 줌). 끝날 때까지 걸린 시간
const hook = (name, extra = {}) => new Promise((res) => {
  const t0 = Date.now();
  const h = spawn(process.execPath, [HOOK], { env: { ...env, TMUX_PANE: pane }, stdio: ["pipe", "ignore", "ignore"] });
  h.on("exit", () => res(Date.now() - t0));
  h.stdin.end(JSON.stringify({ hook_event_name: name, session_id: SID, transcript_path: TR, cwd: ROOT, ...extra }));
});
// 연결부에 붙어 첫 줄(대화 전체) 받기. 못 받으면 null
const snapshot = (ms = 3000) => new Promise((res) => {
  const c = createConnection(SOCK);
  let b = "";
  const t = setTimeout(() => { c.destroy(); res(null); }, ms);
  c.setEncoding("utf8");
  c.on("connect", () => c.write('{"hello":true}\n'));
  c.on("data", (d) => { b += d; const i = b.indexOf("\n"); if (i >= 0) { clearTimeout(t); c.destroy(); try { res(JSON.parse(b.slice(0, i))); } catch { res(null); } } });
  c.on("error", () => { clearTimeout(t); res(null); });
});
const count = (f, re) => (read(f).match(re) ?? []).length;
const lsofPids = () => read(LSOF_PIDS).split("\n").filter(Boolean).map(Number);

try {
  const fake = await waitFor(() => tm("display", "-p", "-t", pane, "#{pane_current_command}") === "9.9.9", 5000);
  ok(!used.has(pane) && fake, `시험 칸 ${pane}(쓰는 칸과 겹치지 않음)에 가짜 Claude Code`);
  spawn(process.execPath, [FEED, pane], { env, stdio: "ignore", detached: true }).unref();
  await waitFor(() => existsSync(SOCK), 8000);
  const first = pids()[0];
  ok(existsSync(SOCK) && first, "시험 연결부가 뜸");

  // ── 2) 가짜 lsof 가 오래 잠든 동안 ──
  await hook("SessionStart", { source: "startup" });
  await hook("UserPromptSubmit", { prompt: "일해 줘" });
  ok(await waitFor(() => status() === "working", 3000), "2) 메시지 훅으로 탭이 '작업 중'");
  const called = await waitFor(() => lsofPids().length > 0, 6000);
  ok(Boolean(called), "2) 연결부가 뒤에서 도는 셸을 찾으려고 lsof(가짜, 오래 잠듦)를 부름");
  await sleep(300);
  const missBefore = count(MISS, /답하지 않음/g);
  const took = await hook("Stop", { last_assistant_message: "다 했어요" });
  ok(count(MISS, /답하지 않음/g) === missBefore && took < 1500, `2) lsof 가 끝나지 않은 동안에도 연결부가 훅에 바로 답함(${took}ms)`);
  ok(await waitFor(() => status() !== "working", 3000), `2) 끝 훅으로 '작업 중'이 풀림(지금 '${status()}')`);
  const t0 = Date.now();
  const snap = await snapshot();
  ok(snap?.t === "snapshot" && Date.now() - t0 < 1500, `2) 폰 화면 자료를 바로 줌(${Date.now() - t0}ms)`);
  ok(await waitFor(() => /바깥 명령이 1\.5초 안에 끝나지 않아 기다리지 않음.*lsof/.test(read(LOG)), 5000), "2) 기다리지 않은 까닭(lsof)을 연결부 기록에 남김");
  await sleep(1200);
  const aliveAge = existsSync(ALIVE) ? Date.now() - statSync(ALIVE).mtimeMs : Infinity;
  ok(Number(read(ALIVE).trim()) === first && aliveAge < 1500, `2) 살아 있음 표시에 연결부 pid 를 적고 계속 다시 씀(${Math.round(aliveAge)}ms 전)`);
  const leftLsof = lsofPids().filter(alive);
  ok(leftLsof.length <= 1, `2) 끝나지 않은 lsof 를 끄고 쌓아 두지 않음(부른 ${lsofPids().length}번 가운데 남은 것 ${leftLsof.length}개)`);

  // ── 3) 훅이 굳은 연결부를 알아봄 ──
  // 3-1) 잠깐 멈춘(바쁜) 연결부: 표시가 새로우니 끄지 않음, 풀리면 그 훅을 읽음
  process.kill(first, "SIGSTOP");
  await hook("Notification", { notification_type: "busy-check", message: "바쁨" });
  ok(alive(first) && !/굳음/.test(read(MISS)) && /답하지 않음/.test(read(MISS)), "3) 잠깐 멈춘(바쁜) 연결부는 끄지 않음");
  process.kill(first, "SIGCONT");
  ok(await waitFor(() => /Notification/.test(read(LOG)), 4000), "3) 멈춤이 풀리면 그동안 넘긴 훅을 읽음");

  // 3-2) 살아 있음 표시가 없는(예전 판) 연결부: 오래 멈춰도 끄지 않음
  process.kill(first, "SIGSTOP");
  rmSync(ALIVE, { force: true });
  await sleep(4500);
  await hook("Notification", { notification_type: "old-feed", message: "예전 판" });
  ok(alive(first) && !/굳음/.test(read(MISS)), "3) 살아 있음 표시가 없는(예전 판) 연결부는 끄지 않음");
  process.kill(first, "SIGCONT");
  await waitFor(() => existsSync(ALIVE), 3000);

  // 3-3) 굳은 연결부: 표시가 4초 넘게 그대로 → SIGKILL 로 끄고 새로 띄워 그 훅을 넘김
  process.kill(first, "SIGSTOP");
  await sleep(4500);
  await hook("Stop", { last_assistant_message: "굳은 뒤의 끝" });
  const second = await waitFor(() => pids().find((p) => p !== first), 5000);
  ok(!alive(first) && second && pids().length === 1, `3) 굳은 연결부(${first})는 SIGKILL 로 끄고 새로 띄움(${second})`);
  ok(/연결부가 굳음\(살아 있음 표시가 \d+초째 그대로\) → \d+ 를 SIGKILL 로 끄고 새로 띄움/.test(read(MISS)), "3) 훅 기록(hook-miss)에 굳어서 끄고 띄운 것을 남김");
  ok(await waitFor(() => (read(LOG).match(/Stop/g) ?? []).length >= 2, 4000), "3) 그 훅(끝)을 새 연결부가 받음");
  ok((await snapshot())?.t === "snapshot", "3) 새 연결부가 폰 화면 자료를 줌");
  ok(!existsSync(`${FD}/${tag}.revive`), "3) 다 띄운 뒤 되살리기 잠금을 풂");

  // 3-4) 굳은 연결부에 훅 셋이 같이 옴: 하나만 끄고 띄움, 연결부는 하나
  await waitFor(() => existsSync(ALIVE) && Number(read(ALIVE).trim()) === second, 3000);
  if (second) process.kill(second, "SIGSTOP");
  await sleep(4500);
  await Promise.all([hook("PostToolUse", { tool_name: "Read", tool_use_id: "t1" }), hook("PostToolUse", { tool_name: "Read", tool_use_id: "t2" }), hook("PostToolUse", { tool_name: "Read", tool_use_id: "t3" })]);
  await sleep(1500);
  const third = pids();
  ok(!alive(second) && third.length === 1 && third[0] !== second, `3) 훅 셋이 같이 와도 연결부는 하나(${third.join(",")})`);
  ok(count(MISS, /SIGKILL 로 끄고 새로 띄움/g) === 2, "3) 끄고 띄운 것은 그중 하나뿐");

  // ── 4) 새로 뜬 연결부가 SIGTERM 에 꺼지지 않는 예전 연결부를 SIGKILL 로 끔 ──
  if (!pids().length) {
    spawn(process.execPath, [FEED, pane], { env, stdio: "ignore", detached: true }).unref();
    await waitFor(() => pids().length && existsSync(SOCK), 8000);
  }
  const old = pids()[0];
  process.kill(old, "SIGSTOP");
  spawn(process.execPath, [FEED, pane], { env, stdio: "ignore", detached: true }).unref();
  const fourth = await waitFor(() => pids().find((p) => p !== old && !alive(old) && p), 8000);
  ok(!alive(old) && fourth && pids().length === 1, `4) 새 연결부가 꺼지지 않는 예전 연결부(${old})를 SIGKILL 로 끔`);
  ok(await waitFor(() => new RegExp(`예전 연결부 ${old} 가 SIGTERM 에 3초 안에 꺼지지 않아 SIGKILL 로 끔`).test(read(LOG)), 4000), "4) 연결부 기록에 남김");
} finally {
  // 실패하면 까닭을 볼 수 있게 기록 끝부분을 찍음
  if (fail) for (const [n, f] of [["훅 기록", MISS], ["연결부 기록", LOG], ["오류 기록", `${FD}/${tag}.crash.log`]]) console.log(`--- ${n}\n${read(f).split("\n").slice(-25).join("\n")}`);
  for (const p of pids()) try { process.kill(p, "SIGCONT"); process.kill(p, "SIGKILL"); } catch { /* 이미 끝남 */ }
  for (const p of lsofPids()) try { process.kill(p, "SIGKILL"); } catch { /* 이미 끝남 */ }
  tm("kill-server");
  rmSync(ROOT, { recursive: true, force: true });
}
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
