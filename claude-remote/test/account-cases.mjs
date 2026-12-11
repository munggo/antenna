// Claude Code 계정 고르기(claude-account.mjs) 판정 시험. ACC_PATH(pi 의 claude-accounts.ts)가 있으면 pi 규칙과 무작위 대조
// 실행: sh pi-extension/test/run.sh (또는 node claude-remote/test/account-cases.mjs)
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = new URL("../claude-account.mjs", import.meta.url).pathname;
// 회사 폴더 목록은 설정 파일에서 읽는다 → 시험용 파일을 가리키게(이 맥의 설정과 상관없이 같은 결과)
const WD = mkdtempSync(join(tmpdir(), "acc-wd-"));
process.env.PI_REMOTE_WORK_DIRS_FILE = join(WD, "work-dirs");
writeFileSync(process.env.PI_REMOTE_WORK_DIRS_FILE, "# 회사 폴더\n~/works/company   # 물결표는 홈\n\n/opt/company\n");
const { baseAccount, decideAccount, homeAccount, readWorkDirs } = await import(SCRIPT);
const H = process.env.HOME;
const P = `${H}/works/personal/x`, W = `${H}/works/company/x`;
const now = Date.now();
const fut = Math.floor(now / 1000) + 86400, past = Math.floor(now / 1000) - 60;
let fail = 0, total = 0;
const ok = (c, n) => { total++; if (!c) { fail++; console.log(`틀림: ${n}`); } };
const d = (cwd, usage, extra = {}) => decideAccount({ cwd, usage, now, ...extra });
const c = (util, reset = fut) => ({ util, reset, at: now });

ok(homeAccount(W) === "work" && homeAccount(`${H}/works/company`) === "work" && homeAccount(P) === "personal", "폴더 기본 계정");
ok(homeAccount(`${H}/works/companyx`) === "personal", "이름만 비슷한 폴더는 개인");
ok(JSON.stringify(readWorkDirs()) === JSON.stringify([`${H}/works/company`, "/opt/company"]), "회사 폴더 파일: 물결표는 홈으로, 주석·빈 줄은 뺌");
ok(homeAccount("/opt/company/app") === "work", "파일에 적은 다른 폴더도 회사");
ok(readWorkDirs(join(WD, "없는-파일")).length === 0 && homeAccount(`${H}/works/company`, readWorkDirs(join(WD, "없는-파일"))) === "personal", "파일이 없으면 어디서나 개인(계정을 하나만 쓰는 사람)");
ok(d(P, {}) === "personal", "사용량 기록 없음 → 기본 계정");
// 한도로는 저절로 바꾸지 않음(사용자 결정 11-24: 95%를 넘으면 연결부가 묻는다)
ok(d(P, { anthropic: { "7d": c(0.94) } }) === "personal", "94% → 그대로");
ok(d(P, { anthropic: { "7d": c(0.97) } }) === "personal" && d(W, { "anthropic-work": { "7d": c(1) } }) === "work", "97%·100% 여도 저절로 바꾸지 않음");
ok(d(P, { anthropic: { "7d:oi": c(1), 429: c(1) } }) === "personal", "모델 전용 한도·한도 오류 표시로도 바꾸지 않음");
// 물어서 떠난 계정(away): 떠난 계정이 95% 이상인 동안만 바꿀 곳, 내려오면(초기화) 돌아옴(사용자 결정 11-24).
// 바꿀 곳(11-25 계정 셋): 개인 → 추가 개인, 회사 → 개인
ok(d(P, { anthropic: { "7d": c(0.97) } }, { away: "personal" }) === "personal2", "떠난 개인 97% → 추가 개인");
ok(d(P, { anthropic: { "7d": c(0.95) } }, { away: "personal" }) === "personal2", "떠난 개인 95%(경계) → 추가 개인");
ok(d(P, { anthropic: { "5h": c(0.96), "7d": c(0.5) } }, { away: "personal" }) === "personal2", "떠난 개인 5시간 한도 96% → 추가 개인");
// 95% 언저리에서 94·95 가 오가는 것(여러 탭이 조금 옛 값을 늦게 씀)은 풀린 것이 아님: 풀렸다고 보는 것은 85% 아래(12-01)
ok(d(P, { anthropic: { "7d": c(0.94) } }, { away: "personal" }) === "personal2", "떠난 개인이 94% 로 읽힘(깜빡임) → 아직 추가 개인");
ok(d(P, { anthropic: { "7d": c(0.85) } }, { away: "personal" }) === "personal2", "떠난 개인 85%(경계) → 아직 추가 개인");
ok(d(P, { anthropic: { "7d": c(0.84) } }, { away: "personal" }) === "personal", "떠난 개인이 84% 로 내려옴(풀림) → 돌아옴");
ok(d(P, { anthropic: { "7d": c(0.99, past) } }, { away: "personal" }) === "personal", "초기화 시각이 지난 값은 무시 → 돌아옴");
ok(d(P, { anthropic: { "7d": c(0.5), "7d:oi": c(1) } }, { away: "personal" }) === "personal", "모델 전용 한도는 전체 한도가 아님 → 돌아옴");
ok(d(P, { anthropic: { "7d": c(0.97) } }, { away: "work" }) === "personal", "떠난 계정이 돌아올 곳이 아니면 무시");
ok(d(P, { anthropic: { "7d": c(0.97) } }, { away: "personal", hasPersonal2: false }) === "personal", "추가 개인 토큰이 없으면 떠날 수 없음");
ok(d(P, { anthropic: { "7d": c(0.97) } }, { away: "personal", hasWork: false }) === "personal2", "개인 폴더는 회사 토큰과 상관없음");
ok(d(W, { "anthropic-work": { "7d": c(0.97) } }, { away: "work" }) === "personal", "회사 폴더, 떠난 회사 97% → 개인(추가 개인 아님)");
ok(d(P, {}, { pin: "personal2" }) === "personal2" && d(P, {}, { pin: "personal2", hasPersonal2: false }) === "personal", "추가 개인을 고르면 추가 개인(토큰이 없으면 개인)");
{
  const { procAccount, switchTarget, SWITCH_TO, LABEL } = await import(SCRIPT);
  ok(procAccount("claude PI_CLAUDE_ACCOUNT=personal2 CLAUDE_CODE_OAUTH_TOKEN=x HOME=/h") === "personal2", "켠 계정 표시: 추가 개인");
  ok(procAccount("claude PI_CLAUDE_ACCOUNT=work CLAUDE_CODE_OAUTH_TOKEN=x") === "work" && procAccount("claude CLAUDE_CODE_OAUTH_TOKEN=x HOME=/h") === "work", "회사: 표시가 있거나, 표시 없이 토큰만(예전 셸 함수)");
  ok(procAccount("claude HOME=/h") === "personal" && procAccount("claude PI_CLAUDE_ACCOUNT=personal2x CLAUDE_CODE_OAUTH_TOKEN=x") === "work", "표시·토큰이 없으면 개인, 모르는 표시는 무시(토큰만 보면 회사)");
  ok(procAccount("claude PI_CLAUDE_ACCOUNT=personal2 HOME=/h") === "personal", "표시만 남고 토큰이 빠지면 개인(실제로 기본 로그인으로 돎)");
  // 직접 로그인으로 켠 추가 계정(11-25): 토큰 없이 설정 폴더를 따로 준다
  ok(procAccount("claude PI_CLAUDE_ACCOUNT=personal2 CLAUDE_CONFIG_DIR=/h/.claude-personal2 HOME=/h") === "personal2", "직접 로그인으로 켠 추가 개인: 토큰 없이 설정 폴더와 표시");
  ok(procAccount("claude CLAUDE_CONFIG_DIR=/h/.claude-work PI_CLAUDE_ACCOUNT=work") === "work", "직접 로그인으로 켠 회사");
  ok(procAccount("claude CLAUDE_CONFIG_DIR=/h/.other HOME=/h") === "personal", "표시 없이 설정 폴더만 따로 준 것은 개인으로(우리가 켠 것이 아님)");
  ok(procAccount("claude XCLAUDE_CONFIG_DIR=/x PI_CLAUDE_ACCOUNT=personal2") === "personal", "이름만 비슷한 변수는 설정 폴더로 보지 않음");
  ok(switchTarget("personal", "personal") === "personal2" && switchTarget("personal2", "personal") === "personal" && switchTarget("work", "work") === "personal" && switchTarget("personal", "work") === "work",
    "바꿀 곳: 원래 계정이면 SWITCH_TO, 바꿔 간 계정이면 원래 계정으로");
  ok(SWITCH_TO.personal2 === "personal" && LABEL.personal2 === "추가 개인", "추가 개인에서 바꿀 곳은 개인, 이름은 '추가 개인'");
}
{
  const { totalLimit } = await import(SCRIPT);
  const U = { anthropic: { "5h": c(0.4, fut + 9), "7d": c(0.96, fut), "7d:oi": c(1), 429: c(1) } };
  const t = totalLimit(U, "personal", now);
  ok(t.util === 0.96 && t.reset === fut, "전체 한도: 5시간·주간 가운데 높은 것과 초기화 시각(모델 전용·오류 표시는 뺌)");
  ok(totalLimit(U, "work", now).util === 0 && totalLimit({ anthropic: { "7d": c(0.99, past) } }, "personal", now).util === 0, "기록 없음·지난 값은 0");
  ok(totalLimit({ anthropic: { "7d": { util: "x" } } }, "personal", now).util === 0, "숫자가 아니면 무시");
}
// 맡기는 뒤 탭의 계정을 켜기 전에 정하기(사용자 결정 12-09 '켜기 전 묻기 + 이어받기')
{
  const { bgAccountPlan } = await import(SCRIPT);
  const all = () => true;
  const p = (cwd, usage, extra = {}) => bgAccountPlan({ cwd, usage, now, usable: all, ...extra });
  const j = (x) => JSON.stringify(x);
  // 이어받기
  let r = p(P, { anthropic: { "7d": c(0.97) }, "anthropic-personal2": { "7d": c(0.3) } }, { originAway: "personal" });
  ok(r.account === "personal2" && r.inherited && j(r.opts) === j({ "@ai_account_away": "personal" }) && !r.ask,
    `이어받기: 시킨 탭이 개인을 떠났고(97%) 새 탭도 개인 폴더 → 묻지 않고 추가 개인, 새 탭에도 떠난 계정 적음(${j(r)})`);
  r = p(P, { anthropic: { "7d": c(0.86) } }, { originAway: "personal" });
  ok(r.account === "personal2" && r.inherited && !r.ask, "이어받기: 떠난 개인이 86%(아직 풀리지 않음) → 추가 개인");
  r = p(P, { anthropic: { "7d": c(0.5) } }, { originAway: "personal" });
  ok(r.account === "personal" && !r.inherited && j(r.opts) === "{}" && !r.ask, "이어받지 않음: 떠난 개인이 풀림(85% 아래) → 개인, 떠난 계정을 적지 않음");
  r = p(W, { anthropic: { "7d": c(0.97) }, "anthropic-work": { "7d": c(0.2) } }, { originAway: "personal" });
  ok(r.account === "work" && !r.inherited && j(r.opts) === "{}" && !r.ask, "이어받지 않음: 개인 탭이 회사 폴더 일을 맡김(기본 계정이 다름) → 회사");
  r = p(P, { anthropic: { "7d": c(0.97) }, "anthropic-work": { "7d": c(0.99) } }, { originAway: "work" });
  ok(r.account === "personal" && !r.inherited && !!r.ask, "이어받지 않음: 회사 탭이 개인 폴더 일을 맡김 → 개인(97%라 물음)");
  r = p(P, { anthropic: { "7d": c(0.97) } }, { originAway: "personal", usable: (a) => a !== "personal2" });
  ok(r.account === "personal" && !r.inherited, "이어받지 않음: 추가 개인을 이 맥에서 쓸 수 없음");
  r = p(P, { anthropic: { "7d": c(0.97) } }, { originAway: "bogus" });
  ok(r.account === "personal" && !r.inherited, "모르는 떠난 계정 값은 무시");
  // 켜기 전 묻기
  r = p(P, { anthropic: { "7d": c(0.94) } });
  ok(r.account === "personal" && !r.ask && j(r.opts) === "{}", "94% → 묻지 않고 기본 계정(옵션 없음)");
  r = p(P, { anthropic: { "5h": c(0.96), "7d": c(0.5) }, "anthropic-personal2": { "7d": c(0.4) }, "anthropic-work": { "5h": c(0.1) } });
  ok(r.account === "personal" && r.ask?.account === "personal" && r.ask.util === 0.96 && r.ask.recommend === "personal2"
    && j(r.ask.list.map((x) => [x.account, x.util, x.known, x.usable])) === j([["personal", 0.96, true, true], ["personal2", 0.4, true, true], ["work", 0.1, true, true]]),
  `개인 96%(5시간) → 묻기, 세 계정 사용량, 추천은 바꿀 곳(추가 개인)(${j(r.ask)})`);
  r = p(P, { anthropic: { "7d": c(0.97) }, "anthropic-personal2": { "7d": c(0.96) }, "anthropic-work": { "7d": c(0.3) } });
  ok(r.ask?.recommend === "work", "바꿀 곳(추가 개인)도 95% 이상 → 사용량이 가장 낮은 계정(회사) 추천");
  r = p(P, { anthropic: { "7d": c(0.97) }, "anthropic-work": { "7d": c(0.3) } }, { usable: (a) => a !== "personal2" });
  ok(r.ask?.recommend === "work" && r.ask.list[1].usable === false, "바꿀 곳을 쓸 수 없음 → 쓸 수 있는 계정 가운데 가장 낮은 것(회사), 목록에 쓸 수 없다고 표시");
  r = p(P, { anthropic: { "7d": c(0.97) }, "anthropic-personal2": { "7d": c(0.99) }, "anthropic-work": { "7d": c(0.98) } });
  ok(r.ask?.recommend === "personal", "셋 다 95% 이상 → 가장 낮은 계정(지금 계정이면 그대로가 추천)");
  r = p(P, { anthropic: { "7d": c(0.97) } });
  ok(r.ask?.recommend === "personal2" && r.ask.list[1].known === false && r.ask.list[2].known === false, "기록이 없는 계정은 0%로 보고 '기록 없음' 표시용 known 거짓");
  r = p(P, { anthropic: { "7d": c(0.97) } }, { usable: (a) => a === "personal" });
  ok(r.account === "personal" && !r.ask, "쓸 수 있는 다른 계정이 없으면(계정 하나) 물어도 소용없어 그대로 켬");
  r = p(P, { anthropic: { "7d": c(0.97) }, "anthropic-personal2": { "7d": c(0.98) }, "anthropic-work": { "7d": c(0.1) } }, { originAway: "personal" });
  ok(r.account === "personal2" && r.inherited && r.ask?.account === "personal2" && r.ask.recommend === "work" && r.opts["@ai_account_away"] === "personal",
    "이어받은 계정(추가 개인)도 98% → 묻기, 바꿀 곳(개인)도 97%라 가장 낮은 회사 추천");
  r = p(P, { anthropic: { "7d": c(0.99, past) } });
  ok(r.account === "personal" && !r.ask, "초기화 시각이 지난 값은 무시 → 묻지 않음");
  r = p(W, { "anthropic-work": { "7d": c(0.97) }, anthropic: { "7d": c(0.2) } });
  ok(r.account === "work" && r.ask?.recommend === "personal", "회사 폴더 97% → 묻기, 추천은 개인");
  r = p(W, { anthropic: { "7d": c(0.97) } }, { usable: (a) => a !== "work" });
  ok(r.account === "personal" && !!r.ask && r.ask.recommend === "personal2", "회사 폴더인데 회사 계정을 쓸 수 없음 → 개인으로 정해지고, 97%면 묻기");
  // --account
  r = p(P, { anthropic: { "7d": c(0.97) } }, { account: "personal2" });
  ok(r.account === "personal2" && j(r.opts) === j({ "@ai_account_pin": "personal2" }) && !r.ask, "--account personal2 → 그 계정, 고른 계정(pin)만 적음(기록이 없어 그대로 쓰기는 적지 않음)");
  r = p(P, { anthropic: { "7d": c(0.97) } }, { account: "personal" });
  ok(r.account === "personal" && j(r.opts) === j({ "@ai_account_pin": "personal", "@ai_account_keep": "personal" }) && !r.ask, "95%를 넘은 계정을 골랐으면 그대로 쓰기(keep)도 적음, 묻지 않음");
  r = p(P, {}, { account: "work", originAway: "personal" });
  ok(r.account === "work" && !r.inherited && j(r.opts) === j({ "@ai_account_pin": "work" }), "--account 가 있으면 이어받기보다 앞섬");
  ok(p(P, {}, { account: "work", usable: (a) => a !== "work" }).error === "unusable:work" && p(P, {}, { account: "nope" }).error === "unknown:nope",
    "쓸 수 없는 계정·모르는 계정을 고르면 오류");
  // 맡기는 탭의 계정 따라가기(사용자 결정 12-11: 폴더와 상관없이)
  r = p(P, { anthropic: { "7d": c(0.88) }, "anthropic-personal2": { "7d": c(0.3) } }, { originAccount: "personal2" });
  ok(r.account === "personal2" && r.followed && !r.inherited && j(r.opts) === j({ "@ai_account_pin": "personal2" }) && !r.ask,
    `비서(추가 개인)가 개인 폴더 일을 맡김 → 추가 개인, 고른 계정으로 적음(연결부가 폴더 기본으로 되돌리지 않게)(${j(r)})`);
  r = p(W, {}, { originAccount: "personal2" });
  ok(r.account === "personal2" && r.followed && j(r.opts) === j({ "@ai_account_pin": "personal2" }), "비서(추가 개인)가 회사 폴더 일을 맡김 → 추가 개인");
  r = p(P, {}, { originAccount: "work" });
  ok(r.account === "work" && r.followed && j(r.opts) === j({ "@ai_account_pin": "work" }), "회사 탭이 개인 폴더 일을 맡김 → 회사");
  r = p(W, {}, { originAccount: "work" });
  ok(r.account === "work" && r.followed && j(r.opts) === "{}", "회사 탭이 회사 폴더 일을 맡김 → 회사(폴더 기본과 같아 고른 계정은 적지 않음)");
  r = p(W, {}, { originAccount: "personal" });
  ok(r.account === "personal" && r.followed && j(r.opts) === j({ "@ai_account_pin": "personal" }), "개인 탭이 회사 폴더 일을 맡김 → 개인");
  r = p(P, {}, { originAccount: "personal" });
  ok(r.account === "personal" && r.followed && j(r.opts) === "{}", "개인 탭이 개인 폴더 일 → 개인, 옵션 없음(예전과 같음)");
  r = p(P, {}, { originAccount: "" });
  ok(r.account === "personal" && !r.followed && j(r.opts) === "{}", "맡기는 쪽을 모르면 폴더 기본(개인 폴더 → 개인)");
  r = p(W, {}, { originAccount: "" });
  ok(r.account === "work" && !r.followed, "맡기는 쪽을 모르면 폴더 기본(회사 폴더 → 회사)");
  r = p(P, {}, { originAccount: "bogus" });
  ok(r.account === "personal" && !r.followed, "모르는 계정 값이면 따라가지 않고 폴더 기본");
  r = p(P, { "anthropic-personal2": { "7d": c(0.96) }, anthropic: { "7d": c(0.4) } }, { originAccount: "personal2" });
  ok(r.account === "personal2" && r.followed && r.ask?.account === "personal2" && r.ask.recommend === "personal",
    `따라간 계정(추가 개인)이 96% → 켜지 않고 묻기, 추천은 개인(${j(r.ask)})`);
  r = p(P, { "anthropic-personal2": { "7d": c(0.96) } }, { originAccount: "personal2", account: "personal" });
  ok(r.account === "personal" && !r.followed && j(r.opts) === j({ "@ai_account_pin": "personal" }) && !r.ask, "--account 가 따라가기보다 앞섬");
  r = p(P, {}, { originAccount: "personal2", usable: (a) => a !== "personal2" });
  ok(r.account === "personal" && j(r.opts) === "{}", "따라갈 계정을 이 맥에서 쓸 수 없으면 개인, 고른 계정은 적지 않음");
  r = p(W, { anthropic: { "7d": c(0.97) }, "anthropic-personal2": { "7d": c(0.2) } }, { originAccount: "personal2", originAway: "personal" });
  ok(r.account === "personal2" && r.followed && r.inherited && j(r.opts) === j({ "@ai_account_pin": "personal", "@ai_account_away": "personal" }) && !r.ask,
    `개인 탭이 95%를 넘어 추가 개인으로 가 있는 중 회사 폴더 일 → 추가 개인, 원래 계정(개인)·떠난 계정을 함께 적어 풀리면 같이 돌아옴(${j(r.opts)})`);
  r = p(W, { anthropic: { "7d": c(0.5) } }, { originAccount: "personal2", originAway: "personal" });
  ok(r.account === "personal" && !r.inherited && j(r.opts) === j({ "@ai_account_pin": "personal" }), "떠난 개인이 이미 풀렸으면(50%) 개인으로, 떠난 계정은 적지 않음");
  r = p(P, { "anthropic-work": { "7d": c(0.97) } }, { originAccount: "personal2", originAway: "work" });
  ok(r.account === "personal2" && !r.inherited && j(r.opts) === j({ "@ai_account_pin": "personal2" }), "떠난 계정(회사)의 바꿀 곳이 지금 계정이 아니면 떠난 기록은 무시하고 지금 계정을 따라감");
}
{
  const { callerAccount } = await import(SCRIPT);
  ok(callerAccount({ CLAUDECODE: "1", PI_CLAUDE_ACCOUNT: "personal2", CLAUDE_CONFIG_DIR: "/x" }) === "personal2" && callerAccount({ CLAUDECODE: "1", PI_CLAUDE_ACCOUNT: "work" }) === "work",
    "Claude Code 명령 안: 표시(PI_CLAUDE_ACCOUNT)로 추가 개인·회사(회사 토큰은 명령 환경에 넘어오지 않아 표시만 봄)");
  ok(callerAccount({ CLAUDECODE: "1" }) === "personal" && callerAccount({ CLAUDECODE: "1", PI_CLAUDE_ACCOUNT: "bogus" }) === "personal", "표시가 없거나 모르는 값이면 개인");
  ok(callerAccount({ PI_CLAUDE_ACCOUNT: "work" }) === "" && callerAccount({}) === "" && callerAccount({ CLAUDECODE: "" }) === "", "Claude Code 밖이면 모름(빈 값)");
}
// 그 계정의 모델 전용 한도가 풀리는 정확한 때(카드에 날짜로 적음. 11-22)
{
  const { limitResetAt } = await import(SCRIPT);
  const U = { anthropic: { "7d": c(0.91), "7d:oi": c(1, fut + 100), "7d:fable": c(0.5, fut + 999) }, "anthropic-work": { "7d:overage_included": c(0.97, fut + 50) } };
  ok(limitResetAt("personal", "Fable", U, now) === fut + 100, "Fable 한도(oi)가 풀리는 때, 95% 안 된 값은 뺌");
  ok(limitResetAt("work", "fable", U, now) === fut + 50 && limitResetAt("personal", "Opus", U, now) === null, "회사 Fable 한도, 없는 모델은 없음");
  ok(limitResetAt("personal", "Fable", { anthropic: { "7d:oi": c(1, past) } }, now) === null, "이미 지난 때는 없음");
}
// 모델을 모를 때(켤 때) 쓸 기본 모델: 환경 변수, 없으면 Claude Code 설정(로컬 설정이 먼저)
{
  const { defaultModel } = await import(SCRIPT);
  const home = mkdtempSync(join(tmpdir(), "acc-home-"));
  const keep = process.env.ANTHROPIC_MODEL;
  delete process.env.ANTHROPIC_MODEL;
  ok(defaultModel(home) === "", "설정이 없으면 기본 모델 없음");
  execFileSync("mkdir", ["-p", join(home, ".claude")]);
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ model: "fable" }));
  ok(defaultModel(home) === "fable", "설정의 model(별칭)");
  writeFileSync(join(home, ".claude", "settings.local.json"), JSON.stringify({ model: "opus" }));
  ok(defaultModel(home) === "opus", "로컬 설정이 먼저");
  process.env.ANTHROPIC_MODEL = "claude-sonnet-5-5";
  ok(defaultModel(home) === "claude-sonnet-5-5", "환경 변수가 가장 먼저");
  if (keep === undefined) delete process.env.ANTHROPIC_MODEL; else process.env.ANTHROPIC_MODEL = keep;
  rmSync(home, { recursive: true, force: true });
}
ok(d(W, {}, { hasWork: false }) === "personal", "회사 토큰 없음 → 개인");

// 앱에서 탭에 고른 계정(pin). 고른 계정도 95% 면 묻는다(사용자 결정 11-24, 11-18 의 자동으로 넘김을 바꿈)
ok(d(P, {}, { pin: "work" }) === "work" && d(W, {}, { pin: "personal" }) === "personal", "고른 계정이 폴더 기본보다 먼저");
ok(d(P, {}, { pin: "" }) === "personal" && d(W, {}, { pin: "auto" }) === "work" && d(P, {}, { pin: "x" }) === "personal", "고르지 않음·모르는 값 → 폴더 기본");
ok(d(P, { "anthropic-work": { "7d": c(0.96) } }, { pin: "work" }) === "work", "고른 회사 계정이 96% 여도 그대로");
ok(d(P, { "anthropic-work": { "7d": c(0.96) } }, { pin: "work", away: "work" }) === "personal", "고른 회사 계정을 물어서 떠남 → 개인");
ok(d(P, { "anthropic-work": { "7d": c(0.99, past) } }, { pin: "work", away: "work" }) === "work", "떠난 고른 계정의 한도가 초기화되면 돌아옴");
ok(d(W, {}, { pin: "work", hasWork: false }) === "personal", "회사를 골랐는데 회사 토큰 없음 → 개인");
ok(baseAccount(P, "work") === "work" && baseAccount(W, "") === "work" && baseAccount(P, "") === "personal", "돌아올 곳: 고른 계정, 없으면 폴더 기본");

// 명령줄: 공유 파일 경로를 바꿔서
const dir = mkdtempSync(join(tmpdir(), "acct-"));
const F = join(dir, "a.json");
const cli = (cwd, model = "") => execFileSync(process.execPath, [SCRIPT, cwd, ...(model ? [model] : [])], { env: { ...process.env, PI_ACCOUNTS_CACHE: F }, encoding: "utf8" }).trim();
writeFileSync(F, JSON.stringify({ anthropic: { "7d": c(0.97) } }));
ok(cli(P) === "personal", "명령줄: 개인 97% 여도 켤 때는 폴더대로(묻기는 연결부가 함)");
ok(cli(P, "claude-fable-5-2") === "personal", "명령줄: 예전처럼 모델 id 를 붙여도 됨");
writeFileSync(F, JSON.stringify({ anthropic: { "7d": c(0.5) } }));
ok(cli(P) === "personal" && cli(W) === "work", "명령줄: 개인 50% → 폴더대로");
writeFileSync(F, "{깨짐");
ok(cli(P) === "personal" && cli(W) === "work", "명령줄: 공유 파일이 깨지면 → 폴더대로");
rmSync(F);
ok(cli(P) === "personal", "명령줄: 공유 파일이 없으면 → 폴더대로");
rmSync(dir, { recursive: true, force: true });

// pi 규칙(claude-accounts.ts decide)과 무작위 대조
if (process.env.ACC_PATH) {
  const pi = await import(process.env.ACC_PATH);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const KEYS = ["5h", "7d", "7d:fable", "7d:oi", "7d:opus", "429"];
  const ACC = { anthropic: "personal", "anthropic-work": "work", "anthropic-personal2": "personal2" };
  const PROV = Object.fromEntries(Object.entries(ACC).map(([p, a]) => [a, p]));
  let diff = 0;
  for (let i = 0; i < 2000; i++) {
    const usage = {};
    for (const p of ["anthropic", "anthropic-work"]) {
      for (const k of KEYS) if (rnd() < 0.4) (usage[p] ??= {})[k] = { util: pick([0, 0.5, 0.84, 0.85, 0.9, 0.94, 0.95, 0.96, 1]), reset: pick([fut, past, undefined]), at: now };
    }
    const cwd = pick([P, W]), modelId = pick(["", "claude-opus-5-5", "claude-fable-5-2", "claude-haiku-4-5"]), hasWork = rnd() < 0.9;
    const away = pick(["", "", "personal", "work"]);   // 물어서 떠난 계정(돌아오는 기준도 같아야 함)
    const mine = decideAccount({ cwd, modelId, usage, hasWork, now, away });
    const theirs = pi.decide({ reason: "new", modelId, cwd, usage, now, away: PROV[away] ?? "", hasAuth: (p) => (p === "anthropic-work" ? hasWork : true) }).provider;
    if (mine !== ACC[theirs]) {
      if (diff++ < 3) console.log(`다름: ${JSON.stringify({ cwd, modelId, hasWork, away, usage })} → 이것 ${mine}, pi ${theirs}`);
    }
  }
  ok(diff === 0, `pi 규칙과 무작위 2000가지 대조(다름 ${diff})`);
}

rmSync(WD, { recursive: true, force: true });
console.log(`전체 ${total}개 중 틀림 ${fail}개`);
process.exit(fail ? 1 : 0);
