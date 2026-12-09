/**
 * 맡긴 일 결과함(12-09 사용자: 맡긴 일 결과를 놓치지 않게, 알림을 누르면 그것만 따로 보기).
 * - 맡긴 일 탭(/bgtab·비서 AI·폰·단축어가 연 탭)의 연결부가 끝날 때 보내는 알림(background: true)에 실린 결과 전문을 모아 둔다.
 *   탭은 끝나고 30분 뒤 저절로 닫히지만 결과는 여기 남는다
 * - 7일 지난 것은 지운다(사용자 결정 12-09). 안 본 수는 앱 서랍의 '맡긴 일' 칸 머리와 앱 아이콘 숫자에 더한다
 * - 파일은 결과 글이 들어 있어 나만 읽게(0600)
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";

export const KEEP_DAYS = 7;
const MAX_ITEMS = 200;
const MAX_TEXT = 4000;
const DAY = 86400 * 1000;
const BY = new Set(["user", "ai", "phone", "shortcut"]);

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
  try {
    const a = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(a?.items)) items = a.items.filter((x) => x && typeof x.id === "string" && Number.isFinite(x.at));
  } catch {
    /* 처음이거나 망가진 파일: 빈 결과함 */
  }
  const save = () => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ items }), { mode: 0o600 });
      renameSync(tmp, file);
      chmodSync(file, 0o600);
    } catch (e) {
      console.warn(`[pi-remote] 맡긴 일 결과함 저장 실패: ${e.message}`);
    }
  };
  /** 7일 지난 것·너무 많은 것을 버림. 바뀌었으면 true */
  const prune = () => {
    const cut = now() - keepDays * DAY;
    const before = items.length;
    items = items.filter((x) => x.at >= cut).slice(-MAX_ITEMS);
    return items.length !== before;
  };
  if (prune()) save();
  return {
    /** m: 알림 소켓 메시지(title·body·window·durationSec·kind·result·name), win: 그때 그 탭(listWindows 의 한 줄, 없으면 null) */
    add(m, win = null) {
      const bg = win?.bg ?? null;
      const item = {
        id: randomBytes(6).toString("hex"),
        at: now(),
        name: str(taskName(m?.name ?? win?.name ?? ""), 200) || str(m?.title, 200),
        window: Number.isInteger(m?.window) ? m.window : null,
        ok: m?.kind !== "error",
        by: BY.has(bg?.by) ? bg.by : "",
        from: Number.isInteger(bg?.from) ? bg.from : null,
        fromName: str(bg?.fromName, 100),
        durationSec: Math.round(num(m?.durationSec)),
        text: str(String(m?.result ?? "").trim() || m?.body, MAX_TEXT),
        read: false,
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
    /** 탭 목록 메시지에 얹는 요약: 안 본 수와 가장 최근 결과(바뀌면 앱이 목록을 다시 받음) */
    summary() {
      const last = items[items.length - 1];
      return { unread: this.unread(), count: items.length, last: last ? last.id : "" };
    },
  };
}
