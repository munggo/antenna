# 설정 안내

[English](./setup.md) · [README](../README.ko.md) 로 돌아가기

보통은 `sh install.sh` 하나면 된다. 이 글은 그 명령이 무엇을 해 두는지, 어떻게 바꾸는지, 그리고 선택해서 쓰는 것들을 설명한다.

- [설정 값](#설정-값)
- [밖에서 맥에 붙기](#밖에서-맥에-붙기)
- [앱 빌드](#앱-빌드)
- [알림](#알림)
- [안드로이드 앱](#안드로이드-앱)
- [맥 앱](#맥-앱)
- [사용량](#사용량)
- [단축어](#단축어)
- [음성 입력](#음성-입력)
- [선택 기능](#선택-기능)
- [새 판으로 올리기](#새-판으로-올리기)
- [문제 해결](#문제-해결)
- [빼기](#빼기)

## 설정 값

모든 설정은 파일 하나 `~/.config/pi-remote/env`(권한 600)에 있고, 브리지가 켜질 때 읽는다.

| 이름 | 기본값 | 뜻 |
|---|---|---|
| `PI_TMUX_SESSION` | `antenna` | 브리지가 붙을 tmux 세션. 없으면 브리지가 만든다 |
| `HOST` | `0.0.0.0` | 브리지가 듣는 주소 |
| `PORT` | `8787` | 브리지가 듣는 포트 |
| `PI_REMOTE_TLS_ONLY` | `1` | 암호화 연결만 받는다. 암호화 없이 붙는 예전 앱을 아직 쓸 때만 이 줄을 지운다 |
| `PI_REMOTE_NODE` | `install.sh` 가 찾음 | 브리지를 돌릴 node. 자동 실행에서는 셸의 `PATH` 가 없어 경로를 적어 둔다 |
| `PI_REMOTE_HOSTS` | 없음 | 폰이 같은 Wi-Fi 밖에서 쓸 맥의 IP 주소. 쉼표로 여러 개, 빈칸 없이. 짝짓기 QR 에 들어간다 |
| `PI_REMOTE_FCM_KEY` | 없음 | 안드로이드 앱 알림에 쓰는 내 Firebase 서비스 계정 키(JSON) 경로([안드로이드 알림](#안드로이드-알림)) |
| `PI_REMOTE_SCREEN` | 없음(꺼짐) | `1` 이면 폰에서 맥 화면을 보고 조작할 수 있다([맥 화면](#맥-화면)) |
| `PI_REMOTE_LANG` | 맥의 첫 언어(한국어면 `ko`, 아니면 `en`) | 폰에 보이는 맥 쪽 글(도구 단계 설명·카드·안내·알림)의 언어. `install.sh` 가 이 파일을 처음 만들 때 적는다. 바꾼 뒤에는 브리지를 다시 시작한다(Claude Code·pi 탭은 새로 켤 때부터). 앱 자체의 화면은 아이폰 언어를 따른다(한국어, 그 밖의 언어는 영어) |

파일을 고친 뒤에는 브리지를 다시 시작한다. 포트·주소가 바뀌었으면 폰을 다시 짝짓는다.

```sh
launchctl kickstart -k gui/$(id -u)/com.munggo.pi-remote   # 브리지 다시 시작
sh deploy/pair.sh                                          # 짝짓기 QR 띄우기
```

`sh install.sh --no-agent` 는 로그인 항목에 등록하지 않는다. 그때는 `server/run.sh` 로 브리지를 직접 켠다. 켜기 전에는 설치 끝의 점검이 브리지 항목을 ✗ 로 보여 주는데, 켜면 사라진다.

### 짝지은 기기

폰의 토큰은 설정 파일에 없다. `sh deploy/pair.sh` 는 5분 동안 한 번만 쓸 수 있는 코드가 든 QR 을 띄우고, 폰은 그 코드를 내고 자기만의 토큰을 받는다. 맥에는 그 토큰의 해시만 `~/.config/pi-remote/devices.json` 에 남는다.

QR 에는 맥 인증서의 지문도 들어 있다. 브리지는 처음 뜰 때 그 인증서를 만들고(`~/.config/pi-remote/tls/`), 앱은 그 지문의 맥이 내민 암호화 연결만 받아들인다. 인증서를 지웠으면 폰을 다시 짝짓는다.

```sh
sh deploy/pair.sh                  # 폰 짝짓기
sh deploy/pair.sh --list           # 짝지은 기기
sh deploy/pair.sh --revoke <번호>   # 하나 끊기(열려 있던 연결도 1분 안에 닫힘)
```

앱 메뉴의 '연결 토큰 바꾸기'는 그 폰의 토큰만 바꾼다.

(예전 판에서 올라온 맥에만 해당한다.) 기기별 토큰이 생기기 전에 설치한 맥에는 설정 파일에 공유 토큰 `PI_REMOTE_TOKEN` 줄이 있고 `PI_REMOTE_TLS_ONLY` 줄이 없어서, 그때 짝지은 폰은 암호화 없이 계속 붙는다. 모든 폰이 지금 앱으로 새로 짝지은 뒤에는 `PI_REMOTE_TOKEN` 줄을 지우고 `PI_REMOTE_TLS_ONLY=1` 을 적은 다음 브리지를 다시 시작한다. 그런 폰에서 '연결 토큰 바꾸기'를 눌러도 같은 일이 일어난다: 그 폰은 자기만의 토큰을 받고 공유 토큰은 없어진다. `sh deploy/pair.sh --legacy` 는 짝짓기 코드를 모르는 예전 앱을 위한 예전 방식의 QR 을 띄운다.

## 밖에서 맥에 붙기

같은 Wi-Fi 에서는 폰이 맥을 스스로 찾으므로 할 일이 없다. 밖에서도 쓰려면 폰과 맥이 서로 닿는 사설망(VPN)이 하나 있어야 한다. 공유기에서 브리지 포트를 인터넷에 열어 두는 방식(포트 포워딩)은 쓰지 않는다.

폰은 같은 망에서 찾은 주소(Bonjour)와 짝짓기 QR 로 받은 주소에 한꺼번에 연결을 걸어, 먼저 답하는 쪽을 쓴다. 그래서 집에서든 밖에서든 앱에서 바꿀 것이 없다.

### 망 고르기

| 방식 | 이런 때 | 준비할 것 |
|---|---|---|
| [기기끼리 잇는 VPN 서비스](#기기끼리-잇는-vpn-서비스)(Tailscale 등) | 가장 쉽다. 공유기를 손댈 수 없거나 맥을 들고 다닐 때 | 맥과 폰에 앱을 깔고 같은 계정으로 로그인 |
| [집 공유기의 VPN 서버](#집-공유기의-vpn-서버)(OpenVPN·WireGuard) | 공유기에 VPN 서버 기능이 있고, 다른 서비스에 기대고 싶지 않을 때 | 공유기에서 VPN 서버를 켜고 폰에 접속 설정을 넣는다. 맥을 들고 다니면 맥에도 넣는다 |
| [회사 VPN](#회사-vpn) | 회사 맥을 회사 망 안에서만 써야 할 때 | VPN 관리자의 도움 |

인터넷 주소를 가려 주는 유료 VPN(나라를 골라 접속하는 종류)은 내 기기끼리 이어 주지 않아서 쓸 수 없다.

### 공통 순서

어느 방식이든 하는 일은 같다. 그 망에서 맥이 받은 IP 주소를 Antenna 에 알려 주고 QR 을 다시 찍는다.

1. 먼저 같은 Wi-Fi 에서 짝지어 앱이 되는 것부터 확인한다([빠른 시작](../README.ko.md#빠른-시작)).
2. 폰과 맥을 고른 망에 올린다(아래 방식별 안내).
3. 그 망에서의 맥 IP 주소를 `sh install.sh --host <주소>` 로 알려 준다. 여러 개는 쉼표로 잇는다. IP 주소로 적는다(이름으로는 시험해 보지 않았다).
4. `sh deploy/pair.sh` 로 QR 을 다시 찍는다. 주소는 QR 에 담겨 폰으로 간다.
5. 폰의 Wi-Fi 를 끄고 VPN 을 켠 채 앱을 열어 붙는지 본다.

점검 명령(`node deploy/doctor.mjs`)은 `PI_REMOTE_HOSTS` 의 주소가 지금 맥에 올라와 있지 않으면 알려 준다. 재부팅 뒤에는 브리지가 그 주소를 최대 90초 기다렸다가, 알림이 설정돼 있으면 밖에서 붙을 길이 준비됐는지 폰에 알린다.

연결은 암호화되고, 앱은 내 맥의 인증서만 믿는다. 그래도 포트를 인터넷에 열지는 말고, 사설망으로 맥에 붙는다.

### 기기끼리 잇는 VPN 서비스

Tailscale 을 예로 든다. 비슷한 서비스도 같은 식이다.

1. 맥과 폰에 Tailscale 앱을 깔고 같은 계정으로 로그인한다.
2. 맥의 Tailscale 주소를 본다(메뉴 막대의 Tailscale 아이콘에 있다). `100.` 으로 시작한다.
3. `sh install.sh --host <그 주소>` 를 돌리고 QR 을 다시 찍는다.

앱이 스스로 다시 붙으므로 맥을 들고 다녀도 따로 할 일이 없다. 회사 맥이라면 이런 앱을 깔아도 되는지 먼저 확인한다.

### 집 공유기의 VPN 서버

작성자가 날마다 쓰는 방식이다(공유기의 OpenVPN 서버).

**공유기에서**

1. 관리 화면에서 VPN 서버(OpenVPN 이나 WireGuard)를 켠다. 메뉴 이름과 자리는 공유기마다 다르니 제조사 안내를 따른다.
2. 집의 인터넷 주소는 바뀔 수 있다. 공유기의 DDNS(바뀌는 주소에 붙이는 이름) 기능을 켜고, 접속 설정이 그 이름으로 붙게 한다.
3. 접속 설정(OpenVPN 은 `.ovpn` 파일)은 기기마다 따로 만든다. 폰과 맥이 같은 설정을 함께 쓰면 서로 연결을 끊을 수 있다.
4. VPN 으로 들어온 기기가 집 안의 기기에 닿을 수 있게 한다(대개 '로컬 네트워크 접근' 같은 이름의 설정).

집 인터넷이 밖에서 들어올 수 없는 주소(통신사가 여러 집에 나눠 주는 주소)를 쓰면 이 방식은 되지 않는다. 그때는 위의 VPN 서비스를 쓴다.

**폰에서** OpenVPN Connect(또는 WireGuard) 앱을 깔고 접속 설정을 불러온다.

**맥이 늘 집에 있으면** 맥은 VPN 에 붙일 필요가 없다. 맥의 집 망 주소를 알려 준다.

```sh
ipconfig getifaddr en0             # 맥의 집 망 주소(유선으로 이었으면 en0 가 아닐 수 있다)
sh install.sh --host <그 주소>
```

주소가 바뀌지 않게 공유기에서 맥에 고정 주소를 준다(DHCP 예약).

**맥을 들고 다니면** 맥도 같은 VPN 에 붙여 두고, VPN 망에서 맥이 받은 주소를 알려 준다. 그러면 맥이 어디에 있든 폰은 그 주소 하나로 붙는다.

- 맥의 접속 설정은 집 쪽 주소만 VPN 으로 보내게 한다. 그러지 않으면 맥의 인터넷이 모두 집을 거친다. OpenVPN 은 `route-nopull` 을 넣고 필요한 대역만 `route` 줄로 적는다.
- VPN 서버에서 VPN 에 붙은 기기끼리의 통신을 허용한다(OpenVPN 의 `client-to-client`). 막혀 있으면 폰이 맥에 닿지 못한다.
- 맥의 VPN 주소가 바뀌지 않게 서버에서 그 기기에 고정 주소를 준다. 바뀌면 `--host` 와 QR 을 다시 한다.
- 맥의 VPN 주소는 `ifconfig` 에서 `utun` 으로 시작하는 항목의 `inet` 값이다.
- OpenVPN 이면 [맥을 OpenVPN 서버에 늘 붙여 두기](#맥을-openvpn-서버에-늘-붙여-두기)로 끊겨도 스스로 다시 붙게 한다. WireGuard 앱은 스스로 다시 붙는다.

### 회사 VPN

폰과 맥이 회사 VPN 에서 서로 닿으면 된다. 다만 아래 넷은 VPN 관리자만 해 줄 수 있으므로, 시작하기 전에 관리자에게 부탁한다.

- 폰을 회사 VPN 에 붙여도 되는지, 그리고 폰에 넣을 접속 설정
- 폰에서 맥의 브리지 포트(TCP 8787, 바꿨다면 그 포트)로 가는 길. VPN 에 붙은 기기끼리의 통신은 막아 둔 곳이 많다
- 맥이 그 망에서 늘 같은 주소를 받는지. 주소가 바뀌면 `--host` 와 QR 을 다시 해야 한다
- 회사 맥에 이 도구를 써도 되는지. 폰에서 맥의 터미널에 글자를 칠 수 있게 하는 도구다([보안](../README.ko.md#보안))

길이 열리면 나머지는 [공통 순서](#공통-순서)와 같다. 회사 VPN 이 OpenVPN 이고 맥이 스스로 다시 붙어야 하면 [맥을 OpenVPN 서버에 늘 붙여 두기](#맥을-openvpn-서버에-늘-붙여-두기)를 쓴다.

## 앱 빌드

앱은 각자 빌드해 넣는다. Xcode, XcodeGen, 그리고 Apple Developer Program 가입(유료)이 필요하다. 앱이 푸시 알림 권한을 쓰는데, 무료 계정으로는 서명할 수 없다.

- 작성자는 Xcode 27.2 로 빌드한다. 더 옛 판으로는 시험하지 않았다.
- 터미널 화면(SwiftTerm)이 Metal 셰이더를 써서 Xcode 의 Metal 툴체인이 있어야 한다. 없으면 `xcodebuild -downloadComponent MetalToolchain` 으로 받는다.
- 폰에서는 개발자 모드를 켠다(설정 › 개인정보 보호 및 보안 › 개발자 모드. 폰을 Xcode 에 한 번 이은 뒤에 보인다).

### 무료 계정

지금 그대로는 무료 Apple 계정(Xcode 의 개인 팀)으로 서명할 수 없다. 앱이 푸시 알림 권한과 시간 민감 알림 권한을 쓰는데, 무료 계정에는 이 권한이 없다.

`ios/PiRemote/PiRemote.entitlements` 에서 두 권한(`aps-environment`, `com.apple.developer.usernotifications.time-sensitive`)을 빼고 빌드하면 무료 계정으로도 폰에 깔 수 있다(작성자는 무료 계정으로 시험해 보지 않았다). 그때는 이렇게 된다.

- 맥이 보내는 알림(승인·질문·작업 끝)을 받을 수 없다. 앱을 열어 두면 카드는 그대로 보인다.
- 무료 계정으로 깐 앱은 7일 뒤 열리지 않는다. 그때마다 폰을 맥에 잇고 Xcode 로 다시 깐다.
- 한 폰에 무료 계정으로 깔 수 있는 앱은 세 개까지다.
- 고친 파일 때문에 `git pull` 이 막히면 `git checkout ios/PiRemote/PiRemote.entitlements` 로 되돌린 뒤 받고, 다시 고친다.

```sh
cp ios/Local.xcconfig.example ios/Local.xcconfig
```

`ios/Local.xcconfig` 에 두 값을 채운다. 이 파일은 git 에 올라가지 않는다.

- `DEVELOPMENT_TEAM` — 팀 번호(10글자. developer.apple.com 멤버십 세부사항에 있음)
- `BUNDLE_ID_PREFIX` — 나만 쓰는 앞부분(예: 가진 도메인을 거꾸로 적은 것). 앱 식별자는 `<앞부분>.piremote` 가 되고, 함께 들어가는 작업 표시 위젯과 알림 확장은 `<앞부분>.piremote.widgets`·`<앞부분>.piremote.notify` 가 된다

Xcode › 설정 › 계정에 그 개발자 계정으로 로그인해 둔다. 처음 폰에 넣을 때 Xcode 가 세 식별자를 계정에 등록하고 프로필을 만든다.

**Xcode 로**

```sh
(cd ios && xcodegen generate && open PiRemote.xcodeproj)
```

폰을 맥에 이어 신뢰한 뒤, Xcode 에서 폰을 고르고 실행한다. `project.yml` 이나 xcconfig 파일을 고치면 `xcodegen generate` 를 다시 돌린다.

**명령줄로**(폰이 맥과 같은 Wi-Fi 에 있을 때)

`sh deploy/install-ios.sh` 는 Xcode 계정 대신 App Store Connect API 키로 빌드해 설치한다. 읽는 값:

- `~/.appstoreconnect/config` — `ASC_KEY_ID`, `ASC_ISSUER_ID`. 키 파일은 `~/.appstoreconnect/private_keys/AuthKey_<키 번호>.p8`
- `~/.config/pi-remote/env` — `PI_REMOTE_DEVICE`: `xcrun devicectl list devices` 에 나오는 내 폰의 식별자

`deploy/testflight.sh` 와 `deploy/testflight-setup.mjs` 는 TestFlight 에 올린다(폰이 같은 망에 없어도 받을 수 있음). 작성자의 앱 식별자와 프로필 이름에 맞춰 쓴 것이라, 자신의 계정에서 쓰려면 고쳐서 쓴다.

## 알림

알림은 브리지가 내 키로 Apple 푸시 서버에 바로 보낸다. 그래서 직접 빌드하고 서명한 앱에서만 된다.

1. developer.apple.com 에서 Apple Push Notifications service 를 켠 키를 만들어 `.p8` 파일을 받는다.
2. `~/.config/pi-remote/env` 에 네 줄을 더한다.

   ```sh
   PI_REMOTE_APNS_KEY=~/.config/pi-remote/AuthKey_XXXXXXXXXX.p8
   PI_REMOTE_APNS_KEY_ID=XXXXXXXXXX
   PI_REMOTE_APNS_TEAM=YYYYYYYYYY
   PI_REMOTE_APNS_TOPIC=<앞부분>.piremote
   ```

   `PI_REMOTE_APNS_TOPIC` 은 앱 식별자(번들 ID)다.
3. 브리지를 다시 시작하고, 앱에서 알림을 허용한다.

푸시 키가 없는 맥에서 알림을 받게 하는 알림 중계(`relay/`, 앱을 배포하는 쪽이 `sh relay/deploy.sh` 로 올리는 함수 하나)도 들어 있지만 기본으로는 꺼져 있다. 쓰려면 그 주소를 `PI_REMOTE_PUSH_RELAY` 에 적는다. 본문은 폰만 풀 수 있게 잠겨 가고, 잠금 화면 작업 표시는 상태와 탭 번호만 간다.

에이전트가 질문하거나 승인을 기다릴 때, 그리고 앱에서 정한 시간(기본 1시간)보다 오래 걸린 작업이 끝났을 때 알림이 온다. 맥을 쓰는 중에는 알림을 미룬다: 답을 기다리는 질문은 맥이 잠기거나 한동안 쓰지 않으면 그때 보내고, 작업이 끝났다는 알림은 보내지 않는다.

맥에 권한 창('…이(가) …에 접근하려고 합니다')이 떠 있을 때도 알림이 온다. 어느 탭이 무슨 권한을 기다리는지 알면 함께 적는다. macOS 는 이 창을 프로그램이 누르지 못하게 막아 둬서 폰에서는 허용할 수 없다. 맥에서 눌러야 그 탭의 작업이 이어진다. 이 알림도 맥을 쓰는 중이면 미뤘다가, 창이 남은 채로 맥을 쓰지 않게 되면 보낸다. 이런 창을 줄이려면 시스템 설정 > 개인정보 보호 및 보안 > 전체 디스크 접근 권한에 `~/Library/Application Support/Antenna/Antenna 연결부` 를 넣는다. 브리지는 쓰는 node 를 이 이름으로 복사해 돌므로 권한 창과 목록에 'node' 대신 이 이름이 보인다. 브리지가 띄운 tmux 의 탭은 모두 이 이름으로 권한을 받으므로 한 번이면 된다(이 기능 전에 띄운 tmux 의 탭은 재부팅 전까지 node 이름을 쓴다). 다른 앱 제어나 사진처럼 미리 넣을 수 없는 권한은 처음 한 번은 창에서 허용해야 한다.

## 안드로이드 앱

안드로이드 앱(`android/`)도 각자 빌드해 넣는다. 아이폰 앱의 핵심이 들어 있다: 짝짓기, 채팅·터미널 화면, 승인·질문 카드, 할 일, 탭 서랍과 백그라운드 작업, 사진 보내기, 사용량, 알림. 아이폰에만 있는 작업 표시(잠금 화면)·단축어·지난 대화·메모리·아티팩트 보기는 아직 없다.

### 안드로이드 빌드

- 안드로이드 8 이상의 폰. 앱 안의 QR 찍기와 알림은 구글 Play 서비스를 쓴다(없는 폰은 짝짓기 링크를 복사해 '복사한 짝짓기 링크 붙여넣기'로 넣는다).
- JDK 17 과 안드로이드 SDK(플랫폼 36). Android Studio 를 깔면 둘 다 들어 있다. 명령줄로만 하려면 `brew install openjdk@17 android-commandlinetools` 뒤 `sdkmanager "platforms;android-36" "build-tools;35.0.0" "platform-tools"`.

```sh
cd android
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties   # SDK 경로. brew 로 깔았으면 /opt/homebrew/share/android-commandlinetools
export JAVA_HOME=/opt/homebrew/opt/openjdk@17                  # brew 로 깐 JDK 일 때(Android Studio 에서 빌드하면 필요 없음)
./gradlew assembleDebug
```

폰에 넣기: 폰의 개발자 옵션에서 USB 디버깅(또는 무선 디버깅)을 켜고 `adb install -r app/build/outputs/apk/debug/app-debug.apk`. 또는 그 APK 파일을 폰으로 옮겨 열고 '출처를 알 수 없는 앱' 설치를 허용한다. Android Studio 로 `android` 폴더를 열어 실행해도 된다. 새 판이 나오면 다시 빌드해 같은 방법으로 덮어 깐다(짝지은 정보는 남는다).

짝짓기는 아이폰과 같다. `sh deploy/pair.sh` 가 띄운 QR 을 앱 첫 화면의 'QR 코드 찍기'로 찍거나, 폰 카메라·구글 렌즈로 찍어 열리는 링크로 앱을 연다.

### 안드로이드 알림

알림은 브리지가 내 Firebase 프로젝트의 키로 구글 푸시(FCM)에 바로 보낸다. 앱에도 같은 프로젝트의 설정을 넣어 빌드해야 한다. Firebase 의 이 기능은 무료다.

1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트를 만든다(구글 애널리틱스는 꺼도 된다).
2. 그 프로젝트에 안드로이드 앱을 더한다. 패키지 이름은 `com.munggo.antenna`. 받은 `google-services.json` 을 `android/app/` 에 두고 다시 빌드한다. 이 파일은 git 에 올라가지 않는다. 없으면 알림 없이 빌드된다.
3. 프로젝트 설정 › 서비스 계정 › '새 비공개 키 생성'으로 받은 JSON 키를 `~/.config/pi-remote/fcm-service-account.json` 에 두고 `chmod 600` 한다. 이 키로 내 프로젝트의 알림을 보낼 수 있으니 남에게 주지 않는다.
4. `~/.config/pi-remote/env` 에 한 줄을 더하고 브리지를 다시 시작한다.

   ```sh
   PI_REMOTE_FCM_KEY=~/.config/pi-remote/fcm-service-account.json
   ```
5. 앱에서 알림을 허용하고 … 메뉴 › 시험 알림 보내기로 확인한다. `node deploy/doctor.mjs` 가 '안드로이드 알림 설정 있음'을 보여 준다.

알림이 오는 때는 아이폰과 같다. 알림 글(제목·탭 이름·내용)은 구글 푸시를 거쳐 간다(아이폰 알림이 Apple 푸시를 거치는 것과 같다). 앱을 보고 있을 때 지금 탭의 알림은 띄우지 않고, 알림을 누르면 그 탭으로 간다. 앱이 뒤로 가면 1분 뒤 맥과의 연결을 끊고(배터리), 다시 열면 바로 붙는다. 설정에서 앱을 강제 종료하면 다시 열 때까지 알림이 오지 않는다(안드로이드 규칙).

## 맥 앱

맥 앱(Antenna for Mac)은 맥에서 iTerm2 같은 터미널 앱 대신 쓰는 창이다. 왼쪽 탭 목록은 폰 앱 서랍과 같다: 탭마다 상태(작업 중·답을 기다려요·끝났어요)와 ⌘ 번호, 아래에 백그라운드 탭 칸(끝난 것 모두 닫기·뒤에서 도는 작업), 이번 주 사용량 고리(창이 낮으면 '사용량' 줄), 지난 대화. 가운데에 고른 탭이 보인다. Claude Code·pi 탭은 폰 앱처럼 채팅 화면이 기본이고(아래에 입력창), 위 단추나 ⌘I(인터페이스) 로 터미널과 바꾼다. 위 줄 오른쪽에는 폰 앱처럼 컨텍스트 고리(누르면 압축 창)·아티팩트 📎·더 보기 메뉴(사용량·메모리·새 대화·지난 대화·글자 크기·창 이름 바꾸기·창 닫기·실행 중지)가 있다. 같은 일은 메뉴 막대의 '대화' 메뉴와 '보기 › 글자 크기'에도 있다. 셸·Codex·Gemini CLI 탭은 터미널만 보인다. 메뉴 막대 아이콘을 눌러도 탭 목록이 나오고, 하나를 고르면 그 탭으로 창이 열린다. 답을 기다리는 탭이 있으면 아이콘에 점이 붙는다.

| 단축키 | 하는 일 |
|---|---|
| ⌘0 ~ ⌘9 | 그 번호의 tmux 탭으로(10번부터는 탭 찾기나 왼쪽 목록으로) |
| ⇧⌘] · ⇧⌘[ | 다음·이전 탭 |
| ⌘K | 탭 찾기(이름·번호·모델로 찾고 ↑↓·⏎) |
| ⌘T | 새 탭(무엇을 켤지 고름) |
| ⌘I | 채팅 ↔ 터미널(I 는 인터페이스) |
| ⌘L | 입력창으로 |
| ⌘. 또는 입력창에서 Esc | 일하는 중이면 멈추기 |
| ⏎ · ⇧⏎ | 입력창에서 보내기 · 줄바꿈(한글을 조합하던 글자도 함께 보낸다) |

대화 글은 마우스로 끌어 문단·코드·표·내 메시지를 한 번에 이어 고르고 ⌘C 로 복사한다. 대화 글을 누른 뒤 ⌘A 를 누르면 대화 전체를 고른다. 입력창은 탭마다 따로라 쓰던 글과 붙인 사진이 그 탭에 남는다.

사진은 입력창의 + 에서 파일로 고르거나, 창에 끌어다 놓거나, ⌘V 로 붙인다. 답 속 아티팩트 카드를 누르면 그 파일이 맥의 기본 앱으로 열린다.

앱은 같은 맥의 브리지에 폰 앱과 같은 방식으로 붙는다. 처음 켤 때 QR 없이 스스로 짝지어서 [짝지은 기기](#짝지은-기기) 목록에 'Antenna 맥 앱'으로 보인다(맥이 영어면 'Antenna for Mac').

macOS 13 이상, 그리고 [앱 빌드](#앱-빌드)의 Xcode·XcodeGen·`ios/Local.xcconfig`(`DEVELOPMENT_TEAM`)가 필요하다. 서명에는 이 맥 키체인에 있는 그 팀의 Apple Development 인증서를 쓴다(폰 앱을 넣을 때 Xcode 가 만든다).

```sh
sh deploy/install-mac.sh
```

빌드해서 `/Applications/Antenna.app` 에 넣고, 쓰던 창을 가리지 않게 뒤에서 연다. 새 버전도 같은 명령으로 넣는다. 다시 넣을 때는 설치돼 있던 앱과 같은 인증서로 서명해서, 키체인에 저장된 연결 정보를 읽을 때 맥에 허용 창이 뜨지 않는다.

- 처음 켤 때 로그인 항목에 들어간다. 메뉴 막대 메뉴의 '로그인할 때 열기'로 끄고 켠다.
- 창을 닫아도 앱과 연결은 메뉴 막대에 남는다. 끄려면 메뉴의 'Antenna 종료'를 누른다.
- tmux 창 크기는 맥 앱이 앞에 있고 터미널을 볼 때만 앱 창에 맞춘다. 채팅을 보거나 다른 앱으로 옮기면 그쪽(iTerm2 등)의 크기로 돌아간다.
- 탭을 바꾸면 같은 tmux 세션을 보는 다른 터미널도 그 탭으로 바뀐다(폰 앱과 같다).

빼기: 메뉴 막대 메뉴에서 '로그인할 때 열기'를 끄고 'Antenna 종료'로 끈 뒤 `/Applications/Antenna.app` 을 지운다. 브리지를 계속 쓰면 `sh deploy/pair.sh --list` 에서 'Antenna 맥 앱'의 번호를 찾아 `sh deploy/pair.sh --revoke <번호>` 로 끊는다.

## 사용량

사용량 화면은 Claude 구독 한도를 보여 준다. 브리지는 pi 의 로그인(`~/.pi/agent/auth.json`)으로 값을 읽는다. 그 로그인의 만료가 가까우면 pi 가 쓰는 방식 그대로 스스로 갱신하므로, pi 를 한동안 쓰지 않아도 조회가 이어진다. 모델별 한도(예: Fable)는 이 조회로만 알 수 있고, 있으면 서랍의 사용량 막대 아래에 'Fable 74%' 처럼 함께 보인다. pi 의 로그인이 없으면 `~/.cache/pi-remote/claude-accounts.json` 에 적힌 값을 쓰는데, 이 파일은 pi 확장 `claude-accounts` 가 적는다.

계정을 둘 쓰고(아래 'Claude 계정 둘') 둘째 계정의 토큰이 `claude setup-token` 으로 만든 것이면, 그 토큰은 사용량을 조회할 수 없다. 둘째 계정의 한도까지 보려면 조회 전용 로그인을 한 번 받아 둔다: `node deploy/usage-login.mjs work`(찍히는 주소를 열어 둘째 계정으로 승인하고 코드를 붙여넣는다. `~/.config/pi-remote/usage-auth.json` 에 본인만 읽게 저장된다. `status`·`logout` 도 있다). 추가 개인 계정도 같은 방법으로 `node deploy/usage-login.mjs personal2` 를 한 번 받아 두면 그 계정의 Fable 한도가 모든 모델과 따로 보인다(`status personal2`·`logout personal2`). 다른 계정(첫째 개인·회사)으로 승인하면 저장하지 않는다.

pi 를 쓰지 않고 Claude Code 만 써도 된다: `install.sh` 가 Claude Code 설정에 작은 상태 줄 도우미(`claude-remote/statusline.mjs`)를 넣는다. Claude Code 가 상태 줄에 넘겨 주는 이 계정의 5시간·주간 사용률을 공유 파일(`~/.cache/pi-remote/claude-accounts.json`)에 적고, 브리지가 그 값을 보여 준다. 원래 쓰던 상태 줄이 있으면 도우미가 그대로 불러 화면은 전과 같고, 없으면 상태 줄에 아무것도 찍지 않는다. 이미 그 파일에 사용량을 적는 상태 줄이면 건드리지 않는다. 값은 Claude Code 를 쓸 때(구독 계정, 그 대화의 첫 응답 뒤) 새로워지고, 모델별 한도와 요금제 이름은 pi 로그인 조회로만 알 수 있다. 빼려면 `sh claude-remote/install.sh --remove`(원래 상태 줄로 되돌린다).

## 단축어

앱을 깔면 단축어 앱에 동작이 하나 생긴다: **맥의 AI 에게 일 시키기**. 맥에서 새 백그라운드 탭을 열어 Claude Code 나 pi 를 할 일과 함께 켠다. 앱 화면을 열지 않고 뒤에서 돌기 때문에 단축어 자동화에 걸어 둘 수 있다.

| 칸 | 뜻 |
|---|---|
| 할 일 | 에이전트에게 시킬 글 |
| 누구에게 | Claude Code(기본) 또는 pi. 고른 도구가 맥에 깔려 있어야 한다 |
| 폴더 | 맥에서 시작할 폴더(예: `~/works/my-project`). 비우면 홈 폴더 |

쓰는 법: 단축어 앱에서 새 단축어를 만들고, 동작 추가에서 Antenna 의 '맥의 AI 에게 일 시키기'를 고른다. 폰의 사건에 걸려면 단축어 앱의 자동화 탭에서 조건(시간, 도착, 충전기 연결, NFC 태그 등)을 고르고 이 동작을 넣는다. Siri 에게 "Antenna에 일 시키기"라고 말하거나 Spotlight 에서 찾아 실행할 수도 있다.

시작한 일은 앱 서랍의 '백그라운드' 칸에 '단축어로 시킴'으로 보인다. [알림](#알림)을 설정했으면 끝났을 때 걸린 시간과 상관없이 알림이 온다. 알림을 설정하지 않았으면 그 칸에서 끝났는지 본다.

알아 둘 것:

- 그 순간 폰이 맥에 닿아야 한다(같은 Wi-Fi 이거나 [밖에서 맥에 붙기](#밖에서-맥에-붙기)의 VPN 이 켜져 있음). 닿지 못하면 단축어가 그 까닭을 보여 준다.
- 단축어는 맥을 새로 찾지 않고, 앱이 마지막으로 붙었던 주소와 QR 로 받은 주소로 붙는다. 집 Wi-Fi 에서 맥의 주소가 바뀌었으면 앱을 한 번 열어 다시 붙인다.
- 자동화에 걸 때는 묻지 않고 바로 돌게 고른다('즉시 실행'). 그러지 않으면 조건이 맞을 때마다 폰에서 확인을 눌러야 한다.
- 폰을 껐다 켠 뒤에는 잠금을 한 번 풀어야 한다(연결 토큰을 읽을 수 있게).
- 에이전트는 그 폴더에서 평소 켜는 것과 같은 설정으로 켜진다. 승인을 물으면 평소처럼 폰에 카드와 알림이 온다.
- Claude Code 를 처음 켜는 폴더면 '이 폴더를 믿나요(Yes, I trust this folder)' 창이 뜨는데, Antenna 가 '예'를 대신 누른다. 앱에서 연 새 탭도 같다. 고른 폴더를 믿는 것으로 보기 때문이다.
- 맥의 Antenna 가 이 동작을 모르는 예전 판이면 단축어가 그렇게 알려 준다. 맥을 [새 판으로 올린다](#새-판으로-올리기).

## 음성 입력

입력창의 마이크를 누르고 말하면 녹음이 맥으로 가고, 맥이 받아쓴 글이 입력창에 들어온다. 폰 앱과 맥 앱 모두 된다. 아이폰 받아쓰기 대신 맥의 Whisper(large-v3-turbo)가 받아써서 한국어 속 영어 낱말(커밋, TestFlight, GitHub PR 같은 것)도 잘 알아듣는다.

- 마이크를 누르면 녹음이 시작되고 빨간 점, 지난 시간, 소리 크기 막대가 보인다(말할 때 막대가 오르내리지 않으면 마이크에 소리가 들어가지 않는 것). 큰 ↑ 는 받아쓰자마자 보내고(맥은 녹음 중 ⏎ 도 같다), 작은 연필은 받아쓴 글을 입력창에 넣기만 한다(고친 뒤 보내기). ↑ 를 누르면 입력창은 곧바로 비고 풀려서, 받아쓰는 동안 다른 글을 쓰거나 다른 탭으로 옮겨도 된다(받아쓴 글은 녹음한 탭으로 간다). 받아쓰는 동안 녹음한 탭의 대화 끝에 '🎤 받아쓰는 중…' 말풍선이 보이고, 받아쓰면 그 글이 보낸 메시지로 바뀌며 위에 '음성 명령'이 붙는다(앱에만 보이고 AI 에게는 받아쓴 글만 간다). 받아쓰지 못하면 녹음을 남겨 두어 말풍선의 '다시 시도'로 다시 받아쓰고, '버리기'로 버린다. 셸 탭처럼 대화 화면이 없는 탭은 입력창 위의 '받아쓰는 중' 줄로 보인다. ✕ 는 녹음을 버린다(맥에 보내지 않음). 10분이 차면 저절로 끝내고 받아써서 입력창에 넣기만 한다(켜 둔 걸 잊었을 때 주변 소리가 보내지지 않게).
- 맥에 필요한 것: 애플 실리콘과 [uv](https://docs.astral.sh/uv/)(`brew install uv`). 처음 받아쓸 때 uv 가 받아쓰기 패키지(mlx-whisper)와 모델(약 1.5GB, `~/.cache/huggingface`)을 받아서 첫 번째는 오래 걸린다. 미리 받아 두려면 저장소 폴더에서 `uv run --script server/stt/whisper.py < /dev/null` 을 한 번 돌린다.
- 마이크를 누르는 순간 맥이 받아쓰기를 미리 띄운다(몇 초). 띄운 뒤에는 한 문장에 1초 안팎이다. 1시간 동안 쓰지 않으면 내려서 메모리를 돌려준다.
- 녹음은 맥에서 받아쓴 뒤 바로 지우고, 받아쓴 글은 브리지 기록에 남기지 않는다. 녹음과 글은 폰과 맥 사이에서만 오가고 바깥 서비스로 가지 않는다.
- 말소리가 없거나 잡음뿐이면 '말소리를 듣지 못했어요'가 뜬다. Whisper 가 조용한 녹음에서 '감사합니다' 같은 글을 지어내는 것을 걸러 낸 결과다.
- 받아쓸 언어는 폰(맥)의 첫 번째 선호 언어를 따른다.
- 자주 쓰는 이름·용어는 맥의 `~/.config/pi-remote/voice-words.txt` 에 한 줄에 하나씩 적으면 받아쓸 때 참고한다(`#` 으로 시작하는 줄은 무시).
- 처음 누를 때 마이크 권한을 묻는다. 거절했으면 아이폰은 설정 › Antenna 에서, 맥은 시스템 설정 › 개인정보 보호 및 보안 › 마이크에서 켠다.
- 다른 Whisper 모델을 쓰려면 `~/.config/pi-remote/env` 에 `PI_REMOTE_STT_MODEL=mlx-community/whisper-…` 를 넣고 브리지를 다시 시작한다.

## 선택 기능

여기 있는 것은 `install.sh` 가 깔지 않는다.

### 자동 실행

```sh
sh deploy/install-agents.sh <이름> [<이름> …]   # 이름을 준 것만
sh deploy/install-agents.sh --all               # 전부
```

| 이름 | 하는 일 |
|---|---|
| `claude-auto-update` | 매일 05:00 에 Claude Code 를 업데이트하고, 옛 버전으로 쉬고 있는 세션을 같은 대화·같은 계정으로 다시 켠다. 예약 작업(`/loop` 등)이 있어 끌 때 '끄면 멈추는 작업이 있다' 창이 뜨는 세션은 바로 닫고 하루 동안 그대로 둔다 |
| `claude-reload` | 30분마다, Claude Code 가 스스로 업데이트한 뒤 옛 버전으로 남은 세션을 같은 식으로 다시 켠다. 30분 넘게 쉬고, 입력창이 비어 있고, 뒤에서 도는 작업이 없는 세션만 건드린다 |
| `pi-auto-update` | 매일 05:00 에 pi 와 확장을 업데이트한다 |
| `antenna-attach` | 로그인하면 iTerm2 를 열어 tmux 세션에 붙는다 |

작성자의 맥에 맞춰 쓴 것이라 전제가 있다. 맞지 않는 맥에서는 등록해도 하는 일이 없다.

- `claude-auto-update`, `claude-reload` — Claude Code 가 `~/.local/bin/claude` 에 있어야 한다(Anthropic 의 설치 스크립트로 깐 자리). Homebrew 나 npm 으로 깐 것은 찾지 못한다
- `pi-auto-update` — nvm 으로 깐 Node 아래의 pi 만 찾는다
- `antenna-attach` — iTerm2 와 Homebrew 로 깐 tmux 가 있어야 한다

빼기: `launchctl bootout gui/$(id -u)/com.munggo.<이름>` 을 한 뒤 `~/Library/LaunchAgents/com.munggo.<이름>.plist` 를 지운다.

### Claude 계정 둘

Claude 구독이 둘이면(예: 개인과 회사) 폴더에 따라 하나를 고르고, 그 계정이 한도에 가까우면 다른 계정으로 바꿔 쓸 수 있다.

- 둘째 계정을 기본으로 쓸 폴더를 `~/.config/pi-remote/work-dirs` 에 한 줄에 하나씩 적는다. `~` 를 쓸 수 있고 `#` 뒤는 주석이다. 이 파일이 없으면 어디서나 첫째 계정을 쓴다.
- 둘째 계정의 토큰은 macOS 키체인 항목 `pi-anthropic-work` 에서 읽는다. 그 계정으로 로그인한 채 `claude setup-token` 으로 토큰을 만든 뒤:

  ```sh
  security add-generic-password -s pi-anthropic-work -a "$USER" -T /usr/bin/security -w
  ```

- 개인 계정을 하나 더 쓰면(추가 개인) 그 토큰을 `pi-anthropic-personal2` 항목에 같은 방법으로 넣는다. 그러면 개인 폴더에서 첫째 계정이 95%를 넘을 때 바꿀 곳이 추가 개인 계정이 된다(회사 폴더에서 바꿀 곳은 첫째 계정). 아티팩트는 추가 개인으로 일해도 첫째 계정에 올린다. pi 를 쓰면 `~/.pi/agent/auth.json` 에 `"anthropic-personal2": {"type": "api_key", "key": "!security find-generic-password -ws pi-anthropic-personal2"}` 를 더한다.
- Claude Code: `~/.claude/pi-remote/claude-account <폴더>` 가 그 폴더에서 쓸 계정(`work` 나 `personal`)을 내고, `~/.claude/pi-remote/claude-as.sh <계정>` 이 그 계정으로 Claude Code 를 켠다(`work`·`personal2` 면 키체인의 토큰을 `CLAUDE_CODE_OAUTH_TOKEN` 으로 넘기고, 어느 계정인지 `PI_CLAUDE_ACCOUNT` 로 남긴다). 켤 때마다 맞는 계정이 되게 셸 설정(`~/.zshrc`)에 함수를 둔다.

  ```sh
  claude() {
    ~/.claude/pi-remote/claude-as.sh "$(~/.claude/pi-remote/claude-account "$PWD")" "$@"
  }
  ```

  한도가 차도 계정을 저절로 바꾸지 않는다. 지금 계정의 전체 한도(5시간·주간, 모든 모델)가 95%를 넘으면 일하는 탭을 Esc 로 멈추고 폰에 카드로 묻는다(그대로 쓰기 / 다른 계정으로 바꾸기). 쉬는 탭은 다음 글을 보낼 때 묻는다. 그대로를 고르면 한도가 꽉 차 멈출 때 다시 묻고, 바꾸기를 고르면 원래 계정의 한도가 풀린 뒤 쉬는 틈에 저절로 돌아온다. 모델 전용 한도(예: Fable 한도)에 걸리면 다른 모델로 바꿀지 따로 묻는다. 바꿀 때는 같은 대화를 다른 계정으로 이어 켜지 않는다(이어 켜면 문제가 생긴다). 연결부가 이 순서로 바꾼다.
  1. 바꾸기를 고르면 바로 시작한다(남은 사용량으로 인수인계 문서를 써야 하므로). 원래 계정으로 돌아올 때는 쉴 때까지 기다린다. 어느 쪽이든 확인 창·질문·돌고 있는 명령·뒤에서 도는 작업·입력창의 글이 있으면 기다린다.
  2. 지금 세션에게 인수인계 문서를 답으로 받아 `<작업 폴더>/.work/handoff/<시각>.md` 에 저장한다(git 에 잡히지 않게 그 폴더에 `.gitignore`). 지금 계정이 이미 한도에 걸려 답 대신 한도 오류나 '어떻게 할까요(What do you want to do?)' 창이 뜨면 기다리지 않고 그 창을 닫은 뒤 문서 없이 넘어간다. 10분 안에 못 받아도 문서 없이 넘어간다.
  3. `/clear` → `/exit` → `claude-as.sh` 로 새 대화를 켠다.
  4. 새 세션에 인수인계 문서(못 받았으면 앞 대화 기록 파일)를 읽고 이어 가라는 글을 넣는다.

  바꾸는 동안 폰에서 보낸 글은 넣지 않고 안내만 한다. 셸 함수를 고치기 전에 열어 둔 셸에서도 맞는 계정으로 켜진다. 다시 켠 뒤에도 계정이 그대로면 6시간 동안 다시 바꾸지 않고 폰에 알린다.

  앱에서 탭마다 고를 수도 있다. Claude Code 탭 입력창의 계정 칩(지금 계정이 보임)을 눌러 자동·개인·회사 가운데 고른다. 고르면 위와 같은 순서로 그 계정으로 새로 켜는데, 일하는 중이면 하던 일이 끝난 뒤에 바꾼다(그동안 칩에 '개인→회사'처럼 보인다). 고른 계정은 그 탭의 기본 계정이 된다(한도가 95%를 넘으면 위처럼 묻는다). '자동'을 고르면 다시 폴더로 고른다. 고른 값은 그 탭(tmux 창)에 남고, 맥을 다시 켜 되살린 탭은 자동으로 시작한다.

  claude.ai 아티팩트는 지금 계정과 상관없이 폴더 기본 계정에 올린다. 설치 스크립트가 넣는 아티팩트 훅(`~/.claude/pi-remote/artifact-relay.mjs`)이, 지금 계정이 폴더 계정과 다르면 그 호출을 폴더 계정의 비대화 Claude Code 로 대신 실행하고 결과를 돌려준다. 폴더 계정 한도가 다 찼거나 연결이 안 되면 올리기는 대기열에 넣어 몇 분마다 다시 시도하고, 올라가면 폰으로 알린다(주소는 `<작업 폴더>/.work/artifact-relay/` 에도 적는다).

- 둘째·추가 계정에서 크롬 연결(Claude in Chrome)이나 원격 제어를 쓰려면 토큰 대신 직접 로그인으로 켠다. 장기 토큰으로 켠 세션에서는 계정이 같아도 그 기능이 꺼진다(Claude Code 문서의 크롬 요건). 계정마다 설정 폴더를 따로 두는 방식이다(`~/.claude-personal2`, `~/.claude-work`). 지침·설정·훅·대화 기록은 `~/.claude` 의 것을 바로가기로 함께 쓰고 로그인만 따로 둔다.

  ```sh
  ~/.claude/pi-remote/login-dir personal2 prepare          # 폴더를 만들고 바로가기를 건다
  env CLAUDE_CONFIG_DIR="$HOME/.claude-personal2" claude    # 켜서 그 계정으로 /login, 끝나면 /exit (env 로 불러 셸 함수를 거치지 않게)
  ~/.claude/pi-remote/login-dir personal2 ready            # 로그인을 확인하고 표식을 둔다. 이제 claude-as.sh 가 이 폴더로 켠다
  ```

  메인 계정과 같은 계정으로 로그인됐으면 `ready` 가 표식을 두지 않는다. 되돌리려면 `login-dir personal2 off`(토큰으로 켜던 방식으로, 폴더와 로그인은 남는다). 키체인의 토큰은 그대로 둔다(사용량 조회와 예비). 크롬 확장은 그 계정으로 로그인한 크롬 프로필의 창이 열려 있어야 붙는다.
- pi: 확장을 깐다. `sh pi-extension/install.sh --with claude-accounts`
- 한도를 보고 물으려면 계정별 사용량이 있어야 하는데, pi 확장 `claude-accounts` 와 Claude Code 상태 줄 도우미(위 '사용량')가 그 값을 적는다(`~/.cache/pi-remote/claude-accounts.json`). 상태 줄 도우미는 탭마다 그 탭이 쓰는 계정에 5시간·주간 값을 적는다. 둘째 계정에 조회 전용 로그인을 받아 두면(위 '사용량') 브리지가 둘째 계정의 값은 이 파일에 적는다.

### 맥을 OpenVPN 서버에 늘 붙여 두기

사설망이 OpenVPN 서버이고 맥이 스스로 다시 붙어야 할 때만 필요하다. Tailscale 과 WireGuard 앱은 스스로 다시 붙는다.

```sh
brew install openvpn
```

`~/.config/pi-remote/env` 에 더한다.

```sh
PI_REMOTE_VPN_CONFIG=~/.config/pi-remote/client.ovpn   # 내 클라이언트 설정 파일
PI_REMOTE_VPN_GATEWAY=10.8.0.1                         # 선택: 터널 건너편 주소. 30초마다 핑으로 확인
```

그다음:

```sh
sh deploy/install-vpn-guard.sh --print   # 설치될 스크립트를 미리 보기
sudo sh deploy/install-vpn-guard.sh      # root 로 도는 자동 실행으로 설치
```

지킴이는 새로 띄운 OpenVPN 이 붙을 때까지 2분은 기다려 주고, 핑은 세 번까지 보내 하나라도 답이 오면 정상으로 본다(느린 망에서 연결 중인 것을 끄지 않게). 지킴이는 내 설정 파일로 OpenVPN 을 root 권한으로 띄운다. 그 파일은 나만 고칠 수 있게 둔다(다른 사용자가 고칠 수 있는 파일이면 설치하지 않는다). 빼기: `sudo launchctl bootout system/com.munggo.pi-remote-vpn-guard` 를 한 뒤 `/usr/local/bin/pi-remote-vpn-guard.sh` 와 `/Library/LaunchDaemons/com.munggo.pi-remote-vpn-guard.plist` 를 지운다.

### 맥 화면

폰에서 맥 화면을 보고 조작한다(앱 ⋯ › 맥 화면). 클릭·끌기·스크롤·글 입력(한글 포함)·단축키를 쓸 수 있다. 기본은 꺼져 있다.

1. `~/.config/pi-remote/env` 에 `PI_REMOTE_SCREEN=1` 을 더하고 브리지를 다시 시작한다. 브리지가 맥 화면 도우미(`server/screen/antenna-screen.swift`)를 이 맥에서 컴파일해 둔다(Xcode 필요, 처음 한 번).
2. 맥 앞에서 시스템 설정 › 개인정보 보호 및 보안의 **화면 및 시스템 오디오 기록**과 **손쉬운 사용**에서 `Antenna 연결부` 를 켠다. 목록에 없으면 목록 아래 + 를 누르고 Command+Shift+G 로 `~/Library/Application Support/Antenna/` 에 가서 `Antenna 연결부` 를 고른다. 앱의 맥 화면에서 '맥에 설정 창 열기'를 누르면 맥에 그 설정 창이 열리고 폴더 경로가 클립보드에 들어간다. 켠 뒤 앱에서 다시 연결한다(그래도 안 되면 브리지를 다시 시작).
   - 스위치가 켜져 있는데도 안 되면 목록에서 `Antenna 연결부` 를 − 로 지우고 + 로 다시 넣는다. macOS 의 권한 묻는 창으로 목록에 오른 항목은 이름의 한글이 다른 바이트 모양으로 저장돼, 켜도 macOS 가 찾지 못한다(그래서 Antenna 는 그 창을 띄우지 않는다).

| 손동작 | 맥에서 |
|---|---|
| 탭 · 두 번 탭 · 두 손가락 탭 | 클릭 · 더블 클릭 · 오른쪽 클릭 |
| 한 손가락으로 끌기 | 스크롤 |
| 길게 누른 뒤 끌기 | 마우스로 끌기(글자 고르기, 창 옮기기) |
| 두 손가락 벌리기 · (확대한 채) 두 손가락 끌기 | 확대 · 화면 이동 |

키보드 단추로 입력창을 열어 쓴 글을 맥에 보낸다. 눈 단추를 누르면 비밀번호처럼 가려지고, 아이폰 암호 자동 채우기도 쓸 수 있다. 맨 아래 줄은 특수 키(esc·Tab·Return·지우기·화살표·⌘Tab·⌘Space 등)다.

- 앱에서 맥 화면을 열어 둔 동안만 화면을 찍고, 화면이 바뀔 때만 보낸다. 쓰는 동안 맥 메뉴 막대에 화면 기록 표시가 뜬다.
- 입력한 글은 어디에도 기록하지 않는다.
- 맥이 잠겨 있으면 잠금 화면에 비밀번호를 넣는 것은 막힐 수 있다.
- macOS 가 화면 기록 권한을 가끔 다시 묻는 창을 맥 화면에 띄운다. 이 창은 폰에서 허용할 수 없다.
- 주 화면(맥북 화면) 하나만 보인다.

**Claude 가 직접 쓰기:** 맥 화면을 켠 뒤 `sh install.sh` 를 다시 돌리면 Claude Code 에 `mac-screen` 스킬이 들어간다. Claude 가 시스템 설정·앱 창·파일 창처럼 화면에서만 되는 일을 사용자에게 안내하는 대신 직접 보고 누른다(`~/.claude/pi-remote/mac-screen shot`·`do`·`notify`). 비밀번호·Touch ID·잠금 풀기는 하지 않고 폰에 알린 뒤 기다린다. 그 알림을 누르면 맥 화면이 가려진 입력창과 함께 바로 열려, 키보드 위 '암호'에서 Face ID 로 비밀번호를 골라 보내면 된다(Touch ID 창은 Claude 가 먼저 '암호 사용'을 누른다). 값은 폰에서 맥으로만 가고 Claude 는 보지 않는다. 이 도구는 처음 쓸 때 'Claude(맥 화면 도구)'라는 기기로 짝지어지고, `sh deploy/pair.sh` 의 기기 목록에서 끊을 수 있다.

### 그 밖의 pi 확장

```sh
sh pi-extension/install.sh --list
sh pi-extension/install.sh --with compact-tools,web,subagent
```

- `compact-tools` — pi 의 터미널 화면에서 도구 실행을 한 줄씩으로 접는다
- `web` — 웹 검색·가져오기 도구
- `subagent` — 역할이 있는 하위 에이전트와 `/review`·`/security-review` 명령

이미 있던 파일과 내용이 다르면 `~/.cache/pi-remote/backup/` 에 남기고 덮어쓴다. 깐 뒤 pi 에서 `/reload` 한다.

## 새 판으로 올리기

맥과 폰을 따로 올린다. 한쪽만 새 판이어도 쓰던 기능은 그대로 되고, 새로 생긴 기능은 양쪽이 모두 새 판이어야 된다.

맥:

```sh
cd antenna        # 저장소를 받아 둔 폴더
git pull
sh install.sh
```

`install.sh` 는 다시 돌려도 된다. 설정은 그대로 두고, Claude Code 연결부와 pi 확장을 새 판으로 바꾸고, 브리지 코드가 바뀌었으면 브리지를 다시 시작한다(폰 연결이 잠깐 끊겼다 다시 붙는다). 켜져 있던 Claude Code 탭의 연결부는 그 탭이 쉴 때 스스로 새 판으로 바뀐다. 켜져 있던 pi 는 `/reload` 해야 새 확장을 읽는다.

폰: 앱을 다시 빌드해 넣는다([앱 빌드](#앱-빌드)).

맥 앱: `sh deploy/install-mac.sh` 를 다시 돌린다([맥 앱](#맥-앱)).

올린 뒤 `node deploy/doctor.mjs` 를 돌려 확인한다.

## 문제 해결

점검 명령부터 돌린다. 설정을 읽고 브리지·훅·설치본을 확인해, 무엇을 하면 되는지 알려 준다.

```sh
node deploy/doctor.mjs
node deploy/doctor.mjs --fix
```

- **QR 을 찍었는데 '맥에 닿지 못했어요'가 나온다.** 폰과 맥이 같은 Wi-Fi 에 있는지 본다. 앱을 처음 연 것이면 로컬 네트워크 접근을 허용한 뒤, QR 이 떠 있는 동안 다시 찍는다(닿지 못한 코드는 쓰이지 않았으니 그대로 쓸 수 있다). 'QR 이 만료됐어요'나 '이미 쓴 QR 이에요'가 나오면 `sh deploy/pair.sh` 를 다시 돌린다.
- **같은 Wi-Fi 인데 앱이 붙지 않는다.** iOS 설정에서 앱의 로컬 네트워크 접근을 허용한다. 브리지가 돌고 포트가 열려 있는지 본다(점검 명령이 둘 다 보여 준다).
- **잘 되다가 한참 뒤에 붙지 않는다.** 맥이 잠들면 브리지도 멈춘다. 폰으로 쓸 동안은 맥이 깨어 있어야 한다. 전원을 꽂아 두고 잠자기를 막는다(터미널에 `caffeinate -s` 를 켜 두거나, 시스템 설정에서 전원을 꽂았을 때 잠자지 않게 바꾼다). 맥북은 덮개를 닫으면 잠든다.
- **집에서는 되는데 밖에서 안 된다.** 차례로 본다. 폰의 VPN 이 켜져 있는지, 맥이 그 망에 올라와 있는지(`PI_REMOTE_HOSTS` 의 주소가 맥에 없으면 점검 명령이 알려 준다), 주소를 바꾼 뒤 QR 을 다시 찍었는지, 그 망이 기기끼리의 통신을 막고 있지 않은지([밖에서 맥에 붙기](#밖에서-맥에-붙기)).
- **Claude Code 탭이 터미널로만 보인다.** 훅이 없거나, 훅을 걸기 전에 켠 세션이다. `sh claude-remote/install.sh` 를 돌리고 Claude Code 세션을 새로 켠다.
- **pi 탭이 터미널로만 보인다.** `sh pi-extension/install.sh` 를 돌리고 pi 에서 `/reload` 한다.
- **잘 되다가 앱이 '연결 중'에서 넘어가지 않는다(맥도 망도 멀쩡한데).** 맥 용량 정리 등으로 브리지의 모듈 폴더 `server/node_modules` 가 지워졌을 수 있다. 브리지는 이미 올려 둔 모듈로 계속 돌지만, 폰이 붙을 때마다 tmux 를 띄우지 못한다(`/tmp/pi-remote.err` 에 'tmux 실행 실패'). 브리지가 1분 안에 알아채 잠금 파일대로 다시 설치하고 그 뒤 접속부터 된다(네트워크 필요, 브리지를 다시 시작하지 않아도 됨). 바로 고치려면 `node deploy/doctor.mjs --fix`. 용량 정리 도구를 쓸 때는 이 폴더를 빼 둔다(다시 만들 수 있는 폴더처럼 보이지만 브리지가 쓰는 중이다).
- **브리지가 자꾸 다시 뜬다.** `/tmp/pi-remote.err` 와 `~/.cache/pi-remote/crash.log` 를 본다.
- **QR 이 찍히지 않는다.** 코드가 줄바꿈되지 않게 터미널 창을 키우고, 화면 밝기를 올린다.

## 빼기

```sh
launchctl bootout gui/$(id -u)/com.munggo.pi-remote
rm ~/Library/LaunchAgents/com.munggo.pi-remote.plist
rm -r ~/.config/pi-remote ~/.cache/pi-remote
```

`~/.cache/pi-remote/backup/` 에는 설치하면서 덮어쓴 내 원래 파일(pi 확장)이 들어 있다. 되살릴 것이 있으면 지우기 전에 꺼낸다.

Claude Code 를 이은 맥에서는 더 한다. 켜져 있는 Claude Code 를 먼저 끈다(탭마다 떠 있는 연결부가 함께 끝난다).

```sh
sh claude-remote/install.sh --remove      # ~/.claude/settings.json 에서 훅을 빼고 /bgtab 명령 파일을 지움
rm -r ~/.claude/pi-remote                 # Claude Code 연결부 파일
```

고치기 전의 설정은 `~/.claude/settings.json.bak-pi-remote` 에 남는다.

그 밖에:

- pi 확장은 `~/.pi/agent/extensions/` 에 있는 보통 파일이라 직접 지운다. 이름은 `sh pi-extension/install.sh --list` 로 본다. 지운 뒤 pi 에서 `/reload` 한다.
- tmux 세션은 그대로 남는다. 필요 없으면 `tmux kill-session -t antenna` 로 닫는다(그 안에서 돌던 것도 함께 끝난다).
- [선택 기능](#선택-기능)을 깔았으면 각 절의 빼기대로 뺀다.
- 맥 앱을 깔았으면 [맥 앱](#맥-앱)의 빼기대로 뺀다.
- 폰에서는 앱을 지운다. 맥의 설정 폴더를 지웠으면 폰이 받았던 토큰은 더 쓸 수 없다.
- 저장소 폴더는 마지막에 지운다.
