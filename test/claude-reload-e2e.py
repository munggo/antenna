#!/usr/bin/env python3
"""업데이트 뒤 다시 켜기(deploy/claude-reload.py)를 진짜 Claude Code 로 시험한다(따로 띄운 tmux 세션 'pireload', Haiku).

  1) 예약 작업(/loop)이 있는 세션: /exit 뒤 '끄면 멈추는 작업이 있다' 창이 뜨면 바로 닫고(Esc) 그대로 둠, 하루 동안 다시 끄지 않음
  2) 예약 작업이 없는 세션: 같은 대화·같은 계정(claude-as.sh)으로 다시 켬
  3) 추가 개인 계정으로 켠 세션: 다시 켜는 명령이 claude-as.sh personal2 (미리 보기만. 그 계정으로 글은 보내지 않음)

상태 파일은 임시 폴더(CLAUDE_RELOAD_DIR)에 두어 실제 업데이트 기록과 섞지 않는다. 2분쯤 걸린다.
실행: python3 test/claude-reload-e2e.py
"""
import json
import os
import subprocess
import sys
import tempfile
import time

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RELOAD = os.path.join(REPO, "deploy", "claude-reload.py")
S = "pireload"
DIR = os.path.join(REPO, ".work", "bgprobe")
AS = os.path.expanduser("~/.claude/pi-remote/claude-as.sh")
ARGS = "--model haiku --permission-mode manual --setting-sources project,local"
STATE = tempfile.mkdtemp(prefix="reload-e2e-")
ok_n = bad_n = 0


def tm(*a):
    return subprocess.run(["tmux", *a], capture_output=True, text=True, timeout=10).stdout


def ok(cond, name):
    global ok_n, bad_n
    print(("통과: " if cond else "실패: ") + name, flush=True)
    if cond:
        ok_n += 1
    else:
        bad_n += 1


def wait(fn, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return fn()


def scr(w):
    return tm("capture-pane", "-p", "-t", f"{S}:{w}")


def pane(w):
    return tm("display", "-p", "-t", f"{S}:{w}", "#{pane_id}").strip()


def proc(w):
    """그 창의 Claude Code 세션 기록(~/.claude/sessions/<pid>.json)"""
    sh = tm("display", "-p", "-t", f"{S}:{w}", "#{pane_pid}").strip()
    for kid in subprocess.run(["pgrep", "-P", sh], capture_output=True, text=True).stdout.split():
        f = os.path.expanduser(f"~/.claude/sessions/{kid}.json")
        if os.path.exists(f):
            try:
                with open(f) as fh:
                    return json.load(fh)
            except ValueError:
                return None
    return None


def idle(w):
    p = proc(w)
    s = scr(w)
    return p if p and p.get("status") == "idle" and "esc to interrupt" not in s and "mode on" in s else None


def settled(w, secs=90):
    """쉼이 4초 이어질 때까지 기다림. 답이 끝난 직후에는 입력창의 다음 말 제안을 만드느라 세션 기록 상태가 잠깐 busy 로 돌아간다"""
    streak, end = 0, time.time() + secs
    while time.time() < end:
        p = idle(w)
        streak = streak + 1 if p else 0
        if streak >= 4:
            return p
        time.sleep(1)
    return None


def reload(w, *extra):
    env = {**os.environ, "CLAUDE_RELOAD_DIR": STATE}
    r = subprocess.run(["/usr/bin/python3", RELOAD, "--once", "--pane", pane(w), "--ignore-version", "--idle", "0", *extra],
                       capture_output=True, text=True, env=env, timeout=120)
    return r.stdout + r.stderr


def launch(w, account):
    tm("send-keys", "-t", f"{S}:{w}", "-l", f"{AS} {account} {ARGS}")
    tm("send-keys", "-t", f"{S}:{w}", "Enter")
    return wait(lambda: proc(w) if "mode on" in scr(w) else None, 40)


def say(w, text):
    tm("send-keys", "-t", f"{S}:{w}", "-l", text)
    time.sleep(0.6)
    tm("send-keys", "-t", f"{S}:{w}", "Enter")


def exits(sid):
    """그 대화 기록에 /exit 가 몇 번 들어갔는지"""
    n = 0
    for root in (os.path.expanduser("~/.claude/projects"),):
        for d in os.listdir(root):
            f = os.path.join(root, d, f"{sid}.jsonl")
            if os.path.exists(f):
                with open(f, encoding="utf8") as fh:
                    n += sum("<command-name>/exit</command-name>" in l for l in fh)
    return n


tm("kill-session", "-t", S)
tm("new-session", "-d", "-s", S, "-x", "160", "-y", "45", "-c", DIR)
for _ in range(3):   # 창 1·2·3
    tm("new-window", "-t", S, "-c", DIR)
time.sleep(2)
try:
    # 1) 예약 작업이 있는 세션
    p1 = launch(1, "personal")
    ok(bool(p1), "1) 개인 계정으로 켬")
    say(1, "/loop 30m reply with the single word tick")
    p1 = wait(lambda: idle(1) if "tick" in scr(1).lower() else None, 90) and settled(1)
    ok(bool(p1), "1) /loop 로 예약 작업을 걸고 쉼")
    out = reload(1)
    ok("끄면 멈추는 작업이 있어 그대로 둠" in out and "scheduled task" in out, "1) 끄기 창을 알아보고 그대로 둠")
    print("     | " + out.strip().replace("\n", "\n     | "), flush=True)
    p1b = proc(1)
    ok(bool(p1b) and p1b["pid"] == p1["pid"], "1) Claude Code 는 그대로(같은 프로세스)")
    ok("Background work is running" not in scr(1), "1) 끄기 창이 닫힘")
    keep = os.path.join(STATE, "reload-keep.json")
    ok(os.path.exists(keep) and p1["sessionId"] in json.load(open(keep)), "1) 그대로 둔 대화를 기록")
    n = exits(p1["sessionId"])
    out2 = reload(1)
    time.sleep(3)
    ok(exits(p1["sessionId"]) == n and proc(1)["pid"] == p1["pid"] and pane(1) not in out2, "1) 다시 확인해도 /exit 를 치지 않음(하루 동안 건너뜀)")

    # 2) 예약 작업이 없는 세션: 같은 대화·같은 계정으로 다시 켬
    p2 = launch(2, "personal")
    say(2, "Reply with exactly one word: pong")
    p2 = wait(lambda: idle(2) if "pong" in scr(2).lower() else None, 90) and settled(2)
    ok(bool(p2), "2) 대화 한 번(pong) 뒤 쉼")
    dry = reload(2, "--dry-run")
    ok(f"{AS} personal --model haiku --permission-mode manual --resume {p2['sessionId']}" in dry, "2) 다시 켜는 명령: 쓰던 계정(claude-as.sh personal)·모델·권한 모드")
    out = reload(2)
    ok("다시 켬" in out, "2) 다시 켬: " + (out.strip().splitlines()[-1][-80:] if out.strip() else "출력 없음"))
    p2b = wait(lambda: idle(2), 60)
    ok(bool(p2b) and p2b["pid"] != p2["pid"] and p2b["sessionId"] == p2["sessionId"], "2) 새 프로세스로 같은 대화가 다시 켜짐")

    # 3) 추가 개인 계정으로 켠 세션(글은 보내지 않고 미리 보기만)
    p3 = launch(3, "personal2")
    ok(bool(p3), "3) 추가 개인 계정으로 켬")
    p3 = settled(3, 40) or p3
    dry = reload(3, "--dry-run")
    ok(f"{AS} personal2 --model haiku --permission-mode manual --resume {p3['sessionId']}" in dry,
       "3) 다시 켜는 명령이 claude-as.sh personal2: " + (dry.strip().splitlines()[-1][-120:] if dry.strip() else "출력 없음"))
finally:
    subprocess.run(["sh", os.path.join(REPO, "claude-remote", "test", "stop-test-feeds.sh"), S], capture_output=True)
    tm("kill-session", "-t", S)
print(f"통과 {ok_n} · 실패 {bad_n}")
sys.exit(1 if bad_n else 0)
