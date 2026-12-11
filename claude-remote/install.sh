#!/bin/sh
# Claude Code 를 pi-remote 앱에 잇기: 피드·훅 파일을 ~/.claude/pi-remote/ 에 두고, Claude Code 설정에 훅을 더한다.
# - 기존 훅(iTerm2 탭 색 등)은 그대로, 여러 번 실행해도 한 번만 들어감. 고치기 전 설정 백업
# - 상태 줄 도우미: Claude Code 가 넘기는 5시간·주간 사용률을 앱 사용량에 적는다(원래 상태 줄은 이어서 보임, statusline.mjs)
# - 빼기: sh install.sh --remove
# 작성: 서문교
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.claude/pi-remote"
SETTINGS="$HOME/.claude/settings.json"
# 훅·연결부를 돌릴 node: 밖에서 정해 주면(PI_REMOTE_NODE, sh install.sh 가 넘김) 그것, 아니면 PATH 의 node
NODE="${PI_REMOTE_NODE:-$(command -v node || true)}"
[ -n "$NODE" ] && [ -x "$NODE" ] || { echo "node 를 찾지 못했어요" >&2; exit 1; }
# Claude Code 를 깔고 아직 설정 파일이 없는 맥: 빈 설정을 만들어 훅을 넣는다
if [ ! -f "$SETTINGS" ]; then
  mkdir -p "$(dirname "$SETTINGS")"
  echo '{}' > "$SETTINGS"
fi

if [ "${1:-}" != "--remove" ]; then
  mkdir -p "$DEST"
  cp "$HERE/claude-feed.mjs" "$HERE/pi-remote-hook.mjs" "$HERE/claude-account.mjs" "$HERE/artifact-relay.mjs" "$HERE/bg-launch.mjs" "$HERE/assistant.mjs" "$HERE/journal.mjs" "$HERE/sudo-check.mjs" "$HERE/memory-write.mjs" "$HERE/ask-guard.mjs" "$HERE/sudo-run.mjs" "$HERE/claude-as.sh" \
    "$HERE/password-run.mjs" "$HERE/password-tab.sh" "$HERE/secret-clip.js" "$HERE/login-dir.mjs" "$HERE/statusline.mjs" "$DEST/"
  # 계정을 바꿔 다시 켤 때 연결부가 셸에 치는 실행 파일(정한 계정으로 claude 를 켬)
  chmod +x "$DEST/claude-as.sh"
  # 관리자 권한(sudo) 탭 화면과 판정 함수는 pi 확장과 같은 것을 씀
  cp "$HERE/../pi-extension/sudo-tab.sh" "$HERE/../pi-extension/lib/sudo-rules.mjs" "$HERE/../pi-extension/lib/lang.mjs" "$DEST/"
  # 맡긴 일 탭(bg-launch.mjs)의 '이 폴더를 믿나요' 창에서 '예'를 누르는 감시는 브리지와 같은 것을 씀
  cp "$HERE/../server/folder-trust.mjs" "$DEST/"
  # 셸 함수 claude() 가 켤 때 부르는 계정 고르기(노드 경로를 박아 둠: 셸의 node 는 nvm 을 늦게 불러와 0.8초 걸림)
  printf '#!/bin/sh\nexec "%s" "%s/claude-account.mjs" "$@"\n' "$NODE" "$DEST" > "$DEST/claude-account"
  chmod +x "$DEST/claude-account"
  # 추가 계정을 직접 로그인으로 쓰는 설정 폴더 도구(claude-as.sh 가 켤 때마다 바로가기를 맞추려고 부른다. 같은 까닭으로 노드 경로를 박아 둠)
  printf '#!/bin/sh\nexec "%s" "%s/login-dir.mjs" "$@"\n' "$NODE" "$DEST" > "$DEST/login-dir"
  chmod +x "$DEST/login-dir"
  # 백그라운드 탭 명령: 사람이 친 '/bgtab <할 일>' 은 훅(pi-remote-hook.mjs)이 가로채 새 탭을 엶. 이 파일은 명령 이름·설명용.
  # 아래 글은 훅이 열지 않았을 때(훅이 없거나 AI 가 스킬로 부름) AI 가 읽는다: 맡기는 명령줄(bg-launch.mjs)을 직접 부르고,
  # 맡을 계정이 95%를 넘어 종료 코드 3이면 사용자에게 물어 --account 로 다시 부르게 한다(12-09)
  mkdir -p "$HOME/.claude/commands"
  cat > "$HOME/.claude/commands/bgtab.md" <<MDEOF
---
description: 새 tmux 탭에서 백그라운드로 실행(끝나면 폰 알림, 이 탭에 결과 요약)
argument-hint: <할 일>
---
The /bgtab hook (pi-remote) did not open a tab for this. To hand the task off yourself, run this from this tmux tab, with a complete, self-contained task on stdin (the new tab can't see this conversation) and a 2–4 word --name:
"$NODE" "$DEST/bg-launch.mjs" --cwd "<folder>" --name "<short name>" <<'EOF'
<task>
EOF
Task: \$ARGUMENTS
If it exits with code 3, the account for that tab is at 95% or more of its limit and no tab was opened: ask the user with AskUserQuestion, showing the three accounts' usage and the recommended one from its output, then run the same command again with --account personal|personal2|work. If it fails otherwise, tell the user in one short Korean sentence that the background tab could not be started, and do nothing else.
MDEOF
  # Claude 의 맥 화면 도구(스킬 mac-screen): 맥 화면 기능을 켠 맥(PI_REMOTE_SCREEN=1)에서만 넣는다.
  # 저장소의 브리지 모듈(ws·기기 토큰)을 쓰므로 실행 파일에 저장소 경로를 박아 둔다
  ENV_FILE="${PI_REMOTE_ENV:-$HOME/.config/pi-remote/env}"
  if grep -qiE '^[[:space:]]*(export[[:space:]]+)?PI_REMOTE_SCREEN[[:space:]]*=[[:space:]]*["'"'"']?[[:space:]]*(1|true|on|yes)' "$ENV_FILE" 2>/dev/null; then
    printf '#!/bin/sh\nexec "%s" "%s/mac-screen.mjs" "$@"\n' "$NODE" "$HERE" > "$DEST/mac-screen"
    chmod +x "$DEST/mac-screen"
    mkdir -p "$HOME/.claude/skills/mac-screen"
    cp "$HERE/skills/mac-screen/SKILL.md" "$HOME/.claude/skills/mac-screen/SKILL.md"
    echo "설치: 맥 화면 도구 $DEST/mac-screen, 스킬 ~/.claude/skills/mac-screen"
  else
    rm -f "$DEST/mac-screen" "$HOME/.claude/skills/mac-screen/SKILL.md"
    rmdir "$HOME/.claude/skills/mac-screen" 2>/dev/null || true
  fi
  echo "설치: $DEST/{claude-feed.mjs,pi-remote-hook.mjs,claude-account.mjs,artifact-relay.mjs,bg-launch.mjs,assistant.mjs,journal.mjs,sudo-check.mjs,memory-write.mjs,ask-guard.mjs,sudo-run.mjs,claude-as.sh,password-run.mjs,password-tab.sh,secret-clip.js,sudo-tab.sh,statusline.mjs,folder-trust.mjs}, ~/.claude/commands/bgtab.md"
else
  rm -f "$HOME/.claude/commands/bgtab.md" "$DEST/mac-screen" "$HOME/.claude/skills/mac-screen/SKILL.md"
  rmdir "$HOME/.claude/skills/mac-screen" 2>/dev/null || true
fi
cp "$SETTINGS" "$SETTINGS.bak-pi-remote" && chmod 600 "$SETTINGS.bak-pi-remote"

/usr/bin/python3 - "$SETTINGS" "$NODE" "$DEST/pi-remote-hook.mjs" "${1:-}" "$DEST/artifact-relay.mjs" "$DEST" <<'PYEOF'
import json, os, shlex, sys
path, node, hook, mode, relay, dest = sys.argv[1:7]
s = json.load(open(path))
hooks = s.setdefault("hooks", {})
cmd = f'"{node}" "{hook}"'
EVENTS = ["SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop"]
changed = 0
for ev in EVENTS:
    groups = hooks.setdefault(ev, [])
    # 우리 훅(pi-remote-hook.mjs)은 먼저 모두 뺌 → 설치면 다시 하나만 넣음(노드 경로가 바뀌어도 하나만)
    for g in groups:
        before = len(g.get("hooks", []))
        g["hooks"] = [h for h in g.get("hooks", []) if "pi-remote-hook.mjs" not in h.get("command", "")]
        changed += before - len(g["hooks"])
    groups[:] = [g for g in groups if g.get("hooks")]
    if mode != "--remove":
        groups.append({"matcher": "", "hooks": [{"type": "command", "command": cmd, "timeout": 5}]})
        changed += 1
    if not groups:
        del hooks[ev]
# 아티팩트는 폴더 기준 계정에(artifact-relay.mjs): 지금 계정이 폴더 계정과 다르면 폴더 계정으로 대신 실행. 대신 실행이 몇 초~수십 초라 시간을 넉넉히
pre = hooks.setdefault("PreToolUse", [])
for g in pre:
    g["hooks"] = [h for h in g.get("hooks", []) if "artifact-relay.mjs" not in h.get("command", "")]
pre[:] = [g for g in pre if g.get("hooks")]
if mode != "--remove":
    pre.append({"matcher": "Artifact|ArtifactComments|ArtifactData", "hooks": [{"type": "command", "command": f'"{node}" "{relay}"', "timeout": 300}]})
if not pre:
    del hooks["PreToolUse"]
# 상태 줄 도우미(statusline.mjs): Claude Code 만 쓰는 맥에서도 앱에 사용량이 보이게, Claude Code 가 넘기는 사용률을 공유 파일에 적는다.
# 원래 쓰던 상태 줄은 statusline-next.json 에 남겨 두고 도우미가 이어 부른다(화면은 그대로). 빼면 원래 상태 줄로 되돌린다.
# 이미 사용량을 공유 파일(claude-accounts.json)에 적는 상태 줄이면 건드리지 않는다
sl_cmd = f'"{node}" "{dest}/statusline.mjs"'
next_file = f"{dest}/statusline-next.json"
cur = s.get("statusLine")
ours = isinstance(cur, dict) and "pi-remote/statusline.mjs" in str(cur.get("command", ""))
def writes_usage(sl):
    try:
        words = shlex.split(str(sl.get("command", "")))
    except (AttributeError, ValueError):
        return False
    for w in words:
        f = os.path.expanduser(w)
        if os.path.isfile(f):
            try:
                if "claude-accounts" in open(f, errors="ignore").read(1 << 20):
                    return True
            except OSError:
                pass
    return False
if mode == "--remove":
    if ours:
        try:
            prev = json.load(open(next_file))
        except (OSError, ValueError):
            prev = None
        if isinstance(prev, dict) and prev.get("command"):
            s["statusLine"] = prev
        else:
            del s["statusLine"]
    if os.path.exists(next_file):
        os.remove(next_file)
    sl_note = "상태 줄 되돌림" if ours else ""
elif ours:
    cur["command"] = sl_cmd   # 노드 경로가 바뀌었을 수 있음. 남겨 둔 원래 상태 줄은 그대로
    sl_note = "상태 줄 도우미"
elif isinstance(cur, dict) and writes_usage(cur):
    sl_note = "상태 줄은 이미 사용량을 적어 그대로 둠"
else:
    if isinstance(cur, dict) and cur.get("command"):
        json.dump(cur, open(next_file, "w"), ensure_ascii=False)
    elif os.path.exists(next_file):
        os.remove(next_file)
    new = {"type": "command", "command": sl_cmd}
    if isinstance(cur, dict) and "padding" in cur:
        new["padding"] = cur["padding"]
    s["statusLine"] = new
    sl_note = "상태 줄 도우미" + ("(원래 상태 줄은 이어서 보임)" if isinstance(cur, dict) and cur.get("command") else "")
json.dump(s, open(path, "w"), ensure_ascii=False, indent=2)
open(path, "a").write("\n")
print(("뺌" if mode == "--remove" else "훅 설정") + f": {', '.join(EVENTS)}" + (f" · {sl_note}" if sl_note else ""))
PYEOF
