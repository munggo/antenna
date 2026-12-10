// 브리지 기록 손질(12-11 사용자 요청): 줄마다 날짜·시각을 붙이고, launchd 가 이어 준 기록 파일(~/Library/Logs/pi-remote.out·.err)이
// 커지면 .1 로 옮겨 적고 비운다. 끝난 탭이 남긴 연결부 기록(…hooks.log·…hook-miss.log)은 7일 넘게 안 쓰면 지운다.
import { copyFileSync, fstatSync, ftruncateSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { format } from "node:util";

const p2 = (n) => String(n).padStart(2, "0");
/** 기록 줄 머리 '12-11 00:52:23'(월-일 시:분:초, 맥의 시간대) */
export const stamp = (d = new Date()) => `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${d.toLocaleTimeString("en-GB")}`;

/** console.log·warn·error 가 찍는 줄 앞에 날짜·시각을 붙인다 */
export function stampConsole(now = () => new Date()) {
  for (const k of ["log", "warn", "error"]) {
    const orig = console[k].bind(console);
    console[k] = (...a) => orig(`${stamp(now())} ${format(...a)}`);
  }
}

export const LOG_MAX = 5 * 1024 * 1024;
/** 열린 기록(fd)이 path 파일이고 max 를 넘으면 path.1 로 옮겨 적고 비운다. launchd 가 덧붙이기로 열어 두어 비운 뒤 처음부터 이어 쓴다.
 *  시험처럼 fd 가 파일이 아니거나 다른 파일이면 그대로 둔다 */
export function rotateLog(fd, path, max = LOG_MAX) {
  try {
    const a = fstatSync(fd);
    const b = statSync(path);
    if (!a.isFile() || a.ino !== b.ino || a.dev !== b.dev || a.size <= max) return false;
    copyFileSync(path, `${path}.1`);
    ftruncateSync(fd, 0);
    return true;
  } catch {
    return false;
  }
}

const TAB_LOG_KEEP_MS = 7 * 24 * 3600_000;
/** dir 안의 탭 기록 가운데 keepMs 넘게 안 쓴 것을 지우고 지운 수를 돌려준다(살아 있는 탭은 다음 줄을 쓸 때 다시 생김) */
export function pruneTabLogs(dir, keepMs = TAB_LOG_KEEP_MS, now = Date.now()) {
  let n = 0;
  let files = [];
  try {
    files = readdirSync(dir);
  } catch {
    return 0;   // 폴더가 없으면
  }
  for (const f of files) {
    if (!/\.(hooks|hook-miss)\.log$/.test(f)) continue;
    try {
      if (now - statSync(`${dir}/${f}`).mtimeMs > keepMs) {
        unlinkSync(`${dir}/${f}`);
        n++;
      }
    } catch {
      /* 그새 지워졌으면 무시 */
    }
  }
  return n;
}
