extension PrivatePreviewPlayer {
  fileprivate func fixtureReplaceItem(_ url: URL) {
    if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
    let item = AVPlayerItem(url: url)
    player.replaceCurrentItem(with: item)
    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in self?.sendStatus(didFinish: true) }
  }

  fileprivate var fixturePlaying: Bool {
    player.timeControlStatus == .playing
  }

  fileprivate var fixtureFailed: Bool {
    player.currentItem?.status == .failed
  }

  fileprivate var fixtureTime: Double {
    player.currentTime().seconds
  }

  fileprivate func fixtureSeek(_ seconds: Double, completion: @escaping (Bool) -> Void) {
    player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600), completionHandler: completion)
  }
}

public enum PrivatePlayerSessionFixture {
  public static func run(audio: AudioModule) {
    let output = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("gbfm-private-session-fixture.json")
    let media = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("gbfm-session-silence.wav")
    var checks: [String: Bool] = [:]
    func finish() {
      let data = try? JSONSerialization.data(withJSONObject: checks, options: [.sortedKeys])
      try? data?.write(to: output)
    }
    do {
      let api = URL(string: "https://fixture.invalid")!
      let mediaURL = URL(string: "https://fixture.invalid/user-content/private/silence.wav")!
      let exchange = URL(string: "https://fixture.invalid/preview-session")!
      let requests = try PrivatePreviewRequests(apiURL: api, mediaURL: mediaURL, sessionURL: exchange, origin: "https://fixture.invalid")
      let session = PrivatePreviewSession(requests: requests, mediaURL: mediaURL)
      var didFinish = false
      let privatePlayer = PrivatePreviewPlayer(session: session, audio: audio) { status in
        if status.didJustFinish { didFinish = true }
      }
      privatePlayer.fixtureReplaceItem(media)
      try privatePlayer.play()
      try privatePlayer.play()
      checks["repeated_play_one_keeper"] = audio.fixtureActivityCount() == 1
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
        checks["private_playing"] = privatePlayer.fixturePlaying
        let center = NotificationCenter.default
        let systemSession = AVAudioSession.sharedInstance()
        center.post(name: AVAudioSession.interruptionNotification, object: systemSession, userInfo: [
          AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue
        ])
        checks["interruption_pauses"] = !privatePlayer.fixturePlaying
        center.post(name: AVAudioSession.interruptionNotification, object: systemSession, userInfo: [
          AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.ended.rawValue,
          AVAudioSessionInterruptionOptionKey: AVAudioSession.InterruptionOptions.shouldResume.rawValue
        ])
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
          checks["interruption_resumes_prior_intent"] = privatePlayer.fixturePlaying
          center.post(name: AVAudioSession.interruptionNotification, object: systemSession, userInfo: [
            AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue
          ])
          center.post(name: AVAudioSession.interruptionNotification, object: systemSession, userInfo: [
            AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.ended.rawValue
          ])
          checks["interruption_without_resume_stays_paused"] =
            !privatePlayer.fixturePlaying && audio.fixtureActivityCount() == 0
          privatePlayer.pause()
          center.post(name: AVAudioSession.interruptionNotification, object: systemSession, userInfo: [
            AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue
          ])
          center.post(name: AVAudioSession.interruptionNotification, object: systemSession, userInfo: [
            AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.ended.rawValue,
            AVAudioSessionInterruptionOptionKey: AVAudioSession.InterruptionOptions.shouldResume.rawValue
          ])
          checks["paused_interruption_does_not_resume"] = !privatePlayer.fixturePlaying
          do {
            try privatePlayer.play()
            center.post(name: AVAudioSession.routeChangeNotification, object: systemSession, userInfo: [
              AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
            ])
            checks["unplug_pauses_and_releases"] = !privatePlayer.fixturePlaying && audio.fixtureActivityCount() == 0
            try privatePlayer.play()
            try audio.fixtureSetAudioActive(false)
            checks["disable_stops_and_releases"] = !privatePlayer.fixturePlaying && audio.fixtureActivityCount() == 0
            do {
              try privatePlayer.play()
              checks["disabled_denies_play"] = false
            } catch {
              checks["disabled_denies_play"] = true
            }
            try audio.fixtureSetAudioActive(true)
            try privatePlayer.play()
            privatePlayer.fixtureSeek(3.7) { seekFinished in
              DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                checks["end_seek_finished"] = seekFinished
                checks["end_position_near_end"] = privatePlayer.fixtureTime >= 3.5
                checks["end_notification"] = didFinish
                checks["end_keeper_released"] = audio.fixtureActivityCount() == 0
                checks["end_releases"] = seekFinished && didFinish && audio.fixtureActivityCount() == 0
                privatePlayer.fixtureReplaceItem(media)
                do {
                  try privatePlayer.play()
                  privatePlayer.cancel()
                  privatePlayer.cancel()
                  checks["cancel_releases_once"] = audio.fixtureActivityCount() == 0
                  let failedPlayer = PrivatePreviewPlayer(session: session, audio: audio) { _ in }
                  try? failedPlayer.play()
                  DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    checks["failed_media_releases"] = failedPlayer.fixtureFailed && audio.fixtureActivityCount() == 0
                    failedPlayer.cancel()
                    let seekPlayer = PrivatePreviewPlayer(session: session, audio: audio) { _ in }
                    seekPlayer.fixtureReplaceItem(media)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                      var firstStatus: PrivatePreviewStatus?
                      var secondStatus: PrivatePreviewStatus?
                      seekPlayer.seek(seconds: 1.0) { status in firstStatus = status }
                      seekPlayer.seek(seconds: 2.0) { status in secondStatus = status }
                      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                        checks["superseded_seek_returns_status"] =
                          firstStatus != nil && secondStatus != nil && !seekPlayer.fixtureFailed
                        seekPlayer.cancel()
                        seekPlayer.seek(seconds: 1.0) { status in
                          checks["closed_seek_returns_nil"] = status == nil
                        }
                        session.grant(token: "") { result in
                          DispatchQueue.main.async {
                            if case .failure(.denied) = result {
                              checks["denied_grant_has_no_keeper"] = audio.fixtureActivityCount() == 0
                            } else {
                              checks["denied_grant_has_no_keeper"] = false
                            }
                            session.cancel()
                            finish()
                          }
                        }
                      }
                    }
                  }
                } catch {
                  checks["cancel_setup"] = false
                  session.cancel()
                  finish()
                }
              }
            }
          } catch {
            checks["transition_operation"] = false
            privatePlayer.cancel()
            session.cancel()
            finish()
          }
        }
      }
    } catch {
      checks["fixture_setup"] = false
      finish()
    }
  }
}
