import Foundation

@main
struct ActivityLeaseFixture {
  static func main() {
    var attempts = 0
    var releases: [String] = []
    var valid = true
    let lease = PrivatePreviewActivityLease(
      acquire: {
        attempts += 1
        return attempts == 1 ? nil : "lease-\(attempts)"
      },
      release: { releases.append($0) },
      isValid: { _ in valid }
    )
    precondition(!lease.start())
    lease.stop()
    precondition(releases.isEmpty)
    precondition(lease.start())
    precondition(lease.start())
    precondition(attempts == 2)
    lease.stop()
    lease.stop()
    precondition(releases == ["lease-2"])
    precondition(lease.start())
    valid = false
    precondition(lease.start())
    precondition(releases == ["lease-2", "lease-3"])
    valid = true
    lease.stop()
    precondition(releases == ["lease-2", "lease-3", "lease-4"])
    print("activity lease fixture passed")
  }
}
