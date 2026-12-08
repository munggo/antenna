#!/bin/sh
# 시험용 sudo(12-08): 🔐sudo 탭(pi-extension/sudo-tab.sh)이 실행 전에 비밀번호를 확인할 때 진짜 sudo 대신 쓴다(PI_REMOTE_SUDO_BIN).
# 진짜 sudo 를 부르지 않아 틀린 비밀번호 기록이 남지 않는다. 이 파일을 시험 폴더에 복사해 쓰고, 같은 폴더의 파일로 움직인다:
#   mode: cached 면 '이미 기억됨'(비밀번호 단계를 건너뜀), need 면 비밀번호가 필요함(없으면 cached)
#   log : 맞으면 '맞음', 틀리면 '틀림 다시부름=<도우미를 다시 부른 결과>'(진짜 sudo 처럼 한 번 더 부름. 멈추지 않고 1 이어야 함)
# 맞는 비밀번호는 right-pw
D=$(cd "$(dirname "$0")" && pwd)
M=$(cat "$D/mode" 2>/dev/null || echo cached)
case "$*" in
  "-n -v") [ "$M" = cached ] && exit 0; exit 1 ;;
  *-A*)
    p=$("$SUDO_ASKPASS")
    [ "$p" = right-pw ] && { echo "맞음" >> "$D/log"; exit 0; }
    "$SUDO_ASKPASS" > /dev/null
    echo "틀림 다시부름=$?" >> "$D/log"
    exit 1 ;;
esac
exit 2
