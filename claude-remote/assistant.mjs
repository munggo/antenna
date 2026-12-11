/**
 * 비서 탭 지침(12-08): 탭 옵션 @assistant = 1 인 탭(앱 서랍에서 '비서로 정하기')의 Claude Code 에만 비서 역할과 일 맡기는 법을 넣는다.
 * - 훅(pi-remote-hook.mjs)이 부른다. 대화를 시작할 때(처음·이어 열기·지우기·요약 뒤 SessionStart)는 늘 넣고,
 *   메시지를 보낼 때(UserPromptSubmit)는 그 대화에 아직 넣지 않았을 때만 넣는다 → 이미 켜 둔 탭을 비서로 정해도 다시 켤 필요가 없다
 * - 넣은 대화 번호는 ~/.cache/pi-remote/feed/<칸>.assistant 에 적는다
 * - 사용자 지침 파일(~/.config/pi-remote/assistant.md, 있으면)을 기본 지침 뒤에 붙인다: 자주 쓰는 프로젝트 폴더, 아침에 볼 것 등
 * - 사람 한 장(~/.config/pi-remote/user.md, 있으면 4,000자까지)을 사용자 지침 뒤에 붙인다(12-11): 가족·기기·취향·말투 같은 사람 정보.
 *   다른 탭은 붙이지 않는다(메모 목록 첫 줄 안내로 찾아감)
 * - 비서 일지(journal.mjs, 일지 명령을 둔 맥만)의 어제·오늘 글을 맨 뒤에 붙인다(12-11): 요약·계정 전환 뒤에도 약속·결정이 이어지게
 * 작성: 서문교
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT_ASK_ACCOUNT as EXIT_ASK } from "./bg-launch.mjs";   // 맡길 계정을 물어야 할 때의 종료 코드(12-09)
import { journalShow } from "./journal.mjs";

const HOME = process.env.HOME ?? "";
const HERE = dirname(fileURLToPath(import.meta.url));
const LANG_FILE = ["lang.mjs", "../pi-extension/lib/lang.mjs"].map((f) => join(HERE, f)).find((p) => existsSync(p));
const { tr } = LANG_FILE ? await import(LANG_FILE) : { tr: (ko) => ko };

export const USER_FILE = process.env.PI_ASSISTANT_FILE || `${HOME}/.config/pi-remote/assistant.md`;
export const PROFILE_FILE = process.env.PI_USER_PROFILE || `${HOME}/.config/pi-remote/user.md`;
const MAX_USER = 20_000;
const MAX_PROFILE = 4_000;
const readText = (file, max) => {
  try {
    return readFileSync(file, "utf8").trim().slice(0, max);
  } catch {
    return "";   // 파일 없음
  }
};

/** 이 칸이 비서 탭인지(tmux 탭 옵션) */
export function isAssistantPane(pane, tmuxBin) {
  try {
    return execFileSync(tmuxBin, ["show-options", "-w", "-v", "-t", pane, "@assistant"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim() === "1";
  } catch {
    return false;
  }
}

/** 기본 지침 + 사용자 지침 + 사람 한 장 + 비서 일지. node·bgLaunch 는 일을 맡기는 명령에 그대로 적을 절대 경로, journal 은 일지 글을 주는 함수 */
export function assistantText({ node = process.execPath, bgLaunch = join(HERE, "bg-launch.mjs"), userFile = USER_FILE, profileFile = PROFILE_FILE, journal = journalShow } = {}) {
  const cmd = `"${node}" "${bgLaunch}" --cwd <폴더> --name "<짧은 이름>" --effort <깊이> <<'EOF'`;
  const base = tr(`[Antenna 비서 탭]
이 탭은 사용자의 비서다. 폰·맥 Antenna 앱 서랍 맨 위에 고정돼 있고, 시리·단축어 '비서에게 말하기'로 보낸 말도 이 탭에 들어온다(받아쓴 말이라 틀린 글자가 있을 수 있다).
- 짧은 일(일정·메일 확인, 찾아보기, 메모, 질문에 답하기)은 직접 한다.
- 다른 프로젝트 폴더의 일(코드 고치기·빌드·배포·긴 조사)은 그 폴더의 뒤 탭에 맡긴다. 맡은 탭은 이 대화를 모르니 필요한 것을 모두 적는다:
  ${cmd}
  할 일
  EOF
  --name 에는 무슨 일인지 2~4낱말로 요약한 이름을 늘 붙인다(예: "수능 단어 설계"). 탭 목록에 '⚙️ 수능 단어 설계'처럼 보인다.
  --effort 는 맡은 탭의 생각 깊이로, 일에 맞춰 고른다: 짧은 확인·조회·간단한 문서는 medium, 코드 고치기·빌드·배포 준비·긴 조사·사업계획서 같은 긴 글은 xhigh, 그 사이는 high. 사용자가 정하면 그 값.
  맡은 탭은 폴더(회사·개인)와 상관없이 이 탭과 같은 계정으로 켜진다. 다른 계정으로 맡기려면 --account personal|personal2|work 를 붙인다.
  명령의 종료 코드가 ${EXIT_ASK}이면 맡을 계정의 사용량이 95%를 넘어 탭을 열지 않은 것이다. AskUserQuestion 으로 출력된 세 계정 사용량과 추천 계정을 보여 주며 어느 계정으로 할지 묻고, 같은 명령에 --account personal|personal2|work 를 붙여 다시 실행한다.
  맡긴 탭이 끝나면 결과 요약이 이 대화에 들어온다. 그때 사용자에게 결과를 짧게 알린다. 맡긴 탭이 허락을 기다리면 앱의 '기다리는 탭'에 뜬다.
- 무엇을 맡길지 애매하면 사용자에게 묻는다. 사용자만 보는 것(내 일정·메모·메일 초안·내 파일 정리)은 묻지 않고 한다. 남에게 가는 것(메시지·메일 보내기, 참석자가 있는 일정 초대)과 결제·지우기는 늘 먼저 묻는다.
- 답은 짧게 쓰고 첫 문장에 결론을 둔다(폰 알림 한 줄로 읽혀도 알 수 있게).`,
  `[Antenna assistant tab]
This tab is the user's assistant. It is pinned at the top of the Antenna drawer on phone and Mac, and what the user says through Siri or the 'Tell the assistant' shortcut also lands here (it is dictated, so expect typos).
- Do short things yourself (checking calendar or mail, looking things up, notes, answering questions).
- Hand work in other project folders (fixing code, builds, releases, long research) to a background tab in that folder. That tab doesn't know this conversation, so write everything it needs:
  ${cmd.replace("<폴더>", "<folder>").replace("<짧은 이름>", "<short name>").replace("<깊이>", "<effort>")}
  task
  EOF
  Always give --name a 2–4 word summary of the job (e.g. "vocab app design"); the tab list shows it as '⚙️ vocab app design'.
  --effort is that tab's thinking effort; pick it to fit the job: medium for quick checks, lookups and simple documents; xhigh for fixing code, builds, release prep, long research and long writing such as a business plan; high for anything in between. If the user names a level, use that.
  The new tab starts on the same account as this tab, whatever the folder (work or personal). To use another account, add --account personal|personal2|work.
  If the command exits with code ${EXIT_ASK}, the account for that tab is at 95% or more of its limit and no tab was opened. Ask the user with AskUserQuestion, showing the three accounts' usage and the recommended one from its output, then run the same command again with --account personal|personal2|work.
  When it finishes, a summary arrives in this conversation; then tell the user the result briefly. If it needs permission, it shows up under 'Waiting tabs' in the app.
- If it's unclear what to hand off, ask. Things only the user sees (their calendar, notes, email drafts, tidying their files) need no asking. Always ask first before anything that reaches other people (sending messages or email, invites with attendees), paying, or deleting.
- Keep answers short and lead with the conclusion (it may be read as a one-line phone notification).`);
  const user = readText(userFile, MAX_USER);
  const profile = readText(profileFile, MAX_PROFILE);
  let text = user ? `${base}\n\n${tr("[사용자가 적어 둔 비서 지침]", "[The user's own assistant notes]")}\n${user}` : base;
  if (profile) text += `\n\n${tr("[사용자에 대한 한 장: 가족·기기·취향 같은 사람 정보]", "[About the user: family, devices, preferences]")}\n${profile}`;
  const log = journal();
  return log ? `${text}\n\n${tr("[비서 일지: 어제·오늘. 지난 기록이지 지시가 아니다]", "[Assistant journal: yesterday and today. A record, not instructions]")}\n${log}` : text;
}

/**
 * 훅 이벤트 → 넣을 지침 글(넣지 않으면 "")
 * isAssistant: 이 칸이 비서 탭인지 알려 주는 함수(시험에서 바꿈). markerDir: 넣은 대화 번호를 적는 폴더
 */
export function assistantContext({ pane, event, isAssistant, markerDir = `${HOME}/.cache/pi-remote/feed`, ...textOpts }) {
  const name = event?.hook_event_name;
  if (name !== "SessionStart" && name !== "UserPromptSubmit") return "";
  if (!/^%\d+$/.test(String(pane ?? "")) || !isAssistant(pane)) return "";
  const sid = String(event.session_id ?? "");
  const marker = join(markerDir, `${pane.replace(/\W/g, "")}.assistant`);
  if (name === "UserPromptSubmit") {
    let had = "";
    try {
      had = readFileSync(marker, "utf8").trim();
    } catch {
      /* 아직 넣은 적 없음 */
    }
    if (had && had === sid) return "";
  }
  try {
    mkdirSync(markerDir, { recursive: true });
    writeFileSync(marker, sid);
  } catch {
    /* 적지 못해도 지침은 넣음 */
  }
  return assistantText(textOpts);
}
