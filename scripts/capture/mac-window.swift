import AVFoundation
import CoreGraphics
import Darwin
import Foundation
import ScreenCaptureKit

private enum RecorderError: Int32, Error {
    case invalidArguments = 2
    case permissionRequired = 20
    case windowUnavailable = 21
    case recordingFailed = 22
    case unsupportedOS = 23
}

@available(macOS 15.0, *)
private final class RecorderEvents: NSObject, SCStreamDelegate, SCRecordingOutputDelegate {
    struct State {
        var startedAt: Date?
        var finished = false
        var failed = false
    }

    private let lock = NSLock()
    private var state = State()

    var snapshot: State {
        lock.withLock { state }
    }

    func recordingOutputDidStartRecording(_ recordingOutput: SCRecordingOutput) {
        lock.withLock { state.startedAt = Date() }
    }

    func recordingOutputDidFinishRecording(_ recordingOutput: SCRecordingOutput) {
        lock.withLock { state.finished = true }
    }

    func recordingOutput(_ recordingOutput: SCRecordingOutput, didFailWithError error: any Error) {
        lock.withLock { state.failed = true }
    }

    func stream(_ stream: SCStream, didStopWithError error: any Error) {
        lock.withLock { state.failed = true }
    }
}

@main
struct MacWindowRecorder {
    static func main() async {
        umask(0o077)
        do {
            guard #available(macOS 15.0, *) else { throw RecorderError.unsupportedOS }
            try await run(Array(CommandLine.arguments.dropFirst()))
        } catch let error as RecorderError {
            exit(error.rawValue)
        } catch {
            exit(CGPreflightScreenCaptureAccess()
                 ? RecorderError.recordingFailed.rawValue : RecorderError.permissionRequired.rawValue)
        }
    }

    @available(macOS 15.0, *)
    private static func windows(_ bundle: String) async throws -> [SCWindow] {
        guard CGPreflightScreenCaptureAccess() else { throw RecorderError.permissionRequired }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        return content.windows.filter { window in
            window.isOnScreen && window.windowLayer == 0 && window.owningApplication?.bundleIdentifier == bundle
        }
    }

    private static func emit(_ value: Any) throws {
        let data = try JSONSerialization.data(withJSONObject: value)
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([10]))
    }

    @available(macOS 15.0, *)
    private static func run(_ args: [String]) async throws {
        if args.count == 2 && args[0] == "list" {
            let selected = try await windows(args[1])
            try emit(selected.compactMap { window -> [String: Int]? in
                guard let application = window.owningApplication else { return nil }
                return ["windowId": Int(window.windowID), "processId": Int(application.processID)]
            })
            return
        }
        guard args.count == 6, args[0] == "record",
              let process = Int32(args[2]), process > 0,
              let window = UInt32(args[3]), window > 0,
              let duration = Int(args[4]), (500...20000).contains(duration) else {
            throw RecorderError.invalidArguments
        }
        let url = URL(fileURLWithPath: args[5])
        let receipt = try await record(bundle: args[1], process: process, windowID: window,
                                       duration: duration, url: url)
        try emit(receipt)
    }

    @available(macOS 15.0, *)
    private static func record(bundle: String, process: Int32, windowID: UInt32,
                               duration: Int, url: URL) async throws -> [String: String] {
        func selectedWindow() async throws -> SCWindow {
            let visible = try await windows(bundle)
            guard let selected = visible.first(where: {
                $0.windowID == windowID && $0.owningApplication?.processID == process
            }) else { throw RecorderError.windowUnavailable }
            return selected
        }

        let window = try await selectedWindow()
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let scale = CGFloat(filter.pointPixelScale)
        let width = Int((filter.contentRect.width * scale).rounded())
        let height = Int((filter.contentRect.height * scale).rounded())
        guard (2...8192).contains(width), (2...8192).contains(height),
              !FileManager.default.fileExists(atPath: url.path) else { throw RecorderError.recordingFailed }

        let configuration = SCStreamConfiguration()
        configuration.width = width - width % 2
        configuration.height = height - height % 2
        configuration.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        configuration.showsCursor = true
        configuration.capturesAudio = false
        configuration.captureMicrophone = false
        configuration.includeChildWindows = false
        configuration.ignoreShadowsSingleWindow = true
        configuration.preservesAspectRatio = true

        let events = RecorderEvents()
        let stream = SCStream(filter: filter, configuration: configuration, delegate: events)
        let settings = SCRecordingOutputConfiguration()
        settings.outputURL = url
        settings.outputFileType = .mp4
        settings.videoCodecType = .h264
        let output = SCRecordingOutput(configuration: settings, delegate: events)
        try stream.addRecordingOutput(output)
        try await stream.startCapture()
        let clock = ContinuousClock()
        do {
            let startLimit = clock.now + .seconds(5)
            while events.snapshot.startedAt == nil && clock.now < startLimit {
                guard !events.snapshot.failed else { throw RecorderError.recordingFailed }
                try await Task.sleep(for: .milliseconds(25))
            }
            guard let start = events.snapshot.startedAt else { throw RecorderError.recordingFailed }
            FileHandle.standardError.write(Data("recording_started\n".utf8))
            let stopAt = clock.now + .milliseconds(duration)
            while clock.now < stopAt {
                _ = try await selectedWindow()
                guard !events.snapshot.failed && !events.snapshot.finished else {
                    throw RecorderError.recordingFailed
                }
                try await clock.sleep(until: min(stopAt, clock.now + .milliseconds(200)))
            }
            _ = try await selectedWindow()
            try await stream.stopCapture()
            let finishLimit = clock.now + .seconds(5)
            while !events.snapshot.finished && clock.now < finishLimit {
                guard !events.snapshot.failed else { throw RecorderError.recordingFailed }
                try await Task.sleep(for: .milliseconds(25))
            }
            guard events.snapshot.finished, !events.snapshot.failed else { throw RecorderError.recordingFailed }
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let mediaDuration = output.recordedDuration.seconds
            guard mediaDuration.isFinite, mediaDuration > 0 else { throw RecorderError.recordingFailed }
            return ["startedAt": formatter.string(from: start),
                    "endedAt": formatter.string(from: start.addingTimeInterval(mediaDuration))]
        } catch {
            try? await stream.stopCapture()
            throw error
        }
    }
}
