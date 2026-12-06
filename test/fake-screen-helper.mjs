// 앱 화면 시험(test/app.sh)의 가짜 맥 화면 도우미: 맥 화면을 찍거나 클릭하지 않는다.
// 진짜 도우미(server/screen/antenna-screen.swift)와 같은 방식으로 말한다: 권한·화면 크기를 알리고,
// 다음 장면을 달라고 할 때마다 정해 둔 JPEG(FAKE_SCREEN_JPEG)를 보내고, 받은 명령은 한 줄씩 FAKE_SCREEN_LOG 에 적는다.
// 시험 브리지가 PI_REMOTE_SCREEN_HELPER 로 이것을 띄운다
import { appendFileSync, readFileSync } from "node:fs";

const JPEG = readFileSync(process.env.FAKE_SCREEN_JPEG);
const LOG = process.env.FAKE_SCREEN_LOG || "/tmp/ptest/screen.log";
const out = (kind, body) => {
  const b = Buffer.from(body);
  const h = Buffer.alloc(5);
  h.writeUInt32BE(b.length + 1);
  h[4] = kind;
  process.stdout.write(Buffer.concat([h, b]));
};
out(1, JSON.stringify({ t: "perm", screen: true, input: true }));
out(1, JSON.stringify({ t: "info", w: 1600, h: 1040, sw: 1512, sh: 982 }));
out(2, JPEG);   // 첫 장면은 달라고 하기 전에 보낸다(진짜 도우미와 같게)
appendFileSync(LOG, `${JSON.stringify({ t: "start" })}\n`);
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    let m = null;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.t === "want") out(2, JPEG);
    else appendFileSync(LOG, `${line}\n`);
  }
});
// 브리지가 연결을 닫으면 입력을 닫고 곧바로 끝내라는 신호를 보낸다: 어느 쪽이 먼저 오든 끝났다고 적는다
let ended = false;
const end = () => {
  if (!ended) appendFileSync(LOG, `${JSON.stringify({ t: "end" })}\n`);
  ended = true;
  process.exit(0);
};
process.stdin.on("end", end);
process.on("SIGTERM", end);
