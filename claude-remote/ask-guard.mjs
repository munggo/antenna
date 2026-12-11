/**
 * 글로만 물은 답 잡기(Stop 훅, 12-11): Claude 가 답 끝에 사용자에게 묻는 질문을 쓰고 질문 도구(AskUserQuestion)를 쓰지 않으면
 * 폰 앱에는 질문 창 없이 '답 기다림'만 뜬다. 그 차례를 한 번 이어 가게 해 같은 질문을 질문 도구로 다시 묻게 한다.
 * - 마지막 줄이 물음표로 끝날 때만('끝나요.' 같은 말은 아님). 인용(>)·코드 블록으로 끝나면 아님
 * - 훅 때문에 이미 이어 간 차례(stop_hook_active)는 다시 잡지 않음(되풀이 막기)
 * 작성: 서문교
 */

// 물음표 뒤에 꾸밈·닫는 괄호·따옴표가 붙어도 질문으로 본다('**보낼까요?**', '(…할까요?)')
const QUESTION_TAIL = /[?？][*_`)\]"'」』\s]*$/;

/** 이 Stop 이 '글로만 물은 답'인지 */
export function textQuestion(ev) {
  if (ev?.hook_event_name !== "Stop" || ev.stop_hook_active) return false;
  const lines = String(ev.last_assistant_message ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] ?? "";
  if (!last || last.startsWith(">") || last.startsWith("```")) return false;
  return QUESTION_TAIL.test(last);
}

/** Claude 에게 줄 안내(차례를 이어 감). tr: 언어 고르기(lang.mjs) */
export const askNudge = (tr = (ko) => ko) => JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "Stop",
    additionalContext: tr(
      "방금 답이 사용자에게 묻는 질문으로 끝났는데 AskUserQuestion 을 쓰지 않았습니다. 사용자는 폰 앱(Antenna)으로 보고 있어 질문 도구로 물어야 앱에 질문 창이 뜹니다. 답 글은 되풀이하지 말고 그 질문을 AskUserQuestion 으로 한 번 물으세요(승인할 일이면 무엇을 어디에 하는지 질문 글에 넣고, 고를 답은 선택지로). 사용자에게 묻는 질문이 아니었다면 아무 말 없이 끝내세요.",
      "Your reply ends with a question to the user, but you didn't use AskUserQuestion. The user follows this on the Antenna phone app, which shows a question card only for AskUserQuestion. Don't repeat your reply: ask that question once with AskUserQuestion (for an approval, say what will be done and where in the question, and offer the answers as options). If it wasn't a question for the user, end without saying anything.",
    ),
  },
});
