import AVFoundation
import ExpoAudio
import Foundation

struct PrivatePreviewStatus {
  let isLoaded: Bool
  let playing: Bool
  let didJustFinish: Bool
  let currentTime: Double
  let duration: Double
  let isBuffering: Bool
  let error: String?
}

final class PrivatePreviewPlayer {
  private let player = AVPlayer()
  private let loader: PrivatePreviewResourceLoader
  private let asset: AVURLAsset
  private let emit: (PrivatePreviewStatus) -> Void
  private let remoteControls = PrivatePreviewRemoteControls()
  private let activityLease: PrivatePreviewActivityLease
  private var timeObserver: Any?
  private var endObserver: NSObjectProtocol?
  private var sessionObservers: [NSObjectProtocol] = []
  private var resumeAfterInterruption = false
  private var wantsPlayback = false
  private var observations: [NSKeyValueObservation] = []
  private var closed = false

  init(session: PrivatePreviewSession, audio: AudioModule, emit: @escaping (PrivatePreviewStatus) -> Void) {
    self.emit = emit
    activityLease = PrivatePreviewActivityLease(
      acquire: { audio.acquireExternalAudioSessionActivity() },
      release: { audio.releaseExternalAudioSessionActivity($0) },
      isValid: { audio.isExternalAudioSessionActivityValid($0) }
    )
    loader = PrivatePreviewResourceLoader(fetch: session.range)
    asset = AVURLAsset(url: URL(string: "gbfm-private-preview://media/audio")!)
    asset.resourceLoader.setDelegate(
      loader,
      queue: DispatchQueue(label: "fm.goosebumps.private-preview.av-loader")
    )
    let item = AVPlayerItem(asset: asset)
    player.replaceCurrentItem(with: item)
    observations.append(item.observe(\.status, options: [.new]) { [weak self] _, _ in
      self?.sendStatus()
    })
    observations.append(player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
      self?.sendStatus()
    })
    timeObserver = player.addPeriodicTimeObserver(
      forInterval: CMTime(seconds: 0.5, preferredTimescale: 600),
      queue: .main
    ) { [weak self] _ in self?.sendStatus() }
    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in self?.sendStatus(didFinish: true) }
    #if os(iOS)
    let center = NotificationCenter.default
    sessionObservers.append(center.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      self?.handleInterruption(notification)
    })
    sessionObservers.append(center.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      guard let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
      self?.pause()
    })
    sessionObservers.append(center.addObserver(
      forName: AudioModule.externalAudioDisabledNotification,
      object: nil,
      queue: .main
    ) { [weak self, weak audio] notification in
      guard let audio, notification.object as? AudioModule === audio else { return }
      self?.pause()
    })
    #endif
    remoteControls.activate(
      play: { [weak self] in
        guard let self else { return .commandFailed }
        do {
          try self.play()
          return .success
        } catch {
          return .commandFailed
        }
      },
      pause: { [weak self] in
        guard let self else { return .commandFailed }
        self.pause()
        return .success
      },
      seek: { [weak self] seconds in
        guard let self, seconds.isFinite, seconds >= 0 else { return .commandFailed }
        self.seek(seconds: seconds) { _ in }
        return .success
      }
    )
  }

  func play() throws {
    guard !closed else { return }
    guard player.currentItem?.status != .failed else {
      throw NSError(domain: "PrivatePreviewMediaUnavailable", code: 1)
    }
    guard activityLease.start() else {
      throw NSError(domain: "PrivatePreviewAudioSession", code: 1)
    }
    wantsPlayback = true
    player.play()
  }

  func pause() {
    guard !closed else { return }
    wantsPlayback = false
    resumeAfterInterruption = false
    player.pause()
    activityLease.stop()
  }

  func seek(seconds: Double, completion: @escaping (PrivatePreviewStatus?) -> Void) {
    guard !closed, seconds.isFinite, seconds >= 0 else {
      completion(nil)
      return
    }
    player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600)) { [weak self] finished in
      DispatchQueue.main.async {
        guard let self, finished, !self.closed else {
          completion(nil)
          return
        }
        completion(self.publishStatus())
      }
    }
  }

  func setVolume(_ volume: Float, muted: Bool) {
    guard !closed else { return }
    player.volume = max(0, min(1, volume))
    player.isMuted = muted
  }

  func cancel() {
    guard !closed else { return }
    closed = true
    wantsPlayback = false
    resumeAfterInterruption = false
    remoteControls.cancel()
    loader.cancel()
    player.pause()
    activityLease.stop()
    player.replaceCurrentItem(with: nil)
    if let timeObserver { player.removeTimeObserver(timeObserver) }
    if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
    sessionObservers.forEach { NotificationCenter.default.removeObserver($0) }
    sessionObservers.removeAll()
    timeObserver = nil
    endObserver = nil
    observations.removeAll()
  }

  private func sendStatus(didFinish: Bool = false) {
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.closed else { return }
      _ = self.publishStatus(didFinish: didFinish)
    }
  }

  #if os(iOS)
  private func handleInterruption(_ notification: Notification) {
    guard !closed,
          let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
    switch type {
    case .began:
      resumeAfterInterruption = wantsPlayback
      if resumeAfterInterruption { player.pause() }
    case .ended:
      let rawOptions = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
      let shouldResume = resumeAfterInterruption &&
        AVAudioSession.InterruptionOptions(rawValue: rawOptions).contains(.shouldResume)
      resumeAfterInterruption = false
      if shouldResume {
        do { try play() } catch {
          wantsPlayback = false
          activityLease.stop()
        }
      } else {
        wantsPlayback = false
        activityLease.stop()
      }
    @unknown default:
      break
    }
  }
  #endif

  private func publishStatus(didFinish: Bool = false) -> PrivatePreviewStatus {
    let item = player.currentItem
    if didFinish || item?.status == .failed {
      wantsPlayback = false
      resumeAfterInterruption = false
      activityLease.stop()
    }
    let position = player.currentTime().seconds
    let duration = item?.duration.seconds ?? 0
    let status = PrivatePreviewStatus(
      isLoaded: item?.status == .readyToPlay,
      playing: player.timeControlStatus == .playing,
      didJustFinish: didFinish,
      currentTime: position.isFinite ? position : 0,
      duration: duration.isFinite ? duration : 0,
      isBuffering: player.timeControlStatus == .waitingToPlayAtSpecifiedRate,
      error: item?.status == .failed ? "media_unavailable" : nil
    )
    remoteControls.update(position: status.currentTime, duration: status.duration, playing: status.playing)
    emit(status)
    return status
  }

}
