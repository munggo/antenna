---
name: mac-screen
description: See and operate this Mac's screen yourself (click, type, keys, scroll, drag) through Antenna's Mac Screen. Use it whenever a task needs something only a Mac GUI can do — System Settings, native app windows, Finder, open/save dialogs, permission lists, installers — instead of giving the user step-by-step click instructions. 맥 화면을 직접 보고 눌러 화면에서만 되는 일을 Claude 가 한다(비밀번호·Touch ID·잠금 풀기만 사용자 몫).
---

# Mac screen

맥 앱·시스템 설정·파일 창처럼 화면에서만 되는 일은 사용자에게 순서를 안내하지 말고 이 도구로 직접 한다.

Do GUI-only work yourself. Hand the user only what you must not do (below).

## Commands

```sh
~/.claude/pi-remote/mac-screen shot                      # screenshot → ~/.cache/pi-remote/mac-screen.jpg
~/.claude/pi-remote/mac-screen do "click 812 344"        # act, then screenshot again
~/.claude/pi-remote/mac-screen do "key cmd+shift+g" "text ~/Library/Application Support/" "key return"
~/.claude/pi-remote/mac-screen notify "Settings is asking for your Mac password (Touch ID) to remove an item"
```

Actions for `do` (each one quoted): `click X Y`, `rclick X Y`, `dclick X Y`, `drag X1 Y1 X2 Y2`, `scroll X Y DY` (negative DY shows content below), `key NAME` (`return`, `escape`, `tab`, `delete`, arrows, `cmd+space`, `cmd+shift+g`…), `text …` (types into the focused field, any language), `wake`, `wait SECONDS`. `--out FILE` right after `do` saves the screenshot elsewhere.

X and Y are pixel positions in the screenshot (its size is printed, e.g. 1600×1040).

## Loop

1. `shot`, then Read the image.
2. Before clicking around, open the target directly when you can: `open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility"`, `open -a "App"`, `open -R /path`.
3. `do` one or two actions, then Read the new screenshot to check what happened. Select first, check, then press destructive buttons such as −, Delete, Remove.
4. For small text, crop: `sips -c HEIGHT WIDTH --cropOffset Y X in.jpg --out crop.jpg`, then Read it.

## Stop and hand over

- Never type passwords, passcodes or verification codes, never use Touch ID, never unlock the Mac. When the screen shows a password, Touch ID or unlock prompt: if a Touch ID prompt offers "Use Password…" (암호 사용), click it first so the password field is focused; then run `notify` with what is asking and why. Tapping that notification opens Mac Screen on the phone with a masked field ready, where the user fills the password with Face ID from iPhone Passwords; the value goes phone → Mac and you never see it. Re-shoot every few seconds (up to about 3 minutes) until the prompt is gone.
- One exception: the 6-digit code the Mac shows to turn on the iCloud Passwords extension in Chrome ("Enable Password AutoFill in Chrome"). The bridge types it into the extension popup by itself within about 5 seconds while Chrome is in front. If the code window is still there after 15 seconds, type the code shown into the popup's first box yourself (`text 123456`). Do not press Return or Done. 크롬 iCloud 암호 확장의 확인 코드는 브리지가 저절로 넣고, 남아 있으면 직접 넣어도 된다.
- Never click Allow on a Claude app permission prompt, never solve a CAPTCHA.
- Changing system or security settings, sending or posting, purchasing, deleting and accepting terms still need the user's explicit OK in chat first, as with any other tool.

## Courtesy

- Another session may be using the screen. If the screenshot shows someone else's task in progress (for example a browser page being filled in), wait or ask instead of taking focus.
- Close windows you opened and leave the Mac as you found it.
- Screenshots can contain private information: keep them on this Mac and do not send them anywhere.

## Errors

- "맥 화면이 꺼져 있어요": Mac Screen is off on this Mac (`PI_REMOTE_SCREEN=1` is missing).
- "권한이 없어요": the bridge (`Antenna 연결부`) lacks Screen Recording or Accessibility. Tell the user; it is added with + in that settings list (Antenna's setup guide, "Mac screen").
- "맥 화면을 받지 못했어요": the bridge is not running or the display could not be woken.
