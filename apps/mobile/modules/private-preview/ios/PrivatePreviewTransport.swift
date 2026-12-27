import Foundation

enum PrivatePreviewTransportError: Error {
  case cancelled
  case invalidRequest
  case redirect
  case invalidResponse
  case responseTooLarge
  case network
}

struct PrivatePreviewResponse {
  let status: Int
  let headers: [AnyHashable: Any]
  let data: Data
}

final class PrivatePreviewTransport: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate {
  private final class Pending {
    let expectedURL: URL
    let maximumBytes: Int
    let completion: (Result<PrivatePreviewResponse, PrivatePreviewTransportError>) -> Void
    var data = Data()
    var response: HTTPURLResponse?
    var failure: PrivatePreviewTransportError?

    init(
      expectedURL: URL,
      maximumBytes: Int,
      completion: @escaping (Result<PrivatePreviewResponse, PrivatePreviewTransportError>) -> Void
    ) {
      self.expectedURL = expectedURL
      self.maximumBytes = maximumBytes
      self.completion = completion
    }
  }

  private let lock = NSLock()
  private var pending: [Int: Pending] = [:]
  private var closed = false
  private var ownedSession: URLSession?

  override init() {
    super.init()
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCredentialStorage = nil
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    ownedSession = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
  }

  @discardableResult
  func request(
    _ request: URLRequest,
    maximumBytes: Int,
    completion: @escaping (Result<PrivatePreviewResponse, PrivatePreviewTransportError>) -> Void
  ) -> URLSessionDataTask? {
    guard let url = request.url, maximumBytes > 0 else {
      completion(.failure(.invalidRequest))
      return nil
    }
    lock.lock()
    guard !closed, let session = ownedSession else {
      lock.unlock()
      completion(.failure(.cancelled))
      return nil
    }
    let task = session.dataTask(with: request)
    pending[task.taskIdentifier] = Pending(
      expectedURL: url,
      maximumBytes: maximumBytes,
      completion: completion
    )
    lock.unlock()
    task.resume()
    return task
  }

  func cancel() {
    lock.lock()
    guard !closed else {
      lock.unlock()
      return
    }
    closed = true
    let session = ownedSession
    ownedSession = nil
    lock.unlock()
    session?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    lock.lock()
    pending[task.taskIdentifier]?.failure = .redirect
    lock.unlock()
    completionHandler(nil)
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    lock.lock()
    guard let state = pending[dataTask.taskIdentifier],
          let http = response as? HTTPURLResponse,
          http.url == state.expectedURL,
          !(300...399).contains(http.statusCode) else {
      pending[dataTask.taskIdentifier]?.failure = .invalidResponse
      lock.unlock()
      completionHandler(.cancel)
      return
    }
    state.response = http
    lock.unlock()
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock()
    guard let state = pending[dataTask.taskIdentifier] else {
      lock.unlock()
      return
    }
    if data.count > state.maximumBytes - state.data.count {
      state.failure = .responseTooLarge
      lock.unlock()
      dataTask.cancel()
      return
    }
    state.data.append(data)
    lock.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let state = pending.removeValue(forKey: task.taskIdentifier)
    let isClosed = closed
    lock.unlock()
    guard let state else { return }
    if isClosed {
      state.completion(.failure(.cancelled))
    } else if let failure = state.failure {
      state.completion(.failure(failure))
    } else if error != nil {
      state.completion(.failure(.network))
    } else if let response = state.response {
      state.completion(.success(PrivatePreviewResponse(
        status: response.statusCode,
        headers: response.allHeaderFields,
        data: state.data
      )))
    } else {
      state.completion(.failure(.invalidResponse))
    }
  }
}
