// 폰·맥 앱에서 올리는 영상(12-08): 사진보다 훨씬 커서(10분에 약 150MB) 조각으로 받아 ~/.cache/pi-remote/vid-<시각>.mp4 로 저장한다.
// - 앱은 video-start(크기) → video-chunk(base64 조각, 차례대로) → video-end 를 보내고, 브리지는 video-saved(경로) 로 답한다
// - 받는 중에는 '.part' 로 두고, 크기가 맞을 때만 이름을 바꾼다. 연결이 끊기면 받던 것은 지운다(abortAll)
// - 사진처럼 7일 지나면 브리지의 정리가 지운다(vid- 로 시작)
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { tr } from "../pi-extension/lib/lang.mjs";

/** 영상 하나의 크기 한도(앱은 10분·2Mbps 로 줄여 약 150MB). 원본을 그대로 보내는 예전·다른 앱도 받게 넉넉히 */
export const VIDEO_MAX_BYTES = 600 * 1024 * 1024;
/** 한 연결에서 동시에 받는 영상 수 */
const MAX_OPEN = 4;

/** 이 브리지가 저장한 영상 경로인지(받아쓰기 요청 등에서 다른 파일을 가리키지 못하게) */
export function isVideoPath(p, dir) {
  if (typeof p !== "string" || !p.startsWith(`${dir}/`)) return false;
  return /^vid-\d+\.mp4$/.test(p.slice(dir.length + 1));
}

/** 연결 하나의 영상 받기. dir: 저장 폴더 */
export function createVideoUploads({ dir, maxBytes = VIDEO_MAX_BYTES, now = Date.now, log = () => {} }) {
  const open = new Map();   // id → { fd, part, path, size, got }
  let seq = 0;

  function abort(id) {
    const u = open.get(id);
    if (!u) return;
    open.delete(id);
    try { closeSync(u.fd); } catch {}
    try { unlinkSync(u.part); } catch {}
  }

  function start(id, size) {
    if (typeof id !== "string" || !id || id.length > 64) throw new Error("bad id");
    if (!Number.isInteger(size) || size <= 0) throw new Error(tr("영상 크기를 모르겠어요", "Unknown video size"));
    if (size > maxBytes) throw new Error(tr(`영상이 너무 커요(${Math.round(maxBytes / 1048576)}MB 까지)`, `The video is too large (up to ${Math.round(maxBytes / 1048576)} MB)`));
    abort(id);
    if (open.size >= MAX_OPEN) throw new Error(tr("영상을 한꺼번에 너무 많이 올려요", "Too many videos at once"));
    mkdirSync(dir, { recursive: true });
    const base = `vid-${now()}${String(++seq % 1000).padStart(3, "0")}`;
    const part = `${dir}/${base}.mp4.part`;
    const fd = openSync(part, "w", 0o600);
    open.set(id, { fd, part, path: `${dir}/${base}.mp4`, size, got: 0 });
  }

  /** 조각 하나. 모르는 id 면 false(이미 실패로 답한 것: 다시 답하지 않게), 너무 많이 오면 지우고 오류 */
  function chunk(id, b64) {
    const u = open.get(id);
    if (!u) return false;
    const buf = Buffer.from(String(b64), "base64");
    if (u.got + buf.length > u.size) {
      abort(id);
      throw new Error(tr("영상 조각이 크기보다 많아요", "More video data than announced"));
    }
    writeSync(u.fd, buf);
    u.got += buf.length;
    return true;
  }

  /** 다 받음 → 저장한 경로. 크기가 모자라면 지우고 오류 */
  function end(id) {
    const u = open.get(id);
    if (!u) throw new Error(tr("받던 영상이 없어요", "No video upload in progress"));
    open.delete(id);
    closeSync(u.fd);
    if (u.got !== u.size) {
      try { unlinkSync(u.part); } catch {}
      throw new Error(tr(`영상을 다 받지 못했어요(${u.got}/${u.size})`, `The video arrived incomplete (${u.got}/${u.size})`));
    }
    renameSync(u.part, u.path);
    log(`영상 저장: ${u.path} ${Math.round(u.size / 1024)}KB`);
    return u.path;
  }

  function abortAll() {
    for (const id of [...open.keys()]) abort(id);
  }

  return { start, chunk, end, abort, abortAll, get openCount() { return open.size; } };
}
