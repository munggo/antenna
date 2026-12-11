#!/usr/bin/env node
/**
 * pi-remote: Claude Code 용 피드(탭마다 하나)
 *
 * pi 의 pi-remote-feed 확장과 같은 말(줄 단위 JSON)을 같은 소켓(~/.cache/pi-remote/feed/<칸>.sock)으로 해서
 * 브리지·폰 앱이 pi 탭과 똑같이 채팅 화면을 그린다.
 * - 채팅: Claude Code 대화 기록 파일(~/.claude/projects/…jsonl)을 따라 읽어 폰 메시지로 바꿈
 * - 상태·알림: Claude Code 훅(pi-remote-hook.mjs)이 보내는 이벤트로 작업 중·답을 기다림·끝남, tmux 탭 점, 폰 알림
 * - 폰 명령: 보내기·모델·생각 깊이·압축·새 대화는 맥 Claude Code 입력창에 붙여 넣음
 * 실행: node claude-feed.mjs <tmux 칸, 예: %12>  (훅이 처음 이벤트 때 띄움, Claude Code 가 끝나면 스스로 끝남)
 * 작성: 서문교
 */
import { createConnection, createServer } from "node:net";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { accountTotal, accountUsage, baseAccount, desiredAccount, hasToken, isAccount, LABEL as LABEL_KO, limitResetAt, procAccount, RESET_BELOW, switchTarget, THRESHOLD } from "./claude-account.mjs";
import { bgInfo, bgLine, bgTabsFrom, prettyModel } from "./bg-launch.mjs";
import { bgJournalLine, journalAdd } from "./journal.mjs";

// 폰에 보내는 글의 언어(ko | en, PI_REMOTE_LANG). 설치본은 같은 폴더, 저장소에서는 pi-extension/lib/
const LANG_FILE = ["lang.mjs", "../pi-extension/lib/lang.mjs"].map((f) => join(dirname(fileURLToPath(import.meta.url)), f)).find((p) => existsSync(p));
const { LANG, tr } = LANG_FILE ? await import(LANG_FILE) : { LANG: "ko", tr: (ko) => ko };
/** 계정 이름(폰 글에만 씀) */
const LABEL = LANG === "en" ? { personal: "Personal", personal2: "Personal 2", work: "Work" } : LABEL_KO;

// ── 코드의 판: 연결부를 고쳐 설치해도 돌던 것은 옛 코드로 남아, 탭마다 다른 판이 돌았다(2026-11) ──
// 설치된 파일들의 내용으로 만든 짧은 값. 연결부가 스스로 이 값을 다시 계산해, 바뀌었으면 쉬는 틈에 새 연결부에 자리를 넘긴다(runFeed 끝)
const SELF_PATH = fileURLToPath(import.meta.url);
const REV_FILES = ["claude-feed.mjs", "claude-account.mjs", "bg-launch.mjs", "journal.mjs", "lang.mjs"];   // 이 연결부가 읽어 들이는 파일
export function codeRev(dir = dirname(SELF_PATH)) {
  try {
    const h = createHash("sha1");
    for (const f of REV_FILES) {
      const p = join(dir, f);
      if (existsSync(p)) h.update(`${f}\n`).update(readFileSync(p));
    }
    return h.digest("hex").slice(0, 8);
  } catch {
    return "";
  }
}
/** 이 프로세스가 읽어 들인 판(시작할 때의 파일 내용) */
export const CODE_REV = codeRev();

export const FEED_VERSION = 3;
const MAX_MESSAGES = 300;
const MAX_TOOL_OUTPUT = 4000;
const BIG = 200_000;
/** Anthropic 앞단(Cloudflare)이 요청을 막았을 때의 API 오류 글 */
export const CLOUDFLARE_BLOCK = /\b403\b[\s\S]*Attention Required!?\s*\|\s*Cloudflare/i;
/** Claude Code 가 멈춤(Esc·승인 거부·질문 취소)을 사람 글처럼 남기는 줄: '[Request interrupted by user]', 도구 중이면 '… for tool use]' */
export const INTERRUPT_TEXT = /^\[Request interrupted by user[^\]]*\]$/;
export const CLOUDFLARE_NOTE = tr("⚠️ 로그인 문제가 아니에요. Anthropic 앞단(Cloudflare)이 이 맥에서 보낸 요청을 잠깐 막은 거예요. /login 하지 말고 몇 분 뒤 다시 보내 주세요. (로그인은 이 맥의 탭들이 같이 써서, 다른 계정으로 로그인하면 다른 탭까지 그 계정으로 바뀌어요)", "⚠️ This is not a login problem. Anthropic's front end (Cloudflare) briefly blocked requests from this Mac. Don't run /login; send it again in a few minutes. (Tabs on this Mac share one login, so logging in with another account switches the other tabs to it too)");
/** 로그인이 풀려 멈춘 답인지: 'Login expired · Please run /login'·'Not logged in · Please run /login' 같은 오류 답(2.1.341).
 *  Cloudflare 가 잠깐 막은 403 도 같은 글을 붙이지만 로그인 문제가 아니라 뺀다(CLOUDFLARE_NOTE) */
export const loginNeeded = (err) => /Please run \/login/i.test(String(err ?? "")) && !CLOUDFLARE_BLOCK.test(String(err ?? ""));
export const LOGIN_AGAIN = tr("다시 로그인", "Log in again");
export const LOGIN_LATER = tr("나중에", "Later");
/** 로그인이 풀렸을 때 폰 카드(12-10 사용자 요청: 맥 터미널에만 보여 늦게 알았다). token: 이 탭이 따로 받은 장기 토큰으로 켜짐
 *  (그런 탭에서 /login 하면 토큰 대신 이 맥의 공용 로그인을 쓰게 되어 계정이 섞인다) → 알리기만 */
export function loginCard(err, { token = false } = {}) {
  const head = tr("로그인이 풀려 이 탭이 멈췄어요", "Login expired, so this tab stopped");
  const said = String(err ?? "").trim();
  if (token) {
    return {
      question: `${head}\n${said}\n${tr("이 탭은 따로 받은 장기 토큰으로 켜져 있어 /login 을 하면 안 돼요(토큰 대신 이 맥의 다른 로그인을 쓰게 돼요). 맥에서 토큰을 새로 받아 주세요.", "This tab runs on its own long-lived token, so don't fix it with /login (it would switch to this Mac's shared login). Get a new token on the Mac.")}`,
      options: [{ label: tr("알겠어요", "OK"), description: "" }],
    };
  }
  return {
    question: `${head}\n${said}\n${tr("'다시 로그인'을 누르면 이 탭에 /login 을 넣고, 이어서 뜨는 로그인 창도 카드로 보여 드려요. 같은 로그인을 쓰는 다른 탭도 함께 다시 쓸 수 있게 돼요. 이 탭의 계정으로 승인해 주세요.", "Log in again types /login in this tab and shows the login prompt that follows as a card too. Other tabs using the same login get fixed too. Approve with this tab's account.")}`,
    options: [{ label: LOGIN_AGAIN, description: tr("이 탭에 /login 을 넣어요", "Types /login in this tab") }, { label: LOGIN_LATER, description: tr("카드만 닫아요", "Just closes the card") }],
  };
}
const HOME = process.env.HOME ?? "";
const TMUX = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].find((p) => existsSync(p)) ?? "tmux";
const QUESTION_END = /([?？]|까요|나요|습니까)[.!)\s"'」』]*$/;
// 맡긴 일의 마지막 답이 이것으로 시작하면 조용히 끝냄: 폰 알림도 시킨 탭 보고도 없이 끝 표시만(예약작업의 안 된 회차, 12-09 사용자 "된 것만 얘기해")
const QUIET_START = /^\s*\[조용히\]/;

/** 끝 훅(Stop) 때의 마지막 답 글. Claude Code 는 대화 기록을 늦게 써서 끝 훅이 올 때 마지막 답 줄이 아직 없을 수 있다
 *  (12-09: 맡긴 일 결과가 빈 글이나 그 앞 단계의 진행 글('기록을 커밋합니다.')로 시킨 탭에 감). 공식 문서도 끝 훅 입력의
 *  last_assistant_message 를 쓰라고 한다. 그 값이 있으면 그것, 없으면(옛 Claude Code) 대화 기록에서 읽은 마지막 답 */
export function stopAnswer(ev, fromTranscript) {
  const said = typeof ev?.last_assistant_message === "string" ? ev.last_assistant_message.trim() : "";
  return said || String(fromTranscript ?? "");
}

const clip = (t, n) => (t.length > n ? tr(`${t.slice(0, n)}\n…(${t.length - n}자 더)`, `${t.slice(0, n)}\n…(${t.length - n} more characters)`) : t);
const cut = (t, n = 70) => (t.length > n ? `${t.slice(0, n)}…` : t);
const base = (p) => String(p ?? "").split("/").pop() || String(p ?? "");
const lines = (t) => String(t ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

/** Claude Code 도구 이름 → 폰이 아는 이름(pi 와 같게: 단계 묶음 글·아이콘이 맞게) */
export const TOOL_NAMES = {
  Bash: "bash", Read: "read", Edit: "edit", MultiEdit: "edit", NotebookEdit: "edit", Write: "write",
  Grep: "grep", Glob: "find", LS: "ls", Task: "subagent", Agent: "subagent", TodoWrite: "todo_write",
  AskUserQuestion: "ask_user", WebFetch: "web", WebSearch: "web",
};

/** 폰에 보일 한 줄 설명 */
export function describeTool(name, input) {
  const i = input ?? {};
  switch (name) {
    case "Bash": return cut(String(i.description || lines(i.command)[0] || ""));
    case "Read": return tr(`${base(i.file_path)} 읽기`, `Read ${base(i.file_path)}`);
    case "Edit": case "MultiEdit": return tr(`${base(i.file_path)} 수정`, `Edit ${base(i.file_path)}`);
    case "NotebookEdit": return tr(`${base(i.notebook_path)} 수정`, `Edit ${base(i.notebook_path)}`);
    case "Write": return tr(`${base(i.file_path)} 작성`, `Write ${base(i.file_path)}`);
    case "Grep": return cut(tr(`검색: ${i.pattern ?? ""}`, `Search: ${i.pattern ?? ""}`));
    case "Glob": return cut(tr(`찾기: ${i.pattern ?? ""}`, `Find: ${i.pattern ?? ""}`));
    case "Task": case "Agent": return cut(String(i.description || tr("하위 에이전트", "Subagent")));
    case "TodoWrite": {
      const t = Array.isArray(i.todos) ? i.todos : [];
      const doing = t.find((x) => x?.status === "in_progress");
      return cut(tr(`할 일 ${t.filter((x) => x?.status === "completed").length}/${t.length}${doing ? ` · 지금: ${doing.activeForm || doing.content}` : ""}`, `To-dos ${t.filter((x) => x?.status === "completed").length}/${t.length}${doing ? ` · now: ${doing.activeForm || doing.content}` : ""}`));
    }
    case "AskUserQuestion": {
      const q = Array.isArray(i.questions) ? i.questions : [];
      const f = lines(q[0]?.question ?? tr("질문", "Question"))[0] ?? tr("질문", "Question");
      return cut(q.length > 1 ? tr(`${f} 외 ${q.length - 1}개`, `${f} and ${q.length - 1} more`) : f);
    }
    case "WebFetch": return cut(tr(`웹: ${i.url ?? ""}`, `Web: ${i.url ?? ""}`));
    case "WebSearch": return cut(tr(`웹 검색: ${i.query ?? ""}`, `Web search: ${i.query ?? ""}`));
    default: return String(name ?? "").startsWith("mcp__") ? String(name).split("__").slice(1).join(" · ") : String(name ?? "");
  }
}

/** 단계 줄의 짧은 인자 요약 */
export function summarizeTool(name, input) {
  const i = input ?? {};
  const v = i.command ?? i.file_path ?? i.notebook_path ?? i.pattern ?? i.url ?? i.query ?? i.description;
  if (v !== undefined) return cut(lines(v)[0] ?? "", 120);
  try {
    return cut(JSON.stringify(i), 120);
  } catch {
    return "";
  }
}

/** 메시지 내용(글자 또는 조각 목록)의 글 */
export function textOf(c) {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n");
}

/** Claude Code 가 사용자 칸에 남기는 꼬리표 정리: 슬래시 명령은 '/model opus' 로, 명령 출력·시스템 알림·작업 알림은 숨김 */
export function cleanUserText(t) {
  const s = String(t ?? "");
  const name = s.match(/<command-name>([^<]*)<\/command-name>/);
  if (name) {
    if (name[1].trim() === "/clear") return "";   // 대화를 비우는 명령은 새 대화의 첫 말풍선으로 남기지 않음
    const args = (s.match(/<command-args>([^<]*)<\/command-args>/) ?? [])[1] ?? "";
    return `${name[1].trim()}${args.trim() ? ` ${args.trim()}` : ""}`;
  }
  // task-notification: 뒤에서 돌린 명령·하위 에이전트가 끝났다는 알림(내가 보낸 글이 아님)
  if (/^\s*<(local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|task-notification)>/.test(s)) return "";
  // 붙여넣은 글은 Claude Code 가 '<pasted_content id="…"> … </pasted_content id="…">' 로 감싸 기록함(폰 메시지는 붙여넣기로 넣음) → 태그만 뗌
  return s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").replace(/<\/?pasted_content(?:\s+id="[^"]*")?>/g, "").trim();
}

/** 연결부가 대화에 넣은 맡긴 일 결과('[맡긴 일 끝] '이름'(탭 N)' 머리줄 + 결과 + AI 에게 하는 끝줄)면 { name, window, ok, text }.
 *  앱이 내 말풍선 대신 결과 카드로 그린다(12-09 사용자: 내가 보낸 글처럼 보여 눈에 안 띔). 끝줄은 AI 에게 하는 말이라 뺀다 */
export function delegatedOf(t) {
  const m = String(t ?? "").match(/^\[(?:맡긴 일 (끝|멈춤)|Delegated task (done|stopped))\] '([\s\S]*?)' ?\((?:탭|tab) (\d+)\)[ \t]*(?:\n|$)([\s\S]*)$/);
  if (!m) return null;
  const text = m[5].replace(/\n*\((?:맡긴 일의 결과예요\. 확인하고 한두 줄로만 답해 주세요|This is the result of a delegated task\. Check it and reply in a line or two)\)\s*$/, "").trim();
  return { name: m[3], window: Number(m[4]), ok: !(m[1] === "멈춤" || m[2] === "stopped"), text };
}

/** 'claude-opus-5-5' → 'Opus 5.5' (폰 칩·맥 하단 줄과 같은 이름) */
// ── 계정 전환 때 다시 켜는 명령의 옵션 ──
// Claude Code 2.1 옵션: 값이 꼭 있음(1개·여러 개), 값이 있어도 됨, 값 없음. 모르는 옵션이 있으면 다시 켜지 않음(원래 모양을 모름)
const OPT_ONE = new Set(["--agent", "--agents", "--append-system-prompt", "--autocompact", "--debug-file", "--effort", "--environment",
  "--fallback-model", "--input-format", "--json-schema", "--max-budget-usd", "--model", "-n", "--name", "--output-format", "--permission-mode",
  "--permission-prompts", "--plugin-dir", "--plugin-url", "--remote-control-session-name-prefix", "--session-id", "--setting-sources",
  "--settings", "--system-prompt", "--system-prompt-snapshot"]);
const OPT_MANY = new Set(["--add-dir", "--allowedTools", "--allowed-tools", "--betas", "--disallowedTools", "--disallowed-tools", "--file", "--mcp-config", "--tools"]);
const OPT_MAYBE = new Set(["--cloud", "-d", "--debug", "--from-pr", "--prompt-suggestions", "--remote-control", "-r", "--resume", "--teleport", "-w", "--worktree"]);
const OPT_FLAG = new Set(["--allow-dangerously-skip-permissions", "--ax-screen-reader", "--bg", "--background", "--bare", "--brief", "--chrome",
  "-c", "--continue", "--dangerously-skip-permissions", "--desktop", "--disable-slash-commands", "--exclude-dynamic-system-prompt-sections",
  "--fork-session", "--forward-subagent-text", "--ide", "--include-hook-events", "--include-partial-messages", "--no-chrome",
  "--no-session-persistence", "-p", "--print", "--replay-user-messages", "--restricted", "--safe-mode", "--strict-mcp-config", "--tmux", "--verbose"]);
// 다시 켤 때 빼는 것: 대화 고르기·한 번 실행·새 작업 폴더·백그라운드 등(권한 모드는 지금 모드로 다시 넣음)
const OPT_DROP = new Set(["-c", "--continue", "-r", "--resume", "--session-id", "--fork-session", "-p", "--print", "--from-pr", "--teleport",
  "--cloud", "--desktop", "--bg", "--background", "-w", "--worktree", "--permission-mode"]);
const CLI_MODE = { manual: "manual", acceptEdits: "acceptEdits", plan: "plan", auto: "auto", bypass: "bypassPermissions" };

/** 켤 때 쓴 명령(ps 의 args, 공백으로 나뉨) → 다시 켤 때 붙일 옵션 목록. 프롬프트 글·대화 고르기 옵션은 빼고 권한 모드는 mode 로.
 *  따옴표·중괄호·역슬래시가 있거나(원래 나눔을 모름) 모르는 옵션·하위 명령이 있으면 null */
export function relaunchArgs(argsStr, mode) {
  const tok = String(argsStr ?? "").trim().split(/\s+/).slice(1);
  if (tok.some((t) => /["'{}\\`$]/.test(t))) return null;
  const out = [];
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i];
    if (!t.startsWith("-")) {
      if (i === 0 && /^[a-z][a-z-]*$/.test(t) && !/\s/.test(t) && SUBCOMMANDS.has(t)) return null;   // claude mcp … 같은 하위 명령
      continue;   // 처음에 넘긴 프롬프트 글
    }
    const eq = t.indexOf("=");
    const name = eq > 0 ? t.slice(0, eq) : t;
    const keep = !OPT_DROP.has(name);
    const take = [t];
    if (eq < 0) {
      if (OPT_ONE.has(name)) {
        if (i + 1 >= tok.length) return null;
        take.push(tok[++i]);
      } else if (OPT_MANY.has(name)) {
        while (i + 1 < tok.length && !tok[i + 1].startsWith("-")) take.push(tok[++i]);
      } else if (OPT_MAYBE.has(name)) {
        if (i + 1 < tok.length && !tok[i + 1].startsWith("-")) take.push(tok[++i]);
      } else if (!OPT_FLAG.has(name)) {
        return null;   // 모르는 옵션
      }
    } else if (!OPT_ONE.has(name) && !OPT_MANY.has(name) && !OPT_MAYBE.has(name) && !OPT_FLAG.has(name)) {
      return null;
    }
    if (keep) out.push(...take);
  }
  if (CLI_MODE[mode]) out.push("--permission-mode", CLI_MODE[mode]);
  return out;
}
const SUBCOMMANDS = new Set(["mcp", "config", "doctor", "update", "install", "migrate-installer", "setup-token", "plugin", "agents", "auth", "remote-control", "ultrareview"]);

// ── 계정 전환 때 인수인계(사용자 결정 11-18) ──
// 같은 대화를 다른 계정으로 이어 켜면(--resume) 문제가 생겨, 대화를 비우고 새로 켠다. 그 전에 지금 세션이 인수인계 문서를 쓰고,
// 새 세션이 그 문서를 읽고 이어 간다
/** 지금 세션에 보낼 인수인계 요청(한 번에 붙여 넣음). pending: 멈추느라 답하지 못한 사용자 글(입력창에 되돌아온 것) */
export function handoffAsk(reason, pending = "") {
  const tail = pending
    ? ["", tr("사용자가 방금 보낸 요청이 있었는데, 답하기 전에 멈춰서 이 대화에 들어가지 않았을 수 있습니다. 문서의 '다음에 할 일' 맨 앞에 이 요청을 넣으세요:", "The user had just sent a request that may not have reached this conversation because it stopped before answering. Put this request first under 'Next steps' in the note:"), pending]
    : [];
  return [
    tr(`[계정 전환] ${reason} 곧 이 대화를 비우고 다른 계정으로 Claude Code 를 새로 켭니다. 새 세션은 이 대화를 모르고, 지금 쓰는 인수인계 문서만 보고 일을 이어받습니다.`, `[Account switch] ${reason}. This conversation will soon be cleared and Claude Code restarted on another account. The new session won't know this conversation; it will continue only from the handoff note you write now.`),
    tr("하던 일은 여기서 멈추세요. 도구는 쓰지 말고 인수인계 문서 전문만 답으로 쓰세요(답이 그대로 파일로 저장됩니다). 첫 줄은 '# 인수인계' 로 시작하세요.", "Stop the current work here. Don't use tools; reply with only the full handoff note (your reply is saved to a file as is). Start the first line with '# Handoff'."),
    tr("넣을 것:", "Include:"),
    tr("- 사용자의 원래 요청과 목표, 사용자가 정한 결정·지시(되도록 사용자 말 그대로)", "- The user's original request and goal, and decisions and instructions the user gave (in their own words where possible)"),
    tr("- 지금까지 한 일: 바꾼 파일 경로, 실행한 명령과 결과, 커밋·푸시·보낸 메시지처럼 바깥에 남긴 일", "- What has been done: changed file paths, commands run and their results, and anything left outside such as commits, pushes or sent messages"),
    tr("- 멈춘 지점: 하던 단계, 끝나지 않은 일, 아직 확인하지 않은 것", "- Where it stopped: the step in progress, unfinished work, and what hasn't been checked yet"),
    tr("- 다음에 할 일(순서대로)과 주의할 점", "- Next steps (in order) and things to watch out for"),
    tr("- 사용자 답을 기다리던 중이었다면 그 질문과 선택지", "- If you were waiting for the user's answer, the question and its options"),
    // 예약 작업은 세션에 묶여 새 세션에는 없다(12-01: 끄면서 멈추게 했을 때 새 세션이 다시 걸 수 있게)
    tr("- 이 세션에 건 예약 작업(/loop·CronCreate 같은 되풀이 작업)이 있으면 무엇을 얼마마다 하는지. 새 세션에는 없으니 새 세션이 다시 걸어야 하는지도", "- Any scheduled tasks set in this session (/loop, CronCreate or other recurring jobs): what each does and how often. The new session won't have them, so say whether it should set them up again"),
    ...tail,
  ].join("\n");
}
/** 저장할 문서: 받은 문서 끝에 답하지 못한 사용자 글을 그대로 덧붙임(모델이 빠뜨려도 새 세션이 보게) */
export function handoffWithPending(doc, pending = "") {
  if (!pending) return doc;
  return tr(`${doc.trimEnd()}\n\n## 멈추느라 답하지 못한 사용자 요청(연결부가 덧붙임)\n\n${pending.trim()}\n`, `${doc.trimEnd()}\n\n## User request left unanswered while stopping (added by the feed)\n\n${pending.trim()}\n`);
}
/** 답에서 인수인계 문서 꺼내기: 줄 맨 앞의 '# 인수인계' 부터 끝까지. 없으면(한도 오류 글 등) null */
export function handoffDoc(answer) {
  const s = String(answer ?? "");
  const i = s.search(/^# 인수인계/m);
  return i < 0 ? null : `${s.slice(i).trim()}\n`;
}
/** 새로 켠 세션에 넣을 글(한 줄). 문서를 못 받았으면 앞 대화 기록 파일을 읽게 함(사용자 결정 11-18).
 *  stopped: 끄면서 멈춘 작업(끄기 창의 작업 줄). 있으면 다시 걸지 판단하게 알림(12-01) */
export function handoffResume({ reason, docPath, transcript, stopped = [], later = "" }) {
  const head = tr(`[계정 전환] ${reason} 앞 세션을 끝내고 이 계정으로 새로 켰습니다.`, `[Account switch] ${reason}. The previous session was ended and restarted on this account.`);
  const stop = stopped.length ? ` ${tr(`앞 세션을 끄면서 그 세션의 작업을 멈췄습니다(${stopped.join(" / ")}). 인수인계 문서를 보고 필요하면 이 세션에서 다시 거세요.`, `Quitting the previous session stopped its tasks (${stopped.join(" / ")}). Check the handoff note and set them up again in this session if needed.`)}` : "";
  const tail = tr("하던 일이 남았으면 이어서 하고, 사용자 답을 기다리던 중이었으면 무엇을 기다리는지 짧게 알리고 기다리세요.", "Continue any unfinished work. If you were waiting for the user's answer, say briefly what you're waiting for and wait.");
  // later: 문서를 받고 대화를 비운 뒤에도 그 대화가 이어졌음(전환이 멈춘 채 쓰다가 꺼짐, 12-10). 그 기록도 읽게 함
  const more = later ? ` ${tr(`문서를 남긴 뒤에도 대화가 이어졌으니 그 기록 ${later} (한 줄에 JSON 하나)도 끝에서부터 읽으세요.`, `The conversation went on after the note; also read that transcript, ${later} (one JSON object per line), from the end.`)}` : "";
  if (docPath) return tr(`${head} 앞 세션이 남긴 인수인계 문서 ${docPath} 를 먼저 읽으세요.${more}${stop} ${tail}`, `${head} First read the handoff note the previous session left: ${docPath}.${more}${stop} ${tail}`);
  return tr(`${head} 앞 세션이 인수인계 문서를 남기지 못했습니다. 앞 대화 기록 파일 ${transcript} (한 줄에 JSON 하나)을 끝에서부터 읽어 사용자의 요청과 하던 일을 파악하세요.${stop} ${tail}`, `${head} The previous session couldn't leave a handoff note. Read its transcript ${transcript} (one JSON object per line) from the end to find the user's request and the work in progress.${stop} ${tail}`);
}
/** 끄기 창에서 '바꾸지 않기'를 골라 지금 계정에 머물 때, 전환하려고 비운 대화에 넣을 글(한 줄, 12-01) */
export function handoffStay({ account, docPath, transcript }) {
  const head = tr(`[계정 전환 취소] 끄면 멈추는 작업이 있어 ${LABEL[account] ?? account} 계정을 그대로 쓰기로 했습니다. 계정을 바꾸려고 이 대화를 비웠으니`, `[Account switch cancelled] Some work would stop on quitting, so the ${LABEL[account] ?? account} account stays. This conversation was cleared for the switch, so`);
  const tail = tr("하던 일이 남았으면 이어서 하고, 사용자 답을 기다리던 중이었으면 무엇을 기다리는지 짧게 알리고 기다리세요.", "Continue any unfinished work. If you were waiting for the user's answer, say briefly what you're waiting for and wait.");
  if (docPath) return tr(`${head} 비우기 전에 남긴 인수인계 문서 ${docPath} 를 읽고 이어 가세요. ${tail}`, `${head} read the handoff note left before clearing: ${docPath}, and continue. ${tail}`);
  return tr(`${head} 비우기 전 대화 기록 파일 ${transcript} (한 줄에 JSON 하나)을 끝에서부터 읽어 사용자의 요청과 하던 일을 파악하세요. ${tail}`, `${head} read the transcript from before clearing, ${transcript} (one JSON object per line), from the end to find the user's request and the work in progress. ${tail}`);
}
/** 전환이 중간에 멈춰 대화를 한 번 비운 뒤 다시 받은 문서: 그 전 문서를 함께 읽게 끝에 덧붙임(12-01) */
export function handoffWithEarlier(doc, earlier) {
  if (!earlier) return doc;
  return tr(`${doc.trimEnd()}\n\n## 앞 인수인계 문서(연결부가 덧붙임)\n\n계정 전환이 중간에 멈춰 이 대화를 한 번 비웠습니다. 그 전의 일은 ${earlier} 에 있으니 함께 읽으세요.\n`, `${doc.trimEnd()}\n\n## Earlier handoff note (added by the feed)\n\nAn account switch stopped halfway and cleared this conversation once. Earlier work is in ${earlier}; read it too.\n`);
}

/**
 * 계정을 바꾸려고 /exit 할 때 뜨는 '끄면 멈추는 작업' 창(Claude Code 2.1.333, 12-01 확인):
 *     Background work is running
 *     The following will stop when you exit:
 *     scheduled task · every 30 minutes · reply with the single word tick
 *     ❯ 1. Exit and stop tasks / 2. Move to background and exit / 3. Stay        Enter to confirm · Esc to cancel
 * 예약 작업(/loop·CronCreate)은 모드 줄에 보이지 않아 전환 전에 기다리지 못하고 여기서 처음 드러난다(12-01 koti 탭: 15초 뒤 물러나
 * 대화만 비운 채 멈춤). 폰 폭(50칸)에서는 '종류 · 내용' 표가 두 칸으로 접혀('scheduled   · every … reply with' / 'task       the single …')
 * 앞 칸·뒤 칸을 따로 이어 붙인다. 창이면 {tasks: ['scheduled task · every 30 minutes · …'], stop: 끄고 멈추기 번호}, 아니면 null
 */
export function exitWorkDialog(screen) {
  const d = screenDialog(screen);
  if (!d || !/^Background work is running$/i.test(d.title)) return null;
  const stop = d.items.find((it) => /^Exit and stop/i.test(it.label))?.n;
  if (!stop) return null;
  const from = d.lines.findIndex((l) => /will stop when you exit/i.test(l));
  const rows = [];
  for (const l of d.lines.slice(from < 0 ? 1 : from + 1)) {
    if (/^(❯\s*)?\d+\.\s/.test(l)) break;
    const wide = l.match(/^(.*?\S)\s{2,}(\S.*)$/);   // 접힌 표: 앞 칸 + 빈칸 둘 이상 + 뒤 칸
    const [kind, rest] = wide ? [wide[1], wide[2]] : l.includes(" · ") ? [l.slice(0, l.indexOf(" · ")), l.slice(l.indexOf(" · "))] : ["", l];
    if (rows.length && !/^·/.test(rest.trim())) {
      // 이어지는 줄('·' 로 시작하지 않음): 앞 칸·뒤 칸을 앞 줄에 이어 붙임
      const r = rows.at(-1);
      if (kind) r.kind += ` ${kind}`;
      r.rest += ` ${rest.trim()}`;
    } else rows.push({ kind, rest: rest.trim() });
  }
  const tasks = rows.map((r) => [r.kind.trim(), r.rest.replace(/^·\s*/, "").trim()].filter(Boolean).join(" · "));
  return { tasks, stop };
}
/**
 * 끄기 창이 아직 떠 있는지(잘려 그려졌어도). 폰에 카드가 뜨면 폰 터미널이 줄어 맥 탭도 낮아지고, Claude Code 2.1.341 은 창 윗부분을
 * 밀어내 제목·작업 줄을 지운다: 10줄 아래면 '… +1 item' 과 '❯ 1. Exit and stop tasks' 만, 5줄이면 그 항목과 안내 줄만 남는다.
 * 12-10 한 탭: 제목만 보던 exitWorkDialog 가 이 화면을 못 읽어 '맥에서 창을 닫음'으로 보고 전환을 버렸다.
 * 모드 줄(입력창)이 없고, 맨 아래 세 줄에 'esc to cancel' 안내가 있고, 끄기 창에만 있는 줄(제목·'will stop when you exit'·
 * 'Exit and stop'·'Move to background and exit' 항목) 하나라도 보이면 창이다
 */
export function exitWorkShown(screen) {
  const s = String(screen ?? "");
  if (exitWorkDialog(s)) return true;
  if (shownMode(s)) return false;
  const ls = s.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!/esc\s+to\s+cancel/i.test(ls.slice(-3).join(" "))) return false;
  return ls.slice(-16).some((l) => /^Background work is running$/i.test(l) || /will stop when you exit/i.test(l) ||
    /^(?:[❯↑↓]\s*)*\d+\.\s+(?:Exit and stop|Move to background and exit)\b/i.test(l));
}
/** 끄기 창이 닫혀 Claude Code 가 입력창으로 돌아왔는지: 모드 줄이 보이고 끄기 창은 없음. 잘린 창·다시 그리는 도중의 화면은 아님
 *  (그때는 모드 줄도 없다). 셸로 돌아간 것(꺼짐)은 따로 본다 */
export function exitWorkClosed(screen) {
  return !!shownMode(screen) && !exitWorkShown(screen);
}
/** 끄기 창이 떴을 때 폰에 묻는 카드(사용자 결정 12-01 '폰에 먼저 묻기'). 첫 선택지는 멈추고 바꾸기, 둘째는 바꾸지 않기.
 *  '백그라운드로 옮기고 나가기'는 넣지 않는다: 옛 계정 세션이 뒤에서 계속 돌며 그 계정 한도를 쓰고, 같은 칸의 훅을 계속 보낸다.
 *  cleared: 전환하려고 대화를 이미 비웠음(바꾸지 않으면 인수인계 문서를 읽혀 이어 감) */
export function exitWorkCard({ tasks, cur, want, cleared = false }) {
  const N = (a) => LABEL[a] ?? a;
  const list = (tasks.length ? tasks : [tr("(목록을 읽지 못함)", "(couldn't read the list)")]).map((t) => `- ${t}`);
  return {
    question: [tr(`${N(want)} 계정으로 바꾸려고 Claude Code 를 끄는데, 끄면 멈추는 작업이 있어요:`, `Quitting Claude Code to switch to the ${N(want)} account, but this will stop when it quits:`), ...list, tr("어떻게 할까요?", "What should it do?")].join("\n"),
    options: [
      { label: tr("작업 멈추고 바꾸기", "Stop it and switch"), description: tr(`작업을 멈추고 ${N(want)} 계정으로 새로 켜요. 새 세션이 인수인계 문서를 보고 필요한 예약 작업을 다시 걸어요`, `Stops the work and restarts on the ${N(want)} account. The new session checks the handoff note and sets scheduled tasks up again if needed`) },
      { label: tr("바꾸지 않기", "Don't switch"), description: tr(`Claude Code 를 그대로 두고 ${N(cur)} 계정을 계속 써요.${cleared ? " 비운 대화에는 인수인계 문서를 읽혀 이어 가요." : ""} 바꾸려면 앱에서 계정을 다시 고르세요`, `Leaves Claude Code running on the ${N(cur)} account.${cleared ? " The cleared conversation continues from the handoff note." : ""} Choose the account again in the app to switch`) },
    ],
  };
}

/** 대화 기록 끝 글 → 이 대화가 넘어간 뒤 작업의 대화 번호(마지막 'continued-in' 줄). 그 뒤에 이 대화의 말이 또 있으면(다시 이어 씀) null.
 *  도구가 도는 중에 ctrl+b(tmux 안에서는 두 번)·ctrl+x ctrl+b 를 누르면 Claude Code 2.1.33x 가 대화를 뒤 작업으로 넘기며 남긴다(12-02) */
export function continuedInOf(text) {
  let sid = null;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;   // 끝만 읽어 잘린 첫 줄
    }
    if (r?.type === "continued-in" && /^[0-9a-f-]{36}$/i.test(String(r.continuedInSessionId ?? ""))) sid = String(r.continuedInSessionId);
    else if (r?.type === "user" || r?.type === "assistant") sid = null;
  }
  return sid;
}

/** 대화가 뒤 작업으로 넘어갔을 때 탭으로 되돌릴지 묻는 폰 카드 */
export function parkedCard() {
  return {
    question: tr("이 탭의 대화가 뒤 작업으로 넘어갔어요(맥에서 ctrl+b 를 누르면 이렇게 돼요). 이대로는 폰에서 답·질문을 이어 볼 수 없어요. 어떻게 할까요?",
      "This tab's conversation moved to a background session (ctrl+b on the Mac does this). The phone can't follow its replies or questions this way. What should it do?"),
    options: [
      { label: tr("탭으로 되돌리기", "Bring it back to the tab"), description: tr("뒤 작업을 멈추고 같은 대화를 이 탭에서 같은 계정·모델로 다시 켜요. 예약 작업도 이어져요", "Stops the background session and resumes the same conversation in this tab on the same account and model. Scheduled tasks carry over") },
      { label: tr("그대로 두기", "Leave it"), description: tr("맥 화면에서는 계속 쓸 수 있어요. 폰에는 이 탭의 답이 보이지 않아요", "It keeps working on the Mac screen, but its replies won't show on the phone") },
    ],
  };
}

/** 뒤 작업으로 넘어간 대화를 탭에서 다시 켤 옵션: 켤 때 옵션(relaunchArgs) + 쓰던 모델(켤 때 정하지 않았으면. 기본 모델이 그사이 바뀌어도 같은 모델로) + --resume */
export function parkedResumeArgs(args, model, sid) {
  const out = [...args];
  const m = String(model ?? "");
  if (/^[\w.-]+$/.test(m) && !out.some((t) => t === "--model" || t.startsWith("--model="))) out.push("--model", m);
  out.push("--resume", sid);
  return out;
}

/** 입력창 아래의 모드 줄('⏵⏵ auto mode on · 1 shell · ↓ to manage' 등) */
const MODE_LINE = /⏸ manual mode on|⏵⏵ accept edits on|⏸ plan mode on|⏵⏵ auto mode on|bypass permissions on|\? for shortcuts/;
const PANEL_ITEM = /^\s*[⏺◯○●◉]\s+(\S+)/;
const PANEL_MORE = /^\s*([↓↑])\s*(\d+)\s+more\b/;
/**
 * 모드 줄 아래에 붙는 하위 에이전트 목록(2.1.32x. 그 전 판은 모드 줄에 '· 2 local agents' 로 적었다):
 *     ⏵⏵ auto mode on · 1 shell · 2 feedback drafts
 *
 *     ⏺ main
 *     ◯ general-purpose  자료 찾는 중                    4s · ↓ 53.1k tokens
 *     ↓ 3 more
 * 뒤에서 도는 하위 에이전트가 있는 동안만 보이고(끝난 것은 빠짐) 다섯을 넘으면 '↓ N more' 로 접힌다. 입력창은 그대로 쓸 수 있다.
 * 화면 맨 아래에서부터 이런 줄이 이어지고 그 바로 위가 모드 줄일 때만 목록으로 본다(대화의 '⏺ 답' 줄과 헷갈리지 않게).
 * → { screen: 목록을 뗀 화면, agents: 목록의 에이전트 수 }. 수는 'main'(이 대화)을 빼고 아래로 접힌 'N more' 를 더한다.
 *   위로 접힌 것('↑ N more')은 이 대화가 섞였을 수 있어 세지 않는다. 목록이 없으면 화면 그대로·0
 * (11-17 사용자 보고 '에이전트 8개가 도는데 서랍에 백그라운드 작업이 안 보임': 모드 줄이 화면 맨 아래라고 보던 판정들이
 *  이 목록에 밀려 어긋났다. 서랍의 수·일하는 중·권한 모드·끄면 안 되는 것 판정이 모두 이 함수로 목록을 떼고 본다)
 */
export function agentPanel(screen) {
  const text = String(screen ?? "");
  const ls = text.split("\n");
  let i = ls.length - 1;
  let rows = 0;
  let agents = 0;
  for (; i >= 0; i--) {
    if (!ls[i].trim()) continue;
    const more = ls[i].match(PANEL_MORE);
    const item = more ? null : ls[i].match(PANEL_ITEM);
    if (!more && !item) break;
    rows++;
    if (more) agents += more[1] === "↓" ? Number(more[2]) : 0;
    else if (item[1] !== "main") agents++;
  }
  if (!rows || i < 0 || !MODE_LINE.test(ls[i])) return { screen: text, agents: 0 };
  return { screen: ls.slice(0, i + 1).join("\n"), agents };
}

/** 맥 확인·질문 창의 안내 'Esc to cancel'. 폰에서 터미널을 보면 맥 탭이 폰 폭으로 좁아져 Claude Code 가 'Esc' 와 'to cancel' 을
 *  두 줄로 접는다(11-21: 그래서 질문 창이 떠 있는데도 '맥 창이 닫혔다'고 보고 3초 만에 폰 카드를 닫았다) → 빈칸이든 줄바꿈이든.
 *  대소문자는 가리지 않는다: 2.1.341 부터 'enter to confirm · esc to cancel' 처럼 소문자로 써서(12-10 한 탭: 창이 떠 있는지
 *  판단이 꺼져 잘린 끄기 창을 '닫혔다'고 보고 카드를 3초마다 닫았다 열었다) */
export const ESC_CANCEL = /esc\s+to\s+cancel/i;

/** Claude Code 가 일하는 중인지(화면 아래 12줄): 'esc to interrupt'(일부 모드의 모드 줄) 또는 진행 줄
 *  '✶ Whisking… (56m 34s · …)'. 끝나면 '✻ Sautéed for 7m 38s · done 8:36 PM' 처럼 바뀜. 자동 모드에 백그라운드 표시(⧉)가 있으면
 *  모드 줄에 'esc to interrupt' 가 없어서 진행 줄도 봄(사용자 보고 11-12).
 *  훅이 도는 동안에는 괄호가 시간 대신 '(running PostToolUse hooks… 1/2 · 8m 49s · …)' 로 시작하므로 괄호 안 어디든 시간이 있으면 진행 줄
 *  (11-14 사용자 보고 '처리 중인데 표시가 안 보임': 맥이 바빠 훅이 몇 초씩 걸리면 이 모양이 오래 남아 쉬는 중으로 잘못 봤다).
 *  모드 줄 아래 에이전트 목록은 떼고 본다(목록이 길면 진행 줄이 12줄 밖으로 밀림) */
export function screenBusy(screen) {
  const tail = agentPanel(screen).screen.split("\n").filter((l) => l.trim()).slice(-12).join("\n");
  return /esc\s+to\s+interrupt|[A-Za-z]+…\s*\([^)\n]*?\b(\d+h\s*)?(\d+m\s*)?\d+s\b/i.test(tail);
}

/** 대화를 압축하는 중인지(화면 아래 12줄, 에이전트 목록은 떼고): 진행 줄이 '✽ Compacting conversation… (12s · ↓ 1.0k tokens)' 꼴일 때.
 *  /compact·자동 압축 모두 이 줄이다(11-17 실제 Claude Code 2.1.326 으로 확인). 압축 중이면 그 줄에 적힌 경과 시간(초), 아니면 null.
 *  줄 맨 앞의 진행 표시 글자부터 봐서, 답이나 입력창에 그 문구가 적혀 있는 것(들여 쓰였거나 ⏺·❯·⎿ 로 시작)과 가린다.
 *  압축 직전 훅(PreCompact)으로 알지 않는 까닭: 그 훅은 뒤에서 요약을 미리 써 두기 시작할 때도 와서, 그때 화면은 평소처럼 일하는 중이다 */
export function compactingFor(screen) {
  for (const l of agentPanel(screen).screen.split("\n").filter((x) => x.trim()).slice(-12)) {
    const m = l.match(/^[^\s⏺❯⎿]\s+Compacting conversation…(?:\s*\((.*)|\s*$)/);
    if (!m) continue;
    const t = (m[1] ?? "").match(/(?:(\d+)h\s*)?(?:(\d+)m\s*)?(\d+)s\b/);
    return t ? Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3]) : 0;
  }
  return null;
}

const MODES = [["manual", /⏸ manual mode on/], ["acceptEdits", /⏵⏵ accept edits on/], ["plan", /⏸ plan mode on/], ["auto", /⏵⏵ auto mode on/], ["bypass", /bypass permissions on/]];
/** 화면에 보이는 권한 모드(입력창 아래 모드 줄, 아래 4줄 안). 확인 창·안내 창에 가려 모드 줄이 안 보이면 null
 *  (그런 창이 떠 있으면 글을 넣거나 끄면 안 되므로, 쉬는 입력 상태인지 가릴 때도 쓴다). 에이전트 목록은 입력을 막지 않으니 떼고 본다 */
export function shownMode(screen) {
  const tail = agentPanel(screen).screen.split("\n").filter((l) => l.trim()).slice(-4).join("\n");
  for (const [k, re] of MODES) if (re.test(tail)) return k;
  return null;
}

/** 맥 Claude Code 에 확인·질문 창이 떠 있는지: 화면 맨 아래 네 줄에 'Esc to cancel' 안내가 있고 모드 줄이 없음
 *  (지난 대화 글 속의 같은 글자와 헷갈리지 않게 아래쪽만 봄. 창이 뜨면 입력창과 모드 줄이 그 창으로 바뀜) */
export function dialogOpen(screen) {
  const tail = String(screen ?? "").split("\n").filter((l) => l.trim()).slice(-4).join("\n");
  return ESC_CANCEL.test(tail) && !shownMode(String(screen ?? ""));
}

/** 창이 잘려 그려졌는지: 터미널이 낮으면(폰에 카드가 떠 폰 터미널이 줄어든 때 등) Claude Code 가 목록 일부만 그리고
 *  '↑ 2 more lines' 줄이나 항목 앞 '↓'·'↑' 표시, 끄기 창의 작업 목록은 '… +1 item'(2.1.341, 12-10)을 붙인다.
 *  이때는 제목이 밀려나 다른 줄이 제목으로 읽힐 수 있다 */
const CUT_ITEMS = /^\s*…\s*\+\d+\s+(?:more\s+)?items?$/;
export function dialogCut(screen) {
  const s = String(screen ?? "");
  return /^\s*[↑↓]\s*\d+\s+more\s+lines?\b/m.test(s) || /^\s*[↑↓]\s+\d+\.\s/m.test(s) || s.split("\n").some((l) => CUT_ITEMS.test(l.trimEnd()));
}

/** 화면 맨 아래 줄이 키 안내인지(창이 살아 있으면 안내 줄이 맨 아래). 좁은 폭에서 'Esc to' / 'cancel' 처럼 짧은 끝 조각으로
 *  접혔으면 바로 앞 줄과 이어 봄. 창이 끝난 뒤 그 글이 남고 아래에 셸 프롬프트 같은 다른 줄이 붙은 화면은 아님 */
function guideAtBottom(screen) {
  const ls = String(screen ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const last = ls.at(-1) ?? "", prev = ls.at(-2) ?? "";
  return !!parseGuide(last) || (last.length <= 12 && !!(parseGuide(`${prev} ${last}`) || parseGuide(prev + last)));
}

/** 창 글 한 줄을 견줄 모양으로: 커서·잘림 표시(❯ ↑ ↓)와 체크 칸([ ]·[✔])을 떼고, 'Submit'·'↑ 2 more lines'·'… +1 item' 같은 흔한 줄은 빈 글 */
const dialogLineKey = (l) => {
  const t = String(l).replace(/^[\s❯↑↓]+/, "").replace(/\[[ ✔✓x]\]\s*/g, "").trim();
  return /^(Submit|Next|\d+\s+more\s+lines?)$/i.test(t) || CUT_ITEMS.test(t) || t.length < 2 ? "" : t;
};

/** 폰 카드로 띄운 화면 창(card: 띄울 때의 제목 title·창 글 lines)이 아직 맥에 떠 있는지. 체크·커서가 바뀌어 서명이 달라졌거나,
 *  잘려 그려져 제목을 못 읽어도 같은 창으로 본다(12-09 사용자 보고: 카드가 뜨면 폰 터미널이 줄어 창이 잘리거나(질문 창 '↑ 2 more lines')
 *  윗부분이 화면 위로 밀려나(폴더 신뢰 창) 제목이 달라지고, 그걸 다른 창으로 읽어 카드가 6~7초마다 닫혔다 열림).
 *  잘리거나 밀려난 창은 보이는 글 줄의 60% 이상(둘 이상, 한 줄만 보이면 그 줄)이 처음 창 글에 들어 있을 때만(그사이 뜬 다른 창에
 *  옛 키를 누르지 않게). 아주 낮으면 '❯ 1. Exit and stop tasks' 한 줄만 남는다(12-10 끄기 창).
 *  폭이 바뀌어 줄이 달리 접혀도 맞게 처음 창 글을 이어 붙인 글 속에서 찾는다 */
export function sameScreenDialog(card, screen) {
  if (!dialogOpen(screen) || !guideAtBottom(screen)) return false;
  const d = screenDialog(screen);
  if (!d) return false;
  // 같은 제목이어도 주소·입력 칸이 새로 나타나거나 바뀌면 다른 창(로그인 창: 방법을 고르면 같은 제목 아래 주소와 코드 칸이 뜸)
  if ((d.url ?? "") !== (card.url ?? "") || !!d.input !== !!card.input) return false;
  if (d.title === card.title) return true;
  if (!dialogCut(screen) && !d.clipped) return false;
  const squash = (t) => t.replace(/\s+/g, " ");
  const known = ` ${squash((card.lines ?? []).map(dialogLineKey).filter(Boolean).join(" "))} `;
  const vis = d.lines.map(dialogLineKey).filter(Boolean);
  const hit = vis.filter((k) => known.includes(squash(k))).length;
  return hit >= Math.min(2, vis.length) && hit >= 1 && hit >= vis.length * 0.6;
}

/** 글자 하나가 터미널에서 차지하는 칸(대략): 한글·한자·가나·전각 글자와 그림 문자는 두 칸, 결합용 글자는 0 칸 */
function cellsOf(ch) {
  const c = ch.codePointAt(0);
  if (c === 0x200d || (c >= 0x300 && c <= 0x36f) || (c >= 0xfe00 && c <= 0xfe0f)) return 0;
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) ||
    (c >= 0x20000 && c <= 0x3fffd) ? 2 : 1;
}
/** 화면 한 줄의 앞 n 칸. 모자라면 공백으로 채움(접힌 줄은 끝까지 차 있으므로, 화면을 읽을 때 잘린 끝 공백은 원래 글의 공백) */
function firstCells(line, n) {
  let out = "";
  let w = 0;
  for (const ch of line) {
    const k = cellsOf(ch);
    if (w + k > n) break;
    out += ch;
    w += k;
  }
  return out + " ".repeat(Math.max(0, n - w));
}

/** 셸에 친 명령이 커서 바로 앞에 그대로 들어갔는지. screen 은 다듬지 않은 화면(한 줄이 창의 한 줄), cursor 는 {x, y, width}.
 *  오른쪽 프롬프트('✔ 1m 33s ▼ 14:42:17' 같은 것)나 자동 제안은 커서 뒤라 상관없고, 창보다 길어 여러 줄로 접혀도
 *  커서에서 거꾸로 이어 붙여 본다. 첫 글자가 빠졌거나 앞에 다른 글자가 붙었으면 아님.
 *  (11-15 사용자 보고 '계정 전환 실패가 자꾸 옴': 줄 끝으로 견줘 오른쪽 프롬프트가 있는 셸에서 매번 실패하고 Claude Code 만
 *   꺼진 채 남았다. 또 tmux 의 줄 잇기(-J)는 zsh 가 접은 줄의 첫 이음새만 이어, 좁은 창에서 세 줄 넘게 접히면 늘 실패했다) */
export function typedOnPrompt(screen, cmd, cursor) {
  const rows = String(screen ?? "").split("\n");
  const { x, y, width } = cursor ?? {};
  if (!cmd || !(width > 0) || !(y >= 0 && y < rows.length) || !(x >= 0 && x <= width)) return false;
  let s = firstCells(rows[y], x);
  for (let r = y - 1; r >= 0 && s.length <= cmd.length; r--) s = firstCells(rows[r], width) + s;
  if (!s.endsWith(cmd)) return false;
  const before = s[s.length - cmd.length - 1];
  return before === undefined || /\s/.test(before);
}

/** 입력창 위쪽 화면(대화·진행 줄). 바로잡기가 '화면이 움직이는지' 볼 때 쓴다: 일하는 동안에는 진행 줄의 시간·스피너가 바뀌고,
 *  쉬는 동안에는 그대로다. 입력창·상태 줄·모드 줄은 쉬는 동안에도 바뀔 수 있어(맥에서 글을 침, 다른 탭의 사용량) 뺀다.
 *  입력창 테두리(─ 줄 둘)를 못 찾으면 null */
export function aboveInput(screen) {
  const ls = String(screen ?? "").split("\n");
  let seen = 0;
  for (let i = ls.length - 1; i >= 0; i--) {
    if (/^─{20,}/.test(ls[i].trim()) && ++seen === 2) return ls.slice(0, i).join("\n");
  }
  return null;
}

/** 입력창 아래(마지막 테두리 줄 밑): 한도 대기 안내('Continuing automatically at 4pm · Esc to cancel …')와 모드 줄이 뜨는 자리.
 *  답 글은 늘 입력창 위에 있어 여기에 섞이지 않는다. 테두리를 못 찾으면 화면 전체(예전처럼 봄) */
export function belowInput(screen) {
  const ls = String(screen ?? "").split("\n");
  for (let i = ls.length - 1; i >= 0; i--) if (/^─{20,}/.test(ls[i].trim())) return ls.slice(i + 1).join("\n");
  return ls.join("\n");
}

/** 답이 끝난 화면: 일하는 표시가 없고, 모드 줄이 보이고(확인·질문 창이 아님), 입력창 아래에 한도 대기 안내도 없음.
 *  입력창은 보지 않는다(그사이 맥에서 쓰는 글이 있어도 답은 끝남). 대기 안내는 입력창 아래에서만 찾는다
 *  (11-23: 화면 전체에서 찾다가, 인수인계 답 글 속 'Esc to cancel' 글자 때문에 10분 내내 답이 안 끝났다고 보고 문서를 버렸다) */
export function answerDone(screen) {
  return !screenBusy(screen) && !ESC_CANCEL.test(belowInput(screen)) && !!shownMode(screen);
}

/**
 * 그냥 끄면 안 되는 것의 화면 표시: 맨 아래 두 줄(상태 줄·모드 줄)의 '· 1 shell', '· 1 feedback draft' 같은 것.
 * 뒤에서 도는 셸은 Claude Code 를 끄면 같이 죽고, 보내지 않은 피드백 초안은 /exit 가 묻는 화면에서 멈춘다.
 * 모드 줄 아래에 에이전트 목록이 붙어 있으면 떼고 그 위 두 줄을 보며, 목록의 하위 에이전트도 끄면 같이 죽으므로 '2 agents' 로 알린다.
 * 자동 다시 켜기(deploy/claude-reload.py 의 screen_background)와 같은 규칙. 있으면 그 글, 없으면 null
 */
export function backgroundShown(screen) {
  const panel = agentPanel(screen);
  for (const l of panel.screen.split("\n").filter((x) => x.trim()).slice(-2)) {
    const m = l.match(/·\s*(\d+\s+[A-Za-z]+(?:\s+drafts?)?)/);
    if (m) return m[1];
  }
  return panel.agents ? `${panel.agents} agent${panel.agents > 1 ? "s" : ""}` : null;
}

/** 종류별 수 Map(['셸', 1], …) → '셸 1개 · 감시 2개'(0 은 뺌, 없으면 빈 글). 앱 서랍의 '백그라운드 작업 N'과 맥 화면 한 줄이 씀 */
const jobsText = (counts) => [...counts].filter(([, n]) => n > 0).map(([kind, n]) => tr(`${kind} ${n}개`, `${n} ${kind}${n > 1 ? "s" : ""}`)).join(" · ");

/**
 * 훅 없이 묻는 Claude Code 창(11-15 사용자 보고: /exit 했더니 '보내지 않은 피드백 초안' 창이 맥에서 기다렸는데 폰은 몰랐다).
 * 피드백 초안 종료 안내·초안 목록, /export 같은 명령 창은 훅도 대화 기록도 남기지 않아 화면으로만 알 수 있다.
 * 이런 창은 맨 아래가 키 안내('Enter to review · d to discard · Esc to close')이고, 그 위 테두리(▔ 또는 ─ 줄)까지가 창이다.
 * 폰으로 볼 때(창 폭 50칸)는 키 안내가 두 줄로 접히고('… Esc to' / 'close'), ▔ 테두리는 다른 알림 글에 덮여 ▔ 하나만 남기도 한다.
 * 테두리가 화면 밖으로 밀린 긴 창은 화면 맨 위까지를 창으로 본다.
 * 입력창 밑에 뜬 안내(테두리 바로 위가 입력 줄이거나 모드 줄이 끼어 있음)는 쓰던 글을 막지 않으므로 창으로 보지 않는다.
 * 로그인 같은 창(/login: 주소를 열어 로그인하고 받은 코드를 칸에 붙여 넣음)은 화면 폭에 맞춰 접힌 주소를 한 줄로 잇고(url),
 * 글 넣는 칸(╭─╮ │ │ ╰─╯)을 찾는다(input: {value, prompt}). 주소·칸이 나중에 나타나면 다른 창으로 본다(서명에 넣음)
 * 창이면 {title, lines, guide, guideLine, items, focus, url, input, sig}, 아니면 null
 */
const URL_ROW = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/;
const GUIDE_KEY = /^(?:(?:ctrl|shift|alt|opt|option|cmd|meta)\+\S+|enter|return|esc|escape|tab|space|backspace|↑\/↓|←\/→|[↑↓←→]|[a-z0-9?])$/i;
/** 키 안내 줄 'Enter to review · d to discard' → [{key, action}]. 한 조각이라도 '키 to 동작'이 아니면 null */
export function parseGuide(line) {
  const out = [];
  for (const p of String(line ?? "").trim().split(/\s+·\s+/)) {
    const m = p.match(/^(\S+) to (\S.*)$/);
    if (!m || !GUIDE_KEY.test(m[1])) return null;
    out.push({ key: m[1], action: m[2].trim() });
  }
  return out.length ? out : null;
}
const NUM_ITEM = /^(\s*(?:❯\s*)?)(\d+)\.\s+(.+)$/;
export function screenDialog(screen) {
  const ls = String(screen ?? "").split("\n").map((l) => l.replace(/\s+$/, ""));
  let end = ls.length - 1;
  while (end >= 0 && !ls[end].trim()) end--;
  // 키 안내: 맨 아래부터 빈 줄 전까지 최대 4줄을 이어 붙여 키 안내로 읽히는 가장 긴 것
  // (접힌 뒷줄 'Esc to later' 만 읽고 앞줄의 키를 놓치지 않게)
  let guide = null;
  let gStart = -1;
  for (let k = end; k >= 0 && k > end - 4 && ls[k].trim(); k--) {
    const g = parseGuide(ls.slice(k, end + 1).map((l) => l.trim()).join(" "));
    if (g) [guide, gStart] = [g, k];
  }
  if (!guide) return null;
  // 창의 위 끝: 테두리(▔ 가 든 줄·─ 줄)를 먼저 찾고, 테두리 없이 그려진 창(종료 안내는 그때그때 테두리가 없기도 함)은
  // 지난 대화 줄(맨 앞 칸의 '❯ /exit'·'● 답'. 창 안 번호 고르기 '❯ 1.'은 아님)이나 빈 줄 둘에서 끊는다
  // 맨 앞 칸의 '❯ No' 처럼 바로 위나 아래 줄이 같은 칸에 맞춰 이어지는 줄은 번호 없는 고르기 목록이라 끊지 않음(11-24 아티팩트 지우기 확인)
  const listCursor = (i) => {
    const m = ls[i].match(/^❯\s+(?=\S)/);
    const at = (l) => !!l && l.trim() && !/^\s*❯/.test(l) && l.search(/\S/) === m[0].length;
    return !!m && (at(ls[i + 1]) || at(ls[i - 1]));
  };
  let top = -1;
  for (let i = gStart - 1; i >= 0 && top < 0; i--) {
    if (/▔/.test(ls[i]) || /^\s*─{10,}/.test(ls[i]) || (/^[❯●](?!\s*\d+\.\s)/.test(ls[i]) && !listCursor(i)) || (!ls[i].trim() && !(ls[i - 1] ?? "x").trim())) top = i;
  }
  if (top >= 0 && /^\s*─/.test(ls[top]) && /^❯/.test(ls[top - 1] ?? "")) return null;   // 입력창 아래 테두리
  const block = ls.slice(top + 1, gStart);   // 빈 줄 포함(접힌 줄 이어 붙이기는 빈 줄에서 멈춤)
  const lines = block.filter((l) => l.trim()).map((l) => l.trim());
  if (!lines.length || lines.some((l) => MODE_LINE.test(l))) return null;
  // 번호 고르기 창('❯ 1. Copy to clipboard  설명'): 1부터 차례인 번호만 선택지로(창 글 속 번호 목록과 헷갈리지 않게).
  // 접힌 뒷줄(번호 없이 더 깊게 들여 쓴 줄)은 설명 칸이 있으면 설명에, 없으면 이름에 이어 붙임
  let items = [];
  for (let i = 0; i < block.length; i++) {
    const m = block[i].match(NUM_ITEM);
    if (!m) continue;
    const [first, ...rest] = m[3].split(/\s{2,}/);
    let label = first.trim();
    let desc = rest.join(" ").trim();
    const indent = block[i].search(/\S/);
    while (i + 1 < block.length && block[i + 1].trim() && !NUM_ITEM.test(block[i + 1]) && block[i + 1].search(/\S/) > indent + 2) {
      const more = block[++i].trim();
      if (desc) desc += ` ${more}`;
      else label += ` ${more}`;
    }
    items.push({ n: Number(m[2]), label, desc });
  }
  if (items.some((it, i) => it.n !== i + 1)) items = [];
  // 번호 없는 고르기 창('❯ No' / '  Yes', 11-24 아티팩트 지우기 확인. 번호만 읽어 폰 카드에 No·Yes 가 없었다.
  // Claude Code 2.1.331 부터 /export 도 번호 없이 '❯ Copy to clipboard' 꼴): ❯ 줄과 글이 같은 칸에서 시작하는 위아래 줄들이 선택지,
  // 더 깊게 들여 쓴 줄은 접힌 설명. ↑/↓ 로 옮겨 Enter. 키 안내의 Enter 가 고르기가 아닌 창(피드백 초안 목록 'Enter to review'
  // 처럼 줄 사이에 머리글이 끼는 목록)은 예전처럼 키 안내로만
  let cursor = -1;
  if (!items.length && !guide.some((g) => /^(enter|return)$/i.test(g.key) && !/^(select|confirm|choose)$/i.test(g.action))) {
    const fi = block.findIndex((l) => /^\s*❯\s+\S/.test(l) && !NUM_ITEM.test(l));
    if (fi >= 0) {
      const col = block[fi].match(/^\s*❯\s+/)[0].length;
      const inList = (l) => !!l && l.trim() && !/^\s*❯/.test(l) && l.search(/\S/) >= col;
      let a = fi, b = fi;
      while (inList(block[a - 1])) a--;
      while (inList(block[b + 1])) b++;
      const opts = [];
      let at = -1;
      for (let i = a; i <= b; i++) {
        const l = block[i];
        if (i === fi || l.search(/\S/) === col) {
          if (i === fi) at = opts.length;
          const [first, ...rest] = l.replace(/^\s*❯?\s*/, "").split(/\s{2,}/);
          opts.push({ label: first.trim(), desc: rest.join(" ").trim() });
        } else if (opts.length) {
          const o = opts.at(-1);   // 접힌 줄: 설명 칸이 있으면 설명에, 없으면 이름에
          if (o.desc) o.desc += ` ${l.trim()}`;
          else o.label += ` ${l.trim()}`;
        }
      }
      if (opts.length >= 2) {
        items = opts.map((o, i) => ({ n: i + 1, ...o, nav: true }));
        cursor = at;
      }
    }
  }
  // 접힌 주소 잇기·글 넣는 칸 찾기(11-27 사용자 요청: 로그인 창이 폰 카드에 'Opening browser…' 와 취소만 보였다)
  let url = "";
  let input = null;
  const shown = [];
  for (let i = 0; i < block.length; i++) {
    const t = block[i].trim();
    if (!t) continue;
    if (/^https?:\/\/\S+$/.test(t)) {
      let u = t;
      while (i + 1 < block.length && block[i + 1].trim() && URL_ROW.test(block[i + 1].trim())) u += block[++i].trim();
      if (!url) url = u;
      shown.push(u);
      continue;
    }
    if (/^╭─+╮$/.test(t)) {
      let j = i + 1;
      const inner = [];
      while (j < block.length && /^│.*│$/.test(block[j].trim())) inner.push(block[j++].trim().slice(1, -1).trim());
      if (j < block.length && /^╰─+╯$/.test(block[j].trim())) {
        input = { value: inner.join(" ").trim(), prompt: shown.at(-1) ?? "" };
        i = j;
        continue;
      }
    }
    shown.push(t);
  }
  // 고른 줄(❯): 서명에는 이름 부분만(목록 줄 끝의 '1m' 같은 시간이 바뀌어도 같은 창). 칸에 쓴 글은 서명에 넣지 않음(쓰는 동안에도 같은 창)
  const focusLine = shown.find((l) => /^❯/.test(l));
  const focus = focusLine ? focusLine.replace(/^❯\s*/, "").split(/\s{2,}/)[0].trim() : "";
  const guideLine = ls.slice(gStart, end + 1).map((l) => l.trim()).join(" ");
  // clipped: 창 위 끝(테두리 등)이 화면에 없음. 터미널이 낮아져 창 윗부분이 화면 위로 밀려난 경우(12-09 폴더 신뢰 창)
  return { title: shown[0], lines: shown, guide, guideLine, items, cursor, focus, url, input, clipped: top < 0, sig: `${shown[0]}|${guideLine}|${focus}|${url}|${input ? "input" : ""}` };
}

/** 창 키 안내의 동작 → 한글(사전에 없으면 원문) */
const ACTION_KO = {
  "review & send": "검토하고 보내기", "discard and exit": "초안 버리고 종료", review: "검토", discard: "버리기", close: "닫기",
  send: "보내기", later: "나중에", cancel: "취소", select: "고르기", confirm: "확인", exit: "나가기", next: "다음", back: "뒤로",
  submit: "제출", continue: "계속", skip: "건너뛰기", retry: "다시 해 보기", toggle: "켜고 끄기", dismiss: "닫기",
  save: "저장", edit: "고치기", delete: "지우기", copy: "복사", open: "열기",
};
/** 번호 없는 선택지 이름 → 한글(예·아니요). 화면 글은 괄호로 함께 */
const ITEM_KO = { yes: "예", no: "아니요" };
const DIALOG_TITLE_KO = [
  [/^You have (\d+) unsent feedback drafts?$/, (m) => `보내지 않은 피드백 초안이 ${m[1]}개 있어요`],
  [/^Feedback drafts$/, () => "피드백 초안"],
  [/^Export conversation$/, () => "대화 내보내기"],
];
/** 키 안내의 키 → tmux 로 누를 키({key} 는 키 이름, {text} 는 글자 그대로). 모르는 키(shift+enter 등)는 null */
function guideKey(k) {
  const named = { enter: "Enter", return: "Enter", esc: "Escape", escape: "Escape", tab: "Tab", "shift+tab": "BTab", space: "Space", backspace: "BSpace", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right" };
  const l = k.toLowerCase();
  if (named[l]) return { key: named[l] };
  const mod = l.match(/^(ctrl|alt|opt|option|meta)\+([a-z])$/);
  if (mod) return { key: `${mod[1] === "ctrl" ? "C" : "M"}-${mod[2]}` };
  return k.length === 1 ? { text: k } : null;
}
/** 화면 창 → 폰 질문 카드: 제목·창 글과 선택지(번호 항목, 키 안내 하나하나), 선택지별로 누를 키(press: 라벨 → 키) */
export function dialogCard(d) {
  // 폰 글이 영어면 화면의 영어를 그대로(제목·선택지·키 안내를 한글로 옮기지 않음)
  const tk = LANG === "en" ? null : DIALOG_TITLE_KO.find(([re]) => re.test(d.title));
  const title = tk ? tk[1](d.title.match(tk[0])) : d.title;
  const options = [];
  const press = new Map();
  const add = (label, description, key) => {
    if (!key || press.has(label)) return;
    options.push({ label, description });
    press.set(label, key);
  };
  for (const it of d.items) {
    if (!it.nav) {
      add(`${it.n}. ${it.label}`, it.desc, { text: String(it.n) });
      continue;
    }
    // 번호 없는 목록: 지금 줄(❯)에서 그 줄까지 ↑/↓ 로 옮긴 뒤 Enter(누를 키 여러 개)
    const steps = it.n - 1 - (d.cursor ?? 0);
    const seq = [...Array(Math.abs(steps)).fill({ key: steps > 0 ? "Down" : "Up" }), { key: "Enter" }];
    const ko = LANG === "en" ? null : ITEM_KO[it.label.toLowerCase()];
    add(ko ? `${ko} (${it.label})` : it.label, [it.desc, it.n - 1 === d.cursor ? tr("맥에서 지금 고른 줄", "Selected on the Mac") : ""].filter(Boolean).join(" · "), seq);
  }
  const navList = d.items.some((it) => it.nav);
  for (const g of d.guide) {
    const ko = LANG === "en" ? null : ACTION_KO[g.action.toLowerCase()];
    // 번호 없는 목록을 선택지로 바꿨으면 옮기기(↑/↓)·고르기(Enter) 안내는 빼서 카드를 간단히(선택지가 그 키를 대신 누름)
    if (navList && (g.key === "↑/↓" || (/^(enter|return)$/i.test(g.key) && /^(select|confirm|choose)$/i.test(g.action)))) continue;
    if (g.key === "↑/↓") {
      add(tr("위로 (↑)", "Up (↑)"), `${g.key} to ${g.action}`, guideKey("↑"));
      add(tr("아래로 (↓)", "Down (↓)"), `${g.key} to ${g.action}`, guideKey("↓"));
    } else if (g.key === "←/→") {
      add(tr("왼쪽 (←)", "Left (←)"), `${g.key} to ${g.action}`, guideKey("←"));
      add(tr("오른쪽 (→)", "Right (→)"), `${g.key} to ${g.action}`, guideKey("→"));
    } else add(`${ko ?? g.action} (${g.key})`, ko ? `${g.key} to ${g.action}` : "", guideKey(g.key));
  }
  // 주소는 자르지 않는다(폰이 링크로 그려 누르면 열림)
  const body = [...(tk ? [d.title] : []), ...d.lines.slice(1)].slice(0, 16).map((l) => (l === d.url || l.length <= 120 ? l : `${l.slice(0, 119)}…`));
  // 글 넣는 칸이 있으면 입력해서 답하는 카드: 폰 입력창에 쓴 글을 맥 칸에 넣고 Enter
  const hint = d.input && d.url ? [tr("주소를 눌러 로그인한 뒤 받은 코드를 아래 입력창으로 보내면 맥 칸에 넣고 Enter 를 눌러요",
    "Open the link to sign in, then send the code from the input box below. It goes into the Mac's field, followed by Enter")] : [];
  const input = d.input ? { kind: "input", placeholder: d.url ? tr("로그인 뒤 받은 코드", "The code from signing in") : d.input.prompt || tr("맥 칸에 넣을 글", "Text for the Mac's field") } : {};
  return { title, question: [tr(`맥 화면: ${title}`, `Mac screen: ${title}`), ...body, ...hint, tr("('취소'는 카드만 닫아요. 맥 화면은 그대로예요)", "(Cancel only closes this card. The Mac screen stays as it is)")].join("\n"), options, press, ...input };
}

/** 승인 카드의 '허용'으로 맥 창에서 누를 키. 번호 고르기 창('❯ 1. Yes')이거나 창을 읽지 못하면 예전처럼 '1'.
 *  번호 없는 목록('❯ No' / '  Yes': 아티팩트 지우기 확인 등)은 '1'이 먹지 않아 '예' 줄로 옮겨 Enter
 *  (12-08: 이 창은 승인 훅으로 와서 승인 카드가 됐는데, 허용하면 '1'을 눌러 창이 그대로 남았다). '예' 줄이 없으면 null(누르지 않음) */
const YES_ITEM = /^(yes|allow|approve|confirm|continue|proceed|ok)\b/i;
export function approveKeys(d) {
  const nav = (d?.items ?? []).filter((it) => it.nav);
  if (!nav.length) return [{ key: "1" }];
  const yes = nav.findIndex((it) => YES_ITEM.test(it.label));
  if (yes < 0) return null;
  const steps = yes - Math.max(0, d.cursor ?? 0);
  return [...Array(Math.abs(steps)).fill({ key: steps > 0 ? "Down" : "Up" }), { key: "Enter" }];
}

/**
 * 대화 기록을 읽기 시작할 자리. 이미지·긴 출력이 쌓인 대화는 수백 MB 가 되는데, 한 번에 문자열로 만들 수 있는 크기(약 512MB)를
 * 넘으면 읽기가 실패해 폰 채팅이 비고 훅마다 같은 읽기를 되풀이했다(11-15: 658MB 대화 탭에 새 연결부가 뜨면 메시지 0개).
 * 쌓인 만큼(size - offset)이 max 를 넘으면 끝에서 max 앞부터 읽고 앞은 건너뛴다(skip: 첫 줄은 중간부터라 버림).
 * 폰에는 마지막 메시지 몇백 개만 보내므로 앞부분은 없어도 된다
 */
export const MAX_READ_BYTES = 128 << 20;
export function readStart(size, offset, max = MAX_READ_BYTES) {
  return size - offset > max ? { from: size - max, skip: true } : { from: offset, skip: false };
}

/** 맥 Claude Code 입력창이 비었는지(화면 글). 안내 문구 'Try "…"' 만 있으면 빈 것, 여러 줄로 쓰는 중이면 안 빈 것 */
export function inputEmpty(screen) {
  const t = inputLine(screen);
  // 받아 둔 글이 있으면 빈 입력창에 'Press up to edit queued messages' 가 뜬다(12-09 실제 화면)
  return t !== null && (t === "" || /^Try ".*"$/.test(t) || /^Press up to edit queued messages$/.test(t));
}
/** 입력창의 글(❯ 뒤, 앞뒤 빈칸 뺌). 입력창이 안 보이면 null.
 *  폭이 좁아 접혔거나 여러 줄이면, 위아래 입력창 테두리(─) 사이의 들여쓴 줄을 빈칸 하나로 이어 붙인다
 *  (11-22: 폰 폭으로 좁아진 탭에서 입력창에 되돌아온 글이 두 줄로 접혀 '입력창 없음'으로 보고 계정 전환이 멈춤) */
export function inputLine(screen) {
  const ls = String(screen ?? "").split("\n");
  let i = ls.length - 1;
  while (i >= 0 && !/^❯/.test(ls[i])) i--;
  if (i < 0) return null;
  const first = ls[i].replace(/^❯\s?/, "").trim();
  if (/^─/.test(ls[i + 1] ?? "")) return first;
  if (!/^─/.test(ls[i - 1] ?? "")) return null;   // 위 테두리가 없으면 입력창이 아님(질문 창의 '❯ 1. 고르기' 등)
  const more = [];
  let j = i + 1;
  for (; j < ls.length && j - i <= 40 && (/^\s{2}/.test(ls[j]) || ls[j] === ""); j++) more.push(ls[j].trim());
  if (!/^─/.test(ls[j] ?? "")) return null;
  return [first, ...more].filter(Boolean).join(" ");
}
/** 색 정보가 든 화면(capture-pane -e)을 글만 남기되, 입력창 안의 흐린 글은 뺀다. Claude Code 는 앞 답이 질문으로 끝나면
 *  입력창에 다음에 칠 만한 말(예: '응, 이 세션에서 다시 걸어줘')을 흐리게 띄우는데, 글만 읽으면 친 글과 구별되지 않아
 *  입력창에 글이 있다고 보고 계정 전환을 몇 분씩 미뤘다(12-01 시험). 친 글과 '[Pasted text …]'·'[Image #1]' 는 흐리지 않다.
 *  흐림 상태는 줄을 넘어 이어지므로 화면 처음부터 따라간다 */
const ESC_SEQ = /\x1b(?:\[([0-?]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
function sgrDim(params, dim) {
  const ps = params === "" ? ["0"] : params.split(";");
  for (let k = 0; k < ps.length; k++) {
    if (ps[k].includes(":")) continue;   // 38:5:n 같은 한 묶음 색
    const n = Number(ps[k] || 0);
    if (n === 38 || n === 48 || n === 58) k += ps[k + 1] === "5" ? 2 : ps[k + 1] === "2" ? 4 : 0;
    else if (n === 0 || n === 22) dim = false;
    else if (n === 2) dim = true;
  }
  return dim;
}
export function dropGhost(esc) {
  const raw = String(esc ?? "").split("\n");
  const plain = raw.map((l) => l.replace(ESC_SEQ, ""));
  const border = (k) => /^─/.test(plain[k] ?? "");
  // 입력창 줄의 범위는 inputLine 과 같게: 마지막 '❯' 줄부터 아래 테두리 앞까지
  let i = plain.length - 1;
  while (i >= 0 && !/^❯/.test(plain[i])) i--;
  let end = -1;
  if (i >= 0 && border(i + 1)) end = i + 1;
  else if (i >= 0 && border(i - 1)) {
    for (let j = i + 1; j < plain.length && j - i <= 41; j++) {
      if (border(j)) {
        end = j;
        break;
      }
    }
  }
  if (end < 0) return plain.map((l) => l.replace(/ +$/, "")).join("\n");
  let dim = false;
  return raw
    .map((l, k) => {
      const inBox = k >= i && k < end;
      let out = "";
      let last = 0;
      ESC_SEQ.lastIndex = 0;
      for (let m; (m = ESC_SEQ.exec(l)); last = ESC_SEQ.lastIndex) {
        if (!inBox || !dim) out += l.slice(last, m.index);
        if (m[2] === "m") dim = sgrDim(m[1], dim);
      }
      if (!inBox || !dim) out += l.slice(last);
      return out.replace(/ +$/, "");   // 글로 읽을 때처럼 줄 끝 빈칸은 뺌(색이 칠해진 빈칸이 남는다)
    })
    .join("\n");
}

/** 글이 '@경로'로 끝나면 끝에 빈칸을 붙인다. Claude Code 는 그때 파일 고르기 목록을 열어 두어 Enter 를 그 목록이 먹고
 *  보내지 않는다(11-21 재현: 앱에서 글 없이 사진만 보내면 '@사진경로' 한 줄이라 아무 응답이 없었다) */
export const closeMention = (t) => (/(^|\s)@\S+$/.test(t) ? `${t} ` : t);
/** 대기 말풍선의 '취소'(12-09): 받아 둔 글({id, text} 목록)에서 앱이 고른 글의 자리. 없으면 -1.
 *  id(앱이 받은 대기열 표시의 번호)가 맞으면 그것, 아니면 글로 찾는다. 앱의 글은 다듬은 글이거나 줄바꿈·빈칸이 달라질 수 있어
 *  빈칸을 모두 빼고 견주고(다듬은 글 먼저), 그래도 없으면 받아 둔 글이 앱의 글을 품은 것(사진 경로가 붙은 글) */
export function queueIndex(items, { id, text }, clean = (s) => s) {
  if (id) {
    const i = items.findIndex((q) => q.id === id);
    if (i >= 0) return i;
  }
  const n = (s) => String(s ?? "").replace(/\s+/g, "");
  const t = n(text);
  if (!t) return -1;
  const i = items.findIndex((q) => n(clean(q.text)) === t || n(q.text) === t);
  return i >= 0 ? i : items.findIndex((q) => n(q.text).includes(t));
}

/** 지금 계정이 사용 한도에 걸려 답을 못 하는지: 한도 오류 답(대화 기록의 오류 글)이나, Claude Code 가 띄운 '어떻게 할까요'
 *  창(1. 한도가 풀릴 때까지 멈춤 · 2. 여기서 기다렸다 이어 감 · 3. 사용 크레딧으로). 11-21: 계정을 바꾸려고 인수인계를 묻자마자
 *  개인 계정이 Fable 한도에 걸렸는데, 그 창을 몰라 인수인계를 10분 기다렸고 그동안 폰에는 그 창이 카드로 뜨지 않았다 */
export function limitStopped(screen, error) {
  return /Stop\s+and\s+wait\s+for\s+limit\s+to\s+reset|Wait\s+here,\s+then\s+continue\s+automatically/.test(String(screen ?? ""))   // 좁은 화면에서 접혀도
    || /hit your [^\n]*limit|usage limit/i.test(String(error ?? ""));
}

/** 계정 전체 한도(모든 모델)에 걸려 멈췄는지(사용자 결정 11-24: 그러면 계정 카드를 다시 연다): 마지막 답이 한도 오류인데 모델 전용 한도는
 *  아니고(그것은 모델 한도 카드), 한도 창·'저절로 이어 감' 대기가 보이거나, 쉬는 화면에서 공유 사용량(util)이 아직 95% 이상
 *  (연결부가 새로 떠서 지난 오류로 다시 묻지 않게) */
export function totalLimitStopped(err, screen, util) {
  if (!err || modelLimit(err) || !limitStopped(null, err)) return false;
  return limitStopped(screen, null) || /continuing\s+automatically\s+at/i.test(String(screen ?? "")) || (answerDone(screen) && util >= THRESHOLD);
}

/** 답이 나오기 전에 Esc 로 멈추면 Claude Code 가 방금 보낸 글을 입력창에 되돌려 놓는다(11-18 확인).
 *  입력창 글(shown)이 그 마지막 사람 글(last)인지: 붙여 넣은 글 자리표시이거나, 빈칸을 고른 뒤 앞부분이 같음 */
export function restoredPrompt(shown, last) {
  const s = String(shown ?? "").trim();
  const l = String(last ?? "").replace(/\s+/g, " ").trim();
  if (!s || !l) return false;
  return /^\[Pasted text #\d+/.test(s) || l.startsWith(s.replace(/\s+/g, " ").slice(0, 40));
}

export { prettyModel };   // 모델 이름 줄이기는 pi 확장도 쓰도록 bg-launch.mjs 로 옮김(시험이 여기서 불러 씀)

const EFFORTS = /^(low|medium|high|xhigh|max)$/;
/**
 * 뒤에서 도는 하위 에이전트의 생각 깊이. 확실할 때만 적고 모르면 "". Claude Code 문서(sub-agents·model-config, 11-16 확인)의 순서:
 * 환경 변수 CLAUDE_CODE_EFFORT_LEVEL > 갈래(fork)는 시킨 쪽 그대로 > 부를 때 적은 effort > 정의의 effort >
 * 시킨 쪽과 같은 모델이면 세션의 깊이. 다른 모델인데 아무것도 없으면 그 모델의 기본값이라 알 수 없다
 */
export function subagentThinking({ type, effort, defEffort, model, parentModel, parentThinking, envEffort }) {
  const ok = (v) => (EFFORTS.test(String(v ?? "")) ? String(v) : "");
  const base = (m) => String(m ?? "").replace(/\[[^\]]*\]$/, "").trim();
  if (ok(envEffort)) return ok(envEffort);
  if (type === "fork") return ok(parentThinking);
  return ok(effort) || ok(defEffort) || (model && base(model) === base(parentModel) ? ok(parentThinking) : "");
}

/** 하위 에이전트 정의(프로젝트 .claude/agents 가 먼저, 그다음 ~/.claude/agents)의 frontmatter effort. 정의가 없거나 적히지 않았으면 "" */
export function agentDefEffort(type, cwd, home = HOME) {
  for (const d of [cwd ? join(cwd, ".claude", "agents") : "", join(home, ".claude", "agents")]) {
    let files = [];
    try {
      files = d ? readdirSync(d).filter((f) => f.endsWith(".md")) : [];
    } catch {
      continue;   // 폴더 없음
    }
    for (const f of files) {
      let fm = "";
      try {
        fm = (readFileSync(join(d, f), "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [])[1] ?? "";
      } catch {
        continue;
      }
      const name = (fm.match(/^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m) ?? [])[1] ?? f.replace(/\.md$/, "");
      if (name === type) return (fm.match(/^effort:\s*["']?(\w+)["']?\s*$/m) ?? [])[1] ?? "";
    }
  }
  return "";
}

/** 폰 답 → 맥 질문 창 키. 질문이 여럿이면 끝에 검토 화면('1. Submit answers')이 나온다.
 *  여러 개 고르기 질문이 하나뿐이면 검토 화면 없이 목록 아래 'Submit' 줄에서 Enter 로 바로 제출된다(12-09 Claude Code 2.1.340 으로 확인.
 *  예전처럼 끝에 '1'을 누르면 그 줄에서 1번 체크를 풀어 버려, 폰에서 고른 1번이 빠진 채 창이 남았다) */
export function answerKeys(qs, answers) {
  const review = qs.length > 1;
  const seq = [];
  qs.forEach((q, i) => {
    const a = answers[i] ?? { answers: [], other: "" };
    const picks = (Array.isArray(a.answers) ? a.answers : []).map((l) => q.options.findIndex((o) => o.label === String(l))).filter((j) => j >= 0);
    const other = String(a.other ?? "").trim();
    const n = q.options.length;
    if (q.preview) {
      // 미리보기 그림이 있는 문항(하나만 고르기)은 숫자 키가 먹지 않고 직접 입력 줄도 없다(11-20 실제 Claude Code 로 확인).
      // 커서는 첫 줄에서 시작: 아래로 내려가 Enter. 직접 쓴 글은 메모(n)로 넣고 Enter → Claude 에는 '고른 것 없음, 메모: 글'로 감
      if (picks.length) seq.push(...Array.from({ length: picks[0] }, () => ({ key: "Down" })), { key: "Enter" });
      else seq.push({ key: "n" }, { text: other || "-" }, { key: "Enter" });
    } else if (!q.multiSelect) {
      if (picks.length) seq.push({ key: String(picks[0] + 1) });
      else seq.push({ key: String(n + 1) }, { text: other || "-" }, { key: "Enter" });
    } else {
      for (const j of picks) seq.push({ key: String(j + 1) });
      if (other) {
        // 커서는 첫 줄 → 직접 입력 줄까지 내려가 쓰고, 'Submit' 줄로 내려가 Enter
        for (let k = 0; k < n; k++) seq.push({ key: "Down", wait: 150 });
        seq.push({ text: other }, { key: "Down" }, { key: "Enter" });   // 'Submit'(하나뿐) 또는 'Next'(여럿) 줄에서 Enter
      } else if (review) seq.push({ key: "Right" });   // 다음 질문 탭(마지막이면 검토 화면)
      else seq.push({ key: "Right" }, { key: "Enter" });   // 'Submit' 줄로 옮겨 Enter
    }
  });
  if (review) seq.push({ key: "1", wait: 600 });   // 검토 화면: 1. Submit answers
  return seq;
}

/** 질문 도구 결과 '"Color?"="Blue", "Size?"="Small, Large"' → 'Blue / Small, Large' */
export function questionAnswer(t) {
  // 미리보기 문항에 메모만 적으면 '"질문"=(no option selected) notes: 글' 로 온다
  const re = /"([^"]*)"=(?:"([^"]*)"|\(no option selected\) notes: ([\s\S]*?)(?=, "[^"]*"=|\. (?:Read the answers|You can now)|$))/g;
  const pairs = [...String(t ?? "").matchAll(re)].map((m) => (m[2] !== undefined ? m[2] : tr(`메모: ${m[3].trim()}`, `Note: ${m[3].trim()}`)));
  return pairs.length ? pairs.join(" / ") : (lines(t).slice(-1)[0] ?? "");
}

// ── 컨텍스트 사용량(앱 위쪽의 고리) ──
// pi 는 확장이 사용량을 직접 받지만, Claude Code 는 그 값을 상태 줄 스크립트에만 넘긴다. 그래서 여기서 정한다:
// 사용 중 토큰은 대화 기록의 마지막 응답이 쓴 입력 토큰(Claude Code 가 상태 줄에 주는 사용률과 같은 식),
// 기억 용량과 자동 압축 지점은 Claude Code 문서(model-config 의 extended context·auto-compact window)의 규칙.
// 실제로 압축된 지점과도 맞춰 봄(11-17, 이 맥의 기록 263번): 1M 모델은 96만 7천 언저리, 자동 압축 창이 200K 일 때는 20만 언저리
const WINDOW_1M = 1_000_000, WINDOW_200K = 200_000, AUTO_COMPACT_1M = 967_000;

/** 모델의 기억 용량(토큰). Fable·Sonnet 5 이상·Haiku 5.5·Opus 4.7 이상은 1M, 그 앞 모델은 200K, 1M 을 끈 환경이면 모두 200K.
 *  모르는 이름이면 null(틀린 숫자를 보이느니 고리를 숨김). 4.6 계열을 [1m] 으로 쓰는 것은 기록의 모델 이름에 표시가 없어 200K 로 본다 */
export function contextWindowOf(model, env = {}) {
  const m = String(model ?? "").toLowerCase().match(/(fable|opus|sonnet|haiku)-(\d{1,2})(?!\d)(?:-(\d{1,2})(?!\d))?/);
  if (!m) return null;
  if (env.CLAUDE_CODE_DISABLE_1M_CONTEXT === "1") return WINDOW_200K;
  const [family, major, minor] = [m[1], Number(m[2]), Number(m[3] ?? 0)];
  const from = (a, b) => major > a || (major === a && minor >= b);
  return family === "fable" || (family === "opus" && from(4, 7)) || (family === "sonnet" && from(5, 0)) || (family === "haiku" && from(5, 5)) ? WINDOW_1M : WINDOW_200K;
}

/** 앱 고리에 보낼 값(pi 확장이 보내는 것과 같은 모양). tokens 가 null 이면 아직 모름(압축 직후: 다음 응답 뒤에 다시 앎).
 *  자동 압축은 사용량이 '자동 압축 창'에 닿으면 시작한다: 설정(/autocompact 가 모델마다 저장한 값, 없으면 모든 모델용 autoCompactWindow)이 없으면
 *  1M 모델은 약 967K, 그 밖은 기억 용량 끝. 실행 옵션(--autocompact)·환경 변수(CLAUDE_CODE_AUTO_COMPACT_WINDOW)로 정한 창은 알지 못한다 */
export function contextInfo(model, tokens, settings = {}, env = {}) {
  const window = contextWindowOf(model, env);
  if (!window) return null;
  const saved = settings.modelSettings?.[String(model).replace(/-\d{8}$/, "")]?.autoCompactWindow ?? settings.autoCompactWindow;
  const at = Math.min(window, Number.isInteger(saved) && saved >= 100_000 ? saved : window === WINDOW_1M ? AUTO_COMPACT_1M : window);
  return {
    tokens: tokens ?? null, window, percent: tokens == null ? null : (tokens / window) * 100,
    auto: settings.autoCompactEnabled !== false && env.DISABLE_AUTO_COMPACT !== "1", reserve: window - at,
  };
}

/** 대화 기록 줄 → 폰 메시지(같은 응답의 조각은 하나로 모음) */
/** @param fillQueued 대기열 넣기(enqueue) 줄에 글이 없을 때 그 줄의 시각(ISO)으로 글을 찾아 주는 함수. 이 판 Claude Code 는 넣기 줄에
 *  글을 적지 않아(12-09 실제 기록) 연결부가 붙여 넣은 시각으로 짝짓는다. 찾지 못하면 빈 글(맥에서 직접 친 글) */
export function createConverter({ fillQueued } = {}) {
  const order = [];
  const byId = new Map();
  const calls = new Map();    // 도구 호출 id → {name, input}
  const results = new Map();  // 도구 호출 id → 결과 메시지
  const images = new Map();   // 도구 호출 id → 읽은 그림(base64)
  const tasks = new Map();    // 할 일(새 방식 TaskCreate·TaskUpdate): 번호 → {content, status, activeForm}
  let todoList = null;        // 할 일(예전 방식 TodoWrite) 마지막 목록
  let model = null;
  let usage = null;           // 마지막 응답이 쓴 입력 토큰(= 지금 컨텍스트에 든 양). 모르면 null(첫 응답 전, 압축 직후)
  const queue = [];           // Claude Code 가 받아 둔 글(작업 중에 들어온 것): 넣은 순서대로 {id, text}
  let queueSeq = 0;
  let taken = { n: 0, items: [] };   // ↑ 로 입력창에 되돌린 횟수와 마지막에 되돌린 글들(대기 글 취소가 확인에 씀)
  const STATUS = new Set(["pending", "in_progress", "completed"]);
  const put = (m) => {
    if (!byId.has(m.id)) order.push(m.id);
    byId.set(m.id, m);
    return m;
  };
  /** 내 글. 연결부가 넣은 맡긴 일 결과면 결과 카드로(글은 결과만, 이름·탭·끝남/멈춤은 delegated 에) */
  const putUser = (id, text, images) => {
    const d = images ? null : delegatedOf(text);
    return put(d ? { id, role: "user", text: d.text, images: 0, delegated: { name: d.name, window: d.window, ok: d.ok } } : { id, role: "user", text, images });
  };
  const add = (o) => {
    if (!o || o.isSidechain) return [];
    // 압축이 끝남: 앞부분이 요약으로 바뀌어 사용량이 달라졌다. 다음 응답이 올 때까지는 모름
    if (o.type === "system" && o.subtype === "compact_boundary") {
      usage = null;
      return [];
    }
    // 받아 둔 글: 넣기(enqueue)·차례가 돼 꺼내기(dequeue)·작업 중에 전달돼 빼기(remove)·모두 꺼내기(popAll)를 따라감
    if (o.type === "queue-operation") {
      const text = String(o.content ?? "");
      if (o.operation === "enqueue") queue.push({ id: `q${++queueSeq}`, text: text || (fillQueued?.(o.timestamp) ?? "") });
      else if (o.operation === "dequeue") queue.shift();
      else if (o.operation === "popAll") {
        // ↑ 한 번에 popAll 이 두 줄 찍힌다(12-09 실제 기록): 빈 대기열의 두 번째 줄로 되돌린 글을 지우지 않게
        taken = { n: taken.n + 1, items: queue.length ? queue.map((q) => ({ ...q })) : taken.items };
        queue.length = 0;
      }
      else if (o.operation === "remove") {
        const i = queue.findIndex((q) => q.text === text);
        if (i >= 0) queue.splice(i, 1);
      }
      return [];
    }
    // 작업 중에 보낸 글은 사용자 메시지가 아니라 첨부(queued_command)로 기록됨 → 내 말풍선으로.
    // 사람이 보낸 것만(작업 알림·다른 세션이 보낸 글도 같은 형태로 들어옴)
    if (o.type === "attachment") {
      const a = o.attachment;
      if (a?.type !== "queued_command" || a.origin?.kind !== "human") return [];
      const p = a.prompt;
      const t = cleanUserText(typeof p === "string" ? p : textOf(p));
      const imgs = Array.isArray(p) ? p.filter((b) => b?.type === "image").length : 0;
      return t || imgs ? [putUser(o.uuid, t, imgs)] : [];
    }
    if (o.type === "user") {
      const c = o.message?.content;
      if (o.isCompactSummary) return [put({ id: o.uuid, role: "summary", text: clip(textOf(c), 3000) })];
      if (o.isMeta) return [];
      // 내가 보낸 글이 아닌 것: 뒤에서 돌린 작업이 끝났다는 알림, 다른 세션·하위 에이전트가 보낸 글(peer). 내 말풍선으로 보이지 않게
      if (o.origin?.kind === "task-notification" || o.origin?.kind === "peer") return [];
      // 멈춤 표시는 내 말풍선이 아니라 앱의 '중단됨' 줄로: 끝 표시가 aborted 인 빈 답(pi 에서 멈출 때와 같은 모양, 사용자 보고 11-19).
      // interrupted 는 피드가 멈춤을 알아채는 데 씀
      const said = typeof c === "string" ? c : Array.isArray(c) && !c.some((b) => b?.type === "tool_result") ? c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n") : "";
      if (INTERRUPT_TEXT.test(cleanUserText(said))) return [put({ id: o.uuid, role: "assistant", blocks: [], stop: "aborted", error: null, interrupted: true })];
      const out = [];
      if (typeof c === "string") {
        const t = cleanUserText(c);
        if (t) out.push(putUser(o.uuid, t, 0));
        return out;
      }
      if (!Array.isArray(c)) return out;
      const t = cleanUserText(c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n"));
      const imgs = c.filter((b) => b?.type === "image").length;
      if (t || imgs) out.push(putUser(o.uuid, t, imgs));
      c.filter((b) => b?.type === "tool_result").forEach((b, i) => {
        const img = Array.isArray(b.content) ? b.content.find((x) => x?.type === "image" && x.source?.data) : null;
        if (img) images.set(b.tool_use_id, img.source.data);
        const call = calls.get(b.tool_use_id);
        // 할 일 만들기 결과의 번호('Task #3 created …')로 목록에 넣음
        if (call?.name === "TaskCreate" && !b.is_error) {
          const num = (textOf(b.content).match(/#(\d+)/) ?? [])[1] ?? String(tasks.size + 1);
          tasks.set(num, { content: String(call.input?.subject ?? ""), status: "pending", ...(call.input?.activeForm ? { activeForm: String(call.input.activeForm) } : {}) });
        }
        const r = put({
          id: `${o.uuid}:${i}`, role: "toolResult", toolCallId: b.tool_use_id, isError: !!b.is_error,
          output: clip(textOf(b.content), MAX_TOOL_OUTPUT),
          ...(call?.name === "AskUserQuestion" ? { answer: questionAnswer(textOf(b.content)) } : {}),
        });
        results.set(b.tool_use_id, { ...r, full: textOf(b.content) });
        out.push(r);
      });
      return out;
    }
    if (o.type === "assistant") {
      const m = o.message ?? {};
      // 모델이 답한 줄(오류 안내처럼 Claude Code 가 지어 넣은 줄은 뺌)에서 모델과 사용량을 따라간다.
      // 사용량은 이 응답에 들어간 입력 토큰: 새 입력 + 캐시에 쓴 것 + 캐시에서 읽은 것(출력은 빼고)
      if (m.model && m.model !== "<synthetic>") {
        model = m.model;
        const u = m.usage;
        if (u) usage = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      }
      const id = m.id || o.uuid;
      const prev = byId.get(id) ?? { id, role: "assistant", blocks: [], stop: null, error: null };
      const blocks = [...prev.blocks];
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type === "text") blocks.push({ type: "text", text: b.text ?? "" });
        else if (b?.type === "thinking" || b?.type === "redacted_thinking") {
          // 요즘 Claude Code 는 도구를 부르기 전에 쓴 설명 글을 한두 문장으로 줄여 '생각' 칸에 담아 남긴다
          // (그 줄의 thinkingDisplay 가 "updates". 진짜 생각은 내용 없이 서명만 옴). 맥 화면이 '… · summary'로 보여 주는 글이라,
          // 폰에서도 단계 속에 접지 않고 대화 글로 보인다(update 표시: 답변 복사·끝남 알림에는 넣지 않음)
          const said = o.thinkingDisplay === "updates" ? String(b.thinking ?? "").trim() : "";
          if (said) blocks.push({ type: "text", text: said, update: true });
          else blocks.push({ type: "thinking", ref: `${o.uuid}:${blocks.length}`, desc: (lines(b.thinking ?? "")[0] ?? "").replace(/[*#`>_]/g, "").slice(0, 80), _text: b.thinking ?? "" });
        } else if (b?.type === "tool_use") {
          calls.set(b.id, { name: b.name, input: b.input ?? {} });
          if (b.name === "TodoWrite" && Array.isArray(b.input?.todos)) {
            todoList = b.input.todos.map((t) => ({ content: String(t?.content ?? ""), status: STATUS.has(t?.status) ? t.status : "pending", ...(t?.activeForm ? { activeForm: String(t.activeForm) } : {}) }));
          }
          if (b.name === "TaskUpdate") {
            const t = tasks.get(String(b.input?.taskId ?? ""));
            if (t && b.input.status === "deleted") tasks.delete(String(b.input.taskId));
            else if (t) {
              if (STATUS.has(b.input.status)) t.status = b.input.status;
              if (b.input.subject) t.content = String(b.input.subject);
              if (b.input.activeForm) t.activeForm = String(b.input.activeForm);
            }
          }
          blocks.push({
            type: "tool", id: b.id, name: TOOL_NAMES[b.name] ?? b.name,
            summary: summarizeTool(b.name, b.input), desc: describeTool(b.name, b.input),
            image: b.name === "Read" && /\.(png|jpe?g|gif|webp|heic)$/i.test(String(b.input?.file_path ?? "")),
          });
        }
      }
      const stop = m.stop_reason === "tool_use" ? "toolUse" : m.stop_reason ? "stop" : prev.stop;
      const error = o.isApiErrorMessage ? textOf(m.content) : prev.error;
      // Cloudflare 가 막은 403 을 Claude Code 는 'Please run /login' 으로 보여 준다. 로그인 문제가 아니라는 안내를 붙임
      // (다시 로그인하다 다른 계정으로 승인되면 이 맥의 다른 탭까지 그 계정으로 바뀐다: 2026-11-13 개인 탭이 회사 계정으로 돈 일)
      if (o.isApiErrorMessage && CLOUDFLARE_BLOCK.test(error ?? "") && !blocks.some((b) => b.text === CLOUDFLARE_NOTE)) blocks.push({ type: "text", text: CLOUDFLARE_NOTE });
      return [put({ ...prev, blocks, stop, error })];
    }
    return [];
  };
  /** 폰에 보낼 모양(생각 본문은 상세 요청 때만) */
  const publicMsg = (m) => (m.role === "assistant" ? { ...m, blocks: m.blocks.map(({ _text, ...b }) => b) } : m);
  const lastAssistant = () => {
    for (let i = order.length - 1; i >= 0; i--) {
      const m = byId.get(order[i]);
      if (m.role === "assistant") return m;
      if (m.role === "user") return null;
    }
    return null;
  };
  return {
    add: (o) => add(o).map(publicMsg),
    messages: () => order.map((id) => publicMsg(byId.get(id))),
    model: () => model,
    usage: () => usage,
    /** 받아 둔 글 가운데 사람이 보낸 것(작업 알림은 빼고): 앱의 대기 말풍선으로 보임. 작업 중에 들어온 글은 다음 단계에서 전달됨 */
    queue: () => queue.map((q) => ({ id: q.id, text: cleanUserText(q.text), kind: "steer" })).filter((q) => q.text),
    /** 받아 둔 글 그대로(다듬지 않음, 번호 포함). 대기 글 취소가 고르고 나머지를 다시 넣는 데 씀 */
    queueRaw: () => queue.map((q) => ({ ...q })),
    /** ↑ 로 입력창에 되돌린 횟수와 그때 되돌린 글들 */
    taken: () => taken,
    /** 작업이 끝나면 남은 것은 버림(꺼낸 기록이 빠져도 대기 표시가 남지 않게) */
    clearQueue: () => { queue.length = 0; },
    /** 할 일 목록(새 방식이 있으면 그것, 없으면 예전 방식) */
    todos: () => (tasks.size ? [...tasks.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([, t]) => ({ ...t })) : (todoList ?? [])),
    image: (id) => images.get(id),
    lastAssistant,
    /** 마지막 답의 글(도구를 부르기 전의 진행 설명은 빼고): 작업이 끝났을 때 알림·백그라운드 보고에 씀 */
    lastAnswerText: () => (lastAssistant()?.blocks ?? []).filter((b) => b.type === "text" && !b.update).map((b) => b.text).join("\n"),
    /** 마지막 사람 글 뒤의 답(없으면 null): 번호와, API 오류였으면 그 글(한도 오류 등) */
    lastAnswerId: () => lastAssistant()?.id ?? null,
    lastAnswerError: () => lastAssistant()?.error ?? null,
    /** 마지막 사람 글(계정 전환 때 입력창에 되돌아온 글인지 견줌) */
    lastPrompt: () => {
      for (let i = order.length - 1; i >= 0; i--) {
        const m = byId.get(order[i]);
        if (m.role === "user") return m.text ?? "";
      }
      return "";
    },
    /** 단계 상세(pi 피드와 같은 모양) */
    detail: (o) => {
      if (o.kind === "thinking") {
        for (const m of byId.values()) for (const b of m.blocks ?? []) if (b.type === "thinking" && b.ref === o.ref)
          return { kind: "thinking", text: b._text ? clip(b._text, BIG) : tr("(Claude Code 가 생각 내용을 남기지 않았어요)", "(Claude Code didn't keep the thinking)") };
        return { kind: "thinking", error: tr("생각 내용을 찾지 못했어요", "Thinking not found") };
      }
      const call = calls.get(o.id);
      if (!call) return { kind: "other", error: tr("도구 기록을 찾지 못했어요", "Tool record not found") };
      const res = results.get(o.id);
      const output = res ? clip(res.full, BIG) : "";
      const isError = !!res?.isError, done = !!res, a = call.input;
      switch (call.name) {
        case "Bash": return { kind: "bash", command: clip(String(a.command ?? ""), BIG), output, isError, done };
        case "Edit": return { kind: "edit", path: String(a.file_path ?? ""), isError, output, done, edits: [{ old: clip(String(a.old_string ?? ""), 10_000), new: clip(String(a.new_string ?? ""), 10_000) }] };
        case "MultiEdit": return { kind: "edit", path: String(a.file_path ?? ""), isError, output, done, edits: (a.edits ?? []).slice(0, 30).map((e) => ({ old: clip(String(e?.old_string ?? ""), 10_000), new: clip(String(e?.new_string ?? ""), 10_000) })) };
        case "Write": return { kind: "write", path: String(a.file_path ?? ""), content: clip(String(a.content ?? ""), BIG), isError, output, done };
        case "Read": return { kind: "read", path: String(a.file_path ?? ""), output, isError, done };
        default: {
          let args = "";
          try {
            args = clip(JSON.stringify(a, null, 2), BIG);
          } catch {
            /* 표시 못 하면 빈 값 */
          }
          return { kind: "other", title: call.name, args, output, isError, done };
        }
      }
    },
  };
}

// ───────────────────────── 피드 프로그램 ─────────────────────────

function tmux(...args) {
  if (((args[0] === "send-keys" && !args.includes("-X")) || args[0] === "paste-buffer") && args.includes("-t")) leaveMode(args[args.indexOf("-t") + 1]);
  try {
    return execFileSync(TMUX, args, { encoding: "utf8", timeout: 3000, stdio: ["pipe", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** 칸이 보기·복사 모드면 닫는다. 그 모드에서는 보낸 키가 모드에 먹혀 Claude Code 에 닿지 않는다(11-25 쓰던 탭: 다른 탭의
 *  tmux run-shell 실패 글이 보기 모드로 덮은 사이 폰에서 질문에 답한 키와 Enter 20여 번이 모두 사라지고, 질문 카드만 지워져
 *  방향키뿐인 화면 카드가 떴다). 맥에서 스크롤하던 복사 모드도 폰에서 보낸 것이 앞선다 */
function leaveMode(target) {
  if (!target || target.startsWith("-")) return;
  try {
    if (execFileSync(TMUX, ["display", "-p", "-t", target, "#{pane_in_mode}"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim() !== "1") return;
    execFileSync(TMUX, ["send-keys", "-t", target, "-X", "cancel"], { timeout: 3000, stdio: "ignore" });
  } catch {
    /* 칸이 없음 등: 원래 명령이 알아서 실패 */
  }
}

function readSettings() {
  try {
    return JSON.parse(readFileSync(`${HOME}/.claude/settings.json`, "utf8"));
  } catch {
    return {};
  }
}

// 맥의 /model 화면과 같은 선택지: 앱의 모델 메뉴가 이 목록을 그대로 보인다(pi 탭은 pi 가 아는 모델 목록).
// id 는 '/model <id>' 로 들어간다. 맥 화면의 선택지가 바뀌면 여기만 고치면 된다(앱은 받은 대로 그림)
export const MODEL_CHOICES = [
  { id: "default", name: tr("기본(추천)", "Default (recommended)") },
  { id: "opus", name: "Opus" },
  { id: "fable", name: "Fable" },
  { id: "sonnet", name: "Sonnet" },
  { id: "haiku", name: "Haiku" },
];
/** 한도 오류 글 → 모델 전용 한도면 { family: 'Fable', reset: '4pm' }, 아니면 null.
 *  5시간·주간처럼 모든 모델에 걸리는 한도('hit your limit')는 모델을 바꿔도 소용없어 뺀다 */
export function modelLimit(error) {
  const m = String(error ?? "").match(/hit your (\w+) limit(?:\s*·\s*resets\s+([^(\n]+))?/i);
  if (!m || !MODEL_CHOICES.some((c) => c.id !== "default" && c.id === m[1].toLowerCase())) return null;
  return { family: m[1], reset: (m[2] ?? "").trim() };
}
/** Claude Code 가 적는 풀리는 때('4pm', '4:30am', 'Nov 23 at 4pm') → 그 시각(초). 날짜가 없으면 from 뒤로 가장 가까운 그 시각.
 *  모르는 모양은 null. 공유 사용량 파일에 정확한 값이 없을 때만 쓴다(limitResetAt) */
export function resetFromText(t, from = Date.now()) {
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const m = String(t ?? "").trim().match(/^(?:([A-Za-z]{3})\w*\s+(\d{1,2})\s+at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (!m) return null;
  const h = (Number(m[3]) % 12) + (m[5].toLowerCase() === "pm" ? 12 : 0), min = Number(m[4] ?? 0);
  const base = new Date(from);
  let d;
  if (m[1] && MON[m[1].toLowerCase()]) {
    d = new Date(base.getFullYear(), MON[m[1].toLowerCase()] - 1, Number(m[2]), h, min);
    if (d.getTime() < from - 86_400_000) d.setFullYear(d.getFullYear() + 1);   // 해를 넘김
  } else {
    d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, min);
    if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  }
  return Math.floor(d.getTime() / 1000);
}
/** 초 → '11월 23일(월) 오후 4시'(이 맥의 시간대). 폰 글이 영어면 'Nov 23 (Mon) 4 PM' */
export function resetText(sec) {
  const d = new Date(sec * 1000);
  const h = d.getHours(), m = d.getMinutes();
  if (LANG === "en") {
    const mon = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getMonth()];
    const day = "Sun Mon Tue Wed Thu Fri Sat".split(" ")[d.getDay()];
    return `${mon} ${d.getDate()} (${day}) ${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
  }
  return `${d.getMonth() + 1}월 ${d.getDate()}일(${"일월화수목금토"[d.getDay()]}) ${h < 12 ? "오전" : "오후"} ${h % 12 === 0 ? 12 : h % 12}시${m ? ` ${m}분` : ""}`;
}
/** 생각 깊이(Claude Code effort). 모델 고르기 목록의 ←/→ 차례와 같음 */
export const EFFORT_CHOICES = [
  { id: "low", name: tr("낮음", "Low"), description: tr("빠르고 가볍게", "Fast and light") },
  { id: "medium", name: tr("보통", "Medium"), description: tr("보통", "Balanced") },
  { id: "high", name: tr("높음", "High"), description: tr("깊게", "Deeper") },
  { id: "xhigh", name: tr("아주 높음", "Extra high"), description: tr("더 깊게", "Even deeper") },
  { id: "max", name: tr("최대", "Max"), description: tr("가장 깊게", "Deepest") },
];
export const effortLabel = (c) => `${c.name} (${c.id})`;
/** 모델 한도에 걸려 멈췄을 때 폰 카드(사용자 요청 11-22 '이 상황에서 모델을 선택할 수 있는 화면', '정확한 날짜와 시간', '생각 깊이도 같이'):
 *  질문 1 모델(한도에 걸린 모델을 뺀 모델들과 기다리기), 질문 2 생각 깊이.
 *  ctx: waiting('저절로 이어 감' 대기 중), resetAt(풀리는 때, 초), account(지금 계정), otherAccount·otherResetAt(바꿀 만한 계정도 같은 한도면
 *  그 계정과 풀리는 때), effort(지금 깊이) */
export const LIMIT_WAIT_LABEL = tr("기다리기", "Wait");
export function limitCard(lim, { waiting = false, resetAt = null, account = "", otherAccount = "", otherResetAt = null, effort = "" } = {}) {
  const who = LABEL[account] ?? "";
  const when = resetAt ? resetText(resetAt) : "";
  const other = who && otherResetAt && LABEL[otherAccount] ? tr(` ${LABEL[otherAccount]} 계정도 ${lim.family} 한도라 ${resetText(otherResetAt)}에 풀려요.`, ` The ${LABEL[otherAccount]} account is also at its ${lim.family} limit, which resets ${resetText(otherResetAt)}.`) : "";
  const head = tr(`${lim.family} 한도에 걸려 멈췄어요.${when ? ` ${who ? `${who} 계정은 ` : ""}${when}에 풀려요.` : ""}${other}`, `Stopped at the ${lim.family} limit.${when ? ` ${who ? `The ${who} account's limit` : "It"} resets ${when}.` : ""}${other}`);
  const models = MODEL_CHOICES.filter((c) => c.id !== "default" && c.id !== lim.family.toLowerCase())
    .map((c) => ({ label: c.name, description: tr("이 모델로 바꾸고 멈춘 요청을 이어서 해요(이 세션만)", "Switch to this model and continue the stopped request (this session only)") }));
  models.push({ label: LIMIT_WAIT_LABEL, description: waiting ? tr(`맥이 한도가 풀리면${when ? `(${when})` : ""} 저절로 이어 해요`, `The Mac continues on its own when the limit resets${when ? ` (${when})` : ""}`) : tr("그대로 둬요", "Leave it as is") });
  const efforts = EFFORT_CHOICES.map((c) => ({ label: effortLabel(c), description: c.id === effort ? tr(`${c.description} · 지금 이 탭`, `${c.description} · this tab now`) : c.description }));
  const items = [
    { question: tr(`${head} 다른 모델로 바꿔 이어 할까요?`, `${head} Switch to another model and continue?`), options: models, multiSelect: false },
    { question: tr("생각 깊이는요? ('기다리기'를 골랐으면 쓰지 않아요)", "Thinking effort? (Not used if you chose Wait)"), options: efforts, multiSelect: false },
  ];
  return { question: [tr(`질문 2개 · ${lim.family} 한도`, `2 questions · ${lim.family} limit`), `1. ${head}`, tr("2. 생각 깊이", "2. Thinking effort")].join("\n"), items };
}
/** 계정 사용량(전체 한도)이 95%를 넘었거나 한도에 걸려 멈췄을 때 그대로 쓸지·바꿀지 묻는 폰 카드(사용자 결정 11-24).
 *  첫 선택지는 그대로(멈춤이면 기다리기), 둘째는 다른 계정으로 바꾸기. otherIsBase: 바꿀 계정이 돌아올 곳(고른 계정·폴더 기본) */
export function accountCard({ cur, other, util = 0, reset = null, otherUtil = 0, limitHit = false, otherIsBase = false }) {
  const N = (a) => LABEL[a] ?? a;
  const pct = (u) => `${Math.round(u * 100)}%`;
  const head = limitHit
    ? tr(`${N(cur)} 계정이 사용 한도에 걸려 멈췄어요.${reset ? ` ${resetText(reset)}에 풀려요.` : ""}`, `The ${N(cur)} account hit its usage limit and stopped.${reset ? ` It resets ${resetText(reset)}.` : ""}`)
    : tr(`${N(cur)} 계정 사용량이 ${pct(util)}예요(전체 한도${reset ? ` · ${resetText(reset)} 초기화` : ""}). 하던 일을 멈췄어요.`, `The ${N(cur)} account is at ${pct(util)} (overall limit${reset ? ` · resets ${resetText(reset)}` : ""}). Work is paused.`);
  const keep = limitHit
    ? { label: tr("기다리기", "Wait"), description: tr("그대로 둬요. 한도가 풀린 뒤 이어 가요", "Leave it. Continue after the limit resets") }
    : { label: tr(`${N(cur)} 계정 그대로`, `Keep the ${N(cur)} account`), description: tr("멈춘 일을 이어 해요. 한도가 꽉 차 멈추면 다시 물어요", "Continue the paused work. If it stops at the full limit, you're asked again") };
  const back = otherIsBase ? tr(" 원래 계정으로 돌아가요.", " Goes back to the original account.") : tr(` ${N(cur)} 계정 한도가 풀리면 저절로 돌아와요.`, ` Comes back on its own when the ${N(cur)} account's limit resets.`);
  const go = { label: tr(`${N(other)} 계정으로 바꾸기`, `Switch to the ${N(other)} account`), description: tr(`${N(other)} 계정은 ${pct(otherUtil)} 썼어요. 인수인계 문서를 받고 새로 켜서 이어 가요.${back}`, `The ${N(other)} account has used ${pct(otherUtil)}. Gets a handoff note, restarts and continues.${back}`) };
  return { question: tr(`${head} 어떻게 할까요?`, `${head} What should it do?`), options: [keep, go] };
}
/** 모델 고르기 목록의 깊이 줄('● High effort ←/→ to adjust') → EFFORT_CHOICES 의 차례. 줄이 없으면 -1 */
export function pickerEffort(screen) {
  const line = String(screen ?? "").split("\n").find((l) => /effort\b.*to adjust/i.test(l)) ?? "";
  const m = line.match(/(\S+)\s+effort\b/i);
  return m ? EFFORT_CHOICES.findIndex((c) => c.id === m[1].toLowerCase()) : -1;
}
const EFFORT = { off: "low", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" };
const COMMANDS = [
  { name: "compact", description: tr("대화를 요약해 컨텍스트 줄이기", "Summarize the conversation to reduce context") },
  { name: "clear", description: tr("새 대화(컨텍스트 비우기)", "New conversation (clear context)") },
  { name: "model", description: tr("모델 바꾸기", "Change model") },
  { name: "effort", description: tr("생각 깊이 바꾸기", "Change thinking effort") },
  { name: "context", description: tr("컨텍스트 사용량 보기", "Show context usage") },
  { name: "usage", description: tr("사용량 보기", "Show usage") },
  { name: "review", description: tr("코드 리뷰", "Code review") },
  { name: "security-review", description: tr("보안 리뷰(지금 브랜치의 바뀐 코드)", "Security review (changes on the current branch)") },
  { name: "bgtab", description: tr("새 탭에서 백그라운드로 실행: /bgtab <할 일>", "Run in the background in a new tab: /bgtab <task>") },
].map((c) => ({ ...c, source: "claude" }));

/** 같은 칸의 예전 연결부를 끄고 끝날 때까지(최대 3초) 기다림. 그래도 남으면 SIGKILL(onKill 로 알림). 훅이 바쁜 연결부에 못 붙어 새로 띄우면
 *  둘이 같이 돌며 소켓을 빼앗긴 쪽이 '작업 중'에 갇힌 채 탭 상태를 덮어씀(사용자 보고 11-12) */
export function stopOtherFeeds(pane, onKill = () => {}) {
  let pids = [];
  try {
    // -a: 이 프로세스를 띄운 쪽(부모·조부모)도 찾는다. 새 판으로 자리를 넘길 때는 옛 연결부가 새 연결부를 띄우므로,
    // 기본값(조상은 뺌)으로는 옛 연결부를 찾지 못해 둘이 같이 돌았다
    pids = execFileSync("pgrep", ["-a", "-f", `claude-feed\\.mjs ${pane}$`], { encoding: "utf8", timeout: 3000 })
      .split("\n").map(Number).filter((p) => p && p !== process.pid);
  } catch {
    return 0;   // 없음
  }
  for (const p of pids) {
    try {
      process.kill(p, "SIGTERM");
    } catch {
      /* 이미 끝남 */
    }
  }
  const wait = new Int32Array(new SharedArrayBuffer(4));
  const alive = (p) => {
    try {
      process.kill(p, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 30 && pids.some(alive); i++) Atomics.wait(wait, 0, 0, 100);
  // 3초 뒤에도 남았으면 굳은 연결부(이벤트 루프가 멈춰 SIGTERM 처리기가 돌지 못함, 12-10 lsof 에 1시간 넘게 멈춤) → SIGKILL.
  // 그냥 두면 둘이 같이 돌다 굳은 쪽이 풀릴 때 탭 상태를 덮어쓴다
  const left = pids.filter(alive);
  for (const p of left) {
    try {
      process.kill(p, "SIGKILL");
      onKill(p);
    } catch {
      /* 그새 끝남 */
    }
  }
  for (let i = 0; i < 10 && left.some(alive); i++) Atomics.wait(wait, 0, 0, 100);
  return pids.length;
}

/** 오래 걸릴 수 있는 바깥 명령(lsof·pgrep·ps)을 이벤트 루프를 막지 않고 부르는 함수를 만든다: run(cmd, args, opts) → 출력 글, 모르면 null.
 *  12-10: 아이폰 연결 드라이브(Xcode 의 CoreDevice DeviceFS)가 멈추자 lsof 가 끊을 수 없는 대기(U 상태)에 빠졌다. execFileSync 는 시간이 지나
 *  신호를 보내도 그 프로세스가 끝나기를 기다려 연결부 전체가 1시간 넘게 멈췄다(끝난 탭이 '작업 중'으로 남고, 15초 뒤 바로잡기도 돌지 못함).
 *  ms 가 지나면 기다리지 않고 null 을 돌려준다. 안 끝난 프로세스에는 SIGKILL 만 보내 두고(U 상태는 그래도 안 죽음), 그것이 남아 있는 동안
 *  같은 명령은 새로 부르지 않는다(멈춘 드라이브에 lsof 가 쌓이지 않게). 같은 명령 줄이 도는 중이면 그 결과를 같이 기다린다.
 *  lsof -b(막힐 수 있는 stat 을 피함)는 +D·파일 이름과 함께 쓰면 오류로 끝나 못 쓴다(12-10 확인). exec 는 시험용(가짜 프로세스) */
export function slowRunner({ ms, log = () => {}, exec = execFile }) {
  const left = new Map();   // 명령 이름 → 시간이 지나도 안 끝난 프로세스 수
  const flying = new Map();
  return (cmd, args, opts = {}) => {
    if (left.get(cmd)) return Promise.resolve(null);
    const key = [cmd, ...args].join("\0");
    if (flying.has(key)) return flying.get(key);
    let done = null;
    const p = new Promise((res) => (done = res));
    let timer = null;
    const end = (out) => {
      if (!timer) return;   // 이미 끝냄(시간이 지난 뒤 늦게 끝난 경우)
      clearTimeout(timer);
      timer = null;
      if (flying.get(key) === p) flying.delete(key);
      done(out);
    };
    let child;
    try {
      // lsof·pgrep 은 찾은 것이 없으면 1 로 끝남 → 오류여도 나온 글은 씀
      child = exec(cmd, args, { encoding: "utf8", maxBuffer: 16 << 20, ...opts }, (err, out) => end(String(out ?? "")));
    } catch {
      return Promise.resolve(null);
    }
    timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        left.set(cmd, (left.get(cmd) ?? 0) + 1);
        child.once("exit", () => left.set(cmd, Math.max(0, (left.get(cmd) ?? 1) - 1)));
        try {
          child.kill("SIGKILL");
        } catch {
          /* 이미 끝남 */
        }
        log(`바깥 명령이 ${ms / 1000}초 안에 끝나지 않아 기다리지 않음(끝날 때까지 다시 부르지 않음): ${cmd} ${args.join(" ").slice(0, 160)} (pid ${child.pid})`);
      }
      end(null);
    }, ms);
    flying.set(key, p);
    return p;
  };
}

export function runFeed(pane) {
  const dir = `${HOME}/.cache/pi-remote/feed`;
  const sockPath = `${dir}/${pane.replace(/\W/g, "")}.sock`;
  const revPath = `${dir}/${pane.replace(/\W/g, "")}.rev`;
  // 살아 있음 표시: 이 연결부 pid 를 적고 5초마다 다시 씀. 훅은 붙었는데 답이 없을 때 이것이 오래됐으면 굳은 것으로 보고 끈 뒤 새로 띄운다(12-10)
  const alivePath = `${dir}/${pane.replace(/\W/g, "")}.alive`;
  /** 끝날 때 이 칸의 판·살아 있음 표시를 지움 */
  const dropRev = () => {
    for (const f of [revPath, alivePath]) {
      try {
        unlinkSync(f);
      } catch {
        /* 이미 없음 */
      }
    }
  };
  const killedOld = [];   // SIGTERM 에 꺼지지 않아 SIGKILL 로 끈 예전 연결부(아래 logHook 이 생긴 뒤 기록)
  stopOtherFeeds(pane, (p) => killedOld.push(p));
  let transcript = null;
  let offset = 0;
  let rest = "";
  // 연결부가 붙여 넣은 글(최근 2분): 대기열 넣기 줄에 글이 없어(12-09) 붙여 넣은 시각(Enter)과 그 줄의 시각이 3초 안이면 그 글로 본다.
  // 맥에서 직접 친 글은 짝이 없어 빈 글로 남는다(앱에 보이지 않고, 대기 글 취소는 그때 그만둔다)
  const pasted = [];
  const fillQueued = (ts) => {
    const now = Date.now();
    while (pasted.length && now - pasted[0].at > 120_000) pasted.shift();
    const t = Date.parse(ts ?? "");
    const i = Number.isFinite(t) ? pasted.findIndex((p) => Math.abs(t - p.at) < 3000) : -1;
    return i < 0 ? "" : pasted.splice(i, 1)[0].text;
  };
  let conv = createConverter({ fillQueued });
  let working = false;
  let workSince = null;
  let lastAskNotify = 0;
  const clients = new Set();
  const approvals = new Map();   // 승인 창: id → 폰 카드 항목
  const questions = new Map();   // 질문 창: id → {item, qs}
  let screenAsk = null;          // 훅 없이 묻는 맥 화면 창(피드백 초안 종료 안내 등) → 폰 질문 카드 하나: {id, sig, item, press}
  let limitAsk = null;           // 모델 전용 한도(예: Fable)에 걸려 멈춤 → 다른 모델로 이어 갈지 묻는 폰 카드: {id, errId, lim, item}
  let loginAsk = null;           // 로그인이 풀려 멈춤 → 다시 로그인할지 묻는 폰 카드: {id, errId, token, item}
  let accountAsk = null;         // 계정 사용량 95% 넘음·한도 멈춤 → 그대로 쓸지·바꿀지 묻는 폰 카드(accountCard)
  let exitAsk = null;            // 계정 전환의 /exit 에 '끄면 멈추는 작업' 창이 뜸 → 멈추고 바꿀지 묻는 폰 카드(exitWorkCard, 12-01)
  let parkAsk = null;            // 대화가 뒤 작업으로 넘어감 → 탭으로 되돌릴지 묻는 폰 카드(parkedCard, 12-02): {id, sid, job, item}
  let parkedJob = "";            // 지금 이 탭 대화가 넘어가 있는 뒤 작업 번호(없으면 ""). 그동안 온 알림 훅으로 보라가 되지 않게
  // 지금 열린 승인·질문 카드의 맥 창을 화면에서 본 적이 있는지. 훅은 창을 그리기 전에 와서, 맥이 바쁘면 창이 몇 초 늦게 그려진다.
  // 본 뒤에 사라져야 '맥에서 닫힘'으로 카드를 지운다(11-27 사용자 보고: 부하가 클 때 질문 4개 창이 폰 카드로 뜨지 않음)
  let dialogSeen = false;
  let lastCardAt = 0;            // 승인·질문 카드가 닫힌 때(그 답으로 맥 창의 키를 누르는 동안 화면 창으로 잘못 보지 않게)
  let todosSent = "[]";

  const write = (sock, o) => {
    try {
      sock.write(`${JSON.stringify(o)}\n`);
    } catch {
      /* 끊긴 연결 */
    }
  };
  const broadcast = (o) => {
    for (const c of clients) write(c, o);
  };
  /** 폰에 떠 있어야 할 질문 카드(고르는 질문·화면 창·계정·한도·로그인·끄기·뒤 작업). 처음 대화와 카드 다시 보내기가 함께 씀 */
  const cardQuestions = () => [...[...questions.values()].map((q) => q.item), ...(screenAsk ? [screenAsk.item] : []), ...(accountAsk?.item ? [accountAsk.item] : []),
    ...(limitAsk ? [limitAsk.item] : []), ...(loginAsk ? [loginAsk.item] : []), ...(exitAsk ? [exitAsk.item] : []), ...(parkAsk ? [parkAsk.item] : [])];
  /** 열린 카드를 다시 보냄(sock 을 주면 그 연결에만). 보낸 카드 수를 돌려줌. 앱은 같은 번호의 카드를 한 번만 그리므로 잃은 카드만 되살아난다
   *  (12-08 사용자 보고: 아티팩트 지우기 확인 창이 맥에 21분 떠 있었는데 폰에는 카드가 없었다. 앱은 탭을 옮길 때 카드를 지우고 그 탭의
   *  처음 대화로 다시 받는데, 그것이 오지 않는 길이 있다. 연결부는 카드가 떠 있다고 여겨 화면 창 카드도 띄우지 않았다) */
  const resendCards = (sock = null) => {
    const send = (o) => (sock ? write(sock, o) : broadcast(o));
    const qs = cardQuestions();
    for (const item of approvals.values()) send({ t: "approval", item });
    for (const question of qs) send({ t: "question", question });
    return approvals.size + qs.length;
  };
  /** 폰 할 일 칸: 일하는 중이거나 남은 일이 있을 때만 */
  const visibleTodos = () => {
    const t = conv.todos();
    return t.length && (working || t.some((x) => x.status !== "completed")) ? t : [];
  };
  const pushTodos = () => {
    const t = visibleTodos();
    const j = JSON.stringify(t);
    if (j !== todosSent) {
      todosSent = j;
      broadcast({ t: "todos", todos: t });
    }
  };
  let queueSent = "[]";
  /** 받아 둔 글(쉬는 중에는 없음) */
  const queueNow = () => (working ? conv.queue() : []);
  /** 받아 둔 글이 바뀌었으면 앱에 알림 → 앱이 먼저 띄운 말풍선이 대기 표시로 넘어가고, 탭을 바꾸면 그 탭 것만 보임 */
  const pushQueue = () => {
    const q = queueNow();
    const j = JSON.stringify(q);
    if (j === queueSent) return;
    queueSent = j;
    broadcast({ t: "queue", items: q });
  };
  // 컨텍스트 사용량(앱 위쪽의 고리): 응답이 적히거나 압축되면 바뀐다. 모델·사용량이 달라졌을 때만 다시 계산해 보낸다
  // (설정에서 자동 압축 창을 바꾼 것은 다음 응답 때 반영). 환경 변수는 Claude Code 에서 물려받은 것과 설정 파일의 env 를 함께 본다
  let contextKey = "";
  const contextNow = () => {
    contextKey = `${conv.model()}:${conv.usage()}`;
    const s = readSettings();
    return contextInfo(conv.model(), conv.usage(), s, { ...s.env, ...process.env });
  };
  const pushContext = () => {
    if (`${conv.model()}:${conv.usage()}` !== contextKey) broadcast({ t: "context", context: contextNow() });
  };
  // 압축하는 중(앱 대화 아래의 '대화를 압축하는 중'): 맥 화면에 압축 진행 줄이 보이는 동안. 화면이 기준이라 /compact 와 자동 압축을
  // 같은 식으로 알고, 맥 화면과 앱이 어긋나지 않는다. 화면 타이머(아래 권한 모드 읽기)가 2초마다 보고, 보이면 바로 켠다(시작한 때는 그 줄의 경과 시간으로 셈).
  // 끄는 것은 압축이 끝났다는 기록 줄을 읽었을 때 바로, 또는 진행 줄이 두 번 연속 안 보일 때(취소·실패하면 기록에 남는 것이 없다. 한 번은 화면을 다시 그리는 틈일 수 있음).
  // 한 시간쯤 쉰 뒤에 하는 압축은 직접 보지 못했다(같은 줄일 것으로 봄): 오래 걸린 압축인데 진행 줄을 못 봤으면 훅 기록에 남으니 그것으로 안다
  let compactSince = 0;   // 압축을 시작한 때(ms). 0 이면 압축하는 중이 아님
  let compactGone = 0;
  const setCompacting = (since, why = "") => {
    if (!since === !compactSince) return;
    compactSince = since;
    compactGone = 0;
    broadcast({ t: "compacting", value: !!since, since: since || null });
    logHook(since ? "압축하는 중(맥 화면에 압축 진행 줄)" : `압축하는 중 끝(${why})`);
  };
  const noteCompacting = (scr) => {
    const sec = compactingFor(scr);
    if (sec !== null) {
      compactGone = 0;
      if (!compactSince) setCompacting(Date.now() - sec * 1000);
    } else if (compactSince && ++compactGone >= 2) setCompacting(0, "진행 줄이 사라짐");
  };
  const snapshot = () => {
    const msgs = conv.messages();
    const q = queueNow();
    queueSent = JSON.stringify(q);
    return {
      t: "snapshot", v: FEED_VERSION, agent: "claude", messages: msgs.slice(-MAX_MESSAGES), truncated: Math.max(0, msgs.length - MAX_MESSAGES),
      working, queue: q, canSend: true, notice: null, context: contextNow(), compacting: !!compactSince, since: working ? workSince : null,
      approvals: [...approvals.values()], questions: cardQuestions(), todos: visibleTodos(), planMode: permMode === "plan", compactSince: compactSince || null,
      permMode, modelChoices: MODEL_CHOICES, rev: CODE_REV,
      unqueue: true,   // 대기 말풍선에 '취소'를 보여도 됨(앱은 이것이 있는 탭에만 보임)
    };
  };

  // 탭 상태 점(tmux-tab-status 와 같은 값)과 폰 칩용 모델·생각 깊이
  const setStatus = (v) => tmux("set-option", "-w", "-t", pane, "@pi_status", v);
  const viewing = () => /^1[1-9]/.test(tmux("display", "-p", "-t", pane, "#{window_active}#{session_attached}") ?? "");
  // 칩에 보일 모델·생각 깊이를 창 옵션에 적는다. 실제 값은 브리지가 맥 화면의 상태 줄에서 읽어 이 옵션을 고쳐 적는다
  // (세션에서 바꾼 생각 깊이·모델별 값 포함, server/status-line.mjs). 그래서 여기서는 대화 기록의 모델과,
  // 생각 깊이가 아직 비어 있을 때만 설정 파일의 기본값을 적는다(예전에는 늘 기본값을 적어 맥 화면과 달랐음)
  const updateChips = () => {
    const m = conv.model();
    if (m) tmux("set-option", "-w", "-t", pane, "@ai_model", prettyModel(m));
    if (!(tmux("show-options", "-w", "-v", "-t", pane, "@ai_thinking") ?? "").trim()) {
      const d = readSettings().effortLevel;
      if (d) tmux("set-option", "-w", "-t", pane, "@ai_thinking", String(d));
    }
  };
  /** 앱에서 생각 깊이를 바꿈: 맥 화면에 반영되기 전에 칩부터 바꿔 둠 */
  const setThinkingChip = (level) => tmux("set-option", "-w", "-t", pane, "@ai_thinking", String(level));

  /** 폰 알림(브리지 알림 소켓) */
  const notifyPhone = (kind, title, body, extra = {}) => {
    const out = tmux("display", "-p", "-t", pane, "#{session_name}:::#{window_index}");
    if (!out) return;
    const [session, idx] = out.split(":::");
    const path = `${HOME}/.cache/pi-remote/notify-${session}.sock`;
    if (!existsSync(path)) return;
    const c = createConnection(path);
    c.on("error", () => {});
    c.end(`${JSON.stringify({ kind, title, body: cut(String(body ?? ""), 200), window: Number(idx), ...extra })}\n`);
  };

  // ── 뒤에서 도는 작업(Claude Code 의 백그라운드 셸·하위 에이전트·감시) 목록: 대화 기록으로 시작·끝·멈춤을 따라간다 ──
  // 앱 서랍의 '백그라운드 작업 N'을 누르면 이 목록(이름·걸린 시간·셸의 최근 출력)을 보이고 끌 수 있다(11-14 사용자 요청)
  const bgJobs = new Map();     // 작업 번호 → { id, kind: shell|agent|monitor, title, output, startedAt }
  const bgStarting = new Map(); // 도구 호출 번호 → { kind, title } (시작 결과를 기다림)
  const bgStopping = new Map(); // 멈춤 도구(TaskStop 등) 호출 번호 → 작업 번호
  const bashCalls = new Map();  // 보통(앞에서 도는) 명령 호출 번호 → 이름. 오래 걸려 저절로·Ctrl+B 로 뒤로 넘어가면 결과에 작업 번호가 옴
  // 하위 에이전트의 기록 파일(뒤에서 도는 에이전트의 출력 파일 = 그 에이전트 기록): 에이전트가 띄운 백그라운드 셸·감시도 따라감.
  // 에이전트가 끝나도 그 셸은 남을 수 있어(11-24 쓰던 탭: '자기 백그라운드 일을 기다리며 멈춤') 기록 파일은 계속 읽는다
  const agentLogs = new Map();  // 에이전트 번호 → { path, offset, rest, title }
  // Claude Code 가 감시를 끝내며 보내는 이벤트 글: [Monitor expired after 30m with 1 event delivered. …](시간 제한), [Monitor timed out …],
  // [Monitor stopped — too much output …]. 끝 상태(<status>)가 없는 알림으로 온다(2.1.326 실행 파일과 실제 기록에서 확인, 11-18)
  const MONITOR_ENDED = /<event>\s*\[Monitor (expired after|timed out|stopped)\b/;
  /** 기록 한 줄로 작업 시작·끝을 따라감. sub: 하위 에이전트 기록이면 그 에이전트 이름(그 기록의 줄은 모두 sidechain) */
  const trackJobs = (o, sub = "") => {
    if (o.isSidechain && !sub) return;
    const c = o.message?.content;
    if (o.type === "assistant" && Array.isArray(c)) {
      for (const b of c) {
        if (b?.type !== "tool_use") continue;
        const inp = b.input ?? {};
        const desc = String(inp.description ?? "").trim();
        const named = (t) => (sub ? tr(`${t} · 에이전트 '${sub}'`, `${t} · agent '${sub}'`) : t);
        if (b.name === "Bash" && inp.run_in_background) bgStarting.set(b.id, { kind: "shell", title: named(desc || lines(inp.command)[0] || tr("셸", "shell")) });
        else if (b.name === "Bash") bashCalls.set(b.id, named(desc || lines(inp.command)[0] || tr("셸", "shell")));
        else if (b.name === "Agent" || b.name === "Task") {
          // 하위 에이전트는 이제 부를 때 run_in_background 를 적지 않고 늘 뒤에서 돈다(2.1.32x, 11-16 확인). 뒤에서 도는지는 결과의 isAsync 로 가림.
          // 생각 깊이를 정할 때 쓸 것도 적어 둠: 종류·부를 때 적은 깊이·이 호출을 만든 시킨 쪽 모델·정의를 찾을 폴더
          bgStarting.set(b.id, { kind: "agent", bg: !!inp.run_in_background, title: desc || String(inp.subagent_type ?? tr("에이전트", "agent")),
            type: String(inp.subagent_type ?? "") || "general-purpose", effort: inp.effort, parentModel: o.message?.model || conv.model(), cwd: o.cwd });
        }
        else if (b.name === "Monitor") bgStarting.set(b.id, { kind: "monitor", title: named(desc || tr("감시", "monitor")) });
        else if (/^(TaskStop|KillShell|KillBash)$/.test(b.name)) bgStopping.set(b.id, String(inp.task_id ?? inp.shell_id ?? inp.bash_id ?? ""));
      }
    }
    if (o.type === "user" && Array.isArray(c)) {
      for (const b of c) {
        if (b?.type !== "tool_result") continue;
        const r = o.toolUseResult ?? {};
        // 보통 명령이 오래 걸려 저절로(또는 Ctrl+B 로) 뒤로 넘어가면 결과에 작업 번호가 옴('moved to the background (ID: …)')
        const fg = bashCalls.get(b.tool_use_id);
        bashCalls.delete(b.tool_use_id);
        const s = bgStarting.get(b.tool_use_id) ?? (fg !== undefined && (r.backgroundTaskId || /moved to the background \(ID: \w+\)/.test(textOf(b.content))) ? { kind: "shell", title: fg } : null);
        if (s) {
          bgStarting.delete(b.tool_use_id);
          const text = textOf(b.content);
          const id = String(r.backgroundTaskId ?? r.agentId ?? r.taskId ?? text.match(/(?:with ID:|\(ID:) (\w+)/)?.[1] ?? "");
          const output = String(r.outputFile ?? text.match(/Output is being written to: (\S+?\.output)/)?.[1] ?? "");
          // 끝까지 기다린 하위 에이전트(뒤에서 돌지 않은 호출)는 넣지 않음. 모델은 결과의 resolvedModel(실제로 답한 모델과 같음, 11-16 확인).
          // 뒤에서 돌리기로 불렀어도 결과에 완료(completed)가 오면 끝까지 기다린 것이고 끝 알림이 오지 않는다(12-09 사용자 보고: 끝난 에이전트가 '2시간째'로 남음)
          const inBackground = s.kind !== "agent" || (r.status !== "completed" && (s.bg || r.isAsync === true));
          if (id && !b.is_error && inBackground) {
            const startedAt = Date.parse(o.timestamp ?? "") || Date.now();
            // 감시의 시간 제한(결과의 timeoutMs. 계속 도는 감시는 0): 그때가 지나면 Claude Code 가 감시를 끝낸다
            bgJobs.set(id, { id, ...s, output, startedAt, ...(s.kind === "agent" ? { model: String(r.resolvedModel ?? "") } : {}),
              ...(s.kind === "monitor" && Number(r.timeoutMs) > 0 ? { expiresAt: startedAt + Number(r.timeoutMs) } : {}) });
            if (s.kind === "agent" && output && !agentLogs.has(id)) agentLogs.set(id, { path: output, offset: 0, rest: "", title: s.title });
          }
        }
        const stop = bgStopping.get(b.tool_use_id);
        if (stop !== undefined) {
          bgStopping.delete(b.tool_use_id);
          // '그런 작업이 없다'는 오류도 이미 끝났다는 뜻이라 뺀다(12-09 사용자 보고: 앱의 '종료'를 눌러도 남음)
          if (!b.is_error || /No task found/.test(textOf(b.content))) bgJobs.delete(String(r.task_id ?? stop));
        }
      }
    }
    // 끝 알림(<task-notification> … <task-id>X</task-id> … <status>completed</status>): 대기열 줄·사람 줄·첨부 줄 어디에 적히든.
    // 감시는 이벤트마다 알림이 올 수 있어, 끝 상태가 적힌 알림만 끝으로 본다. 다만 시간 제한이 지났거나 출력이 너무 많아 Claude Code 가
    // 감시를 끝낼 때는 끝 상태 없이 이벤트 알림 하나만 온다(MONITOR_ENDED): 그 글로 시작하는 이벤트도 끝으로 본다
    const note = o.type === "queue-operation" ? o.content
      : o.type === "user" && o.origin?.kind === "task-notification" ? textOf(c)
      : o.type === "attachment" && o.attachment?.type === "queued_command" ? o.attachment.prompt : null;
    if (typeof note === "string" && note.includes("<task-notification>")) {
      for (const m of note.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
        const id = m[1].match(/<task-id>([^<]+)<\/task-id>/)?.[1];
        const status = m[1].match(/<status>([^<]+)<\/status>/)?.[1] ?? "";
        const ended = status ? !/^(running|in_progress|event)$/i.test(status) : MONITOR_ENDED.test(m[1]);
        if (id && ended) bgJobs.delete(id);
      }
    }
  };
  let lastConvAt = 0;   // 대화 기록에 새 내용이 들어온 때(훅이 빠져도 일하는 중인 것을 알 수 있게, 바로잡기가 씀)
  let lastStopAt = 0;   // 마지막 끝 훅(또는 Esc 멈춤)을 받은 때. 그 전에 생긴 기록 줄로는 작업 중을 다시 켜지 않음
  /** 차례가 이어지는 중이라는 기록인지: 도구 호출·생각 조각(끝 표시가 '끝'이 아님), 도구 결과, 사람이 보낸 글(슬래시 명령은 뺌). 멈춤 표시(aborted)는 아님 */
  const inProgress = (m) =>
    m.role === "toolResult" ||
    (m.role === "assistant" && m.stop !== "stop" && m.stop !== "aborted" && !m.error) ||
    (m.role === "user" && Boolean(m.text || m.images) && !/^\//.test(m.text ?? ""));
  const readNew = (initial) => {
    if (!transcript) return;
    let size;
    try {
      size = statSync(transcript).size;
    } catch {
      return;
    }
    if (size < offset) { offset = 0; rest = ""; conv = createConverter({ fillQueued }); initial = true; }   // 파일이 새로 쓰임
    if (size === offset) return;
    const { from, skip } = readStart(size, offset);
    const fd = openSync(transcript, "r");
    const buf = Buffer.alloc(size - from);
    try {
      readSync(fd, buf, 0, buf.length, from);
    } finally {
      closeSync(fd);
    }
    offset = size;
    const text = (skip ? "" : rest) + buf.toString("utf8");
    const parts = text.split("\n");
    rest = parts.pop() ?? "";
    if (skip) parts.shift();   // 건너뛴 자리의 첫 줄은 중간부터라 버림
    const changed = [];
    let fresh = false;   // 마지막 끝 훅 뒤에 생긴, 차례가 이어지는 중이라는 기록
    const asks = [];   // 마지막 끝 훅 뒤에 적힌 질문 호출(AskUserQuestion). 훅이 빠져도 폰 카드·푸시를 띄우게
    let compacted = 0;   // 압축이 끝났다는 줄을 읽음(그 압축에 걸린 시간 ms, 모르면 1)
    for (const l of parts) {
      if (!l.trim()) continue;
      try {
        const o = JSON.parse(l);
        const ms = conv.add(o);
        changed.push(...ms);
        trackJobs(o);
        if (o.type === "system" && o.subtype === "compact_boundary" && !o.isSidechain) compacted = Number(o.compactMetadata?.durationMs) || 1;
        if (o.type === "assistant" && !o.isSidechain && Date.parse(o.timestamp ?? "") > lastStopAt) {
          for (const b of Array.isArray(o.message?.content) ? o.message.content : []) if (b?.type === "tool_use" && b.name === "AskUserQuestion") asks.push(b);
        }
        // 뒤에서 돌던 작업이 끝났다는 알림(task-notification)은 대화에 보이지 않지만 새 차례를 시작함
        const notice = o.type === "user" && o.origin?.kind === "task-notification" && !o.isSidechain;
        if (Date.parse(o.timestamp ?? "") > lastStopAt && (notice || ms.some(inProgress))) fresh = true;
      } catch {
        /* 깨진 줄 무시 */
      }
    }
    if (changed.length && !initial) lastConvAt = Date.now();
    const interrupted = !initial && changed.some((m) => m.interrupted);
    // 훅이 빠져도 대화가 이어지면 작업 중으로(11-14: 한 탭에서 끝 훅이 21번 중 17번 연결부에 닿지 않았고, 시작 훅도 빠져 처음부터 표시가 안 켜졌다)
    if (fresh && !initial && !interrupted && !working) {
      working = true;
      workSince = workSince || Date.now();
      broadcast({ t: "working", value: true, since: workSince });
      setStatus("working");
      logHook("대화 기록이 이어져 작업 중으로(시작 훅을 받지 못함)");
    }
    // 질문 카드: 답(도구 결과)이 적히면 닫고, 새 질문 호출이 적히면 연다(11-14 사용자 보고 '왜 푸시로 물어보지 않나': 질문 훅이 연결부에 닿지 않았다)
    const answered = new Set(changed.filter((m) => m.role === "toolResult").map((m) => m.toolCallId));
    if (!initial) {
      for (const id of answered) questionDone(`cc-q-${id}`);
      for (const b of asks) {
        if (answered.has(b.id) || questions.has(`cc-q-${b.id}`)) continue;
        openQuestion({ tool_use_id: b.id, tool_input: b.input });
        if (questions.has(`cc-q-${b.id}`)) logHook("대화 기록에서 질문을 보고 폰에 카드·알림(질문 훅을 받지 못함)");
      }
    } else {
      // 연결부가 새로 떴을 때 맥에 질문 창이 떠 있으면 답이 없는 마지막 질문을 폰 카드로(옛 질문은 열지 않음)
      const open = asks.filter((b) => !answered.has(b.id)).pop();
      if (open && ESC_CANCEL.test(tmux("capture-pane", "-p", "-t", pane) ?? "")) {
        openQuestion({ tool_use_id: open.id, tool_input: open.input });
        if (questions.has(`cc-q-${open.id}`)) logHook("새로 뜰 때 맥에 떠 있던 질문을 폰에 카드·알림");
      }
    }
    if (initial) broadcast(snapshot());
    else {
      pushQueue();   // 대기 표시부터 고침: 전달된 글이 대기 표시와 말풍선으로 겹쳐 보이지 않게
      for (const m of changed) broadcast({ t: "upsert", message: m });
    }
    if (changed.some((m) => m.role === "assistant")) updateChips();
    if (changed.length) pushTodos();
    pushContext();
    // 처음 읽을 때의 옛 압축 줄로는 끄지 않음(지금 압축하는 중인지는 화면이 알려 줌)
    if (compacted && !initial) {
      // 오래 걸린 압축인데 화면에서 압축 진행 줄을 보지 못했으면 적어 둔다(진행 줄의 모양이 바뀌어 못 알아보는 것인지 나중에 알 수 있게)
      if (!compactSince && compacted >= 10_000) logHook(`압축이 끝났는데 화면에서 압축 진행 줄을 보지 못함(${Math.round(compacted / 1000)}초 걸림)`);
      setCompacting(0, "기록의 압축 줄");
    }
    // Esc 로 멈춤(승인 거부·질문 취소 포함): 작업 끝 훅이 안 올 수 있어 기록의 '[Request interrupted by user' 로 끝냄
    if (interrupted) {
      if (working) broadcast({ t: "working", value: false });
      working = false;
      workSince = null;
      lastStopAt = Date.now();
      clearCards();
      setStatus(viewing() ? "" : "yourturn");   // 사용자가 멈추면 작업 끝 훅이 안 옴 → 보라·주황이 남지 않게
    }
  };
  const load = (path) => {
    if (!path || path === transcript) return;
    transcript = path;
    offset = 0;
    rest = "";
    conv = createConverter({ fillQueued });
    readNew(true);
    updateChips();
  };

  /** 맥 Claude Code 입력창에 붙여 넣고 Enter */
  const paste = (text) => {
    const name = `pr-claude-${process.pid}`;
    try {
      execFileSync(TMUX, ["load-buffer", "-b", name, "-"], { input: text, timeout: 3000 });
      tmux("paste-buffer", "-p", "-d", "-b", name, "-t", pane);
      setTimeout(() => tmux("send-keys", "-t", pane, "Enter"), 150);
      pasted.push({ text, at: Date.now() + 150 });   // 작업 중이면 대기열에 들어가 넣기 줄과 짝지어짐(fillQueued)
      return true;
    } catch {
      return false;
    }
  };

  // ── 승인·질문 카드: 맥 Claude Code 창과 같은 일을 폰 카드로. 폰에서 답하면 맥 창의 키를 대신 누름 ──
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  /** 키를 차례로 누름: {key} 는 tmux 키 이름, {text} 는 글자 그대로.
   *  맥 창이 아직 다 뜨기 전에 누르면 키가 사라지므로, 화면에 창이 보일 때까지(최대 5초) 기다린 뒤 누름 */
  const pressKeys = async (seq) => {
    for (let i = 0; i < 33 && !ESC_CANCEL.test(tmux("capture-pane", "-p", "-t", pane) ?? ""); i++) await sleepMs(150);
    await sleepMs(150);
    for (const k of seq) {
      if (k.text !== undefined) tmux("send-keys", "-t", pane, "-l", k.text);
      else tmux("send-keys", "-t", pane, k.key);
      await sleepMs(k.wait ?? 400);
    }
  };
  const approvalDone = (id) => {
    if (!approvals.delete(id)) return;
    lastCardAt = Date.now();
    broadcast({ t: "approval-done", id });
  };
  // 맥은 질문 창을 한 번에 하나씩 띄운다(한 응답에서 질문 도구를 여러 번 부르면 차례로). 폰 카드도 하나씩: 앞 카드가 열려 있으면 뒤 질문은
  // 기다렸다가 앞 카드가 닫히면 연다. 두 카드가 함께 보이면 뒤 카드의 답이 맥에 떠 있는 앞 질문 창에 들어갔다(11-15 실제 Claude Code 로 확인)
  const questionWaiting = [];   // 열기를 기다리는 질문 호출(훅 이벤트 모양: tool_use_id·tool_input)
  const questionDone = (id) => {
    const wi = questionWaiting.findIndex((w) => `cc-q-${w.tool_use_id}` === id);
    if (wi >= 0) questionWaiting.splice(wi, 1);   // 기다리던 질문이 맥에서 먼저 끝났으면 열지 않음
    if (questions.delete(id)) {
      lastCardAt = Date.now();
      broadcast({ t: "question-done", id });
    }
    // 앞 질문이 끝나면 다음 질문 카드(방금 답했으니 알림은 보내지 않음)
    while (!questions.size && questionWaiting.length) openQuestion(questionWaiting.shift(), { quiet: true });
  };
  /** 맥 창이 닫혔으면(맥에서 먼저 답함·작업 끝) 남은 카드 지우기 */
  const clearCards = () => {
    questionWaiting.length = 0;
    limitAskDone();
    for (const id of [...approvals.keys()]) approvalDone(id);
    for (const id of [...questions.keys()]) questionDone(id);
  };
  // ── 권한 모드: 입력창 아래 줄('⏵⏵ auto mode on' 등)을 읽고, 폰에서 고르면 Shift+Tab 으로 돌려 맞춤 ──
  const readMode = () => shownMode(tmux("capture-pane", "-p", "-t", pane) ?? "");   // 확인 창 등으로 모드 줄이 안 보이면 null
  let permMode = readMode() ?? "auto";
  const noteMode = (m) => {
    if (!m || m === permMode) return;
    permMode = m;
    broadcast({ t: "permmode", mode: m });
    broadcast({ t: "planmode", on: m === "plan" });
  };
  setInterval(() => {
    const scr = tmux("capture-pane", "-p", "-t", pane) ?? "";
    noteMode(shownMode(scr));
    noteCompacting(scr);
  }, 2000);
  let modeBusy = false;
  const setMode = async (target, sock) => {
    if (modeBusy) return;
    modeBusy = true;
    try {
      for (let i = 0; i < 6; i++) {
        const cur = readMode();
        if (!cur) return void write(sock, { t: "notice", text: tr("맥 Claude Code 에 확인 창이 떠 있어 모드를 바꾸지 못했어요", "A prompt is open in Claude Code on the Mac, so the mode wasn't changed") });
        noteMode(cur);
        if (cur === target) return;
        tmux("send-keys", "-t", pane, "BTab");
        for (let t = 0; t < 10 && readMode() === cur; t++) await sleepMs(150);
      }
      write(sock, { t: "notice", text: tr("이 Claude Code 에서는 그 모드로 바꿀 수 없어요", "This Claude Code can't switch to that mode") });
    } finally {
      modeBusy = false;
      noteMode(readMode());
    }
  };

  let dialogGone = 0;
  setInterval(() => {
    if (!approvals.size && !questions.size) return void (dialogGone = 0);
    const scr = tmux("capture-pane", "-p", "-t", pane);
    if (scr == null) return;   // 화면을 못 읽음(맥이 바빠 tmux 가 늦음): 사라졌다고 세지 않음
    if (ESC_CANCEL.test(scr)) {
      dialogSeen = true;
      dialogGone = 0;
      return;
    }
    // 아직 한 번도 못 본 창은 그려지기 전이다(사라진 것이 아님). 맥에서 먼저 답하면 도구 끝 훅·대화 기록의 답으로 닫힌다
    if (!dialogSeen) return;
    if (++dialogGone >= 2) {
      dialogGone = 0;
      dialogSeen = false;
      clearCards();
      // 맥 창이 닫혔는데 점이 보라(답을 기다림)로 남아 있으면 지금 상태로
      if (tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(working ? "working" : viewing() ? "" : "yourturn");
    }
  }, 1500);

  // ── 훅 없이 묻는 맥 화면 창 → 폰 질문 카드(11-15 사용자 보고 '이런 것도 나에게 물어봐야': /exit 뒤 피드백 초안 창이 맥에서 기다렸다) ──
  // 같은 창이 두 번 연속(약 3초) 보이면 카드를 열고, 두 번 연속 안 보이면 닫는다. 승인·질문 카드가 있거나 막 닫혔으면
  // (그 답으로 맥 창의 키를 누르는 중) 보지 않는다. 일하는 중의 'cancel' 창은 대개 승인·질문 창이라 훅이 카드를 열 때까지
  // 6초쯤 기다리고, 그래도 카드가 없을 때만(훅이 빠졌거나 사용량 한도 창처럼 훅 없이 뜬 창) 연다.
  // 폰에서 고르면 그 키를 맥에서 누르고, '취소'는 카드만 닫는다(Esc 가 '초안 버리고 종료'처럼 되돌릴 수 없는 창도 있어서).
  // 취소로 닫은 창은 사라질 때까지 다시 띄우지 않는다. 알림은 창이 이어서 떠 있는 한 흐름(종료 안내 → 목록 → 검토처럼 바뀌기만 함)에
  // 처음 한 번만 보내고, 창이 사라졌다(두 번 연속 안 보임) 다시 뜨면 새로 보낸다
  let pickerBusy = false;       // 연결부가 모델 고르기 창을 다루는 중(이 세션만 바꾸기): 그 창을 폰 카드로 띄우지 않음
  let pendingSet = null;        // 그동안 들어온 앱 메뉴 요청({sock, want}, 겹쳐 오면 합침). 그 일이 끝나면 이어서 처리
  let dlgSeen = null;
  let dlgMiss = 0;
  let dlgOther = 0;             // 카드로 띄운 창과 다른 창으로 연속 읽힌 횟수(폭이 바뀌어 다시 그리는 도중의 한 장면에 카드를 닫지 않게, 12-09)
  let dlgDismissed = null;
  let dlgGone = 0;              // 창이 연속으로 안 보인 횟수
  let dlgTicks = 0;             // 같은 창을 연속으로 본 횟수
  let flowNotified = false;     // 이번 흐름에서 알림을 보냈는지
  const screenAskDone = () => {
    if (!screenAsk) return;
    broadcast({ t: "question-done", id: screenAsk.id });
    screenAsk = null;
    if (!approvals.size && !questions.size && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(working ? "working" : viewing() ? "" : "yourturn");
  };
  const limitAskDone = () => {
    if (!limitAsk) return;
    broadcast({ t: "question-done", id: limitAsk.id });
    limitAsk = null;
    if (!approvals.size && !questions.size && !screenAsk && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(working ? "working" : viewing() ? "" : "yourturn");
  };
  const loginAskDone = () => {
    if (!loginAsk) return;
    broadcast({ t: "question-done", id: loginAsk.id });
    loginAsk = null;
    if (!approvals.size && !questions.size && !screenAsk && !limitAsk && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(working ? "working" : viewing() ? "" : "yourturn");
  };
  const openScreenAsk = (d, { now = false } = {}) => {
    if (/^Login\b/i.test(d.title)) loginAskDone();   // 로그인 창이 떴으면(폰 카드로 고른 것이든 맥에서 친 것이든) 그 창 카드로 이어 감
    const quiet = now || flowNotified;
    const card = dialogCard(d);
    const id = `cc-s-${Date.now()}`;
    screenAsk = { id, sig: d.sig, title: d.title, lines: d.lines, url: d.url, press: card.press, input: !!d.input,
      item: { id, question: card.question, options: card.options, multiSelect: false, since: Date.now(), kind: card.kind ?? "select", ...(card.placeholder ? { placeholder: card.placeholder } : {}) } };
    broadcast({ t: "question", question: screenAsk.item });
    setStatus("asking");
    logHook(`맥 화면 창을 폰 카드로${now ? "(폰 글이 막혀 바로)" : ""}${quiet ? "(알림 없이)" : ""}: ${d.title}`);
    if (quiet) return;
    flowNotified = true;
    askNotify("prompt", tr("Claude Code 가 물어봐요", "Claude Code is asking"), card.title);
  };
  /** 폰에서 보낸 글·메뉴가 맥의 확인 창에 막힘: 폰에 그 창의 카드가 꼭 있게 한다. 열린 카드가 있으면 그 연결에 다시 보내고(앱이 잃었을 수 있음),
   *  하나도 없으면 화면의 창을 기다리지 않고 바로 카드로(폰을 보고 있으니 알림은 없이. 취소로 닫았던 창도 다시). 막힘 알림 글은 부른 쪽이 보낸다.
   *  카드에 답한 지 4초 안이면 새로 띄우지 않음(그 답의 키로 곧 닫힐 창: 화면 창 감시와 같은 기준) */
  const ensureCard = (sock) => {
    if (resendCards(sock) || switching || pickerBusy || Date.now() - lastCardAt < 4000) return;
    const d = screenDialog(tmux("capture-pane", "-p", "-t", pane) ?? "");
    if (!d) return;
    dlgDismissed = null;
    openScreenAsk(d, { now: true });
  };
  // 열린 카드를 15초마다 다시 보냄(resendCards: 앱이 잃은 카드만 되살아남). 시험은 PI_REMOTE_CARD_RESEND_SEC 로 줄임
  setInterval(() => {
    if (clients.size && !switching) resendCards();
  }, Number(process.env.PI_REMOTE_CARD_RESEND_SEC ?? 15) * 1000);
  const answerScreenAsk = (o) => {
    const a = screenAsk;
    if (!a) return;
    if (o.cancel === true) {
      dlgDismissed = a.sig;
      return void screenAskDone();
    }
    // 글 넣는 칸이 있는 창(로그인 코드 등): 폰 입력창에 쓴 글을 맥 칸에 넣고 Enter. 기록에는 글을 남기지 않고 글자 수만
    const text = a.input && typeof o.other === "string" ? o.other.trim() : "";
    if (text) {
      screenAskDone();
      dlgSeen = null;
      if (!sameScreenDialog(a, tmux("capture-pane", "-p", "-t", pane) ?? "")) {
        broadcast({ t: "notice", text: tr("맥 화면이 그사이 바뀌어 넣지 않았어요", "The Mac screen changed in the meantime, so nothing was entered") });
        return;
      }
      logHook(`폰에서 맥 화면 창의 칸에 글을 넣음(${text.length}자)`);
      void (async () => {
        tmux("send-keys", "-t", pane, "-l", text);
        await sleepMs(150);
        tmux("send-keys", "-t", pane, "Enter");
      })();
      return;
    }
    const label = String((Array.isArray(o.answers) ? o.answers[0] : "") ?? "");
    let k = a.press.get(label);
    screenAskDone();
    if (!k) return;
    dlgSeen = null;
    // 누르기 직전에 그 창이 아직 떠 있는지(맥에서 먼저 답해 다른 창이 됐으면 그 창에 엉뚱한 키가 들어감).
    // 체크·커서만 바뀌었거나 잘려 그려진 같은 창이면 누른다. 번호 없는 목록(↑/↓ + Enter)은 지금 커서에서 다시 센다(잘려서 못 세면 누르지 않음)
    const scr = tmux("capture-pane", "-p", "-t", pane) ?? "";
    if (sameScreenDialog(a, scr) && Array.isArray(k)) {
      const d = dialogCut(scr) ? null : screenDialog(scr);
      k = d ? dialogCard(d).press.get(label) : null;
    }
    if (!k || !sameScreenDialog(a, scr)) {
      broadcast({ t: "notice", text: tr("맥 화면이 그사이 바뀌어 누르지 않았어요", "The Mac screen changed in the meantime, so nothing was pressed") });
      return;
    }
    const seq = Array.isArray(k) ? k : [k];   // 번호 없는 목록은 ↑/↓ 몇 번 + Enter
    logHook(`폰에서 맥 화면 창에 답: ${seq.map((x) => x.text ?? x.key).join(" ")}`);
    void (async () => {
      for (const [i, x] of seq.entries()) {
        if (i) await sleepMs(120);
        if (x.text !== undefined) tmux("send-keys", "-t", pane, "-l", x.text);
        else tmux("send-keys", "-t", pane, x.key);
      }
    })();
  };
  /** 같은 창인데 체크·커서가 바뀜: 카드를 닫지 않고 글·선택지만 바꿔 그림(question-update, 예전 앱은 모르는 알림이라 그대로 둠).
   *  누를 키는 합친다(앱이 아직 앞 글의 선택지로 답해도 번호 키는 같음. 번호 없는 목록은 답할 때 지금 커서로 다시 셈) */
  const refreshScreenAsk = (d) => {
    const a = screenAsk;
    const card = dialogCard(d);
    a.sig = d.sig;
    a.lines = [...new Set([...a.lines, ...d.lines])];
    for (const [l, k] of card.press) a.press.set(l, k);
    if (a.item.question === card.question && JSON.stringify(a.item.options) === JSON.stringify(card.options)) return;
    a.item = { ...a.item, question: card.question, options: card.options };
    broadcast({ t: "question-update", question: a.item });
  };
  setInterval(() => {
    if (switching) return;
    const busy = pickerBusy || approvals.size > 0 || questions.size > 0 || !!limitAsk || !!accountAsk || Date.now() - lastCardAt < 4000;
    const scr = busy ? "" : (tmux("capture-pane", "-p", "-t", pane) ?? "");
    // 카드로 띄운 창이 아직 떠 있으면(체크·커서가 바뀌었거나 잘려 그려짐) 닫지 않는다
    if (!busy && screenAsk && sameScreenDialog(screenAsk, scr)) {
      dlgMiss = 0;
      dlgGone = 0;
      dlgOther = 0;
      // 숫자 키 체크는 커서 줄·서명을 바꾸지 않으니 카드 글로 견줌(바뀐 게 없으면 refreshScreenAsk 가 그냥 돌아감)
      const d = dialogCut(scr) ? null : screenDialog(scr);
      if (d && !d.clipped && d.title === screenAsk.title) refreshScreenAsk(d);
      return;
    }
    const d = busy ? null : screenDialog(scr);
    // 카드로 띄운 창을 잘려서 못 읽어도 맨 아래에 창 안내(esc to cancel)가 남아 있으면 닫지 않음(12-10 끄기 창: 닫으면 폰 터미널이 커져
    // 창이 다시 온전히 보이고 또 카드를 띄우는 되풀이). 누르기 전에는 같은 창인지 다시 보므로 다른 창에 옛 키가 들어가지 않는다
    if (!d && !busy && screenAsk && dialogOpen(scr)) {
      dlgMiss = 0;
      return;
    }
    if (!d) {
      if (!busy) {
        dlgDismissed = null;
        if (++dlgGone >= 2) flowNotified = false;
      }
      dlgSeen = null;
      if (!screenAsk) dlgMiss = 0;
      else if (busy || ++dlgMiss >= 2) {
        logHook(`맥 화면 창이 ${busy ? "다른 카드로 바뀌어" : "안 보여"} 카드를 닫음: ${screenAsk.title}`);
        screenAskDone();
      }
      return;
    }
    dlgMiss = 0;
    dlgGone = 0;
    if (screenAsk && screenAsk.sig !== d.sig) {   // 다른 창으로 바뀜: 두 번 연속이면 앞 카드를 닫고 새 창은 다음에
      if (++dlgOther < 2) return;
      dlgOther = 0;
      logHook(`맥 화면 창이 다른 창(${d.title})으로 바뀌어 카드를 닫음: ${screenAsk.title}`);
      screenAskDone();
    }
    if (screenAsk || dlgDismissed === d.sig) return;
    if (dlgSeen !== d.sig) {
      dlgSeen = d.sig;
      dlgTicks = 1;
      return;
    }
    const slow = working && d.guide.some((g) => /^cancel$/i.test(g.action));
    if (++dlgTicks < (slow ? 4 : 2)) return;
    openScreenAsk(d);
  }, 1500);

  /** 승인 창 → 폰 승인 카드 */
  const openApproval = (ev) => {
    const name = String(ev.tool_name ?? "");
    const inp = ev.tool_input ?? {};
    let detail;
    if (name === "Bash") detail = String(inp.command ?? "");
    else if (name === "Write") detail = `${inp.file_path ?? ""}\n\n${String(inp.content ?? "")}`;
    else if (name === "Edit") detail = `${inp.file_path ?? ""}\n\n- ${String(inp.old_string ?? "")}\n+ ${String(inp.new_string ?? "")}`;
    else {
      try {
        detail = JSON.stringify(inp, null, 2);
      } catch {
        detail = "";
      }
    }
    const id = `cc-a-${Date.now()}`;
    const item = {
      id, kind: "danger", label: `Claude Code · ${describeTool(name, inp)}`, to: "", detail: clip(detail, 20_000), since: Date.now(),
      source: "approval", ...(name === "Bash" && inp.description ? { purpose: String(inp.description) } : {}),
    };
    for (const old of [...approvals.keys()]) approvalDone(old);   // 맥 창은 한 번에 하나
    screenAskDone();   // 같은 창을 화면에서 먼저 보고 연 카드가 있으면 승인 카드로 바꿈
    approvals.set(id, item);
    dialogSeen = false;
    broadcast({ t: "approval", item });
    setStatus("asking");
    askNotify("approval", tr("승인이 필요합니다", "Approval needed"), `${describeTool(name, inp)}\n${summarizeTool(name, inp)}`);
  };

  /** 묻는 알림(질문·승인·Claude Code 의 '입력이 필요함'): 같은 탭에서 5초 안에는 한 번만. 한 응답에서 카드가 연달아 열려도 알림은 하나
   *  (카드는 모두 열리므로 폰을 열면 다 보인다. 11-15 사용자 보고 '질문이 두세 개면 알림도 두세 개') */
  const askNotify = (kind, title, body) => {
    if (Date.now() - lastAskNotify < 5000) return;
    lastAskNotify = Date.now();
    notifyPhone(kind, title, body);
  };

  /** 고르는 질문(AskUserQuestion) → 폰 질문 카드 */
  const openQuestion = (ev, { quiet = false } = {}) => {
    const qs = (Array.isArray(ev.tool_input?.questions) ? ev.tool_input.questions : [])
      .map((q) => ({
        question: String(q?.question ?? ""),
        options: (Array.isArray(q?.options) ? q.options : []).map((o) => ({ label: String(o?.label ?? ""), description: String(o?.description ?? "") })),
        multiSelect: !!q?.multiSelect,
        ...((Array.isArray(q?.options) ? q.options : []).some((o) => o?.preview) && !q?.multiSelect ? { preview: true } : {}),   // 맥 창의 키가 다름(answerKeys)
      }))
      .filter((q) => q.question.trim() && q.options.length);
    if (!qs.length) return;
    const id = `cc-q-${ev.tool_use_id ?? Date.now()}`;
    if (questions.has(id)) return;   // 훅과 대화 기록이 둘 다 알려 와도 카드·푸시는 한 번
    if (questions.size) {   // 앞 질문 카드가 열려 있으면 기다림(맥도 차례로 띄움)
      if (!questionWaiting.some((w) => w.tool_use_id === ev.tool_use_id)) questionWaiting.push(ev);
      return;
    }
    const first = (t) => lines(t)[0] ?? t;
    const item = qs.length > 1
      ? { id, question: [tr(`질문 ${qs.length}개`, `${qs.length} questions`), ...qs.map((q, i) => `${i + 1}. ${first(q.question)}`)].join("\n"), options: [], multiSelect: false, items: qs, since: Date.now() }
      : { id, question: qs[0].question, options: qs[0].options, multiSelect: qs[0].multiSelect, since: Date.now() };
    screenAskDone();
    questions.set(id, { item, qs });
    dialogSeen = false;
    broadcast({ t: "question", question: item });
    setStatus("asking");
    if (!quiet) askNotify("choice", tr("선택이 필요해요", "A choice is needed"), qs.length > 1 ? tr(`질문 ${qs.length}개 · ${first(qs[0].question)}`, `${qs.length} questions · ${first(qs[0].question)}`) : first(qs[0].question));
  };

  // 같은 훅이 두 군데(전역 설정·플러그인 등)에 걸려 같은 이벤트가 두 번 오면 한 번만
  const seenHooks = new Map();
  // 받은 훅 기록(원인 찾기용, 칸마다 최근 300줄): 날짜 시각 이벤트 도구 대화번호앞 출처
  const hookLog = `${dir}/${pane.replace(/\W/g, "")}.hooks.log`;
  let hookLogLines = 0;
  const logHook = (line) => {
    try {
      const d = new Date();
      appendFileSync(hookLog, `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${d.toLocaleTimeString("en-GB")} ${line}\n`);
      if (++hookLogLines % 50 === 0) {
        const ls = readFileSync(hookLog, "utf8").split("\n").filter(Boolean);
        if (ls.length > 400) writeFileSync(hookLog, `${ls.slice(-300).join("\n")}\n`);
      }
    } catch {
      /* 기록 실패는 무시 */
    }
  };
  noteCompacting(tmux("capture-pane", "-p", "-t", pane) ?? "");   // 압축하는 도중에 뜬 연결부도 처음부터 알게(기록을 남기므로 logHook 뒤에서)
  let lastHookAt = 0;
  const onHook = (ev) => {
    lastActivity = Date.now();
    lastHookAt = Date.now();
    logHook(`${ev?.hook_event_name ?? "?"} ${ev?.tool_name ?? ""} ${String(ev?.session_id ?? "").slice(0, 8)} ${ev?.source ?? ev?.trigger ?? ev?.notification_type ?? ""}${ev?.agent_id ? ` 에이전트=${ev.agent_type || String(ev.agent_id).slice(0, 6)}` : ""} 작업중=${working}`);
    const key = `${ev?.hook_event_name}|${ev?.tool_use_id ?? ""}|${JSON.stringify(ev?.tool_input ?? ev?.prompt ?? ev?.message ?? "")}`;
    const now = Date.now();
    for (const [k, at] of seenHooks) if (now - at > 1500) seenHooks.delete(k);
    if (seenHooks.has(key)) return;
    seenHooks.set(key, now);
    if (ev?.transcript_path) load(ev.transcript_path);
    const name = ev?.hook_event_name;
    // 하위·백그라운드 에이전트의 도구 훅(agent_id 가 있음)은 본 세션의 작업이 아님 → 작업 중·탭 점을 바꾸지 않음
    // (사용자 보고 11-12: 백그라운드 에이전트가 많은 탭이 쉬는데도 '작업 중'으로 남음. 승인 요청은 그대로 카드로)
    if (ev?.agent_id && (name === "PreToolUse" || name === "PostToolUse")) return;
    if (name === "SessionStart") {
      setStatus("");
    } else if (name === "UserPromptSubmit") {
      clearCards();
      working = true;
      workSince = Date.now();
      broadcast({ t: "working", value: true, since: workSince });
      setStatus("working");
      // 계정 사용량이 95%를 넘었으면 일이 막 시작된 지금 멈추고 묻는다(30초 주기를 기다리지 않게. 쉬는 탭은 이때 처음 물음, 사용자 결정 11-24)
      setTimeout(() => accountTick(), 800);   // 답이 나오기 전에 멈추면 보낸 글이 입력창에 되돌아와 그대로 다시 보내거나 넘길 수 있음
    } else if (name === "PreToolUse") {
      readNew(false);
      for (const id of [...approvals.keys()]) approvalDone(id);   // 다음 도구가 돌면 앞 승인은 끝난 것
      // 도구 실행 직전 훅은 작업 중에만 옴 → 피드가 새로 떠서 모르고 있었어도 작업 중으로(주황)
      if (!working) {
        working = true;
        workSince = workSince || Date.now();
        broadcast({ t: "working", value: true, since: workSince });
      }
      if (ev.tool_use_id) broadcast({ t: "tool", id: ev.tool_use_id, state: "running" });
      if (ev.tool_name === "AskUserQuestion") openQuestion(ev);
      else setStatus("working");
    } else if (name === "PostToolUse") {
      readNew(false);
      for (const id of [...approvals.keys()]) approvalDone(id);
      if (ev.tool_name === "AskUserQuestion") questionDone(`cc-q-${ev.tool_use_id}`);
      pushTodos();
      if (ev.tool_use_id) broadcast({ t: "tool", id: ev.tool_use_id, state: ev.tool_response?.is_error ? "error" : "done" });
      // 도구가 끝난 뒤에도 본 세션은 이어서 일함 → 시작 훅을 놓쳤거나 잘못 꺼졌어도 다시 작업 중으로(11-14: 맥이 바쁘면 훅이 빠짐)
      if (!working) {
        working = true;
        workSince = workSince || Date.now();
        broadcast({ t: "working", value: true, since: workSince });
      }
      setStatus("working");
    } else if (name === "PermissionRequest") {
      if (ev.tool_name !== "AskUserQuestion") openApproval(ev);
    } else if (name === "Notification") {
      const type = String(ev.notification_type ?? "");
      if (type === "idle_prompt") return;   // 입력을 기다린다는 알림은 '끝남'으로 이미 표시
      // 다시 로그인됨: 묻는 일이 아니다(12-10 전에는 이 알림에도 '물어봐요'로 보라 점·알림을 냈다). 로그인 카드는 닫음
      if (type === "auth_success") return void loginAskDone();
      if (parkedJob) return;   // 대화가 뒤 작업으로 넘어간 동안: 되돌릴지 묻는 카드가 따로 있음(12-02 넘어간 뒤 보라가 남았다)
      setStatus("asking");
      // 폰에 질문·승인 카드가 떠 있으면 그 카드를 열 때 이미 알렸다. Claude Code 는 창이 뜨고 6~7초 뒤 같은 일로 이 알림을 또 보내서
      // 질문 하나에 알림이 둘씩 갔다('선택이 필요해요' 뒤 'Claude Code 가 물어봐요', 11-15 사용자 보고). 카드가 없을 때(연결부가 모르는 창)만 알림
      if (questions.size || approvals.size || screenAsk) return;
      askNotify(type.includes("permission") ? "approval" : "prompt", tr("Claude Code 가 물어봐요", "Claude Code is asking"), ev.message ?? "");
    } else if (name === "Stop") {
      lastStopAt = Date.now();   // 같은 차례의 늦게 읽힌 기록 줄로 다시 켜지지 않게(아래 readNew 전에)
      readNew(false);
      clearCards();
      working = false;
      conv.clearQueue();
      pushQueue();
      broadcast({ t: "working", value: false });
      const text = stopAnswer(ev, conv.lastAnswerText());
      const ls = lines(text);
      const tail = ls[ls.length - 1] ?? "";
      const durationSec = workSince ? (Date.now() - workSince) / 1000 : 0;
      pushTodos();
      const bg = QUESTION_END.test(tail) ? null : bgInfo(pane);
      if (switching) {
        setStatus(viewing() ? "" : "yourturn");   // 계정 전환 중의 인수인계 답: 폰 알림 없음(전환 안내가 따로 감)
      } else if (bg) {
        // 다른 탭이 시킨 백그라운드 일(/bgtab)·단축어로 시킨 일: 시간과 상관없이 알림 + (시킨 탭이 있으면) 그 탭에 결과 요약
        setStatus(viewing() ? "" : "yourturn");
        const quiet = QUIET_START.test(String(text ?? ""));
        if (!quiet) notifyPhone("done", tr(`맡긴 일이 끝났어요: ${bg.name}`, `Delegated task finished: ${bg.name}`), ls[0] ?? tr("결과를 확인해 주세요", "Check the result"), { durationSec, background: true, name: bg.name, result: clip(String(text ?? ""), 4000) });
        bgReport(bg, text, quiet);
      } else if (QUESTION_END.test(tail)) {
        setStatus("asking");
        notifyPhone("question", tr("질문이 있어요", "There's a question"), tail);
      } else {
        setStatus(viewing() ? "" : "yourturn");
        const min = Math.round(durationSec / 60);
        notifyPhone("done", min >= 1 ? tr(`작업이 끝났어요(${min}분)`, `Task finished (${min} min)`) : tr("작업이 끝났어요", "Task finished"), ls[0] ?? tr("답을 확인해 주세요", "Check the answer"), { durationSec });
      }
      workSince = null;
    } else if (name === "SessionEnd") {
      if (switching) return;   // 계정을 바꾸려고 끈 것이면 이 연결부가 다시 켜서 이어 씀
      // 전환이 대화를 비운 뒤 멈춘 채 꺼짐(12-01 koti 탭: 직접 끔, 12-10 한 탭: 전환을 버린 뒤 폰 카드로 끔): 끝내지 않고
      // 정한 계정으로 켜서 문서로 이어 감. 그사이 앱에서 원래 계정을 골랐어도 비운 대화에 문서가 가지 않았을 수 있어 다시 켬
      if (resumeLeft(ev.reason)) return;
      finish(`Claude Code 대화가 끝남(${String(ev.session_id ?? "").slice(0, 8)} ${ev.reason ?? ""})`);
    }
  };

  /** 끝난 백그라운드 일 보고: 시킨 탭 연결부에 결과, 이 탭은 다시 보고하지 않게 표시를 지우고 끝난 때를 적음(앱 서랍이 보임).
   *  quiet 면 표시만 지우고 끝난 때를 적고 시킨 탭에는 보내지 않음(예약작업 run.mjs 는 이 표시로 끝난 것을 알고 탭을 닫음) */
  const bgReport = (bg, text, quiet = false) => {
    const win = tmux("display", "-p", "-t", pane, "#{window_index}");
    tmux("set-option", "-w", "-u", "-t", pane, "@bg_origin");
    tmux("set-option", "-w", "-t", pane, "@bg_done", String(Math.floor(Date.now() / 1000)));
    const j = bgJournalLine(bg.name, text, quiet);   // 비서 일지에 한 줄(일지 명령을 둔 맥만, journal.mjs)
    journalAdd("done", j.who, j.text);
    if (!bg.origin || quiet) return;   // 단축어로 시킨 일: 시킨 탭이 없어 폰 알림만. 조용히 끝낸 일: 아무 데도 보내지 않음
    const path = `${HOME}/.cache/pi-remote/feed/${bg.origin.replace(/\W/g, "")}.sock`;
    if (!existsSync(path)) return;   // 시킨 탭이 닫혔음(폰 알림은 감)
    const c = createConnection(path);
    c.on("error", () => {});
    c.end(`${JSON.stringify({ cmd: "bg-result", name: bg.name, window: Number(win), by: bg.by, ok: true, text: clip(String(text ?? ""), 3000) })}\n`);
  };
  // ── 잘못 남은 '작업 중' 바로잡기(사용자 보고 11-12: 쉬는 동안 자동 압축 뒤 '작업 중'이 계속 남음, 끝 훅을 못 받은 경우) ──
  // 작업 중으로 알고 있는데 화면에 일하는 표시(screenBusy: 'esc to interrupt' 또는 진행 줄)가 없고, 입력창 위쪽 화면도 그대로이고,
  // 확인 창·카드도 없고, 마지막 훅·대화 기록이 20초 넘게 조용한 상태가 15초(5초 × 3번) 이어지면 쉬는 중으로 되돌림. 폰 알림은 보내지 않음.
  // 화면이 움직이는지도 보는 까닭(11-14 사용자 보고 '처리 중인데 표시가 안 보임'): 맥이 바쁘면 훅이 시간 안에 못 끝나 연결부에 안 오고,
  // 진행 줄 모양도 판마다 달라져(예: 훅이 도는 동안의 '(running … hooks… 1/2 · 8m 49s')) 일하는 중을 끄는 일이 하루 수십 번 있었다
  let idleSeen = 0;
  let lastTop = null;
  setInterval(() => {
    // 연결부는 쉬는 중으로 아는데 탭 상태만 '작업 중'으로 남은 경우(예전 연결부가 남긴 값 등)도 같이 봄
    const stale = !working && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "working";
    const quiet = Date.now() - Math.max(lastHookAt, lastConvAt) >= 20_000;
    if ((!working && !stale) || switching || approvals.size || questions.size || !quiet) {
      idleSeen = 0;
      lastTop = null;
      return;
    }
    const scr = tmux("capture-pane", "-p", "-t", pane) ?? "";
    const top = aboveInput(scr);
    const moving = top !== null && lastTop !== null && top !== lastTop;
    lastTop = top;
    // 한도 대기 안내는 입력창 아래에서만 찾음(답 글 속 같은 글자에 막혀 바로잡지 못하지 않게. answerDone 참고)
    const busy = screenBusy(scr) || ESC_CANCEL.test(belowInput(scr)) || moving;
    idleSeen = !busy && readMode() ? idleSeen + 1 : 0;
    if (idleSeen < 3) return;
    idleSeen = 0;
    lastTop = null;
    if (working) {
      working = false;
      workSince = null;
      broadcast({ t: "working", value: false });
    }
    if (tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "working") setStatus(viewing() ? "" : "yourturn");
    // 다음에 원인을 볼 수 있게 그때 화면의 진행 줄 자리(입력창 바로 위 두 줄)와 모드 줄을 함께 적음
    const near = (top ?? "").split("\n").filter((l) => l.trim()).slice(-2);
    const mode = scr.split("\n").filter((l) => l.trim()).slice(-1);
    logHook(`바로잡음: 화면에 작업 표시가 없어 작업 중 → 쉬는 중 | ${[...near, ...mode].map((l) => l.trim().slice(0, 120)).join(" ⏎ ")}`);
  }, Number(process.env.PI_REMOTE_IDLE_CHECK_MS ?? 5000));

  // 뒤에서 도는 일(셸·에이전트·감시)을 탭 옵션 @ai_jobs 에 적음(바뀔 때만). 브리지가 탭 목록과 함께 앱에 보내 서랍에 보임.
  // 눌러서 보는 목록(jobList: 실제로 도는 것만)과 똑같이 센다(사용자 11-24 '백그라운드 작업은 정확하게'). 화면 모드 줄의 수는 쓰지 않는다:
  // Claude Code 는 이미 끝난 셸을 기다린다는 에이전트까지 세어(쓰던 탭 '2 background tasks', 실제로 도는 것은 셸 1) 목록과 어긋났다.
  // 처음 한 번은 꼭 적거나 지움(예전 연결부가 남긴 값이 있을 수 있어서)
  // 목록은 바깥 명령을 비동기로 불러 만든다(runSlow). 앞 차례가 아직 안 끝났으면 이번 차례는 건너뜀
  let jobsShown = null;
  let jobsTicking = false;
  setInterval(async () => {
    if (switching || jobsTicking) return;
    jobsTicking = true;
    try {
      const list = await jobList();
      if (switching) return;
      const n = (k) => list.filter((j) => j.kind === k).length;
      const jobs = jobsText(new Map([[tr("셸", "shell"), n("shell")], [tr("에이전트", "agent"), n("agent")], [tr("감시", "monitor"), n("monitor")]]));
      if (jobs === jobsShown) return;
      jobsShown = jobs;
      if (jobs) tmux("set-option", "-w", "-t", pane, "@ai_jobs", jobs);
      else tmux("set-option", "-w", "-u", "-t", pane, "@ai_jobs");
    } catch {
      /* 다음 차례에 다시 */
    } finally {
      jobsTicking = false;
    }
  }, Number(process.env.PI_REMOTE_JOBS_TICK_MS ?? 5000));

  // 이 탭이 시킨 백그라운드 일의 결과: 쉬는 동안(작업·확인 창·카드 없음, 입력창 빔) 대화에 넣음
  const bgResults = [];
  setInterval(() => {
    if (!bgResults.length || switching || working || approvals.size || questions.size) return;
    const scr = screenNow();
    if (ESC_CANCEL.test(scr) || !readMode() || !inputEmpty(scr)) return;
    const r = bgResults.shift();
    const head = tr(`[맡긴 일 ${r.ok === false ? "멈춤" : "끝"}] '${r.name}'(탭 ${r.window})`, `[Delegated task ${r.ok === false ? "stopped" : "done"}] '${r.name}' (tab ${r.window})`);
    paste(tr(`${head}\n${String(r.text ?? "").trim()}\n\n(맡긴 일의 결과예요. 확인하고 한두 줄로만 답해 주세요)`, `${head}\n${String(r.text ?? "").trim()}\n\n(This is the result of a delegated task. Check it and reply in a line or two)`));
  }, Number(process.env.PI_REMOTE_BG_TICK_MS ?? 3000));

  // ── 뒤에서 도는 작업 목록·종료(앱 서랍의 '백그라운드 작업 N') ──
  // lsof·pgrep·ps 는 이벤트 루프를 막지 않게 비동기로(slowRunner, 12-10 lsof 에 1시간 넘게 멈춤)
  const runSlow = slowRunner({ ms: Number(process.env.PI_REMOTE_SLOW_CMD_MS ?? 10_000), log: logHook });
  /** 그 파일을 열고 있는 프로세스 번호들 */
  const openers = async (path) => (path ? String((await runSlow("lsof", ["-t", path])) ?? "").split("\n").map(Number).filter(Boolean) : []);
  /** 이 칸 Claude Code 를 켠 때(ms, 세션 파일). 그 전에 시작한 에이전트·감시는 Claude Code 와 함께 끝났다 */
  const claudeStartedAt = async () => {
    const shell = String(tmux("display", "-p", "-t", pane, "#{pane_pid}") ?? "").trim();
    if (!shell) return 0;
    for (const pid of [shell, ...String((await runSlow("pgrep", ["-P", shell])) ?? "").split("\n").filter(Boolean)]) {
      try {
        const s = JSON.parse(readFileSync(`${HOME}/.claude/sessions/${pid}.json`, "utf8"));
        if (s.startedAt) return Number(s.startedAt);
      } catch {
        /* 세션 파일 없음 */
      }
    }
    return 0;
  };
  /** 셸 출력의 끝 몇 줄(색 코드는 뺌) */
  const tailOf = (path) => {
    try {
      const size = statSync(path).size;
      const n = Math.min(size, 4096);
      const buf = Buffer.alloc(n);
      const fd = openSync(path, "r");
      try {
        readSync(fd, buf, 0, n, size - n);
      } finally {
        closeSync(fd);
      }
      return buf.toString("utf8").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split(/\r?\n|\r/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-4).map((l) => l.slice(0, 160)).join("\n");
    } catch {
      return "";
    }
  };
  /** 프로세스 표: pid → { pid, ppid, pgid, at(시작 ms), command }. 시작 시각 글이 맥 언어에 따라 바뀌지 않게 LC_ALL=C */
  const procTable = async () => {
    const table = new Map();
    const text = (await runSlow("ps", ["-axo", "pid=,ppid=,pgid=,lstart=,command="], { env: { ...process.env, LC_ALL: "C" } })) ?? "";
    for (const l of text.split("\n")) {
      const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/);
      if (m) table.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), at: Date.parse(m[4]) || 0, command: m[5] });
    }
    return table;
  };
  /** 그 폴더들 아래 파일을 연 프로세스(실제 경로 → Set(pid)). 한 번의 lsof 로. lsof 가 답하지 않으면 null */
  const openedUnder = async (dirs) => {
    const map = new Map();
    if (!dirs.length) return map;
    const text = await runSlow("lsof", ["-F", "pn", ...dirs.flatMap((d) => ["+D", d])]);
    if (text === null) return null;
    let pid = 0;
    for (const l of text.split("\n")) {
      if (l[0] === "p") pid = Number(l.slice(1));
      else if (l[0] === "n" && pid) {
        const s = map.get(l.slice(1)) ?? new Set();
        s.add(pid);
        map.set(l.slice(1), s);
      }
    }
    return map;
  };
  const realOf = (p) => {
    try {
      return realpathSync(p);
    } catch {
      return "";
    }
  };
  /** 셸 작업마다 지금 도는 프로세스 묶음(id → Set). 비어 있으면 그 셸은 끝났다(끝 알림을 못 받았어도).
   *  1) 그 출력 파일을 연 프로세스 가운데, 이 칸의 Claude Code 가 띄운 명령 셸(shell-snapshots 를 읽음)이 우두머리인 묶음
   *     (Claude Code 자신이나 칸 밖에서 같은 파일을 연 프로세스는 넣지 않음)
   *  2) 그것으로 못 찾으면, 그 작업을 시작한 때(±20초)에 Claude Code 바로 아래 생긴 자기 묶음 가운데 가장 가까운 하나:
   *     'exec 명령 >> 다른 파일' 처럼 셸이 자기를 그 명령으로 바꾸고 출력을 돌리면 출력 파일을 아무도 열지 않는다(11-24 사용자 보고:
   *     개발 서버가 맥 화면에는 '1 shell' 인데 서랍 목록은 비어 있었다). MCP 서버 등은 Claude Code 와 같은 묶음이라 빠지고,
   *     다른 작업 파일을 연 묶음(지금 도는 보통 명령도 작업 파일을 연다, 11-24 확인)도 뺀다. 묶음 하나는 한 작업에만 붙인다
   *  lsof 가 답하지 않으면(runSlow) 1) 대신 지난번에 찾은 묶음 가운데 아직 있는 것을 쓰고, ps 도 답하지 않으면 지난번 것 가운데 살아 있는 묶음만 */
  let lastLive = new Map();
  const groupAlive = (g) => {
    try {
      process.kill(-g, 0);
      return true;
    } catch (e) {
      return e?.code === "EPERM";
    }
  };
  const shellLive = async () => {
    const shells = [...bgJobs.values()].filter((j) => j.kind === "shell");
    const res = new Map();
    if (!shells.length) return res;
    const outs = new Map(shells.map((j) => [j.id, j.output ? realOf(j.output) : ""]));
    const opened = await openedUnder([...new Set([...outs.values()].filter(Boolean).map((p) => dirname(p)))]);
    const table = await procTable();
    if (!table.size) {
      for (const j of shells) res.set(j.id, new Set([...(lastLive.get(j.id) ?? [])].filter(groupAlive)));
      return res;
    }
    const panePid = Number(String(tmux("display", "-p", "-t", pane, "#{pane_pid}") ?? "").trim());
    const inPane = (pid) => {
      for (let p = pid, i = 0; p > 1 && i < 16; i++) {
        if (p === panePid) return true;
        p = table.get(p)?.ppid ?? 0;
      }
      return false;
    };
    // Claude Code: 칸의 셸 아래(보통), 또는 셸 없이 켠 탭이면 칸의 첫 프로세스 자신(세션 파일이 있는 쪽)
    const cc = [panePid, ...[...table.values()].filter((p) => p.ppid === panePid).map((p) => p.pid)].find((p) => existsSync(`${HOME}/.claude/sessions/${p}.json`));
    // 명령 셸의 묶음 우두머리: shell-snapshots 를 읽는 셸, 또는 셸이 'exec 명령' 으로 바뀌어 명령 줄은 달라도 Claude Code 바로 아래의 자기 묶음
    const shellLeader = (l) => !!l && l.pid !== panePid && inPane(l.pid) && (/shell-snapshots\//.test(l.command) || (!!cc && l.ppid === cc && l.pgid === l.pid));
    const used = new Set();
    for (const j of shells) {
      const groups = new Set();
      if (opened) {
        for (const p of opened.get(outs.get(j.id)) ?? []) {
          const g = table.get(p)?.pgid;
          if (g && shellLeader(table.get(g))) groups.add(g);
        }
      } else for (const g of lastLive.get(j.id) ?? []) if (shellLeader(table.get(g))) groups.add(g);
      res.set(j.id, groups);
      for (const g of groups) used.add(g);
    }
    lastLive = res;
    const missing = shells.filter((j) => !res.get(j.id).size);
    if (!missing.length || !cc) return res;
    const holding = new Set();   // Claude Code 작업 파일(*.output)을 연 묶음: 다른 셸이거나 지금 도는 보통 명령
    for (const [path, pids] of opened ?? []) if (path.endsWith(".output")) for (const p of pids) if (table.get(p)) holding.add(table.get(p).pgid);
    const cands = [...table.values()].filter((p) => p.ppid === cc && p.pgid === p.pid && p.at && !holding.has(p.pid));
    for (const j of missing) {
      const best = cands.filter((s) => !used.has(s.pid) && Math.abs(s.at - j.startedAt) <= 20_000)
        .sort((a, b) => Math.abs(a.at - j.startedAt) - Math.abs(b.at - j.startedAt))[0];
      if (!best) continue;
      used.add(best.pid);
      res.set(j.id, new Set([best.pid]));
    }
    return res;
  };
  /** 하위 에이전트 기록에서 새로 생긴 줄을 읽어 그 에이전트가 띄운 작업(셸·감시)을 따라감 */
  const readAgentLogs = () => {
    for (const a of agentLogs.values()) {
      let size;
      try {
        size = statSync(a.path).size;
      } catch {
        continue;
      }
      if (size < a.offset) Object.assign(a, { offset: 0, rest: "", dec: null });
      if (size === a.offset) continue;
      const n = Math.min(size - a.offset, 32 << 20);
      const buf = Buffer.alloc(n);
      const fd = openSync(a.path, "r");
      try {
        readSync(fd, buf, 0, n, a.offset);
      } finally {
        closeSync(fd);
      }
      a.offset += n;
      a.dec ??= new StringDecoder("utf8");   // 읽은 조각 끝에서 잘린 한글이 깨지지 않게
      const parts = (a.rest + a.dec.write(buf)).split("\n");
      a.rest = parts.pop() ?? "";
      for (const l of parts) {
        if (!l.trim()) continue;
        try {
          trackJobs(JSON.parse(l), a.title);
        } catch {
          /* 반쪽 줄 */
        }
      }
    }
  };
  /** 하위 에이전트의 종류·모델(짧은 이름)·생각 깊이(확실할 때만, subagentThinking). 깊이는 처음 물을 때 한 번 정함(시작 때 시킨 쪽 깊이에 가깝게) */
  const agentInfo = (j) => {
    j.thinking ??= subagentThinking({ type: j.type, effort: j.effort, defEffort: agentDefEffort(j.type, j.cwd), model: j.model, parentModel: j.parentModel,
      parentThinking: tmux("show-options", "-w", "-v", "-t", pane, "@ai_thinking") ?? "", envEffort: process.env.CLAUDE_CODE_EFFORT_LEVEL });
    return { agentType: j.type, model: j.model ? prettyModel(j.model) : "", thinking: j.thinking };
  };
  /** 시간 제한이 지난 감시: 끝났다는 알림을 못 읽었어도 끝난 것으로 본다(제한이 없는 감시·에이전트는 늘 아님) */
  const expired = (j) => Boolean(j.expiresAt) && Date.now() > j.expiresAt;
  /** 지금 도는 작업(시작 순). 셸은 이 칸 Claude Code 가 띄운 셸이 출력 파일을 열고 있어야, 에이전트·감시는 Claude Code 를 켠 뒤에 시작했어야
   *  (감시는 시간 제한도 남아 있어야) */
  const jobList = async () => {
    readAgentLogs();
    const [since, live] = await Promise.all([claudeStartedAt(), shellLive()]);
    const out = [];
    for (const j of bgJobs.values()) {
      if (j.kind === "shell" ? !live.get(j.id)?.size : (since && j.startedAt < since) || expired(j)) continue;
      out.push({ id: j.id, kind: j.kind, title: j.title.slice(0, 120), startedAt: j.startedAt, ...(j.kind === "shell" ? { tail: tailOf(j.output) } : {}),
        ...(j.kind === "agent" ? agentInfo(j) : {}) });
    }
    return out.sort((a, b) => a.startedAt - b.startedAt);
  };
  /** 뒤에서 도는 하위 에이전트(jobList 와 같은 조건) → 맥 화면 한 줄에 쓸 [{ type, model, thinking }] */
  const runningAgents = async () => {
    const agents = [...bgJobs.values()].filter((j) => j.kind === "agent");
    if (!agents.length) return [];
    const since = await claudeStartedAt();
    return agents.filter((j) => !(since && j.startedAt < since)).map((j) => {
      const a = agentInfo(j);
      return { type: a.agentType, model: a.model, thinking: a.thinking };
    });
  };
  // 맥 화면 상태 줄 아래 한 줄: 이 탭이 맡긴 백그라운드 탭과 뒤에서 도는 하위 에이전트의 모델·생각 깊이, 셸 수(사용자 결정 11-16).
  // 칸 옵션 @ai_bg_line 에 적으면 상태 줄 스크립트(~/.claude/statusline.py 등)가 붙인다. 바뀔 때만 적고, 처음 한 번은 꼭 적거나 지움
  let bgLineShown = null;
  let bgLineTicking = false;
  setInterval(async () => {
    if (switching || bgLineTicking) return;
    bgLineTicking = true;
    try {
      const agents = await runningAgents();
      if (switching) return;
      const line = bgLine({ tabs: bgTabsFrom(pane), agents, jobs: jobsShown ?? "" });
      if (line === bgLineShown) return;
      bgLineShown = line;
      if (line) tmux("set-option", "-w", "-t", pane, "@ai_bg_line", line);
      else tmux("set-option", "-w", "-u", "-t", pane, "@ai_bg_line");
    } catch {
      /* 다음 차례에 다시 */
    } finally {
      bgLineTicking = false;
    }
  }, Number(process.env.PI_REMOTE_JOBS_TICK_MS ?? 5000));
  /** 앱에 보낼 목록(어느 탭의 목록인지 창 번호를 실음: 탭을 바꾸는 사이 들어온 다른 탭의 목록은 앱이 버림) */
  const jobsReply = async () => {
    const window = Number(tmux("display", "-p", "-t", pane, "#{window_index}") ?? -1);
    return { t: "bg-jobs", window, jobs: await jobList() };
  };
  /** 셸 작업 종료: 그 셸의 프로세스 묶음만(셸과 그 안에서 돌던 명령까지) 종료한다. 못 하면 그 까닭 */
  const killShell = async (j) => {
    const groups = (await shellLive()).get(j.id) ?? new Set();
    if (!groups.size) return (await openers(j.output)).length ? tr("이 탭의 Claude Code 가 띄운 셸을 찾지 못해 종료하지 않았어요", "Couldn't find the shell this tab's Claude Code started, so it wasn't stopped") : tr("이미 끝난 작업이에요", "That task has already finished");
    for (const g of groups) {
      try {
        process.kill(-g, "SIGTERM");
      } catch {
        /* 이미 끝남 */
      }
    }
    await sleepMs(1500);
    for (const g of groups) {
      try {
        process.kill(-g, 0);
        process.kill(-g, "SIGKILL");   // 1.5초 뒤에도 남았으면
      } catch {
        /* 끝남 */
      }
    }
    return null;
  };
  /** 작업 종료: 셸은 바로 종료하고, 에이전트·감시는 Claude 에게 TaskStop 으로 종료해 달라고 보냄(사용자 결정 11-14). 끝나면 새 목록을 보냄 */
  const killJob = async (id, sock) => {
    const j = bgJobs.get(String(id ?? ""));
    if (!j || expired(j)) write(sock, { t: "notice", text: tr("그 작업은 이미 끝났어요", "That task has already finished") });
    else if (j.kind === "shell") {
      const err = await killShell(j);
      write(sock, { t: "notice", text: err ?? tr(`'${j.title.slice(0, 40)}' 작업을 종료했어요`, `Stopped '${j.title.slice(0, 40)}'`) });
      logHook(`뒤에서 도는 셸 종료 ${j.id}: ${err ?? "종료함"}`);
    } else {
      const what = j.kind === "agent" ? tr("에이전트", "agent") : tr("감시", "monitor");
      const ok = paste(tr(`TaskStop 도구로 뒤에서 도는 ${what} '${j.title.slice(0, 80)}'(작업 번호 ${j.id}) 작업을 종료해 주세요. 그 밖의 일은 하던 대로 이어서 하세요.`, `Use the TaskStop tool to stop the background ${what} '${j.title.slice(0, 80)}' (task ID ${j.id}). Carry on with everything else as before.`));
      write(sock, { t: "notice", text: ok ? tr(`Claude 에게 ${what} 작업을 종료해 달라고 보냈어요`, `Asked Claude to stop the ${what}`) : tr("맥 Claude Code 에 보내지 못했어요", "Couldn't send it to Claude Code on the Mac") });
      logHook(`뒤에서 도는 ${what} 종료 부탁 ${j.id}: ${ok ? "보냄" : "보내지 못함"}`);
    }
    write(sock, await jobsReply());
  };

  const onCommand = (o, sock) => {
    // 명령 이름이 없는 줄({hello:true}: 브리지가 붙자마자 대화를 받으려고 보냄, 앱의 미리 받기 포함)은 쓰는 움직임이 아니다
    if (o?.cmd && o.cmd !== "hook" && o.cmd !== "detail" && o.cmd !== "toolimage" && o.cmd !== "bg-jobs") lastActivity = Date.now();
    // 계정 전환 중(인수인계·비우기·다시 켜기)에 넣은 글은 비워질 대화나 셸에 들어가므로 받지 않음
    if (switching && ["send", "unqueue", "slash", "set-model", "set-thinking", "compact", "set-account"].includes(o?.cmd)) {
      return void write(sock, { t: "notice", text: tr("계정을 바꾸는 중이라 지금은 보낼 수 없어요. 다시 켜진 뒤 보내 주세요", "Switching accounts, so it can't be sent now. Send it after it restarts") });
    }
    switch (o?.cmd) {
      case "hook": return onHook(o.event);
      case "set-account": return pickAccount(String(o.account ?? ""), sock);
      case "bg-jobs": return void jobsReply().then((r) => write(sock, r), () => {});
      case "bg-job-kill": return void killJob(o.id, sock).catch(() => {});
      case "bg-result": {
        bgResults.push(o);
        broadcast({ t: "notice", text: tr(`맡긴 일 '${String(o.name ?? "")}'(탭 ${o.window})이 끝났어요. 쉴 때 결과를 대화에 넣을게요`, `Delegated task '${String(o.name ?? "")}' (tab ${o.window}) finished. The result goes into the conversation when it's idle`) });
        return;
      }
      case "send": {
        // 앱은 글 안에 '@사진경로'를 넣어 보냄 → 글에 없는 사진만 덧붙임
        const body = String(o.text ?? "");
        const imgs = (Array.isArray(o.images) ? o.images : []).map(String)
          .filter((p) => /\/\.cache\/pi-remote\/img-\d+\.(jpe?g|png)$/i.test(p) && !body.includes(p));
        const text = [body, ...imgs].filter(Boolean).join("\n");
        if (!text) return void write(sock, { t: "notice", text: tr("맥 Claude Code 에 보내지 못했어요", "Couldn't send it to Claude Code on the Mac") });
        const sendNow = () => {
          if (!paste(closeMention(text))) write(sock, { t: "notice", text: tr("맥 Claude Code 에 보내지 못했어요", "Couldn't send it to Claude Code on the Mac") });
        };
        // 맥에 확인·질문 창이 떠 있으면 그 창에 글을 넣지 않음: 질문의 직접 입력이나 승인 창의 고르기로 들어가 엉뚱한 답이 됨
        // (11-21: 폰 카드가 없을 때 보낸 '1'이 질문의 답 '1'로 들어감). '멈추고 보내기'면 그 창을 닫고(거부·취소) 보냄
        if (dialogOpen(screenNow())) {
          if (o.mode !== "interrupt") {
            ensureCard(sock);   // '카드에서 답하라'는데 폰에 카드가 없으면 안 됨(12-08)
            return void write(sock, { t: "notice", text: tr("맥 Claude Code 에 확인·질문 창이 떠 있어 보내지 않았어요. 카드에서 먼저 답하거나 '멈추고 보내기'로 보내 주세요", "A prompt or question is open in Claude Code on the Mac, so it wasn't sent. Answer the card first, or send with 'Stop and send'") });
          }
          tmux("send-keys", "-t", pane, "Escape");
          void (async () => {
            for (let i = 0; i < 20 && dialogOpen(screenNow()); i++) await sleepMs(150);
            if (dialogOpen(screenNow())) return void write(sock, { t: "notice", text: tr("맥 Claude Code 의 확인·질문 창을 닫지 못해 보내지 않았어요", "Couldn't close the prompt in Claude Code on the Mac, so it wasn't sent") });
            sendNow();
          })();
          return;
        }
        // '멈추고 보내기'면 먼저 Esc 로 Claude Code 작업을 멈춤
        if (o.mode === "interrupt" && working) tmux("send-keys", "-t", pane, "Escape");
        sendNow();
        return;
      }
      case "unqueue": return void unqueue(sock, o);
      case "slash": {
        // 브리지가 넘긴 pi 식 명령을 Claude Code 명령으로
        let t = String(o.text ?? "").trim();
        const pm = t.match(/^\/mode (\S+)$/) ?? (t === "/plan on" ? [t, "plan"] : t === "/plan off" ? [t, "auto"] : null);
        if (pm) return void setMode(pm[1] === "ask" ? "manual" : pm[1], sock);   // 권한 모드는 Shift+Tab 으로
        if (t === "/new") t = "/clear";
        // 앱의 생각 깊이·모델 메뉴('/thinking 수준'·'/model 이름'): 그 탭만 바꿈(setForSession). 모르는 값은 예전처럼 명령으로 넣음
        const th = t.match(/^\/thinking (\S+)$/);
        if (th && EFFORT[th[1]]) return void setForSession(sock, { effort: EFFORT[th[1]] });
        if (th) t = `/effort ${th[1]}`;
        const md = t.match(/^\/model (?:[^/\s]+\/)?(\S+)$/);
        if (md && MODEL_CHOICES.some((c) => c.id === md[1])) return void setForSession(sock, { model: md[1] });
        if (md) t = `/model ${md[1]}`;
        paste(t);
        return;
      }
      case "set-model": {
        const id = String(o.id ?? "");
        if (MODEL_CHOICES.some((c) => c.id === id)) return void setForSession(sock, { model: id });
        return void paste(`/model ${id}`);
      }
      case "set-thinking": {
        const lv = EFFORT[String(o.level ?? "")];
        if (lv) return void setForSession(sock, { effort: lv });
        return void paste(`/effort ${String(o.level ?? "")}`);
      }
      case "compact":
        if (compactSince) return void write(sock, { t: "notice", text: tr("이미 대화를 압축하는 중이에요", "Already compacting the conversation") });
        return void paste("/compact");
      case "approval": {
        // 폰 승인 카드: 거부는 Esc(맥 창과 같음). 허용은 맥 창 모양에 맞는 키(approveKeys: 번호 고르기는 '1', 번호 없는 No/Yes 목록은 Yes 로 옮겨 Enter)
        const id = String(o.id ?? "");
        if (!approvals.has(id)) return;
        approvalDone(id);
        if (o.approved !== true) return void pressKeys([{ key: "Escape" }]);
        setStatus("working");
        return void (async () => {
          // 창이 그려진 뒤에 모양을 본다(훅은 창보다 먼저 와서, 바로 답하면 아직 없을 수 있음. pressKeys 와 같은 기다림)
          const raw = () => tmux("capture-pane", "-p", "-t", pane) ?? "";
          for (let i = 0; i < 33 && !ESC_CANCEL.test(raw()); i++) await sleepMs(150);
          const keys = approveKeys(screenDialog(raw()));
          if (keys) return void (await pressKeys(keys));
          // 누를 줄을 모름: 누르지 않음. 카드가 닫혔으니 곧 화면 창 카드가 떠서 직접 고를 수 있다
          logHook("폰에서 허용했지만 맥 창에서 '예' 줄을 찾지 못해 누르지 않음");
          write(sock, { t: "notice", text: tr("맥 창에서 허용할 줄을 찾지 못해 누르지 않았어요. 곧 뜨는 화면 카드에서 골라 주세요", "Couldn't find the option to allow in the Mac prompt, so nothing was pressed. Pick it from the screen card that appears next") });
        })();
      }
      case "question-answer": {
        const id = String(o.id ?? "");
        if (screenAsk?.id === id) return void answerScreenAsk(o);
        if (limitAsk?.id === id) return void answerLimitAsk(o);
        if (loginAsk?.id === id) return void answerLoginAsk(o);
        if (accountAsk?.id === id) return void answerAccountAsk(o);
        if (exitAsk?.id === id) return void answerExitAsk(o);
        if (parkAsk?.id === id) return void answerParkAsk(o);
        const q = questions.get(id);
        if (!q) return;
        questionDone(id);
        if (o.cancel === true) return void pressKeys([{ key: "Escape" }]);
        const answers = q.qs.length > 1 ? (Array.isArray(o.items) ? o.items : []) : [{ answers: o.answers, other: o.other }];
        setStatus("working");
        return void pressKeys(answerKeys(q.qs, answers));
      }
      case "detail": return write(sock, { t: "detail", detail: { key: String(o.key ?? ""), ...conv.detail(o) } });
      case "toolimage": {
        const data = conv.image(String(o.id ?? ""));
        return write(sock, { t: "toolimage", id: String(o.id ?? ""), ...(data ? { data } : { error: tr("그림을 찾지 못했어요", "Image not found") }) });
      }
      default:
        if (o?.cmd) write(sock, { t: "notice", text: tr("Claude Code 탭에서는 아직 안 되는 기능이에요", "This doesn't work in Claude Code tabs yet") });
    }
  };

  let server = null;
  // why: 끝내는 까닭을 이 칸 기록에 남김(11-27 쉬던 탭 연결부들이 흔적 없이 꺼져 까닭을 찾지 못했다)
  const finish = (why) => {
    if (why) logHook(`연결부를 끝냄: ${why}`);
    screenAskDone();   // 종료 안내 창에서 끈 것이면 폰 카드도 닫음
    setStatus("");
    tmux("set-option", "-w", "-u", "-t", pane, "@ai_model");
    tmux("set-option", "-w", "-u", "-t", pane, "@ai_thinking");
    tmux("set-option", "-w", "-u", "-t", pane, "@ai_jobs");
    tmux("set-option", "-w", "-u", "-t", pane, "@ai_bg_line");
    try {
      server?.close();
      unlinkSync(sockPath);
    } catch {
      /* 이미 없음 */
    }
    dropRev();
    setTimeout(() => process.exit(0), 200);
  };

  mkdirSync(dir, { recursive: true });
  try {
    unlinkSync(sockPath);
  } catch {
    /* 없으면 무시 */
  }
  server = createServer((sock) => {
    const drop = () => clients.delete(sock);
    sock.on("close", drop);
    sock.on("error", drop);
    // 붙자마자 대화 전체를 쓰지 않는다. 훅은 한 줄을 보내고 곧 닫는데, 연결부가 바빠 그 연결을 늦게 받으면 닫힌 소켓에 쓰다 오류가 나고
    // 아직 읽지 않은 그 줄까지 버려졌다(11-14: 한 탭에서 훅이 대부분 사라짐, 연결부를 멈춘 사이 보낸 훅 5개가 모두 사라지는 것으로 확인).
    // 첫 줄이 훅(once)이면 대화를 보내지 않고 처리한 뒤 '받았음'만 답한다. 그 밖(브리지 등)에는 첫 줄이나 잠시 뒤에 대화를 보내고 방송 대상에 넣는다
    let greeted = false;
    const greet = () => {
      if (greeted || sock.destroyed) return;
      greeted = true;
      clients.add(sock);
      write(sock, snapshot());
      write(sock, { t: "commands", commands: COMMANDS });
    };
    const timer = setTimeout(greet, 150);
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          continue;   // 잘못된 줄 무시
        }
        const once = !greeted && o?.cmd === "hook" && o.once === true;
        if (once) {
          clearTimeout(timer);
          greeted = true;
        } else greet();
        try {
          onCommand(o, sock);
        } catch {
          /* 처리 중 오류는 무시 */
        }
        if (once) write(sock, { t: "ack" });
      }
    });
  });
  server.listen(sockPath);
  // 이 칸의 연결부가 어느 판으로 도는지(점검 명령이 설치본과 견줘 봄)
  try {
    writeFileSync(revPath, `${CODE_REV}\n`);
  } catch {
    /* 적지 못해도 동작은 그대로 */
  }
  if (killedOld.length) logHook(`예전 연결부 ${killedOld.join(", ")} 가 SIGTERM 에 3초 안에 꺼지지 않아 SIGKILL 로 끔(굳어 있었음)`);
  const markAlive = () => {
    try {
      writeFileSync(alivePath, `${process.pid}\n`);
    } catch {
      /* 적지 못하면 훅이 굳었는지 판단하지 않음(예전처럼) */
    }
  };
  markAlive();
  setInterval(markAlive, Number(process.env.PI_REMOTE_ALIVE_TICK_MS ?? 5000));
  // 처리 못 한 오류로 꺼질 때 까닭을 칸별 파일에 남김(연결부는 출력이 버려져 이것이 없으면 왜 꺼졌는지 모름. 11-22)
  process.on("uncaughtException", (e) => {
    try {
      appendFileSync(`${dir}/${pane.replace(/\W/g, "")}.crash.log`, `${new Date().toISOString()} ${e?.stack ?? e}\n`);
    } catch {
      /* 남기지 못해도 그대로 끔 */
    }
    process.exit(1);
  });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(sig, () => {
      logHook(`연결부를 끝냄: ${sig} 신호(새 판·다른 연결부가 끄거나 점검 도구가 다시 띄움)`);
      try {
        unlinkSync(sockPath);
      } catch {
        /* 이미 없음 */
      }
      dropRev();
      process.exit(0);
    });
  }
  // tmux 가 프로그램 이름으로 붙인 탭 이름(claude.exe·경로·버전 등)이면 'Claude' 로(직접 지은 이름은 그대로).
  // tmux 가 이름을 늦게 바꾸므로 시작 2초 뒤와 주기 확인 때 봄
  let lastActivity = Date.now();
  let switching = false;
  const tidyName = () => {
    const n = tmux("display", "-p", "-t", pane, "#{window_name}") ?? "";
    if (/^(\S*\/)?claude(\.exe)?$|^\d+\.\d+\.\d+$/i.test(n)) tmux("rename-window", "-t", pane, "Claude");
  };
  setTimeout(tidyName, 2000);

  // ── 계정 전환: 95%를 넘으면 물어서 바꾸고(아래 계정 카드, 사용자 결정 11-24 — 11-12 의 자동 전환을 바꿈), 떠난 계정 한도가 풀리면 돌아옴 ──
  // 셸에서 켠 Claude Code 만. 순서(사용자 결정 11-18): 일하는 중이면 멈춤 → 지금 세션에게 인수인계 문서를 받아 저장 → /clear →
  // /exit → 그 셸에 'claude-as.sh <계정> [켤 때 옵션] --permission-mode <지금 모드>'(같은 대화를 이어 켜지 않음) → 새 세션에 문서를 읽고 이어 가라는 글.
  // 돌아올 곳(고른 계정·폴더 기본)을 떠날 때는 일하는 중이어도 바로 시작(남은 5%로 문서를 써야 함). 돌아올 때는 예전처럼 쉴 때(1분 넘게 조용)만.
  // 어느 쪽이든 확인 창·질문 카드·돌고 있는 명령·뒤에서 도는 작업·입력창의 글이 있으면 기다린다.
  // 셸 함수 claude() 에 맡기지 않는다: 셸이 켜질 때 읽혀서, 함수를 고치기 전에 켠 셸에는 예전 정의가 남는다
  // (11-15: 11-11 에 켠 셸이 늘 개인으로 켜, 1분마다 끄고 켜기를 되풀이). claude-as.sh 가 없으면(예전 설치) 셸 함수로
  const SWITCH_TICK_MS = Number(process.env.PI_REMOTE_ACCOUNT_TICK_SEC ?? 30) * 1000;
  const SWITCH_IDLE_MS = Number(process.env.PI_REMOTE_SWITCH_IDLE_SEC ?? 60) * 1000;
  const SHELL_RE = /^-?(\S*\/)?(zsh|bash)$/;
  const CLAUDE_RE = /^(\S*\/)?claude(\.exe)?$|^\d+\.\d+\.\d+$/i;
  // 계정 전환을 쉬는 때. 연결부가 새로 떠도(Claude Code 를 다시 켜면 연결부도 새로 뜸) 이어지게 파일에 남긴다.
  // 남기지 않았을 때는 실패로 꺼진 Claude Code 를 다시 켜자마자 1분 뒤 같은 전환을 또 시도해 또 꺼졌다(11-15)
  const pauseFile = `${dir}/${pane.replace(/\W/g, "")}.switch-pause`;
  let switchPausedUntil = (() => {
    try {
      return Number(readFileSync(pauseFile, "utf8")) || 0;
    } catch {
      return 0;
    }
  })();
  const pauseSwitch = (ms) => {
    switchPausedUntil = Date.now() + ms;
    try {
      writeFileSync(pauseFile, String(switchPausedUntil));
    } catch {
      /* 남기지 못해도 이 연결부는 쉼 */
    }
  };
  // 남은 전환: 인수인계 문서를 받고 대화를 비운 뒤 새 계정으로 켜기 전에 멈춤(끄지 못함 등). 받아 둔 문서를 잃지 않게 파일에 남긴다.
  // 12-01 koti 탭: /exit 가 예약 작업 창에 막혀 물러난 뒤 사용자가 직접 끄자 연결부도 같이 꺼져 바꾸려던 계정으로 켜지 않았고,
  // 다시 시도했어도 비운 대화라 문서를 새 세션에 넘기지 못했을 것. {want, account(떠나는 계정), args, cwd, docPath, transcript, reason, at}
  const leftFile = `${dir}/${pane.replace(/\W/g, "")}.switch-left`;
  const LEFT_MAX_MS = 12 * 3600_000;
  const readLeft = () => {
    try {
      const v = JSON.parse(readFileSync(leftFile, "utf8"));
      return v && Date.now() - Number(v.at) < LEFT_MAX_MS && Array.isArray(v.args) ? v : null;
    } catch {
      return null;
    }
  };
  const saveLeft = (v) => {
    try {
      writeFileSync(leftFile, JSON.stringify({ ...v, at: Date.now() }));
    } catch {
      /* 남기지 못해도 전환은 이어 감 */
    }
  };
  const dropLeft = () => {
    try {
      unlinkSync(leftFile);
    } catch {
      /* 없음 */
    }
  };
  const tabName = () => tmux("display", "-p", "-t", pane, "#{window_name}") ?? "";
  /** 이 대화의 기록 파일이 있는지(켜고 아무것도 묻지 않은 세션은 아직 없음). 폴더를 못 읽으면 있다고 봄(예전처럼 이어 켬) */
  const convExists = (sid) => {
    if (transcript && basename(transcript) === `${sid}.jsonl`) return existsSync(transcript);
    try {
      return readdirSync(`${HOME}/.claude/projects`).some((d) => existsSync(`${HOME}/.claude/projects/${d}/${sid}.jsonl`));
    } catch {
      return true;
    }
  };
  /** 셸에 칠 claude-as.sh 경로(이 파일 옆, 설치 때 함께 복사). 집 폴더 아래면 '~/…' 로 짧게, 특수 문자가 있으면 따옴표 */
  const claudeAs = () => {
    const p = join(dirname(SELF_PATH), "claude-as.sh");
    if (!existsSync(p)) return null;
    const rel = p.startsWith(`${HOME}/`) ? p.slice(HOME.length + 1) : "";
    if (rel && /^[\w./-]+$/.test(rel)) return `~/${rel}`;
    return /^[\w./-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`;
  };
  const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 4 << 20 });
  /** 이 칸의 Claude Code 프로세스(셸의 자식만): pid, 켤 때 명령, 폴더, 지금 계정(회사 토큰 환경 변수가 있으면 회사. 값은 읽지 않음) */
  const claudeProc = () => {
    const shellPid = String(tmux("display", "-p", "-t", pane, "#{pane_pid}") ?? "").trim();
    if (!shellPid || !SHELL_RE.test(sh("ps", ["-o", "comm=", "-p", shellPid]).trim())) return null;   // 셸 없이 켰으면 끄는 순간 탭이 닫힘
    for (const pid of sh("pgrep", ["-P", shellPid]).split("\n").filter(Boolean)) {
      const f = `${HOME}/.claude/sessions/${pid}.json`;
      if (!existsSync(f)) continue;
      const info = JSON.parse(readFileSync(f, "utf8"));
      const account = procAccount(sh("ps", ["eww", "-o", "command=", "-p", pid]));   // claude-as.sh 의 PI_CLAUDE_ACCOUNT, 없으면 토큰 유무(11-25)
      return { pid, args: sh("ps", ["-ww", "-o", "args=", "-p", pid]).trim(), cwd: String(info.cwd ?? ""), sessionId: String(info.sessionId ?? ""), account,
        parked: /^[0-9a-f]{6,}$/i.test(String(info.parkedJobId ?? "")) ? String(info.parkedJobId) : "" };   // 대화를 넘긴 뒤 작업 번호(12-02)
    }
    return null;
  };
  const paneCmd = () => String(tmux("display", "-p", "-t", pane, "#{pane_current_command}") ?? "").trim();
  // 입력창의 흐린 제안 글은 뺀 화면(dropGhost). 그냥 읽으면 제안 글을 친 글로 봐 입력창이 빈 때를 놓친다
  const screenNow = () => dropGhost(tmux("capture-pane", "-p", "-e", "-t", pane) ?? "").trim();
  /** 다듬지 않은 화면(앞쪽 빈 줄·첫 칸 공백이 그대로라 줄 번호가 커서 줄과 맞음)과 커서 자리 */
  const screenRaw = () => {
    try {
      return execFileSync(TMUX, ["capture-pane", "-p", "-t", pane], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return "";
    }
  };
  const cursorAt = () => {
    const [x, y, width] = String(tmux("display", "-p", "-t", pane, "#{cursor_x} #{cursor_y} #{pane_width}") ?? "").split(" ").map(Number);
    return { x, y, width };
  };
  /** Claude Code 가 명령을 돌리는 중인지: 명령용 셸은 shell-snapshots 파일을 읽어 들인다(claude-reload.py 와 같은 판단) */
  const runsCommand = (pid) => {
    try {
      return sh("pgrep", ["-P", String(pid)]).split("\n").filter(Boolean).some((kid) => sh("ps", ["-o", "command=", "-p", kid]).includes("shell-snapshots/"));
    } catch {
      return false;   // 자식 없음
    }
  };
  const waitFor = async (fn, ms) => {
    for (let t = 0; t < ms; t += 250) {
      if (fn()) return true;
      await sleepMs(250);
    }
    return false;
  };
  // 인수인계 문서를 기다리는 최대 시간(사용자 결정 11-18: 10분). 넘으면 못 받은 것으로 보고 앞 대화 기록으로 이어 감
  const HANDOFF_WAIT_MS = Number(process.env.PI_REMOTE_HANDOFF_WAIT_SEC ?? 600) * 1000;
  /** 답이 끝난 화면(answerDone) */
  const doneScreen = () => answerDone(screenNow());
  /** 쉬는 화면: 답이 끝났고 입력창도 빔(글을 넣어도 되는 때) */
  const idleScreen = () => doneScreen() && inputEmpty(screenNow());
  /** 새 세션에 이어 가기 글을 넣지 못한 까닭을 기록(12-01 시험: 다시 켠 뒤 넣지 못했는데 까닭이 남지 않았다) */
  const noteResumeFail = () => {
    const scr = screenNow();
    const tail = scr.split("\n").filter((l) => l.trim()).slice(-3).map((l) => l.trim().slice(0, 60)).join(" | ");
    logHook(`이어 가기 글을 넣지 못함: 쉬는 화면 ${answerDone(scr)} · 입력창 '${String(inputLine(scr) ?? "(없음)").slice(0, 40)}' · 화면 끝 '${tail}'`);
  };
  /** '/명령'을 쓰고, 정확히 그 글만 들어갔는지 본 뒤 Enter(그사이 맥에서 글을 쓰기 시작했으면 지우고 false) */
  const typeSlash = async (cmd) => {
    tmux("send-keys", "-t", pane, "-l", cmd);
    await sleepMs(500);
    const line = screenNow().split("\n").filter((l) => /^❯/.test(l)).pop() ?? "";
    if (line.replace(/^❯\s?/, "").trim() !== cmd) {
      for (let i = 0; i < cmd.length; i++) tmux("send-keys", "-t", pane, "BSpace");
      return false;
    }
    tmux("send-keys", "-t", pane, "Enter");
    return true;
  };
  /** 입력창 비우기. Ctrl+U 는 한 줄만 지워서 여러 줄 글(인수인계 이어 가기 글 등)이 남았다(11-24 실제 시험) →
   *  빌 때까지 줄 지우기·앞 줄과 잇기를 되풀이(최대 40번). 비었으면 참 */
  const clearInput = async () => {
    for (let i = 0; i < 40 && !inputEmpty(screenNow()); i++) {
      tmux("send-keys", "-t", pane, "C-u");
      await sleepMs(80);
      if (inputEmpty(screenNow())) break;
      tmux("send-keys", "-t", pane, "BSpace");
      await sleepMs(80);
    }
    return inputEmpty(screenNow());
  };
  /** 대기 말풍선의 '취소'(12-09 사용자): 고른 글을 Claude Code 대기열에서 뺀다. Claude Code 는 빈 입력창에서 ↑ 를 누르면 받아 둔 글을
   *  모두 입력창으로 되돌리고 기록에 popAll 을 남긴다(12-09 실제 확인). 그 기록이 보일 때만 입력창을 비우고 나머지를 차례대로 다시
   *  넣는다(작업 중이라 다시 대기열로). 기록이 없으면 ↑ 가 지난 입력을 불러온 것(그 사이 전달됨)이라 입력창만 비우고 다시 넣지 않는다.
   *  글은 기록(hooks.log)에 남기지 않는다 */
  let unqueueBusy = false;
  const unqueue = async (sock, o) => {
    const tell = (ko, en) => write(sock, { t: "notice", text: tr(ko, en) });
    if (unqueueBusy) return tell("앞의 취소를 하는 중이에요. 잠시 뒤 다시 눌러 주세요", "Still cancelling the previous one. Try again in a moment");
    unqueueBusy = true;
    try {
      readNew(false);
      const want = { id: String(o.id ?? ""), text: String(o.text ?? "") };
      // 앱이 막 보낸 글이면 넣기 줄을 아직 못 읽었을 수 있어 2초까지 다시 읽는다
      for (let t = 0; t < 2000 && working && queueIndex(conv.queueRaw(), want, cleanUserText) < 0; t += 200) {
        await sleepMs(200);
        readNew(false);
      }
      if (!working || queueIndex(conv.queueRaw(), want, cleanUserText) < 0) {
        return tell("이미 전달돼서 취소하지 못했어요", "It was already delivered, so it couldn't be cancelled");
      }
      // 맥에서 직접 친 글(연결부가 글을 모름)이 함께 대기 중이면 되돌린 뒤 다시 넣을 수 없다
      const unknown = (list) => list.some((q) => !q.text);
      const mixedText = ["맥에서 직접 넣은 글이 함께 대기 중이라 취소하지 못했어요", "Text typed on the Mac is queued too, so it couldn't be cancelled"];
      if (unknown(conv.queueRaw())) return tell(...mixedText);
      const scr = screenNow();
      if (dialogOpen(scr)) return tell("맥 Claude Code 에 확인·질문 창이 떠 있어 취소하지 못했어요. 카드에서 먼저 답해 주세요", "A prompt is open in Claude Code on the Mac, so it couldn't be cancelled. Answer the card first");
      if (!inputEmpty(scr)) return tell("맥 Claude Code 입력창에 쓰던 글이 있어 취소하지 못했어요", "There's a draft in Claude Code's input on the Mac, so it couldn't be cancelled");
      const before = conv.taken().n;
      tmux("send-keys", "-t", pane, "Up");
      for (let t = 0; t < 3000 && conv.taken().n === before; t += 150) {
        await sleepMs(150);
        readNew(false);
      }
      if (conv.taken().n === before) {
        await clearInput();
        logHook("대기 글 취소: 되돌린 기록이 없어 그만둠(이미 전달됨)");
        return tell("이미 전달돼서 취소하지 못했어요", "It was already delivered, so it couldn't be cancelled");
      }
      const back = conv.taken().items;
      const i = queueIndex(back, want, cleanUserText);
      // 입력창에 돌아온 글이 연결부가 아는 대기 글(차례대로 이음)과 같을 때만 비운다(빈칸·줄바꿈은 빼고 견줌, 그리는 틈이 있어 1.5초까지 다시 읽음).
      // 다르면 입력창에 그대로 둔다(보내지 않음): 그 사이 맥에서 친 글이 들어왔거나, 작업이 끝나는 순간이라 연결부는 대기열을 비웠는데
      // Claude Code 는 아직 들고 있던 글(12-09 실제 시험: 확인 없이 비웠다가 두 글이 모두 사라짐), 긴 글이 '[Pasted text …]'로 보일 때
      const flat = (s) => String(s ?? "").replace(/\s+/g, "");
      const want0 = flat(back.map((q) => q.text).join(""));
      let same = false;
      for (let t = 0; t < 1500 && !same; t += 150) {
        same = back.length > 0 && !unknown(back) && flat(inputLine(screenNow())) === want0;
        if (!same) await sleepMs(150);
      }
      if (!same) {
        logHook(`대기 글 취소: 입력창의 글이 아는 대기 글(${back.length}개)과 달라 입력창에 둠`);
        return tell("대기 중이던 글을 맥 입력창으로 되돌려 두었어요(보내지 않음). 맥에서 직접 넣은 글이 섞였거나 막 전달되는 중이었어요", "The queued text was moved back to Claude Code's input on the Mac (not sent). Text typed on the Mac was mixed in, or it was just being delivered");
      }
      if (!(await clearInput())) {
        logHook("대기 글 취소: 되돌린 글을 입력창에서 지우지 못함");
        return tell("맥 Claude Code 입력창을 비우지 못했어요. 되돌린 글이 입력창에 남아 있어요(보내지 않음)", "Couldn't clear Claude Code's input on the Mac. The queued text is still in the input (not sent)");
      }
      const keep = back.filter((_, k) => k !== i);
      for (const q of keep) {
        paste(closeMention(q.text));
        await sleepMs(500);
      }
      logHook(`대기 글 취소: ${i < 0 ? "고른 글이 그 사이 전달돼 모두 다시 넣음" : "뺌"}(다시 넣은 글 ${keep.length}개)`);
      if (i < 0) tell("이미 전달돼서 취소하지 못했어요", "It was already delivered, so it couldn't be cancelled");
      readNew(false);
      pushQueue();
    } finally {
      unqueueBusy = false;
    }
  };
  /** Esc 로 멈춘 뒤 입력창에 되돌아온 사용자 글(없으면 null). 대화 기록에 그 글이 늦게 적힐 수 있어 3초까지 다시 읽고 견준다.
   *  기록이 끝내 맞지 않아도 멈추기 전에 입력창이 비어 있었으면(wasEmpty) 지금 입력창 글을 되돌아온 글로 본다
   *  (11-24 실제 시험: 막 켠 세션은 기록을 아직 못 읽어 알아채지 못했고, 남은 글 때문에 /exit 를 치지 못해 조용히 멈춤) */
  const restoredAfterEsc = async (wasEmpty) => {
    for (let t = 0; t < 3000; t += 250) {
      readNew(false);
      const scr = screenNow();
      if (inputEmpty(scr)) return null;
      if (restoredPrompt(inputLine(scr), conv.lastPrompt())) return conv.lastPrompt();
      await sleepMs(250);
    }
    const shown = inputLine(screenNow());
    return wasEmpty && shown ? shown : null;
  };
  /** 입력창에 글을 넣고 Claude Code 가 받았는지(일하는 표시·새 답) 확인. 막 켜져 Enter 가 먹지 않았으면 Enter 를 다시 */
  const submit = async (text) => {
    const before = conv.lastAnswerText();
    if (!paste(text)) return false;
    for (let k = 0; k < 4; k++) {
      if (await waitFor(() => screenBusy(screenNow()) || conv.lastAnswerText() !== before, 5000)) return true;
      tmux("send-keys", "-t", pane, "Enter");
    }
    return false;
  };
  /** 인수인계 문서 저장: <작업 폴더>/.work/handoff/<시각>.md(작업 파일 자리, 사용자 규칙 11-18). 그 폴더에 쓸 수 없으면 ~/.cache/pi-remote/handoff.
   *  git 에 잡히지 않게 handoff 폴더에 모든 것을 빼는 .gitignore 를 둠 */
  const saveHandoff = (cwd, doc) => {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    for (const at of [join(cwd, ".work", "handoff"), `${HOME}/.cache/pi-remote/handoff`]) {
      try {
        mkdirSync(at, { recursive: true });
        if (!existsSync(join(at, ".gitignore"))) writeFileSync(join(at, ".gitignore"), "*\n");
        const p = join(at, `${stamp}.md`);
        writeFileSync(p, doc);
        return p;
      } catch {
        /* 다음 자리 */
      }
    }
    return null;
  };
  // ── 앱에서 탭마다 계정 고르기(사용자 결정 11-18) ──
  // 고른 계정은 tmux 탭 옵션 @ai_account_pin(work | personal | personal2, 없으면 자동: 폴더 기본). 고른 계정도 한도 95% 면 묻는다(11-24).
  // 앱이 보는 상태도 탭 옵션에 적는다(브리지가 탭 목록에 실음): @ai_account(지금 계정) · @ai_account_next(바꿀 계정) ·
  // @ai_account_phase(wait: 작업이 끝나기를 기다림 | switch: 바꾸는 중)
  const accountPin = () => {
    const v = String(tmux("show-options", "-w", "-v", "-t", pane, "@ai_account_pin") ?? "").trim();
    return isAccount(v) ? v : "";
  };
  const shownAccount = {};   // 마지막으로 적은 값(같은 값은 다시 적지 않음)
  let staleNoted = "";   // 새 판 설치로 계정 전환을 미룬다고 알린 설치본 판(같은 판에는 한 번만 알림)
  const showAccount = (key, value) => {
    if (shownAccount[key] === value) return;
    shownAccount[key] = value;
    if (value) tmux("set-option", "-w", "-t", pane, key, value);
    else tmux("set-option", "-w", "-u", "-t", pane, key);
  };
  // 앱에서 고른 때(0 이면 아님): 이 요청은 쉬는 즉시(1분 조용하기를 기다리지 않고, 쉬는 때 설정도 무시) 바꾼다. 한 번 시도하면 지움
  let manualAt = 0;

  /** 셸에 '<claude-as.sh> <계정> <켤 때 옵션>'을 넣고 Enter, 켜질 때까지 기다림. 셸이 막 돌아왔을 때 첫 글자가 사라질 수 있어
   *  줄을 비우고 친 뒤 화면에 그대로 들어갔는지 보고 Enter(다르면 3번까지 다시). {typed, up, now(켜진 프로세스: 계정 확인용)} */
  const launchAs = async (want, args) => {
    const as = claudeAs();
    const cmd = [...(as ? [as, want] : ["claude"]), ...args].join(" ");
    let typed = false;
    for (let k = 0; k < 3 && !typed; k++) {
      tmux("send-keys", "-t", pane, "C-u");
      await sleepMs(300);
      tmux("send-keys", "-t", pane, "-l", cmd);
      await sleepMs(500);
      typed = typedOnPrompt(screenRaw(), cmd, cursorAt());
    }
    if (!typed) {
      const c = cursorAt();
      logHook(`다시 켜는 명령을 넣지 못함: 셸 '${paneCmd()}' 커서 ${c.x},${c.y} 줄 '${String(screenRaw().split("\n")[c.y] ?? "").trim().slice(-120)}'`);
      tmux("send-keys", "-t", pane, "C-u");
      return { typed: false, up: false, now: null };
    }
    tmux("send-keys", "-t", pane, "Enter");
    const up = await waitFor(() => CLAUDE_RE.test(paneCmd()) && !!readMode(), 40_000);
    if (!up) logHook(`다시 켠 Claude Code 가 40초 안에 뜨지 않음: 앞자리 '${paneCmd()}' 화면 끝 '${screenNow().split("\n").filter((l) => l.trim()).slice(-2).join(" / ").slice(0, 160)}'`);
    // 다시 켠 Claude Code 가 정말 그 계정인지(세션 파일이 생길 때까지 잠깐). 보지 않으면 계정이 그대로일 때
    // 맞게 켰다고 알리고, 쉴 때마다 끄고 켜기를 되풀이한다(11-15)
    let now = null;
    if (up) {
      await waitFor(() => {
        try {
          now = claudeProc();
        } catch {
          now = null;
        }
        return !!now;
      }, 10_000);
    }
    return { typed: true, up, now };
  };

  // ── 계정 전환의 /exit 에 '끄면 멈추는 작업' 창(exitWorkDialog)이 뜨면 폰에 묻기(사용자 결정 12-01 '폰에 먼저 묻기') ──
  const exitAskDone = () => {
    if (!exitAsk) return;
    broadcast({ t: "question-done", id: exitAsk.id });
    exitAsk = null;
    if (!approvals.size && !questions.size && !screenAsk && !accountAsk && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(viewing() ? "" : "yourturn");
  };
  /** 카드를 열고 답을 기다림(답할 때까지 전환은 멈춰 있음). 'stop'(멈추고 바꾸기: 창에서 '끄고 멈추기'를 누름) · 'stay'(바꾸지 않기·카드 취소:
   *  창을 닫음) · 'mac'(맥에서 먼저 골라 꺼짐) · 'mac-stay'(맥에서 창을 닫아 입력창으로 돌아옴. 잘려 그려진 창은 아님) */
  const askExitWork = (ew, { cur, want, cleared }) => new Promise((resolve) => {
    const card = exitWorkCard({ tasks: ew.tasks, cur, want, cleared });
    let gone = 0;
    const me = { id: `cc-x-${Date.now()}`, stopKey: String(ew.stop), answering: false, item: null };
    const done = (r) => {
      clearInterval(timer);
      if (exitAsk === me) exitAskDone();
      resolve(r);
    };
    me.done = done;
    // 카드가 뜨면 폰 터미널이 줄어 맥 창이 잘려 그려진다(제목이 밀려남). 창이 사라진 것은 입력창(모드 줄)이 2초 동안 보일 때만으로 본다(12-10)
    const timer = setInterval(() => {
      if (exitAsk !== me || me.answering) return;
      if (SHELL_RE.test(paneCmd())) return void done("mac");
      if (!exitWorkClosed(screenNow())) gone = 0;
      else if (++gone >= 4) done("mac-stay");   // 2초 동안 입력창이 보이고 Claude Code 는 그대로
    }, 500);
    me.item = { id: me.id, question: card.question, options: card.options, multiSelect: false, since: Date.now() };
    exitAsk = me;
    broadcast({ t: "question", question: me.item });
    setStatus("asking");
    logHook(`끄기 창 카드: ${ew.tasks.join(" / ").slice(0, 120)}`);
    askNotify("choice", tr("계정을 바꾸려는데 끄면 멈추는 작업이 있어요", "Switching accounts would stop running work"), tr("작업을 멈추고 바꿀지 골라 주세요", "Choose whether to stop it and switch"));
  });
  const answerExitAsk = async (o) => {
    const a = exitAsk;
    if (!a || a.answering) return;
    a.answering = true;
    const pick = String((Array.isArray(o.answers) ? o.answers : [])[0] ?? "");
    const stop = o.cancel !== true && pick === a.item.options[0].label;
    // 지금 화면: 창(잘려 그려진 것 포함) · 입력창(맥에서 먼저 닫음) · 셸(맥에서 먼저 골라 꺼짐). 카드에 답하는 동안 폰 터미널 높이가 바뀌어
    // 다시 그리는 도중이면 셋 다 아닐 수 있어 3초까지 다시 봄
    let state = "";
    for (let i = 0; i < 20 && !state && exitAsk === a; i++) {
      if (i) await sleepMs(150);
      if (SHELL_RE.test(paneCmd())) state = "shell";
      else {
        const s = screenNow();
        state = exitWorkShown(s) ? "dialog" : exitWorkClosed(s) ? "input" : "";
      }
    }
    if (exitAsk !== a) return;   // 그사이 끝남
    if (state === "shell") return void a.done("mac");
    if (state === "input") return void a.done("mac-stay");
    if (!state) {
      // 화면을 읽지 못함: 엉뚱한 곳에 키를 누르지 않고 카드를 다시 띄움(앱은 답한 카드를 지웠으니 새 번호로)
      a.answering = false;
      logHook(`끄기 창 카드: 답을 받았지만 맥 화면에서 창을 찾지 못해 누르지 않음(화면 끝 '${screenNow().split("\n").filter((l) => l.trim()).slice(-2).join(" / ").slice(0, 120)}')`);
      broadcast({ t: "question-done", id: a.id });
      a.id = `cc-x-${Date.now()}`;
      a.item = { ...a.item, id: a.id, since: Date.now() };
      broadcast({ t: "notice", text: tr("맥 화면에서 끄기 창을 찾지 못해 아직 누르지 않았어요. 다시 골라 주세요", "Couldn't find the quit prompt on the Mac screen, so nothing was pressed yet. Choose again") });
      broadcast({ t: "question", question: a.item });
      return;
    }
    if (stop) {
      logHook("끄기 창 카드: 멈추고 바꾸기");
      tmux("send-keys", "-t", pane, "-l", a.stopKey);
      return void a.done("stop");
    }
    logHook(`끄기 창 카드: ${o.cancel === true ? "취소" : "바꾸지 않기"}`);
    tmux("send-keys", "-t", pane, "Escape");
    a.done("stay");
  };
  /** 바꾸지 않기: 지금 계정에 머물고, 전환하려고 비운 대화에는 받아 둔 인수인계 문서를 읽혀 이어 가게 함.
   *  - 폰에서 '바꾸지 않기'(mac 거짓): 사용자가 정한 것이라 고른 계정을 지금 계정으로 바꿔 두어 다시 바꾸려 하지 않게 함(바꾸려면 앱에서
   *    다시 고름. 그대로 두면 쉴 때마다 문서를 받고 대화를 비우는 전환을 되풀이함)
   *  - 맥에서 창을 닫음(mac): 폰에서 고른 계정은 그대로 두고(12-10 사용자: 전환이 멈췄다고 고른 계정을 예전 계정으로 되돌리지 않음)
   *    30분 쉰 뒤 다시 바꿔 봄. 남은 전환 기록도 두어, 그사이 Claude Code 가 꺼지면 고른 계정으로 켜서 문서로 이어 감
   *  이어 가기 글을 넣지 못했으면 남은 전환 기록을 지우지 않는다(꺼지면 다시 켜서 문서를 넘기게) */
  const stayOnExitWork = async (proc, { mac = false, want = "" } = {}) => {
    const cur = proc.account;
    if (!mac) {
      tmux("set-option", "-w", "-t", pane, "@ai_account_pin", cur);
      setTabOpt("@ai_account_away", "");
      if (accountTotal(cur).util >= THRESHOLD) setTabOpt("@ai_account_keep", cur);
    } else pauseSwitch(30 * 60_000);
    const left = readLeft();
    const fed = !left || ((await waitFor(idleScreen, 15_000)) && (await submit(handoffStay({ account: cur, docPath: left.docPath, transcript: left.transcript }))));
    if (left && fed && !mac) dropLeft();
    else if (left) saveLeft({ ...left, stay: true });
    logHook(`계정 전환: 끄면 멈추는 작업이 있어 바꾸지 않음(${mac ? `맥에서 창을 닫음, 고른 ${want || "계정"} 그대로·30분 쉼` : `${cur} 로 고정`}${left ? `, 이어 가기 글 ${fed ? "넣음" : "못 넣음"}` : ""})`);
    const N = LABEL[cur] ?? cur;
    const more = !left ? "" : fed ? tr("(인수인계 문서로 이어 감)", " (continuing from the handoff note)") : tr(`. 비운 대화에 이어 갈 글을 넣지 못했어요. 맥에서 ${left.docPath ?? left.transcript} 를 읽게 해 주세요`, `. Couldn't give the cleared conversation its follow-up message. Have it read ${left.docPath ?? left.transcript} on the Mac`);
    const W = LABEL[want] ?? want;
    broadcast({ t: "notice", text: mac
      ? tr(`맥에서 끄기 창을 닫아 지금은 ${N} 계정 그대로예요. 고른 ${W} 계정은 그대로 두고 30분 뒤 다시 바꿔 볼게요(바꾸지 않으려면 앱에서 ${N} 계정을 고르세요)${more}`, `The quit prompt was closed on the Mac, so it stays on the ${N} account for now. The chosen ${W} account is kept; it tries again in 30 minutes (choose ${N} in the app to stay)${more}`)
      : tr(`끄면 멈추는 작업이 있어 ${N} 계정을 그대로 써요. 바꾸려면 앱에서 계정을 다시 고르세요${more}`, `Some work would stop on quitting, so the ${N} account stays. Choose the account again in the app to switch${more}`) });
  };
  /** 비운 대화가 문서를 받은 뒤 이어졌으면 그 기록(답 줄이 있을 때만. 비우기 직후엔 '/clear'·'/exit' 명령 줄만 있다.
   *  '한도에 걸림' 같은 오류 답(isApiErrorMessage)은 이어진 대화가 아님) */
  const laterTranscript = (left) => {
    if (!transcript || transcript === left.transcript) return "";
    try {
      const answered = readFileSync(transcript, "utf8").split("\n").some((l) => {
        if (!l.includes('"type":"assistant"')) return false;
        try {
          const r = JSON.parse(l);
          return r.type === "assistant" && !r.isApiErrorMessage;
        } catch {
          return false;
        }
      });
      return answered ? transcript : "";
    } catch {
      return "";
    }
  };
  /** 전환이 대화를 비운 뒤(남은 전환 기록이 있음) Claude Code 가 꺼짐: 연결부를 끝내지 않고 정한 계정으로 켜서 문서로 이어 감.
   *  12-01 koti 탭: 전환이 멈춘 채 사용자가 직접 끔. 12-10 한 탭: 끄기 창을 잘못 읽어 전환을 버린 뒤 폰 카드로 끔.
   *  want 가 떠난 계정과 같아도(그사이 앱에서 원래 계정을 고름·폰에서 '바꾸지 않기' 뒤 이어 가기 글을 못 넣음) 그 계정으로 다시 켜서 문서를 넘긴다 */
  const finishLeft = async (left, want) => {
    const name = LABEL[want] ?? want;
    const later = laterTranscript(left);
    switching = true;
    showAccount("@ai_account_next", want);
    showAccount("@ai_account_phase", "switch");
    try {
      if (!(await waitFor(() => SHELL_RE.test(paneCmd()), 15_000))) return void finish("Claude Code 를 끈 뒤 셸로 돌아오지 않아 남은 계정 전환을 하지 못함");
      await sleepMs(400);
      logHook(`남은 계정 전환: 맥에서 끈 뒤 ${want} 로 켬(문서 ${left.docPath ?? "없음"}${later ? `, 뒤 대화 ${basename(later)}` : ""})`);
      const { typed, up, now } = await launchAs(want, left.args);
      const doc = left.docPath ? tr(` 인수인계 문서: ${left.docPath}`, ` Handoff note: ${left.docPath}`) : "";
      if (!typed || !up) {
        pauseSwitch(6 * 3600_000);
        const text = tr(`Claude Code 가 꺼진 뒤 ${name} 계정으로 다시 켜지 못했어요. claude 로 다시 켜 주세요.${doc}`, `Claude Code quit, but it couldn't restart on the ${name} account. Start claude again.${doc}`);
        broadcast({ t: "notice", text });
        notifyPhone("error", tr("Claude Code 계정 전환 실패", "Claude Code account switch failed"), tr(`'${tabName()}' 탭: ${text}`, `'${tabName()}' tab: ${text}`));
        return;
      }
      dropLeft();
      const wrong = !!now && now.account !== want;
      if (wrong) pauseSwitch(6 * 3600_000);
      const how = left.docPath ? tr("(인수인계 문서로 이어 감)", " (continuing from the handoff note)") : tr("(앞 대화 기록으로 이어 감)", " (continuing from the previous transcript)");
      broadcast({ t: "notice", text: wrong
        ? tr(`${name} 계정으로 다시 켰는데 ${LABEL[now.account] ?? now.account} 계정으로 켜졌어요. 6시간 동안 다시 바꾸지 않아요${how}`, `Restarted for the ${name} account, but it came up on the ${LABEL[now.account] ?? now.account} account. No switching for 6 hours${how}`)
        : want === left.account
          ? tr(`계정 전환 중에 Claude Code 가 꺼져 ${name} 계정으로 다시 켰어요${how}`, `Claude Code quit during an account switch, so it restarted on the ${name} account${how}`)
          : tr(`맥에서 끈 뒤 바꾸려던 ${name} 계정으로 다시 켰어요${how}`, `After it was quit on the Mac, it restarted on the ${name} account as intended${how}`) });
      const reason = want === left.want ? left.reason : tr("계정 전환 중에 Claude Code 가 꺼져", "Claude Code quit during an account switch");
      if (!(await waitFor(idleScreen, 20_000)) || !(await submit(handoffResume({ reason, docPath: left.docPath, transcript: left.transcript, stopped: left.tasks ?? [], later })))) {
        noteResumeFail();
        broadcast({ t: "notice", text: tr(`새 세션에 이어 갈 글을 넣지 못했어요. 맥에서 인수인계 문서를 읽게 해 주세요.${doc || ` 앞 대화 기록: ${left.transcript}`}`, `Couldn't give the new session its follow-up message. Have it read the handoff note on the Mac.${doc || ` Previous transcript: ${left.transcript}`}`) });
      }
    } finally {
      switching = false;
      lastActivity = Date.now();
      showAccount("@ai_account_next", "");
      showAccount("@ai_account_phase", "");
    }
  };
  /** 칸이 셸로 돌아왔을 때 남은 전환이 있으면 정한 계정으로 다시 켬(대화 끝 훅·칸 감시가 부름). 했으면 참 */
  const resumeLeft = (reason = "") => {
    const left = reason === "clear" ? null : readLeft();
    if (!left) return false;
    void finishLeft(left, desiredAccount(left.cwd, accountPin(), accountAway()));
    return true;
  };

  // given: 계정 카드가 이미 멈추며 받아 둔 사용자 글(입력창은 비운 뒤 부름), why: 안내에 쓸 까닭
  const switchAccount = async (want, proc, { pin = "", manual = false, pending: given = "", why = "" } = {}) => {
    const name = LABEL[want] ?? want;
    // 설치본이 이 연결부보다 새 판이면 바꾸지 않는다(11-25): 계정 판정이 바뀌었을 수 있어서다. 옛 판이 새 방식(계정별 로그인 폴더)으로
    // 켠 추가 개인을 개인으로 보고 '전환 실패'로 6시간 쉬며 칩에 '개인→추가 개인'을 남겼다(안녕내친구 탭).
    // 쉬는 틈에 새 판으로 바뀐 뒤 그 연결부가 다시 판단한다. 고른 계정·떠난 계정(탭 옵션)은 남아 새 연결부가 이어받는다
    const installed = codeRev();
    if (installed && installed !== CODE_REV) {
      const first = staleNoted !== installed;
      staleNoted = installed;
      if (first) logHook(`계정 전환 미룸: 설치본이 새 판(${installed}, 이 연결부 ${CODE_REV})`);
      const held = given ? tr(` 보내려던 글('${given.replace(/\s+/g, " ").slice(0, 40)}…')은 보내지 않았어요. 바뀐 뒤 다시 보내 주세요`, ` The message you were sending ('${given.replace(/\s+/g, " ").slice(0, 40)}…') wasn't sent. Send it again after the switch`) : "";
      if (manual && (first || given)) broadcast({ t: "notice", text: tr(`연결부를 새 판으로 바꾸는 중이라, 쉬는 틈에 새 판이 된 뒤 ${name} 계정으로 바꿔요.${held}`, `The feed is updating to a new version; it switches to the ${name} account after the update, when idle.${held}`) });
      return;
    }
    const back = want === baseAccount(proc.cwd || process.cwd(), pin);
    const other = LABEL[proc.account] ?? proc.account;   // 떠나는 계정(계정이 셋이라 '반대쪽'이 아님, 11-25)
    const args = relaunchArgs(proc.args, permMode);
    const sid = transcript ? basename(transcript).replace(/\.jsonl$/, "") : proc.sessionId;
    if (!args || !/^[0-9a-f-]{36}$/i.test(sid)) {
      pauseSwitch(6 * 3600_000);
      broadcast({ t: "notice", text: tr(`${name} 계정으로 바꿔야 하는데, 켤 때 옵션을 알 수 없어 그대로 둬요. 맥에서 /clear 하고 나갔다가 claude 로 다시 켜 주세요`, `It should switch to the ${name} account, but the launch options are unknown, so it's left as is. On the Mac, /clear, quit, and start claude again`) });
      return;
    }
    // 이어 받을 대화: 켜고 아무것도 묻지 않은 세션은 기록 파일이 아직 없음 → 인수인계·비우기 없이 바로 바꿈
    const hasConv = convExists(sid);
    const prevTranscript = transcript;
    // 앞 전환이 대화를 비운 뒤 멈췄으면 그때 받아 둔 문서: 대화가 비어 있으면 그 문서로 이어 가고, 그사이 대화를 했으면 새 문서에 덧붙임(12-01)
    const earlier = readLeft();
    const reason = why ? why : manual ? (pin ? tr(`앱에서 ${name} 계정을 골라`, `The ${name} account was chosen in the app`) : tr(`앱에서 자동으로 되돌려 ${name} 계정으로 바꾸려고`, `Set back to automatic in the app, switching to the ${name} account`))
      : back ? (pin ? tr(`고른 계정(${name})의 한도가 풀려`, `The chosen account's (${name}) limit reset`) : tr(`기본 계정(${name})의 한도가 풀려`, `The default account's (${name}) limit reset`))
      : pin ? tr(`고른 ${other} 계정 사용 한도가 95%를 넘어`, `The chosen ${other} account is over 95% of its limit`) : tr(`${other} 계정 사용 한도가 95%를 넘어`, `The ${other} account is over 95% of its limit`);
    let docPath = hasConv ? null : earlier?.docPath ?? null;
    const docNote = () => (docPath ? tr(` 인수인계 문서: ${docPath}`, ` Handoff note: ${docPath}`) : "");
    // 멈추느라 답하지 못한 사용자 글: 계정 카드가 받아 둔 것, 앱에서 계정을 고를 때 카드에서 넘어온 것, 아래 0)에서 되돌아온 것
    let pending = given || carryPending;
    carryPending = "";
    // 돌아올 곳으로 바꾸면 '떠난 계정' 기록을 바로 지움. 다음 주기 확인까지 남겨 두면, 돌아온 직후 다시 95%를 넘을 때
    // 묻지 않고 또 떠났다(11-24 실제 시험)
    if (back) setTabOpt("@ai_account_away", "");
    switching = true;
    showAccount("@ai_account_next", want);
    showAccount("@ai_account_phase", "switch");
    try {
      if (hasConv) {
        // 0) 일하는 중이면 Esc 로 멈춤(사용자 결정 11-18: 남은 5%로 문서를 써야 하므로 답이 끝나기를 기다리지 않음)
        if (!doneScreen()) {
          const wasEmpty = inputEmpty(screenNow());
          tmux("send-keys", "-t", pane, "Escape");
          await waitFor(doneScreen, 30_000);
          // 답이 나오기 전에 멈췄으면 방금 보낸 글이 입력창에 되돌아옴(11-18 확인) → 그 글은 인수인계로 넘기고 입력창을 비움
          await sleepMs(500);
          const restored = await restoredAfterEsc(wasEmpty);
          logHook(`계정 전환: 멈춘 뒤 입력창 '${String(inputLine(screenNow()) ?? "(없음)").slice(0, 40)}' · 되돌아온 글 '${String(restored ?? "").slice(0, 40)}'`);
          if (restored) {
            pending = restored;
            await clearInput();
          }
        }
        if (!(await waitFor(idleScreen, 30_000))) {
          logHook(`계정 전환: 쉬는 화면이 되지 않아 5분 쉼(입력창 '${String(inputLine(screenNow()) ?? "(없음)").slice(0, 40)}')`);
          pauseSwitch(5 * 60_000);
          return;
        }
        // 1) 인수인계 문서: 답으로 받아 이 연결부가 저장(권한 확인 창에 막히지 않게). 답이 끝나 화면이 3초 쉬면 끝으로 봄.
        //    첫 줄 '# 인수인계' 가 없으면(한도 오류 글 등) 못 받은 것
        broadcast({ t: "notice", text: tr(`${reason} 하던 일을 멈추고 인수인계 문서를 받고 있어요(최대 ${Math.round(HANDOFF_WAIT_MS / 60_000)}분)`, `${reason}; pausing work and getting a handoff note (up to ${Math.round(HANDOFF_WAIT_MS / 60_000)} min)`) });
        const before = conv.lastAnswerText();
        const beforeId = conv.lastAnswerId();
        let doc = null;
        if (await submit(handoffAsk(reason, pending))) {
          let still = 0;
          for (const end = Date.now() + HANDOFF_WAIT_MS; Date.now() < end; ) {
            await sleepMs(1000);
            readNew(false);
            const text = conv.lastAnswerText();
            // 떠나는 계정이 이미 한도에 걸림: 문서는 오지 않으니 기다리지 않고 아래에서 그 창을 닫은 뒤 앞 대화 기록으로 이어 감.
            // 오류는 인수인계를 물은 뒤 새로 온 답만 본다(번호로 가림: 앞 답도 같은 한도 오류 글일 수 있음. 두 번째부터는 창 없이 글만 뜸)
            const id = conv.lastAnswerId();
            if (limitStopped(screenNow(), id && id !== beforeId ? conv.lastAnswerError() : null)) {
              logHook("계정 전환 인수인계: 떠나는 계정이 한도에 걸려 기다리지 않음");
              broadcast({ t: "notice", text: tr(`${other} 계정이 사용 한도에 걸려 인수인계 문서를 쓸 수 없어요. 앞 대화 기록으로 이어 가게 할게요`, `The ${other} account hit its limit and can't write a handoff note. It will continue from the previous transcript`) });
              break;
            }
            still = text && text !== before && doneScreen() ? still + 1 : 0;
            if (still >= 3) {
              doc = handoffDoc(text);
              break;
            }
          }
        }
        if (!doneScreen()) {
          tmux("send-keys", "-t", pane, "Escape");   // 시간 안에 다 쓰지 못함 → 멈춤
          await waitFor(doneScreen, 30_000);
          // 답이 나오기 전이었으면(예: 한도가 다 차 재시도만 함) 인수인계 요청 글이 입력창에 되돌아옴 → 우리가 넣은 글이니 지움
          await sleepMs(500);
          readNew(false);
          if (!inputEmpty(screenNow()) && restoredPrompt(inputLine(screenNow()), conv.lastPrompt())) await clearInput();
        }
        if (doc) docPath = saveHandoff(proc.cwd || process.cwd(), handoffWithEarlier(handoffWithPending(doc, pending), earlier?.docPath));
        logHook(`계정 전환 인수인계: ${docPath ?? "받지 못함"}`);
        // 2) 대화 비우기(사용자가 정한 순서: /clear → 종료 → 계정 변경 → 다시 실행)
        if (!(await typeSlash("/clear"))) {
          pauseSwitch(5 * 60_000);
          broadcast({ t: "notice", text: tr(`계정을 바꾸려다 맥 입력창에 글이 있어 멈췄어요. 5분 뒤 다시 해 볼게요.${docNote()}`, `Stopped switching accounts because there's text in the Mac input box. Trying again in 5 minutes.${docNote()}`) });
          return;
        }
        await sleepMs(1000);
        await waitFor(idleScreen, 15_000);
        // 대화를 비웠으니 새 계정으로 켜기 전에 멈추면 문서를 잃지 않게 남김(켜면 지움)
        saveLeft({ want, account: proc.account, args, cwd: proc.cwd || process.cwd(), docPath, transcript: prevTranscript, reason });
      }
      // 3) /exit (조용히 멈추지 않게 늘 알림: 11-24 실제 시험에서 남은 글 때문에 여기서 아무 말 없이 멈췄다)
      if (!(await typeSlash("/exit"))) {
        logHook("계정 전환: 입력창에 글이 있어 /exit 를 치지 못함");
        pauseSwitch(5 * 60_000);
        broadcast({ t: "notice", text: tr(`계정을 바꾸려다 맥 입력창에 글이 있어 멈췄어요. 5분 뒤 다시 해 볼게요.${docNote()}`, `Stopped switching accounts because there's text in the Mac input box. Trying again in 5 minutes.${docNote()}`) });
        return;
      }
      // 3-1) 끄면 멈추는 작업(예약 작업 등)이 있으면 Claude Code 가 묻는 창을 띄움 → 폰에 묻고 답을 기다림(사용자 결정 12-01 '폰에 먼저 묻기').
      //      예약 작업은 모드 줄에 보이지 않아 위에서 기다리지 못한다(12-01 koti 탭: 15초 뒤 Esc 로 물러나 대화만 비운 채 멈춤)
      let stopped = [];
      await waitFor(() => SHELL_RE.test(paneCmd()) || !!exitWorkDialog(screenNow()), 15_000);
      const ew = SHELL_RE.test(paneCmd()) ? null : exitWorkDialog(screenNow());
      if (ew) {
        // 멈출 작업도 남은 전환에 적어 둠: 답하기 전에 꺼져도(맥·폰 화면 카드에서 끄기) 새 세션에 알림
        const left0 = hasConv ? readLeft() : null;
        if (left0) saveLeft({ ...left0, tasks: ew.tasks });
        const r = await askExitWork(ew, { cur: proc.account, want, cleared: hasConv });
        logHook(`계정 전환: 끄기 창 답 ${r}`);
        if (r === "stay" || r === "mac-stay") return void (await stayOnExitWork(proc, { mac: r === "mac-stay", want }));
        if (r === "stop") stopped = ew.tasks;
      }
      if (!(await waitFor(() => SHELL_RE.test(paneCmd()), 15_000))) {
        logHook(`계정 전환: 15초 안에 끄지 못함(화면 끝 '${screenNow().split("\n").filter((l) => l.trim()).slice(-2).join(" / ").slice(0, 160)}')`);
        if (ESC_CANCEL.test(screenNow())) tmux("send-keys", "-t", pane, "Escape");
        pauseSwitch(30 * 60_000);
        broadcast({ t: "notice", text: tr(`${name} 계정으로 바꾸려고 Claude Code 를 끄지 못했어요. 30분 뒤 다시 해 볼게요.${docNote()}`, `Couldn't quit Claude Code to switch to the ${name} account. Trying again in 30 minutes.${docNote()}`) });
        return;
      }
      await sleepMs(400);
      // 4) 정한 계정으로 새 대화로 켬(claude-as.sh)
      const { typed, up, now } = await launchAs(want, args);
      if (!typed) {
        pauseSwitch(6 * 3600_000);   // Claude Code 가 꺼진 채 남는 실패라 다시 켜도 한동안 시도하지 않음
        broadcast({ t: "notice", text: tr(`Claude Code 를 끈 뒤 셸에 다시 켜는 명령을 넣지 못했어요. 맥에서 claude 로 다시 켜 주세요.${docNote()}`, `Quit Claude Code but couldn't type the restart command into the shell. Start claude again on the Mac.${docNote()}`) });
        notifyPhone("error", tr("Claude Code 계정 전환 실패", "Claude Code account switch failed"), tr(`'${tabName()}' 탭의 Claude Code 가 꺼졌어요. claude 로 다시 켜 주세요(6시간 동안 다시 시도하지 않아요).${docNote()}`, `Claude Code in the '${tabName()}' tab has quit. Start claude again (no retries for 6 hours).${docNote()}`));
        return;
      }
      if (up) dropLeft();   // 켰으면 남은 전환 없음(문서는 아래에서 새 세션에 넘김)
      const wrong = !!now && now.account !== want;
      const how = !(hasConv || earlier) ? "" : docPath ? tr("(인수인계 문서로 이어 감)", " (continuing from the handoff note)") : tr("(인수인계 문서를 받지 못해 앞 대화 기록으로 이어 감)", " (no handoff note; continuing from the previous transcript)");
      let text;
      if (!up) text = tr(`${name} 계정으로 다시 켜는 데 실패했어요. claude 로 다시 켜 주세요(6시간 동안 다시 바꾸지 않아요).${docNote()}`, `Couldn't restart on the ${name} account. Start claude again (no switching for 6 hours).${docNote()}`);
      else if (wrong) text = tr(`${name} 계정으로 다시 켰는데 ${LABEL[now.account] ?? now.account} 계정으로 켜졌어요. 6시간 동안 다시 바꾸지 않아요${how}`, `Restarted for the ${name} account, but it came up on the ${LABEL[now.account] ?? now.account} account. No switching for 6 hours${how}`);
      else if (manual) text = tr(`앱에서 고른 대로 ${name} 계정으로 다시 켰어요${how}`, `Restarted on the ${name} account as chosen in the app${how}`);
      else if (back) text = tr(`한도가 풀려 ${pin ? "고른 " : ""}${name} 계정으로 돌아왔어요${how}`, `The limit reset, so it's back on the ${pin ? "chosen " : ""}${name} account${how}`);
      else text = tr(`${pin ? "고른 " : ""}${other} 계정 사용량이 95%를 넘어 ${name} 계정으로 다시 켰어요${how}`, `The ${pin ? "chosen " : ""}${other} account went over 95%, so it restarted on the ${name} account${how}`);
      if (up && stopped.length) text += tr(`. 끄면서 작업 ${stopped.length}개를 멈췄어요(새 세션이 문서를 보고 다시 걸어요)`, `. Quitting stopped ${stopped.length} task(s); the new session sets them up again from the note`);
      broadcast({ t: "notice", text });
      if (!up || wrong) {
        logHook(`계정 전환 실패: ${!up ? "다시 켜지 않음" : `계정이 ${now.account}`}`);
        pauseSwitch(6 * 3600_000);
        notifyPhone("error", tr("Claude Code 계정 전환 실패", "Claude Code account switch failed"), tr(`'${tabName()}' 탭: ${text}`, `'${tabName()}' tab: ${text}`));
      } else if (pin && !manual && !back) {
        // 앱에서 직접 고른 계정을 한도 때문에 떠남: 고른 것과 달라졌으니 폰에도 알림(사용자 결정 11-18)
        notifyPhone("account", tr("Claude Code 계정을 바꿨어요", "Switched the Claude Code account"), tr(`'${tabName()}' 탭: ${text}`, `'${tabName()}' tab: ${text}`));
      }
      // 5) 새 세션에 인수인계 문서(못 받았으면 앞 대화 기록)를 읽고 이어 가라는 글. 계정이 틀리게 켜졌어도 대화는 이미 비웠으니 넣음
      if (up && (hasConv || earlier)) {
        if (!(await waitFor(idleScreen, 20_000)) || !(await submit(handoffResume({ reason, docPath, transcript: hasConv ? prevTranscript : earlier.transcript, stopped })))) {
          noteResumeFail();
          broadcast({ t: "notice", text: tr(`새 세션에 이어 갈 글을 넣지 못했어요. 맥에서 인수인계 문서를 읽게 해 주세요.${docNote() || ` 앞 대화 기록: ${prevTranscript}`}`, `Couldn't give the new session its follow-up message. Have it read the handoff note on the Mac.${docNote() || ` Previous transcript: ${prevTranscript}`}`) });
        }
      } else if (up && pending) {
        // 이어 받을 대화는 없지만(막 켠 세션) 멈추느라 답하지 못한 글이 있음 → 새 세션에 그 글을 그대로 넣음
        if (!(await waitFor(idleScreen, 20_000)) || !(await submit(pending))) broadcast({ t: "notice", text: tr("새 세션에 멈춘 글을 넣지 못했어요. 폰에서 다시 보내 주세요", "Couldn't give the paused message to the new session. Send it again from the phone") });
      }
    } finally {
      switching = false;
      lastActivity = Date.now();
      showAccount("@ai_account_next", "");
      showAccount("@ai_account_phase", "");
    }
  };
  // ── 대화가 뒤 작업으로 넘어감(사용자 결정 12-02 '보라를 지우고 폰에 되돌릴지 묻기') ──
  // 도구가 도는 중에 ctrl+b(tmux 안에서는 두 번)·ctrl+x ctrl+b 를 누르면 Claude Code 2.1.33x 는 대화를 뒤 작업(데몬의 bg 세션)으로 넘기고
  // 이 탭에는 그 작업을 보여 주는 화면·에이전트 목록만 남긴다. 훅은 뒤 작업에서 돌아 이 연결부에 오지 않아, 넘길 때 온 알림 훅의
  // '답을 기다림'(보라)이 그대로 남고 그 뒤 답도 폰에 안 보였다(12-02 ajust 탭, 질문 창에 답하는 순간 눌림).
  // 대화 기록 끝의 'continued-in' 줄과 이 칸 Claude Code 가 그대로 그 대화인지 보고 알아채면, 남은 카드·작업 중 표시를 지우고 폰에 묻는다.
  // 되돌리기: 뒤 작업을 멈추고(claude stop) ctrl+c 두 번으로 끈 뒤 같은 계정·모델·권한 모드로 이어진 대화를 다시 켬(--resume 이 예약 작업도 되살림)
  let parkSize = -1;
  let parkLast = null;
  /** 대화 기록 끝(넘긴 줄 뒤에 비용·기록 줄이 몇 개 붙어 64KB 를 읽음). 크기가 그대로면 앞 결과를 씀 */
  const parkedSid = () => {
    try {
      const size = statSync(transcript).size;
      if (size === parkSize) return parkLast;
      const n = Math.min(size, 65536);
      const buf = Buffer.alloc(n);
      const fd = openSync(transcript, "r");
      try {
        readSync(fd, buf, 0, n, size - n);
      } finally {
        closeSync(fd);
      }
      parkSize = size;
      parkLast = continuedInOf(buf.toString("utf8"));
      return parkLast;
    } catch {
      return null;
    }
  };
  /** 넘어가 있으면 {sid(이어진 대화), job(뒤 작업 번호), proc}. 끄면서 넘긴 것(뒤로 옮기고 끄기)은 칸에 Claude Code 가 없어 아님(연결부도 곧 끝남) */
  const parkedNow = () => {
    if (!transcript) return null;
    const sid = parkedSid();
    if (!sid) return null;
    let proc = null;
    try {
      proc = claudeProc();
    } catch {
      return null;
    }
    if (!proc || proc.sessionId !== basename(transcript).replace(/\.jsonl$/, "")) return null;
    return { sid, job: proc.parked || sid.slice(0, 8), proc };
  };
  const parkAskDone = () => {
    if (!parkAsk) return;
    broadcast({ t: "question-done", id: parkAsk.id });
    parkAsk = null;
    if (!approvals.size && !questions.size && !screenAsk && !accountAsk && !exitAsk && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(viewing() ? "" : "yourturn");
  };
  const openParkAsk = (p) => {
    // 넘어간 대화의 카드·작업 중 표시는 이제 이 탭과 상관없음(그 질문·승인은 뒤 작업 화면에서만 답할 수 있음)
    clearCards();
    screenAskDone();
    if (working) {
      working = false;
      workSince = null;
      broadcast({ t: "working", value: false });
    }
    const id = `cc-p-${Date.now()}`;
    const card = parkedCard();
    parkAsk = { id, sid: p.sid, job: p.job, item: { id, question: card.question, options: card.options, multiSelect: false, since: Date.now() } };
    broadcast({ t: "question", question: parkAsk.item });
    setStatus("asking");
    logHook(`대화가 뒤 작업으로 넘어감(${p.job}, 이어진 대화 ${p.sid.slice(0, 8)}): 탭으로 되돌릴지 폰에 물음`);
    askNotify("choice", tr("대화가 뒤 작업으로 넘어갔어요", "The conversation moved to the background"), tr("탭으로 되돌릴지 골라 주세요", "Choose whether to bring it back to the tab"));
  };
  /** claude-as.sh <계정> <claude 하위 명령…>(뒤 작업 멈추기 등). 연결부를 띄운 곳에 따라 PATH 에 claude 가 없을 수 있어 기본 설치 자리를 앞에 둠 */
  const runAs = (account, args, ms) => new Promise((resolve) => {
    execFile("/bin/sh", [join(dirname(SELF_PATH), "claude-as.sh"), account, ...args],
      { encoding: "utf8", timeout: ms, env: { ...process.env, PATH: `${HOME}/.local/bin:${process.env.PATH ?? "/usr/bin:/bin"}` } },
      (err, out, errOut) => resolve({ ok: !err, out: String(out ?? "").trim(), err: String(errOut || err?.message || "").trim() }));
  });
  const restoreParked = async (a) => {
    const hint = tr(`맥에서 ctrl+c 두 번으로 끈 뒤 claude --resume ${a.sid} 로 켜 주세요`, `On the Mac, press ctrl+c twice, then start claude --resume ${a.sid}`);
    const fail = (why, text) => {
      logHook(`뒤 작업 되돌리기 실패: ${why}`);
      broadcast({ t: "notice", text });
      notifyPhone("error", tr("대화를 탭으로 되돌리지 못했어요", "Couldn't bring the conversation back"), tr(`'${tabName()}' 탭: ${text}`, `'${tabName()}' tab: ${text}`));
    };
    const p = parkedNow();
    if (!p || p.sid !== a.sid) return void logHook("뒤 작업 되돌리기: 이미 넘어간 상태가 아님(맥에서 되돌림)");
    const args = relaunchArgs(p.proc.args, permMode);
    if (!args) return void fail("켤 때 옵션을 모름", tr(`켤 때 옵션을 알 수 없어 되돌리지 못했어요. ${hint}`, `The launch options are unknown, so it wasn't brought back. ${hint}`));
    const launch = parkedResumeArgs(args, conv.model(), a.sid);
    switching = true;   // 끌 때 오는 대화 끝 훅으로 연결부가 끝나지 않게(계정 전환과 같음)
    try {
      logHook(`뒤 작업 되돌리기: ${a.job} 멈춤 → 끄고 ${p.proc.account} 로 ${a.sid.slice(0, 8)} 다시 켬`);
      broadcast({ t: "notice", text: tr("뒤 작업을 멈추고 대화를 이 탭으로 되돌리는 중이에요", "Stopping the background session and bringing the conversation back to this tab") });
      const st = await runAs(p.proc.account, ["stop", a.job], 30_000);
      if (!st.ok) return void fail(`claude stop ${a.job}: ${st.err.slice(0, 160)}`, tr(`뒤 작업을 멈추지 못해 그대로 뒀어요. 맥 화면에서는 계속 쓸 수 있어요`, `Couldn't stop the background session, so it was left as is. It keeps working on the Mac screen`));
      await sleepMs(1500);
      tmux("send-keys", "-t", pane, "C-c");
      await sleepMs(400);
      tmux("send-keys", "-t", pane, "C-c");
      if (!(await waitFor(() => SHELL_RE.test(paneCmd()), 15_000))) {
        return void fail(`15초 안에 끄지 못함(화면 끝 '${screenNow().split("\n").filter((l) => l.trim()).slice(-2).join(" / ").slice(0, 160)}')`,
          tr(`뒤 작업은 멈췄는데 탭의 Claude Code 를 끄지 못했어요. ${hint}`, `Stopped the background session, but couldn't quit Claude Code in the tab. ${hint}`));
      }
      await sleepMs(400);
      const { typed, up, now } = await launchAs(p.proc.account, launch);
      if (!typed || !up) return void fail(typed ? "다시 켠 Claude Code 가 뜨지 않음" : "다시 켜는 명령을 넣지 못함", tr(`Claude Code 를 끈 뒤 다시 켜지 못했어요. 맥에서 claude --resume ${a.sid} 로 켜 주세요`, `Quit Claude Code but couldn't restart it. On the Mac, start claude --resume ${a.sid}`));
      const same = now?.sessionId === a.sid;
      logHook(`뒤 작업 되돌리기: ${same ? "됨" : `다른 대화로 켜짐(${String(now?.sessionId ?? "모름").slice(0, 8)})`}`);
      broadcast({ t: "notice", text: same ? tr("대화를 이 탭으로 되돌렸어요", "The conversation is back in this tab")
        : tr(`다시 켰는데 다른 대화로 켜졌어요. 맥에서 /resume 으로 ${a.sid} 를 골라 주세요`, `Restarted, but a different conversation opened. On the Mac, pick ${a.sid} with /resume`) });
    } finally {
      switching = false;
      lastActivity = Date.now();
    }
  };
  const answerParkAsk = (o) => {
    const a = parkAsk;
    if (!a) return;
    parkAskDone();
    const pick = String((Array.isArray(o.answers) ? o.answers : [])[0] ?? "");
    if (o.cancel !== true && pick === a.item.options[0].label) return void restoreParked(a);
    logHook(`뒤 작업 카드: ${o.cancel === true ? "취소" : "그대로 둠"}`);
  };
  setInterval(() => {
    if (switching) return;
    const p = parkedNow();
    if (!p) {
      if (!parkedJob) return;
      parkedJob = "";
      if (parkAsk) {
        logHook("뒤 작업으로 넘어간 대화가 탭에 돌아옴(맥에서)");
        parkAskDone();
      }
      return;
    }
    if (p.job === parkedJob) return;   // 이미 물음('그대로 두기'면 다시 묻지 않음)
    parkedJob = p.job;
    openParkAsk(p);
  }, Number(process.env.PI_REMOTE_PARK_TICK_MS ?? 10_000));

  /** 계정 판정에 쓸 모델: 대화 기록의 모델, 아직 없으면(막 켬·첫 답이 한도 오류) 켤 때 준 --model, 그것도 없으면 판정이 설정의 기본 모델을 씀 */
  const modelNow = (proc) => conv.model() ?? (String(proc?.args ?? "").match(/(?:^|\s)--model[= ](\S+)/) ?? [])[1] ?? "";
  // ── 95%를 넘으면 묻기(사용자 결정 11-24: 저절로 바꾸지 않고, 하던 일을 멈춘 뒤 그대로 쓸지·어느 계정으로 바꿀지 폰에 묻는다) ──
  // 95%는 계정 전체 한도(5시간·주간)만 본다. 쉬는 탭은 다음 글을 보내 일이 시작될 때 묻는다(쓰지 않는 탭에 알림이 가지 않게).
  // 답은 탭 옵션에 적어 연결부가 새로 떠도 이어진다:
  //   @ai_account_keep: 그대로 쓰기로 한 계정. 다시 묻지 않다가 한도가 꽉 차 멈추면 다시 묻는다. 그 계정의 한도가 풀리면(RESET_BELOW 아래) 지움
  //   @ai_account_away: 바꾸기로 해 떠난 계정. 그 계정의 한도가 풀리면(RESET_BELOW 아래) 쉴 때 저절로 돌아오고(사용자 결정 11-24) 돌아오면 지움
  const tabOpt = (key) => String(tmux("show-options", "-w", "-v", "-t", pane, key) ?? "").trim();
  const setTabOpt = (key, v) => (v ? tmux("set-option", "-w", "-t", pane, key, v) : tmux("set-option", "-w", "-u", "-t", pane, key));
  let switchQueued = false;   // 카드에서 바꾸기를 골라 전환을 시작하는 중
  let carryPending = "";      // 카드가 열린 채 앱에서 계정을 골랐을 때, 카드가 받아 둔 되돌아온 글(다음 전환이 넘겨받음)
  const acctName = (a) => LABEL[a] ?? a;
  // 95%를 넘어 물을 때 바꿀 곳(계정이 셋, 11-25): 원래 계정에 있으면 개인 → 추가 개인·추가 개인 → 개인·회사 → 개인, 바꿔 간 계정이면 원래 계정으로
  const targetOf = (proc) => switchTarget(proc.account, baseAccount(proc.cwd || process.cwd(), accountPin()));
  const accountAway = () => {
    const v = tabOpt("@ai_account_away");
    return isAccount(v) ? v : "";
  };
  const accountAskDone = () => {
    if (!accountAsk) return;
    if (accountAsk.item) broadcast({ t: "question-done", id: accountAsk.id });
    accountAsk = null;
    if (!approvals.size && !questions.size && !screenAsk && tmux("show-options", "-w", "-v", "-t", pane, "@pi_status") === "asking") setStatus(working ? "working" : viewing() ? "" : "yourturn");
  };
  /** 카드 열기. 일하는 중이면 먼저 Esc 로 멈춘다(답이 나오기 전이면 보낸 글이 입력창에 되돌아옴 → 답에 따라 다시 보내거나 인수인계로 넘김).
   *  limitHit: 이미 한도에 걸려 멈춤(꽉 참) → 멈추지 않고 바로 물음 */
  const openAccountAsk = async (proc, { util, reset, limitHit = false }) => {
    const cur = proc.account;
    const other = targetOf(proc);
    const id = `cc-a-${Date.now()}`;
    accountAsk = { id, cur, other, pending: "", inInput: false, interrupted: false, limitHit, item: null };
    if (!limitHit && !doneScreen()) {
      const wasEmpty = inputEmpty(screenNow());
      tmux("send-keys", "-t", pane, "Escape");
      await waitFor(doneScreen, 30_000);
      await sleepMs(500);
      accountAsk.interrupted = true;
      const restored = await restoredAfterEsc(wasEmpty);
      if (restored) {
        accountAsk.pending = restored;
        accountAsk.inInput = true;
      }
      // 사용자가 멈춘 것이 아니라 Stop 훅이 오지 않으므로 여기서 쉬는 중으로
      working = false;
      workSince = null;
      broadcast({ t: "working", value: false });
    }
    const card = accountCard({ cur, other, util, reset, otherUtil: accountTotal(other).util, limitHit, otherIsBase: other === baseAccount(proc.cwd || process.cwd(), accountPin()) });
    accountAsk.item = { id, question: card.question, options: card.options, multiSelect: false, since: Date.now() };
    screenAskDone();
    broadcast({ t: "question", question: accountAsk.item });
    setStatus("asking");
    logHook(`계정 카드: ${cur} ${Math.round(util * 100)}%${limitHit ? " 한도에 걸려 멈춤" : ""}${accountAsk.inInput ? " · 되돌아온 글 있음" : ""}`);
    askNotify("choice", limitHit ? tr(`${acctName(cur)} 계정이 한도에 걸려 멈췄어요`, `The ${acctName(cur)} account hit its limit and stopped`) : tr(`${acctName(cur)} 계정 사용량이 ${Math.round(util * 100)}%예요`, `The ${acctName(cur)} account is at ${Math.round(util * 100)}%`), tr("그대로 쓸지, 다른 계정으로 바꿀지 골라 주세요", "Choose whether to keep going or switch accounts"));
  };
  /** 되돌아온 글을 다시 보냄: 입력창에 그대로 있으면 Enter(붙여 넣은 글·사진도 그대로), 안 되면 비우고 글로 다시 넣음 */
  const resendRestored = async (text) => {
    if (restoredPrompt(inputLine(screenNow()), text)) {
      tmux("send-keys", "-t", pane, "Enter");
      if (await waitFor(() => screenBusy(screenNow()), 5000)) return true;
    }
    await clearInput();
    return submit(text);
  };
  /** 계정 카드의 답. 취소는 계정을 정하지 않음(다음 글을 보낼 때 다시 물음). 되돌아온 글은 입력창에서 지우고 보내지 않았다고 알림:
   *  남겨 두면 폰에서 보낸 다음 글이 그 뒤에 붙어 함께 나간다(붙여 넣기는 입력창 글 뒤에 들어감) */
  const answerAccountAsk = (o) => {
    const a = accountAsk;
    if (!a?.item) return;
    accountAskDone();
    const pick = String((Array.isArray(o.answers) ? o.answers : [])[0] ?? "");
    if (o.cancel === true || !pick) {
      logHook("계정 카드: 취소");
      if (a.inInput) {
        void clearInput();
        broadcast({ t: "notice", text: tr(`계정을 정하지 않아 보낸 글은 보내지 않았어요('${a.pending.replace(/\s+/g, " ").slice(0, 40)}…'). 다시 보내면 그때 다시 물어요`, `No account was chosen, so your message wasn't sent ('${a.pending.replace(/\s+/g, " ").slice(0, 40)}…'). Send it again to be asked again`) });
      }
      return;
    }
    let proc = null;
    try {
      proc = claudeProc();
    } catch {
      proc = null;
    }
    if (!proc || proc.account !== a.cur) return void broadcast({ t: "notice", text: tr("그사이 계정이 바뀌어 그대로 둬요", "The account changed in the meantime, so it's left as is") });
    const pin = accountPin();
    const base = baseAccount(proc.cwd || process.cwd(), pin);
    if (pick === a.item.options[1].label) {
      const to = a.other;
      setTabOpt("@ai_account_away", to === base ? "" : base);
      // 바꿀 계정도 95%를 넘었는데 골랐으면 그 계정은 그대로 쓰기로 한 것(켜자마자 다시 묻지 않게)
      setTabOpt("@ai_account_keep", accountTotal(to).util >= THRESHOLD ? to : "");
      logHook(`계정 카드: ${to} 로 바꾸기`);
      switchQueued = true;   // 아래에서 바꾸기 전에 주기 확인이 같은 전환을 또 시작하지 않게
      void (async () => {
        try {
          if (a.inInput) await clearInput();   // 되돌아온 글은 인수인계 문서로 넘김
          const why = tr(`${acctName(a.cur)} ${a.limitHit ? "계정이 한도에 걸려" : "계정 사용량이 95%를 넘어"} 고른 대로 ${acctName(to)} 계정으로 바꾸려고`, `The ${acctName(a.cur)} account ${a.limitHit ? "hit its limit" : "went over 95%"}; switching to the ${acctName(to)} account as chosen`);
          await switchAccount(to, proc, { pin, manual: true, pending: a.pending, why });
        } finally {
          switchQueued = false;
        }
      })();
      return;
    }
    setTabOpt("@ai_account_keep", a.cur);
    logHook("계정 카드: 그대로");
    if (a.limitHit) return void broadcast({ t: "notice", text: tr(`${acctName(a.cur)} 계정 그대로 둬요. 한도가 풀린 뒤 이어 가 주세요`, `Keeping the ${acctName(a.cur)} account. Continue after the limit resets`) });
    broadcast({ t: "notice", text: tr(`${acctName(a.cur)} 계정을 그대로 써요. 한도가 꽉 차 멈추면 다시 물어요`, `Keeping the ${acctName(a.cur)} account. If it stops at the full limit, you're asked again`) });
    void (async () => {
      const sent = a.inInput ? await resendRestored(a.pending)
        : a.interrupted ? await submit(tr(`[계정] 사용량이 95%를 넘어 잠깐 멈췄지만 ${acctName(a.cur)} 계정을 그대로 쓰기로 했습니다. 멈춘 일을 이어서 해 주세요.`, `[Account] Paused briefly at over 95% usage, but the user chose to keep the ${acctName(a.cur)} account. Please continue the paused work.`)) : true;
      if (!sent) broadcast({ t: "notice", text: tr("이어 가라는 글을 넣지 못했어요. 폰에서 '계속'이라고 보내 주세요", "Couldn't send the message to continue. Send 'continue' from the phone") });
    })();
  };
  /** 지금 계정이 95%를 넘었으면(그대로 쓰기로 하지 않았고 바꿀 계정이 있고 일하는 중이면) 묻기 */
  const askTick = (proc) => {
    const cur = proc.account;
    const keep = tabOpt("@ai_account_keep");
    const t = accountTotal(cur);
    if (t.util < THRESHOLD) {
      // 풀림(초기화): 다음에 넘으면 다시 물음. 95% 언저리에서 94·95 가 오가는 것은 풀린 것이 아님(RESET_BELOW, 12-01)
      if (keep === cur && t.util < RESET_BELOW) setTabOpt("@ai_account_keep", "");
      return;
    }
    if (keep === cur) return;
    const scr = screenNow();
    if (!(working || screenBusy(scr))) return;   // 쉬는 탭은 다음 글을 보낼 때
    if (compactSince || approvals.size || questions.size || limitAsk || screenAsk || dialogOpen(scr)) return;
    if (!hasToken(targetOf(proc))) return;   // 바꿀 계정의 토큰이 없음(계정을 하나만 씀 등): 물어도 소용없음
    void openAccountAsk(proc, t);
  };

  let waitNoted = "";   // 마지막으로 기록한, 전환을 기다리는 까닭
  const accountTick = () => {
    if (switching || switchQueued || accountAsk || parkedJob) return;   // 뒤 작업으로 넘어간 동안은 탭 화면이 에이전트 목록이라 끄고 켤 수 없음
    let proc;
    try {
      proc = claudeProc();
    } catch {
      return;
    }
    if (!proc) return;
    showAccount("@ai_account", proc.account);
    const pin = accountPin();
    const cwd = proc.cwd || process.cwd();
    const away = accountAway();
    const want = desiredAccount(cwd, pin, away);
    if (want === proc.account) {
      manualAt = 0;
      waitNoted = "";
      showAccount("@ai_account_next", "");
      showAccount("@ai_account_phase", "");
      if (away && proc.account === baseAccount(cwd, pin)) setTabOpt("@ai_account_away", "");   // 돌아옴
      askTick(proc);
      return;
    }
    showAccount("@ai_account_next", want);
    showAccount("@ai_account_phase", "wait");
    const manual = manualAt > 0;
    // 기다리는 까닭을 바뀔 때마다 기록(12-01: 앱에서 고른 전환이 몇 분씩 시작되지 않았는데 까닭을 알 수 없었다)
    const hold = (why) => {
      if (why !== waitNoted) logHook(`계정 전환 기다림(${want}${manual ? ", 앱에서 고름" : ""}): ${why}`);
      waitNoted = why;
    };
    // 압축하는 중에도 끄지 않음: 쉬다가 하는 압축은 작업 중이 아닌 채로 1~2분 돈다(끄면 그 압축이 버려짐)
    if (!manual && Date.now() < switchPausedUntil) return hold("실패 뒤 쉬는 때");
    if (compactSince || approvals.size || questions.size) return hold(compactSince ? "압축 중" : "승인·질문 창");
    if (!working && !manual && Date.now() - lastActivity < SWITCH_IDLE_MS) return hold("쉬기를 기다림");
    const scr = screenNow();
    // 일하는 중에는 돌아올 곳(고른 계정·폴더 기본)을 떠날 때(95% 넘음)만 멈추고 바꿈(사용자 결정 11-18).
    // 돌아올 때와 앱에서 고른 때는 하던 일이 끝날 때까지 기다림(사용자 결정 11-18: '끝나면 바꾸기').
    // 글을 막 보낸 순간에는 '글을 받음' 훅이 아직 안 와 working 이 거짓일 수 있어 화면의 작업 표시도 본다
    // (11-19 시험: 그 순간 고른 요청이 쉬는 것으로 보고 인수인계 없이 꺼서 쓰던 답이 사라짐)
    if ((manual || want === baseAccount(cwd, pin)) && (working || screenBusy(scr))) return hold(working ? "일하는 중" : "화면에 작업 표시");
    // 한도에 걸려 '저절로 이어 감'으로 기다리는 줄에도 'Esc to cancel' 이 있어 그것으로는 막지 않음(진짜 확인·질문 창만. 11-22)
    if (dialogOpen(scr)) return hold("맥 화면에 창");
    if (!readMode()) return hold("모드 줄이 안 보임");
    if (!inputEmpty(scr)) return hold(`입력창에 글('${String(inputLine(scr) ?? "(입력창 없음)").slice(0, 40)}')`);
    // 뒤에서 도는 작업(셸·초안)이 있으면 끝날 때까지 기다림: 끄면 그 작업이 같이 죽는다(11-13 회사 탭의 23:33 대기 같은 것)
    const bg = backgroundShown(scr);
    if (bg || runsCommand(proc.pid)) return hold(bg ? `뒤에서 도는 작업(${bg})` : "명령을 돌리는 중");
    waitNoted = "";
    manualAt = 0;   // 앱 요청은 한 번만 서두름: 실패하면 평소처럼 쉬는 때를 따름(실패한 전환을 되풀이하지 않게)
    void switchAccount(want, proc, { pin, manual });
  };
  setInterval(accountTick, SWITCH_TICK_MS);
  setTimeout(accountTick, 3000);   // 켜자마자 앱에 지금 계정을 알림
  /** 앱에서 이 탭의 계정을 고름(account: work | personal | personal2 | auto) */
  const pickAccount = (account, sock) => {
    const pin = isAccount(account) ? account : "";
    if (pin && !hasToken(pin)) return void write(sock, { t: "notice", text: tr(`이 맥에 ${LABEL[pin]} 계정 토큰이 없어 ${LABEL[pin]} 계정을 고를 수 없어요`, `There's no ${LABEL[pin]} account token on this Mac, so the ${LABEL[pin]} account can't be chosen`) });
    if (pin) tmux("set-option", "-w", "-t", pane, "@ai_account_pin", pin);
    else tmux("set-option", "-w", "-u", "-t", pane, "@ai_account_pin");
    // 직접 고른 것이 앞선다: 95% 카드의 답(떠난 계정)은 지우고, 95%를 넘은 계정을 골랐으면 그대로 쓰기로 한 것(바로 다시 묻지 않게)
    setTabOpt("@ai_account_away", "");
    setTabOpt("@ai_account_keep", pin && accountTotal(pin).util >= THRESHOLD ? pin : "");
    // 계정 카드가 열려 있었으면 이 고르기가 그 답: 카드를 닫고, 카드가 받아 둔 되돌아온 글은 아래에서 다시 보내거나 전환에 넘김
    let carry = "";
    if (accountAsk?.item) {
      const a = accountAsk;
      accountAskDone();
      if (a.inInput) carry = a.pending;
    }
    let proc = null;
    try {
      proc = claudeProc();
    } catch {
      proc = null;
    }
    if (!proc) return void write(sock, { t: "notice", text: tr("셸에서 켠 Claude Code 가 아니라 계정을 바꿀 수 없어요. 고른 계정은 다음에 켤 때부터 써요", "This Claude Code wasn't started from a shell, so the account can't be switched. The chosen account is used from the next start") });
    const want = desiredAccount(proc.cwd || process.cwd(), pin);
    const name = (a) => LABEL[a] ?? a;
    let text;
    if (want === proc.account) {
      text = pin ? tr(`이미 ${name(want)} 계정이에요. 이 탭은 앞으로 ${name(want)} 계정을 써요(한도가 95%를 넘으면 물어봐요)`, `Already on the ${name(want)} account. This tab will keep using it (you're asked if it goes over 95%)`) : tr("이 탭은 다시 자동(폴더 기준)으로 계정을 골라요. 지금 계정 그대로예요", "This tab picks its account automatically again (by folder). The current account stays");
      if (carry) {
        // 이 계정을 그대로 쓰기로 한 것: 멈춘 글을 다시 보냄(지금 계정이 95%를 넘었으면 위에서 '그대로 쓰기'로 적었음)
        if (accountTotal(proc.account).util >= THRESHOLD) setTabOpt("@ai_account_keep", proc.account);
        void resendRestored(carry);
      }
    } else {
      manualAt = Date.now();
      switchPausedUntil = 0;   // 직접 고른 것이니 실패 뒤 쉬는 때도 무시
      const why = pin ? "" : tr("(자동: 폴더 기준) ", "(Auto: by folder) ");
      text = working || screenBusy(screenNow()) || questions.size || approvals.size
        ? tr(`${why}지금 일이 끝나면 ${name(want)} 계정으로 바꿔요. 인수인계 문서를 쓰게 한 뒤 대화를 비우고 새로 켜요`, `${why}Switches to the ${name(want)} account when the current work finishes. It writes a handoff note, clears the conversation and restarts`)
        : tr(`${why}곧 ${name(want)} 계정으로 바꿔요. 인수인계 문서를 쓰게 한 뒤 대화를 비우고 새로 켜요`, `${why}Switching to the ${name(want)} account shortly. It writes a handoff note, clears the conversation and restarts`);
      if (carry) {
        // 되돌아온 글은 입력창에서 비우고(남아 있으면 전환이 기다림) 전환이 인수인계 문서·새 세션에 넘김.
        // 전환은 다 비운 뒤에 시작: 같이 돌면 비우기가 막 붙여 넣은 인수인계 요청 글까지 지웠다(11-24 실제 시험 13번)
        carryPending = carry;
        broadcast({ t: "notice", text });
        void clearInput().then(() => accountTick());
        return;
      }
    }
    broadcast({ t: "notice", text });
    accountTick();
  };

  // ── 모델 전용 한도(예: Fable)에 걸려 멈추면 다른 모델로 이어 갈지 폰에서 고르기(사용자 요청 11-22) ──
  // 마지막 답이 그 한도 오류이고 맥이 그 일로 멈춰 있을 때(한도 창·'저절로 이어 감' 대기·멈춤) 카드를 한 번 연다.
  // 다른 계정이 그 모델을 쓸 수 있으면 계정 자동 전환이 맡으므로 열지 않는다(11-22: 두 계정 모두 Fable 한도가 참)
  const LIMIT_WAITING = /continuing\s+automatically\s+at/i;
  let limitAskedFor = null;   // 카드를 연 오류 답의 번호(같은 오류에는 한 번만. 취소해도 다시 열지 않음)
  let accountAskedFor = null;   // 전체 한도로 멈춰 계정 카드를 연 오류 답의 번호(같은 오류에는 한 번만)
  setInterval(() => {
    if (switching || switchQueued || accountAsk) return;
    const scr = screenNow();
    // 일하는 중(진행 표시)에는 보지 않음: 한도 상황이 아니고, 이때 기록을 읽으면 계정 전환이 글을 막 보낸 순간에
    // 멈추는 흐름과 겹쳐 되돌아온 글을 놓쳤다(11-22 계정 전환 실제 시험 10번이 가끔 실패)
    if (!limitStopped(scr, null) && !LIMIT_WAITING.test(scr) && screenBusy(scr)) return;
    readNew(false);
    const errId = conv.lastAnswerId();
    const err = conv.lastAnswerError();
    const lim = modelLimit(err);
    // 전체 한도(모든 모델)에 걸려 멈춤 → 계정 카드(사용자 결정 11-24: '그대로'를 골랐어도 꽉 차 멈추면 다시 묻기)
    if (!lim && limitStopped(null, err) && errId && accountAskedFor !== errId && !limitAsk && !approvals.size && !questions.size) {
      let p = null;
      try {
        p = claudeProc();
      } catch {
        p = null;
      }
      const t = p ? accountTotal(p.account) : null;
      if (p && totalLimitStopped(err, scr, t.util) && hasToken(targetOf(p))) {
        accountAskedFor = errId;
        void openAccountAsk(p, { util: t.util, reset: t.reset, limitHit: true });
      }
      return;
    }
    let proc = null;
    try {
      proc = lim ? claudeProc() : null;
    } catch {
      proc = null;   // 계정을 모르면 화면만 보고 정함
    }
    // 한도 창·대기 화면이면 그것이 증거. 멈춘 채 쉬는 화면이면 공유 사용량으로 아직 한도인지 봄(이미 풀렸는데 묻지 않게)
    const onScreen = limitStopped(scr, null) || LIMIT_WAITING.test(scr);
    const stopped = !!lim && (onScreen || (doneScreen() && (!proc || accountUsage(proc.account, modelNow(proc)) >= THRESHOLD)));
    if (limitAsk && (!stopped || limitAsk.errId !== errId)) limitAskDone();   // 맥에서 먼저 풀었거나 새 글이 들어감
    if (!stopped || limitAsk || limitAskedFor === errId || approvals.size || questions.size) return;
    if (proc && desiredAccount(proc.cwd || process.cwd(), accountPin(), accountAway()) !== proc.account) return;   // 계정 전환이 맡음
    limitAskedFor = errId;
    screenAskDone();
    // 풀리는 때는 공유 사용량 파일의 정확한 값(Claude Code 글은 24시간 안이면 '4pm' 처럼 시각만 적음), 없으면 그 글에서 계산
    const resetAt = (proc && limitResetAt(proc.account, lim.family)) || resetFromText(lim.reset);
    const otherAccount = proc ? switchTarget(proc.account, baseAccount(proc.cwd || process.cwd(), accountPin())) : "";
    const otherResetAt = otherAccount ? limitResetAt(otherAccount, lim.family) : null;
    const effort = String(tmux("show-options", "-w", "-v", "-t", pane, "@ai_thinking") ?? "").trim();
    const card = limitCard(lim, { waiting: LIMIT_WAITING.test(scr), resetAt, account: proc?.account ?? "", otherAccount, otherResetAt, effort });
    const id = `cc-l-${Date.now()}`;
    limitAsk = { id, errId, lim, item: { id, question: card.question, options: [], multiSelect: false, since: Date.now(), items: card.items } };
    broadcast({ t: "question", question: limitAsk.item });
    setStatus("asking");
    logHook(`모델 한도 카드: ${lim.family} 한도`);
    askNotify("choice", tr(`${lim.family} 한도에 걸렸어요`, `Hit the ${lim.family} limit`), tr("다른 모델로 바꿔 이어 할지 골라 주세요", "Choose whether to switch models and continue"));
  }, Number(process.env.PI_REMOTE_LIMIT_TICK_MS ?? 3000));

  // ── 로그인이 풀려 멈추면 폰 카드·알림(12-10 사용자 요청: 'Login expired · Please run /login' 이 맥 터미널에만 보여 늦게 알았다) ──
  // 마지막 답이 그 오류이면 한 번 연다(같은 오류 답에는 한 번만, '나중에'를 골라도 다시 열지 않음). 연결부가 켜질 때 이미 있던 오류 답과
  // 화면에 그 뒤로 'Login successful' 이 보이는 것은 열지 않는다(다시 로그인한 뒤 새 글을 보내기 전에 연결부가 다시 켜진 때).
  // 다시 로그인되면(auth_success 알림)·새 글이 들어가면·로그인 창이 뜨면(그 창 카드로 이어 감) 닫는다
  let loginBase;                // 연결부가 대화 기록을 처음 읽었을 때의 마지막 답 번호
  let loginAskedFor = null;     // 카드를 연 오류 답의 번호
  /** 이 탭이 따로 받은 장기 토큰으로 켜졌는지(값은 보지 않고 있는지만) */
  const tabOnToken = () => {
    try {
      const p = claudeProc();
      return !!p && /(^|\s)CLAUDE_CODE_OAUTH_TOKEN=\S/.test(sh("ps", ["eww", "-o", "command=", "-p", p.pid]));
    } catch {
      return false;
    }
  };
  // 기록은 여기서 읽지 않는다(이미 읽힌 것만 봄): 따로 읽으면 훅·작업 중 바로잡기가 기록을 읽는 때와 엇갈렸다(작업 중 바로잡기 시험).
  // 오류 답으로 멈춘 뒤에는 화면이 쉬고 있어 모델 한도 감시가 3초마다 읽어 준다
  setInterval(() => {
    if (switching || switchQueued || !transcript) return;
    const errId = conv.lastAnswerId();
    const err = conv.lastAnswerError();
    if (loginBase === undefined) return void (loginBase = errId);
    const need = !!errId && loginNeeded(err);
    if (loginAsk && (!need || loginAsk.errId !== errId)) loginAskDone();   // 새 글이 들어감
    if (!need || errId === loginBase || loginAskedFor === errId || loginAsk || approvals.size || questions.size) return;
    const scr = screenNow();
    loginAskedFor = errId;
    if (scr.lastIndexOf("Login successful") > scr.lastIndexOf("Please run /login")) return;   // 맥에서 이미 다시 로그인함
    // 오류 답으로 끝난 차례는 끝 훅이 오지 않아 '작업 중'으로 남는다(30초 뒤 바로잡기 전까지 앱에 작업 중). 화면이 쉬고 있으면 지금 내려놓음
    if (working && !screenBusy(scr)) {
      working = false;
      workSince = null;
      broadcast({ t: "working", value: false });
    }
    const token = tabOnToken();
    const card = loginCard(err, { token });
    const id = `cc-g-${Date.now()}`;
    loginAsk = { id, errId, token, item: { id, question: card.question, options: card.options, multiSelect: false, since: Date.now() } };
    broadcast({ t: "question", question: loginAsk.item });
    setStatus("asking");
    logHook(`로그인 카드: ${String(err).slice(0, 60)}${token ? "(장기 토큰 탭이라 알리기만)" : ""}`);
    askNotify("choice", tr("로그인이 풀려 멈췄어요", "Login expired and the tab stopped"), token ? tr("이 탭은 장기 토큰을 새로 받아야 해요", "This tab needs a new long-lived token") : tr("다시 로그인할지 골라 주세요", "Choose whether to log in again"));
  }, Number(process.env.PI_REMOTE_LIMIT_TICK_MS ?? 3000));
  /** 로그인 카드의 답: '다시 로그인'이면 입력창이 비어 있을 때 /login 을 넣는다(이어서 뜨는 로그인 창은 화면 창 카드가 맡음) */
  const answerLoginAsk = (o) => {
    const a = loginAsk;
    if (!a) return;
    loginAskDone();
    const pick = String((Array.isArray(o.answers) ? o.answers : [])[0] ?? "");
    if (o.cancel === true || a.token || pick !== LOGIN_AGAIN) return;
    // 일하는 중인지는 화면으로 본다: 오류 답으로 끝난 차례는 끝 훅이 오지 않아 연결부가 한동안 '작업 중'으로 안다(12-10 0번 탭 기록: 30초 뒤 바로잡음)
    const scr = screenNow();
    if (screenBusy(scr) || !inputEmpty(scr)) {
      return void broadcast({ t: "notice", text: tr("맥 입력창에 쓰던 글이 있거나 일하는 중이라 /login 을 넣지 않았어요", "There's text in the Mac input box or it's working, so /login wasn't typed") });
    }
    logHook("로그인 카드: 폰에서 다시 로그인 → /login");
    paste("/login");
  };
  /** 한도 카드의 답: 모델을 고르면 한도 창·대기를 닫고 그 모델로 바꾼 뒤 멈춘 요청을 이어 가라는 글을 넣음. 기다리기·취소는 그대로 */
  const answerLimitAsk = (o) => {
    const a = limitAsk;
    if (!a) return;
    limitAskDone();
    // 앱의 여러 질문 카드는 질문별 답(items)으로 보냄: 1 모델, 2 생각 깊이
    const pick = (i) => String(((Array.isArray(o.items) ? o.items[i]?.answers : i === 0 ? o.answers : null) ?? [])[0] ?? "");
    const choice = o.cancel === true ? null : MODEL_CHOICES.find((c) => c.id !== "default" && c.name === pick(0));
    if (!choice) return;   // 기다리기·취소
    const effort = EFFORT_CHOICES.find((c) => effortLabel(c) === pick(1)) ?? null;
    void (async () => {
      for (let k = 0; k < 3 && !doneScreen(); k++) {
        tmux("send-keys", "-t", pane, "Escape");   // 한도 창(멈춤)이나 '저절로 이어 감' 대기를 닫음
        await waitFor(doneScreen, 3000);
      }
      if (!doneScreen()) return void broadcast({ t: "notice", text: tr("맥 Claude Code 의 한도 창을 닫지 못해 모델을 바꾸지 못했어요", "Couldn't close the limit prompt in Claude Code on the Mac, so the model wasn't changed") });
      await sleepMs(500);
      readNew(false);
      // 답이 나오기 전에 멈추면 보낸 글이 입력창에 되돌아옴 → 이어 가라는 글로 다시 묻게 되니 지움
      if (!inputEmpty(screenNow()) && restoredPrompt(inputLine(screenNow()), conv.lastPrompt())) tmux("send-keys", "-t", pane, "C-u");
      if (!(await waitFor(() => inputEmpty(screenNow()), 2000))) return void broadcast({ t: "notice", text: tr("맥 입력창에 쓰던 글이 있어 모델을 바꾸지 않았어요", "There's text in the Mac input box, so the model wasn't changed") });
      if (!(await switchModelForSession(choice.name, effort?.id ?? ""))) {
        tmux("send-keys", "-t", pane, "Escape");
        return void broadcast({ t: "notice", text: tr(`맥 Claude Code 에서 ${choice.name} 모델로 바꾸지 못했어요`, `Couldn't switch Claude Code on the Mac to ${choice.name}`) });
      }
      await waitFor(idleScreen, 5000);
      if (effort) setThinkingChip(effort.id);
      if (!(await submit(tr(`[모델 변경] ${a.lim.family} 한도에 걸려 이 세션의 모델을 ${choice.name}${effort ? `(생각 깊이 ${effort.id})` : ""} 로 바꿨습니다. 한도 때문에 멈춘 앞 요청을 이어서 해 주세요.`, `[Model change] Hit the ${a.lim.family} limit, so this session's model was changed to ${choice.name}${effort ? ` (thinking effort ${effort.id})` : ""}. Please continue the request that stopped at the limit.`)))) {
        return void broadcast({ t: "notice", text: tr(`${choice.name} 모델로 바꿨지만 이어 가라는 글을 넣지 못했어요. 폰에서 '계속'이라고 보내 주세요`, `Switched to ${choice.name} but couldn't send the message to continue. Send 'continue' from the phone`) });
      }
      logHook(`모델 한도 카드: 이 세션만 ${choice.name}${effort ? ` · ${effort.id}` : ""} 로 바꿔 이어 감`);
      broadcast({ t: "notice", text: tr(`이 세션만 ${choice.name}${effort ? `(생각 깊이 ${effort.name})` : ""} 로 바꿔 이어 해요. 한도가 풀린 뒤에도 그대로라 필요하면 다시 바꿔 주세요`, `Continuing with ${choice.name}${effort ? ` (thinking effort ${effort.name})` : ""} for this session only. It stays after the limit resets, so switch back if needed`) });
    })();
  };
  /** 이 세션만 모델·생각 깊이 바꾸기: '/model' 고르기 목록에서 그 모델 줄로 옮겨(name 이 비면 지금 모델 줄 그대로) 깊이를 ←/→ 로 맞추고
   *  's'(이 세션만). '/model 이름'·'/effort 수준' 으로 바로 치면 새 세션의 기본값(~/.claude/settings.json)까지 바뀐다
   *  (11-22·12-07 시험으로 확인, 문서 model-config). 앱의 모델·깊이 메뉴도 이 길로 그 탭만 바꾼다(사용자 12-07 '그 탭만 바꾸기').
   *  목록을 연 바로 그때는 커서가 지금 모델 줄이고 깊이 줄은 지금 세션 깊이다(12-07 실제 Claude Code 로 확인, 작업 중에도 열리고 적용됨).
   *  effort 가 비면 그 깊이를 새 모델 줄에서도 그대로 맞춘다. 캐시가 살아 있으면 '모델을 바꿀까요?' 확인 창이 뜨므로 1(예).
   *  바뀌었으면 참. 거짓이면 고르기 창이 열린 채일 수 있다 */
  const switchModelForSession = async (name, effort = "") => {
    pickerBusy = true;
    try {
      paste("/model");
      if (!(await waitFor(() => /s to use this session only/.test(screenNow()), 6000))) return false;
      const keep = pickerEffort(screenNow());
      if (name) {
        const row = new RegExp(`❯\\s*\\d+\\.\\s+${name}\\b`, "i");   // '❯ 4.  Sonnet 5.5' (기본 줄 설명의 'Opus' 와 헷갈리지 않게 번호 바로 뒤)
        for (let i = 0; i < 12 && !row.test(screenNow()); i++) {
          tmux("send-keys", "-t", pane, "Down");
          await sleepMs(200);
        }
        if (!row.test(screenNow())) return false;
      }
      // 생각 깊이: 그 줄에서 ←/→ 로 맞춤(목록의 's' 가 모델과 깊이를 함께 이 세션에만 적용)
      const want = effort ? EFFORT_CHOICES.findIndex((c) => c.id === effort) : keep;
      for (let k = 0; want >= 0 && k < 8; k++) {
        const cur = pickerEffort(screenNow());
        if (cur < 0 || cur === want) break;   // 깊이 줄이 없는 모델이면 그대로
        tmux("send-keys", "-t", pane, cur < want ? "Right" : "Left");
        // 화면의 깊이가 바뀐 것을 본 뒤 다음 키: 정한 시간만 쉬고 읽으면 아직 안 바뀐 화면을 읽고 한 번 더 눌러 지나칠 수 있다(12-07).
        // 끝이라 더 바뀌지 않으면 멈춤
        if (!(await waitFor(() => pickerEffort(screenNow()) !== cur, 2000))) break;
      }
      tmux("send-keys", "-t", pane, "s");
      await sleepMs(800);
      if (/Switch model\?/.test(screenNow())) {
        tmux("send-keys", "-t", pane, "1");
        await sleepMs(800);
      }
      // 고르기·확인 창이 닫히고 결과 글이 보이면 됨(이름은 보지 않음: '기본' 줄은 결과 글의 이름이 다르고, 같은 글이 앞에 남아 있을 수 있어
      // 창이 닫혔는지가 실제 증거)
      return waitFor(() => {
        const s = screenNow();
        return !/s to use this session only|Switch model\?/.test(s) && /Set model to [^\n]*for this session only/i.test(s);
      }, 5000);
    } finally {
      pickerBusy = false;
      // 그사이 들어온 앱 메뉴 요청을 이어서(부른 쪽이 이번 결과를 먼저 처리하게 다음 차례에)
      if (pendingSet) {
        const p = pendingSet;
        pendingSet = null;
        setTimeout(() => setForSession(p.sock, p.want), 0);
      }
    }
  };
  /** 앱의 모델·생각 깊이 메뉴: 그 탭(이 세션)만 바꾼다. 맥 입력창에 쓰던 글이 있거나(붙여 넣은 '/model' 이 그 글에 이어 보내짐)
   *  확인·질문 창이 떠 있으면 바꾸지 않고 알린다. want.model 은 MODEL_CHOICES 의 id, want.effort 는 EFFORT_CHOICES 의 id.
   *  고르기 창을 다루는 중(앞 요청·한도 카드)이면 그 일이 끝난 뒤 이어서 한다(깊이를 고르고 곧바로 모델을 골라도 둘 다 되게) */
  const setForSession = (sock, want) => {
    if (pickerBusy) {
      pendingSet = { sock, want: { ...(pendingSet?.want ?? {}), ...want } };
      return;
    }
    const { model = "", effort = "" } = want;
    const notice = (ko, en) => write(sock, { t: "notice", text: tr(ko, en) });
    const scr = screenNow();
    if (dialogOpen(scr)) {
      ensureCard(sock);
      return void notice("맥 Claude Code 에 확인·질문 창이 떠 있어 바꾸지 않았어요. 카드에서 먼저 답해 주세요", "A prompt is open in Claude Code on the Mac, so nothing was changed. Answer the card first");
    }
    if (!inputEmpty(scr)) return void notice("맥 입력창에 쓰던 글이 있어 바꾸지 않았어요", "There's text in the Mac input box, so nothing was changed");
    const name = model === "default" ? "Default" : (MODEL_CHOICES.find((c) => c.id === model)?.name ?? "");
    const before = String(tmux("show-options", "-w", "-v", "-t", pane, "@ai_thinking") ?? "").trim();
    if (effort) setThinkingChip(effort);   // 맥 화면에 반영되기 전에 칩부터
    void (async () => {
      if (await switchModelForSession(name, effort)) {
        // 모델 칩: 대화 기록의 모델은 다음 답이 나와야 바뀌므로 결과 글('Set model to Sonnet 5.5 for this session only …')의 이름으로 먼저
        const set = [...String(screenNow()).matchAll(/Set model to (.+?) for this session only/gi)].pop();
        if (name && set) tmux("set-option", "-w", "-t", pane, "@ai_model", set[1]);
        return void logHook(`앱 메뉴: 이 세션만 ${name || "지금 모델"}${effort ? ` · ${effort}` : ""} 로 바꿈`);
      }
      if (/s to use this session only/.test(screenNow())) tmux("send-keys", "-t", pane, "Escape");   // 열린 고르기 창만 닫음(작업 중의 Esc 는 작업을 멈춤)
      if (effort && before) setThinkingChip(before);
      notice("맥 Claude Code 에서 모델·생각 깊이를 바꾸지 못했어요", "Couldn't change the model or effort in Claude Code on the Mac");
    })();
  };

  // ── 새 판으로 스스로 바꾸기 ──
  // 설치된 파일이 바뀌었으면, 쉬는 틈(작업·확인 창·질문·받아 둔 글 없음, 한동안 조용함)에 새 연결부를 띄운다.
  // 새 연결부는 뜨면서 이 연결부를 끄고(stopOtherFeeds) 대화 기록을 다시 읽어 같은 화면을 만든다.
  // Claude Code 는 건드리지 않는다. 브리지는 끊긴 소켓에 0.5초마다 다시 붙으며 그동안 폰 화면을 그대로 둔다
  const REV_TICK_MS = Number(process.env.PI_REMOTE_REV_TICK_SEC ?? 30) * 1000;
  const REV_IDLE_MS = Number(process.env.PI_REMOTE_REV_IDLE_SEC ?? 15) * 1000;
  let handingOver = false;
  let failedRev = "";
  let failedAt = 0;
  setInterval(() => {
    // 로그인 카드가 떠 있으면 미룸: 새 연결부는 켜질 때 이미 있던 오류 답에 카드를 다시 열지 않아 폰에서 카드가 사라진다
    if (handingOver || switching || working || compactSince || approvals.size || questions.size || screenAsk || accountAsk || loginAsk || conv.queue().length) return;
    if (Date.now() - lastActivity < REV_IDLE_MS) return;
    const now = codeRev();
    if (!now || now === CODE_REV) return;
    if (now === failedRev && Date.now() - failedAt < 10 * 60_000) return;   // 뜨지 못한 판은 10분 뒤에나 다시
    handingOver = true;
    const env = { ...process.env };
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    delete env.PI_CLAUDE_ACCOUNT;
    delete env.CLAUDE_CONFIG_DIR;
    try {
      spawn(process.execPath, [SELF_PATH, pane], { detached: true, stdio: "ignore", env }).unref();
    } catch {
      /* 아래에서 실패로 적음 */
    }
    // 새 연결부가 뜨면 이 프로세스는 그 전에 꺼진다. 20초 뒤에도 살아 있으면 새 판이 뜨지 못한 것(깨진 파일 등) → 이 연결부가 계속 맡음
    setTimeout(() => {
      handingOver = false;
      failedRev = now;
      failedAt = Date.now();
    }, 20_000);
  }, REV_TICK_MS);

  // 시작할 때 대화 기록 파일 찾기(훅이 오기 전에도 채팅이 보이게. 연결부를 새로 설치해 다시 띄운 경우 등):
  // 이 칸의 Claude Code 프로세스 기록(~/.claude/sessions/<pid>.json)의 대화 번호 → ~/.claude/projects/*/<번호>.jsonl
  try {
    const shell = String(tmux("display", "-p", "-t", pane, "#{pane_pid}") ?? "").trim();
    let kids = [];
    try {
      kids = execFileSync("pgrep", ["-P", shell], { encoding: "utf8" }).split("\n").filter(Boolean);
    } catch {
      /* 자식 없음 */
    }
    for (const pid of [shell, ...kids]) {
      const f = `${HOME}/.claude/sessions/${pid}.json`;
      if (!pid || !existsSync(f)) continue;
      const id = String(JSON.parse(readFileSync(f, "utf8")).sessionId ?? "");
      const dir = `${HOME}/.claude/projects`;
      const hit = id && readdirSync(dir).map((d) => `${dir}/${d}/${id}.jsonl`).find((x) => existsSync(x));
      if (hit) {
        load(hit);
        break;
      }
    }
  } catch {
    /* 못 찾으면 훅이 알려 줄 때까지 기다림 */
  }

  // 대화 기록 따라 읽기, 칸이 사라지거나 Claude Code 가 끝나면 스스로 끝냄(끝 훅을 못 받은 경우)
  setInterval(() => readNew(false), 400);
  let gone = 0;
  setInterval(() => {
    const cmd = tmux("display", "-p", "-t", pane, "#{pane_current_command}");
    gone = switching || (cmd && /^(\S*\/)?claude(\.exe)?$|^\d+\.\d+\.\d+$/i.test(cmd)) ? 0 : gone + 1;
    if (!gone) tidyName();
    // 남은 전환이 있는데 셸로 돌아옴(끝 훅을 못 받음·훅이 남은 전환 때문에 이 연결부를 새로 띄움): 기다리지 않고 정한 계정으로 다시 켬
    if (gone && SHELL_RE.test(String(cmd ?? "")) && resumeLeft()) return void (gone = 0);
    if (gone >= 3) finish(`칸에 Claude Code 가 없음(앞자리 '${cmd ?? "읽지 못함"}')`);
  }, 10_000);
  return { onCommand, snapshot };
}

// 직접 실행했을 때만 돈다(시험에서 불러 쓸 때는 돌지 않게). 경로는 바로가기를 풀어서 견준다:
// 글자 그대로 견주면 홈이나 설치 폴더가 바로가기(/tmp → /private/tmp 등)일 때 아무 일도 하지 않고 조용히 끝났다
const isMain = (() => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF_PATH);
  } catch {
    return false;
  }
})();
if (isMain) {
  const pane = process.argv[2];
  if (!pane || !/^%\d+$/.test(pane)) process.exit(1);
  runFeed(pane);
}
