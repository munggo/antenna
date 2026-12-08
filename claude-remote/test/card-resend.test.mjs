// 카드 되살리기·번호 없는 창의 허용 시험(모델을 부르지 않음, 50초쯤).
// 12-08 사용자 보고: 아티팩트 지우기 확인 창('❯ No' / '  Yes')이 맥에 21분 떠 있었는데 폰에는 카드가 없었다. 연결부는 승인 카드가
// 떠 있다고 여겨 화면 창 카드도 띄우지 않았고, 폰 글은 '카드에서 먼저 답하라'며 막혔다. 게다가 그 창은 승인 훅으로 와서
// 승인 카드의 '허용'(숫자 1)으로는 답이 되지 않는다. 가짜 Claude Code 창(fake-dialog.mjs)과 연결부에 앱처럼 붙어 본다.
// 1) 열린 승인 카드를 주기마다 다시 보냄(앱이 잃어도 되살아남). 닫힌 카드는 보내지 않음
// 2) 폰 글이 창에 막히면 알림과 함께 그 자리에서 카드를 다시 보냄. 승인 카드가 있으면 화면 창 카드는 따로 띄우지 않음
// 3) 허용: 번호 없는 창은 Yes 로 옮겨 Enter, 번호 고르기 창은 예전처럼 '1'. 거부는 Esc
// 4) 훅 없이 뜬 창에 폰 글이 막히면 화면 창 카드를 기다리지 않고 바로 띄우고, 그 카드도 주기마다 다시 보냄
// 시험 세션(cardresendtest)·가짜 홈을 만들고 끝나면 지운다. 쓰는 tmux 세션과 쓰는 연결부는 건드리지 않는다(알림도 가짜 홈으로만 감).
// 실행: node claude-remote/test/card-resend.test.mjs
import { execFileSync, spawn } from "node:child_process";
import { createConnection } from "node:net";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FEED = join(HERE, "..", "claude-feed.mjs"), FAKE = join(HERE, "fake-dialog.mjs");
const S = "cardresendtest", ROOT = `/tmp/antenna-cardresend-${process.pid}`, HOME = `${ROOT}/home`;
const RESEND_SEC = 4;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tm = (...a) => { try { return execFileSync("tmux", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const waitFor = async (fn, ms, step = 100) => { for (let t = 0; t < ms; t += step) { const v = fn(); if (v) return v; await sleep(step); } return fn(); };

mkdirSync(`${HOME}/.cache/pi-remote/feed`, { recursive: true });
mkdirSync(`${ROOT}/bin`, { recursive: true });
const fakeBin = `${ROOT}/bin/9.9.9`;
try { linkSync(process.execPath, fakeBin); } catch { symlinkSync(process.execPath, fakeBin); }
tm("kill-session", "-t", `=${S}`);
tm("new-session", "-d", "-s", S, "-x", "100", "-y", "30", "-c", "/tmp");
const pane = tm("display", "-p", "-t", `${S}:`, "#{pane_id}");
tm("send-keys", "-t", pane, "-l", `exec ${fakeBin} ${FAKE} ${ROOT}`);
tm("send-keys", "-t", pane, "Enter");
await waitFor(() => /^\d+\.\d+\.\d+$/.test(tm("display", "-p", "-t", pane, "#{pane_current_command}") ?? ""), 5000);
const tag = pane.replace(/\W/g, "");
const SOCK = `${HOME}/.cache/pi-remote/feed/${tag}.sock`, HOOKLOG = `${HOME}/.cache/pi-remote/feed/${tag}.hooks.log`;
const feed = spawn(process.execPath, [FEED, pane], { env: { ...process.env, HOME, PI_REMOTE_CARD_RESEND_SEC: String(RESEND_SEC) }, stdio: "ignore" });
let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  try { feed.kill(); } catch {}
  tm("kill-session", "-t", `=${S}`);
  rmSync(ROOT, { recursive: true, force: true });
};
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));
await waitFor(() => existsSync(SOCK), 8000);

// 앱 자리: 브리지처럼 연결부 소켓에 붙어 이벤트를 받음(받은 시각을 붙여 둠)
const ev = [];
const app = createConnection(SOCK);
let buf = "";
app.setEncoding("utf8");
app.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const l = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try { ev.push({ at: Date.now(), ...JSON.parse(l) }); } catch {}
  }
});
await new Promise((r) => app.on("connect", r));
app.write('{"hello":true}\n');
ok(await waitFor(() => ev.some((e) => e.t === "snapshot"), 5000), "연결부에 붙어 처음 대화를 받음");

const cmd = (o) => app.write(`${JSON.stringify(o)}\n`);
const hook = (event) => new Promise((r) => {
  const c = createConnection(SOCK);
  c.on("error", r);
  c.on("close", r);
  c.on("connect", () => c.write(`${JSON.stringify({ cmd: "hook", once: true, event: { session_id: "s1", ...event } })}\n`));
  c.on("data", () => c.end());   // '받았음'을 받으면 닫음
});
const show = (kind) => writeFileSync(`${ROOT}/show`, kind);
const screen = () => tm("capture-pane", "-p", "-t", pane) ?? "";
const answer = () => (existsSync(`${ROOT}/answer.txt`) ? readFileSync(`${ROOT}/answer.txt`, "utf8") : "");
const keys = () => (existsSync(`${ROOT}/keys.txt`) ? readFileSync(`${ROOT}/keys.txt`, "utf8").split("\n").filter(Boolean) : []);
const reset = () => { rmSync(`${ROOT}/answer.txt`, { force: true }); rmSync(`${ROOT}/keys.txt`, { force: true }); };
const approvalsOf = (id) => ev.filter((e) => e.t === "approval" && e.item?.id === id);
const screenCards = () => ev.filter((e) => e.t === "question" && /^cc-s-/.test(e.question?.id ?? ""));
const ARTIFACT = { action: "delete", url: "https://claude.ai/artifact/abc" };

// 1) 번호 없는 창이 승인 훅으로 옴(아티팩트 지우기) → 승인 카드. 주기마다 다시 보냄
show("nav");
ok(await waitFor(() => /Permanently delete/.test(screen()), 3000), "가짜 화면에 번호 없는 확인 창");
await hook({ hook_event_name: "PreToolUse", tool_name: "Artifact", tool_use_id: "tu1", tool_input: ARTIFACT });
await hook({ hook_event_name: "PermissionRequest", tool_name: "Artifact", tool_input: ARTIFACT });
const ap = (await waitFor(() => ev.find((e) => e.t === "approval"), 5000))?.item;
ok(ap, `승인 카드가 옴(${ap?.label})`);
ok(await waitFor(() => approvalsOf(ap?.id).length >= 2, (RESEND_SEC + 2) * 1000), "열린 승인 카드를 주기마다 다시 보냄(앱이 잃어도 되살아남)");

// 2) 폰 글이 창에 막힘 → 알림 + 그 자리에서 카드를 다시 보냄(주기를 기다리지 않음: 방금 주기에 보낸 직후에 보내 봄)
const seen = approvalsOf(ap?.id).length;
await waitFor(() => approvalsOf(ap?.id).length > seen, (RESEND_SEC + 2) * 1000);
await sleep(300);
const t2 = Date.now();
cmd({ cmd: "send", text: "지금 확인해 줘" });
ok(await waitFor(() => ev.some((e) => e.t === "notice" && e.at >= t2 && /확인·질문 창이 떠 있어 보내지 않았어요/.test(e.text)), 3000), "창이 떠 있어 폰 글은 넣지 않고 알림");
ok(approvalsOf(ap?.id).some((e) => e.at >= t2 && e.at - t2 < 1000), "막힌 그 자리에서 승인 카드를 다시 보냄(1초 안, 다음 주기 전)");
ok(!/지금 확인해 줘/.test(screen()), "막힌 글은 맥 창에 들어가지 않음");
ok(!screenCards().length, "승인 카드가 열린 동안 화면 창 카드는 따로 띄우지 않음");

// 3) 허용 → Yes 줄로 옮겨 Enter(숫자 1을 누르지 않음). 닫힌 뒤에는 다시 보내지 않음
reset();
cmd({ cmd: "approval", id: ap?.id, approved: true });
ok(await waitFor(() => answer() === "Yes", 8000), `번호 없는 창에서 허용 → Yes(답 ${answer() || "없음"}, 누른 키 ${keys().join(" ")})`);
ok(!keys().includes("1"), "숫자 1은 누르지 않음");
const done1 = ev.find((e) => e.t === "approval-done" && e.id === ap?.id);
ok(done1, "승인 카드 닫힘");
await hook({ hook_event_name: "PostToolUse", tool_name: "Artifact", tool_use_id: "tu1", tool_input: ARTIFACT });
await sleep((RESEND_SEC + 1) * 1000);
ok(done1 && !approvalsOf(ap?.id).some((e) => e.at > done1.at), "닫힌 승인 카드는 다시 보내지 않음");

// 4) 번호 고르기 승인 창(명령 승인): 허용은 예전처럼 '1'
reset();
show("num");
ok(await waitFor(() => /Do you want to proceed/.test(screen()), 3000), "가짜 화면에 번호 고르기 승인 창");
await hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "tu2", tool_input: { command: "touch /tmp/x" } });
await hook({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "touch /tmp/x", description: "Create file" } });
const ap2 = (await waitFor(() => ev.find((e) => e.t === "approval" && e.item?.id !== ap?.id), 5000))?.item;
cmd({ cmd: "approval", id: ap2?.id, approved: true });
ok(await waitFor(() => answer() === "Yes", 8000) && keys().join(" ") === "1", `번호 고르기 창에서 허용 → '1'(답 ${answer() || "없음"}, 누른 키 ${keys().join(" ")})`);
await hook({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "tu2", tool_input: { command: "touch /tmp/x" } });

// 5) 거부 → Esc
reset();
show("nav");
await waitFor(() => /Permanently delete/.test(screen()), 3000);
await hook({ hook_event_name: "PreToolUse", tool_name: "Artifact", tool_use_id: "tu3", tool_input: ARTIFACT });
await hook({ hook_event_name: "PermissionRequest", tool_name: "Artifact", tool_input: ARTIFACT });
const ap3 = (await waitFor(() => ev.find((e) => e.t === "approval" && ![ap?.id, ap2?.id].includes(e.item?.id)), 5000))?.item;
cmd({ cmd: "approval", id: ap3?.id, approved: false });
ok(await waitFor(() => answer() === "cancel", 8000) && keys().join(" ") === "Esc", `거부 → Esc(답 ${answer() || "없음"}, 누른 키 ${keys().join(" ")})`);
await hook({ hook_event_name: "Stop" });
await sleep(5000);   // 카드가 닫힌 뒤 4초는 화면 창으로 보지 않음 + 앞 창이 사라진 것을 봄

// 6) 훅 없이 뜬 창에 폰 글이 막힘 → 화면 창 카드를 바로(기다리지 않고), 그 카드도 주기마다 다시 보냄
reset();
show("nav");
ok(await waitFor(() => /Permanently delete/.test(screen()), 3000), "가짜 화면에 훅 없이 뜬 확인 창");
const t6 = Date.now();
cmd({ cmd: "send", text: "보내 줘" });
const sq = (await waitFor(() => screenCards().find((e) => e.at >= t6), 1500))?.question;
// 연결부는 카드를 보낸 뒤 탭 상태를 바꾸고 나서 기록을 적으므로 기록 줄은 조금 기다려 본다
const now6 = sq && (await waitFor(() => /폰 글이 막혀 바로/.test(readFileSync(HOOKLOG, "utf8")), 1500));
ok(now6, `막힌 그 자리에서 화면 창 카드를 띄움(${sq ? sq.question.split("\n")[0] : "카드 없음"})`);
if (!now6) console.log(readFileSync(HOOKLOG, "utf8").trim().split("\n").slice(-8).map((l) => `     | ${l}`).join("\n"));
ok(await waitFor(() => screenCards().filter((e) => e.question.id === sq?.id).length >= 2, (RESEND_SEC + 2) * 1000), "화면 창 카드도 주기마다 다시 보냄");
const yes = sq?.options.find((o) => /Yes/.test(o.label))?.label;
cmd({ cmd: "question-answer", id: sq?.id, answers: [yes] });
ok(await waitFor(() => answer() === "Yes", 6000), `화면 창 카드에서 '${yes}' → Yes(답 ${answer() || "없음"}, 누른 키 ${keys().join(" ")})`);

app.destroy();
cleanup();
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
