import Foundation

final class PrivatePreviewActivityLease {
  private let acquire: () -> String?
  private let release: (String) -> Void
  private let isValid: (String) -> Bool
  private var token: String?

  init(acquire: @escaping () -> String?, release: @escaping (String) -> Void, isValid: @escaping (String) -> Bool) {
    self.acquire = acquire
    self.release = release
    self.isValid = isValid
  }

  func start() -> Bool {
    if let token {
      if isValid(token) { return true }
      stop()
    }
    guard let acquired = acquire() else { return false }
    token = acquired
    return true
  }

  func stop() {
    guard let acquired = token else { return }
    token = nil
    release(acquired)
  }
}
