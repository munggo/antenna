// 앱 화면 시험(AAI 음성 입력)의 가짜 받아쓰기: server/stt/whisper.py 와 같은 줄 약속으로, 정해 둔 답을 순서대로 준다(모델을 띄우지 않음).
// 시험 브리지가 PI_REMOTE_STT_CMD 로 띄운다. 띄워지면 /tmp/ptest/voice-started 에 적고(마이크를 누르면 맥이 미리 띄우는지 보려고),
// 받은 요청은 /tmp/ptest/voice-reqs 에 한 줄씩(녹음 크기·언어·힌트가 있었는지) 적는다.
import { appendFileSync, existsSync, statSync, unlinkSync } from "node:fs";
import { createInterface } from "node:readline";

const W = process.env.FAKE_STT_DIR || "/tmp/ptest";
const ANSWERS = [
  { text: "시험으로 받아쓴 글" },                       // ■: 입력창에 채우기만
  // ↑: 받아쓰자마자 보냄(셸 탭에서 이 명령이 돌아 파일이 생김). 받아쓰는 동안 입력창이 막히지 않는지 보게 늦게 답함
  { text: `echo 음성시험 > ${W}/voice-sent`, delay: 2500 },
  { text: "" },                                         // 말소리 없음
  { error: "흉내 오류" },                                // 받아쓰기 오류
  // ↑ 뒤 다른 탭으로 옮김: 녹음한 탭에서 돌았는지 보려고 그 탭의 칸 번호를 적음. 시험이 탭을 옮긴 뒤 voice-go 를 만들면 답함
  { text: `echo $TMUX_PANE > ${W}/voice-sent2`, waitFor: "voice-go" },
  // 대화 연결부가 있는 탭에서 ↑ 뒤 다른 탭으로 옮김: 그 탭 연결부가 받았는지(가짜 피드가 <이름>-sent 에 적음)
  { text: "연결부 탭으로 갈 말", waitFor: "voice-go" },
  { error: "흉내 오류" },                                // 대화 탭의 ↑ 가 실패 → 말풍선에 다시 시도
  { text: "다시 해서 간 말" },                            // 다시 시도(그 뒤로도 같음)
];

appendFileSync(`${W}/voice-started`, `${process.pid}\n`);
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
say({ ready: true, ms: 1 });
let n = 0;
createInterface({ input: process.stdin })
  .on("line", (line) => {
    const q = JSON.parse(line);
    let size = -1;
    try { size = statSync(q.path).size; } catch {}
    appendFileSync(`${W}/voice-reqs`, JSON.stringify({ size, lang: q.lang, hint: !!q.hint }) + "\n");
    // 영상 소리(AAK): 순서와 상관없이 늘 같은 답(음성 시험의 차례를 쓰지 않음)
    const a = /\/vid-\d+\.mp4$/.test(String(q.path)) ? { text: "영상 속 시험 말" } : ANSWERS[Math.min(n++, ANSWERS.length - 1)];
    const { delay = 400, waitFor, ...ans } = a;
    const answer = () => setTimeout(() => say({ id: q.id, ...ans, ms: delay, peak: 0.1 }), delay);   // '받아쓰는 중'이 잠깐 보이게
    if (!waitFor) return answer();
    // 시험이 신호 파일을 만들 때까지 기다렸다가 답함(그 사이 탭을 옮김). 길어도 60초
    const until = Date.now() + 60_000;
    const poll = setInterval(() => {
      if (!existsSync(`${W}/${waitFor}`) && Date.now() < until) return;
      clearInterval(poll);
      try { unlinkSync(`${W}/${waitFor}`); } catch {}
      answer();
    }, 100);
  })
  .on("close", () => process.exit(0));
