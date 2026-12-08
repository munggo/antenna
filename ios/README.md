# App

The iOS app (SwiftUI + [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm)). It connects to the bridge on the Mac over one WebSocket and shows each tmux tab as a chat or as the real terminal.

The Mac app (`Mac/`, scheme `AntennaMac`) shares most of `PiRemote/`, including the chat view and the input bar. It shows the tab list and each tab as a chat or as the terminal in a window, plus the tab list in the menu bar. Code that only one platform can use is split with `#if os(iOS)` / `#if os(macOS)`.

What you need, signing and the install steps are in the [setup guide](../docs/setup.md#building-the-app) ([한국어](../docs/setup.ko.md#앱-빌드)); for the Mac app see [Mac app](../docs/setup.md#mac-app) ([한국어](../docs/setup.ko.md#맥-앱)). This file is for working on the app itself.

## Project

`PiRemote.xcodeproj` is generated and not kept in git. Generate it from `project.yml`, and again whenever that file or an xcconfig file changes:

```sh
xcodegen generate
open PiRemote.xcodeproj
```

The signing values (`DEVELOPMENT_TEAM`, `BUNDLE_ID_PREFIX`) come from `Local.xcconfig`, which git ignores. Copy `Local.xcconfig.example` to start.

## Build check without signing

```sh
xcodebuild -project PiRemote.xcodeproj -scheme PiRemote \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

The Mac app, signed ad hoc. A Debug build has the bundle identifier `<prefix>.piremote.mac.debug`, so its settings and keychain item stay apart from the installed app's:

```sh
xcodebuild -project PiRemote.xcodeproj -scheme AntennaMac -destination 'platform=macOS' \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= build
```

## Layout

- `PiRemote/` — the app
  - `App.swift`, `ContentView.swift` — the entry point and the first screen (pairing)
  - `Pairing.swift`, `QRScanner.swift`, `ConnectionSettings.swift`, `KeychainHelper.swift`, `BonjourBrowser.swift` — pairing, the saved connection, finding the Mac on the local network
  - `TerminalSession.swift` — the WebSocket session: terminal bytes, the tab list, the chat feed, cards
  - `TerminalScreen.swift`, `TerminalContainerView.swift`, `InputBar.swift` — the main screen, the terminal view, the input bar
  - `VoiceRecorder.swift` — voice input: records the microphone (AAC, 16 kHz mono) for the Mac to transcribe, and the recording indicator (elapsed time and sound level bars)
  - `ChatView.swift`, `ChatModels.swift`, `MarkdownView.swift`, `ApprovalCard.swift`, `QuestionCard.swift` — the chat view and its cards
  - `TabDrawer.swift`, `JobsSheet.swift`, `SessionsSheet.swift` — tabs, background tasks, past conversations
  - `UsageView.swift`, `PushManager.swift`, `LiveActivities.swift`, `Shortcuts.swift` — usage, notifications, Live Activities, the Shortcuts action
- `Mac/` — the Mac app
  - `AntennaMacApp.swift` — the entry point: one window and the menu bar
  - `MacMainView.swift`, `MacMenuBar.swift` — the tab list and the chat or terminal; the menu bar menu and open at login
  - `MacCommands.swift` — the menus and shortcuts (⌘0–⌘9, next and previous tab, ⌘K find tab, ⌘T new tab, ⌘I chat or terminal)
  - `MacComposerField.swift`, `MacSelectableText.swift`, `MacImages.swift` — the text field of the input bar (⏎ sends, ⇧⏎ new line), chat text you can select in one drag across paragraphs, code, tables and messages, attaching, saving and viewing photos
  - `MacKeys.swift` — tab order, the Return key and paste decisions, kept apart from the other app files so a check can build it on its own
  - `MacLink.swift` — pairing by itself with the bridge on the same Mac
  - `PlatformCompat.swift` — AppKit stand-ins for the UIKit names the shared files use
- `PiRemoteWidgets/` — the Live Activity widget
- `Shared/` — what the app and the widget share
- `PiRemoteUITests/` — UI tests. `sh test.sh --app` in the repository root runs them in a simulator against a test bridge
- `test/` — a small check of the inline Markdown parser, run by `sh test.sh`

## Notes

- SwiftTerm is pinned to 1.18.0 in `project.yml`. 1.99.x (the 2.0 pre-release) broke command-line builds because of its build plugin.
- When the pairing QR carried the Mac's certificate fingerprint (the default), the app connects over TLS and accepts only that certificate.
- The interface is in Korean.
