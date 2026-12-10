import Foundation

/// 영상 첨부 흐름(12-08): 입력창에 칸을 먼저 띄우고 → 길이 확인(10분까지) → 장면을 뽑아 맥에 올림(첫 장면이 칸 그림) →
/// 긴 변 1280·2Mbps 로 줄임 → 조각으로 맥에 올림 → 맥이 소리를 받아씀 → 칸이 '준비됨'. 보내면 묶음 글(VideoPrep.block)로 들어간다.
/// 폰(사진 보관함)·맥(파일 고르기·끌어 놓기)이 함께 쓴다
extension TerminalSession {
    /// 조각 하나의 크기(base64 로 늘어 약 700KB 메시지)
    private static let chunkBytes = 512 * 1024

    /// 영상 파일 하나를 입력창에 붙이고 준비를 시작한다. owned: 다 쓰면 지울 임시 사본(폰 사진 보관함에서 받은 것)
    @MainActor
    func addVideo(_ url: URL, owned: Bool) {
        let id = reserveAttachment()
        updateAttachment(id) { $0.video = VideoInfo() }
        videoTasks[id] = Task { @MainActor in
            await self.prepareVideo(id, url)
            if owned { try? FileManager.default.removeItem(at: url) }
            self.videoTasks[id] = nil
        }
    }

    @MainActor
    private func prepareVideo(_ id: String, _ url: URL) async {
        do {
            let duration = try await VideoPrep.duration(url)
            if duration > VideoPrep.maxSeconds + 0.5 { throw VideoPrep.Failure.tooLong(duration) }
            updateAttachment(id) { $0.video?.duration = duration }

            // 장면: 첫 장면을 칸 그림으로 먼저 보이고, 맥에 사진처럼 올린다
            let frames = await VideoPrep.frames(url, duration: duration)
            try Task.checkCancellation()
            if let first = frames.first, let small = ImageShrink.jpeg(from: first.jpeg, maxPixel: 300, quality: 0.8) {
                setAttachmentPreview(id, small)
            }
            guard updateAttachment(id, { $0.state = .uploading }) else { return }
            var uploaded: [VideoFrame] = []
            for f in frames {
                let path = try await uploadImage(f.jpeg)
                uploaded.append(VideoFrame(time: f.time, path: path))
            }
            // 보낸 뒤 말풍선에 바로 보이게 첫 장면을 썸네일로 넣어 둠
            if let first = uploaded.first, let small = frames.first.flatMap({ ImageShrink.jpeg(from: $0.jpeg, maxPixel: 300, quality: 0.8) }) {
                thumbs.store(first.path, .small, data: small)
            }

            // 줄이기(진행의 앞 40%) → 올리기(뒤 60%)
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("antenna-video-\(id).mp4")
            defer { try? FileManager.default.removeItem(at: tmp) }
            try await VideoPrep.transcode(url, to: tmp) { p in
                DispatchQueue.main.async { self.updateAttachment(id) { $0.video?.progress = p * 0.4 } }
            }
            try Task.checkCancellation()
            let path = try await uploadVideoFile(tmp) { p in self.updateAttachment(id) { $0.video?.progress = 0.4 + p * 0.6 } }

            // 소리 받아쓰기: 못 해도 영상은 보낼 수 있게(받아쓰기 프로그램이 없는 맥 등)
            var speech: String?
            do {
                let said = try await transcribeVideo(path)
                speech = said.isEmpty ? nil : said
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                NSLog("[video] 받아쓰기 못 함: %@", error.localizedDescription)
            }
            updateAttachment(id) {
                $0.video?.frames = uploaded
                $0.video?.speech = speech
                $0.video?.progress = 1
                $0.state = .ready(path)
            }
        } catch is CancellationError {
            return
        } catch {
            let why = Self.videoReason(error)
            updateAttachment(id) {
                $0.state = .failed
                $0.video?.error = why
            }
            chat.showNotice(why)
        }
    }

    /// 사용자에게 보일 까닭(받아쓰기용 오류 글은 영상에 맞게 바꿈)
    private static func videoReason(_ error: Error) -> String {
        switch error {
        case VoiceError.offline: return String(localized: "맥에 연결이 끊겨 영상을 올리지 못했어요")
        case VoiceError.timeout: return String(localized: "영상을 올리는 데 너무 오래 걸려요")
        default:
            let m = error.localizedDescription
            return m.isEmpty ? String(localized: "영상을 올리지 못했어요") : m
        }
    }

    /// 사진 한 장(영상의 장면)을 맥에 올리고 저장한 경로를 받는다
    @MainActor
    func uploadImage(_ jpeg: Data) async throws -> String {
        let id = UUID().uuidString
        let r = try await exchange(id: id, timeout: 45) {
            try await self.sendNow(["type": "image", "id": id, "name": "frame.jpg", "data": jpeg.base64EncodedString()])
        }
        guard let path = r["path"] as? String else {
            throw VideoPrep.Failure.failed(r["error"] as? String ?? String(localized: "장면 사진을 올리지 못했어요"))
        }
        return path
    }

    /// 영상 파일을 조각으로 맥에 올리고 저장한 경로를 받는다
    @MainActor
    func uploadVideoFile(_ file: URL, progress: @escaping @MainActor (Double) -> Void) async throws -> String {
        guard Self.fileSize(file) > 0 else { throw VideoPrep.Failure.noVideo }
        return try await uploadChunked(file, kind: "video", failText: String(localized: "영상을 올리지 못했어요"), progress: progress)
    }

    /// 파일을 조각으로 맥에 올리고 저장한 경로를 받는다(kind: video | file → '<kind>-start'·'-chunk'·'-end', 맥의 답은 '<kind>-saved').
    /// extra 는 시작 메시지에 더할 값(파일의 원래 이름 등). 맥이 중간에 실패로 답하면 남은 조각은 보내지 않는다
    @MainActor
    func uploadChunked(_ file: URL, kind: String, extra: [String: Any] = [:], failText: String,
                       progress: @escaping @MainActor (Double) -> Void) async throws -> String {
        let size = Self.fileSize(file)
        let id = UUID().uuidString
        // 느린 망(VPN)도 견디게: 2분 + 초당 100KB 기준
        let r = try await exchange(id: id, timeout: 120 + Double(size) / 100_000) {
            try await self.sendNow(extra.merging(["type": "\(kind)-start", "id": id, "size": size]) { _, mine in mine })
            let h = try FileHandle(forReadingFrom: file)
            defer { try? h.close() }
            var sent = 0
            while sent < size, self.replyPending(id) {
                try Task.checkCancellation()
                guard let chunk = try h.read(upToCount: Self.chunkBytes), !chunk.isEmpty else { break }
                try await self.sendNow(["type": "\(kind)-chunk", "id": id, "data": chunk.base64EncodedString()])
                sent += chunk.count
                progress(Double(sent) / Double(size))
            }
            // 늘 끝을 알린다: 다 보냈으면 저장, 칸을 빼 그만뒀으면 크기가 모자라 맥이 받던 파일을 바로 지움(그때 오는 실패 답은 기다리는 이가 없어 버려짐)
            try await self.sendNow(["type": "\(kind)-end", "id": id])
        }
        guard let path = r["path"] as? String else {
            throw VideoPrep.Failure.failed(r["error"] as? String ?? failText)
        }
        return path
    }

    /// 파일 크기(바이트). 읽지 못하면 0
    nonisolated static func fileSize(_ url: URL) -> Int {
        ((try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? NSNumber)?.intValue ?? 0
    }

    /// 맥에 올린 영상의 소리를 받아쓴다(맥의 Whisper, 앱 언어 힌트)
    @MainActor
    func transcribeVideo(_ path: String) async throws -> String {
        let id = UUID().uuidString
        let r = try await exchange(id: id, timeout: 300) {
            try await self.sendNow(["type": "video-text", "id": id, "path": path, "lang": VoiceRecorder.language])
        }
        if let text = r["text"] as? String { return text.trimmingCharacters(in: .whitespacesAndNewlines) }
        throw VideoPrep.Failure.failed(r["error"] as? String ?? "")
    }
}
