// 폰에서 고른 파일(12-10 사용자 '앱에서 파일 첨부'): 아이폰 파일 앱에서 고른 문서·압축 파일 등을 조각으로 받아
// ~/.cache/pi-remote/file-<시각>/<원래 이름> 으로 저장한다(이름을 살려야 Claude 가 무슨 파일인지 안다).
// - 앱은 file-start(크기·이름) → file-chunk(base64 조각, 차례대로) → file-end 를 보내고, 브리지는 file-saved(경로) 로 답한다
// - 받는 중에는 '.part' 로 두고, 크기가 맞을 때만 이름을 바꾼다. 연결이 끊기면 받던 것은 폴더째 지운다(abortAll)
// - 사진·영상처럼 7일 지나면 브리지의 정리가 폴더째 지운다(file- 로 시작)
// 작성: 서문교
import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { tr } from "../pi-extension/lib/lang.mjs";

/** 파일 하나의 크기 한도(영상과 같게) */
export const FILE_MAX_BYTES = 600 * 1024 * 1024;
/** 한 연결에서 동시에 받는 파일 수(여러 개를 한꺼번에 골라도 앱은 하나씩 올린다) */
const MAX_OPEN = 4;
/** 이름 길이 한도(글자 수, 확장자 포함) */
const NAME_MAX = 100;

/** 원래 이름을 맥에 둘 이름으로: 폴더 구분·제어 문자를 빼고, 숨김 파일이 되지 않게, 너무 길면 확장자를 남기고 줄임. 비면 'file' */
export function safeFileName(name) {
  let s = String(name ?? "").normalize("NFC").split(/[/\\]/).pop();
  s = s.replace(/[\u0000-\u001f\u007f:]/g, "_").trim().replace(/^\.+/, "");
  const chars = [...s];
  if (chars.length > NAME_MAX) {
    const dot = s.lastIndexOf(".");
    const ext = dot > 0 ? [...s.slice(dot)] : [];
    s = ext.length && ext.length <= 12 ? chars.slice(0, NAME_MAX - ext.length).join("") + ext.join("") : chars.slice(0, NAME_MAX).join("");
  }
  return s || "file";
}

/** 연결 하나의 파일 받기. dir: 저장 폴더(~/.cache/pi-remote) */
export function createFileUploads({ dir, maxBytes = FILE_MAX_BYTES, now = Date.now, log = () => {} }) {
  const open = new Map();   // id → { fd, folder, part, path, size, got }
  let seq = 0;

  function abort(id) {
    const u = open.get(id);
    if (!u) return;
    open.delete(id);
    try { closeSync(u.fd); } catch {}
    try { rmSync(u.folder, { recursive: true, force: true }); } catch {}
  }

  function start(id, size, name) {
    if (typeof id !== "string" || !id || id.length > 64) throw new Error("bad id");
    if (!Number.isInteger(size) || size < 0) throw new Error(tr("파일 크기를 모르겠어요", "Unknown file size"));
    if (size > maxBytes) throw new Error(tr(`파일이 너무 커요(${Math.round(maxBytes / 1048576)}MB 까지)`, `The file is too large (up to ${Math.round(maxBytes / 1048576)} MB)`));
    abort(id);
    if (open.size >= MAX_OPEN) throw new Error(tr("파일을 한꺼번에 너무 많이 올려요", "Too many files at once"));
    const folder = `${dir}/file-${now()}${String(++seq % 1000).padStart(3, "0")}`;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const path = `${folder}/${safeFileName(name)}`;
    const part = `${path}.part`;
    const fd = openSync(part, "w", 0o600);
    open.set(id, { fd, folder, part, path, size, got: 0 });
  }

  /** 조각 하나. 모르는 id 면 false(이미 실패로 답한 것: 다시 답하지 않게), 너무 많이 오면 지우고 오류 */
  function chunk(id, b64) {
    const u = open.get(id);
    if (!u) return false;
    const buf = Buffer.from(String(b64), "base64");
    if (u.got + buf.length > u.size) {
      abort(id);
      throw new Error(tr("파일 조각이 크기보다 많아요", "More file data than announced"));
    }
    writeSync(u.fd, buf);
    u.got += buf.length;
    return true;
  }

  /** 다 받음 → 저장한 경로. 크기가 모자라면 지우고 오류 */
  function end(id) {
    const u = open.get(id);
    if (!u) throw new Error(tr("받던 파일이 없어요", "No file upload in progress"));
    if (u.got !== u.size) {
      abort(id);
      throw new Error(tr(`파일을 다 받지 못했어요(${u.got}/${u.size})`, `The file arrived incomplete (${u.got}/${u.size})`));
    }
    open.delete(id);
    closeSync(u.fd);
    renameSync(u.part, u.path);
    log(`파일 저장: ${u.path} ${Math.round(u.size / 1024)}KB`);
    return u.path;
  }

  function abortAll() {
    for (const id of [...open.keys()]) abort(id);
  }

  return { start, chunk, end, abort, abortAll, get openCount() { return open.size; } };
}
