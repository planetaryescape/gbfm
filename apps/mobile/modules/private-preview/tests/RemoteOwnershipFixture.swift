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
    print("private metadata ownership does not match public or replacement metadata")
  }
}
