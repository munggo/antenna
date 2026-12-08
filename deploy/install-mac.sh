#!/bin/sh
# 맥 앱(Antenna for Mac) 빌드·설치: 응용 프로그램 폴더에 넣고 뒤에서 연다(쓰던 창을 가리지 않게).
# 앱은 같은 맥의 브리지(~/.config/pi-remote)와 스스로 짝짓고(기기 목록에 'Antenna 맥 앱'으로 보임),
# 처음 켤 때 로그인 항목에 넣는다(메뉴 막대 메뉴의 '로그인할 때 열기'로 끄고 켬).
# 서명은 ios/Local.xcconfig 의 DEVELOPMENT_TEAM 과 이 맥 키체인의 Apple Development 인증서로 한다
set -e
conf() { grep -E "^[[:space:]]*$2[[:space:]]*=" "$1" 2>/dev/null | head -1 | cut -d= -f2- | tr -d ' "'; }
REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT=/tmp/antenna-mac-build
DEST=/Applications/Antenna.app
# 서명 팀은 앱뿐 아니라 함께 들어가는 SwiftTerm 리소스 묶음에도 넘긴다(그 대상은 Local.xcconfig 를 읽지 않음)
TEAM="${DEVELOPMENT_TEAM:-$(conf "$REPO/ios/Local.xcconfig" DEVELOPMENT_TEAM)}"
[ -n "$TEAM" ] || { echo "서명 팀을 몰라요: ios/Local.xcconfig 에 DEVELOPMENT_TEAM 을 넣어 주세요(ios/Local.xcconfig.example 참고)" >&2; exit 1; }
# 다시 설치할 때는 설치돼 있는 앱과 같은 이름의 인증서로 서명한다. 개발 인증서 서명의 지정 요구 사항에는 인증서 이름이 들어가서,
# 이름이 바뀌면 다른 앱으로 보여 키체인의 기기 토큰을 읽을 때 맥에 허용 창이 뜬다(폰만으로는 누를 수 없음)
IDENT="Apple Development"
if [ -d "$DEST" ]; then
  CN=$(codesign -dvv "$DEST" 2>&1 | sed -n 's/^Authority=//p' | head -1)
  if [ -n "$CN" ] && security find-identity -v -p codesigning | grep -qF "\"$CN\""; then
    IDENT=$CN
  else
    echo "설치돼 있던 앱의 서명 인증서가 이 맥에 없어 새 인증서로 서명해요: 처음 켤 때 키체인 허용 창이 뜰 수 있어요" >&2
  fi
fi
cd "$REPO/ios"
xcodegen generate >/dev/null
APP="$OUT/Build/Products/Release/Antenna.app"
# 빌드가 안 되면 예전 결과물을 넣지 않게 먼저 지우고, 빌드 성공을 확인한다
# (12-08: 빌드가 아무 줄도 남기지 않고 끝났는데 파이프 끝의 sort 만 성공으로 보여 예전 앱이 설치됨)
rm -rf "$APP"
mkdir -p "$OUT"
LOG="$OUT/build.log"
if ! xcodebuild -project PiRemote.xcodeproj -scheme AntennaMac -configuration Release -destination 'platform=macOS' \
  -derivedDataPath "$OUT" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$IDENT" DEVELOPMENT_TEAM="$TEAM" build > "$LOG" 2>&1 \
  || ! grep -q "BUILD SUCCEEDED" "$LOG" || [ ! -d "$APP" ]; then
  grep -E "error:" "$LOG" | sort -u | head -20 >&2
  echo "빌드하지 못했어요(앱은 그대로 둠). 기록: $LOG" >&2
  exit 1
fi
echo "** BUILD SUCCEEDED **"
# 켜져 있으면 끄고 바꿔 넣는다. 실행 파일이 바로 그 앱인 프로세스만 끈다
# (pkill -f 는 명령 줄에 이 경로가 들어간 셸까지 꺼서, 같은 줄에 경로를 쓴 설치 명령이 중간에 멈춘 적이 있음 12-07)
BIN="$DEST/Contents/MacOS/Antenna"
killed=
for p in $(pgrep -f "$BIN"); do
  [ "$(ps -p "$p" -o comm= 2>/dev/null)" = "$BIN" ] && kill "$p" 2>/dev/null && killed=1
done
[ -n "$killed" ] && sleep 1
rm -rf "$DEST"
cp -R "$APP" "$DEST"
open -g "$DEST"
echo "설치했어요: $DEST (메뉴 막대의 Antenna 아이콘으로 탭을 열 수 있어요)"
