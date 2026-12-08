import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// 영상 첨부 준비(12-08 사용자 결정: 장면+소리, 720p 로 줄이기, 한 번에 10분까지). 폰·맥 앱이 함께 쓴다(UIKit·AppKit 없이).
/// - AI 는 영상을 바로 보지 못하므로 고르게 뽑은 장면 몇 장을 사진으로 함께 넣고, 소리는 맥이 받아쓴다(브리지 video-text)
/// - 영상은 긴 변 1280px·H.264 2Mbps·AAC 64kbps 로 다시 인코딩한다(1분에 약 15MB). 기본 720p 내보내기는 1분에 50MB 가 넘었다
enum VideoPrep {
    static let maxSeconds: Double = 600
    static let maxSide: CGFloat = 1280
    static let videoBitrate = 2_000_000
    static let audioBitrate = 64_000
    /// 장면 사진의 긴 변(AI 에 넣는 사진 크기와 비슷하게: 화면 녹화의 작은 글자도 읽히게 원본에서 뽑는다)
    static let frameSide: CGFloat = 1568

    enum Failure: LocalizedError {
        case tooLong(Double)
        case noVideo
        case failed(String)

        var errorDescription: String? {
            switch self {
            case .tooLong(let s): return String(localized: "영상이 10분을 넘어요(\(VideoPrep.clock(s)))")
            case .noVideo: return String(localized: "영상을 읽지 못했어요")
            case .failed(let m): return m
            }
        }
    }

    struct Frame {
        let time: Double
        let jpeg: Data
    }

    /// 0:42, 10:00 꼴
    static func clock(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded()))
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    /// 영상 길이(초). 영상 트랙이 없으면 오류
    static func duration(_ url: URL) async throws -> Double {
        let asset = AVURLAsset(url: url)
        guard try await !asset.loadTracks(withMediaType: .video).isEmpty else { throw Failure.noVideo }
        let d = try await asset.load(.duration).seconds
        guard d.isFinite, d > 0 else { throw Failure.noVideo }
        return d
    }

    /// 뽑을 장면 수: 5초마다 한 장, 2~8장(1초가 안 되면 한 장)
    static func frameCount(_ duration: Double) -> Int {
        duration < 1 ? 1 : min(8, max(2, Int((duration / 5).rounded(.up))))
    }

    /// 고르게 나눈 구간의 가운데 장면들(첫 장면이 검은 화면인 영상이 많아 0초는 피함). 못 뽑은 장면은 건너뜀
    static func frames(_ url: URL, duration: Double) async -> [Frame] {
        let gen = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: frameSide, height: frameSide)
        let tol = CMTime(seconds: min(0.5, duration / 20), preferredTimescale: 600)
        gen.requestedTimeToleranceBefore = tol
        gen.requestedTimeToleranceAfter = tol
        let n = frameCount(duration)
        var out: [Frame] = []
        for i in 0..<n {
            let t = duration * (Double(i) + 0.5) / Double(n)
            guard let cg = try? await gen.image(at: CMTime(seconds: t, preferredTimescale: 600)).image,
                  let jpeg = jpeg(cg, quality: 0.85) else { continue }
            out.append(Frame(time: t, jpeg: jpeg))
        }
        return out
    }

    static func jpeg(_ image: CGImage, quality: Double) -> Data? {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? data as Data : nil
    }

    /// 다시 인코딩한 영상의 크기: 긴 변 1280 이하(키우지 않음), 짝수
    static func outputSize(_ natural: CGSize) -> CGSize {
        let w = abs(natural.width), h = abs(natural.height)
        let scale = min(1, maxSide / max(w, h, 1))
        func even(_ v: CGFloat) -> CGFloat { max(2, (v * scale / 2).rounded() * 2) }
        return CGSize(width: even(w), height: even(h))
    }

    /// 다시 인코딩(H.264 + AAC, mp4). progress: 0~1(영상 시각 기준)
    static func transcode(_ src: URL, to dst: URL, progress: @escaping @Sendable (Double) -> Void = { _ in }) async throws {
        let asset = AVURLAsset(url: src)
        guard let vTrack = try await asset.loadTracks(withMediaType: .video).first else { throw Failure.noVideo }
        let aTrack = try await asset.loadTracks(withMediaType: .audio).first
        let (natural, transform) = try await vTrack.load(.naturalSize, .preferredTransform)
        let total = try await asset.load(.duration).seconds
        try? FileManager.default.removeItem(at: dst)

        let reader = try AVAssetReader(asset: asset)
        let writer = try AVAssetWriter(outputURL: dst, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true

        let size = outputSize(natural)
        let vOut = AVAssetReaderTrackOutput(track: vTrack, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        ])
        guard reader.canAdd(vOut) else { throw Failure.failed(String(localized: "영상을 읽지 못했어요")) }
        reader.add(vOut)
        let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: size.width,
            AVVideoHeightKey: size.height,
            AVVideoScalingModeKey: AVVideoScalingModeResizeAspect,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: videoBitrate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoMaxKeyFrameIntervalDurationKey: 2,
            ],
        ])
        vIn.transform = transform
        vIn.expectsMediaDataInRealTime = false
        writer.add(vIn)

        var pairs: [(AVAssetReaderOutput, AVAssetWriterInput)] = [(vOut, vIn)]
        if let aTrack {
            let aOut = AVAssetReaderTrackOutput(track: aTrack, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM])
            var ch = 2   // 원본 채널 수(모노면 모노), 많아도 둘
            if let fd = try? await aTrack.load(.formatDescriptions).first,
               let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(fd)?.pointee {
                ch = min(2, max(1, Int(asbd.mChannelsPerFrame)))
            }
            let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVNumberOfChannelsKey: ch,
                AVSampleRateKey: 44_100,
                AVEncoderBitRateKey: audioBitrate,
            ])
            aIn.expectsMediaDataInRealTime = false
            if reader.canAdd(aOut), writer.canAdd(aIn) {
                reader.add(aOut)
                writer.add(aIn)
                pairs.append((aOut, aIn))
            }
        }

        guard reader.startReading() else { throw Failure.failed(reader.error?.localizedDescription ?? String(localized: "영상을 읽지 못했어요")) }
        guard writer.startWriting() else { throw Failure.failed(writer.error?.localizedDescription ?? String(localized: "영상을 만들지 못했어요")) }
        writer.startSession(atSourceTime: .zero)

        // 트랙마다 자기 줄에서 받아 넘기고, 모두 끝나면 마무리(취소되면 읽기를 멈춤)
        let box = TranscodeBox(reader: reader)
        await withTaskCancellationHandler {
            await withTaskGroup(of: Void.self) { group in
                for (n, (out, input)) in pairs.enumerated() {
                    group.addTask {
                        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                            let q = DispatchQueue(label: "video-prep-\(n)")
                            input.requestMediaDataWhenReady(on: q) {
                                while input.isReadyForMoreMediaData {
                                    guard box.reading, let sample = out.copyNextSampleBuffer() else {
                                        input.markAsFinished()
                                        c.resume()
                                        return
                                    }
                                    if n == 0, total > 0 {
                                        progress(min(1, CMSampleBufferGetPresentationTimeStamp(sample).seconds / total))
                                    }
                                    if !input.append(sample) {
                                        box.stop()
                                        input.markAsFinished()
                                        c.resume()
                                        return
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } onCancel: {
            box.stop()
        }
        if Task.isCancelled {
            writer.cancelWriting()
            throw CancellationError()
        }
        if reader.status == .failed || writer.status == .failed {
            writer.cancelWriting()
            throw Failure.failed((writer.error ?? reader.error)?.localizedDescription ?? String(localized: "영상을 만들지 못했어요"))
        }
        await writer.finishWriting()
        guard writer.status == .completed else {
            throw Failure.failed(writer.error?.localizedDescription ?? String(localized: "영상을 만들지 못했어요"))
        }
        progress(1)
    }

    /// AI 에게 넘길 영상 묶음 글. 앱은 이 글을 말풍선에서 영상 칸으로 보여 준다(VideoTokens).
    /// 장면은 '@경로'(사진으로 들어감), 영상 파일은 '@' 없이(Claude Code 가 영상 파일을 글로 읽으려 하지 않게)
    static func block(path: String, duration: Double, frames: [(time: Double, path: String)], speech: String?) -> String {
        var lines = ["[video \(path) · \(clock(duration))]"]
        if !frames.isEmpty {
            lines.append("frames \(frames.map { clock($0.time) }.joined(separator: " ")): " + frames.map { "@\($0.path)" }.joined(separator: " "))
        }
        if let speech, !speech.isEmpty { lines.append("speech: \(speech)") }
        lines.append("[/video]")
        return lines.joined(separator: "\n")
    }
}

/// 다시 인코딩을 멈추는 표시(여러 줄에서 읽음)
private final class TranscodeBox: @unchecked Sendable {
    private let lock = NSLock()
    private var stopped = false
    let reader: AVAssetReader
    init(reader: AVAssetReader) { self.reader = reader }
    var reading: Bool { lock.lock(); defer { lock.unlock() }; return !stopped }
    func stop() {
        lock.lock(); stopped = true; lock.unlock()
        reader.cancelReading()
    }
}

/// 말풍선에서 영상 묶음 글(VideoPrep.block)을 찾아 영상 칸으로 보여 주기 위한 도구
enum VideoTokens {
    struct Block: Equatable {
        let path: String
        let duration: String
        let frames: [String]
        let speech: String
    }

    private static let block = try! NSRegularExpression(
        pattern: #"\[video (\S+) · (\d+:\d\d)\]\n(.*?)\n?\[/video\]\s*"#, options: [.dotMatchesLineSeparators])
    private static let framePath = try! NSRegularExpression(pattern: #"@(\S+)"#)

    /// 글에서 영상 묶음을 뽑고 나머지 글을 돌려준다(장면 사진 경로는 나머지 글에 남기지 않음)
    static func split(_ text: String) -> (blocks: [Block], text: String) {
        guard text.contains("[video ") else { return ([], text) }
        let ns = text as NSString
        var blocks: [Block] = []
        for m in block.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            let body = ns.substring(with: m.range(at: 3))
            var frames: [String] = []
            var speech: [String] = []
            var inSpeech = false
            for line in body.components(separatedBy: "\n") {
                if line.hasPrefix("frames ") {
                    let l = line as NSString
                    frames += framePath.matches(in: line, range: NSRange(location: 0, length: l.length)).map { l.substring(with: $0.range(at: 1)) }
                    inSpeech = false
                } else if line.hasPrefix("speech: ") {
                    speech.append(String(line.dropFirst(8)))
                    inSpeech = true
                } else if inSpeech {
                    speech.append(line)
                }
            }
            blocks.append(Block(path: ns.substring(with: m.range(at: 1)), duration: ns.substring(with: m.range(at: 2)),
                                frames: frames, speech: speech.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)))
        }
        let rest = block.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: ns.length), withTemplate: "")
        return (blocks, rest)
    }
}
