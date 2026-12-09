/**
 * 🔐sudo·🔐암호 탭을 앱이 까만 터미널 대신 채팅 모양으로 그리게, 그 탭의 작업 폴더에서 보일 것만 읽는다(12-09 사용자).
 * - 탭 스크립트(pi-extension/sudo-tab.sh, claude-remote/password-tab.sh)가 자기 작업 폴더를 창 옵션 @sudo_dir 에 적는다.
 *   진행 단계는 전처럼 @sudo_stage(confirm → password·badpassN → running → done)
 * - 관리자 권한 탭: explain(무엇을 하는지)·cmd(명령)·out(출력, 끝부분)·code(종료 코드)·cancelled(취소)
 * - 암호 탭: label(무엇의 비밀번호인지)·done·error·cancelled
 * - 비밀번호 관(pw)·도우미(askpass)는 읽지 않는다. 임시 폴더 아래, 두 스크립트를 여는 쪽이 만드는 이름의 폴더만 읽는다
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const NAME = /^(claude-sudo-|claude-password-|pi-sudo-)[A-Za-z0-9_-]+$/;
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return "";
  }
};
const ROOTS = [...new Set([tmpdir(), "/tmp", "/var/folders"].map(real).filter(Boolean))];
/** 터미널 꾸밈 글자(색·커서 이동)와 줄 되돌림을 뗀다 */
export const plain = (s) => String(s ?? "").replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b[@-_]/g, "").replace(/\r(?!\n)/g, "\n").replace(/\r/g, "");

/** 읽어도 되는 작업 폴더인지: 정해진 이름이고 임시 폴더 아래(바로가기로 다른 곳을 가리키지 않게 실제 경로로 견줌) */
export function allowedDir(dir, roots = ROOTS) {
  if (typeof dir !== "string" || !dir || !NAME.test(basename(dir))) return false;
  const r = real(dir);
  return !!r && NAME.test(basename(r)) && roots.some((root) => r.startsWith(`${root}/`));
}

/** 탭의 작업 폴더 → 앱에 보낼 것. 읽을 것이 없거나 허용하지 않는 폴더면 null */
export function toolTabInfo(dir, { roots = ROOTS } = {}) {
  if (!allowedDir(dir, roots)) return null;
  const read = (n, max) => {
    try {
      const t = readFileSync(join(dir, n), "utf8");
      return t.length > max ? t.slice(-max) : t;
    } catch {
      return null;
    }
  };
  const has = (n) => existsSync(join(dir, n));
  const label = read("label", 500);
  if (label !== null) {
    return { kind: "password", label: plain(label).trim(), done: has("done"), error: plain(read("error", 300) ?? "").trim(), cancelled: has("cancelled") };
  }
  const explain = read("explain", 2000);
  const cmd = read("cmd", 4000);
  if (explain === null && cmd === null) return null;
  const out = read("out", 3000);
  const code = read("code", 12);
  const n = code === null ? NaN : Number(code.trim());
  return {
    kind: "sudo",
    explain: plain(explain ?? "").trim(),
    cmd: (cmd ?? "").trim(),
    out: plain(out ?? "").replace(/^\s*\n/, "").replace(/\s+$/, ""),
    outCut: out !== null && (() => { try { return statSync(join(dir, "out")).size > 3000; } catch { return false; } })(),
    code: Number.isInteger(n) ? n : null,
    cancelled: has("cancelled"),
  };
}
