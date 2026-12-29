import Foundation
import MediaPlayer

@main
enum RemoteOwnershipFixture {
  static func main() {
    let own = [
      MPNowPlayingInfoPropertyExternalContentIdentifier: "private-owner",
      MPMediaItemPropertyTitle: "Private preview"
    ]
    let publicInfo = [MPMediaItemPropertyTitle: "Public fixture"]
    let replacement = [
      MPNowPlayingInfoPropertyExternalContentIdentifier: "other-owner",
      MPMediaItemPropertyTitle: "Public fixture"
    ]
    precondition(PrivatePreviewRemoteControls.owns(own, identifier: "private-owner"))
    precondition(!PrivatePreviewRemoteControls.owns(publicInfo, identifier: "private-owner"))
    precondition(!PrivatePreviewRemoteControls.owns(replacement, identifier: "private-owner"))
    precondition(!PrivatePreviewRemoteControls.owns(nil, identifier: "private-owner"))
    precondition(PrivatePreviewRemoteControls.mayClaim(nil))
    precondition(PrivatePreviewRemoteControls.mayClaim([:]))
    precondition(!PrivatePreviewRemoteControls.mayClaim(publicInfo))
    precondition(!PrivatePreviewRemoteControls.mayClaim(replacement))

    let center = MPNowPlayingInfoCenter.default()
    let commands = MPRemoteCommandCenter.shared()
    center.nowPlayingInfo = nil
    commands.playCommand.isEnabled = false
    commands.pauseCommand.isEnabled = false
    commands.changePlaybackPositionCommand.isEnabled = false

    let claimed = PrivatePreviewRemoteControls()
    claimed.activate(
      play: { .success },
      pause: { .success },
      seek: { _ in .success }
    )
    precondition(commands.playCommand.isEnabled)
    precondition(commands.pauseCommand.isEnabled)
    precondition(commands.changePlaybackPositionCommand.isEnabled)
    precondition(center.nowPlayingInfo?[MPMediaItemPropertyTitle] as? String == "Private preview")
    claimed.cancel()

    center.nowPlayingInfo = publicInfo
    commands.playCommand.isEnabled = false
    commands.pauseCommand.isEnabled = false
    commands.changePlaybackPositionCommand.isEnabled = false
    let blocked = PrivatePreviewRemoteControls()
    blocked.activate(
      play: { .success },
      pause: { .success },
      seek: { _ in .success }
    )
    precondition(!commands.playCommand.isEnabled)
    precondition(!commands.pauseCommand.isEnabled)
    precondition(!commands.changePlaybackPositionCommand.isEnabled)
    precondition(center.nowPlayingInfo?[MPMediaItemPropertyTitle] as? String == "Public fixture")
    blocked.cancel()
    center.nowPlayingInfo = nil

    print("private metadata ownership does not match public or replacement metadata")
  }
}
