#!/usr/bin/env node
// Claude Code 상태 줄 도우미: Claude Code 가 상태 줄에 넘겨 주는 이 계정의 5시간·주간 사용률을 공유 파일
// (~/.cache/pi-remote/claude-accounts.json)에 적는다. pi 를 쓰지 않고 Claude Code 만 써도 앱의 사용량(서랍 고리·사용량 화면)이 보이게.
// - 형식은 pi 확장·브리지와 같다: { "<계정>": { "5h" | "7d": { util: 0~1, reset: 초, at: ms } } }. 더 최근 값이 이긴다
// - 기록 시각은 대화 기록 파일이 마지막으로 바뀐 때: 쉬는 탭의 상태 줄이 다시 그려져도 옛 값이 새 값을 덮지 않게
// - 계정은 이 상태 줄을 부른 Claude Code 의 환경으로 고른다(claude-account.mjs 의 procAccount: 개인·추가 개인·회사)
// - 원래 쓰던 상태 줄이 있으면(설치할 때 statusline-next.json 에 남겨 둠) 같은 입력으로 불러 그 출력을 그대로 보여 준다.
//   없으면 아무것도 찍지 않는다(Claude Code 화면이 설치 전과 같게)
// - Claude Code 는 구독 계정이고 그 대화에서 첫 응답을 받은 뒤에만 사용률을 넘긴다. 없으면 적지 않는다
// 설치·빼기: claude-remote/install.sh (Claude Code 설정의 statusLine)
// 작성: 서문교
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { KEY, procAccount } from "./claude-account.mjs";

const ACCOUNTS_FILE = process.env.PI_ACCOUNTS_CACHE || `${process.env.HOME}/.cache/pi-remote/claude-accounts.json`;
const NEXT_FILE = process.env.PI_STATUSLINE_NEXT || `${dirname(fileURLToPath(import.meta.url))}/statusline-next.json`;

function record(data) {
  const rl = data?.rate_limits ?? {};
  let at;
  try {
    at = Math.floor(Math.min(Date.now(), statSync(data.transcript_path).mtimeMs));
  } catch {
    return;   // 대화 기록이 아직 없음
  }
  const claims = {};
  for (const [key, name] of [["7d", "seven_day"], ["5h", "five_hour"]]) {
    const w = rl[name] ?? {};
    if (typeof w.used_percentage === "number") claims[key] = { util: w.used_percentage / 100, reset: typeof w.resets_at === "number" ? w.resets_at : null, at };
  }
  if (!Object.keys(claims).length) return;
  // 계정을 가르는 환경만 넘긴다(토큰·폴더는 있는지만 보므로 값은 넘기지 않음)
  const env = [process.env.CLAUDE_CODE_OAUTH_TOKEN && "CLAUDE_CODE_OAUTH_TOKEN=1", process.env.CLAUDE_CONFIG_DIR && "CLAUDE_CONFIG_DIR=1",
    process.env.PI_CLAUDE_ACCOUNT && `PI_CLAUDE_ACCOUNT=${process.env.PI_CLAUDE_ACCOUNT}`].filter(Boolean).join(" ");
  const prov = KEY[procAccount(env)] ?? KEY.personal;
  let d = {};
  try {
    d = JSON.parse(readFileSync(ACCOUNTS_FILE, "utf8")) ?? {};
  } catch {
    /* 아직 없음 */
  }
  const cur = d[prov] && typeof d[prov] === "object" ? d[prov] : {};
  // 기록이 없거나, 더 최근이면서 값이 바뀌었거나 30초 넘게 지났을 때만(상태 줄은 자주 불림)
  const fresh = Object.entries(claims).filter(([k, c]) => {
    const o = cur[k];
    if (!o || typeof o !== "object") return true;
    const oat = o.at ?? 0;
    return at > oat && (o.util !== c.util || at - oat > 30_000);
  });
  if (!fresh.length) return;
  for (const [k, c] of fresh) cur[k] = c;
  d[prov] = cur;
  // 통째로 바꿔 씀(읽는 쪽이 반쯤 쓰인 파일을 보지 않게)
  mkdirSync(dirname(ACCOUNTS_FILE), { recursive: true });
  const tmp = `${ACCOUNTS_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(d));
  renameSync(tmp, ACCOUNTS_FILE);
}

/** 원래 쓰던 상태 줄의 출력(없으면 빈 글) */
function original(input) {
  let next;
  try {
    next = JSON.parse(readFileSync(NEXT_FILE, "utf8"));
  } catch {
    return "";
  }
  if (!next?.command) return "";
  const r = spawnSync("/bin/sh", ["-c", next.command], { input, encoding: "utf8", timeout: 5000, maxBuffer: 1 << 20 });
  return r.stdout ?? "";
}

let input = "";
try {
  input = readFileSync(0, "utf8");
  record(JSON.parse(input));
} catch {
  /* 상태 줄은 어떤 경우에도 멈추지 않는다 */
}
process.stdout.write(original(input));
