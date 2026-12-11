// 맡긴 일 결과함 시험: node server/test/delegated.test.mjs (Apple 로 보내지 않음)
// 보는 것: 결과 모으기·새것부터·안 본 수·읽음(한 건·모두)·7일 지나면 지움·파일 권한·망가진 파일,
//          알림 소켓으로 온 맡긴 일 알림이 결과함에 들어가고 그 알림이 결과함을 열게(따로 묶음·펼칠 결과), 보통 알림은 그대로
//          받은함 1단계(12-11): 카드 종류·번호·승인 안내 줄·처리 전 승인 보관, 받은함에만 넣기(push: false)·처리 메시지(op)
// 작성: 서문교
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";

const dir = mkdtempSync(`${tmpdir()}/delegated-`);
writeFileSync(`${dir}/key.p8`, "가짜 키");
Object.assign(process.env, {
  PI_REMOTE_PUSH_FILE: `${dir}/push.json`, PI_REMOTE_APNS_KEY: `${dir}/key.p8`,
  PI_REMOTE_APNS_KEY_ID: "TEST", PI_REMOTE_APNS_TEAM: "TEAM", PI_REMOTE_APNS_TOPIC: "com.munggo.piremote",
});
delete process.env.PI_REMOTE_PUSH_DRYRUN;
const push = await import("../push.mjs");
const { createDelegatedInbox, taskName } = await import("../delegated.mjs");
let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };
const DAY = 86400 * 1000;

// 1. 결과함
let t = Date.UTC(2026, 11, 9, 2, 0, 0);
const file = `${dir}/delegated.json`;
const box = createDelegatedInbox({ file, now: () => t });
ok(box.list().length === 0 && box.unread() === 0 && box.summary().count === 0, "처음에는 비어 있음");
const win = { index: 50, name: "⚙️ 수능 단어 다음 단계", bg: { by: "ai", from: 0, fromName: "비서", started: 1, done: 0 } };
const a = box.add({ kind: "done", title: "맡긴 일이 끝났어요: ⚙️ 수능 단어 다음 단계", body: "첫 줄", window: 50, durationSec: 1234.6, name: "⚙️ 수능 단어 다음 단계", result: "  긴 결과\n둘째 줄  " }, win);
ok(a.name === "수능 단어 다음 단계" && a.window === 50 && a.ok && a.by === "ai" && a.from === 0 && a.fromName === "비서" && a.durationSec === 1235 && a.text === "긴 결과\n둘째 줄" && !a.read,
  "알림과 그때의 탭 정보로 한 건(이름 앞 표시 떼기·결과 전문·시킨 쪽)");
t += 60_000;
const b = box.add({ kind: "error", title: "맡긴 일이 멈췄어요: x", body: "오류 줄", window: 51 }, null);
ok(!b.ok && b.text === "오류 줄" && b.by === "" && b.from === null && b.name === "맡긴 일이 멈췄어요: x", "멈춘 일·탭이 이미 없음: 결과 전문이 없으면 알림 본문, 이름이 없으면 알림 제목");
ok(box.list()[0].id === b.id && box.list()[1].id === a.id, "목록은 새것부터");
ok(box.unread() === 2 && box.summary().unread === 2 && box.summary().last === b.id, "안 본 수와 마지막 결과");
ok(box.markRead(a.id) && box.unread() === 1 && !box.markRead(a.id), "한 건 읽음(두 번째는 바뀐 것 없음)");
ok(box.markRead("all") && box.unread() === 0, "모두 읽음");
ok((statSync(file).mode & 0o777) === 0o600, "파일은 나만 읽게(0600)");
const again = createDelegatedInbox({ file, now: () => t });
ok(again.list().length === 2 && again.unread() === 0, "다시 켜도(브리지 다시 시작) 남아 있음");
t += 7 * DAY - 30_000;   // a 는 7일 지남, b 는 아직
ok(again.list().length === 1 && again.list()[0].id === b.id, "7일 지난 결과는 지움");
const big = box.add({ kind: "done", window: 52, result: "가".repeat(9000) }, null);
ok(big.text.length === 4000, "결과 글은 4000자까지");
writeFileSync(`${dir}/broken.json`, "{ 망가짐");
ok(createDelegatedInbox({ file: `${dir}/broken.json` }).list().length === 0, "망가진 파일이면 빈 결과함으로 시작");
ok(taskName("⚙ 할 일") === "할 일" && taskName("bg 옛 탭") === "옛 탭" && taskName("그냥") === "그냥", "탭 이름 앞 표시 떼기(앱과 같음)");

// 2. 알림 소켓 → 결과함 → 알림(결과함 열기·따로 묶음)
const sent = [];
push.setAlertSenderForTest(async (tk, payload) => { sent.push(payload); return { status: 200 }; });
push.registerToken("b".repeat(64), "sandbox");
push.setBadgeProvider(() => 3);
const inbox = createDelegatedInbox({ file: `${dir}/sock.json` });
push.setDelegatedSink((m) => (m.op ? inbox.op(m) : inbox.add(m, null)));
const sock = `${dir}/notify.sock`;
const srv = push.startNotifySocket(sock);
await new Promise((r) => srv.once("listening", r));
const send = (o) => new Promise((r) => { const c = createConnection(sock, () => c.end(`${JSON.stringify(o)}\n`)); c.on("close", r); });
await send({ kind: "done", title: "맡긴 일이 끝났어요: 일", body: "요약", window: 50, durationSec: 5, background: true, name: "⚙️ 일", result: "전문" });
await send({ kind: "prompt", title: "질문", body: "물어요", window: 2 });
for (let i = 0; i < 50 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
const it = inbox.list()[0];
const dp = sent.find((p) => p.kind === "done");
const qp = sent.find((p) => p.kind === "prompt");
ok(inbox.list().length === 1 && it.text === "전문" && it.name === "일", "맡긴 일 알림이 결과함에 들어감(보통 알림은 안 들어감)");
ok(dp?.open === "delegated" && dp?.delegated === it.id && dp?.aps?.["thread-id"] === "antenna-delegated", "맡긴 일 알림: 누르면 결과함의 그 결과, 알림 센터에서 따로 묶음");
ok(qp && !qp.open && !qp.delegated && qp.aps["thread-id"] === "pi-2", "보통 알림은 예전 그대로(탭별 묶음)");
// 받은함 카드: 승인 요청은 울리고, push: false 인 소식은 받은함에만, 처리 메시지는 알림 없이 상태만
const before = sent.length;
await send({ kind: "done", title: "답장 초안을 보낼까요", body: "받는 사람·본문", window: 0, background: true, card: "approval", action: "초안을 보낸다" });
await send({ kind: "done", title: "심사 중으로 바뀜", body: "할 일 없음", window: 0, background: true, card: "news", push: false });
for (let i = 0; i < 50 && inbox.list().length < 3; i++) await new Promise((r) => setTimeout(r, 20));
const apNo = inbox.list().find((x) => x.card === "approval")?.no;
await send({ op: "inbox-status", no: apNo, status: "declined" });
for (let i = 0; i < 50 && inbox.get(apNo)?.status !== "declined"; i++) await new Promise((r) => setTimeout(r, 20));
await new Promise((r) => setTimeout(r, 100));
ok(inbox.list().length === 3 && inbox.list()[0].name === "🔔 심사 중으로 바뀜", "소켓으로 온 카드가 받은함에 들어감");
ok(sent.length === before + 1 && sent[before].open === "delegated" && sent[before].aps.alert.title === "답장 초안을 보낼까요", "승인 요청만 폰에 알림(push: false 소식은 안 울림)");
ok(inbox.get(apNo)?.status === "declined" && inbox.get(apNo)?.read === true, "처리 메시지로 상태가 바뀜(알림 없음)");
srv.close();

// 3. 받은함 1단계(12-11): 카드 종류·번호·승인 안내·보관
let t2 = Date.UTC(2026, 11, 11, 2, 0, 0);
const cf = `${dir}/cards.json`;
writeFileSync(cf, JSON.stringify({ items: [{ id: "old1", at: t2 - 1000, name: "옛 결과", text: "x", read: true }] }));   // 번호 없는 예전 파일
const cb = createDelegatedInbox({ file: cf, now: () => t2 });
const r1 = cb.add({ kind: "done", title: "예약작업이 끝났어요: 고양이", body: "시안 8", window: 0, name: "고양이 움직임", card: "result" }, { index: 0, name: "비서" });
ok(r1.no === 1 && r1.card === "result" && r1.name === "고양이 움직임" && r1.text === "시안 8" && !("action" in r1) && !("status" in r1), "예전 파일(번호 없음)에서 1번부터, 결과 카드는 보낸 이름 그대로");
const ap = cb.add({ kind: "done", title: "답장 초안을 보낼까요", body: "받는 사람: a@example.com\n본문: 안녕하세요", card: "approval", action: "답장 초안을 a@example.com 에 보낸다", source: "하트비트 7" }, null);
ok(ap.no === 2 && ap.name === "🙋 답장 초안을 보낼까요" && ap.status === "pending" && ap.action === "답장 초안을 a@example.com 에 보낸다" && ap.source === "하트비트 7"
  && ap.text === "받는 사람: a@example.com\n본문: 안녕하세요\n\n승인하려면 비서에게 '받은함 2 승인'이라고 말해 주세요. 미루려면 '받은함 2 나중에', 안 하려면 '받은함 2 안 함'.", "승인 요청: 번호·이름 표시·하려던 일·글 끝 안내");
const nw = cb.add({ title: "미팅 상대 답장 옴", body: "확인해 보세요", card: "news" }, { index: 0, name: "비서" });
const al = cb.add({ title: "15:30 회의", body: "", card: "alert" }, { index: 0, name: "비서" });
const pr = cb.add({ title: "12/13 미팅 준비 자료", body: "https://claude.ai/artifact/x", card: "prep", name: "12/13 미팅 준비" }, null);
ok(nw.name === "🔔 미팅 상대 답장 옴" && al.name === "⏰ 15:30 회의" && pr.name === "📋 12/13 미팅 준비" && !("status" in nw), "소식·알림·준비 자료: 종류 표시 + 제목(그때 탭 이름 '비서'가 아님)");
const weird = cb.add({ title: "x", card: "hack", action: "rm" }, null);
ok(weird.card === "result" && !("action" in weird), "모르는 종류는 결과로, action 은 승인 요청에만");
const longAp = cb.add({ title: "긴 것", body: "가".repeat(9000), card: "approval" }, null);
ok(longAp.text.length === 4000 && longAp.text.endsWith(`'받은함 ${longAp.no} 안 함'.`), "긴 승인 글도 안내는 잘리지 않음(4000자 안)");
ok(cb.get(2)?.id === ap.id && cb.get(99) === null, "번호로 찾기");
ok(cb.setStatus(3, "approved") === null && cb.setStatus(2, "done") === null && cb.get(2).status === "pending", "승인 요청이 아니거나 모르는 상태는 안 바꿈");
t2 += 8 * DAY;
ok(cb.list().map((x) => x.no).join(",") === `${longAp.no},2`, "처리 안 한 승인 요청은 7일이 지나도 남음(나머지는 지움)");
const done2 = cb.op({ op: "inbox-status", no: 2, status: "approved" });
ok(done2?.status === "approved" && done2.read && done2.handledAt === t2 && cb.get(2), "처리 메시지로 승인(읽음으로), 오래 기다린 요청도 처리하자마자 지우지 않음");
const re = createDelegatedInbox({ file: cf, now: () => t2 });
ok(re.get(2)?.status === "approved" && re.add({ title: "다음" }, null).no === longAp.no + 1, "처리 상태·다음 번호가 파일에 남음(다시 켜도 번호가 겹치지 않음)");
t2 += 7 * DAY + 1;
re.list();
ok(!re.get(2) && re.get(longAp.no)?.status === "pending", "처리한 요청은 처리한 때부터 7일 뒤 지움, 처리 안 한 것은 그대로");

rmSync(dir, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
