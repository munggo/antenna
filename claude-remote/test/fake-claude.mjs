// 시험용 가짜 Claude Code(모델을 부르지 않음). tmux 칸에서 이름이 버전 번호 꼴인 node(예: 9.9.9)로 띄운다(연결부가 Claude Code 로 여김).
//   node fake-claude.mjs <폴더>              가짜 Claude Code: <폴더>/cmd 가 생기면 진짜처럼 명령 셸(shell-snapshots 를 읽는 zsh)을
//                                           자기 프로세스 묶음으로 띄워 출력을 <폴더>/job.output 에 쓰고 셸 번호를 <폴더>/shell.pid 에 적음.
//                                           칸에 붙여 넣은 글은 <폴더>/typed.txt 에 적음. /compact 가 들어오면 압축을 흉내 냄(진행 줄 8초 → 기록에 압축 줄·요약 줄)
//   node fake-claude.mjs --feed <폴더> <칸>  그 칸의 연결부에 대화 기록(뒤에서 도는 셸 'bshapp'·에이전트 'aagapp')을 알려 줌
// 앱 화면 시험(test/app.sh)과 연결부 시험(claude-remote/test/bg-jobs.test.mjs)이 쓴다
// 작성: 서문교
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";

const [a1, a2, a3] = process.argv.slice(2);
if (a1 === "--feed") {
  const dir = a2, pane = a3;
  const sock = `${process.env.HOME}/.cache/pi-remote/feed/${pane.replace(/\W/g, "")}.sock`;
  const at = (s) => new Date(Date.now() - s * 1000).toISOString();
  const L = [
    { type: "assistant", uuid: "a1", timestamp: at(600), message: { id: "m1", content: [{ type: "tool_use", id: "tb", name: "Bash", input: { command: "sleep 600", description: "긴 시험 돌리기", run_in_background: true } }], stop_reason: "tool_use" } },
    { type: "user", uuid: "u1", timestamp: at(600), toolUseResult: { backgroundTaskId: "bshapp" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tb", content: `Command running in background with ID: bshapp. Output is being written to: ${dir}/job.output. You will be notified when it completes.` }] } },
    // 하위 에이전트는 요즘 판 모양(부를 때 run_in_background 없음, 결과에 isAsync·resolvedModel). 시킨 쪽과 같은 모델이라 깊이는 그 탭의 세션 깊이
    { type: "assistant", uuid: "a2", timestamp: at(300), message: { id: "m2", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "ta", name: "Agent", input: { description: "엔진 조사", prompt: "조사", subagent_type: "general-purpose" } }], stop_reason: "tool_use" } },
    { type: "user", uuid: "u2", timestamp: at(300), toolUseResult: { isAsync: true, status: "async_launched", agentId: "aagapp", resolvedModel: "claude-opus-5-5", outputFile: `${dir}/aagapp.output` }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "ta", content: "Async agent launched successfully.\nagentId: aagapp" }] } },
    // 도구를 부르기 전의 설명 글은 요즘 판 모양(내용 없는 생각 칸 + 줄인 '업데이트'가 든 생각 칸, 줄의 thinkingDisplay 가 updates).
    // 앱 대화에 글로 보여야 한다. 글마다 물결표 범위가 두 번: 그 사이가 취소선이 되면 물결표가 사라진다(앱 화면 시험 VV)
    { type: "assistant", uuid: "a3", timestamp: at(200), thinkingDisplay: "updates", message: { id: "m3", model: "claude-opus-5-5", content: [{ type: "thinking", thinking: "", signature: "s" }], stop_reason: null } },
    { type: "assistant", uuid: "a4", timestamp: at(200), thinkingDisplay: "updates", message: { id: "m3", model: "claude-opus-5-5", content: [{ type: "thinking", thinking: "기준표(7~12개월)를 보고 주 80~120g 기록과 견줘 보겠습니다.", signature: "s" }], stop_reason: null } },
    { type: "assistant", uuid: "a5", timestamp: at(200), message: { id: "m3", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "tr", name: "Read", input: { file_path: `${dir}/table.md` } }], stop_reason: "tool_use" } },
    { type: "user", uuid: "u3", timestamp: at(199), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tr", content: "표" }] } },
    // 마지막 응답의 사용량(입력 토큰 152,000, Opus 5.5 의 기억 용량 1M): 앱 위쪽의 컨텍스트 고리가 15%로 보인다(앱 화면 시험 XX)
    { type: "assistant", uuid: "a6", timestamp: at(198), message: { id: "m4", model: "claude-opus-5-5", content: [{ type: "text", text: "권장량은 하루 5~15분씩, 2~3회입니다." }], stop_reason: "end_turn", usage: { input_tokens: 4, cache_creation_input_tokens: 1_996, cache_read_input_tokens: 150_000, output_tokens: 20 } } },
  ];
  writeFileSync(`${dir}/t.jsonl`, `${L.map((o) => JSON.stringify(o)).join("\n")}\n`);
  const until = Date.now() + 15_000;
  const go = () => {
    if (!existsSync(sock)) return Date.now() < until ? setTimeout(go, 200) : process.exit(1);
    const c = createConnection(sock);
    c.on("error", () => process.exit(1));
    c.on("connect", () => c.end(`${JSON.stringify({ cmd: "hook", event: { hook_event_name: "SessionStart", transcript_path: `${dir}/t.jsonl`, source: "resume" } })}\n`, () => process.exit(0)));
  };
  go();
} else {
  const dir = a1;
  // 모드 줄의 '· 1 shell · 2 local agents' 는 연결부가 읽어 탭에 '셸 1개 · 에이전트 2개'로 적는다(앱 서랍의 '백그라운드 작업 3')
  const MODE = "  ⏵⏵ auto mode on · 1 shell · 2 local agents";
  process.stdout.write(`⏺ 답\n${"─".repeat(60)}\n❯ \n${"─".repeat(60)}\n${MODE}`);
  // 로그인(12-10 실제 Claude Code 2.1.341 모양): <폴더>/expire 가 생기면 '로그인 만료' 오류 답을 기록에 적고 화면에 그 줄을 보임.
  // 입력창에 /login 이 들어오면 로그인 방법 창(키 안내가 소문자) → 1 이나 Enter 면 주소와 코드 칸 → 코드를 치고 Enter 면 코드를 <폴더>/login-code 에
  // 적고 '로그인 성공' 줄을 보인 뒤 이 칸의 연결부에 auth_success 알림 훅을 보냄. Esc 면 창을 닫음
  let loginNote = "";           // 대화 아래에 보이는 줄('∷ Login expired …' 이나 '⎿  Login successful')
  let login = null;             // null | "method" | "url"
  let typedLogin = false;       // 입력창에 /login 이 들어옴(Enter 를 기다림)
  let code = "";
  const URL = "https://claude.ai/oauth/authorize?code=true&client_id=00000000-1111-2222-3333-444444444444&response_type=code&state=st4te";
  // 입력창에 /compact 가 들어오면 진짜처럼 압축한다(실제 Claude Code 2.1.326 에서 본 순서): 진행 줄 '✽ Compacting conversation… (Ns · …)' 을 8초 보이고,
  // 대화 기록에 압축이 끝났다는 줄과 요약 줄을 적은 뒤 끝난 화면으로. 앱의 '대화를 압축하는 중' 표시를 시험한다(앱 화면 시험 XX)
  const draw = (progress) => {
    const box = "─".repeat(44);
    const rows = login === "method"
      ? ["❯ /login", "", "─".repeat(60), "  Login", "", "  Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.", "",
        "  Select login method:", "", "  ❯ 1. Claude account with subscription · Individual, Team, or Enterprise", "    2. Anthropic Console account · API usage billing",
        "    3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI", "", "  esc to cancel"]
      : login === "url"
        ? ["❯ /login", "", "─".repeat(60), "  Login", "", "  Browser didn't open? Use the url below to sign in (c to copy)", "", URL, "",
          "  Paste code here if prompted", "  ╭" + box + "╮", "  │ " + code.padEnd(42) + " │", "  ╰" + box + "╯", "", "  esc to cancel"]
        : ["⏺ 답", ...(loginNote ? [loginNote] : []), progress, "─".repeat(60), "❯ ", "─".repeat(60), MODE];
    process.stdout.write(`\x1b[H${rows.map((r) => `${r ?? ""}\x1b[K`).join("\r\n")}\x1b[J`);
  };
  const authHook = () => {
    const sock = `${process.env.HOME}/.cache/pi-remote/feed/${String(process.env.TMUX_PANE ?? "").replace(/\W/g, "")}.sock`;
    if (!existsSync(sock)) return;
    const c = createConnection(sock);
    c.on("error", () => {});
    c.on("connect", () => c.end(`${JSON.stringify({ cmd: "hook", event: { hook_event_name: "Notification", notification_type: "auth_success", message: "Login successful" } })}\n`));
  };
  const closeLogin = () => {
    login = null;
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
  };
  const loginKey = (k) => {
    if (k === "\x1b") { closeLogin(); return draw(""); }
    if (login === "method") {
      if (k === "1" || k === "\r") { login = "url"; code = ""; }
      return draw("");
    }
    if (k === "\r") {
      writeFileSync(`${dir}/login-code`, code);
      closeLogin();
      loginNote = "  ⎿  Login successful";
      draw("");
      return authHook();
    }
    code += k.replace(/[\r\n]/g, "");
    draw("");
  };
  let compacting = null;
  const compact = () => {
    if (compacting) return;
    let sec = 0;
    draw("✽ Compacting conversation… (0s)");
    compacting = setInterval(() => {
      if (++sec < 8) return void draw(`✽ Compacting conversation… (${sec}s · ↓ ${sec * 120} tokens)`);
      clearInterval(compacting);
      compacting = null;
      const at = new Date().toISOString();
      appendFileSync(`${dir}/t.jsonl`, [
        { type: "system", subtype: "compact_boundary", uuid: `cb${Date.now()}`, timestamp: at, content: "Conversation compacted", compactMetadata: { trigger: "manual", preTokens: 152_000, postTokens: 6_000, durationMs: 8_000 } },
        { type: "user", uuid: `cs${Date.now()}`, timestamp: at, isCompactSummary: true, message: { role: "user", content: "This session is being continued from a previous conversation. (시험용 요약)" } },
      ].map((o) => `${JSON.stringify(o)}\n`).join(""));
      draw("✻ Conversation compacted (ctrl+o for the summary)");
    }, 1000);
  };
  process.stdin.on("data", (d) => {
    appendFileSync(`${dir}/typed.txt`, d);
    if (login) return loginKey(String(d));
    if (String(d).includes("/compact")) compact();
    if (String(d).includes("/login")) typedLogin = true;
    // 진짜처럼 /login 을 친 뒤 Enter 에서 창을 엶(붙여 넣기와 Enter 가 따로 들어와도 Enter 가 1번 고르기로 먹지 않게).
    // 창이 떠 있는 동안만 키를 바로 받음(줄 단위면 1·Esc 같은 한 글자 키가 Enter 전까지 오지 않음. 늘 바로 받으면 뒤 작업 시험이 깨짐)
    if (typedLogin && /[\r\n]/.test(String(d))) {
      typedLogin = false;
      login = "method";
      if (process.stdin.isTTY) process.stdin.setRawMode(true);
      draw("");
    }
  });
  setInterval(() => {
    if (!existsSync(`${dir}/expire`)) return;
    unlinkSync(`${dir}/expire`);
    // 실제 2.1.341 이 남기는 모양: 사람 글 다음에 모델 이름이 '<synthetic>' 인 오류 답(isApiErrorMessage, error authentication_failed)
    const at = new Date().toISOString(), n = Date.now();
    appendFileSync(`${dir}/t.jsonl`, [
      { type: "user", uuid: `ue${n}`, timestamp: at, message: { role: "user", content: "여행 일정 정리해 줘" } },
      { type: "assistant", uuid: `ae${n}`, timestamp: at, isApiErrorMessage: true, error: "authentication_failed", apiErrorParams: { login_expired: true },
        message: { id: `me${n}`, model: "<synthetic>", role: "assistant", type: "message", stop_reason: "stop_sequence", content: [{ type: "text", text: "Login expired · Please run /login" }] } },
    ].map((o) => `${JSON.stringify(o)}\n`).join(""));
    loginNote = "∷ Login expired · Please run /login";
    draw("");
  }, 200);
  setInterval(() => {
    const f = `${dir}/cmd`;
    if (!existsSync(f)) return;
    const cmd = readFileSync(f, "utf8").trim();
    unlinkSync(f);
    const fd = openSync(`${dir}/job.output`, "a");
    // 진짜 Claude Code 의 명령 셸처럼 명령 줄에 shell-snapshots 가 있고, 자기 프로세스 묶음의 우두머리
    const p = spawn("/bin/zsh", ["-c", `: ~/.claude/shell-snapshots/snapshot-zsh-x.sh; ${cmd}`], { detached: true, stdio: ["ignore", fd, fd] });
    writeFileSync(`${dir}/shell.pid`, String(p.pid));
  }, 100);
}
