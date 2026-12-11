/**
 * 백그라운드 탭(/bgtab): 같은 tmux 세션 끝에 새 탭을 열고, 시킨 탭과 같은 것(pi | Claude Code)을 할 일과 함께 켬
 * - 새 탭은 로그인 셸 안에서 켬: 셸 함수 claude()(계정 고르기)가 쓰이고, 끝나도 셸이 남아 이어 쓸 수 있음
 * - 탭 이름은 '⚙️ 짧은 이름'(shortName), 번호는 50부터 빈 번호(freeBgIndex): 사용자가 여는 0~9 탭과 섞이지 않게(사용자 12-08)
 * - 탭 옵션 @bg_origin(시킨 칸)·@bg_by(user | ai | phone | shortcut)·@bg_name: 그 탭의 연결부가 끝났을 때 읽어
 *   폰 알림(시간과 상관없이)과 시킨 탭에 결과 요약을 보냄. 보낸 뒤 @bg_origin 은 지우고 @bg_done(끝난 때)을 적음.
 *   단축어로 시킨 탭(shortcut: 폰의 단축어 동작이 브리지에 보낸 일, server/tasks.mjs)은 시킨 칸이 없어 폰 알림만 보냄
 * - @bg_from(시킨 칸, 지우지 않음)·@bg_started(시작): 앱 서랍의 '맡긴 일' 칸이 시킨 탭·걸린 시간을 보임(server/windows.mjs)
 * - 맥 화면의 '백그라운드: …' 한 줄(bgLine): 시킨 탭에서, 맡긴 백그라운드 탭과 뒤에서 도는 하위 에이전트를 모델·생각 깊이와 함께 보임.
 *   Claude Code 는 연결부가 칸 옵션 @ai_bg_line 에 적고 상태 줄 스크립트가 붙이며, pi 는 확장이 입력창 아래 위젯으로 보임(사용자 결정 11-16)
 * - Claude Code 계정(12-09): 명령줄(AI·비서가 맡길 때)은 탭을 열기 전에 계정을 정한다. 시킨 탭이 고른 계정을 이어받고, 95% 이상이면
 *   탭을 열지 않고 종료 코드 3으로 묻게 한다(맨 아래 명령줄 설명). 폰·단축어·사람이 친 /bgtab 은 예전처럼 켜진 뒤 연결부가 묻는다
 * 쓰는 곳: pi 확장 bgtab.ts(/bgtab·background_task 도구)·pi-remote-feed.ts(위젯), Claude Code 훅(/bgtab)·연결부,
 *          브리지(폰 '백그라운드로 보내기'·단축어로 시킨 일), 명령줄(비서·AI 가 일을 맡길 때: 이 파일 맨 아래)
 * 작성: 서문교
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 폰에 보일 글의 언어(PI_REMOTE_LANG). 설치본은 같은 폴더(Claude Code 쪽)나 lib/(pi 쪽), 저장소에서는 pi-extension/lib/
const LANG_FILE = ["lang.mjs", "../pi-extension/lib/lang.mjs"].map((f) => join(dirname(fileURLToPath(import.meta.url)), f)).find((p) => existsSync(p));
const { tr } = LANG_FILE ? await import(LANG_FILE) : { tr: (ko) => ko };

// '이 폴더를 믿나요' 창 감시(설치본은 같은 폴더, 저장소에서는 server/). pi 쪽 설치본에는 없음(pi 탭만 열어 쓰지 않음)
const TRUST_FILE = ["folder-trust.mjs", "../server/folder-trust.mjs"].map((f) => join(dirname(fileURLToPath(import.meta.url)), f)).find((p) => existsSync(p));

const HOME = process.env.HOME ?? "";
const TMUX = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].find((p) => existsSync(p)) ?? "tmux";
const tmux = (...a) => execFileSync(TMUX, a, { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * 탭 이름 앞에 붙는 표시(사용자 12-08: 'bg ' 대신 이모지). 앱 터미널(SwiftTerm)과 tmux 3.5 모두 ⚙️(U+2699 U+FE0F)를 2칸으로 그려
 * 상태 줄이 어긋나지 않는 것을 확인하고 변형 선택자를 붙인 채로 둠
 */
export const BG_MARK = "⚙️";
const MARK_RE = /^(?:\u2699\uFE0F?|bg) /;   // 옛 이름('bg …')과 변형 선택자 없는 '⚙ …'도 받아 줌
/** 탭 이름에서 앞 표시를 뗀 것('⚙️ 수능 단어 설계' → '수능 단어 설계') */
export const stripBgMark = (name) => String(name ?? "").replace(MARK_RE, "");

/** 글을 한 줄로 모아 글자 max 개까지 */
function clipName(s, max) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  const chars = [...t];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : t;
}

/**
 * 탭 이름: '⚙️ ' + 맡기는 쪽이 붙인 짧은 이름(글자 16개까지). 이름이 없으면 할 일의 앞부분(사진 경로는 빼고, 글자 12개까지)
 */
export function shortName(task, name = "") {
  const given = clipName(stripBgMark(clipName(name, 1000)), 16);
  const fromTask = clipName(String(task ?? "").replace(/@\S+/g, " "), 12);
  return `${BG_MARK} ${given || fromTask || tr("작업", "task")}`;
}

/** 뒤 탭 번호(사용자 12-08): 사용자가 자주 쓰는 0~9 와 떨어지게 50부터 비어 있는 가장 작은 번호 */
export const BG_FIRST_INDEX = 50;
export function freeBgIndex(used, first = BG_FIRST_INDEX) {
  const taken = new Set(used.map(Number));
  let i = first;
  while (taken.has(i)) i++;
  return i;
}

/** 정한 계정으로 Claude Code 를 켜는 실행 파일(설치본·저장소 모두 이 파일 옆). 토큰·설정 폴더를 그 실행에만 넘김 */
export const CLAUDE_AS = join(dirname(fileURLToPath(import.meta.url)), "claude-as.sh");
const ACCOUNTS = ["personal", "personal2", "work"];   // claude-account.mjs 와 같음(pi 쪽 설치본에는 그 파일이 없어 여기서는 불러오지 않음)
const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

/** 맡긴 탭의 생각 깊이(Claude Code 2.1.345 'claude --help' 의 값, 12-11) */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** 맡긴 탭의 모델: 별칭이나 'claude-…' 전체 이름만. Claude Code 는 틀린 모델 이름을 켤 때 막지 않고 첫 요청에서야 오류를 내고
 *  (문서 model-config), 연결부가 계정을 바꿔 다시 켤 때 옵션을 따옴표 없이 셸에 쳐서 'opus[1m]' 같은 글자는 zsh 에서 깨진다 */
const MODEL_ALIASES = ["default", "best", "fable", "opus", "sonnet", "haiku", "opusplan"];
export const isModelName = (m) => MODEL_ALIASES.includes(m) || /^claude-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(String(m ?? ""));

/** 새 탭에서 실행할 셸 줄: 할 일 파일을 읽어 지우고 pi/claude 를 그 글과 함께 켬. 끝나면 로그인 셸로 남음.
 *  account: 정한 계정(Claude Code 만). 있으면 셸 함수 claude()(폴더로 고름) 대신 claude-as.sh 로 그 계정을 켬(12-09).
 *  args: 할 일 앞에 넣을 claude 옵션(launchBackground 가 값을 확인한 '--effort 값'·'--model 이름', 12-11). 없으면 예전과 같은 줄 */
export function shellScript(agent, file, shell, account = "", args = []) {
  // 시험: PI_BG_PI_CMD·PI_BG_CLAUDE_CMD·PI_BG_CLAUDE_AS 로 켤 명령을 바꿈(저장소의 확장·훅을 쓰는 감싼 실행 파일, 가짜 계정 실행 파일)
  const extra = args.length ? ` ${args.join(" ")}` : "";
  const run = agent === "pi" ? `${process.env.PI_BG_PI_CMD || "pi"} -- "$t"`
    : account ? `${shq(process.env.PI_BG_CLAUDE_AS || CLAUDE_AS)} ${account}${extra} "$t"`
    : `${process.env.PI_BG_CLAUDE_CMD || "claude"}${extra} "$t"`;
  return `t="$(cat '${file}')"; rm -f '${file}'; ${run}; exec ${shell} -l`;
}

/** 새 탭 열기 → { window, pane, name, session }. 실패하면 오류(메시지는 한국어). name: 탭에 붙일 짧은 이름(없으면 할 일 앞부분).
 *  account: 켤 계정(Claude Code 만, 없으면 셸 함수 claude() 가 폴더로 고름). tabOptions: 새 탭에 더 적을 탭 옵션(계정 고른 값 등).
 *  effort·model: 그 탭의 처음 생각 깊이·모델(Claude Code 만, 없으면 계정 기본값. 12-11) */
export function launchBackground({ agent, cwd, task, name = "", originPane = "", by = "user", session = "", env = {}, account = "", tabOptions = {}, effort = "", model = "" }) {
  const body = String(task ?? "").trim();
  if (!body) throw new Error("할 일을 적어 주세요. 예: /bgtab 테스트 고치기");
  if (agent !== "pi" && agent !== "claude") throw new Error(`모르는 종류: ${agent}`);
  if (account) {
    if (agent !== "claude" || !ACCOUNTS.includes(account)) throw new Error(tr(`계정은 Claude Code 탭에만 personal·personal2·work 가운데 하나로 정할 수 있어요(${agent}, ${account})`, `An account can only be set for a Claude Code tab, as personal, personal2 or work (${agent}, ${account})`));
    if (!process.env.PI_BG_CLAUDE_AS && !existsSync(CLAUDE_AS)) throw new Error(tr(`계정을 정해 켜는 도구가 없어요: ${CLAUDE_AS}`, `The tool that starts a chosen account is missing: ${CLAUDE_AS}`));
  }
  if ((effort || model) && agent !== "claude") throw new Error(tr(`생각 깊이·모델은 Claude Code 탭에만 정할 수 있어요(${agent})`, `Effort and model can only be set for a Claude Code tab (${agent})`));
  if (effort && !EFFORTS.includes(effort)) throw new Error(tr(`생각 깊이는 ${EFFORTS.join("·")} 가운데 하나예요: ${effort}`, `Effort must be one of ${EFFORTS.join(", ")}: ${effort}`));
  if (model && !isModelName(model)) throw new Error(tr(`모델은 별칭(${MODEL_ALIASES.join("·")})이나 'claude-' 로 시작하는 전체 이름이에요: ${model}`, `Model must be an alias (${MODEL_ALIASES.join(", ")}) or a full name starting with 'claude-': ${model}`));
  // 띄어 쓴 꼴로: claude-as.sh 는 넘겨받은 '--effort=값'(계정 깊이)을 떼고 이 계정 것을 앞에 붙이며, 띄어 쓴 꼴은 뒤에 남아 이긴다
  const claudeArgs = [...(effort ? ["--effort", effort] : []), ...(model ? ["--model", model] : [])];
  let sess = session;
  if (!sess && originPane) {
    try {
      sess = tmux("display", "-p", "-t", originPane, "#{session_name}");
    } catch {
      /* 시킨 칸이 없으면 기본 세션 */
    }
  }
  sess ||= process.env.PI_TMUX_SESSION || "antenna";
  const dir = `${HOME}/.cache/pi-remote/bg`;
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.txt`;
  // '-'로 시작하면 옵션으로 읽히지 않게
  writeFileSync(file, body.startsWith("-") ? tr(`작업: ${body}`, `Task: ${body}`) : body, { mode: 0o600 });
  const shell = process.env.SHELL && /\/(zsh|bash)$/.test(process.env.SHELL) ? process.env.SHELL : "/bin/zsh";
  const tabName = shortName(body, name);
  const envArgs = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const open = (target) => tmux("new-window", "-d", "-P", "-F", "#{window_index} #{pane_id}", "-t", target, "-c", cwd || HOME, "-n", tabName, ...envArgs,
    "/usr/bin/env", "DISABLE_AUTO_UPDATE=true", shell, "-lic", shellScript(agent, file, shell, account, claudeArgs));   // oh-my-zsh 업데이트 질문에서 멈추지 않게
  // 50번부터 빈 번호에. 같은 때 다른 뒤 탭이 그 번호를 먼저 쓰면 다시 셈. 세션 탭 목록을 못 읽으면 예전처럼 tmux 가 고른 번호에(없는 세션이면 그 오류)
  let out = "";
  for (let tries = 0; !out; tries++) {
    let used = null;
    try {
      used = tmux("list-windows", "-t", `=${sess}`, "-F", "#{window_index}").split("\n").filter(Boolean);
    } catch {
      /* 세션이 없음 */
    }
    try {
      out = open(used ? `=${sess}:${freeBgIndex(used)}` : `${sess}:`);
    } catch (e) {
      if (!used || tries >= 4 || !/in use/i.test(String(e?.stderr ?? e?.message ?? ""))) throw e;
    }
  }
  const [win, pane] = out.split(" ");
  // 계정 옵션(@ai_account_pin·keep·away)도 여기서: 새 탭의 Claude Code 가 켜져 연결부가 처음 읽기(몇 초 뒤)보다 앞선다.
  // 고른 생각 깊이도 @ai_thinking 에(12-11): 연결부는 이 값이 비었을 때만 설정 기본값을 적고, 브리지는 보고 있는 탭의 상태 줄만 읽어
  // 고쳐 적어서, 적지 않으면 뒤 탭은 서랍·백그라운드 줄에 설정 기본값으로 보인다
  for (const [k, v] of [["@bg_origin", originPane || ""], ["@bg_from", originPane || ""], ["@bg_by", by], ["@bg_name", tabName], ["@bg_started", String(Math.floor(Date.now() / 1000))],
    ...Object.entries({ ...tabOptions, ...(effort ? { "@ai_thinking": effort } : {}) }).filter(([, v]) => v)]) {
    tmux("set-option", "-w", "-t", pane, k, v);
  }
  if (agent === "claude") watchFolderTrust(pane);
  return { window: Number(win), pane, name: tabName, session: sess };
}

/**
 * 새 Claude Code 탭이 '이 폴더를 믿나요' 창에서 멈추지 않게 '예'를 누를 감시를 띄움(folder-trust.mjs, 사용자 결정 11-20·12-09).
 * 처음 여는 폴더(비서가 새로 만든 폴더 등)에서 뜬다. 부른 쪽(훅·명령줄)이 곧 끝나도 이어지게 떨어진 프로세스로. PI_TRUST_WATCH_MS=0 이면 끔
 */
function watchFolderTrust(pane) {
  const ms = process.env.PI_TRUST_WATCH_MS ?? "60000";
  if (!TRUST_FILE || ms === "0") return;
  try {
    spawn(process.execPath, [TRUST_FILE, pane], { detached: true, stdio: "ignore", env: { ...process.env, PI_TRUST_WATCH_MS: ms } }).unref();
  } catch {
    /* 못 띄워도 탭은 열림(폰에서 그 탭을 열어 고를 수 있음) */
  }
}

/** 이 칸의 백그라운드 정보(없으면 null): 끝났을 때 연결부가 읽음.
 *  보고할 것이 남은 탭만: 시킨 칸(@bg_origin)이 있거나, 단축어로 시킨 탭(시킨 칸이 없음)이 아직 끝난 때(@bg_done)를 적지 않았을 때 */
export function bgInfo(pane) {
  let out = "";
  try {
    out = tmux("show-options", "-w", "-t", pane);
  } catch {
    return null;
  }
  const get = (k) => (out.match(new RegExp(`^${k} (.*)$`, "m")) ?? [])[1]?.replace(/^(["'])(.*)\1$/, "$2") ?? "";
  const origin = get("@bg_origin");
  const by = get("@bg_by") || "user";
  if (!origin && !(by === "shortcut" && !get("@bg_done"))) return null;
  return { origin, by, name: get("@bg_name") || BG_MARK };
}

/** 모델 ID → 짧은 이름('claude-opus-5-5' → 'Opus 5.5'). 이미 짧은 이름이면 그대로 */
export function prettyModel(id) {
  const parts = String(id ?? "").replace(/^.*\//, "").split("-").filter((p) => p !== "claude" && !/^\d{8}$/.test(p));
  const fam = parts.find((p) => /^[a-z]+$/i.test(p));
  if (!fam) return String(id ?? "");
  const ver = parts.filter((p) => /^\d+$/.test(p)).join(".");
  return `${fam[0].toUpperCase()}${fam.slice(1)}${ver ? ` ${ver}` : ""}`;
}

/** 생각 깊이 → 짧은 한글(앱 서랍·작업 목록과 같은 낱말). 모르는 값은 "" */
const THINKING_KO = { off: "생각 끔", minimal: "최소", low: "낮음", medium: "보통", high: "높음", xhigh: "매우 높음", max: "최대" };
export const thinkingKo = (level) => THINKING_KO[String(level ?? "")] ?? "";

const SEP = ":::";
/** 이 칸이 시킨 백그라운드 탭 가운데 아직 일하는 것(결과를 보내기 전이거나, 보낸 뒤 다시 일하거나 묻는 것) → [{ name, model, thinking }] */
export function bgTabsFrom(pane) {
  if (!pane) return [];
  let out = "";
  try {
    out = tmux("list-windows", "-a", "-F", ["@bg_from", "@bg_origin", "@bg_done", "@pi_status", "window_name", "@ai_model", "@ai_thinking"].map((f) => `#{${f}}`).join(SEP));
  } catch {
    return [];
  }
  return out.split("\n").filter(Boolean).map((l) => l.split(SEP))
    .filter(([from, origin, done, status]) => (from || origin) === pane && (!Number(done) || status === "working" || status === "asking"))
    .map(([, , , , name, model, thinking]) => ({ name: stripBgMark(name), model: prettyModel(model), thinking }));
}

/**
 * 맥 화면에 보일 한 줄 → "백그라운드: 하네스 조사 Opus 5.5 높음 · 에이전트 Explore Haiku 5.5 ×2 · 셸 2". 보일 것이 없으면 "".
 * tabs: bgTabsFrom 결과. agents: 뒤에서 도는 하위 에이전트 [{ type, model(짧은 이름), thinking }], 모르는 값은 "".
 * jobs: 화면 맨 아래에서 센 뒤에서 도는 일('셸 2개 · 에이전트 3개'). 셸·감시처럼 모델이 없는 일은 그 수를 그대로 쓰고,
 * 에이전트는 대화 기록에서 찾지 못한 만큼만 '에이전트 N'으로 더한다
 */
export function bgLine({ tabs = [], agents = [], jobs = "" } = {}) {
  const words = (...a) => a.filter(Boolean).join(" ");
  const parts = tabs.map((t) => words(t.name, t.model, thinkingKo(t.thinking)));
  const groups = new Map();
  for (const a of agents) {
    const k = words("에이전트", a.type, a.model, thinkingKo(a.thinking));
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  for (const [k, n] of groups) parts.push(n > 1 ? `${k} ×${n}` : k);
  const counts = new Map();
  for (const m of String(jobs).matchAll(/(\S+) (\d+)개/g)) counts.set(m[1], (counts.get(m[1]) ?? 0) + Number(m[2]));
  const more = (counts.get("에이전트") ?? 0) - agents.length;
  if (more > 0) parts.push(`에이전트 ${more}`);
  for (const [kind, n] of counts) if (kind !== "에이전트") parts.push(`${kind} ${n}`);
  return parts.length ? `백그라운드: ${parts.join(" · ")}` : "";
}

/**
 * 명령줄: Claude Code 탭의 AI(특히 비서 탭)가 다른 폴더에 일을 맡길 때(12-08). 할 일은 표준 입력으로 받는다(따옴표 걱정 없이 여러 줄)
 *   node bg-launch.mjs --cwd ~/works/my-app --name "수능 단어 설계" [--effort low|medium|high|xhigh|max] [--model <이름>] [--agent claude|pi] <<'EOF'
 *   할 일
 *   EOF
 * --name: 탭 이름에 쓸 2~4낱말 요약(탭 이름은 '⚙️ 수능 단어 설계'). 없으면 할 일 앞부분으로 짓는다(12-08)
 * --account personal|personal2|work: 사용자에게 물어 고른 계정(Claude Code 만). 그 계정으로 켜고 탭에 고른 계정으로 적는다(12-09)
 * --effort low|medium|high|xhigh|max: 그 탭의 처음 생각 깊이(Claude Code 만, 사용자 결정 12-11 '일에 따라 비서가 고르기'). 없으면 계정 기본값.
 *   'claude --effort 값' 처럼 띄어 쓴 꼴로 넘겨 claude-as.sh 가 앞에 붙이는 계정 깊이('--effort=값')를 이기고, 탭 옵션 @ai_thinking 에도 적는다.
 *   깊이는 그 탭에서 언제든 바꿀 수 있다(처음 값만 정함)
 * --model <별칭|claude-…>: 그 탭의 모델(Claude Code 만). 별칭(fable·opus·sonnet·haiku 등)이나 'claude-opus-5-5' 같은 전체 이름, 그 밖은 오류.
 *   환경 변수 ANTHROPIC_MODEL 이 아니라 실행 옵션으로 넘긴다: claude-as.sh 는 계정별 모델을 그 환경 변수로 넣어 환경 변수로 넘기면
 *   계정 파일의 모델이 덮고, 일이 끝난 뒤 그 탭 셸에서 켜는 claude 에도 남는다. 실행 옵션은 그 환경 변수보다 앞선다(문서 model-config)
 * 계정을 바꿔 다시 켤 때(95% 이어받기, 연결부 switchAccount): 켤 때 옵션(relaunchArgs)이 그대로 넘어가 '--effort 값'·'--model 이름'도 따라가고,
 *   새 계정의 claude-as.sh 가 붙이는 계정 깊이·모델보다 앞선다(이 일에 고른 값이라)
 * 시킨 칸은 이 명령을 부른 탭(TMUX_PANE), 시킨 쪽은 ai: 끝나면 그 탭에 결과 요약이, 폰에 알림이 간다(서랍에는 'AI가 시킴')
 * 계정은 탭을 열기 전에 정한다(사용자 결정 12-09 '켜기 전 묻기 + 이어받기', claude-account.mjs 의 bgAccountPlan):
 *   --account 가 없으면 이 명령을 부른 Claude Code 탭의 계정을 폴더와 상관없이 따라간다(사용자 결정 12-11, 환경의 PI_CLAUDE_ACCOUNT).
 *   부른 쪽을 모르면(Claude Code 밖) 폴더 기본 계정이고, 시킨 탭이 95%를 넘어 다른 계정으로 바꿔 두었으면(@ai_account_away) 같은 기본 계정의 폴더는 그 계정으로 켜고,
 *   정한 계정이 95% 이상이면 탭을 열지 않고 세 계정의 사용량과 추천 계정을 출력한 뒤 종료 코드 3(EXIT_ASK_ACCOUNT)으로 끝난다.
 *   부른 AI 는 사용자에게 물은 뒤 --account 를 붙여 다시 실행한다. 폰 '백그라운드로 보내기'·단축어로 연 탭은 지금처럼 켜진 뒤 연결부가 묻는다
 * 종료 코드: 0 탭을 엶, 1 오류(탭을 열지 않음), 3 계정을 물어야 함(탭을 열지 않음)
 */
export const EXIT_ASK_ACCOUNT = 3;
export function parseCliArgs(argv, home = HOME) {
  const o = { agent: "claude", cwd: "", name: "", account: "", effort: "", model: "" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--cwd") o.cwd = argv[++i] ?? "";
    else if (argv[i] === "--agent") o.agent = argv[++i] ?? "";
    else if (argv[i] === "--name") o.name = argv[++i] ?? "";
    else if (argv[i] === "--account") o.account = (argv[++i] ?? "").trim();
    else if (argv[i] === "--effort") {
      // 값이 비었거나 빠진 것도 오류(조용히 계정 기본값으로 켜지 않게)
      o.effort = String(argv[++i] ?? "").trim();
      if (!EFFORTS.includes(o.effort)) throw new Error(tr(`--effort 는 ${EFFORTS.join("·")} 가운데 하나예요: ${o.effort || "(값 없음)"}`, `--effort must be one of ${EFFORTS.join(", ")}: ${o.effort || "(no value)"}`));
    } else if (argv[i] === "--model") {
      o.model = String(argv[++i] ?? "").trim();
      if (!isModelName(o.model)) throw new Error(tr(`--model 은 별칭(${MODEL_ALIASES.join("·")})이나 'claude-' 로 시작하는 전체 이름이에요: ${o.model || "(값 없음)"}`, `--model must be an alias (${MODEL_ALIASES.join(", ")}) or a full name starting with 'claude-': ${o.model || "(no value)"}`));
    } else throw new Error(tr(`모르는 인자: ${argv[i]}`, `Unknown argument: ${argv[i]}`));
  }
  if (o.account && !ACCOUNTS.includes(o.account)) throw new Error(tr(`--account 는 personal·personal2·work 가운데 하나예요: ${o.account}`, `--account must be personal, personal2 or work: ${o.account}`));
  if (o.account && o.agent !== "claude") throw new Error(tr("--account 는 Claude Code(--agent claude)에만 써요", "--account only works with Claude Code (--agent claude)"));
  if ((o.effort || o.model) && o.agent !== "claude") throw new Error(tr("--effort·--model 은 Claude Code(--agent claude)에만 써요", "--effort and --model only work with Claude Code (--agent claude)"));
  const c = o.cwd.trim();
  o.cwd = !c || c === "~" ? home : c.startsWith("~/") ? join(home, c.slice(2)) : c;
  return o;
}

/** 계정 이름(화면 글). claude-account.mjs 의 LABEL 과 같은 낱말 */
const accountName = (a) => ({ personal: tr("개인", "Personal"), personal2: tr("추가 개인", "Extra personal"), work: tr("회사", "Work") })[a] ?? a;

/** 계정을 물어야 할 때 출력할 글(부른 AI 가 읽고 사용자에게 물음). ask: bgAccountPlan 의 ask */
export function accountAskText(ask) {
  const pct = (u) => `${Math.round(u * 100)}%`;
  const rows = ask.list.map((x) => `- ${accountName(x.account)}(${x.account}): ${!x.usable ? tr("쓸 수 없음(이 맥에 그 계정 로그인·토큰이 없음)", "not available (no login or token for it on this Mac)") : x.known ? pct(x.util) : tr("기록 없음", "no record")}${x.account === ask.recommend ? tr(" ← 추천", " ← recommended") : ""}`);
  return [
    tr(`탭을 열지 않았어요: 이 일을 맡을 ${accountName(ask.account)} 계정의 전체 사용량(5시간·주간)이 ${pct(ask.util)}예요(95% 이상이면 켜기 전에 물어요).`,
      `No tab was opened: the ${accountName(ask.account)} account that would take this job is at ${pct(ask.util)} of its overall limit (5-hour or weekly); at 95% or more it asks before starting.`),
    tr("계정별 사용량:", "Usage by account:"),
    ...rows,
    tr(`사용자에게 어느 계정으로 할지 물은 뒤, 같은 명령에 --account <personal|personal2|work> 를 붙여 다시 실행해 주세요(추천: --account ${ask.recommend}).`,
      `Ask the user which account to use, then run the same command again with --account <personal|personal2|work> (recommended: --account ${ask.recommend}).`),
  ].join("\n");
}

/** 칸의 탭 옵션 하나(없으면 "") */
const tabOption = (pane, key) => {
  try {
    return tmux("show-options", "-w", "-v", "-t", pane, key);
  } catch {
    return "";
  }
};

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  try {
    const o = parseCliArgs(process.argv.slice(2));
    if (!statSync(o.cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(tr(`그 폴더가 없어요: ${o.cwd}`, `No such folder: ${o.cwd}`));
    const pane = /^%\d+$/.test(process.env.TMUX_PANE ?? "") ? process.env.TMUX_PANE : "";
    if (!pane) throw new Error(tr("tmux 탭 안에서만 쓸 수 있어요(결과를 돌려받을 탭이 없음)", "Only works inside a tmux tab (no tab to send the result back to)"));
    const task = readFileSync(0, "utf8");
    if (!task.trim()) throw new Error("할 일을 적어 주세요. 예: /bgtab 테스트 고치기");
    // 계정은 탭을 열기 전에(Claude Code 만. pi 는 그 확장이 요청마다 고름). 사용량은 공유 파일에서만 읽고 토큰 값은 읽지 않음
    let plan = null;
    if (o.agent === "claude") {
      const acc = await import("./claude-account.mjs");
      const seen = new Map();
      const usable = (a) => (seen.has(a) ? seen.get(a) : (seen.set(a, acc.hasToken(a)), seen.get(a)));
      // 맡기는 탭의 계정(12-11): 이 명령을 부른 Claude Code 의 환경에서(callerAccount). 모르면 예전처럼 폴더 기본
      plan = acc.bgAccountPlan({ cwd: o.cwd, usage: acc.readUsage(), account: o.account, originAccount: acc.callerAccount(process.env), originAway: tabOption(pane, "@ai_account_away"), usable });
      if (plan.error) throw new Error(tr(`이 맥에서 ${accountName(o.account)} 계정으로 켤 수 없어요(로그인·토큰이 없음)`, `Can't start the ${accountName(o.account)} account on this Mac (no login or token)`));
    }
    if (plan?.ask) {
      // 탭을 열지 않고 물을 것만 출력. 바로 process.exit 하면 맥에서 파이프로 받을 때 글이 잘릴 수 있어 종료 코드만 정함
      console.log(accountAskText(plan.ask));
      process.exitCode = EXIT_ASK_ACCOUNT;
    } else {
      // 고른 계정·따라간 계정·이어받은 계정은 claude-as.sh 로 정해 켬. 그 밖에는 예전처럼 셸 함수 claude() 가 폴더로 고름(같은 결과)
      const account = plan && (o.account || plan.inherited || plan.followed) ? plan.account : "";
      const r = launchBackground({ agent: o.agent, cwd: o.cwd, task, name: o.name, originPane: pane, by: "ai", account, tabOptions: plan?.opts ?? {}, effort: o.effort, model: o.model });
      const how = !account ? ""
        : plan.inherited ? tr(`(${accountName(account)} 계정: 시킨 탭이 ${accountName(plan.opts["@ai_account_away"])} 계정 95%를 넘어 바꿔 둔 대로)`, ` (${accountName(account)} account, as this tab switched away from ${accountName(plan.opts["@ai_account_away"])} past 95%)`)
        : plan.followed ? tr(`(${accountName(account)} 계정: 맡긴 탭과 같은 계정)`, ` (${accountName(account)} account, same as this tab)`)
        : tr(`(${accountName(account)} 계정)`, ` (${accountName(account)} account)`);
      console.log(tr(`뒤 탭 ${r.window}(${r.name})에서 시작했어요${how}. 끝나면 결과 요약이 이 탭으로 오고 폰에 알림이 가요.`,
        `Started in background tab ${r.window} (${r.name})${how}. When it's done, a summary comes back to this tab and the phone gets a notification.`));
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
