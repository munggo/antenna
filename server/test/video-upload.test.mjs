// 영상 조각 받기(server/video-upload.mjs): 차례대로 받아 크기가 맞을 때만 vid-*.mp4 로 저장하는지, 크기 한도·넘치는 조각·모자란 조각·
// 끊긴 연결(받던 것 지움)·경로 확인. 임시 폴더만 쓴다. 실행: node server/test/video-upload.test.mjs
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createVideoUploads, isVideoPath } from "../video-upload.mjs";

const D = mkdtempSync(join(tmpdir(), "antenna-video-"));
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
const b64 = (s) => Buffer.from(s).toString("base64");

const up = createVideoUploads({ dir: D, maxBytes: 1000, now: () => 1700000000000 });
up.start("a", 10);
ok(readdirSync(D).some((f) => /^vid-\d+\.mp4\.part$/.test(f)), "받는 중에는 .part 파일");
up.chunk("a", b64("01234"));
up.chunk("a", b64("56789"));
const path = up.end("a");
ok(/\/vid-\d+\.mp4$/.test(path) && readFileSync(path, "utf8") === "0123456789", `조각을 차례대로 이어 저장(${path})`);
ok(!readdirSync(D).some((f) => f.endsWith(".part")), "다 받으면 .part 가 남지 않음");
ok(isVideoPath(path, D), "저장한 경로는 영상 경로로 인정");
ok(!isVideoPath(`${D}/../vid-1.mp4`, D) && !isVideoPath(`${D}/img-1.jpg`, D) && !isVideoPath("/etc/passwd", D), "다른 경로는 인정하지 않음");

ok(throws(() => up.start("b", 1001), /너무 커요|too large/), "크기 한도를 넘으면 시작하지 않음");
ok(throws(() => up.start("b", 0), /크기|size/), "크기가 0 이면 시작하지 않음");

up.start("c", 4);
ok(throws(() => up.chunk("c", b64("12345")), /많아요|More/), "알린 크기보다 많이 오면 오류");
ok(up.chunk("c", b64("1")) === false, "실패한 뒤 오는 조각은 조용히 버림(다시 답하지 않게)");

up.start("d", 6);
up.chunk("d", b64("123"));
ok(throws(() => up.end("d"), /다 받지|incomplete/) && !readdirSync(D).some((f) => f.endsWith(".part")), "모자라게 끝나면 오류, 받던 파일은 지움");

up.start("e", 6);
up.start("f", 6);
up.chunk("e", b64("12"));
ok(up.openCount === 2, "여러 영상을 함께 받을 수 있음");
up.abortAll();
ok(up.openCount === 0 && !readdirSync(D).some((f) => f.endsWith(".part")), "연결이 끊기면 받던 것을 모두 지움");
ok(existsSync(path), "이미 저장한 영상은 남김");

rmSync(D, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
