import Foundation

enum PrivatePreviewSessionError: Error {
  case cancelled
  case denied
  case expired
  case invalidExchange
  case transport
}

private final class PrivatePreviewRangeCancellation {
  private let lock = NSLock()
  private var task: URLSessionDataTask?
  private var cancelled = false

  func install(_ task: URLSessionDataTask?) {
    lock.lock()
    if cancelled {
      lock.unlock()
      task?.cancel()
      return
    }
    self.task = task
    lock.unlock()
  }

  func cancel() {
    lock.lock()
    cancelled = true
    let task = self.task
    self.task = nil
    lock.unlock()
    task?.cancel()
  }
}

final class PrivatePreviewSession {
  private let queue = DispatchQueue(label: "fm.goosebumps.private-preview.session")
  private let transport = PrivatePreviewTransport()
  private let requests: PrivatePreviewRequests
  private let mediaURL: URL
  private var cookie: String?
  private var expiresAt: Date?
  private var closed = false
  private var installGeneration = 0

  init(requests: PrivatePreviewRequests, mediaURL: URL) {
    self.requests = requests
    self.mediaURL = mediaURL
  }

  func grant(
    token: String,
    completion: @escaping (Result<Data, PrivatePreviewSessionError>) -> Void
  ) {
    queue.async {
      guard !self.closed else {
        completion(.failure(.cancelled))
        return
      }
      do {
        let request = try self.requests.grant(token: token)
        self.transport.request(request, maximumBytes: 16_384) { result in
          self.queue.async {
            guard !self.closed else {
              completion(.failure(.cancelled))
              return
            }
            switch result {
            case .failure:
              completion(.failure(.transport))
            case .success(let response):
              if response.status == 401 || response.status == 403 {
                completion(.failure(.denied))
                return
              }
              guard response.status == 200 else {
                completion(.failure(.transport))
                return
              }
              completion(.success(response.data))
            }
          }
        }
      } catch {
        completion(.failure(.denied))
      }
    }
  }

  func install(
    grant: String,
    expiresAt: Date,
    completion: @escaping (Result<Void, PrivatePreviewSessionError>) -> Void
  ) {
    queue.async {
      guard !self.closed else {
        completion(.failure(.cancelled))
        return
      }
      guard expiresAt > Date() else {
        completion(.failure(.expired))
        return
      }
      self.installGeneration += 1
      let generation = self.installGeneration
      do {
        let request = try self.requests.exchange(grant: grant)
        self.transport.request(request, maximumBytes: 8192) { result in
          self.queue.async {
            guard !self.closed, self.installGeneration == generation else {
              completion(.failure(.cancelled))
              return
            }
            guard expiresAt > Date() else {
              completion(.failure(.expired))
              return
            }
            switch result {
            case .failure:
              completion(.failure(.transport))
            case .success(let response):
              do {
                let cookie = try privatePreviewCookie(
                  response: response,
                  grant: grant,
                  mediaURL: self.mediaURL
                )
                self.cookie = cookie
                self.expiresAt = expiresAt
                completion(.success(()))
              } catch {
                completion(.failure(.invalidExchange))
              }
            }
          }
        }
      } catch {
        completion(.failure(.invalidExchange))
      }
    }
  }

  @discardableResult
  func range(
    start: Int64,
    length: Int64,
    completion: @escaping (Result<PrivatePreviewResponse, Error>) -> Void
  ) -> () -> Void {
    let cancellation = PrivatePreviewRangeCancellation()
    queue.async {
      guard !self.closed else {
        completion(.failure(PrivatePreviewSessionError.cancelled))
        return
      }
      guard let cookie = self.cookie, let expiresAt = self.expiresAt, expiresAt > Date() else {
        self.cookie = nil
        self.expiresAt = nil
        completion(.failure(PrivatePreviewSessionError.expired))
        return
      }
      do {
        let request = try self.requests.range(cookie: cookie, start: start, length: length)
        let task = self.transport.request(request, maximumBytes: Int(length)) { result in
          self.queue.async {
            guard !self.closed else {
              completion(.failure(PrivatePreviewSessionError.cancelled))
              return
            }
            switch result {
            case .failure:
              completion(.failure(PrivatePreviewSessionError.transport))
            case .success(let response):
              if response.status == 401 || response.status == 403 {
                completion(.failure(PrivatePreviewSessionError.denied))
              } else {
                completion(.success(response))
              }
            }
          }
        }
        cancellation.install(task)
      } catch {
        completion(.failure(error))
      }
    }
    return cancellation.cancel
  }

  func cancel() {
    queue.sync {
      guard !self.closed else { return }
      self.closed = true
      self.cookie = nil
      self.expiresAt = nil
      self.transport.cancel()
    }
  }
}
