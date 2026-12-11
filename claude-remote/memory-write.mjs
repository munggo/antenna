/**
 * 추가 계정 탭이 자기 메모를 쓸 때 뜨는 승인 창을 없앤다(12-11 사용자: "이미 하기로 한 결정은 … 한 번만 승인하게")
 *
 * 까닭: 추가 계정 설정 폴더(~/.claude-personal2·~/.claude-work, login-dir.mjs)는 projects 를 ~/.claude/projects 바로가기로 함께 쓴다.
 *   그래서 그 탭이 자기 메모(<설정 폴더>/projects/<프로젝트>/memory/*.md)를 쓰면 실제 경로가 보호 폴더 ~/.claude 안이 되고,
 *   Claude Code 는 바로가기를 거쳐 보호 경로로 이어지는 쓰기를 자동 모드에서도 묻는다(문서 permission-modes#protected-paths).
 *   메인 계정(~/.claude)에서는 자기 메모 쓰기를 묻지 않으므로(보호 폴더의 예외), 승인 창 직전(PermissionRequest)에
 *   그 대화 자신의 메모 폴더에 쓰는 Edit·Write 만 같게 허용한다. 셸 명령(>>·cat <<EOF)은 대상을 믿고 가릴 수 없어 그대로 묻는다.
 * 작성: 서문교
 */
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, sep } from "node:path";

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
