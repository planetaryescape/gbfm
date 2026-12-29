extension AudioModule {
  public func fixtureEnableSystemEvents() {
    setupInterruptionHandling()
  }

  public func fixtureSetAudioActive(_ active: Bool) throws {
    try setIsAudioActive(active)
  }

  public func fixtureActivityCount() -> Int {
    sessionQueue.sync { audioSessionActivityKeepers.count }
  }

  public func runExternalSessionFixture() {
    let output = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("gbfm-session-fixture.json")
    var checks: [String: Bool] = [:]
    func finish() {
      let data = try? JSONSerialization.data(withJSONObject: checks, options: [.sortedKeys])
      try? data?.write(to: output)
    }
    do {
      let url = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("gbfm-session-silence.wav")
      let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44100 * 4)!
      buffer.frameLength = buffer.frameCapacity
      buffer.floatChannelData?[0].initialize(repeating: 0, count: Int(buffer.frameLength))
      let file = try AVAudioFile(forWriting: url, settings: format.settings)
      try file.write(from: buffer)
      try AVAudioSession.sharedInstance().setCategory(.playback)
      let publicPlayer = AudioPlayer(AVPlayer(url: url), interval: 0.5)
      publicPlayer.keepAudioSessionActive = true
      registry.add(publicPlayer)
      publicPlayer.play(at: 1)
      activateSession(for: publicPlayer)
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
        checks["public_player_playing"] = publicPlayer.isPlaying
        let transitionStarted = DispatchTime.now().uptimeNanoseconds
        publicPlayer.ref.pause()
        self.registry.remove(publicPlayer)
        self.unregisterAudioSessionActivityKeeper(publicPlayer.id)
        guard let privateLease = self.acquireExternalAudioSessionActivity() else {
          checks["private_acquired"] = false
          finish()
          return
        }
        checks["private_acquired"] = true
        checks["public_to_private_under_100ms"] =
          DispatchTime.now().uptimeNanoseconds - transitionStarted < 100_000_000
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
          checks["public_to_private_over_100ms"] = self.sessionQueue.sync {
            self.sessionIsActive && self.audioSessionActivityKeepers.contains(privateLease)
          }
          let nextPublic = AudioPlayer(AVPlayer(url: url), interval: 0.5)
          nextPublic.keepAudioSessionActive = true
          self.registry.add(nextPublic)
          nextPublic.play(at: 1)
          self.activateSession(for: nextPublic)
          self.releaseExternalAudioSessionActivity(privateLease)
          self.releaseExternalAudioSessionActivity(privateLease)
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            checks["private_clear_preserves_public_keeper"] = self.sessionQueue.sync {
              self.sessionIsActive && self.audioSessionActivityKeepers.contains(nextPublic.id)
            }
            checks["private_to_public_playing"] = nextPublic.isPlaying
            nextPublic.ref.pause()
            self.registry.remove(nextPublic)
            self.unregisterAudioSessionActivityKeeper(nextPublic.id)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
              checks["idle_deactivated"] = self.sessionQueue.sync { !self.sessionIsActive }
              do {
                try self.setIsAudioActive(false)
                checks["disabled_denies_acquisition"] = self.acquireExternalAudioSessionActivity() == nil
                try self.setIsAudioActive(true)
                if let lease = self.acquireExternalAudioSessionActivity() {
                  checks["reenabled_allows_acquisition"] = self.isExternalAudioSessionActivityValid(lease)
                  self.releaseExternalAudioSessionActivity(lease)
                  DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                    checks["private_to_idle"] = self.sessionQueue.sync { !self.sessionIsActive }
                    finish()
                  }
                } else {
                  checks["reenabled_allows_acquisition"] = false
                  finish()
                }
              } catch {
                checks["explicit_audio_enable_disable"] = false
                finish()
              }
            }
          }
        }
      }
    } catch {
      checks["fixture_setup"] = false
      finish()
    }
  }
}
