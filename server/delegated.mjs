/**
 * 맡긴 일 결과함(12-09 사용자: 맡긴 일 결과를 놓치지 않게, 알림을 누르면 그것만 따로 보기).
 * - 맡긴 일 탭(/bgtab·비서 AI·폰·단축어가 연 탭)의 연결부가 끝날 때 보내는 알림(background: true)에 실린 결과 전문을 모아 둔다.
 *   탭은 끝나고 30분 뒤 저절로 닫히지만 결과는 여기 남는다
 * - 7일 지난 것은 지운다(사용자 결정 12-09). 안 본 수는 앱 서랍의 '맡긴 일' 칸 머리와 앱 아이콘 숫자에 더한다
 * - 파일은 결과 글이 들어 있어 나만 읽게(0600)
 * 받은함 1단계(12-11, 앱 업데이트 없음): 맡긴 일 결과 말고도 카드를 받는다. 알림 소켓 메시지에 card(종류)를 실으면
 *   result(결과, 지금과 같음) · approval(승인 요청) · news(소식) · prep(준비 자료) · alert(정해진 시각 알림)
 *   - 모든 항목에 번호(no)를 붙인다. 지금 앱은 이름·글만 보이므로 종류는 이름 앞 표시로, 승인은 글 끝에 "비서에게 '받은함 12 승인'" 안내로 보인다
 *   - 승인 요청은 하려던 일(action)을 적어 두고, 처리(승인·나중에·안 함)될 때까지 7일이 지나도 지우지 않는다
 *   - push: false 면 받은함에만 넣고 폰은 울리지 않는다(push.mjs). 처리 결과는 { op: "inbox-status", no, status } 메시지로 바꾼다
 *   - 카드 글은 자료다: 받은함은 글을 명령으로 쓰지 않고, 비서는 승인된 번호의 action 만 한다
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { tr } from "../pi-extension/lib/lang.mjs";

export const KEEP_DAYS = 7;
const MAX_ITEMS = 200;
const MAX_TEXT = 4000;
const DAY = 86400 * 1000;
const BY = new Set(["user", "ai", "phone", "shortcut"]);
/** 카드 종류와 지금 앱에서 보일 이름 앞 표시(결과는 예전처럼 표시 없음) */
export const CARDS = { result: "", approval: "🙋 ", news: "🔔 ", prep: "📋 ", alert: "⏰ " };
/** 승인 요청의 처리 상태 */
export const STATUSES = new Set(["pending", "approved", "later", "declined"]);
const pendingApproval = (x) => x.card === "approval" && x.status === "pending";
/** 승인 요청 글 끝에 붙는 안내(앱 단추가 생기기 전까지 비서에게 말로 처리) */
export const approvalHint = (no) => tr(`승인하려면 비서에게 '받은함 ${no} 승인'이라고 말해 주세요. 미루려면 '받은함 ${no} 나중에', 안 하려면 '받은함 ${no} 안 함'.`,
  `To approve, tell the assistant 'inbox ${no} approve'. To put it off, 'inbox ${no} later'; to skip it, 'inbox ${no} decline'.`);

const str = (v, n) => String(v ?? "").slice(0, n);
const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
/** 탭 이름 앞 표시('⚙️ ', '⚙ ', 예전 'bg ')를 뗀 할 일 이름(앱 BackgroundText.stripMark 와 같음) */
export const taskName = (name) => {
  const n = String(name ?? "");
  for (const p of ["⚙️ ", "⚙ ", "bg "]) if (n.startsWith(p)) return n.slice(p.length);
  return n;
};

/**
 * 결과함. file: 저장 파일, now: 시각(ms, 시험용)
 * add(): 알림 소켓으로 온 맡긴 일 알림과 그때의 탭 정보로 한 건 더함. list(): 새것부터. unread(): 안 본 수. markRead(id | "all")
 */
export function createDelegatedInbox({ file, now = () => Date.now(), keepDays = KEEP_DAYS } = {}) {
  let items = [];
  let nextNo = 1;
  try {
    const a = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(a?.items)) items = a.items.filter((x) => x && typeof x.id === "string" && Number.isFinite(x.at));
    nextNo = Math.max(Number.isInteger(a?.nextNo) ? a.nextNo : 1, ...items.map((x) => (Number.isInteger(x.no) ? x.no + 1 : 1)));
  } catch {
    /* 처음이거나 망가진 파일: 빈 결과함 */
  }
  const save = () => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ items, nextNo }), { mode: 0o600 });
      renameSync(tmp, file);
      chmodSync(file, 0o600);
    } catch (e) {
      console.warn(`[pi-remote] 맡긴 일 결과함 저장 실패: ${e.message}`);
    }
  };
  /** 7일 지난 것·너무 많은 것을 버림(처리 안 한 승인 요청은 남김). 바뀌었으면 true */
  const prune = () => {
    const cut = now() - keepDays * DAY;
    const before = items.length;
    // 처리한 승인 요청은 처리한 때부터 7일(오래 기다린 요청을 처리하자마자 지우지 않게)
    const rest = new Set(items.filter((x) => (x.handledAt ?? x.at) >= cut && !pendingApproval(x)).slice(-MAX_ITEMS));
    items = items.filter((x) => pendingApproval(x) || rest.has(x));
    return items.length !== before;
  };
  if (prune()) save();
  return {
    /** m: 알림 소켓 메시지(title·body·window·durationSec·kind·result·name, 카드면 card·action·source), win: 그때 그 탭(listWindows 의 한 줄, 없으면 null) */
    add(m, win = null) {
      const bg = win?.bg ?? null;
      const card = Object.hasOwn(CARDS, m?.card) ? m.card : "result";
      const no = nextNo++;
      const text = String(m?.result ?? "").trim() || String(m?.body ?? "");
      const hint = card === "approval" ? `\n\n${approvalHint(no)}` : "";
      const item = {
        id: randomBytes(6).toString("hex"),
        at: now(),
        name: card === "result" ? str(taskName(m?.name ?? win?.name ?? ""), 200) || str(m?.title, 200) : CARDS[card] + str(m?.name || m?.title, 200),
        window: Number.isInteger(m?.window) ? m.window : null,
        ok: m?.kind !== "error",
        by: BY.has(bg?.by) ? bg.by : "",
        from: Number.isInteger(bg?.from) ? bg.from : null,
        fromName: str(bg?.fromName, 100),
        durationSec: Math.round(num(m?.durationSec)),
        text: str(text, MAX_TEXT - hint.length) + hint,
        read: false,
        no,
        card,
        ...(card === "approval" ? { action: str(m?.action, 2000), status: "pending" } : {}),
        ...(m?.source ? { source: str(m.source, 100) } : {}),
      };
      items.push(item);
      prune();
      save();
      return item;
    },
    list() {
      if (prune()) save();
      return [...items].reverse();
    },
    unread() {
      if (prune()) save();
      return items.filter((x) => !x.read).length;
    },
    /** 본 것으로. id 가 "all" 이면 모두. 바뀐 것이 있으면 true */
    markRead(id) {
      let changed = false;
      for (const x of items) {
        if (!x.read && (id === "all" || x.id === id)) {
          x.read = true;
          changed = true;
        }
      }
      if (changed) save();
      return changed;
    },
    /** 번호로 한 건(없으면 null) */
    get(no) {
      return items.find((x) => x.no === Number(no)) ?? null;
    },
    /** 승인 요청 처리: status 는 approved | later | declined | pending. 바꾼 항목, 승인 요청이 아니거나 없으면 null */
    setStatus(no, status) {
      const x = this.get(no);
      if (!x || x.card !== "approval" || !STATUSES.has(status)) return null;
      x.status = status;
      x.handledAt = status === "pending" ? undefined : now();
      if (status !== "pending") x.read = true;
      prune();
      save();
      return x;
    },
    /** 알림 소켓의 바꾸기 메시지(op). 지금은 { op: "inbox-status", no, status } 뿐 */
    op(m) {
      return m?.op === "inbox-status" ? this.setStatus(m.no, String(m.status ?? "")) : null;
    },
    /** 탭 목록 메시지에 얹는 요약: 안 본 수와 가장 최근 결과(바뀌면 앱이 목록을 다시 받음) */
    summary() {
      const last = items[items.length - 1];
      return { unread: this.unread(), count: items.length, last: last ? last.id : "" };
    },
  };
}
