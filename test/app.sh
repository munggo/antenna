#!/bin/sh
# 앱 화면 시험(시뮬레이터): 모델이 필요 없는 것들을 환경 준비부터 정리까지 한 번에 돌린다(빌드 포함 10분쯤).
#   LL 첫 화면에서 QR 링크로 연결 · PP 맥 주소와 확인 창 · QQ 관리자 권한 창(채팅 모양·버튼 카드·가려진 입력란)·로그인 비밀번호 창(채팅 모양, 바로 가려진 칸, '암호' 안내) ·
#   RR 한 번 쓰는 코드로 짝짓고 암호화 연결로 붙기 · SS 서랍의 백그라운드 칸(끝난 것 모두 닫기, 뒤에서 도는 작업 목록·종료) ·
#   TT 사진 보관함에서 두 장 고르기(입력창 칸·그림·맥에 올리기, 걸린 시간은 기록에 '[TT]') · B 붙인 사진을 x 로 빼기 ·
#   UU 맥북 배터리('연결됨' 옆 잔량, 충전기·낮음, 배터리 없는 맥) ·
#   VV Claude Code 탭의 대화 글(도구 앞의 진행 설명이 보이는지, 물결표 범위가 취소선이 되지 않는지, 답변 복사에는 답만) ·
#   WW 단축어 동작 '맥의 AI 에게 일 시키기'(맥이 그 폴더에서 새 백그라운드 탭을 열고, 서랍에 '단축어로 시킴'으로 보이는지) ·
#   XX Claude Code 탭의 컨텍스트 사용량(위쪽 고리의 사용률, 누르면 사용 중 토큰·자동 압축 지점, '지금 압축하기'가 맥에 /compact 로 가는지,
#      맥이 압축하는 동안 '대화를 압축하는 중'이 보이고 끝나면 요약 줄·고리 '–') ·
#   YY 긴 것 접기(화면 두 장을 넘는 답·내 메시지, 12줄을 넘는 '!' 명령 출력, 긴 코드 블록: '더 보기'·'접기', 접은 뒤의 자리,
#      쓰는 중에 길어진 답은 접지 않는지, 접힌 코드도 복사는 전체인지, 접힌 답의 보이는 링크는 열리고 잘린 링크는 안 눌리는지.
#      대화는 test/fake-feed.mjs 가 줌) ·
#   ZZ 새 탭에서 켤 도구 고르기(서랍의 + 를 누르면 Claude Code·pi·Codex·Gemini CLI, 고르면 보던 탭의 폴더에서 새 탭) ·
#   AAA 서랍의 이번 주 사용량 카드(계정마다 막대 한 줄, 모델별 주간 한도가 있으면 막대 아래 'Fable 74%'.
#       없으면 막대만. 여럿이면 가장 많이 쓴 것. 사용량 화면의 모델별 막대. 회사 계정의 Fable 값과, 한도에 걸렸다 풀린 것.
#       색과 모양은 /tmp/usage-rings-*.png 로 봄) ·
#   AAB '작업 중' 줄의 점 세 개가 그 줄 안에서 깜빡이기만 하는지(작업 중인 탭을 열 때, 열어 둔 채 작업이 시작될 때,
#       긴 답을 펼친 뒤. 화면 사진을 여러 장 찍어 점이 줄 밖에 찍히는지 봄. '작업 중'은 /tmp/ptest/fold-busy 로 만듦) ·
#   AAC Claude Code 탭의 계정 칩(지금 계정, 고르면 확인 창 → 맥에 set-account, '개인→회사' 진행 표시 → 회사·고정 표시,
#       취소하면 보내지 않음, pi 탭에는 칩 없음. 맥 쪽은 test/fake-feed.mjs --account 가 흉내) ·
#   AAD 답 속 맥의 그림 경로(코드 글자로 쓴 경로가 링크로 보이고, 누르면 시험 브리지가 그 그림을 줘 전체 화면에 뜸, 없는 그림은 까닭.
#       대화는 test/fake-feed.mjs --image 가 줌) ·
#   AAE 탭마다 저장해 둔 대화(긴 대화는 최근 것부터 그리고 '이전 대화 더 보기', 맥이 늦게 줘도 저장해 둔 대화가 바로 보이고 '받는 중' 표시,
#       다른 탭을 보는 사이 끝난 탭은 미리 받아 둠. 대화는 test/fake-feed.mjs --tabcache 가 줌) ·
#   AAF 답 글 고르기(꾹 눌러 고른 영역을 아래 문단까지 넓혀 복사하면 사이의 목록까지 복사되는지, 답 글을 눌러도 키보드가 내려가는지.
#       대화는 test/fake-feed.mjs --image 가 줌) ·
#   AAG 글자 크기(메뉴 › 글자 크기: '아주 작게'·'크게'로 답 제목 높이가 바뀌고, 다시 켜도 그대로, '기본'으로 원래 크기.
#       대화는 test/fake-feed.mjs --image 가 줌) ·
#   AAH 맥 화면(메뉴 › 맥 화면: 장면이 보이고, 탭하면 그 위치로 클릭·특수 키·입력한 글이 맥 쪽에 가고, 닫으면 도우미가 끝남.
#       가짜 도우미 test/fake-screen-helper.mjs 를 씀: 맥 화면을 찍거나 클릭하지 않음) ·
#   AAI 음성 입력(마이크를 누르면 맥이 받아쓰기를 미리 띄우고, 녹음 중 줄 ✕·시간·■·↑, ■ 는 받아쓴 글을 입력창에 채우기만, ↑ 는 받아쓰자마자 보냄,
#       말소리가 없거나 오류면 알림, ✕ 는 맥에 보내지 않음. 녹음은 앱의 가짜 마이크(PI_REMOTE_FAKE_MIC), 받아쓰기는 test/fake-stt.mjs) ·
#   AAJ 비서 탭(길게 눌러 '비서로 정하기' → 서랍 맨 위 고정, 새로 켜면 그 탭부터, 단축어 '비서에게 말하기'의 말이 그 탭에 들어감, '비서에서 빼기') ·
#   AAK 영상 첨부(사진 보관함에서 영상 → 칸에 ▶·길이·진행률, 줄여 올리고 소리 받아쓰기, 말풍선 영상 칸, 맥에 가는 영상 묶음 글·줄인 영상 크기) ·
#   AAQ 파일 첨부(+ › 파일 첨부로 파일 앱 고르기 창, 시험 파일이 이름 붙은 칩으로 조각 올리기, 맥에 가는 '"경로" 본문'·맥에 저장된 이름·내용) ·
#   AAR 로그인이 풀린 탭(가짜 Claude Code 의 로그인 만료 오류 → 대화·터미널 보기 모두 카드, '다시 로그인'이면 /login 으로 뜬 로그인 창도 카드, 1번 → 코드 칸 카드 → 입력창의 코드가 맥 칸에) ·
#   AAP 맡긴 일 결과 카드(연결부가 넣은 결과가 내 말풍선 대신 화면 폭 카드로, 끝남·멈춤, 접힌 글은 꾸밈 기호 없이, 눌러 펼침, '결과함에서 보기'로 그 결과가 펼쳐짐. 가짜 피드 --delegated) ·
#   AAO 대기 글 취소(작업 중인 Claude Code 탭의 대기 말풍선 옆 작은 '취소', 누르면 그 말풍선만 사라지고 맥에 unqueue. 가짜 피드 --queue) ·
#   AAN 맡긴 일 결과함(서랍 칸의 '결과함 · 새 결과 1', 누르면 결과만 모인 창, 펼치면 본 것으로, 알림을 누른 것처럼 열면 그 결과가 펼쳐짐) ·
#   AAM 맥에 비밀번호 창·권한 창이 뜨면 입력창 위 카드(가짜 창 목록 파일, '맥 화면에서 넣기'로 가려진 입력칸과 함께 맥 화면, 닫히면 카드도 내려감) ·
#   AAL 셸 탭이 비밀번호·예/아니오를 물으면 입력창 위 카드(가려진 칸으로 보낸 글·'예'가 맥 쪽 셸에 그대로 닿는지, 끝나면 카드가 사라지는지)
# 쓰기: sh test/app.sh [시험 이름 일부…]   예) sh test/app.sh QQ     (sh test.sh --app 으로도 부름)
# 하는 일: 시험용 tmux 세션과 시험 브리지(이 맥 안에서만 닿는 127.0.0.1)를 띄우고, 시뮬레이터를 켜서 시험한 뒤 모두 치운다.
#          쓰는 tmux 세션(antenna)·쓰는 브리지·켜져 있는 다른 시뮬레이터는 건드리지 않는다.
# 시뮬레이터: ANTENNA_SIM=<기기 번호> 로 정하거나, 꺼져 있는 iPhone 가운데 하나를 고른다
# 작성: 서문교
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
S=antennaapp                 # 시험 세션(창 0 은 셸)
B=antennaapp-bridge          # 시험 브리지를 띄우는 세션
PORT="${ANTENNA_TEST_PORT:-8799}"
W=/tmp/ptest                 # 화면 시험이 읽는 준비 파일 자리(ios/PiRemoteUITests 에 적혀 있음)
D=/tmp/antenna-app-test      # 이 스크립트의 임시 폴더
ID=com.munggo.piremote

# node 22 이상(브리지 모듈이 그 판으로 깔려 있음)
NODE="${NODE:-}"
if [ -z "$NODE" ]; then
  for n in "$(command -v node 2>/dev/null)" $(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -r); do
    [ -n "$n" ] && "$n" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null && { NODE=$n; break; }
  done
fi
[ -n "$NODE" ] || { echo "node 22 이상을 찾지 못했어요" >&2; exit 2; }
command -v tmux >/dev/null && command -v xcodebuild >/dev/null && command -v xcodegen >/dev/null || { echo "tmux·Xcode·xcodegen 이 필요해요" >&2; exit 2; }
nc -z 127.0.0.1 "$PORT" >/dev/null 2>&1 && { echo "포트 $PORT 를 이미 쓰고 있어요(ANTENNA_TEST_PORT 로 바꿀 수 있음)" >&2; exit 2; }

SIM="${ANTENNA_SIM:-$(xcrun simctl list devices available | grep -E '^ +iPhone .*\(Shutdown\)' | grep -oE '[0-9A-F]{8}-[0-9A-F-]{27}' | head -1)}"
[ -n "$SIM" ] || { echo "쓸 시뮬레이터가 없어요(꺼져 있는 iPhone 시뮬레이터가 필요. ANTENNA_SIM 으로 정할 수 있음)" >&2; exit 2; }
WAS_BOOTED=$(xcrun simctl list devices | grep "$SIM" | grep -c Booted)

cleanup() {
  for w in $(tmux list-windows -t "=$S" -F '#{window_index} #{window_name}' 2>/dev/null | grep '🔐' | cut -d' ' -f1); do tmux kill-window -t "$S:$w" 2>/dev/null; done
  sh "$REPO/claude-remote/test/stop-test-feeds.sh" "$S"   # SS 의 가짜 Claude Code 칸에 붙인 연결부
  [ -f "$D/fake/shell.pid" ] && kill -9 -"$(cat "$D/fake/shell.pid")" 2>/dev/null   # 그 가짜가 뒤에서 돌린 셸(시험이 못 껐을 때)
  [ -f "$D/fold.pid" ] && kill "$(cat "$D/fold.pid")" 2>/dev/null                    # YY 의 가짜 대화 피드(끝나며 제 소켓을 지움)
  [ -f "$D/fold.sock" ] && rm -f "$(cat "$D/fold.sock")"
  [ -f "$D/acct.pid" ] && kill "$(cat "$D/acct.pid")" 2>/dev/null                    # AAC 의 계정 시험 가짜 피드
  [ -f "$D/acct.sock" ] && rm -f "$(cat "$D/acct.sock")"
  [ -f "$D/dcard.pid" ] && kill "$(cat "$D/dcard.pid")" 2>/dev/null                  # AAP 의 결과 카드 시험 가짜 피드
  [ -f "$D/dcard.sock" ] && rm -f "$(cat "$D/dcard.sock")"
  rm -f "$W/dcard-win"
  [ -f "$D/queue.pid" ] && kill "$(cat "$D/queue.pid")" 2>/dev/null                  # AAO 의 대기 글 취소 시험 가짜 피드
  [ -f "$D/queue.sock" ] && rm -f "$(cat "$D/queue.sock")"
  rm -f "$W/queue-win" "$W/unqueue-cmds"
  [ -f "$D/img.pid" ] && kill "$(cat "$D/img.pid")" 2>/dev/null                      # AAD 의 그림 시험 가짜 피드
  [ -f "$D/img.sock" ] && rm -f "$(cat "$D/img.sock")"
  rm -f "$W/img-win" "$W/맥 그림 01.png"
  rm -f "$W/voice-win" "$W/voice-win2" "$W/voice-pane" "$W/voice-started" "$W/voice-reqs" "$W/voice-sent" "$W/voice-sent2" "$W/cache1-sent" "$W/cache2-sent" "$W/voice-go"   # AAI
  for k in 1 2; do                                                                    # AAE 의 탭 저장 시험 가짜 피드
    [ -f "$D/cache$k.pid" ] && kill "$(cat "$D/cache$k.pid")" 2>/dev/null
    [ -f "$D/cache$k.sock" ] && rm -f "$(cat "$D/cache$k.sock")"
  done
  rm -f "$W/cache-wins" "$W/cache1-slow" "$W/cache1-add" "$W/cache2-slow" "$W/cache2-add"
  [ -f "$D/pb.pid" ] && kill "$(cat "$D/pb.pid")" 2>/dev/null                        # 복사한 글을 떠 주는 도우미
  tmux kill-session -t "=$B" 2>/dev/null
  tmux kill-session -t "=$S" 2>/dev/null
  xcrun simctl terminate "$SIM" "$ID" >/dev/null 2>&1
  xcrun simctl uninstall "$SIM" "$ID" >/dev/null 2>&1   # 시험이 깐 앱은 남기지 않는다
  [ "$WAS_BOOTED" = 0 ] && xcrun simctl shutdown "$SIM" 2>/dev/null
  rm -rf "$D" "$W/secret-win" "$W/secret-win2" "$W/secret-cancel-flag" "$W/secret-got" "$W/password-win" "$W/password-got" "$W/pair-hosts-ok" "$W/pair-code-link" "$W/bg-wins" "$W/battery" "$W/shortcut-ok" "$W/assistant-win" "$W/assistant-said" "$W/video-ok" \
    "$W/fold-win" "$W/fold-arrive" "$W/fold-link" "$W/fold-grow" "$W/fold-busy" "$W/acct-win" "$W/acct-cmds" "$W/pb-ask" "$W/pb-out" "$W/pb-out.tmp" "$W/usage.json" "$W/accounts.json" \
    "$W/secret-win3" "$W/secret-win4" "$W/secret-ran3" "$W/secret-ran4" "$W"/fakesudo1 "$W"/fakesudo2 "$W"/fakesudo3 "$W"/fakesudo4
  rm -f "$HOME/.cache/pi-remote/notify-$S.sock"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "준비: 시험 세션·시험 브리지(127.0.0.1:$PORT)·시뮬레이터($SIM)"
cleanup
mkdir -p "$D/sessions" "$D/usage" "$W"
TOKEN=$(openssl rand -hex 32)
tmux new-session -d -s "$S" -x 120 -y 40 -c /tmp || exit 1
# 깜빡이지 않는 커서: 터미널 커서의 깜빡임(끝없는 애니메이션) 때문에 화면 시험이 동작마다 1분씩 기다리는 것을 막음
tmux set-option -w -t "$S:0" cursor-style block
touch "$D/locked"
# 시험 브리지: 기록·알림·사용량이 쓰는 것과 섞이지 않게 모두 임시 폴더로, 알림은 보내지 않고 기록만
# 설정 폴더도 임시로(PI_REMOTE_ENV): 짝지은 기기·인증서가 쓰는 설정(~/.config/pi-remote)과 섞이지 않게
mkdir -p "$D/conf"
: > "$D/conf/env"
# UU: 맥북 배터리는 이 파일의 글을 pmset 출력으로 읽게 한다(1초마다). 화면 시험이 글을 바꿔 가며 '연결됨' 옆 표시를 본다
printf "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t94%%; discharging; 1:00 remaining present: true\n" > "$W/battery"
# WW: 단축어 동작이 여는 새 탭에서는 진짜 Claude Code·pi 대신 바로 끝나는 명령을 켠다(PI_BG_*_CMD, 모델을 부르지 않음)
# ZZ: 앱에서 여는 새 탭도 진짜 도구를 켜지 않고, 무엇을 켜려 했는지만 그 탭의 셸에 찍는다(PI_NEW_TAB_PREFIX)
# AAA: 사용량은 Anthropic 에 묻지 않고 두 파일에서 읽는다(PI_REMOTE_FAKE_USAGE_FILE: 사용량 조회 응답, PI_ACCOUNTS_CACHE: 회사 계정 값).
#      처음 값은 개인 43%·Fable 74%, 회사 6%. 화면 시험이 값을 바꿔 가며 서랍의 고리를 본다
"$NODE" -e 'const fs = require("fs"); const now = Date.now(); const lim = (percent, model) => ({ kind: model ? "weekly_scoped" : "weekly_all", group: "weekly", percent, severity: "normal", resets_at: new Date(now + 5 * 86400e3).toISOString(), scope: model ? { model: { display_name: model } } : null });
fs.writeFileSync(process.argv[1], JSON.stringify({ limits: [lim(43), lim(74, "Fable")] }));
fs.writeFileSync(process.argv[2], JSON.stringify({ "anthropic-work": { "7d": { util: 0.06, reset: Math.floor(now / 1000) + 3 * 86400, at: now } } }));' "$W/usage.json" "$W/accounts.json"
# AAN: 맡긴 일 결과함. 브리지가 켤 때 읽는 결과 둘(안 본 '단어 정리', 본 것·멈춘 '빌드 고치기')
"$NODE" -e 'const now = Date.now(); require("fs").writeFileSync(process.argv[1], JSON.stringify({ items: [
  { id: "d0read", at: now - 7200e3, name: "빌드 고치기", window: 59, ok: false, by: "phone", from: null, fromName: "", durationSec: 95, text: "오류로 멈췄어요: 서명 키가 없어요", read: true },
  { id: "d1new", at: now - 600e3, name: "단어 정리", window: 58, ok: true, by: "ai", from: 0, fromName: "비서", durationSec: 754, text: "## 정리 결과\n- 첫째 줄: 3,144개 확인\n- 둘째 줄: 59개 어긋남", read: false }] }));' "$W/delegated.json"
# AAH: 맥 화면은 진짜 도우미 대신 가짜 도우미(test/fake-screen-helper.mjs)를 띄운다: 정해 둔 그림을 보내고 받은 명령을 $W/screen.log 에 적음
sips -s format jpeg -z 520 800 "$REPO/ios/PiRemote/Assets.xcassets/AppIcon.appiconset/icon.png" --out "$W/screen.jpg" >/dev/null 2>&1
: > "$W/screen.log"
printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE" "$REPO/test/fake-screen-helper.mjs" > "$D/fake-screen.sh"
chmod +x "$D/fake-screen.sh"
# AAI: 받아쓰기는 진짜 Whisper 대신 가짜(test/fake-stt.mjs)가 정해 둔 답을 순서대로 준다(모델을 띄우지 않음)
printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE" "$REPO/test/fake-stt.mjs" > "$D/fake-stt.sh"
chmod +x "$D/fake-stt.sh"
tmux new-session -d -s "$B" -c "$REPO/server" "env PI_REMOTE_SCREEN=1 PI_REMOTE_SCREEN_HELPER=$D/fake-screen.sh FAKE_SCREEN_JPEG=$W/screen.jpg FAKE_SCREEN_LOG=$W/screen.log PI_REMOTE_STT_CMD=$D/fake-stt.sh PI_REMOTE_ENV=$D/conf/env PI_REMOTE_TOKEN=$TOKEN HOST=127.0.0.1 PORT=$PORT PI_TMUX_SESSION=$S PI_REMOTE_SESSION_DIR=$D/sessions PI_REMOTE_PUSH_FILE=$D/push.json PI_REMOTE_PUSH_DRYRUN=1 PI_REMOTE_FAKE_LOCKED_FILE=$D/locked PI_REMOTE_FAKE_BATTERY_FILE=$W/battery PI_REMOTE_BATTERY_SEC=1 PI_REMOTE_FAKE_WINDOWS_FILE=$W/mac-windows.json PI_REMOTE_FAKE_TCC_LOG_FILE=$W/tcc.log PI_REMOTE_PROMPT_CHECK_SEC=1 PI_REMOTE_DELEGATED_FILE=$W/delegated.json PI_REMOTE_TABS_FILE=$D/tabs.json PI_REMOTE_USAGE_DIR=$D/usage PI_REMOTE_FAKE_USAGE_FILE=$W/usage.json PI_ACCOUNTS_CACHE=$W/accounts.json PI_REMOTE_CRASH_LOG=$D/crash.log PI_BG_CLAUDE_CMD=true PI_BG_PI_CMD=true PI_NEW_TAB_PREFIX='echo started:' $NODE bridge.mjs > $D/bridge.log 2>&1"
i=0
while [ $i -lt 40 ] && ! nc -z 127.0.0.1 "$PORT" >/dev/null 2>&1; do sleep 0.5; i=$((i + 1)); done
nc -z 127.0.0.1 "$PORT" >/dev/null 2>&1 || { echo "시험 브리지가 뜨지 않았어요:"; tail -5 "$D/bridge.log"; exit 1; }

# 관리자 권한 창 넷(QQ: 1번은 실행 흐름, 2번은 취소, 3·4번은 실행 전 맥 비밀번호를 Face ID 로). 진짜 sudo·진짜 비밀번호는 쓰지 않는다:
# 1·2번 창의 명령은 'Password:' 를 찍고 터미널에서 가려 받은 글을 파일에 적는다. 창이 실행 전에 비밀번호를 확인할 때는 가짜 sudo
# (test/fake-sudo.sh, 받은 것은 $W/fakesudo<n>/log)를 쓴다: 1·2번은 '이미 기억됨'(전처럼 바로 실행), 3·4번은 비밀번호가 필요함(맞는 것 right-pw)
for n in 1 2 3 4; do
  # 폴더 이름은 실제와 같은 꼴(claude-sudo-…): 브리지가 여기서 설명·명령·출력을 읽어 앱이 채팅 모양으로 그린다(12-09)
  J="$D/claude-sudo-t$n"
  mkdir -p "$J" "$W/fakesudo$n"
  cp "$REPO/test/fake-sudo.sh" "$W/fakesudo$n/sudo"
  if [ $n -le 2 ]; then echo cached > "$W/fakesudo$n/mode"; else echo need > "$W/fakesudo$n/mode"; fi
  if [ $n -le 2 ]; then
    printf '%s\n' "printf 'Password:'; IFS= read -rs p < /dev/tty; echo; printf '%s' \"\$p\" > $W/secret-got; echo \"받은 글자 수 \${#p}\"; sleep 2" > "$J/cmd"
    echo "시험 $n: 가려진 입력란으로 넣은 글이 이 창에 그대로 오는지 확인해요" > "$J/explain"
  else
    printf '%s\n' "echo 실행됨 > $W/secret-ran$n" > "$J/cmd"
    echo "시험 $n: 실행 전에 맥 비밀번호를 물으면 폰이 넣는지 확인해요" > "$J/explain"
  fi
  echo /tmp > "$J/cwd"
  N=$(tmux new-window -d -P -F '#{window_index}' -t "$S:" -n '🔐sudo' -e "PI_REMOTE_SUDO_BIN=$W/fakesudo$n/sudo" "bash $REPO/pi-extension/sudo-tab.sh $J")
  tmux set-option -w -t "$S:$N" cursor-style block
  case $n in
    1) echo "$N" > "$W/secret-win" ;;
    2) echo "$N" > "$W/secret-win2"; echo "$J/cancelled" > "$W/secret-cancel-flag" ;;
    *) echo "$N" > "$W/secret-win$n" ;;
  esac
done
# QQ: 로그인 비밀번호 받기 창(🔐암호). 진짜 탭(password-tab.sh)은 맥 클립보드에 넣으므로, 받은 글을 파일에 적는 창으로 흉내 낸다
#     (단계는 그 탭처럼 running. 맥 쪽 동작은 claude-remote/test/password-run-e2e.mjs 가 따로 시험)
#     채팅 모양으로 그릴 것(무엇의 비밀번호인지)은 진짜 탭처럼 작업 폴더의 label, 받으면 done
PD="$D/claude-password-t1"
mkdir -p "$PD"
echo "시험 계정(example.com)" > "$PD/label"
N=$(tmux new-window -d -P -F '#{window_index}' -t "$S:" -n '🔐암호' "IFS= read -rs p; printf '%s' \"\$p\" > $W/password-got; : > $PD/done; sleep 60")
tmux set-option -w -t "$S:$N" @sudo_stage running
tmux set-option -w -t "$S:$N" @sudo_dir "$PD"
tmux set-option -w -t "$S:$N" cursor-style block
echo "$N" > "$W/password-win"
# SS: 서랍의 백그라운드 칸. 시킨 탭 하나와 백그라운드 탭 셋(일하는 중·끝남·끝났지만 뒤에서 셸이 돎), 뒤에서 셸이 도는 보통 탭.
#     이름 앞 표시는 셋이 다름: '⚙️ '(12-08 부터), 옛 'bg ', 변형 선택자 없는 '⚙ ' → 서랍에서는 모두 떼고 보임
#     연결부·실행기가 적는 탭 옵션을 직접 적고, 창 번호를 '일하는중 끝남 끝났지만셸 보통탭' 순서로 /tmp/ptest/bg-wins 에 적는다
NOW=$(date +%s)
bgwin() {   # 이름 [옵션 값]… → 창 번호
  n=$(tmux new-window -d -P -F '#{window_index}' -t "$S:" -n "$1" -c /tmp)
  shift
  tmux set-option -w -t "$S:$n" cursor-style block
  while [ $# -ge 2 ]; do tmux set-option -w -t "$S:$n" "$1" "$2"; shift 2; done
  echo "$n"
}
O=$(tmux display -p -t "$S:$(bgwin '시킨탭')" '#{pane_id}')
BG1=$(bgwin '⚙️ 테스트 고치기' @bg_by user @bg_from "$O" @bg_started $((NOW - 720)) @pi_status working @ai_model 'Opus 5.5' @ai_thinking high)
BG2=$(bgwin 'bg 문서 정리하기' @bg_by ai @bg_from "$O" @bg_started $((NOW - 7200)) @bg_done $((NOW - 3600)))
BG3=$(bgwin '⚙ 서버 띄우기' @bg_by phone @bg_from "$O" @bg_started $((NOW - 600)) @bg_done $((NOW - 120)) @ai_jobs '셸 1개')
BGJ=$(bgwin '셸도는탭' @ai_jobs '셸 1개 · 에이전트 2개' @ai_thinking high)
echo "$BG1 $BG2 $BG3 $BGJ" > "$W/bg-wins"
# 셸도는탭에는 가짜 Claude Code(이름이 버전 번호 꼴인 node)와 연결부를 붙인다. 가짜는 진짜처럼 셸 하나를 뒤에서 돌리고,
# 대화 기록에는 그 셸('긴 시험 돌리기')과 에이전트('엔진 조사')를 적는다 → 앱에서 '백그라운드 작업 3 ›'을 눌러 목록·종료를 시험
FK="$D/fake"
mkdir -p "$FK/bin"
ln -f "$NODE" "$FK/bin/9.9.9" 2>/dev/null || ln -sf "$NODE" "$FK/bin/9.9.9"
echo 'echo 진행 1; echo 진행 2; sleep 900; :' > "$FK/cmd"
BGJ_PANE=$(tmux display -p -t "$S:$BGJ" '#{pane_id}')
tmux send-keys -t "$BGJ_PANE" -l "exec $FK/bin/9.9.9 $REPO/claude-remote/test/fake-claude.mjs $FK"
tmux send-keys -t "$BGJ_PANE" Enter
"$NODE" "$REPO/claude-remote/claude-feed.mjs" "$BGJ_PANE" >/dev/null 2>&1 &
"$NODE" "$REPO/claude-remote/test/fake-claude.mjs" --feed "$FK" "$BGJ_PANE" || echo "주의: 가짜 Claude Code 칸에 연결부가 뜨지 않았어요" >&2
# YY: 긴 것 접기. 창 하나에 가짜 대화 피드를 붙여(pi·Claude Code 없이) 정해 둔 대화를 준다. 창 번호는 /tmp/ptest/fold-win 에
FOLD=$(bgwin '접기시험')
FOLD_PANE=$(tmux display -p -t "$S:$FOLD" '#{pane_id}')
echo "$HOME/.cache/pi-remote/feed/$(printf '%s' "$FOLD_PANE" | tr -d '%').sock" > "$D/fold.sock"
"$NODE" "$REPO/test/fake-feed.mjs" "$FOLD_PANE" "$W" > "$D/fold.log" 2>&1 &
echo $! > "$D/fold.pid"
echo "$FOLD" > "$W/fold-win"
# AAC: Claude Code 탭의 계정 칩. 가짜 피드가 Claude Code 탭처럼 굴며 탭 옵션에 계정을 적고, 앱이 고른 것을 /tmp/ptest/acct-cmds 에 적음
ACCT=$(bgwin '계정시험')
ACCT_PANE=$(tmux display -p -t "$S:$ACCT" '#{pane_id}')
echo "$HOME/.cache/pi-remote/feed/$(printf '%s' "$ACCT_PANE" | tr -d '%').sock" > "$D/acct.sock"
"$NODE" "$REPO/test/fake-feed.mjs" "$ACCT_PANE" "$W" --account > "$D/acct.log" 2>&1 &
echo $! > "$D/acct.pid"
echo "$ACCT" > "$W/acct-win"
# AAD: 답 속 맥의 그림 경로. 가짜 피드가 그림 파일(/tmp/ptest/맥 그림 01.png)을 만들고 그 경로를 쓴 답을 줌. 창 번호는 /tmp/ptest/img-win 에
IMGT=$(bgwin '그림시험')
IMGT_PANE=$(tmux display -p -t "$S:$IMGT" '#{pane_id}')
echo "$HOME/.cache/pi-remote/feed/$(printf '%s' "$IMGT_PANE" | tr -d '%').sock" > "$D/img.sock"
"$NODE" "$REPO/test/fake-feed.mjs" "$IMGT_PANE" "$W" --image > "$D/img.log" 2>&1 &
echo $! > "$D/img.pid"
echo "$IMGT" > "$W/img-win"
# AAO: 대기 글 취소. 가짜 피드가 작업 중인 Claude Code 탭처럼 굴며 대기 글 둘을 주고, 앱의 '취소'를 /tmp/ptest/unqueue-cmds 에 적음
QWIN=$(bgwin '대기시험')
QWIN_PANE=$(tmux display -p -t "$S:$QWIN" '#{pane_id}')
echo "$HOME/.cache/pi-remote/feed/$(printf '%s' "$QWIN_PANE" | tr -d '%').sock" > "$D/queue.sock"
rm -f "$W/unqueue-cmds"
"$NODE" "$REPO/test/fake-feed.mjs" "$QWIN_PANE" "$W" --queue > "$D/queue.log" 2>&1 &
echo $! > "$D/queue.pid"
echo "$QWIN" > "$W/queue-win"
# AAP: 맡긴 일 결과 카드. 가짜 피드가 연결부가 넣은 결과 둘을 줌(이름·탭은 AAN 의 결과함 자료와 같음). 창 번호는 /tmp/ptest/dcard-win 에
DWIN=$(bgwin '결과카드시험')
DWIN_PANE=$(tmux display -p -t "$S:$DWIN" '#{pane_id}')
echo "$HOME/.cache/pi-remote/feed/$(printf '%s' "$DWIN_PANE" | tr -d '%').sock" > "$D/dcard.sock"
"$NODE" "$REPO/test/fake-feed.mjs" "$DWIN_PANE" "$W" --delegated > "$D/dcard.log" 2>&1 &
echo $! > "$D/dcard.pid"
echo "$DWIN" > "$W/dcard-win"
# AAI: 음성 입력. 셸 탭 하나(바로 보낸 글이 셸에서 돌아 /tmp/ptest/voice-sent 를 만듦). 창 번호는 /tmp/ptest/voice-win 에
bgwin '음성시험' > "$W/voice-win"
# 둘째 셸 탭: 받아쓰는 사이 이 탭으로 옮겨도 바로 보내기가 녹음한 탭(voice-pane)에 가는지, 탭마다 입력창 글이 따로인지
tmux display -p -t "$S:$(cat "$W/voice-win")" '#{pane_id}' > "$W/voice-pane"
bgwin '음성시험2' > "$W/voice-win2"
# AAE: 탭마다 저장해 둔 대화. 가짜 피드 둘(cache1 은 메시지 70개). 신호 파일로 대화를 늦게 주거나 새 답을 더함. 창 번호는 /tmp/ptest/cache-wins 에
CWINS=""
for k in 1 2; do
  CW=$(bgwin "캐시시험$k")
  CW_PANE=$(tmux display -p -t "$S:$CW" '#{pane_id}')
  echo "$HOME/.cache/pi-remote/feed/$(printf '%s' "$CW_PANE" | tr -d '%').sock" > "$D/cache$k.sock"
  "$NODE" "$REPO/test/fake-feed.mjs" "$CW_PANE" "$W" --tabcache "cache$k" > "$D/cache$k.log" 2>&1 &
  echo $! > "$D/cache$k.pid"
  CWINS="$CWINS $CW"
done
echo "$CWINS" > "$W/cache-wins"
# AAJ: 비서 탭. 셸 탭 하나(앱에서 '비서로 정하기'로 정하고, 단축어 '비서에게 말하기'의 말이 셸에서 돌아 /tmp/ptest/assistant-said 를 만듦)
bgwin '비서시험' > "$W/assistant-win"
# AAL: 셸 탭이 비밀번호를 묻고(키체인 넣기처럼 'password data for new item:') 이어서 예/아니오를 묻는다. 받은 글을 파일에 적는다
rm -f "$W/prompt-got" "$W/prompt-yn"
# AAM: 맥 창 감지가 진짜 화면 대신 보는 가짜 창 목록(시험이 비밀번호 창·권한 창을 넣었다 뺌). 기본은 빈 목록
echo '[]' > "$W/mac-windows.json"; : > "$W/tcc.log"
N=$(tmux new-window -d -P -F '#{window_index}' -t "$S:" -n '키체인넣기' -c /tmp "printf 'password data for new item: '; IFS= read -rs p; printf '%s' \"\$p\" > $W/prompt-got; printf '\nSave to keychain? [Y/n] '; IFS= read -r a; printf '%s' \"\$a\" > $W/prompt-yn; printf '\ndone\n'; sleep 300")
tmux set-option -w -t "$S:$N" cursor-style block
echo "$N" > "$W/prompt-win"
touch "$W/pair-hosts-ok"   # PP: 시험 브리지가 127.0.0.1 에만 열려 있다는 표시
touch "$W/shortcut-ok"     # WW: 시험 브리지가 새 탭에서 진짜 도구를 켜지 않는다는 표시(이 준비 없이 돌리면 건너뜀)
# RR: 짝짓기 링크(한 번 쓰는 코드 + 시험 브리지 인증서의 지문). 맥의 짝짓기 명령이 QR 에 담는 것과 같은 모양
CODE=$(PI_REMOTE_ENV="$D/conf/env" "$NODE" "$REPO/deploy/devices-cli.mjs" start)
FP=$(PI_REMOTE_ENV="$D/conf/env" "$NODE" "$REPO/deploy/devices-cli.mjs" fingerprint)
# 빌드와 앞선 시험에 5분 넘게 걸릴 수 있어, 시험에서는 코드의 기한만 한 시간으로 늘린다(기한이 지나면 못 쓰는 것은 server/test/devices.test.mjs 가 봄)
"$NODE" -e 'const fs = require("fs"); const f = process.argv[1]; const p = JSON.parse(fs.readFileSync(f, "utf8")); p.expiresAt = Date.now() + 3600e3; fs.writeFileSync(f, JSON.stringify(p), { mode: 0o600 });' "$D/conf/pairing.json"
printf 'piremote://pair?code=%s&port=%s&fp=%s&host=127.0.0.1' "$CODE" "$PORT" "$FP" > "$W/pair-code-link"

[ "$WAS_BOOTED" = 0 ] && xcrun simctl boot "$SIM" 2>/dev/null
xcrun simctl bootstatus "$SIM" -b >/dev/null 2>&1
# AAK: 영상 첨부. 소리가 든 4초짜리 시험 영상을 켜진 시뮬레이터 사진 보관함에 한 번만 넣는다(넣었다는 표시는 그 시뮬레이터 폴더에). ffmpeg 가 없으면 건너뜀
if command -v ffmpeg >/dev/null 2>&1; then
  MARK="$HOME/Library/Developer/CoreSimulator/Devices/$SIM/data/antenna-video-added"
  if [ ! -f "$MARK" ]; then
    ffmpeg -loglevel error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30" -f lavfi -i "sine=frequency=440:sample_rate=44100" \
      -t 4 -c:v h264 -pix_fmt yuv420p -c:a aac -shortest "$D/antenna-video-test.mp4" && xcrun simctl addmedia "$SIM" "$D/antenna-video-test.mp4" && touch "$MARK"
  fi
  [ -f "$MARK" ] && touch "$W/video-ok"
fi
xcrun simctl keychain "$SIM" reset
# 복사한 글 떠 주기(VV·YY): 화면 시험이 /tmp/ptest/pb-ask 를 만들면 시뮬레이터에 복사된 글을 /tmp/ptest/pb-out 에 적는다.
# 시험이 다 끝난 뒤에 한 번 보면, 뒤에 도는 시험이 또 복사했을 때 앞 시험의 글을 볼 수 없다
(
  while :; do
    if [ -f "$W/pb-ask" ]; then
      xcrun simctl pbpaste "$SIM" > "$W/pb-out.tmp" 2>/dev/null
      mv "$W/pb-out.tmp" "$W/pb-out"
      rm -f "$W/pb-ask"
    fi
    sleep 0.2
  done
) &
echo $! > "$D/pb.pid"

ONLY=""
for t in testLL_TokenScreenQR testPP_PairLinkHosts testQQ_SecretInput testQQ_SecretFaceID testQQ_PasswordTab testRR_PairCode testSS_BackgroundDrawer testTT_PhotoPicker testUU_MacBattery testVV_UpdatesAndTildes testWW_ShortcutTask testXX_ClaudeContext testYY_FoldLongMessages testZZ_NewTabTool testAAA_UsageRings testAAB_WorkingDotsStay testAAC_AccountChip testAAD_MacImagePath testAAE_TabCache testAAF_SelectAcrossParagraphs testAAG_TextSize testAAH_MacScreen testAAI_VoiceInput testAAJ_AssistantTab testAAK_VideoAttach testAAL_ShellPrompt testAAM_MacPrompt testAAN_DelegatedInbox testAAO_CancelQueued testAAP_DelegatedCard testAAQ_FileAttach testAAR_LoginCards testB_RemoveAttachment; do
  if [ $# -eq 0 ]; then ONLY="$ONLY -only-testing:PiRemoteUITests/PiRemoteUITests/$t"; continue; fi
  for want in "$@"; do case "$t" in *"$want"*) ONLY="$ONLY -only-testing:PiRemoteUITests/PiRemoteUITests/$t" ;; esac; done
done
[ -n "$ONLY" ] || { echo "그런 이름의 시험이 없어요: $*" >&2; exit 2; }

echo "빌드하고 시험하는 중…(기록: /tmp/antenna-app-test.log)"
cd "$REPO/ios" || exit 1
xcodegen generate >/dev/null 2>&1
# shellcheck disable=SC2086  # 시험 이름들은 나눠서 넘김
TEST_RUNNER_PI_REMOTE_TOKEN=$TOKEN TEST_RUNNER_PI_REMOTE_PORT=$PORT xcodebuild test -project PiRemote.xcodeproj -scheme PiRemote \
  -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath /tmp/piremote-uitest $ONLY > /tmp/antenna-app-test.log 2>&1
RC=$?
grep -E "Test Case .*(passed|failed|skipped)" /tmp/antenna-app-test.log | sed -E "s/.*Test Case '-\[PiRemoteUITests\.PiRemoteUITests (test[A-Za-z0-9_]+)\]' (passed|failed|skipped) \(([0-9.]+) seconds\).*/\2 \1 (\3초)/; s/^passed/통과 /; s/^failed/실패 /; s/^skipped/건너뜀/"
grep -E "error: -\[" /tmp/antenna-app-test.log | sed -E 's/^.*\.swift:([0-9]+): error: -\[[^]]*\] : /      \1줄: /' | sort -u | head -8
# RR 이 돌았으면 맥 쪽도 확인: 기기 하나가 등록됐고, 그 기기가 암호화 연결로 붙었는지(브리지 기록)
case "$ONLY" in *testRR_PairCode*)
  if [ $RC -eq 0 ]; then
    N=$(PI_REMOTE_ENV="$D/conf/env" "$NODE" "$REPO/deploy/devices-cli.mjs" list | grep -c '^d[0-9a-f]\{8\} ')
    if [ "$N" = 1 ] && grep -q '접속: .*암호화, 기기 d' "$D/bridge.log"; then
      echo "통과  맥 쪽: 짝지은 기기 1대, 그 기기가 암호화 연결로 붙음"
    else
      echo "실패  맥 쪽: 짝지은 기기 ${N}대, 암호화 접속 기록 $(grep -c '접속: .*암호화, 기기 d' "$D/bridge.log")번"
      grep -E '짝짓기|접속:|인증 실패' "$D/bridge.log" | tail -6 | sed -E 's/^/        /'
      RC=1
    fi
  fi ;;
esac
# AAE 가 돌았으면 맥 쪽도 확인: 앱이 저장해 둔 것으로 대화를 잇지 못해 통째로 다시 청한 적이 없는지(이어 붙이기가 맞았는지)
case "$ONLY" in *testAAE_TabCache*)
  if [ $RC -eq 0 ]; then
    n=$(grep -c '대화를 통째로 다시 청함' "$D/bridge.log")
    if [ "$n" = 0 ]; then echo "통과  맥 쪽: 앱이 받은 대화를 저장해 둔 것과 모두 이어 붙임(통째로 다시 청한 적 없음)"
    else echo "실패  맥 쪽: 앱이 대화를 통째로 다시 청함 ${n}번"; RC=1; fi
  fi ;;
esac
# SS 가 돌았으면 맥 쪽도 확인: 끝나고 쉬는 백그라운드 탭(BG2)만 실제로 닫혔는지
case "$ONLY" in *testSS_BackgroundDrawer*)
  if [ $RC -eq 0 ]; then
    left=" $(tmux list-windows -t "=$S" -F '#{window_index}' | tr '\n' ' ')"
    gone=""
    for k in $BG1 $BG3 $BGJ; do case "$left" in *" $k "*) ;; *) gone="$gone $k" ;; esac; done
    case "$left" in
      *" $BG2 "*) echo "실패  맥 쪽: 끝난 백그라운드 탭($BG2)이 남아 있음"; RC=1 ;;
      *) if [ -n "$gone" ]; then echo "실패  맥 쪽: 닫으면 안 되는 탭이 닫힘:$gone"; RC=1
         else echo "통과  맥 쪽: 끝난 백그라운드 탭만 닫힘(일하는 탭·뒤에서 셸이 도는 탭은 남음)"; fi ;;
    esac
    # 작업 목록에서 '종료'를 눌렀으니: 가짜가 띄운 셸은 실제로 종료됐고, Claude 에게는 에이전트를 종료해 달라는 글이 갔는지
    if kill -0 "$(cat "$FK/shell.pid" 2>/dev/null || echo 0)" 2>/dev/null; then echo "실패  맥 쪽: 뒤에서 도는 셸이 아직 돎"; RC=1
    else echo "통과  맥 쪽: 앱에서 종료한 뒤에서 도는 셸이 실제로 종료됨"; fi
    if grep -q "TaskStop" "$FK/typed.txt" 2>/dev/null && grep -q "aagapp" "$FK/typed.txt"; then echo "통과  맥 쪽: 에이전트는 Claude 에게 TaskStop 으로 종료해 달라는 글이 감"
    else echo "실패  맥 쪽: 에이전트를 종료해 달라는 글이 가지 않음"; RC=1; fi
  fi ;;
esac
# XX 가 돌았으면 맥 쪽도 확인: 앱에서 '지금 압축하기'를 누른 것이 가짜 Claude Code 의 입력창에 /compact 로 왔는지
case "$ONLY" in *testXX_ClaudeContext*)
  if [ $RC -eq 0 ]; then
    i=0
    while [ $i -lt 10 ] && ! grep -q "/compact" "$FK/typed.txt" 2>/dev/null; do sleep 0.3; i=$((i + 1)); done
    if grep -q "/compact" "$FK/typed.txt" 2>/dev/null; then echo "통과  맥 쪽: '지금 압축하기'가 Claude Code 입력창에 /compact 로 감"
    else echo "실패  맥 쪽: /compact 가 Claude Code 입력창에 오지 않음"; RC=1; fi
  fi ;;
esac
# ZZ 가 돌았으면 맥 쪽도 확인: 앱에서 고른 도구(서랍의 + 로 Codex, … 메뉴로 Gemini CLI)가 저마다 새 탭 하나에서,
# 보던 탭의 폴더(/tmp)에서 켜졌는지
case "$ONLY" in *testZZ_NewTabTool*)
  if [ $RC -eq 0 ]; then
    for tool in Codex:codex Gemini:gemini; do
      ROWS=$(tmux list-windows -t "=$S" -F '#{window_name}|#{pane_current_path}|#{pane_id}' | grep "^${tool%%:*}|")
      N=$(printf '%s\n' "$ROWS" | grep -c .)
      PANE=$(printf '%s' "$ROWS" | head -1 | cut -d'|' -f3)
      if [ "$N" = 1 ] && printf '%s' "$ROWS" | grep -qE '\|(/private)?/tmp\|' && tmux capture-pane -p -t "$PANE" | grep -q "^started: ${tool##*:}"; then
        echo "통과  맥 쪽: 고른 도구(${tool%%:*})가 보던 탭의 폴더에서 새 탭 하나로 켜짐"
      else
        echo "실패  맥 쪽: ${tool%%:*} 탭 ${N}개: $ROWS"; RC=1
        [ -n "$PANE" ] && tmux capture-pane -p -t "$PANE" | grep -v '^$' | tail -3 | sed -E 's/^/        /'
      fi
    done
  fi ;;
esac
# WW 가 돌았으면 맥 쪽도 확인: 단축어 동작이 시험 세션에 새 백그라운드 탭을 그 폴더에서 하나만 열었는지(시킨 쪽 shortcut)
case "$ONLY" in *testWW_ShortcutTask*)
  if [ $RC -eq 0 ]; then
    ROWS=$(tmux list-windows -t "=$S" -F '#{@bg_by}|#{window_name}|#{pane_current_path}' | grep '^shortcut|')
    N=$(printf '%s\n' "$ROWS" | grep -c .)
    if [ "$N" = 1 ] && printf '%s' "$ROWS" | grep -q '|⚙️ 단축어 시험' && printf '%s' "$ROWS" | grep -qE '\|(/private)?/tmp/ptest$'; then
      echo "통과  맥 쪽: 단축어 동작이 그 폴더에서 새 백그라운드 탭을 하나 엶"
    else
      echo "실패  맥 쪽: 단축어로 연 탭 ${N}개: $ROWS"; RC=1
      grep -E '단축어로 시킨 일|인증 실패' "$D/bridge.log" | tail -4 | sed -E 's/^/        /'
    fi
  fi ;;
esac
if [ $RC -eq 0 ]; then echo "앱 화면 시험 통과"; else echo "앱 화면 시험 실패(끝 코드 $RC). 기록: /tmp/antenna-app-test.log"; fi
exit $RC
