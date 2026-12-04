#!/usr/bin/env python3
"""업데이트 뒤, 옛 버전으로 도는 Claude 세션 가운데 쉬는 것만 같은 대화로 다시 켠다.

새벽 업데이트(claude-auto-update.sh)가 부르고, 낮에는 launchd(com.munggo.claude-reload)가 30분마다 --once 로 부른다
(Claude Code 가 낮에 스스로 받은 업데이트는 'Update installed · /restart to apply' 만 띄우고 그대로 돌기 때문).

Claude Code가 세션마다 남기는 ~/.claude/sessions/<프로세스 번호>.json 을 읽는다.
다시 켜는 조건(모두 맞아야 함):
  1. tmux 창 안에서 도는 대화형 세션
  2. 지금 설치된 버전과 다른 버전으로 도는 중
  3. 상태가 idle 이고 그 뒤로 --idle 초가 지남(기본 10분)
  4. 입력창이 비어 있음(쓰다 만 글이 있으면 건드리지 않음)
  5. 그냥 끄면 안 되는 것이 없음: 뒤에서 도는 작업(실행 중인 명령, 모드 줄의 '· 1 shell' 같은 표시, 그 아래 하위 에이전트 목록)과
     보내지 않은 피드백 초안('· 1 feedback draft'. /exit 가 보낼지 버릴지 묻는 화면에서 멈춘다)
방법: 그 창에 /exit → 셸로 돌아오면 `cd <폴더> && claude-as.sh <계정> --resume <대화 번호>` 입력.
계정은 그 세션이 쓰던 것 그대로(claude-as.sh 가 넣은 PI_CLAUDE_ACCOUNT 등). 예전에는 셸의 claude 함수를 거쳐 폴더 기준 계정으로
켜는 바람에, 탭에서 따로 고른 계정(추가 개인)이 개인으로 바뀌고 연결부가 다시 계정을 바꾸며 대화가 인수인계로 넘어갔다(2026-12-02).
예약 작업(/loop·CronCreate)은 화면에 보이지 않아 /exit 뒤 '끄면 멈추는 작업이 있다' 창으로만 드러난다. 그 창이 뜨면 바로
'그대로 있기'(Esc)로 닫고 그 대화는 하루 동안 다시 끄지 않는다(그 창을 남겨 두었더니 폰 카드로 가서 '뒤로 옮기고 끄기'가 골라져
탭이 셸에 남았다, 2026-12-02).
"""
import argparse
import fcntl
import glob
import json
import os
import re
import shlex
import socket
import subprocess
import time
from datetime import datetime

SESSIONS = os.path.expanduser("~/.claude/sessions")
CLAUDE = os.path.expanduser("~/.local/bin/claude")
SHELLS = {"zsh", "-zsh", "bash", "-bash", "sh", "fish"}
KEEP_FLAGS = {"--model", "--permission-mode", "--add-dir"}  # 값을 받는 옵션 중 다시 켤 때 이어 줄 것
KEEP_SWITCHES = {"--dangerously-skip-permissions"}
ESC = re.compile(r"\x1b\[[0-9;]*m")
# 화면 맨 아랫줄의 표시('· 1 shell', '· 2 agents', '· 1 feedback draft' …). 이런 것이 있으면 /exit 로 그냥 끝나지 않는다:
# 뒤 작업은 끊기고, 보내지 않은 피드백 초안이 있으면 '보낼지 버릴지' 묻는 화면에서 멈춘다(2026-11-13 낮에 실제로 한 세션이 멈췄음).
# 모르는 항목도 건드리지 않는다(안전한 쪽)
BACKGROUND = re.compile(r"·\s*(\d+\s+[A-Za-z]+(?:\s+drafts?)?)")
# 입력창 아래의 모드 줄, 그리고 그 아래에 붙는 하위 에이전트 목록의 줄('⏺ main', '◯ general-purpose  설명 … 4s', '↓ 3 more').
# 2.1.32x 부터 하위 에이전트는 모드 줄에 수를 적지 않고 이 목록으로만 보인다(연결부 claude-feed.mjs 의 agentPanel 과 같은 규칙)
MODE_LINE = re.compile(r"⏸ manual mode on|⏵⏵ accept edits on|⏸ plan mode on|⏵⏵ auto mode on|bypass permissions on|\? for shortcuts")
PANEL_ITEM = re.compile(r"^\s*[⏺◯○●◉]\s+(\S+)")
PANEL_MORE = re.compile(r"^\s*([↓↑])\s*(\d+)\s+more\b")
STATE_DIR = os.environ.get("CLAUDE_RELOAD_DIR") or os.path.expanduser("~/.cache/claude-auto-update")   # 시험할 때 바꿈
LOCK = os.path.join(STATE_DIR, "reload.lock")
KEEP = os.path.join(STATE_DIR, "reload-keep.json")  # 끄기 창 때문에 그대로 둔 대화: {대화 번호: 그때(초)}
KEEP_SECS = 24 * 3600
AS = os.path.expanduser("~/.claude/pi-remote/claude-as.sh")


def log(msg):
    print(f"{datetime.now():%F %T} {msg}", flush=True)


def run(*args):
    return subprocess.run(args, capture_output=True, text=True)


def installed_version():
    m = re.search(r"\d+\.\d+\.\d+", run(CLAUDE, "--version").stdout)
    return m.group(0) if m else None


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def tty_of(pid):
    return "/dev/" + run("ps", "-o", "tty=", "-p", str(pid)).stdout.strip()


def pane_info(pane):
    """(패널 tty, 지금 앞에서 도는 명령) — 패널이 없으면 None"""
    r = run("tmux", "display", "-p", "-t", pane, "#{pane_tty}\t#{pane_current_command}")
    if r.returncode != 0 or "\t" not in r.stdout:
        return None
    return tuple(r.stdout.rstrip("\n").split("\t", 1))


def input_empty(pane):
    """가로줄 바로 아래 마지막 ❯ 줄이 비었거나 흐린 안내 문구뿐이면 빈 입력창"""
    lines = run("tmux", "capture-pane", "-p", "-e", "-t", pane).stdout.splitlines()
    plain = [ESC.sub("", l) for l in lines]
    for i in range(len(lines) - 1, 0, -1):
        if plain[i].startswith("❯") and plain[i - 1].strip().startswith("─"):
            rest = lines[i].split("❯", 1)[1].lstrip("\xa0 ")
            return rest.startswith("\x1b[2m") or ESC.sub("", rest).strip() == ""
    return False  # 입력창을 못 찾으면 건드리지 않음


def screen_background(lines):
    """화면(빈 줄을 뺀 줄들)에 보이는 '그냥 끄면 안 되는 것'의 표시(없으면 None).

    맨 아래 두 줄(상태 줄·모드 줄)의 '· 1 shell', '· 1 feedback draft' 같은 것. 모드 줄 아래에 하위 에이전트 목록이 붙어 있으면
    그 목록을 떼고 본다(목록에 밀려 모드 줄이 맨 아래 두 줄 밖으로 나가면 도는 셸·초안을 놓쳤다, 2026-11-17).
    목록의 하위 에이전트도 끄면 같이 끝나므로 '2 agents' 로 알린다('main' 은 그 대화 자신, 위로 접힌 것은 세지 않음)
    """
    end, agents = len(lines), 0
    while end > 0:
        more, item = PANEL_MORE.match(lines[end - 1]), PANEL_ITEM.match(lines[end - 1])
        if more:
            agents += int(more.group(2)) if more.group(1) == "↓" else 0
        elif item:
            agents += item.group(1) != "main"
        else:
            break
        end -= 1
    if end == len(lines) or end == 0 or not MODE_LINE.search(lines[end - 1]):
        end, agents = len(lines), 0  # 모드 줄 바로 아래가 아니면 목록이 아님
    for line in lines[max(0, end - 2):end]:
        m = BACKGROUND.search(line)
        if m:
            return m.group(1)
    return f"{agents} agent{'s' if agents > 1 else ''}" if agents else None


def background_work(pid, pane):
    """그냥 끄면 안 되는 것(뒤에서 도는 작업, 보내지 않은 초안)이 있으면 무엇인지(없으면 None)"""
    # 실행 중인 명령: Claude Code 가 명령을 돌릴 때 띄우는 셸은 shell-snapshots 파일을 읽어 들인다
    for kid in run("pgrep", "-P", str(pid)).stdout.split():
        if "shell-snapshots/" in run("ps", "-o", "command=", "-p", kid).stdout:
            return "명령 실행 중"
    # 화면 표시: 하위 에이전트처럼 프로세스로 드러나지 않는 것
    shown = screen_background([ESC.sub("", l) for l in run("tmux", "capture-pane", "-p", "-t", pane).stdout.splitlines() if l.strip()])
    return f"화면 표시 '{shown}'" if shown else None


def exit_dialog(lines):
    """/exit 뒤에 뜬 '끄면 멈추는 작업이 있다' 창(Background work is running)이면 작업 줄 목록, 아니면 None.

    예약 작업은 모드 줄에 표시가 없어 끄기 전에는 알 수 없다. 창 모양(2.1.33x):
      Background work is running / The following will stop when you exit: / 작업 줄들 / ❯ 1. Exit and stop tasks / 2. Move … / 3. Stay
    좁은 폭에서는 작업 줄이 두 칸 표처럼 접혀 여러 줄이 되는데, 기록용이라 줄을 그대로 이어 붙인다
    """
    plain = [l.strip() for l in lines]
    try:
        top = max(i for i, l in enumerate(plain) if l == "Background work is running")
    except ValueError:
        return None
    first = next((i for i in range(top + 1, len(plain)) if re.match(r"^(?:❯\s*)?\d+\.\s", plain[i])), None)
    if first is None or not re.match(r"^(?:❯\s*)?1\.\s+Exit and stop", plain[first]):
        return None
    head = next((i for i in range(top + 1, first) if "will stop when you exit" in plain[i]), top)
    return [re.sub(r"\s{2,}", " ", l) for l in plain[head + 1:first] if l]


def proc_account(env_text):
    """Claude Code 프로세스의 환경(ps eww 의 명령 줄) → 계정. 연결부 claude-account.mjs 의 procAccount 와 같은 규칙"""
    token = re.search(r"(^|\s)CLAUDE_CODE_OAUTH_TOKEN=\S", env_text)
    own_dir = re.search(r"(^|\s)CLAUDE_CONFIG_DIR=\S", env_text)
    if not token and not own_dir:
        return "personal"
    m = re.search(r"(?:^|\s)PI_CLAUDE_ACCOUNT=(personal2|work)(?=\s|$)", env_text)
    if m:
        return m.group(1)
    return "work" if token else "personal"


def resume_command(pid, cwd, session_id):
    """원래 실행 옵션 중 모델·권한 관련만 이어서, 쓰던 계정으로 같은 대화를 여는 명령"""
    args = run("ps", "-o", "command=", "-p", str(pid)).stdout.split()[1:]
    keep = []
    for i, a in enumerate(args):
        if a in KEEP_SWITCHES:
            keep.append(a)
        elif a in KEEP_FLAGS and i + 1 < len(args):
            keep += [a, args[i + 1]]
    launch = ["claude"]
    if os.access(AS, os.X_OK):
        launch = [AS, proc_account(run("ps", "eww", "-o", "command=", "-p", str(pid)).stdout)]
    return " ".join(["cd", shlex.quote(cwd), "&&", *map(shlex.quote, launch), *map(shlex.quote, keep), "--resume", session_id])


def kept(session_id, now=None):
    """끄기 창 때문에 그대로 둔 지 하루가 안 된 대화인지"""
    try:
        with open(KEEP) as fh:
            at = json.load(fh).get(session_id)
    except (OSError, ValueError):
        return False
    return bool(at) and (now or time.time()) - at < KEEP_SECS


def keep_session(session_id):
    try:
        with open(KEEP) as fh:
            d = json.load(fh)
    except (OSError, ValueError):
        d = {}
    now = time.time()
    d = {k: v for k, v in d.items() if now - v < KEEP_SECS}
    d[session_id] = now
    with open(KEEP, "w") as fh:
        json.dump(d, fh)


def screen_lines(pane):
    return run("tmux", "capture-pane", "-p", "-t", pane).stdout.splitlines()


def send(pane, text):
    run("tmux", "send-keys", "-t", pane, "-l", text)
    time.sleep(0.5)
    run("tmux", "send-keys", "-t", pane, "Enter")


def tell_phone(pane, title, body):
    """폰 알림(브리지 알림 소켓). 브리지가 없으면 그냥 넘어감"""
    r = run("tmux", "display", "-p", "-t", pane, "#{session_name}:::#{window_index}")
    if r.returncode != 0 or ":::" not in r.stdout:
        return
    session, index = r.stdout.strip().split(":::")
    path = os.path.expanduser(f"~/.cache/pi-remote/notify-{session}.sock")
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            s.settimeout(2)
            s.connect(path)
            s.sendall((json.dumps({"kind": "prompt", "title": title, "body": body, "window": int(index)}, ensure_ascii=False) + "\n").encode())
    except (OSError, ValueError):
        pass


def reload(d, pane, dry):
    pid, cwd, sid = d["pid"], d["cwd"], d["sessionId"]
    cmd = resume_command(pid, cwd, sid)
    if dry:
        log(f"[미리 보기] 다시 켤 창 {pane}: {cmd}")
        return True
    send(pane, "/exit")
    for _ in range(120):  # 최대 30초 기다림
        info = pane_info(pane)
        if not alive(pid) and info and info[1] in SHELLS:
            break
        tasks = exit_dialog(screen_lines(pane))
        if tasks is not None:
            # 끄면 멈추는 작업(예약 작업 등)이 있다는 창: 바로 '그대로 있기'(Esc). 연결부는 같은 창을 3초쯤 두 번 봐야 폰 카드로
            # 보내므로 그 전에 닫힌다. '멈추고 끄기'는 예약 작업을 지우고, '뒤로 옮기고 끄기'는 탭을 셸에 남긴다
            run("tmux", "send-keys", "-t", pane, "Escape")
            for _ in range(20):
                time.sleep(0.25)
                if exit_dialog(screen_lines(pane)) is None:
                    break
            else:
                log(f"창 {pane}: 끄면 멈추는 작업이 있다는 창을 닫지 못함(프로세스 {pid})")
                tell_phone(pane, "Claude Code 다시 켜기가 멈췄어요", f"{os.path.basename(cwd)} 탭이 끝내기 전 확인 화면에서 기다리고 있어요")
                return False
            keep_session(sid)
            log(f"창 {pane}: 끄면 멈추는 작업이 있어 그대로 둠(하루 동안 다시 끄지 않음): {' / '.join(tasks) or '목록 없음'}")
            return True
        time.sleep(0.25)
    else:
        # 종료를 되묻는 화면 등에서 멈춘 것: 그 화면에 무엇을 누를지는 사람이 정해야 하므로 더 건드리지 않고 폰에 알린다
        log(f"창 {pane}: 30초 안에 셸로 돌아오지 않아 멈춤(프로세스 {pid})")
        tell_phone(pane, "Claude Code 다시 켜기가 멈췄어요", f"{os.path.basename(cwd)} 탭이 끝내기 전 확인 화면에서 기다리고 있어요")
        return False
    time.sleep(1)
    send(pane, cmd)
    log(f"창 {pane}: 다시 켬 → {cmd}")
    return True


def check(a, target):
    """한 번 둘러보고 아직 기다릴 세션 수를 돌려준다"""
    waiting = 0
    for f in sorted(glob.glob(os.path.join(SESSIONS, "*.json"))):
        try:
            with open(f) as fh:
                d = json.load(fh)
        except (OSError, ValueError):
            continue
        pid = d.get("pid")
        pane = (d.get("tmux") or "").rpartition(".")[2]
        if not pid or not alive(pid) or d.get("kind") != "interactive" or not pane.startswith("%"):
            continue
        if a.pane and pane != a.pane:
            continue
        name = f"창 {pane}({d.get('cwd')})"
        if d.get("version") == target and not a.ignore_version:
            continue
        if kept(d.get("sessionId")):
            continue  # 끄기 창 때문에 그대로 둔 대화(그때 기록을 남김)
        info = pane_info(pane)
        if not info or info[0] != tty_of(pid):
            log(f"{name}: tmux 창과 프로세스가 맞지 않아 건너뜀")
            continue
        since = time.time() - (d.get("statusUpdatedAt") or d.get("updatedAt") or 0) / 1000
        if d.get("status") != "idle" or since < a.idle:
            log(f"{name}: 기다림(상태 {d.get('status')}, {int(since // 60)}분째)")
            waiting += 1
        elif not input_empty(pane):
            log(f"{name}: 기다림(입력창에 쓰다 만 글 있음)")
            waiting += 1
        else:
            bg = background_work(pid, pane)
            if bg:
                log(f"{name}: 기다림(그냥 끄면 안 됨: {bg})")
                waiting += 1
            elif not reload(d, pane, a.dry_run):
                waiting += 1
    return waiting


def main():
    p = argparse.ArgumentParser(description="옛 버전으로 도는 쉬는 Claude 세션을 같은 대화로 다시 켠다")
    p.add_argument("--idle", type=int, default=600, help="쉰 지 이 초가 지나야 다시 켬(기본 600)")
    p.add_argument("--every", type=int, default=600, help="기다릴 세션이 있으면 이 초마다 다시 확인(기본 600)")
    p.add_argument("--until", default="09:00", help="이 시각까지만 다시 확인(기본 09:00)")
    p.add_argument("--once", action="store_true", help="한 번만 확인")
    p.add_argument("--dry-run", action="store_true", help="무엇을 할지 기록만 남김")
    p.add_argument("--quiet", action="store_true", help="시작·끝 줄을 남기지 않음(낮에 30분마다 부를 때)")
    p.add_argument("--pane", help="시험용: 이 tmux 패널(%%번호)만 다룸")
    p.add_argument("--ignore-version", action="store_true", help="시험용: 버전이 같아도 대상으로 봄")
    a = p.parse_args()

    # 한 번에 하나만: 새벽 확인이 기다리며 도는 동안 낮 확인이 같은 세션을 함께 건드리지 않게
    os.makedirs(STATE_DIR, exist_ok=True)
    lock = open(LOCK, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        if not a.quiet:
            log("다른 확인이 도는 중이라 건너뜀")
        return
    target = installed_version()
    if not target:
        log("설치된 claude 버전을 읽지 못해 멈춤")
        return
    hh, mm = map(int, a.until.split(":"))
    end = datetime.now().replace(hour=hh, minute=mm, second=0, microsecond=0)
    if not a.quiet:
        log(f"세션 확인 시작(설치된 버전 {target})")
    while True:
        waiting = check(a, target)
        if a.once or waiting == 0 or datetime.now() >= end:
            break
        time.sleep(a.every)
    if not a.quiet:
        log(f"세션 확인 끝(남은 세션 {waiting}개)")


if __name__ == "__main__":
    main()
