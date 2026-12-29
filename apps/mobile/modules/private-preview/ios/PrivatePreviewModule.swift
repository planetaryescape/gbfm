import ExpoModulesCore
import ExpoAudio
import Foundation

public final class PrivatePreviewModule: Module {
  private var session: PrivatePreviewSession?
  private var player: PrivatePreviewPlayer?
  private var generation: String?

  public func definition() -> ModuleDefinition {
    Name("PrivatePreview")

    Constants {
      ["coordinatedSessionVersion": 1]
    }

    Events("status")

    AsyncFunction("begin") { (api: String, media: String, origin: String) throws -> String in
      self.clear()
      guard let apiURL = URL(string: api),
            let mediaURL = URL(string: media),
            var endpoint = URLComponents(url: mediaURL, resolvingAgainstBaseURL: false) else {
        throw self.failure("invalid_url")
      }
      endpoint.path = "/preview-session"
      endpoint.query = nil
      endpoint.fragment = nil
      guard let sessionURL = endpoint.url else { throw self.failure("invalid_url") }
      let requests = try PrivatePreviewRequests(
        apiURL: apiURL,
        mediaURL: mediaURL,
        sessionURL: sessionURL,
        origin: origin
      )
      let generation = UUID().uuidString
      self.session = PrivatePreviewSession(requests: requests, mediaURL: mediaURL)
      self.generation = generation
      return generation
    }.runOnQueue(.main)

    AsyncFunction("grant") { (generation: String, token: String, promise: Promise) in
      guard generation == self.generation, let session = self.session else {
        promise.reject(self.failure("cancelled"))
        return
      }
      session.grant(token: token) { result in
        switch result {
        case .failure(let error):
          promise.reject(self.failure(String(describing: error)))
        case .success(let data):
          guard let json = String(data: data, encoding: .utf8) else {
            promise.reject(self.failure("invalid_response"))
            return
          }
          promise.resolve(json)
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("install") { (generation: String, grant: String, expiresAt: Double, promise: Promise) in
      guard generation == self.generation, let session = self.session, expiresAt.isFinite else {
        promise.reject(self.failure("cancelled"))
        return
      }
      session.install(grant: grant, expiresAt: Date(timeIntervalSince1970: expiresAt / 1000)) { result in
        switch result {
        case .failure(let error):
          promise.reject(self.failure(String(describing: error)))
        case .success:
          promise.resolve(nil)
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("prepare") { (generation: String) throws in
      guard generation == self.generation, let session = self.session else {
        throw self.failure("cancelled")
      }
      guard let audio = self.appContext?.moduleRegistry.get(moduleWithName: "ExpoAudio") as? AudioModule else {
        throw self.failure("audio_session_coordination_unavailable")
      }
      self.player?.cancel()
      self.player = PrivatePreviewPlayer(session: session, audio: audio) { status in
        guard generation == self.generation else { return }
        self.sendEvent("status", [
          "generation": generation,
          "isLoaded": status.isLoaded,
          "playing": status.playing,
          "didJustFinish": status.didJustFinish,
          "currentTime": status.currentTime,
          "duration": status.duration,
          "isBuffering": status.isBuffering,
          "error": status.error.map { $0 as Any } ?? NSNull()
        ])
      }
    }.runOnQueue(.main)

    AsyncFunction("play") { (generation: String) throws in
      guard generation == self.generation, let player = self.player else {
        throw self.failure("cancelled")
      }
      try player.play()
    }.runOnQueue(.main)

    AsyncFunction("pause") { (generation: String) in
      if generation == self.generation { self.player?.pause() }
    }.runOnQueue(.main)

    AsyncFunction("seek") { (generation: String, seconds: Double, promise: Promise) in
      guard generation == self.generation, let player = self.player else {
        promise.reject(self.failure("cancelled"))
        return
      }
      player.seek(seconds: seconds) { status in
        guard generation == self.generation, self.player === player, let status else {
          promise.reject(self.failure("seek_failed"))
          return
        }
        promise.resolve([
          "generation": generation,
          "isLoaded": status.isLoaded,
          "playing": status.playing,
          "didJustFinish": status.didJustFinish,
          "currentTime": status.currentTime,
          "duration": status.duration,
          "isBuffering": status.isBuffering,
          "error": status.error.map { $0 as Any } ?? NSNull()
        ])
      }
    }.runOnQueue(.main)

    AsyncFunction("volume") { (generation: String, volume: Double, muted: Bool) in
      if generation == self.generation, volume.isFinite {
        self.player?.setVolume(Float(volume), muted: muted)
      }
    }.runOnQueue(.main)

    AsyncFunction("clear") { (generation: String) in
      if generation == self.generation { self.clear() }
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async { self.clear() }
    }
  }

  private func clear() {
    generation = nil
    player?.cancel()
    player = nil
    session?.cancel()
    session = nil
  }

  private func failure(_ reason: String) -> Exception {
    Exception(name: "PrivatePreviewFailure", description: reason)
  }

}
