// 계정 전환 때 다시 켤 옵션(relaunchArgs)·입력창 빈칸(inputEmpty)·인수인계 글 시험. 실행: node claude-remote/test/switch-cases.mjs
const { relaunchArgs: r, inputEmpty, inputLine, restoredPrompt, handoffAsk, handoffDoc, handoffResume, handoffWithPending } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
let fail = 0, total = 0;
const eq = (got, want, n) => { total++; if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log(`틀림: ${n}\n  결과 ${JSON.stringify(got)}\n  기대 ${JSON.stringify(want)}`); } };
eq(r("claude", "auto"), ["--permission-mode", "auto"], "옵션 없음 → 지금 모드만");
eq(r("claude", null), [], "모드를 모르면 넣지 않음");
eq(r("claude --dangerously-skip-permissions", "bypass"), ["--dangerously-skip-permissions", "--permission-mode", "bypassPermissions"], "모두 허용 모드");
eq(r("claude --model haiku --permission-mode manual --setting-sources project,local --settings /tmp/cctest-hooks.json", "plan"),
  ["--model", "haiku", "--setting-sources", "project,local", "--settings", "/tmp/cctest-hooks.json", "--permission-mode", "plan"], "시험 옵션 유지, 권한 모드는 지금 것으로");
eq(r("claude --resume 11111111-2222-3333-4444-555555555555 --model opus", "auto"), ["--model", "opus", "--permission-mode", "auto"], "--resume 값과 함께 뺌");
eq(r("claude -r --model opus", "auto"), ["--model", "opus", "--permission-mode", "auto"], "-r 값 없이");
eq(r("claude -c", "manual"), ["--permission-mode", "manual"], "--continue 뺌");
eq(r("claude fix the bug please", "auto"), ["--permission-mode", "auto"], "처음 넘긴 프롬프트 글은 뺌");
eq(r("claude --add-dir /a /b --model opus hello", "auto"), ["--add-dir", "/a", "/b", "--model", "opus", "--permission-mode", "auto"], "여러 값 옵션");
eq(r("claude --model=opus --effort=high", "auto"), ["--model=opus", "--effort=high", "--permission-mode", "auto"], "이름=값 형태");
eq(r("claude -w feature --model opus", "auto"), ["--model", "opus", "--permission-mode", "auto"], "새 작업 폴더 옵션은 뺌");
eq(r("claude --weird-new-flag", "auto"), null, "모르는 옵션 → 다시 켜지 않음");
eq(r("claude --weird=1", "auto"), null, "모르는 옵션(=값) → 다시 켜지 않음");
eq(r("claude --settings {\"a\":1}", "auto"), null, "중괄호·따옴표 → 다시 켜지 않음");
eq(r("claude --model", "auto"), null, "값이 빠진 옵션 → 다시 켜지 않음");
eq(r("claude mcp list", "auto"), null, "하위 명령 → 다시 켜지 않음");
eq(r("/Users/me/.local/bin/claude --model opus", "auto"), ["--model", "opus", "--permission-mode", "auto"], "전체 경로로 켠 경우");

const box = (input, extra = "") => `⏺ 이전 답\n\n${extra}──────────\n${input}\n──────────\n  ⏸ manual mode on · ? for shortcuts`;
eq(inputEmpty(box("❯ ")), true, "빈 입력창");
eq(inputEmpty(box("❯")), true, "빈 입력창(공백 없음)");
eq(inputEmpty(box('❯ Try "create a util logging.py that..."')), true, "안내 문구만");
eq(inputEmpty(box("❯ Press up to edit queued messages", "❯ 대기 중인 글\n  ⎿  Queued · ctrl+x ctrl+s to send now\n")), true, "받아 둔 글이 있을 때의 안내 문구만(12-09 실제 화면)");
eq(inputEmpty(box("❯ draft words")), false, "쓰던 글");
eq(inputEmpty(box("❯ first line\n  second line")), false, "여러 줄로 쓰는 중");
eq(inputEmpty(box("❯ ", "❯ 이전에 보낸 내 메시지\n\n")), true, "대화 속 내 메시지(❯)는 무시하고 입력창만");
eq(inputEmpty("화면에 입력창이 없음"), false, "입력창이 안 보이면 빈 것으로 보지 않음");

// 인수인계(사용자 결정 11-18): 문서는 줄 맨 앞 '# 인수인계' 부터. 한도 오류 글 등은 문서가 아님
eq(handoffDoc("# 인수인계\n- 할 일\n"), "# 인수인계\n- 할 일\n", "문서 그대로");
eq(handoffDoc("알겠습니다. 아래가 문서입니다.\n\n# 인수인계 (11-18)\n본문  \n\n"), "# 인수인계 (11-18)\n본문\n", "앞말은 떼고 끝 빈칸 정리");
eq(handoffDoc("API Error: 429 rate_limit_error"), null, "한도 오류 글 → 문서 아님");
eq(handoffDoc("본문에 # 인수인계 라는 말이 섞임"), null, "줄 맨 앞이 아니면 문서 아님");
eq(handoffDoc(""), null, "빈 답");
eq(handoffDoc(undefined), null, "답 없음");
const ask = handoffAsk("개인 계정 사용 한도가 95%를 넘어");
eq([ask.startsWith("[계정 전환] 개인 계정 사용 한도가 95%를 넘어 곧 이 대화를 비우고"), ask.includes("'# 인수인계'"), ask.includes("도구는 쓰지 말고")], [true, true, true], "요청 글: 까닭·제목·도구 금지");
const withDoc = handoffResume({ reason: "개인 계정 사용 한도가 95%를 넘어", docPath: "/w/.work/handoff/20261118-230000.md", transcript: "/t.jsonl" });
eq([withDoc.includes("인수인계 문서 /w/.work/handoff/20261118-230000.md 를 먼저 읽으세요"), withDoc.includes("/t.jsonl"), withDoc.includes("\n")], [true, false, false], "이어 가기: 문서 경로(띄어 씀), 한 줄");
const noDoc = handoffResume({ reason: "기본 계정(개인)의 한도가 풀려", docPath: null, transcript: "/t.jsonl" });
eq([noDoc.includes("남기지 못했습니다"), noDoc.includes("앞 대화 기록 파일 /t.jsonl (한 줄에 JSON 하나)"), noDoc.includes("\n")], [true, true, false], "문서를 못 받음 → 앞 대화 기록, 한 줄");

// 답이 나오기 전에 Esc 로 멈추면 방금 보낸 글이 입력창에 되돌아옴(11-18 실제 Claude Code 로 확인)
eq(inputLine(box("❯ Write a story")), "Write a story", "입력창 첫 줄");
eq(inputLine(box("❯ ")), "", "빈 입력창 → 빈 글");
eq(inputLine("입력창 없음"), null, "입력창이 안 보이면 null");
// 폰 폭으로 좁아진 탭에서 입력창 글이 접힘(11-22: 되돌아온 글을 못 알아봐 계정 전환이 멈춤)
eq(inputLine(box("❯ Write a 1500-word short story about a sailor\n  named Mina. Do not use any tools.")), "Write a 1500-word short story about a sailor named Mina. Do not use any tools.", "접힌 입력창 글을 이어 붙임");
eq(restoredPrompt(inputLine(box("❯ Write a 1500-word short story about a sailor\n  named Mina. Do not use any tools.")), "Write a 1500-word short story about a sailor named Mina. Do not use any tools."), true, "접힌 입력창의 되돌아온 글을 알아봄");
eq(inputLine("무엇을 고를까요?\n❯ 1. Apple\n     사과\n  2. Pear\n──────────\n  Chat about this"), null, "질문 창의 '❯ 1.' 은 입력창이 아님(위 테두리 없음)");
eq(inputEmpty(box("❯ first line\n\n  third line")), false, "빈 줄이 섞인 여러 줄 글도 안 빈 것");
eq(restoredPrompt("Write a 1500-word short story about a", "Write a 1500-word short story about a lighthouse keeper named Ilsu. Do not use any tools."), true, "되돌아온 글(화면에서 줄이 접혀 앞부분만 보임)");
eq(restoredPrompt("[Pasted text #2 +7 lines]", "[계정 전환] …\n넣을 것: …"), true, "붙여 넣은 글 자리표시");
eq(restoredPrompt("첫 줄  둘째", "첫 줄\n둘째 줄"), true, "줄바꿈·빈칸은 하나로 보고 견줌");
eq(restoredPrompt("draft words", "Write a story"), false, "다른 글(맥에서 쓰는 중) → 되돌아온 글 아님");
eq(restoredPrompt("", "Write a story"), false, "빈 입력창");
eq(restoredPrompt("Write", ""), false, "마지막 사람 글 없음");
const askP = handoffAsk("개인 계정 사용 한도가 95%를 넘어", "Write a story");
eq([askP.includes("'다음에 할 일' 맨 앞에 이 요청을 넣으세요:\nWrite a story"), handoffAsk("x").includes("방금 보낸 요청")], [true, false], "요청 글: 답하지 못한 사용자 글을 넣음(없으면 그 말이 없음)");
eq(handoffWithPending("# 인수인계\n본문\n", "Write a story\n"), "# 인수인계\n본문\n\n## 멈추느라 답하지 못한 사용자 요청(연결부가 덧붙임)\n\nWrite a story\n", "문서 끝에 답하지 못한 글 덧붙임");
eq(handoffWithPending("# 인수인계\n본문\n", ""), "# 인수인계\n본문\n", "없으면 그대로");
// 떠나는 계정이 한도에 걸려 인수인계를 쓸 수 없는지(11-21: 그 창을 몰라 10분을 기다림)
const { limitStopped } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
const LIMIT_SCREEN = "  ⎿  You've hit your Fable limit · resets Nov 23 at 4pm (Asia/Seoul)\n─────\n What do you want to do?\n\n ❯ 1. Stop and wait for limit to reset\n   2. Wait here, then continue automatically at Nov 23 at 4pm\n   3. Switch to usage credits · at least 40% off one purchase · 6 days left\n\n Enter to confirm · Esc to cancel";
eq(limitStopped(LIMIT_SCREEN, null), true, "한도 창이 뜬 화면");
eq(limitStopped("❯ \n────\n  ⏵⏵ auto mode on", "You've hit your Fable limit · resets Nov 23 at 4pm (Asia/Seoul)"), true, "창 없이 한도 오류 답만");
eq(limitStopped("❯ \n────\n  ⏵⏵ auto mode on", "Claude usage limit reached. Your limit will reset at 5pm"), true, "예전 문구의 한도 오류");
eq(limitStopped(" Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel", null), false, "다른 확인 창은 아님");
eq(limitStopped("❯ \n────", "API Error: 500 Internal server error"), false, "다른 API 오류는 아님");
eq(limitStopped("⏺ # 인수인계\n지금까지 한 일…", null), false, "보통 답");

// 95%를 넘어 묻는 계정 카드(사용자 결정 11-24): 첫 선택지 그대로(멈춤이면 기다리기), 둘째 바꾸기
{
  const { accountCard, resetText } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
  const at = Math.floor(new Date(2026, 10, 30, 16, 0).getTime() / 1000);
  const a = accountCard({ cur: "personal", other: "work", util: 0.963, reset: at, otherUtil: 0.82 });
  eq(a.question, `개인 계정 사용량이 96%예요(전체 한도 · ${resetText(at)} 초기화). 하던 일을 멈췄어요. 어떻게 할까요?`, "95% 카드 질문(사용률·초기화 때)");
  eq(a.options.map((o) => o.label), ["개인 계정 그대로", "회사 계정으로 바꾸기"], "95% 카드 선택지");
  eq(/회사 계정은 82% 썼어요/.test(a.options[1].description) && /개인 계정 한도가 풀리면 저절로 돌아와요/.test(a.options[1].description), true, "바꾸기 설명: 바꿀 계정 사용량, 돌아옴");
  const b = accountCard({ cur: "work", other: "personal", util: 0.97, otherUtil: 0.5, otherIsBase: true });
  eq(b.question, "회사 계정 사용량이 97%예요(전체 한도). 하던 일을 멈췄어요. 어떻게 할까요?", "초기화 때를 모르면 빼고 씀");
  eq(/원래 계정으로 돌아가요/.test(b.options[1].description), true, "바꿀 계정이 돌아올 곳이면 '원래 계정으로'");
  const c = accountCard({ cur: "personal", other: "work", util: 1, reset: at, otherUtil: 0.3, limitHit: true });
  eq(c.question, `개인 계정이 사용 한도에 걸려 멈췄어요. ${resetText(at)}에 풀려요. 어떻게 할까요?`, "꽉 차 멈춤 카드 질문");
  eq(c.options.map((o) => o.label), ["기다리기", "회사 계정으로 바꾸기"], "꽉 차 멈춤 카드 선택지");
  // 계정 셋(11-25): 개인 → 추가 개인, 추가 개인에서는 원래 개인으로
  const p2 = accountCard({ cur: "personal", other: "personal2", util: 0.96, otherUtil: 0 });
  eq(p2.options.map((o) => o.label), ["개인 계정 그대로", "추가 개인 계정으로 바꾸기"], "개인 95% 카드: 바꿀 곳은 추가 개인");
  eq(/추가 개인 계정은 0% 썼어요/.test(p2.options[1].description) && /개인 계정 한도가 풀리면 저절로 돌아와요/.test(p2.options[1].description), true, "추가 개인 사용량과 돌아옴 설명");
  const back = accountCard({ cur: "personal2", other: "personal", util: 0.97, otherUtil: 0.99, otherIsBase: true });
  eq(back.question.startsWith("추가 개인 계정 사용량이 97%예요") && back.options[1].label === "개인 계정으로 바꾸기" && /원래 계정으로 돌아가요/.test(back.options[1].description), true, "추가 개인 95% 카드: 원래 개인으로 돌아가기");
  // 전체 한도에 걸려 멈춤(꽉 참) → 계정 카드를 다시 열지
  const { totalLimitStopped } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
  const idle = "⏺ 답\n\n────────────────────────\n❯ \n────────────────────────\n  ⏵⏵ auto mode on";
  const dialog = " What do you want to do?\n ❯ 1. Stop and wait for limit to reset\n   2. Wait here, then continue automatically\n Esc to cancel";
  const ERR = "You've hit your limit · resets 4pm (Asia/Seoul)";
  eq(totalLimitStopped(ERR, dialog, 0), true, "한도 오류 + 한도 창 → 멈춤(사용량 기록과 상관없이)");
  eq(totalLimitStopped(ERR, idle, 1), true, "한도 오류 + 쉬는 화면 + 아직 100% → 멈춤");
  eq(totalLimitStopped(ERR, idle, 0.5), false, "쉬는 화면인데 한도가 이미 풀림 → 지난 오류(다시 묻지 않음)");
  eq(totalLimitStopped("You've hit your fable limit · resets 4pm", dialog, 1), false, "모델 전용 한도는 모델 한도 카드가 맡음");
  eq(totalLimitStopped(null, dialog, 1), false, "오류 답이 없으면 아님");
  eq(totalLimitStopped("API Error: 500 Internal server error", idle, 1), false, "다른 오류는 아님");
  eq(totalLimitStopped(ERR, "⏺ 쓰는 중…\n✻ Working… (esc to interrupt)", 1), false, "일하는 중이면 아님");
}

// 계정 전환의 /exit 에 뜨는 '끄면 멈추는 작업' 창(12-01 koti 탭: 예약 작업 때문에 끄지 못하고 물러남). 화면은 Claude Code 2.1.333 에서 캡처
{
  const { exitWorkDialog, exitWorkCard, handoffStay, handoffWithEarlier } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
  const TAIL = "\n  ❯ 1. Exit and stop tasks\n    2. Move to background and exit\n    3. Stay\n\n  Enter to confirm · Esc to cancel\n\n\n";
  const WIDE = `⏺ tick\n\n❯ /exit\n\n${"─".repeat(160)}\n  Background work is running\n  The following will stop when you exit:\n\n  scheduled task · every 30 minutes · reply with the single word tick\n${TAIL}`;
  const NARROW = `⏺ tick\n\n❯ /exit\n\n${"─".repeat(50)}\n  Background work is running\n  The following will stop when you exit:\n\n  scheduled   · every 30 minutes · reply with\n  task       the single word tick\n${TAIL}`;
  const TICK = "scheduled task · every 30 minutes · reply with the single word tick";
  eq(exitWorkDialog(WIDE), { tasks: [TICK], stop: 1 }, "끄기 창: 작업 줄과 '끄고 멈추기' 번호");
  eq(exitWorkDialog(NARROW), { tasks: [TICK], stop: 1 }, "끄기 창(폰 폭): 두 칸으로 접힌 표를 이어 붙임");
  const TWO = WIDE.replace(TICK, `${TICK}\n  shell · npm run dev`);
  eq(exitWorkDialog(TWO)?.tasks, [TICK, "shell · npm run dev"], "작업 둘");
  eq(exitWorkDialog("Do you want to proceed?\n❯ 1. Yes\n  2. No\n\nEnter to confirm · Esc to cancel"), null, "다른 창은 아님");
  eq(exitWorkDialog("❯ \n────\n  ⏵⏵ auto mode on"), null, "창 없음");
  const c = exitWorkCard({ tasks: [TICK], cur: "personal2", want: "personal", cleared: true });
  eq([c.question.split("\n")[0], c.question.includes(`- ${TICK}`), c.options.map((o) => o.label)], ["개인 계정으로 바꾸려고 Claude Code 를 끄는데, 끄면 멈추는 작업이 있어요:", true, ["작업 멈추고 바꾸기", "바꾸지 않기"]], "끄기 카드: 바꿀 계정·작업 목록·선택지 둘");
  eq([c.options[1].description.includes("추가 개인 계정을 계속 써요"), c.options[1].description.includes("인수인계 문서를 읽혀"), exitWorkCard({ tasks: [], cur: "personal", want: "work" }).options[1].description.includes("인수인계")], [true, true, false], "바꾸지 않기 설명: 지금 계정, 비웠을 때만 문서 안내");
  const stay = handoffStay({ account: "personal2", docPath: "/w/.work/handoff/a.md", transcript: "/t.jsonl" });
  eq([stay.startsWith("[계정 전환 취소] 끄면 멈추는 작업이 있어 추가 개인 계정을 그대로 쓰기로"), stay.includes("인수인계 문서 /w/.work/handoff/a.md 를 읽고"), stay.includes("\n")], [true, true, false], "바꾸지 않기 글: 문서 경로, 한 줄");
  eq(handoffStay({ account: "personal", docPath: null, transcript: "/t.jsonl" }).includes("대화 기록 파일 /t.jsonl (한 줄에 JSON 하나)"), true, "바꾸지 않기 글: 문서가 없으면 대화 기록");
  const res = handoffResume({ reason: "앱에서 개인 계정을 골라", docPath: "/w/a.md", transcript: "/t.jsonl", stopped: [TICK] });
  eq([res.includes(`작업을 멈췄습니다(${TICK})`), res.includes("\n"), handoffResume({ reason: "x", docPath: "/w/a.md", transcript: "/t" }).includes("멈췄습니다")], [true, false, false], "이어 가기 글: 멈춘 작업(있을 때만), 한 줄");
  eq(handoffWithEarlier("# 인수인계\n본문\n", "/w/old.md"), "# 인수인계\n본문\n\n## 앞 인수인계 문서(연결부가 덧붙임)\n\n계정 전환이 중간에 멈춰 이 대화를 한 번 비웠습니다. 그 전의 일은 /w/old.md 에 있으니 함께 읽으세요.\n", "앞 문서 덧붙임");
  eq(handoffWithEarlier("# 인수인계\n", null), "# 인수인계\n", "앞 문서 없으면 그대로");
  eq(handoffAsk("x").includes("예약 작업(/loop·CronCreate"), true, "인수인계 요청: 예약 작업을 적게 함");
  const later = handoffResume({ reason: "x", docPath: "/w/a.md", transcript: "/t.jsonl", later: "/w/b.jsonl" });
  eq([later.includes("/w/a.md 를 먼저 읽으세요. 문서를 남긴 뒤에도 대화가 이어졌으니 그 기록 /w/b.jsonl (한 줄에 JSON 하나)도 끝에서부터 읽으세요."), later.includes("\n"), res.includes("이어졌으니")], [true, false, false], "이어 가기 글: 문서 뒤에 이어진 대화 기록(있을 때만), 한 줄");
}

// 폰 카드 때문에 낮아져 잘려 그려진 끄기 창(12-10 한 탭: 제목이 밀려나 '맥에서 창을 닫음'으로 보고 전환을 버림).
// 화면은 Claude Code 2.1.341 을 시험 tmux 칸에서 높이·폭을 바꿔 가며 캡처(안내 줄이 소문자)
{
  const { exitWorkShown, exitWorkClosed } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
  const G = "\n  enter to confirm · esc to cancel\n";
  const FULL = `❯ /exit\n${"─".repeat(50)}\n  Background work is running\n  The following will stop when you exit:\n\n  scheduled   · every 30 minutes · reply with\n  task       the single word tick\n\n  ❯ 1. Exit and stop tasks\n    2. Move to background and exit\n    3. Stay\n${G}`;
  const H10 = `  The following will stop when you exit:\n\n  scheduled   · every 30 minutes · reply with\n  task       the single word tick\n\n  ❯ 1. Exit and stop tasks\n  ↓ 2. Move to background and exit\n${G}`;
  const H8 = `  task         확인(매일 08:00~20:00, 5~25분\n               임의 간격): \`/…\n  … +1 item\n\n  ❯ 1. Exit and stop tasks\n${G}`;
  const H6 = `  … +1 item\n\n  ❯ 1. Exit and stop tasks\n${G}`;
  const H5 = `\n  ❯ 1. Exit and stop tasks\n${G}`;
  const INPUT = `✻ Brewed for 4s · done 2:13 PM\n❯ /exit\n${"─".repeat(50)}\n❯ \n${"─".repeat(50)}\n  ⏸ manual mode on · ? for shortcuts · ← 1 agent`;
  const OTHER = " Bash command\n\n   touch /tmp/x\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend";
  for (const [s, n] of [[FULL, "다 보임"], [H10, "10줄: 제목 밀림·'↓ 2.'"], [H8, "8줄: 작업 둘 중 하나와 '… +1 item'"], [H6, "6줄: '… +1 item' 과 항목 하나"], [H5, "5줄: 항목 하나와 안내 줄만"]]) {
    eq([exitWorkShown(s), exitWorkClosed(s)], [true, false], `잘린 끄기 창도 창으로 봄(${n})`);
  }
  eq([exitWorkShown(INPUT), exitWorkClosed(INPUT)], [false, true], "Esc 로 닫혀 입력창으로 돌아옴 → 닫힘");
  eq([exitWorkShown(OTHER), exitWorkClosed(OTHER)], [false, false], "다른 확인 창은 끄기 창도 아니고 닫힌 것도 아님");
  eq([exitWorkShown(""), exitWorkClosed("")], [false, false], "화면을 못 읽음(빈 글) → 닫힌 것으로 보지 않음");
  eq(exitWorkShown("  ❯ 1. Exit and stop tasks\n"), false, "안내 줄이 없으면(다시 그리는 도중) 창으로 단정하지 않음");
  eq(exitWorkClosed(`❯ 1. Exit and stop tasks\n${"─".repeat(50)}\n❯ \n${"─".repeat(50)}\n  ⏵⏵ auto mode on`), true, "지난 대화에 남은 항목 글은 창이 아님(입력창이 보임)");
}
{
  // 입력창의 흐린 제안 글(12-01 실제 탭 화면에서 뜬 모양: '❯' 뒤 NBSP·빈칸, 흐림 \e[2m … \e[0m)
  const { dropGhost } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
  const B = "\x1b[38;5;244m" + "─".repeat(40) + "\x1b[39m";
  const MODE = "  \x1b[38;5;153m⏸ manual mode on\x1b[39m · ? for shortcuts";
  const box = (...ls) => ["\x1b[38;5;174m⏺\x1b[39m 다시 걸까요?", "", B, ...ls, B, MODE].join("\n");
  const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
  const ghost = box("\x1b[39m❯  \x1b[2m응, 이 세션에서 다시 걸어줘\x1b[0m");
  eq([inputEmpty(strip(ghost)), inputEmpty(dropGhost(ghost))], [false, true], "흐린 제안 글: 그냥 읽으면 글이 있고, 빼면 빈 입력창");
  eq(dropGhost(ghost).split("\n")[3], "❯ ", "제안 글을 뺀 줄은 빈 입력창 줄과 같음");
  eq(inputLine(dropGhost(box("\x1b[39m❯  친 글 abc"))), "친 글 abc", "친 글은 그대로");
  eq(inputLine(dropGhost(box("\x1b[39m❯  [Pasted text #1 +40 lines]"))), "[Pasted text #1 +40 lines]", "붙여 넣은 글 표시는 그대로");
  eq(inputLine(dropGhost(box("\x1b[39m❯  \x1b[38;5;2m초록 글\x1b[39m"))), "초록 글", "색 번호 2(38;5;2)는 흐림이 아님");
  eq(inputEmpty(dropGhost(box("\x1b[39m❯  \x1b[2m좁은 폭에서 접힌", "  제안 글 둘째 줄\x1b[0m"))), true, "두 줄로 접힌 제안 글(흐림이 줄을 넘어 이어짐)");
  eq(inputLine(dropGhost(box("\x1b[39m❯  \x1b[1m\x1b[2m흐림\x1b[22m 보통"))), "보통", "22 로 흐림이 풀림");
  const dlg = "\x1b[2m  설명 줄\x1b[0m\n❯ 1. Yes \x1b[2m(흐린 설명)\x1b[0m\n  2. No\n\nEnter to confirm · Esc to cancel";
  eq(dropGhost(dlg), strip(dlg), "입력창이 아닌 '❯' 줄(질문 창)은 그대로");
  eq(dropGhost("\x1b[48;5;237m 셸 줄   \x1b[49m\n\x1b[39m❯  \x1b[2m제안\x1b[0m\n" + B), " 셸 줄\n❯ \n" + "─".repeat(40), "줄 끝 빈칸은 글로 읽을 때처럼 뺌");
}
{
  // 대화가 뒤 작업으로 넘어감(12-02 실제 대화 기록 끝 모양. 글은 지어냄)
  const { continuedInOf, parkedResumeArgs, parkedCard } = await import(new URL("../claude-feed.mjs", import.meta.url).pathname);
  const S = "668f63b5-fbd7-4ad7-aa38-6dcfb0f6885e";
  const J = (o) => JSON.stringify(o);
  const tail = [
    '"cut":"잘린 앞줄"}',
    J({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "답함" }] } }),
    J({ type: "attachment", attachment: { type: "session_cron_carry", tasks: [{ id: "2b74d146" }] } }),
    J({ type: "cost-state", sessionId: "a6a2a900" }),
    J({ type: "continued-in", timestamp: "2026-12-02T03:15:28.832Z", sessionId: "a6a2a900", continuedInSessionId: S }),
    "",
  ].join("\n");
  eq(continuedInOf(tail), S, "넘긴 줄이 끝에 있음 → 이어진 대화 번호");
  eq(continuedInOf(tail + J({ type: "user", message: { role: "user", content: "다시 씀" } }) + "\n"), null, "넘긴 뒤 이 대화에 말이 더 있으면 아님");
  eq(continuedInOf(tail + J({ type: "cost-state" }) + "\n"), S, "넘긴 뒤 기록 줄만 붙으면 그대로");
  eq(continuedInOf(J({ type: "continued-in", continuedInSessionId: "not-a-uuid" })), null, "번호 모양이 아니면 아님");
  eq(continuedInOf(""), null, "빈 글");
  eq(parkedResumeArgs(["--permission-mode", "auto"], "claude-opus-5-5", S), ["--permission-mode", "auto", "--model", "claude-opus-5-5", "--resume", S], "쓰던 모델을 붙여 이어 켬");
  eq(parkedResumeArgs(["--model", "haiku", "--permission-mode", "auto"], "claude-opus-5-5", S), ["--model", "haiku", "--permission-mode", "auto", "--resume", S], "켤 때 정한 모델은 그대로");
  eq(parkedResumeArgs(["--model=haiku"], "claude-opus-5-5", S), ["--model=haiku", "--resume", S], "--model=값 형태도 그대로");
  eq(parkedResumeArgs([], null, S), ["--resume", S], "모델을 모르면 넣지 않음");
  eq(parkedResumeArgs([], "claude-opus-4-6[1m]", S), ["--resume", S], "셸에서 글롭이 되는 글자가 있으면 넣지 않음");
  const c = parkedCard();
  eq([c.options.length, c.options[0].label, c.question.includes("ctrl+b")], [2, "탭으로 되돌리기", true], "카드: 되돌리기가 첫째, 까닭(ctrl+b)을 적음");
}
console.log(`전체 ${total}개 중 틀림 ${fail}개`);
process.exit(fail ? 1 : 0);
