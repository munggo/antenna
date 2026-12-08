// 앱 화면 시험(AAI 음성 입력)의 가짜 받아쓰기: server/stt/whisper.py 와 같은 줄 약속으로, 정해 둔 답을 순서대로 준다(모델을 띄우지 않음).
// 시험 브리지가 PI_REMOTE_STT_CMD 로 띄운다. 띄워지면 /tmp/ptest/voice-started 에 적고(마이크를 누르면 맥이 미리 띄우는지 보려고),
// 받은 요청은 /tmp/ptest/voice-reqs 에 한 줄씩(녹음 크기·언어·힌트가 있었는지) 적는다.
import { appendFileSync, statSync } from "node:fs";
import { createInterface } from "node:readline";

const W = process.env.FAKE_STT_DIR || "/tmp/ptest";
const ANSWERS = [
  { text: "시험으로 받아쓴 글" },                       // ■: 입력창에 채우기만
  { text: `echo 음성시험 > ${W}/voice-sent` },          // ↑: 받아쓰자마자 보냄(셸 탭에서 이 명령이 돌아 파일이 생김)
  { text: "" },                                         // 말소리 없음
  { error: "흉내 오류" },                                // 받아쓰기 오류(그 뒤로도 같음)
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
    const a = ANSWERS[Math.min(n++, ANSWERS.length - 1)];
    setTimeout(() => say({ id: q.id, ...a, ms: 400, peak: 0.1 }), 400);   // '받아쓰는 중'이 잠깐 보이게
  })
  .on("close", () => process.exit(0));
