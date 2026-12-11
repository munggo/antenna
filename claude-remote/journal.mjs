/**
 * 비서 일지 잇기(12-11): 사용자가 일지 명령을 두었을 때만 쓴다. 없으면 아무것도 하지 않는다(기본).
 * - 일지 명령: ~/.config/pi-remote/journal(실행 파일, PI_JOURNAL_CMD 로 바꿈). 받는 꼴:
 *     journal add --kind done|promise|decision --who <누가> --text <한 줄>
 *     journal show --max <글자 수>      → 어제·오늘 일지 글
 * - 연결부(claude-feed.mjs): 맡긴 일·예약작업 탭이 끝나면 이름과 결과 첫 줄을 한 줄 적는다(모델 없이)
 * - 비서 탭 지침(assistant.mjs): 대화를 시작할 때 어제·오늘 일지를 붙인다
 * 작성: 서문교
 */
import { execFile, execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";

export const JOURNAL_CMD = () => process.env.PI_JOURNAL_CMD || `${process.env.HOME ?? ""}/.config/pi-remote/journal`;
export const SHOW_MAX = 6000;

const runnable = (cmd) => {
  try {
    accessSync(cmd, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** 한 줄 적기(기다리지 않음). 일지 명령이 없으면 false */
export function journalAdd(kind, who, text, cmd = JOURNAL_CMD()) {
  if (!runnable(cmd)) return false;
  execFile(cmd, ["add", "--kind", kind, "--who", who, "--text", String(text ?? "").slice(0, 1000)], { timeout: 10_000 }, () => {});
  return true;
}

/** 어제·오늘 일지 글(없거나 못 읽으면 "") */
export function journalShow(max = SHOW_MAX, cmd = JOURNAL_CMD()) {
  if (!runnable(cmd)) return "";
  try {
    return execFileSync(cmd, ["show", "--max", String(max)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim().slice(0, max);
  } catch {
    return "";
  }
}

/** 끝난 맡긴 일 탭 → 일지 한 줄(누가, 글). name: 탭 이름(⚙️·'예약작업 · ' 앞 표시 포함), answer: 마지막 답 */
export function bgJournalLine(name, answer, quiet = false) {
  const n = String(name ?? "").replace(/^(⚙️ |⚙ |bg )/, "");
  const sched = n.match(/^예약작업 · (.*)$/);
  const first = (String(answer ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "").replace(/^\[조용히\]\s*/, "");
  return { who: sched ? "예약작업" : "맡긴 일", text: `${sched ? sched[1] : n} ${quiet ? "조용히 끝" : "끝"}${first ? `: ${first}` : ""}` };
}
