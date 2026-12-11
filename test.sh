#!/bin/sh
# Antenna 시험 묶음: 고친 뒤 한 번에 돌려 확인한다.
#   sh test.sh           빠른 시험 전부: 판정 시험과, 시험용 tmux 세션·시험 브리지만 쓰는 시험(2분쯤)
#   sh test.sh <글>      이름에 그 글이 든 시험만(예: sh test.sh usage)
#   sh test.sh --app     빠른 시험 뒤에 앱 화면 시험도(시뮬레이터, 빌드 포함 10분쯤 더. test/app.sh)
#   sh test.sh --list    무엇이 도는지만
# 모델을 부르지 않고, 쓰는 tmux 세션(antenna)과 쓰는 브리지는 건드리지 않는다.
# 묶음에 넣지 않은 것(각 파일 머리말의 방법대로 따로 돌림): 실제 pi·Claude Code 를 띄우는 *-e2e 시험, 그것들이 필요한 앱 화면 시험,
#   모듈을 실제로 다시 설치해 보는 server/test/deps-e2e.mjs(네트워크 필요)
# 작성: 서문교
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE" || exit 2

LIST=""
FILTER=""
APP=""
case "${1:-}" in
  --list) LIST=1 ;;
  --app) APP=1 ;;
  --*) echo "모르는 옵션: $1" >&2; exit 2 ;;
  *) FILTER="${1:-}" ;;
esac

# node 22.6 이상이 필요하다(pi 확장 시험이 .ts 를 바로 읽음). PATH 의 node 가 낮으면 nvm 에 깔린 것 가운데 찾는다
ver_ok() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 6) ? 0 : 1)' 2>/dev/null; }
NODE=$(command -v node 2>/dev/null || true)
if [ -z "$NODE" ] || ! ver_ok "$NODE"; then
  NODE=""
  for n in $(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -r); do
    if ver_ok "$n"; then NODE=$n; break; fi
  done
fi
[ -n "$NODE" ] || { echo "node 22.6 이상을 찾지 못했어요" >&2; exit 2; }
PATH="$(dirname "$NODE"):$PATH"
export PATH
# 시험 자료는 폰 글이 한국어인 것으로 쓰여 있다 → 맥 언어와 상관없이 한국어로(영어는 lang 시험이 따로 봄)
PI_REMOTE_LANG="${PI_REMOTE_LANG:-ko}"
export PI_REMOTE_LANG
[ -d server/node_modules ] || { echo "브리지에 필요한 모듈이 없어요: (cd server && npm install)" >&2; exit 2; }

OUT=$(mktemp -d "${TMPDIR:-/tmp}/antenna-test.XXXXXX")
PASS=0
FAILED=""
SKIPPED=""

# run <이름> <무엇을 보는지> <명령…>
run() {
  name=$1
  desc=$2
  shift 2
  case "$name" in *"$FILTER"*) ;; *) return 0 ;; esac
  if [ -n "$LIST" ]; then
    printf '  %-18s %s\n' "$name" "$desc"
    return 0
  fi
  start=$(date +%s)
  if "$@" > "$OUT/$name.log" 2>&1; then
    PASS=$((PASS + 1))
    # 확인한 가짓수: '통과' 줄 수. 그런 줄이 없는 시험은 마지막 줄(그 시험의 요약)을 보여 준다
    n=$(grep -c '^통과' "$OUT/$name.log")
    [ "$n" -gt 0 ] && n="확인 ${n}가지" || n=$(tail -1 "$OUT/$name.log")
    printf '통과  %-18s %s (%s초, %s)\n' "$name" "$desc" "$(($(date +%s) - start))" "$n"
  else
    FAILED="$FAILED $name"
    printf '실패  %-18s %s (%s초)\n' "$name" "$desc" "$(($(date +%s) - start))"
    grep -E '^실패|Error' "$OUT/$name.log" | head -8 | sed 's/^/        /'
  fi
}
# skip <이름> <까닭>
skip() {
  case "$1" in *"$FILTER"*) ;; *) return 0 ;; esac
  if [ -n "$LIST" ]; then
    printf '  %-18s (건너뜀: %s)\n' "$1" "$2"
    return 0
  fi
  SKIPPED="$SKIPPED $1"
  printf '건너뜀 %-17s %s\n' "$1" "$2"
}

# 관리자 권한 창 시험은 시험 세션(창 0 은 셸)이 있어야 한다: 만들어 주고 끝나면 지운다
sudo_tab() {
  S=antennatest
  tmux kill-session -t "$S" 2>/dev/null
  tmux new-session -d -s "$S" -x 120 -y 40 -c /tmp || return 1
  PI_REMOTE_BRIDGE_LOG="$OUT/no-bridge.log" "$NODE" claude-remote/test/sudo-run-e2e.mjs "$S"
  rc=$?
  tmux kill-session -t "$S" 2>/dev/null
  return $rc
}
# 로그인 비밀번호 받기 창 시험도 같은 방식(맥 클립보드를 잠깐 쓰고, 시험 전 글로 되돌림)
password_tab() {
  S=antennatest
  tmux kill-session -t "$S" 2>/dev/null
  tmux new-session -d -s "$S" -x 120 -y 40 -c /tmp || return 1
  "$NODE" claude-remote/test/password-run-e2e.mjs "$S"
  rc=$?
  tmux kill-session -t "$S" 2>/dev/null
  return $rc
}

[ -n "$LIST" ] && echo "빠른 시험 묶음(모델을 부르지 않음):"

# ── 판정 시험(다른 프로그램이 필요 없음) ──
run usage "사용량 기록·공유 값" "$NODE" server/test/usage-history.test.mjs
run usage-auth "사용량 조회용 로그인: 만료가 가까우면 pi 의 방식으로 갱신(한 번만), 실패해도 로그인 파일은 그대로" "$NODE" server/test/usage-auth.test.mjs
run usage-login "회사·추가 개인 계정 조회용 로그인 명령: 그 계정만 저장(다른 계정으로 승인하면 저장 안 함), 토큰을 찍지 않음" "$NODE" server/test/usage-login.test.mjs
run status-line "맥 화면 상태 줄에서 모델·생각 깊이 읽기, 입력창이 비었는지" "$NODE" server/test/status-line.test.mjs
run live-activity "작업 표시(잠금 화면)" "$NODE" server/test/live-activity.test.mjs
run badge "앱 아이콘 숫자: 답을 기다리는 탭 수를 알림에 싣고, 바뀌면 숫자만 보냄(같으면 안 보냄·안드로이드 빼고)" "$NODE" server/test/badge.test.mjs
run delegated "맡긴 일 결과함: 결과 모으기·안 본 수·읽음·7일 지나면 지움, 맡긴 일 알림은 결과함을 열고 따로 묶임" "$NODE" server/test/delegated.test.mjs
run tool-tab "🔐sudo·🔐암호 탭을 채팅 모양으로 그릴 것 읽기: 설명·명령·출력 끝부분·종료 코드, 비밀번호 관은 안 읽음, 정해진 임시 폴더만" "$NODE" server/test/tool-tab.test.mjs
run screen "맥 화면: 켜는 설정·앱 명령 거르기·장면 흐름·도우미 컴파일, 진짜 도우미와 끝까지(맥에 넣지 않음)" "$NODE" server/test/screen.test.mjs
run voice "음성 입력: uv 찾기·힌트 문장·받아쓰기 프로그램 관리(한 번만 띄우기·죽으면 다시·시간 초과·안 쓰면 끄기·묶음째 끄기)·녹음 파일 지우기" "$NODE" server/test/voice.test.mjs
run video-upload "영상 첨부: 조각으로 받아 크기가 맞을 때만 저장, 크기 한도·넘치거나 모자란 조각·끊긴 연결(받던 것 지움)·영상 경로 확인" "$NODE" server/test/video-upload.test.mjs
run file-upload "파일 첨부: 원래 이름으로 file-<시각>/ 폴더에 저장, 이름 다듬기·빈 파일·같은 이름, 크기 한도·넘치거나 모자란 조각·끊긴 연결(폴더째 지움)" "$NODE" server/test/file-upload.test.mjs
run mac-screen-tool "Claude 의 맥 화면 도구: 동작 글 → 명령(사진 픽셀 → 0~1)·키 이름·폰 알림(맥 화면을 누르지 않음)" "$NODE" claude-remote/test/mac-screen.test.mjs
run memory-write "추가 계정 탭의 자기 메모 쓰기: 바로가기 탓에 뜨는 승인 창을 그 대화 자신의 메모 .md Edit·Write 만 허용(다른 것은 그대로 물음)" "$NODE" claude-remote/test/memory-write.test.mjs
run ask-guard "글로만 물은 답 잡기: 답이 물음표로 끝나고 질문 도구를 안 썼으면 앱 탭에서 한 번 이어 가 질문 도구로 다시 묻게 함(연결부에는 넘기지 않음)" "$NODE" claude-remote/test/ask-guard.test.mjs
run assistant "비서 탭 지침: 비서 탭에서만, 대화 시작 때는 늘·메시지 때는 그 대화에 처음만, 사용자 지침 파일 붙이기, 훅이 실제로 냄" "$NODE" claude-remote/test/assistant.test.mjs
run bg-cli "뒤 탭 명령줄: 인자 풀기, 부른 탭의 세션에 새 탭(시킨 칸·시킨 쪽 ai), 잘못된 부름은 탭을 열지 않음" "$NODE" claude-remote/test/bg-cli.test.mjs
run relay "알림 중계: 본문은 폰만 풀게 잠그고, 중계가 알림 모양을 직접 만들고(받은 글은 싣지 않음), 작업 표시는 상태만" "$NODE" server/test/relay.test.mjs
run fcm "안드로이드 알림(구글 푸시): 서비스 계정 키로 서명한 인증, 데이터 메시지 모양, 접근 토큰 재사용, 없어진 기기 지움(가짜 구글 서버)" "$NODE" server/test/fcm.test.mjs
run battery "맥북 배터리 읽기(잔량·충전기·낮음)" "$NODE" server/test/battery.test.mjs
run mac-prompts "맥에 뜬 권한 창 알림: 감지·어느 탭·무슨 권한·한 번만·맥을 쓰는 중이면 미룸(탭 찾기는 따로 띄운 tmux 서버에서)" "$NODE" server/test/mac-prompts.test.mjs
run log-file "브리지 기록: 줄마다 날짜·시각, 5MB 넘으면 .1 로 옮기고 비움, 7일 넘게 안 쓴 탭 기록 지움" "$NODE" server/test/log-file.test.mjs
run icloud-code "크롬 iCloud 암호 확장의 확인 코드: 창 감지·코드 찾기·크롬이 앞일 때 한 번만 넣음(실제 맥은 읽기만)" "$NODE" server/test/icloud-code.test.mjs
run advertise "브리지가 죽지 않는지(자동 발견 오류·죽음 기록)" "$NODE" server/test/advertise.test.mjs
run devices "기기별 토큰·짝짓기 코드(만들기·한 번 쓰기·끊기)" "$NODE" server/test/devices.test.mjs
run deps "브리지 모듈 폴더 지키기: 지워진 것 알아채기·다시 설치(한 번에 하나, 실패하면 5분 쉼)" "$NODE" server/test/deps.test.mjs
run tls "연결 암호화(인증서·지문, 포트 하나에서 가려 받기)" "$NODE" server/test/tls.test.mjs
run convert "Claude Code 대화 기록 → 폰 메시지" "$NODE" claude-remote/test/convert-cases.mjs
run context "Claude Code 탭의 컨텍스트 사용량: 기억 용량·자동 압축 지점·대화 기록에서 따라가기" "$NODE" claude-remote/test/context-cases.mjs
run account "개인·회사 계정 고르기(95%를 넘어도 저절로 바꾸지 않음, 물어서 떠난 계정은 한도가 풀리면 돌아옴)" "$NODE" claude-remote/test/account-cases.mjs
run statusline "Claude Code 상태 줄 도우미: 5시간·주간 사용률을 계정별 공유 파일에(옛 값은 덮지 않음), 원래 상태 줄은 이어서 보임·설치와 빼기" "$NODE" claude-remote/test/statusline-cases.mjs
run login-dir "추가 계정을 직접 로그인으로: 설정 폴더 바로가기·계정에 묶인 것은 따로·로그인 확인 표식·켜는 스크립트의 분기" "$NODE" claude-remote/test/login-dir-cases.mjs
run artifact-relay "아티팩트는 폴더 기준 계정에: 지금 계정이 다르면 대신 올리기·같은 주소·대기열" "$NODE" claude-remote/test/artifact-relay-cases.mjs
run screen-busy "Claude Code 화면이 일하는 중인지·압축하는 중인지·뒤에서 도는 일" "$NODE" claude-remote/test/screen-busy-cases.mjs
run screen-dialog "훅 없이 묻는 Claude Code 창(피드백 초안·명령 창·번호 없는 No/Yes 확인) → 폰 카드" "$NODE" claude-remote/test/screen-dialog-cases.mjs
run bg-line "백그라운드 일의 모델·생각 깊이(맥 화면 한 줄·하위 에이전트 깊이)" "$NODE" claude-remote/test/bg-line-cases.mjs
run windows "탭 목록: 백그라운드 탭·뒤에서 도는 일·끝난 것 고르기" "$NODE" server/test/windows.test.mjs
run seen-hook "탭을 고르면 '끝났어요'가 지워지는지(pi 없이도, 따로 띄운 tmux 서버에서)" "$NODE" server/test/seen-hook.test.mjs
run tmux-env "브리지가 띄운 tmux 서버에 브리지 설정(PORT·암호화만·알림 키 등)이 새지 않는지(따로 띄운 tmux 서버에서)" "$NODE" server/test/tmux-env.test.mjs
run switch "계정 전환 때 다시 켤 옵션·95%를 넘어 묻는 카드 문구" "$NODE" claude-remote/test/switch-cases.mjs
run vpn-guard "VPN 지킴이(선택 기능): 설정 읽기·터널 지키기" "$NODE" test/vpn-guard.test.mjs
run qr "짝짓기 QR: 그리기·짝짓기 명령·다시 읽기" "$NODE" test/qr.test.mjs
run bridge-stale "새 판을 받은 뒤 브리지를 다시 시작해야 하는지(브리지가 뜬 뒤 코드가 바뀌었는지)" "$NODE" test/bridge-stale.test.mjs
run iterm-colors "앱 터미널 색을 맥의 iTerm2 기본 프로필에서 읽기(어두운 색 따로·빠진 색·다시 읽지 않기)" "$NODE" test/iterm-colors.test.mjs
run lang "폰에 보내는 맥 쪽 글의 언어(PI_REMOTE_LANG): 고르기, 영어면 한글이 없고 한국어면 예전 그대로" "$NODE" test/lang.test.mjs
if command -v python3 >/dev/null 2>&1; then
  run reload-screen "업데이트 뒤 자동 다시 켜기: 끄면 안 되는 것(셸·초안·하위 에이전트 목록)이 화면에 보이는지" python3 test/claude-reload.test.py
else
  skip reload-screen "python3 가 없음"
fi
# 앱의 글 꾸밈 해석은 화면 프레임워크를 쓰지 않는 파일이라, 맥에서 바로 컴파일해 돌린다(swift 가 있을 때)
inline_markdown() {
  xcrun swiftc -parse-as-library ios/PiRemote/InlineMarkdown.swift ios/test/inline-markdown.swift -o "$OUT/inline-markdown" && "$OUT/inline-markdown"
}
# 맥이 폰에 없는 메시지만 보낸 대화를 앱이 저장해 둔 것과 이어 붙이는 계산(화면 프레임워크를 쓰지 않는 파일)
chat_delta_app() {
  xcrun swiftc -parse-as-library ios/PiRemote/ChatDelta.swift ios/test/chat-delta.swift -o "$OUT/chat-delta" && "$OUT/chat-delta"
}
# 알림 본문 잠금(브리지)·풀기(앱 CryptoKit)가 서로 맞는지: 앱의 풀기 파일을 맥에서 컴파일해 브리지가 잠근 것을 풀어 봄
push_crypto() {
  xcrun swiftc -parse-as-library ios/Shared/PushCrypto.swift ios/test/push-crypto.swift -o "$OUT/push-crypto" && "$NODE" server/test/push-crypto.test.mjs "$OUT/push-crypto"
}
if xcrun -f swiftc >/dev/null 2>&1; then
  run inline-markdown "앱의 글 꾸밈: 물결표 하나짜리(7~12개월)는 취소선이 아님, 코드·링크는 그대로, 맥의 그림 경로는 누르면 보는 링크" inline_markdown
  run push-crypto "알림 본문: 브리지가 잠근 것을 앱(CryptoKit)이 풂, 다른 폰 키·건드린 암호문은 안 풀림" push_crypto
  run chat-delta-app "앱이 받은 대화를 저장해 둔 것과 지문 순서대로 이어 붙임, 맞지 않으면 통째로 다시" chat_delta_app
else
  skip inline-markdown "swift(Xcode 명령줄 도구)가 없음"
  skip push-crypto "swift(Xcode 명령줄 도구)가 없음"
  skip chat-delta-app "swift(Xcode 명령줄 도구)가 없음"
fi
# 이 저장소에만 있는 내 시험이 있으면 함께 돌린다(test.local.sh 안에서 run 으로 더함)
if [ -f test.local.sh ]; then
  . ./test.local.sh
fi
if [ -d "$(dirname "$NODE")/../lib/node_modules/@earendil-works/pi-coding-agent" ]; then
  run pi-extension "pi 확장 판정(승인·질문·계획 모드·관리자 명령 등)" sh pi-extension/test/run.sh
else
  skip pi-extension "pi 가 이 node 에 깔려 있지 않음"
fi

# ── 시험용 tmux 세션·시험 브리지를 띄우는 시험(끝나면 지움) ──
if command -v tmux >/dev/null 2>&1; then
  run sudo-tab "관리자 권한 창(열기·실행·취소·가리기·단계)" sudo_tab
  run password-tab "로그인 비밀번호 받기 창(폰 알림·클립보드에만·저절로 지우기·취소·닫힘·시간 초과)" password_tab
  run rev-handover "연결부가 새 판으로 스스로 바뀌는지" "$NODE" claude-remote/test/rev-handover-e2e.mjs
  run account-rev-guard "새 판이 깔린 뒤의 옛 연결부는 계정을 바꾸지 않고 새 판에 맡기는지(판이 같으면 평소처럼 바꿈)" "$NODE" claude-remote/test/account-rev-guard-e2e.mjs
  run stuck-screen "'작업 중' 바로잡기·훅 유실 막기·대화 기록으로 켜기·질문 카드" "$NODE" claude-remote/test/stuck-screen.test.mjs
  run bg-jobs "뒤에서 도는 작업 목록·종료(셸은 바로, 에이전트는 Claude 에게 부탁)" "$NODE" claude-remote/test/bg-jobs.test.mjs
  run screen-picker "번호 없는 고르기 창(❯ No / Yes)을 폰 카드로 묻고 고른 대로 ↑/↓·Enter" "$NODE" claude-remote/test/screen-picker.test.mjs
  run screen-ask-resize "맥 화면 창 카드: 창이 잘려 그려지거나 체크가 바뀌어도 닫혔다 열리지 않고, 잘린 창에서도 고른 키가 들어감" "$NODE" claude-remote/test/screen-ask-resize.test.mjs
  run card-resend "열린 카드를 주기마다·폰 글이 막힐 때 다시 보냄, 승인 카드의 허용은 창 모양대로(번호 없는 No/Yes 는 Yes 로 옮겨 Enter)" "$NODE" claude-remote/test/card-resend.test.mjs
  run screen-login "로그인 같은 맥 화면 창: 접힌 주소를 한 줄로, 폰에서 보낸 코드를 맥 칸에 넣고 Enter, 그사이 창이 바뀌면 넣지 않음" "$NODE" claude-remote/test/screen-login.test.mjs
  run login-card "로그인이 풀려 멈추면 폰 카드·알림, '다시 로그인'이면 /login 을 넣고 로그인 창·코드 칸까지 카드로, 로그인 성공 알림은 '묻는 중'이 아님" "$NODE" claude-remote/test/login-card.test.mjs
  run context-feed "Claude Code 탭의 컨텍스트 사용량이 앱까지 가는지(새 응답·압축·설정·새 대화)" "$NODE" claude-remote/test/context-feed.test.mjs
  run compacting "Claude Code 탭의 '압축하는 중'이 앱까지 가는지(시작·끝·취소·도중에 붙기·새 판 미루기)" "$NODE" claude-remote/test/compacting.test.mjs
  run feed-alive "쉬는 Claude Code 탭의 연결부: 그 탭이 낳은 별도 실행의 훅은 넘기지 않음, 꺼지면 폰이 볼 때 브리지가 다시 띄움(비밀값은 안 넘김), 끝날 때 까닭을 남김" "$NODE" claude-remote/test/feed-alive.test.mjs
  run feed-stuck "연결부가 lsof 에 굳지 않음(오래 걸리는 바깥 명령은 기다리지 않음), 굳은 연결부는 훅이 끄고 새로 띄움(바쁜 것·예전 판은 그대로, 훅이 겹쳐도 하나만)" "$NODE" claude-remote/test/feed-stuck.test.mjs
  run notify-hold "맥을 쓰는 중이면 폰 알림을 미루는지" "$NODE" server/test/notify-hold-e2e.mjs
  run no-pi "pi 가 없는 맥에서도 브리지가 되는지" "$NODE" server/test/no-pi.test.mjs
  run reach "재부팅 알림: 밖에서 붙을 주소가 올라와 있는지" "$NODE" server/test/reach.test.mjs
  run pairing "짝짓기·기기 토큰으로 붙기·바꾸기·끊기, 예전 토큰에서 옮기기, 짝짓기 QR 이 찍을 때까지 떠 있는지" "$NODE" server/test/pairing.test.mjs
  run accounts-alert "개인·회사 계정이 섞이면 어느 쪽인지 가려 폰에 알림" "$NODE" server/test/accounts-alert.test.mjs
  run bg-drawer "서랍의 백그라운드 칸: 실행기·탭 목록·끝난 것 모두 닫기" "$NODE" server/test/bg-drawer.test.mjs
  run tasks "단축어로 시킨 일: 새 백그라운드 탭에서 시작·같은 요청은 한 번만·없는 폴더와 토큰 없는 접속은 거절" "$NODE" server/test/tasks.test.mjs
  run battery-bridge "맥북 배터리를 앱에 보내고, 낮으면 폰에 한 번 알림" "$NODE" server/test/battery-bridge.test.mjs
  run voice-bridge "음성 입력을 진짜 브리지로: 마이크를 누르면 받아쓰기를 미리 띄움(한 번만)·받아쓴 글·빈 글·오류가 앱에 감·녹음 파일 지움·기록에 글 없음·브리지가 꺼지면 같이 끝남" "$NODE" server/test/voice-bridge.test.mjs
  run new-tab "새 탭에서 고른 도구(Claude Code·pi·Codex·Gemini CLI)를 보던 탭의 폴더에서 켬, 예전 앱은 전처럼, 모르는 값은 무시" "$NODE" server/test/new-tab.test.mjs
  run folder-trust "연결부가 새로 켠 Claude Code 탭(앱의 새 탭·맡긴 일 탭)의 '이 폴더를 믿나요' 창에서 '예'를 누름, pi 는 그대로" "$NODE" server/test/folder-trust.test.mjs
  run usage-limits "사용량 한도를 계정별로, 모든 모델과 모델별(예: Fable)을 나눠 앱에 보냄(앱의 두 겹 고리가 기대는 구분, 회사·추가 개인 조회 포함)" "$NODE" server/test/usage-limits.test.mjs
  run mac-image "답 속 맥의 그림 경로를 폰에서 누르면 브리지가 그 그림을 줌(크기별로 줄임·투명은 PNG, 그림이 아닌 파일은 안 줌)" "$NODE" server/test/mac-image.test.mjs
  run chat-delta "탭을 바꿀 때 폰에 있는 메시지는 다시 보내지 않음·다른 탭 미리 받기·예전 앱은 전처럼·연결부 기다림 없이 바로" "$NODE" server/test/chat-delta.test.mjs
  run install "설치 명령: 새 맥(가짜 홈)에서 설치·브리지·점검·짝짓기, 새 판을 받은 뒤 다시 돌리면 브리지 다시 시작" "$NODE" test/install.test.mjs
else
  skip sudo-tab "tmux 가 없음"
  skip rev-handover "tmux 가 없음"
  skip account-rev-guard "tmux 가 없음"
  skip stuck-screen "tmux 가 없음"
  skip bg-jobs "tmux 가 없음"
  skip screen-picker "tmux 가 없음"
  skip screen-ask-resize "tmux 가 없음"
  skip login-card "tmux 가 없음"
  skip context-feed "tmux 가 없음"
  skip compacting "tmux 가 없음"
  skip feed-alive "tmux 가 없음"
  skip feed-stuck "tmux 가 없음"
  skip notify-hold "tmux 가 없음"
  skip no-pi "tmux 가 없음"
  run reach "재부팅 알림: 밖에서 붙을 주소가 올라와 있는지(판정만)" "$NODE" server/test/reach.test.mjs
  skip pairing "tmux 가 없음"
  skip accounts-alert "tmux 가 없음"
  skip bg-drawer "tmux 가 없음"
  run tasks "단축어로 시킨 일: 요청 판정(판정만)" "$NODE" server/test/tasks.test.mjs
  skip battery-bridge "tmux 가 없음"
  skip voice-bridge "tmux 가 없음"
  skip new-tab "tmux 가 없음"
  run folder-trust "'이 폴더를 믿나요' 창 판정(판정만)" "$NODE" server/test/folder-trust.test.mjs
  skip usage-limits "tmux 가 없음"
  skip mac-image "tmux 가 없음"
  skip chat-delta "tmux 가 없음"
  skip install "tmux 가 없음"
fi

if [ -n "$LIST" ]; then
  echo "앱 화면 시험(--app 을 주면 이어서 돎):"
  echo "  app                첫 화면 QR 연결 · 맥 주소와 확인 창 · 관리자 권한 창 · 짝짓기 · 백그라운드 서랍 · 맥북 배터리 · 대화 글 · 단축어 · 컨텍스트 고리(시뮬레이터)"
  exit 0
fi
if [ -n "$APP" ]; then
  export NODE
  run app "앱 화면: 첫 화면 QR 연결·맥 주소와 확인 창·관리자 권한 창·짝짓기·백그라운드 서랍·맥북 배터리·대화 글·단축어·컨텍스트 고리" sh test/app.sh
fi
echo
if [ -z "$FAILED" ]; then
  echo "모두 통과: ${PASS}개${SKIPPED:+ (건너뜀:$SKIPPED)}"
  rm -rf "$OUT"
  exit 0
fi
echo "실패:$FAILED / 통과 ${PASS}개${SKIPPED:+ (건너뜀:$SKIPPED)}"
echo "기록: $OUT"
exit 1
