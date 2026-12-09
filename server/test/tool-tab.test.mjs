// 🔐sudo·🔐암호 탭의 채팅 모양 화면에 쓸 것 읽기 시험: node server/test/tool-tab.test.mjs
// 보는 것: 관리자 권한 탭(설명·명령·출력 끝부분·종료 코드·취소)과 암호 탭(무엇의 비밀번호인지·받음·오류), 터미널 꾸밈 글자 떼기,
//          비밀번호 관(pw)은 읽지 않음, 정해진 이름·임시 폴더 아래가 아니면(바로가기 포함) 읽지 않음
// 작성: 서문교
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allowedDir, plain, toolTabInfo } from "../tool-tab.mjs";

let fail = 0;
const ok = (c, name) => { console.log(`${c ? "통과" : "실패"}: ${name}`); if (!c) fail++; };
const base = realpathSync(mkdtempSync(join(tmpdir(), "tool-tab-test-")));
const roots = [base];

// 1. 관리자 권한 탭
const s = join(base, "claude-sudo-abc123");
mkdirSync(s);
writeFileSync(join(s, "explain"), "Epson 원격 인쇄 서비스를 지워요\n");
writeFileSync(join(s, "cmd"), "launchctl bootout system/com.epson.x\n");
writeFileSync(join(s, "pw"), "비밀번호여기");
let t = toolTabInfo(s, { roots });
ok(t?.kind === "sudo" && t.explain === "Epson 원격 인쇄 서비스를 지워요" && t.cmd === "launchctl bootout system/com.epson.x" && t.out === "" && t.code === null && !t.cancelled,
  "확인 단계: 설명·명령, 출력·종료 코드는 아직 없음");
ok(!JSON.stringify(t).includes("비밀번호여기"), "비밀번호 관(pw)은 읽지 않음");
writeFileSync(join(s, "out"), "\n  \n\x1b[1;32m완료\x1b[0m\r\n진행 10%\r진행 100%\n\n");
writeFileSync(join(s, "code"), "0\n");
t = toolTabInfo(s, { roots });
ok(t.out === "완료\n진행 10%\n진행 100%" && t.code === 0 && !t.outCut, "끝남: 꾸밈 글자·앞뒤 빈 줄을 뗀 출력과 종료 코드 0");
writeFileSync(join(s, "out"), `${"앞".repeat(5000)}끝줄`);
t = toolTabInfo(s, { roots });
ok(t.out.endsWith("끝줄") && t.out.length === 3000 && t.outCut, "긴 출력은 끝부분 3000자만(잘렸다고 표시)");
writeFileSync(join(s, "cancelled"), "");
ok(toolTabInfo(s, { roots }).cancelled, "취소");

// 2. 암호 탭
const p = join(base, "claude-password-xyz");
mkdirSync(p);
writeFileSync(join(p, "label"), "Apple 계정(appleid.apple.com)\n");
t = toolTabInfo(p, { roots });
ok(t?.kind === "password" && t.label === "Apple 계정(appleid.apple.com)" && !t.done && t.error === "", "암호 탭: 무엇의 비밀번호인지");
writeFileSync(join(p, "done"), "");
ok(toolTabInfo(p, { roots }).done, "받아서 넣음");

// 3. 읽지 않는 폴더
const other = join(base, "my-secrets");
mkdirSync(other);
writeFileSync(join(other, "cmd"), "x");
ok(toolTabInfo(other, { roots }) === null && !allowedDir(other, roots), "정해진 이름이 아니면 읽지 않음");
const link = join(base, "pi-sudo-link1");
symlinkSync(other, link);
ok(toolTabInfo(link, { roots }) === null, "정해진 이름의 바로가기가 다른 폴더를 가리키면 읽지 않음");
const outside = mkdtempSync(join(tmpdir(), "claude-sudo-"));
ok(!allowedDir(outside, roots), "허용한 임시 폴더 밖이면 읽지 않음");
ok(toolTabInfo("", { roots }) === null && toolTabInfo(undefined, { roots }) === null, "폴더가 없으면 null");
ok(toolTabInfo(join(base, "pi-sudo-empty"), { roots }) === null, "없는 폴더면 null");
ok(allowedDir(join(tmpdir(), "x"), undefined) === false, "기본 임시 폴더도 이름이 맞아야 함");
ok(plain("\x1b]0;제목\x07글\x1b[2K") === "글", "창 제목·줄 지우기 꾸밈도 뗌");

rmSync(base, { recursive: true, force: true });
rmSync(outside, { recursive: true, force: true });
console.log(fail ? `실패 ${fail}개` : "모두 통과");
process.exit(fail ? 1 : 0);
