// 탭 목록 판정(server/windows.mjs): 백그라운드 탭 정보·시킨 탭 찾기·뒤에서 도는 일·모델과 생각 깊이·'끝난 것 모두 닫기'가 고르는 탭.
// tmux 없이 list-windows 출력 모양의 글로 시험한다. 실행: node server/test/windows.test.mjs
import { assistantWindow, finishedBackgroundIds, forApp, isFinishedBackground, parseWindows, staleFinishedIds, WINDOW_FORMAT } from "../windows.mjs";

let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };

// WINDOW_FORMAT 의 칸 순서대로 한 줄을 만든다(형식이 바뀌어도 시험이 따라감)
const FIELDS = WINDOW_FORMAT.split(":::").map((f) => f.slice(2, -1));
const line = (o) => FIELDS.map((f) => String(o[f] ?? "")).join(":::");
const out = [
  line({ window_id: "@1", window_index: 0, window_name: "메인 작업", window_active: 1, pane_id: "%1" }),
  line({ window_id: "@2", window_index: 1, window_name: "⚙️ 테스트 고치기", pane_id: "%2", "@pi_status": "working", "@bg_by": "user", "@bg_started": 1000, "@bg_from": "%1", "@ai_model": "Opus 5.5", "@ai_thinking": "high",
    "@ai_account": "personal", "@ai_account_pin": "work", "@ai_account_next": "work", "@ai_account_phase": "wait" }),
  line({ window_id: "@3", window_index: 2, window_name: "bg 문서 정리", pane_id: "%3", "@pi_status": "yourturn", "@bg_by": "ai", "@bg_started": 1000, "@bg_done": 2000, "@bg_from": "%1" }),
  line({ window_id: "@4", window_index: 3, window_name: "bg 예전 탭", pane_id: "%4", "@bg_by": "phone", "@bg_started": 1000, "@bg_origin": "%1" }),
  line({ window_id: "@5", window_index: 4, window_name: "bg 시킨 탭 닫힘", pane_id: "%5", "@bg_by": "user", "@bg_done": 3000, "@bg_from": "%99" }),
  line({ window_id: "@6", window_index: 5, window_name: "보통 탭", pane_id: "%6", "@ai_jobs": "셸 1개" }),
  line({ window_id: "@7", window_index: 6, window_name: "bg 끝났지만 셸", pane_id: "%7", "@bg_by": "user", "@bg_done": 3000, "@ai_jobs": "셸 1개" }),
  line({ window_id: "@8", window_index: 7, window_name: "bg 다시 물음", pane_id: "%8", "@pi_status": "asking", "@bg_by": "user", "@bg_done": 3000 }),
  line({ window_id: "@9", window_index: 8, window_name: "🔐sudo", pane_id: "%9", "@sudo_stage": "confirm" }),
].join("\n");
const w = parseWindows(`${out}\n`);
const at = (i) => w.find((x) => x.index === i);

ok(w.length === 9, `9줄 → 탭 9개(${w.length})`);
ok(at(0).name === "메인 작업" && at(0).active && at(0).bg === null && at(0).jobs === "", "보통 탭: 이름·지금 보는 탭, 백그라운드 정보 없음");
ok(at(8).sudo === "confirm" && at(8).bg === null, "관리자 권한 창 단계는 그대로");
const a = at(1).bg;
ok(a && a.by === "user" && a.started === 1000 && a.done === 0 && a.from === 0 && a.fromName === "메인 작업", `일하는 백그라운드 탭: 시킨 쪽·시작·시킨 탭(번호·이름) → ${JSON.stringify(a)}`);
ok(at(1).status === "working", "상태도 그대로");
ok(at(2).bg?.done === 2000 && at(2).bg?.by === "ai", "끝난 때·AI 가 시킴");
ok(at(3).bg?.from === 0 && at(3).bg?.fromName === "메인 작업", "@bg_from 이 없는 예전 탭은 @bg_origin 으로 시킨 탭을 찾음");
ok(at(4).bg?.from === null && at(4).bg?.fromName === "", "시킨 탭이 닫혔으면 번호 없음·이름 빈 글");
ok(at(5).jobs === "셸 1개" && at(5).bg === null, "보통 탭의 뒤에서 도는 일");
ok(at(1).model === "Opus 5.5" && at(1).thinking === "high", `탭의 모델·생각 깊이(${at(1).model}, ${at(1).thinking})`);
ok(at(0).model === "" && at(0).thinking === "", "모델·생각 깊이를 모르는 탭은 빈 글");
ok(JSON.stringify(at(1).account) === JSON.stringify({ now: "personal", pin: "work", next: "work", phase: "wait" }), `Claude Code 탭의 계정(지금·고른 것·바꿀 것·단계): ${JSON.stringify(at(1).account)}`);
ok(at(0).account === null, "계정을 모르는 탭(Claude Code 가 아님·예전 연결부)은 null");
ok(at(0).key === "%1" && at(8).key === "%9", "탭마다 칸 번호(폰이 대화를 저장하는 열쇠)");
ok(parseWindows("").length === 0 && parseWindows(null).length === 0, "빈 출력 → 빈 목록");

const app = forApp(w);
ok(app.every((x) => !("id" in x)) && app[1].bg?.fromName === "메인 작업", "앱에 보낼 때는 창 고유 번호를 뺌");
ok(JSON.stringify(Object.keys(app[0])) === JSON.stringify(["index", "name", "active", "status", "sudo", "bg", "jobs", "model", "thinking", "account", "key"]), `앱에 보내는 칸: ${Object.keys(app[0]).join(", ")}`);

// 비서 탭(@assistant = 1): 그 탭에만 assistant 칸이 붙고, 여럿이면 번호가 가장 앞인 것
ok(!("assistant" in at(0)) && assistantWindow(w) === null, "비서 표시가 없으면 assistant 칸도 없고 비서 탭도 없음");
const withAst = parseWindows([out, line({ window_id: "@10", window_index: 9, window_name: "비서", pane_id: "%10", "@assistant": 1 }),
  line({ window_id: "@11", window_index: 3, window_name: "비서2", pane_id: "%11", "@assistant": 1 })].join("\n"));
ok(withAst.find((x) => x.index === 9).assistant === true && forApp(withAst).find((x) => x.index === 9).assistant === true, "비서 탭은 assistant: true(앱에도 감)");
ok(assistantWindow(withAst)?.name === "비서2", `비서 탭이 둘이면 번호가 앞인 것(${assistantWindow(withAst)?.name})`);

// 끝난 것 모두 닫기: 결과를 보냈고 쉬는 백그라운드 탭만
ok(!isFinishedBackground(at(0)), "보통 탭은 닫지 않음");
ok(!isFinishedBackground(at(1)), "일하는 중(끝나지 않음)은 닫지 않음");
ok(isFinishedBackground(at(2)), "끝나고 쉬는 탭은 닫음");
ok(!isFinishedBackground(at(3)), "끝난 때가 없는 탭(예전 탭·아직 안 끝남)은 닫지 않음");
ok(isFinishedBackground(at(4)), "시킨 탭이 닫혔어도 끝났으면 닫음");
ok(!isFinishedBackground(at(6)), "끝났어도 뒤에서 도는 일이 있으면 닫지 않음");
ok(!isFinishedBackground(at(7)), "끝난 뒤 다시 묻는 중이면 닫지 않음");
ok(!isFinishedBackground({ ...at(2), status: "working" }), "끝난 뒤 다시 일하는 중이면 닫지 않음");
ok(JSON.stringify(finishedBackgroundIds(w)) === JSON.stringify(["@3", "@5"]), `닫을 탭은 창 고유 번호로 → ${finishedBackgroundIds(w).join(", ")}`);
const onlyDone = parseWindows([out.split("\n")[2], out.split("\n")[4]].join("\n"));
ok(JSON.stringify(finishedBackgroundIds(onlyDone)) === JSON.stringify(["@5"]), "모두 끝난 백그라운드 탭뿐이면 맨 앞 하나는 남김(세션이 사라지지 않게)");

// 끝난 탭 저절로 닫기: 끝난 채로 30분 쉰 것만, 보고 있는 탭은 두고, 다시 일하면 처음부터
const M = 60_000, since = new Map();
ok(staleFinishedIds(w, since, 0, 30 * M).length === 0 && since.size === 2, `처음 볼 때는 닫지 않고 끝난 때만 적음(${[...since.keys()]})`);
ok(staleFinishedIds(w, since, 29 * M, 30 * M).length === 0, "30분이 안 됐으면 닫지 않음");
ok(JSON.stringify(staleFinishedIds(w, since, 30 * M, 30 * M)) === JSON.stringify(["@3", "@5"]), "끝난 채로 30분 쉬면 닫음");
const viewing = w.map((x) => (x.id === "@3" ? { ...x, active: true } : { ...x, active: false }));
ok(JSON.stringify(staleFinishedIds(viewing, since, 40 * M, 30 * M)) === JSON.stringify(["@5"]), "지금 보고 있는 탭은 30분이 지나도 닫지 않음");
const again = w.map((x) => (x.id === "@3" ? { ...x, status: "working" } : x));
staleFinishedIds(again, since, 41 * M, 30 * M);
ok(!since.has("@3") && since.has("@5"), "다시 일하면 센 시간을 지움");
ok(JSON.stringify(staleFinishedIds(w, since, 42 * M, 30 * M)) === JSON.stringify(["@5"]) && since.get("@3") === 42 * M, "다시 끝나면 그때부터 다시 셈");
ok(JSON.stringify(staleFinishedIds(w, since, 72 * M, 30 * M)) === JSON.stringify(["@3", "@5"]), "다시 30분 쉬면 닫음");
staleFinishedIds(w.filter((x) => x.id !== "@5"), since, 73 * M, 30 * M);
ok(!since.has("@5"), "닫힌 탭은 센 시간에서 빠짐");
const s2 = new Map();
staleFinishedIds(onlyDone, s2, 0, 30 * M);
ok(JSON.stringify(staleFinishedIds(onlyDone, s2, 30 * M, 30 * M)) === JSON.stringify(["@5"]), "끝난 탭뿐이면 하나는 남김");

// 🔐sudo·🔐암호 탭의 채팅 모양 화면(12-09): 작업 폴더를 적은 sudo 탭에만 읽은 정보(tool)를 얹고, 폴더 경로는 앱에 보내지 않음
const toolRows = parseWindows(`${[
  line({ window_id: "@20", window_index: 20, window_name: "🔐sudo", pane_id: "%20", "@sudo_stage": "confirm", "@sudo_dir": "/tmp/claude-sudo-a1" }),
  line({ window_id: "@21", window_index: 21, window_name: "옛 sudo 탭", pane_id: "%21", "@sudo_stage": "running" }),
  line({ window_id: "@22", window_index: 22, window_name: "끝난 뒤 남은 칸", pane_id: "%22", "@sudo_dir": "/tmp/claude-sudo-a2" }),
].join("\n")}\n`);
const asked = [];
const app2 = forApp(toolRows, (d) => { asked.push(d); return { kind: "sudo", explain: "설명" }; });
ok(toolRows[0].sudoDir === "/tmp/claude-sudo-a1" && app2.every((x) => !("sudoDir" in x) && !("id" in x)), "작업 폴더 경로는 맥 쪽에만(앱에는 안 감)");
ok(app2[0].tool?.explain === "설명" && !app2[1].tool && !app2[2].tool && JSON.stringify(asked) === JSON.stringify(["/tmp/claude-sudo-a1"]),
  "단계가 있고 폴더를 적은 탭만 읽어 얹음(옛 탭·단계 없는 탭은 안 읽음)");
ok(!("tool" in forApp(toolRows, () => null)[0]), "읽을 것이 없으면 tool 없이 예전 모양");

console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
