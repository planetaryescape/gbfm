import Foundation
import MediaPlayer

final class PrivatePreviewRemoteControls {
  private let identifier = UUID().uuidString
  private let infoCenter = MPNowPlayingInfoCenter.default()
  private let commands = MPRemoteCommandCenter.shared()
  private var targets: [(MPRemoteCommand, Any)] = []

  func activate(
    play: @escaping () -> MPRemoteCommandHandlerStatus,
    pause: @escaping () -> MPRemoteCommandHandlerStatus,
    seek: @escaping (Double) -> MPRemoteCommandHandlerStatus
  ) {
    guard Self.mayClaim(infoCenter.nowPlayingInfo) else { return }
    infoCenter.nowPlayingInfo = [
      MPNowPlayingInfoPropertyExternalContentIdentifier: identifier,
      MPMediaItemPropertyTitle: "Private preview"
    ]
    targets.append((commands.playCommand, commands.playCommand.addTarget { [weak self] _ in
      self?.performOwned(play) ?? .commandFailed
    }))
    targets.append((commands.pauseCommand, commands.pauseCommand.addTarget { [weak self] _ in
      self?.performOwned(pause) ?? .commandFailed
    }))
    targets.append((
      commands.changePlaybackPositionCommand,
      commands.changePlaybackPositionCommand.addTarget { [weak self] event in
        guard let event = event as? MPChangePlaybackPositionCommandEvent else {
          return .commandFailed
        }
        return self?.performOwned { seek(event.positionTime) } ?? .commandFailed
      }
    ))
    commands.playCommand.isEnabled = true
    commands.pauseCommand.isEnabled = true
    commands.changePlaybackPositionCommand.isEnabled = true
  }

  func update(position: Double, duration: Double, playing: Bool) {
    guard Self.owns(infoCenter.nowPlayingInfo, identifier: identifier) else { return }
    var info = infoCenter.nowPlayingInfo ?? [:]
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
    info[MPMediaItemPropertyPlaybackDuration] = duration
    info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1 : 0
    infoCenter.nowPlayingInfo = info
  }

  func cancel() {
    for (command, target) in targets {
      command.removeTarget(target)
    }
    targets.removeAll()
    if Self.owns(infoCenter.nowPlayingInfo, identifier: identifier) {
      infoCenter.nowPlayingInfo = nil
    }
  }

  static func owns(_ info: [String: Any]?, identifier: String) -> Bool {
    (info?[MPNowPlayingInfoPropertyExternalContentIdentifier] as? String) == identifier
  }

  static func mayClaim(_ info: [String: Any]?) -> Bool {
    info == nil || info?.isEmpty == true
  }

  private func performOwned(
    _ action: () -> MPRemoteCommandHandlerStatus
  ) -> MPRemoteCommandHandlerStatus {
    if Thread.isMainThread {
      return Self.owns(infoCenter.nowPlayingInfo, identifier: identifier) ? action() : .commandFailed
    }
    return DispatchQueue.main.sync {
      Self.owns(infoCenter.nowPlayingInfo, identifier: identifier) ? action() : .commandFailed
    }
  }
}
