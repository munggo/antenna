// 파일 조각 받기(server/file-upload.mjs): 원래 이름으로 file-<시각>/ 폴더에 저장하는지, 이름 다듬기(한글·폴더 구분·숨김·긴 이름),
// 빈 파일, 크기 한도·넘치는 조각·모자란 조각·끊긴 연결(받던 폴더째 지움). 임시 폴더만 쓴다. 실행: node server/test/file-upload.test.mjs
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createFileUploads, safeFileName } from "../file-upload.mjs";

const D = mkdtempSync(join(tmpdir(), "antenna-file-"));
let fail = 0;
const ok = (c, n) => { console.log(`${c ? "통과" : "실패"}: ${n}`); if (!c) fail++; };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
const b64 = (s) => Buffer.from(s).toString("base64");

// 이름 다듬기
ok(safeFileName("견적서 최종.pdf") === "견적서 최종.pdf", "한글·빈칸 이름은 그대로");
ok(safeFileName("견적서.pdf".normalize("NFD")) === "견적서.pdf", "풀어쓴 한글(NFD)은 모아쓰기로");
ok(safeFileName("../../etc/passwd") === "passwd" && safeFileName("a\\b.txt") === "b.txt", "폴더 구분이 든 이름은 끝 이름만");
ok(safeFileName(".env") === "env" && safeFileName("...") === "file", "숨김 파일이 되지 않게 앞 점을 뺌");
ok(safeFileName("a\nb:c.txt") === "a_b_c.txt", "줄바꿈·쌍점은 밑줄로");
ok(safeFileName("") === "file" && safeFileName(undefined) === "file", "이름이 없으면 'file'");
const long = safeFileName(`${"가".repeat(150)}.xlsx`);
ok([...long].length === 100 && long.endsWith(".xlsx"), `긴 이름은 확장자를 남기고 100자로(${[...long].length}자)`);

const up = createFileUploads({ dir: D, maxBytes: 1000, now: () => 1700000000000 });
up.start("a", 10, "보고서 1.txt");
const folders = readdirSync(D);
ok(folders.length === 1 && /^file-\d+$/.test(folders[0]) && readdirSync(join(D, folders[0])).includes("보고서 1.txt.part"), "받는 중에는 file-<시각> 폴더에 .part");
up.chunk("a", b64("01234"));
up.chunk("a", b64("56789"));
const path = up.end("a");
ok(basename(path) === "보고서 1.txt" && readFileSync(path, "utf8") === "0123456789", `조각을 이어 원래 이름으로 저장(${path})`);
ok(dirname(dirname(path)) === D && !readdirSync(dirname(path)).some((f) => f.endsWith(".part")), "다 받으면 .part 가 남지 않음");

up.start("z", 0, "빈 파일.txt");
const empty = up.end("z");
ok(existsSync(empty) && readFileSync(empty).length === 0, "빈 파일도 받음");

up.start("s", 3, "같은이름.txt");
up.chunk("s", b64("abc"));
up.start("t", 3, "같은이름.txt");
up.chunk("t", b64("xyz"));
const p1 = up.end("s"), p2 = up.end("t");
ok(p1 !== p2 && readFileSync(p1, "utf8") === "abc" && readFileSync(p2, "utf8") === "xyz", "같은 이름을 잇달아 올려도 덮어쓰지 않음(폴더가 다름)");

ok(throws(() => up.start("b", 1001, "큰.zip"), /너무 커요|too large/), "크기 한도를 넘으면 시작하지 않음");
ok(throws(() => up.start("b", -1, "x"), /크기|size/), "크기가 이상하면 시작하지 않음");

const before = readdirSync(D).length;
up.start("c", 4, "c.txt");
ok(throws(() => up.chunk("c", b64("12345")), /많아요|More/), "알린 크기보다 많이 오면 오류");
ok(readdirSync(D).length === before, "넘쳐서 그만둔 파일은 폴더째 지움");
ok(up.chunk("c", b64("1")) === false, "실패한 뒤 오는 조각은 조용히 버림(다시 답하지 않게)");

up.start("d", 6, "d.txt");
up.chunk("d", b64("123"));
ok(throws(() => up.end("d"), /다 받지|incomplete/) && readdirSync(D).length === before, "모자라게 끝나면 오류, 받던 폴더는 지움");
ok(throws(() => up.end("nope"), /받던 파일|No file/), "모르는 id 로 끝내면 오류");

up.start("e", 6, "e.txt");
up.start("f", 6, "f.txt");
up.chunk("e", b64("12"));
ok(up.openCount === 2, "여러 파일을 함께 받을 수 있음");
up.abortAll();
ok(up.openCount === 0 && readdirSync(D).length === before, "끊기면 받던 파일은 폴더째 지움");

for (const id of ["1", "2", "3", "4"]) up.start(id, 1, `${id}.txt`);
ok(throws(() => up.start("5", 1, "5.txt"), /너무 많이|Too many/), "한꺼번에 너무 많이 받지 않음");
up.abortAll();
ok(throws(() => up.start("", 1, "x"), /bad id/), "id 가 없으면 시작하지 않음");

rmSync(D, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
