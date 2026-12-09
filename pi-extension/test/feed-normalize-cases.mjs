// 작성: 서문교
// pi 연결부가 pi 메시지를 폰용 메시지로 바꾸는 시험: sh test/run.sh (FEED_PATH 에 확장 사본)
const m = await import(process.env.FEED_PATH);
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };

// 맡긴 일 결과(bg-result 로 넣은 custom 메시지): 앱이 내 말풍선 대신 결과 카드로 그림(12-09 사용자: 내가 보낸 글처럼 보임)
const res = (content, details) => ({ role: "custom", customType: "bgtab-result", content, display: true, details, timestamp: 1 });
const done = m.normalize(res("맡긴 일 '단어 정리'(탭 51)이 끝났어요.\n\n결과 요약:\n## 정리 결과\n3,144개 확인", { name: "단어 정리", window: 51, by: "ai", ok: true }), "c1");
ok(done?.role === "user" && done.delegated?.name === "단어 정리" && done.delegated.window === 51 && done.delegated.ok === true, "결과 카드 정보(이름·탭·끝남)");
ok(done?.text === "## 정리 결과\n3,144개 확인", `글은 결과 요약만(지금: ${JSON.stringify(done?.text)})`);
const stop = m.normalize(res("Delegated task 'Fix build' (tab 52) stopped.\n\nResult summary:\nNo signing key", { name: "Fix build", window: 52, ok: false }), "c2");
ok(stop?.delegated?.ok === false && stop.text === "No signing key", "멈춘 결과, 영어 머리줄");
const bare = m.normalize(res("맡긴 일 '빈 결과'(탭 53)이 끝났어요.", { name: "빈 결과", window: 53, ok: true }), "c3");
ok(bare?.delegated?.name === "빈 결과" && bare.text === "", "결과 글이 없으면 빈 글");
ok(m.normalize({ role: "custom", customType: "other", content: "x", display: true }, "c4") === null, "다른 custom 메시지는 그리지 않음(전과 같음)");
const user = m.normalize({ role: "user", content: "맡긴 일 '가짜'(탭 1)이 끝났어요." }, "u1");
ok(user?.role === "user" && !user.delegated, "내가 친 글은 그대로 내 말풍선");

console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
