// 브리지 기록 손질 시험: node server/test/log-file.test.mjs
// 보는 것: 줄 머리 날짜·시각, console 줄에 붙임(형식 문자도), 기록이 크면 .1 로 옮기고 비운 뒤 처음부터 이어 씀(다른 파일·작으면 그대로),
// 7일 넘게 안 쓴 탭 기록만 지움(다른 파일은 그대로)
// 작성: 서문교
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { pruneTabLogs, rotateLog, stamp, stampConsole } from "../log-file.mjs";

let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };

// 1. 줄 머리
const at = new Date(2026, 11, 1, 9, 5, 7);
ok(stamp(at) === "12-01 09:05:07", `줄 머리는 '월-일 시:분:초'(${stamp(at)})`);

// 2. console 줄에 붙임: 원래 함수를 잠시 모으는 것으로 바꿔 둔 채 붙인다
const saved = { log: console.log, warn: console.warn, error: console.error };
const got = [];
for (const k of ["log", "warn", "error"]) console[k] = (s) => got.push(`${k}:${s}`);
stampConsole(() => at);
console.log("[pi-remote] 브리지 시작");
console.error("포트 %d 실패", 8787);
console.warn({ a: 1 });
Object.assign(console, saved);
ok(got[0] === "log:12-01 09:05:07 [pi-remote] 브리지 시작", "console.log 줄 앞에 날짜·시각");
ok(got[1] === "error:12-01 09:05:07 포트 8787 실패", "형식 문자(%d)도 그대로 풀림");
ok(got[2] === "warn:12-01 09:05:07 { a: 1 }", "글이 아닌 값도 찍힘");

// 3. 크면 .1 로 옮기고 비움
const dir = mkdtempSync(`${tmpdir()}/log-file-`);
const out = `${dir}/pi-remote.out`;
const fd = openSync(out, "a+");   // launchd 처럼 덧붙이기로 연다
writeSync(fd, "첫 줄\n둘째 줄\n");
ok(rotateLog(fd, out, 1024) === false && statSync(out).size > 0, "작으면 그대로");
ok(rotateLog(fd, out, 5) === true, "크면 옮김");
ok(readFileSync(`${out}.1`, "utf8") === "첫 줄\n둘째 줄\n", ".1 에 옛 기록이 그대로");
ok(statSync(out).size === 0, "기록 파일은 비움");
writeSync(fd, "새 줄\n");
ok(readFileSync(out, "utf8") === "새 줄\n", "비운 뒤 처음부터 이어 씀(빈 바이트 없음)");
const other = `${dir}/other.out`;
writeFileSync(other, "x".repeat(100));
const fd2 = openSync(other, "a");
ok(rotateLog(fd2, out, 5) === false && !existsSync(`${other}.1`) && statSync(other).size === 100, "열린 기록이 그 경로 파일이 아니면 그대로");
ok(rotateLog(fd, `${dir}/없음.out`, 5) === false, "경로가 없으면 그대로");
closeSync(fd);
closeSync(fd2);

// 4. 오래된 탭 기록 지우기
const feed = `${dir}/feed`;
const now = Date.now();
const old = new Date(now - 8 * 24 * 3600_000);
mkdirSync(feed);
for (const f of ["12.hooks.log", "12.hook-miss.log", "34.hooks.log", "12.session", "12.sock-old"]) {
  writeFileSync(`${feed}/${f}`, "줄\n");
  if (f !== "34.hooks.log") utimesSync(`${feed}/${f}`, old, old);
}
const n = pruneTabLogs(feed, 7 * 24 * 3600_000, now);
ok(n === 2 && !existsSync(`${feed}/12.hooks.log`) && !existsSync(`${feed}/12.hook-miss.log`), `7일 넘게 안 쓴 탭 기록 둘을 지움(${n})`);
ok(existsSync(`${feed}/34.hooks.log`), "최근에 쓴 탭 기록은 남김");
ok(existsSync(`${feed}/12.session`) && existsSync(`${feed}/12.sock-old`), "기록이 아닌 파일은 오래돼도 남김");
ok(pruneTabLogs(`${dir}/없는폴더`) === 0, "폴더가 없으면 0");
rmSync(dir, { recursive: true, force: true });

console.log(fail ? `\n실패 ${fail}개` : "\n모두 통과");
process.exit(fail ? 1 : 0);
