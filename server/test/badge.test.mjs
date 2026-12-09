// 앱 아이콘 숫자(확인 안 한 탭 수) 시험: node server/test/badge.test.mjs (Apple 로 보내지 않음)
// 보는 것: 세는 규칙(답 기다림·안 본 끝남, 백그라운드 탭은 물을 때만), 알림마다 숫자를 싣는지, 숫자만 바꾸는 알림(같으면 다시 안 보냄, 안드로이드 제외)
// 작성: 서문교
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const dir = mkdtempSync(`${tmpdir()}/badge-`);
writeFileSync(`${dir}/key.p8`, "가짜 키");
Object.assign(process.env, {
  PI_REMOTE_PUSH_FILE: `${dir}/push.json`, PI_REMOTE_APNS_KEY: `${dir}/key.p8`,
  PI_REMOTE_APNS_KEY_ID: "TEST", PI_REMOTE_APNS_TEAM: "TEAM", PI_REMOTE_APNS_TOPIC: "com.munggo.piremote",
});
delete process.env.PI_REMOTE_PUSH_DRYRUN;
const m = await import("../push.mjs");
const { unreadTabs } = await import("../windows.mjs");
let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };

// 1. 세는 규칙
const wins = [
  { status: "asking" }, { status: "yourturn" }, { status: "working" }, { status: "" },
  { status: "yourturn", bg: { by: "ai" } }, { status: "asking", bg: { by: "ai" } },
];
ok(unreadTabs(wins) === 3, "답 기다림 둘(백그라운드 포함) + 안 본 끝남 하나(백그라운드의 끝남은 빼고)");
ok(unreadTabs([]) === 0 && unreadTabs(null) === 0, "탭이 없거나 못 읽으면 0");

// 2. 보내기
const sent = [];
m.setAlertSenderForTest(async (t, payload, opts) => { sent.push({ token: t.token, payload, opts }); return { status: 200 }; });
m.registerToken("a".repeat(64), "sandbox");
m.registerToken("fcm-token-1", undefined, undefined, "fcm");
let count = 2;
m.setBadgeProvider(() => count);
m.setPrefs({ prompt: true });
await m.notify({ kind: "prompt", title: "탭", body: "답을 기다려요", window: 1 });
const ios = sent.filter((s) => s.token === "a".repeat(64));
ok(ios.length === 1 && ios[0].payload.aps.badge === 2 && ios[0].payload.aps.alert.title === "탭", "알림에 지금 숫자(2)를 실음");
sent.length = 0;
await m.pushBadge(2);
ok(sent.length === 0, "알림으로 이미 보낸 숫자면 숫자 알림을 또 보내지 않음");
await m.pushBadge(0);
ok(sent.length === 1 && sent[0].payload.aps.badge === 0 && !sent[0].payload.aps.alert && !sent[0].payload.aps.sound && sent[0].opts.priority === "5",
  "숫자가 바뀌면 숫자만(글·소리 없이, 낮은 우선순위)");
ok(sent.every((s) => s.token !== "fcm-token-1"), "안드로이드 기기에는 숫자 알림을 보내지 않음");
await m.pushBadge(0);
ok(sent.length === 1, "같은 숫자는 다시 보내지 않음");
await m.pushBadge(-1);
await m.pushBadge(1.5);
ok(sent.length === 1, "잘못된 숫자는 버림");
m.setBadgeProvider(() => { throw new Error("못 셈"); });
sent.length = 0;
await m.notify({ kind: "prompt", title: "탭", body: "또", window: 1 });
ok(sent.length >= 1 && sent[0].payload.aps.badge === undefined, "못 세면 숫자 없이 알림만");

rmSync(dir, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
