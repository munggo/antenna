#!/usr/bin/env node
/**
 * pi-remote: Claude Code 훅 → 이 tmux 탭의 피드(claude-feed.mjs)에 이벤트를 넘김. 피드가 없으면 띄움.
 * - 탭 번호(TMUX_PANE)가 없으면 세션 파일에 적힌 칸으로 넘기고, 그것도 없으면(tmux 밖 iTerm2 일반 탭 등) 아무것도 안 함
 * - 아무것도 출력하지 않음(일부 훅의 출력은 대화에 들어감), 항상 0 으로 끝냄(Claude Code 를 막지 않음)
 * - 예외: '/bgtab <할 일>'(명령 파일 ~/.claude/commands/bgtab.md)은 여기서 새 탭을 열고 그 글은 AI 에 보내지 않음(막음 + 안내)
 * - 예외: 비밀번호가 필요한 sudo 명령은 새 탭(🔐sudo)에서 사용자가 확인하고 실행하게 명령을 바꿔 줌(sudo-run.mjs). pi 의 send-guard 와 같은 방식
 * - 예외: 비서 탭(@assistant)이면 대화 시작·첫 메시지 때 비서 지침을 대화에 넣음(assistant.mjs, 12-08)
 * - 예외: 추가 계정 탭이 자기 메모를 Edit·Write 할 때의 승인 창은 허용으로 답함(memory-write.mjs, 12-11)
 * - 메모에 민감한 값이 새로 들어가려 하면(PreToolUse) 받은함 소식 카드로 알림, 막지 않음(memory-write.mjs, 12-11)
 * - 예외: 답을 글로 된 질문으로 끝내고 질문 도구를 쓰지 않았으면(Stop) 한 번 이어 가 질문 도구로 다시 묻게 함(ask-guard.mjs, 12-11)
 * 작성: 서문교
 */
import { createConnection } from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 이 훅을 부른 Claude Code 의 tmux 칸. 탭 번호(TMUX_PANE)가 없으면 입력을 읽은 뒤 세션 파일로 찾는다(아래 paneFromSession)
let pane = /^%\d+$/.test(process.env.TMUX_PANE ?? "") ? process.env.TMUX_PANE : null;
const TMUX = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].find((p) => existsSync(p)) ?? "tmux";

const FEED = join(dirname(fileURLToPath(import.meta.url)), "claude-feed.mjs");
const SUDO_RUN = join(dirname(fileURLToPath(import.meta.url)), "sudo-run.mjs");
// 폰·Claude Code 에 보일 글의 언어(PI_REMOTE_LANG). 훅은 도구마다 불리므로 글이 필요한 갈래에서만 불러온다
const langMod = async () => {
  const f = ["lang.mjs", "../pi-extension/lib/lang.mjs"].map((p) => join(dirname(fileURLToPath(import.meta.url)), p)).find((p) => existsSync(p));
  return f ? import(f) : { tr: (ko) => ko };
};
const feedFile = (ext) => `${process.env.HOME}/.cache/pi-remote/feed/${pane.replace(/\W/g, "")}.${ext}`;
/** 이 칸에 남은 계정 전환(연결부의 switch-left: 전환이 대화를 비운 뒤 새 계정으로 켜기 전에 멈춤)이 있는지. 대화 비우기(/clear)는 아님.
 *  연결부와 같은 12시간 안의 것만 */
const switchLeft = (ev) => {
  if (ev?.reason === "clear") return false;
  try {
    return Date.now() - statSync(feedFile("switch-left")).mtimeMs < 12 * 3600_000;
  } catch {
    return false;
  }
};
// 연결부에 넘기지 못하고 끝난 훅의 기록(원인 찾기용). 11-14: 한 탭에서 끝 훅이 21번 중 17번 연결부에 닿지 않았는데 까닭을 몰랐다
const miss = (event, why) => {
  try {
    const f = feedFile("hook-miss.log");
    if (existsSync(f) && statSync(f).size > 64 * 1024) unlinkSync(f);
    const d = new Date();
    appendFileSync(f, `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${d.toLocaleTimeString("en-GB")} ${event} ${why}\n`);
  } catch {
    /* 기록 실패는 무시 */
  }
};
/** 탭 번호 없이 불린 훅: 같은 대화를 돌리는 살아 있는 Claude Code 의 세션 파일(~/.claude/sessions/<pid>.json)에 적힌 칸('antenna:@182.%184' → '%184') */
const paneFromSession = (id) => {
  if (!id) return null;
  const dir = `${process.env.HOME}/.claude/sessions`;
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return null;
  }
  for (const f of files) {
    try {
      const s = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (s.sessionId !== id) continue;
      process.kill(Number(s.pid), 0);   // 끝난 프로세스의 파일이면 여기서 넘어감
      const p = String(s.tmux ?? "").split(".").pop();
      if (/^%\d+$/.test(p)) return p;
    } catch {
      /* 깨졌거나 끝난 프로세스 */
    }
  }
  return null;
};
/** 이 칸에서 지금 도는 프로그램이 Claude Code 인지(pi 탭 안에서 실행한 'claude -p' 같은 것은 무시 → pi 피드와 안 엉킴). 아니면 그 이름 */
const notClaude = () => {
  try {
    const cmd = execFileSync(TMUX, ["display", "-p", "-t", pane, "#{pane_current_command}"], { encoding: "utf8", timeout: 2000 }).trim();
    return /^(\S*\/)?claude(\.exe)?$|^\d+\.\d+\.\d+$/i.test(cmd) ? null : `앞자리 '${cmd}' 라 넘기지 않음`;
  } catch (e) {
    return `칸을 읽지 못함(${e?.code ?? e?.signal ?? "오류"})`;
  }
};
/** 이 훅을 부른 Claude Code 가 그 칸 Claude Code 가 낳은 별도 실행(그 탭 대화가 돌린 'claude -p' 등)인지: 위로 Claude Code 가 둘 이상.
 *  그런 실행은 탭 번호(TMUX_PANE)를 물려받아 이 칸으로 오는데, 넘기면 연결부가 그 대화로 화면을 바꾸고 그 끝 신호에 꺼졌다(11-27).
 *  프로세스 목록을 읽지 못하면 예전처럼 넘긴다. 이름은 대소문자를 가림(Claude 데스크톱 앱 'Claude' 는 아님) */
const childClaude = () => {
  const procs = new Map();
  try {
    for (const l of execFileSync("ps", ["-axo", "pid=,ppid=,comm="], { encoding: "utf8", timeout: 2000 }).split("\n")) {
      const m = l.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
      if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), name: m[3].trim().split("/").pop() });
    }
  } catch {
    return false;
  }
  let found = 0;
  for (let p = process.ppid, n = 0; p > 1 && procs.has(p) && n < 64; p = procs.get(p).ppid, n++) {
    if (/^claude(\.exe)?$|^\d+\.\d+\.\d+$/.test(procs.get(p).name) && ++found >= 2) return true;
  }
  return false;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 연결부에 한 줄을 넘긴다. 보내고 바로 닫지 않고 연결부가 무엇이든 한 줄 답할 때까지(새 판은 '받았음', 옛 판은 대화 전체) 최대 1.5초 기다린다.
 *  바쁜 연결부가 연결을 늦게 받으면 닫힌 소켓에 쓰다 오류가 나 이 줄까지 버렸다(11-14). 연결이 열려 있으면 그런 일이 없다.
 *  'ok'(답함), 'silent'(넘겼지만 답이 없음), false(붙지 못함) */
const send = (line) =>
  new Promise((res) => {
    const c = createConnection(feedFile("sock"));
    const t = setTimeout(() => { c.destroy(); res(false); }, 2000);   // 연결부가 잠깐 바빠도 새로 띄우지 않게(둘이 같이 돌면 상태가 엉킴)
    let wait = null;
    let finished = false;
    const done = (answered) => {
      if (finished) return;
      finished = true;
      clearTimeout(wait);
      if (!answered) miss(String(JSON.parse(line)?.event?.hook_event_name ?? "?"), "넘겼지만 연결부가 1.5초 안에 답하지 않음");
      const r = answered ? "ok" : "silent";
      c.end(() => res(r));
      setTimeout(() => { c.destroy(); res(r); }, 300).unref();
    };
    c.on("error", () => { clearTimeout(t); clearTimeout(wait); res(false); });
    c.on("connect", () => {
      clearTimeout(t);
      c.write(line);
      wait = setTimeout(() => done(false), 1500);
      let got = "";
      c.setEncoding("utf8");
      c.on("data", (d) => {
        got += d;
        if (got.includes("\n")) setTimeout(() => done(true), 30);   // 첫 줄을 받으면 그 연결부는 이 연결을 받아 읽는 중
      });
    });
  });
// 굳은 연결부 알아보기(12-10): lsof 가 끊을 수 없는 대기에 빠지자 연결부의 이벤트 루프가 1시간 넘게 멈췄다. 소켓은 커널이 받아 주므로
// 붙기는 되는데 답이 없어 훅은 기록만 남기고 넘어갔고, 끝난 탭이 '작업 중'으로 남았다. 연결부는 살아 있음 표시(<칸>.alive: pid)를
// 5초마다 다시 쓴다. 답이 없을 때 그 표시가 STUCK_MS 넘게 그대로이면 굳은 것으로 본다(잠깐 바쁜 연결부는 표시가 새로워 그대로 둔다)
const STUCK_MS = Number(process.env.PI_REMOTE_STUCK_SEC ?? 30) * 1000;
/** 굳은 연결부면 { pid, age }. 표시가 없거나(예전 판 연결부) 새롭거나, 그 pid 가 이 칸의 연결부가 아니면(이미 끝남·번호 재사용) null */
const stuckFeed = () => {
  try {
    const f = feedFile("alive");
    const age = Date.now() - statSync(f).mtimeMs;
    if (age < STUCK_MS) return null;
    const pid = Number(readFileSync(f, "utf8").trim());
    if (!(pid > 1)) return null;
    const cmd = execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 }).trim();
    return cmd.endsWith(`claude-feed.mjs ${pane}`) ? { pid, age } : null;
  } catch {
    return null;
  }
};
/** 다른 훅이 굳은 연결부를 끄고 새로 띄우는 중인지(잠금 파일이 20초 안의 것) */
const reviving = () => {
  try {
    return Date.now() - statSync(feedFile("revive")).mtimeMs < 20_000;
  } catch {
    return false;
  }
};
/** 여러 훅이 같이 굳은 것을 보면 하나만 끄고 띄움(20초 동안). 못 잡은 훅은 새 연결부에 보내기만.
 *  잠금을 먼저 만들어 보고 이미 있을 때만 오래됐는지 본다(먼저 지우면 다른 훅이 막 잡은 잠금을 지워 둘이 띄우고, 거의 같이 뜬 연결부 둘이 서로를 끈다) */
const takeRevive = () => {
  const f = feedFile("revive");
  for (let i = 0; i < 2; i++) {
    try {
      closeSync(openSync(f, "wx"));
      return true;
    } catch {
      if (reviving()) return false;
      try {
        unlinkSync(f);   // 20초 넘은 잠금(띄우다 멈춘 훅의 것)
      } catch {
        /* 그새 지워짐 */
      }
    }
  }
  return false;
};

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", async () => {
  try {
    const ev = JSON.parse(input);
    // 메모에 민감한 값(생년월일·카드·계좌·비밀번호 등)이 새로 들어가려 하면 받은함 소식 카드로 알림(막지 않음, 값은 옮기지 않음. memory-write.mjs, 12-11)
    if (ev.hook_event_name === "PreToolUse" && /^(Edit|Write|MultiEdit)$/.test(String(ev.tool_name ?? ""))) {
      try {
        const { memoryNotice, noticeCard, sendNotice } = await import("./memory-write.mjs");
        const n = memoryNotice(ev);
        if (n) {
          const t = (...a) => { try { return execFileSync(TMUX, a, { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
          const session = pane ? t("display", "-p", "-t", pane, "#{session_name}") : "";
          const rows = t("list-windows", "-t", `=${session || process.env.PI_TMUX_SESSION || "antenna"}`, "-F", "#{window_index}:::#{@assistant}:::#{window_name}").split("\n").map((l) => l.split(":::"));
          const win = rows.find((r) => r[1] === "1") ?? rows.find((r) => r[2] === "Home");   // 알림을 누르면 열 탭: 비서 탭 → 'Home'
          const sent = await sendNotice(noticeCard(n), { session, window: win ? Number(win[0]) : 0 });
          if (pane) miss("PreToolUse", `메모 민감한 값 알림 ${sent ? "보냄" : "못 보냄(알림 소켓 없음)"}: ${n.kinds.join("·")} · ${n.file.split("/").pop()}`);
        }
      } catch {
        /* 알림을 못 해도 쓰기는 그대로 */
      }
    }
    // 추가 계정 탭이 자기 메모를 쓸 때 바로가기 탓에 뜨는 승인 창: 메인 계정처럼 묻지 않고 허용하고 폰 카드도 띄우지 않음(memory-write.mjs)
    if (ev.hook_event_name === "PermissionRequest") {
      try {
        const { ownMemoryWrite, ALLOW } = await import("./memory-write.mjs");
        if (ownMemoryWrite(ev)) {
          process.stdout.write(ALLOW);
          if (pane) miss("PermissionRequest", `자기 메모 쓰기라 승인 창 없이 허용(${String(ev.tool_input?.file_path ?? "").split("/").pop()})`);
          return process.exit(0);
        }
      } catch {
        /* 판정을 못 하면 원래 흐름대로(승인 창·폰 카드) */
      }
    }
    if (!pane) {
      pane = paneFromSession(ev.session_id);
      if (!pane) return process.exit(0);   // tmux 밖(iTerm2 일반 탭 등)
      miss(ev.hook_event_name, `탭 번호 없이 불림 → 세션 파일로 칸 ${pane} 을 찾아 넘김`);
    }
    const skip = notClaude();
    if (skip) {
      miss(ev.hook_event_name, skip);
      return process.exit(0);
    }
    // 백그라운드 탭: '/bgtab <할 일>' → 같은 폴더에 새 탭을 열어 Claude Code 에 맡김. 이 글은 AI 에 보내지 않음
    const bg = ev.hook_event_name === "UserPromptSubmit" ? String(ev.prompt ?? "").match(/^\/bgtab(?:\s+([\s\S]*))?$/) : null;
    if (bg) {
      let reason;
      const { tr } = await langMod();
      try {
        const { launchBackground } = await import("./bg-launch.mjs");
        const r = launchBackground({ agent: "claude", cwd: ev.cwd || process.cwd(), task: bg[1] ?? "", originPane: pane, by: "user" });
        reason = tr(`맡긴 일을 탭 ${r.window}(${r.name})에서 시작했어요. 끝나면 결과를 여기로 알려 드려요`, `Started the delegated task in tab ${r.window} (${r.name}). The result comes back here when it's done`);
      } catch (e) {
        reason = tr(`맡긴 일을 할 탭을 열지 못했어요: ${e?.message ?? e}`, `Couldn't open a tab for the delegated task: ${e?.message ?? e}`);
      }
      process.stdout.write(JSON.stringify({ decision: "block", reason }));
      return process.exit(0);
    }
    // 비밀번호가 필요한 sudo: 명령 실행에는 비밀번호를 넣을 터미널이 없어, 새 탭(🔐sudo)에서 사용자가 확인하고 실행하게 명령을 바꿈.
    // 탭에서 설명을 보고 Enter 를 눌러야 실행되므로(q 로 취소) Claude Code 의 승인 창은 따로 띄우지 않음
    if (ev.hook_event_name === "PreToolUse" && ev.tool_name === "Bash" && /\bsudo\b/.test(String(ev.tool_input?.command ?? ""))) {
      try {
        const { sudoNeedsPassword } = await import("./sudo-check.mjs");
        const cmd = String(ev.tool_input.command);
        if (sudoNeedsPassword(cmd)) {
          const { tr } = await langMod();
          const job = Buffer.from(JSON.stringify({ cmd, explain: String(ev.tool_input.description ?? "") })).toString("base64");
          process.stdout.write(JSON.stringify({
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "allow",
              permissionDecisionReason: tr("관리자 권한 명령: 새 탭(🔐sudo)에서 사용자가 확인하고 실행해요", "Admin command: you confirm and run it in a new tab (🔐sudo)"),
              updatedInput: { ...ev.tool_input, command: `"${process.execPath}" "${SUDO_RUN}" ${job}`, timeout: 600_000 },
            },
          }));
        }
      } catch {
        /* 판정을 못 하면 원래 흐름대로 */
      }
    }
    // 그 칸 Claude Code 가 낳은 별도 실행의 훅은 그 칸 대화가 아니므로 연결부에 넘기지 않음(위 sudo 바꾸기는 그대로)
    if (childClaude()) {
      if (/^Session(Start|End)$/.test(ev.hook_event_name)) miss(ev.hook_event_name, `그 칸 Claude Code 가 낳은 별도 실행(${String(ev.session_id ?? "").slice(0, 8)})이라 넘기지 않음`);
      return process.exit(0);
    }
    // 답을 글로 된 질문으로 끝내고 질문 도구를 쓰지 않음: 폰에 질문 창이 없으니 한 번 이어 가 질문 도구로 다시 묻게 함(ask-guard.mjs, 12-11).
    // 이어 가므로 연결부에는 넘기지 않음(넘기면 일이 끝난 것으로 보고 '질문이 있어요' 알림이 질문 창 알림보다 먼저 감)
    if (ev.hook_event_name === "Stop") {
      try {
        const { textQuestion, askNudge } = await import("./ask-guard.mjs");
        if (textQuestion(ev)) {
          const { tr } = await langMod();
          process.stdout.write(askNudge(tr));
          miss("Stop", "글로만 물은 답이라 질문 도구로 다시 묻게 함");
          return process.exit(0);
        }
      } catch {
        /* 판정을 못 하면 원래대로 끝냄 */
      }
    }
    // 비서 탭이면 비서 지침을 넣음(대화 시작 때는 늘, 메시지 때는 그 대화에 아직 넣지 않았을 때만)
    if (ev.hook_event_name === "SessionStart" || ev.hook_event_name === "UserPromptSubmit") {
      try {
        const { assistantContext, isAssistantPane } = await import("./assistant.mjs");
        const ctx = assistantContext({ pane, event: ev, isAssistant: (p) => isAssistantPane(p, TMUX) });
        if (ctx) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: ev.hook_event_name, additionalContext: ctx } }));
      } catch (e) {
        miss(ev.hook_event_name, `비서 지침을 넣지 못함(${String(e?.message ?? e).slice(0, 80)})`);
      }
    }
    const line = `${JSON.stringify({ cmd: "hook", once: true, event: ev })}\n`;   // once: 보내고 닫는 연결(연결부가 대화를 보내지 않고 '받았음'만 답함)
    const r = await send(line);
    if (r === "ok") return process.exit(0);
    // 붙었는데 답이 없음: 바쁠 뿐이면 줄은 소켓에 들어갔으니 연결부가 곧 읽는다(예전처럼 끝냄). 굳었으면 끄고 새로 띄움
    const stuck = stuckFeed();
    if (r === "silent" && !stuck) return process.exit(0);
    let launch = true;   // 새 연결부를 띄울지(다른 훅이 이미 띄우는 중이면 보내기만)
    if (stuck) {
      launch = takeRevive();
      if (launch) {
        try {
          process.kill(stuck.pid, "SIGKILL");   // 이벤트 루프가 멈춰 SIGTERM 처리기가 돌지 못함
        } catch {
          /* 그새 끝남 */
        }
        miss(ev.hook_event_name, `연결부가 굳음(살아 있음 표시가 ${Math.round(stuck.age / 1000)}초째 그대로) → ${stuck.pid} 를 SIGKILL 로 끄고 새로 띄움`);
      } else miss(ev.hook_event_name, "연결부가 굳어 다른 훅이 다시 띄우는 중 → 새 연결부에 보냄");
    } else if (reviving()) {
      // 다른 훅이 굳은 연결부를 막 끈 뒤라 붙지 못함: 또 띄우지 않고 그 훅이 띄운 연결부에 보냄
      launch = false;
      miss(ev.hook_event_name, "다른 훅이 연결부를 다시 띄우는 중 → 새 연결부에 보냄");
    }
    // 다 했으면 되살리기 잠금을 풂(새 연결부가 또 굳으면 다음 훅이 바로 되살리게)
    const unlock = () => {
      if (!stuck || !launch) return;
      try {
        unlinkSync(feedFile("revive"));
      } catch {
        /* 이미 없음 */
      }
    };
    if (ev.hook_event_name === "SessionEnd" && !switchLeft(ev)) {
      unlock();   // 대화가 끝남: 굳은 연결부만 끄고 새로 띄우지 않음
      return process.exit(0);
    }
    // 남은 계정 전환이 있으면(대화를 비운 뒤 멈춤) 대화가 끝나도 연결부를 띄워 넘김: 그 연결부가 정한 계정으로 다시 켜고 문서를 넘긴다(12-10)
    if (ev.hook_event_name === "SessionEnd") miss("SessionEnd", "남은 계정 전환이 있어 연결부를 띄워 넘김");
    if (launch) {
      // 피드가 없으면 띄우고(토큰은 넘기지 않음) 소켓이 생기면 보냄
      if (!stuck) miss(ev.hook_event_name, existsSync(feedFile("sock")) ? "연결부에 붙지 못해 새로 띄움" : "연결부가 없어 띄움");
      const env = { ...process.env };
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      delete env.PI_CLAUDE_ACCOUNT;   // 계정 표시도 넘기지 않음(연결부가 띄우는 다른 프로그램이 이 탭 계정을 물려받지 않게)
      delete env.CLAUDE_CONFIG_DIR;   // 직접 로그인으로 켠 추가 계정의 설정 폴더도(11-25)
      spawn(process.execPath, [FEED, pane], { detached: true, stdio: "ignore", env }).unref();
    }
    // 새 연결부가 소켓을 열 때까지(최대 6초) 다시 보냄. 답이 없어도 굳은 연결부가 아니면 넘긴 것으로 봄(예전처럼)
    let sent = false;
    for (const until = Date.now() + 6000; !sent && Date.now() < until;) {
      await sleep(100);
      const again = await send(line);
      sent = again === "ok" || (again === "silent" && !stuckFeed());
    }
    if (!sent) miss(ev.hook_event_name, "새로 띄운 연결부에도 넘기지 못함");
    unlock();
  } catch (e) {
    /* 훅 실패는 Claude Code 에 영향 없게 */
    miss("?", `훅 처리 중 오류(${String(e?.message ?? e).slice(0, 80)})`);
  }
  process.exit(0);
});
