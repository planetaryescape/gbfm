import Foundation

func request(
  _ transport: PrivatePreviewTransport,
  path: String,
  method: String = "GET",
  headers: [String: String] = [:]
) -> Result<PrivatePreviewResponse, PrivatePreviewTransportError> {
  var request = URLRequest(url: URL(string: "http://127.0.0.1:3005\(path)")!)
  request.httpMethod = method
  for (name, value) in headers {
    request.setValue(value, forHTTPHeaderField: name)
  }
  let semaphore = DispatchSemaphore(value: 0)
  let lock = NSLock()
  var result: Result<PrivatePreviewResponse, PrivatePreviewTransportError>?
  transport.request(request, maximumBytes: 1024) { value in
    lock.lock()
    result = value
    lock.unlock()
    semaphore.signal()
  }
  guard semaphore.wait(timeout: .now() + 5) == .success else {
    fatalError("fixture timed out")
  }
  lock.lock()
  defer { lock.unlock() }
  return result!
}

func text(_ result: Result<PrivatePreviewResponse, PrivatePreviewTransportError>) -> String {
  guard case .success(let response) = result else { fatalError("fixture request failed") }
  return String(decoding: response.data, as: UTF8.self)
}

@main
enum Fixture {
  static func main() {
    let scoped = try! PrivatePreviewRequests(
      apiURL: URL(string: "https://api.example.test")!,
      mediaURL: URL(string: "https://cdn.example.test/user-content/private/owner/audio/silent.mp3")!,
      sessionURL: URL(string: "https://cdn.example.test/preview-session")!,
      origin: "https://goosebumps.fm"
    )
    let grant = try! scoped.grant(token: "fixture-only")
    precondition(grant.url?.absoluteString == "https://api.example.test/api/upload/preview")
    precondition(grant.value(forHTTPHeaderField: "Authorization") == "Bearer fixture-only")
    let range = try! scoped.range(cookie: "__Secure-gbfm-preview=fixture-only", start: 4, length: 5)
    precondition(range.value(forHTTPHeaderField: "Range") == "bytes=4-8")
    precondition(range.url?.host == "cdn.example.test")
    precondition((try? scoped.range(cookie: "other=fixture", start: 0, length: 1)) == nil)
    precondition((try? scoped.range(cookie: "__Secure-gbfm-preview=x", start: 0, length: 1_048_577)) == nil)
    precondition((try? PrivatePreviewRequests(
      apiURL: URL(string: "https://api.example.test")!,
      mediaURL: URL(string: "https://cdn.example.test/user-content/private/owner/audio/silent.mp3")!,
      sessionURL: URL(string: "https://attacker.example.test/preview-session")!,
      origin: "https://goosebumps.fm"
    )) == nil)
    let mediaURL = URL(string: "https://cdn.example.test/user-content/private/owner/audio/silent.mp3")!
    let exchange = PrivatePreviewResponse(
      status: 204,
      headers: ["Set-Cookie": "__Secure-gbfm-preview=fixture; Path=/user-content/private/owner/audio/silent.mp3; Max-Age=10; HttpOnly; Secure; SameSite=Strict"],
      data: Data()
    )
    precondition(try! privatePreviewCookie(response: exchange, grant: "fixture", mediaURL: mediaURL) == "__Secure-gbfm-preview=fixture")
    precondition((try? privatePreviewCookie(response: exchange, grant: "different", mediaURL: mediaURL)) == nil)
    let partial = PrivatePreviewResponse(
      status: 206,
      headers: ["Content-Range": "bytes 4-8/20"],
      data: Data(repeating: 0, count: 5)
    )
    precondition(try! PrivatePreviewResourceLoader.validate(partial, start: 4, length: 5) == 20)
    precondition((try? PrivatePreviewResourceLoader.validate(partial, start: 5, length: 5)) == nil)
    let full = PrivatePreviewResponse(
      status: 200,
      headers: ["Content-Length": "5"],
      data: Data(repeating: 0, count: 5)
    )
    precondition(try! PrivatePreviewResourceLoader.validate(full, start: 0, length: 5) == 5)
    precondition((try? PrivatePreviewResourceLoader.validate(full, start: 1, length: 5)) == nil)
    let toEnd = PrivatePreviewResourceLoader.rangePlan(
      start: 1_048_576, requestedOffset: 0, requestedLength: 1, toEnd: true
    )
    precondition(toEnd?.length == 1_048_576)
    let last = PrivatePreviewResponse(
      status: 206,
      headers: ["Content-Range": "bytes 1048576-1048578/1048579"],
      data: Data(repeating: 0, count: 3)
    )
    precondition(try! PrivatePreviewResourceLoader.validate(last, start: 1_048_576, length: 1_048_576) == 1_048_579)
    let eof = PrivatePreviewResponse(
      status: 416,
      headers: ["Content-Range": "bytes */1048579"],
      data: Data()
    )
    precondition(PrivatePreviewResourceLoader.endOfFile(eof, start: 1_048_579) == 1_048_579)
    precondition(PrivatePreviewResourceLoader.endOfFile(eof, start: 1_048_578) == nil)
    let transport = PrivatePreviewTransport()
    for (method, headers) in [
      ("POST", ["Authorization": "Bearer fixture-only"]),
      ("POST", ["Cookie": "__Secure-gbfm-preview=fixture-only"]),
      ("GET", ["Cookie": "__Secure-gbfm-preview=fixture-only", "Range": "bytes=0-10"])
    ] {
      guard case .failure = request(transport, path: "/redirect", method: method, headers: headers) else {
        fatalError("redirect was accepted")
      }
    }
    precondition(text(request(transport, path: "/count")) == "0")
    precondition(text(request(transport, path: "/set-cookie")) == "ok")
    precondition(text(request(transport, path: "/cookie")) == "none")
    let rangeCancelled = DispatchSemaphore(value: 0)
    let rangeRequest = URLRequest(url: URL(string: "http://127.0.0.1:3005/slow")!)
    let rangeTask = transport.request(rangeRequest, maximumBytes: 1024) { result in
      guard case .failure = result else { fatalError("range cancellation failed") }
      rangeCancelled.signal()
    }
    rangeTask?.cancel()
    precondition(rangeCancelled.wait(timeout: .now() + 5) == .success)
    precondition(text(request(transport, path: "/cookie")) == "none")
    let cancelled = DispatchSemaphore(value: 0)
    let slow = URLRequest(url: URL(string: "http://127.0.0.1:3005/slow")!)
    transport.request(slow, maximumBytes: 1024) { result in
      guard case .failure(.cancelled) = result else {
        fatalError("pending request was not cancelled")
      }
      cancelled.signal()
    }
    transport.cancel()
    precondition(cancelled.wait(timeout: .now() + 5) == .success)
    guard case .failure(.cancelled) = request(transport, path: "/cookie") else {
      fatalError("closed transport accepted a request")
    }
    print("redirect, credential isolation, and cancellation checks passed")
  }
}
