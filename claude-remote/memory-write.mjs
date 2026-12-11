/**
 * 추가 계정 탭이 자기 메모를 쓸 때 뜨는 승인 창을 없앤다(12-11 사용자: "이미 하기로 한 결정은 … 한 번만 승인하게")
 *
 * 까닭: 추가 계정 설정 폴더(~/.claude-personal2·~/.claude-work, login-dir.mjs)는 projects 를 ~/.claude/projects 바로가기로 함께 쓴다.
 *   그래서 그 탭이 자기 메모(<설정 폴더>/projects/<프로젝트>/memory/*.md)를 쓰면 실제 경로가 보호 폴더 ~/.claude 안이 되고,
 *   Claude Code 는 바로가기를 거쳐 보호 경로로 이어지는 쓰기를 자동 모드에서도 묻는다(문서 permission-modes#protected-paths).
 *   메인 계정(~/.claude)에서는 자기 메모 쓰기를 묻지 않으므로(보호 폴더의 예외), 승인 창 직전(PermissionRequest)에
 *   그 대화 자신의 메모 폴더에 쓰는 Edit·Write 만 같게 허용한다. 셸 명령(>>·cat <<EOF)은 대상을 믿고 가릴 수 없어 그대로 묻는다.
 *
 * 민감한 값 알림(12-11 사용자 '알리기만', 비서 발전 ⑥-2): 메모 파일(<설정 폴더>/projects/<프로젝트>/memory/*.md)을 Edit·Write 하기 직전
 *   (PreToolUse) 새로 들어오는 생년월일·주민·여권·카드·계좌 번호, 비밀번호·PIN, API 키·토큰을 무늬로 찾아 받은함 소식 카드(폰은 울리지 않음)로 알린다.
 *   막지 않는다. 값은 카드·기록·출력 어디에도 옮기지 않고 종류만 쓴다.
 *   같은 무늬로 파일·폴더를 훑어 '값 없는 목록'을 찍는다: node memory-write.mjs scan [--context] <파일·폴더…> → "파일:줄 종류"
 * 작성: 서문교
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { basename, dirname, extname, isAbsolute, join, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** 바로가기를 푼 실제 경로. 아직 없는 파일·폴더는 있는 데까지 풀고 나머지를 붙인다 */
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    const up = dirname(p);
    return up === p ? p : join(real(up), basename(p));
  }
};

/** 그 대화 자신의 메모 폴더(<설정 폴더>/projects/<프로젝트>/memory) 안 .md 파일을 Edit·Write 하는 승인 요청인가 */
export function ownMemoryWrite(ev) {
  if (ev?.hook_event_name !== "PermissionRequest" || !["Edit", "Write"].includes(ev.tool_name)) return false;
  const file = String(ev.tool_input?.file_path ?? "");
  const transcript = String(ev.transcript_path ?? "");
  if (!isAbsolute(file) || !file.endsWith(".md") || !isAbsolute(transcript) || !transcript.endsWith(".jsonl")) return false;
  const mem = real(join(dirname(transcript), "memory"));   // 대화 기록과 같은 프로젝트 폴더의 memory
  return real(file).startsWith(mem + sep);
}

/** 허용 답(훅 출력) */
export const ALLOW = JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });

// ── 민감한 값 찾기 ──
/** 카드 번호 검사(룬 알고리즘) */
const luhn = (s) => {
  const d = s.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return d.length >= 13 && sum % 10 === 0;
};
const BANK = /계좌|입금|송금|예금주|은행|카카오뱅크|토스뱅크|케이뱅크|우체국|새마을금고|신협|account\s*(?:no|number|#)/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^0\d{1,2}-\d{3,4}-\d{4}$/;
// 영어 낱말은 앞뒤가 글자·숫자·_ 가 아닐 때만(PASSWORD_0001 같은 코드 이름, --password-file, GPIO pin 은 아님)
const SEP = String.raw`\s*(?:[:=：]|은|는|이|가|=>|->)?\s*[\`'"]?`;
const PW_WORD = new RegExp(String.raw`(비밀번호|비번|암호|패스워드|(?<![A-Za-z0-9_\-/.])(?:password|passwd|pwd|passcode)(?![A-Za-z0-9_-]))${SEP}([^\s\`'",;)\]}>]{4,64})`, "gi");
const PIN_WORD = new RegExp(String.raw`(?:(?<![A-Za-z0-9_])PIN(?![A-Za-z0-9_-])|핀\s?번호)${SEP}(\d{4,8})(?!\d)`, "g");
const ENV_ASSIGN = /(?<![A-Za-z0-9])[A-Z0-9_]*(PASSWORD|PASSWD|SECRET|TOKEN|API_KEY)\s*[=:]\s*["']?([^\s"'<>,;)}]{8,})/g;
/** 비밀번호 칸 뒤 낱말이 값처럼 보이는지: 한글·경로·변수·가림표·숫자 없는 영어 낱말·해시 이름은 아님 */
const pwValue = (v) => /^[A-Za-z0-9!@#$%^&*_+=?]/.test(v) && !/[가-힣]/.test(v) &&!/^(?:[~/$<{%.]|https?:)/.test(v) && !/^(.)\1+$/.test(v) && !/^[●*x•]+$/i.test(v) && /[\d!@#$%^&*_+=?]/.test(v)
  && !/^\d{4}-\d{2}-\d{2}/.test(v) && !/^(?:argon2|bcrypt|scrypt|pbkdf2|sha-?\d|md5|aes)/i.test(v)
  // 값 대신 '어디에 있다'를 적은 줄(12-11 '비밀번호는 `shops/…/seed_dev.py` 에'를 잘못 잡음): 상대 경로·파일 이름은 값이 아님
  && !/^[\w.-]+(?:\/[\w.-]+)+\/?$/.test(v) && !/\.(?:py|m?js|ts|md|json|sh|env|txt|ya?ml|properties|plist|toml)$/i.test(v);
const placeholder = (v) => /^(?:[$<{%]|your|xxx|change|example|dummy|\.\.\.)/i.test(v) || /^(.)\1+$/.test(v);
const DATE_AFTER = String.raw`(?:(?:19|20)\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}|(?:(?:19|20)\d{2}|\d{2})(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d)`;
const BIRTH = new RegExp(String.raw`(?:생년월일|생일|출생일|birth(?:day|date)?|(?<![A-Za-z])DOB(?![A-Za-z]))[^\n]{0,15}?(?<!\d)(${DATE_AFTER})`, "gi");
const TOKENS = [
  /sk-ant-[A-Za-z0-9_-]{20,}/g, /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{32,}/g, /gh[pousr]_[A-Za-z0-9]{30,}/g, /github_pat_[A-Za-z0-9_]{40,}/g,
  /AKIA[0-9A-Z]{16}/g, /xox[abprs]-[A-Za-z0-9-]{10,}/g, /AIza[0-9A-Za-z_-]{35}/g, /ya29\.[0-9A-Za-z_-]{20,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** 줄 하나 → [종류, 값] 목록. 값은 견주기에만 쓰고 밖으로 내보내지 않는다 */
export function lineHits(line) {
  const out = [];
  const all = (re, kind, ok = () => true, group = 0) => { for (const m of line.matchAll(re)) if (ok(m)) out.push([kind, m[group]]); };
  all(/(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-[1-4]\d{6}(?!\d)/g, "주민번호");
  if (/주민/.test(line)) all(/(?<![\d-])\d{6}\s?[1-4]\d{6}(?!\d)/g, "주민번호");
  all(/(?<![\d-])(?:\d{4}[ -]){3}\d{4}(?![\d-])|(?<![\d-])\d{4}[ -]\d{6}[ -]\d{5}(?![\d-])/g, "카드 번호", (m) => luhn(m[0]));
  // 붙여 쓴 꼴은 '카드' 낱말 바로 뒤(20자 안)의 15·16·19자리만(13자리 밀리초 시각과 섞이지 않게)
  all(/(?:카드|card)[^\n]{0,20}?(?<![\d-])(\d{15,16}|\d{19})(?![\d-])/gi, "카드 번호", (m) => luhn(m[1]), 1);
  if (BANK.test(line)) {
    // 사업자번호(3-2-5)·법인번호(6-7)·날짜·전화는 아님
    all(/(?<![\d-])\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,3})?(?![\d-])/g, "계좌 번호",
      (m) => !DATE.test(m[0]) && !PHONE.test(m[0]) && !/^\d{3}-\d{2}-\d{5}$/.test(m[0]) && m[0].replace(/\D/g, "").length >= 10);
    all(/(?<![\d-])\d{10,14}(?![\d-])/g, "계좌 번호", (m) => !/^01\d/.test(m[0]));
  }
  if (/여권|passport/i.test(line)) all(/(?<![A-Za-z0-9])(?:[A-Z]\d{8}|[A-Z]{2}\d{7}|[A-Z]\d{3}[A-Z]\d{4})(?![A-Za-z0-9])/g, "여권 번호");
  all(BIRTH, "생년월일", () => true, 1);   // 낱말 바로 뒤(15자 안)의 날짜만
  all(PW_WORD, "비밀번호·PIN", (m) => pwValue(m[2]), 2);
  all(PIN_WORD, "비밀번호·PIN", () => true, 1);
  for (const m of line.matchAll(ENV_ASSIGN)) if (!placeholder(m[2])) out.push([/PASS/.test(m[1]) ? "비밀번호·PIN" : "API 키·토큰", m[2]]);
  if (/앱\s?(?:비밀번호|암호)|app\s?password/i.test(line)) all(/(?<![a-z])[a-z]{4}(?: [a-z]{4}){3}(?![a-z])/g, "비밀번호·PIN");
  for (const re of TOKENS) all(re, "API 키·토큰");
  all(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, "개인 키");
  return out;
}
/** 글 → [{ line, kind }](값 없이) */
export function scanText(text) {
  const out = [];
  String(text ?? "").split("\n").forEach((l, i) => { for (const [kind] of lineHits(l)) out.push({ line: i + 1, kind }); });
  return out;
}
const tally = (text) => {
  const m = new Map();
  for (const l of String(text ?? "").split("\n")) for (const [k, v] of lineHits(l)) m.set(`${k}\0${v}`, (m.get(`${k}\0${v}`) ?? 0) + 1);
  return m;
};
/** 옛 글 → 새 글에서 새로 들어온 종류(같은 값이 옛 글에 이미 있으면 새것이 아님) */
export function newKinds(oldText, newText) {
  const before = tally(oldText);
  const kinds = new Set();
  for (const [key, n] of tally(newText)) if (n > (before.get(key) ?? 0)) kinds.add(key.split("\0")[0]);
  return [...kinds];
}
/** 메모 파일인가: <설정 폴더(.claude·.claude-personal2 …)>/projects/<프로젝트>/memory/…/*.md */
export const isMemoryFile = (p) => isAbsolute(String(p ?? "")) && /\/\.claude[^/]*\/projects\/[^/]+\/memory\/.+\.md$/.test(p) && !String(p).split("/").includes("..");
/** 메모를 Edit·Write 하기 직전 이벤트 → { file, kinds }(새로 들어오는 민감한 값이 없으면 null) */
export function memoryNotice(ev, read = (f) => readFileSync(f, "utf8")) {
  if (ev?.hook_event_name !== "PreToolUse") return null;
  const t = ev.tool_input ?? {};
  const file = String(t.file_path ?? "");
  if (!isMemoryFile(file)) return null;
  let before, after;
  if (ev.tool_name === "Edit") [before, after] = [t.old_string, t.new_string];
  else if (ev.tool_name === "MultiEdit") [before, after] = [(t.edits ?? []).map((e) => e.old_string).join("\n"), (t.edits ?? []).map((e) => e.new_string).join("\n")];
  else if (ev.tool_name === "Write") {
    try { before = read(file); } catch { before = ""; }   // 새 파일
    after = t.content;
  } else return null;
  const kinds = newKinds(before ?? "", after ?? "");
  return kinds.length ? { file, kinds } : null;
}
/** 받은함 소식 카드 글(값 없이) */
export function noticeCard({ file, kinds }, home = process.env.HOME ?? "") {
  const short = home && file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;
  return {
    title: `메모에 민감한 값: ${basename(file)}`,
    body: `${kinds.join("·")} 같은 값이 메모에 새로 들어갔어요. 막지는 않았고 값은 여기 옮기지 않았어요.\n파일: ${short}\n키체인·잠긴 파일로 옮기고 메모에는 '어디에 있다'만 남기려면 비서에게 말해 주세요.`,
  };
}
/** 카드를 브리지 알림 소켓으로 보냄(폰은 울리지 않음). 소켓은 그 탭 세션 것 → 없으면 기본 세션(PI_TMUX_SESSION, 기본 antenna). 보냈으면 true */
export function sendNotice(card, { home = process.env.HOME ?? "", session = "", window = 0 } = {}) {
  const dir = join(home, ".cache/pi-remote");
  const sock = [session, process.env.PI_TMUX_SESSION || "antenna"].filter(Boolean).map((s) => join(dir, `notify-${s}.sock`)).find((p) => existsSync(p));
  if (!sock) return Promise.resolve(false);
  return new Promise((resolve) => {
    const c = createConnection(sock);
    const done = (v) => { c.destroy(); resolve(v); };
    c.setTimeout(2000, () => done(false));
    c.on("error", () => done(false));
    c.on("close", () => resolve(true));
    c.end(`${JSON.stringify({ kind: "done", title: card.title, body: card.body, window, background: true, card: "news", name: card.title, push: false, source: "메모 검사" })}\n`);
  });
}

// ── 값 없는 목록(CLI) ──
const TEXT_EXT = new Set([".md", ".txt", ".json", ".yaml", ".yml", ".env", ".ovpn", ".conf", ".ini", ".toml", ".csv", ".sh", ""]);
const SKIP_DIR = new Set(["node_modules", ".git", ".work", "build", "DerivedData", "Pods", ".venv", "venv", "__pycache__", "dist"]);
const SECRET_NAME = /pass|secret|token|credential|\.p8$|\.pem$|\.key$|\.ovpn$/i;
const NOT_SECRET_FILE = /\.(?:md|png|jpe?g|gif|webp|pdf|svg|html?)$/i;   // 메모·그림·문서는 이름에 pass·token 이 있어도 권한을 보지 않음
/** 파일·폴더를 훑어 { file, line, kind, context? } 목록. 비밀 이름 파일이 남도 읽을 수 있으면 { file, line: 0, kind: '권한 열림(…)' } */
export function scanPaths(paths, { context = false, depth = 4 } = {}) {
  const out = [];
  const visit = (p, d) => {
    let st;
    try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) {
      if (d > depth || SKIP_DIR.has(basename(p))) return;
      let names = [];
      try { names = readdirSync(p).sort(); } catch { /* 읽을 수 없는 폴더(권한 없음)는 건너뜀 */ }
      for (const n of names) visit(join(p, n), d + 1);
      return;
    }
    if (!st.isFile() || st.size > 2_000_000) return;
    if (SECRET_NAME.test(basename(p)) && !NOT_SECRET_FILE.test(p) && st.mode & 0o077) out.push({ file: p, line: 0, kind: `권한 열림(${(st.mode & 0o777).toString(8)}, 600 이 아님)` });
    if (!TEXT_EXT.has(extname(p).toLowerCase())) return;
    let text;
    try { text = readFileSync(p, "utf8"); } catch { return; }
    text.split("\n").forEach((l, i) => {
      const hits = lineHits(l);
      for (const [kind] of hits) {
        let ctx;
        // 보기 글: 찾은 값과 네 자리 넘는 숫자·따옴표 안 글을 모두 가림(한 줄에 같은 종류 값이 둘이면 둘째는 무늬에 안 걸릴 수 있어서)
        if (context) { ctx = l; for (const [, v] of hits) ctx = ctx.split(v).join("●●●"); ctx = ctx.replace(/\d{4,}/g, "●●●").replace(/([`'"])[^`'"\s]{4,}\1/g, "$1●●●$1").trim().slice(0, 120); }
        out.push({ file: p, line: i + 1, kind, ...(context ? { context: ctx } : {}) });
      }
    });
  };
  for (const p of paths) visit(p, 0);
  return out;
}

const main = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (main && process.argv[2] === "scan") {
  const args = process.argv.slice(3);
  const context = args.includes("--context");
  const home = process.env.HOME ?? "";
  const rows = scanPaths(args.filter((a) => a !== "--context"), { context });
  const short = (f) => (home && f.startsWith(`${home}/`) ? `~${f.slice(home.length)}` : f);
  for (const r of rows) console.log(`${short(r.file)}:${r.line} ${r.kind}${r.context ? ` | ${r.context}` : ""}`);
  const by = {};
  for (const r of rows) by[r.kind.replace(/\(.*/, "")] = (by[r.kind.replace(/\(.*/, "")] ?? 0) + 1;
  console.log(`\n${new Set(rows.map((r) => r.file)).size}개 파일 · ${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(" · ") || "없음"}`);
}
