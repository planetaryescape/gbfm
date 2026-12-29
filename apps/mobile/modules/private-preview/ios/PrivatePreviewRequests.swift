import Foundation

enum PrivatePreviewRequestError: Error {
  case invalidURL
  case invalidCredential
  case invalidRange
}

struct PrivatePreviewRequests {
  private let apiURL: URL
  private let mediaURL: URL
  private let sessionURL: URL
  private let origin: String

  init(apiURL: URL, mediaURL: URL, sessionURL: URL, origin: String) throws {
    guard let api = URLComponents(url: apiURL, resolvingAgainstBaseURL: false),
          api.scheme == "https", api.host != nil,
          api.user == nil, api.password == nil, api.query == nil, api.fragment == nil,
          let media = URLComponents(url: mediaURL, resolvingAgainstBaseURL: false),
          media.scheme == "https", media.host != nil,
          media.user == nil, media.password == nil, media.fragment == nil,
          media.percentEncodedPath.hasPrefix("/user-content/private/"),
          !media.percentEncodedPath.contains("%"),
          !media.percentEncodedPath.contains("\\"),
          !media.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false)
            .dropFirst().contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }),
          let session = URLComponents(url: sessionURL, resolvingAgainstBaseURL: false),
          session.scheme == media.scheme, session.host == media.host, session.port == media.port,
          session.user == nil, session.password == nil, session.fragment == nil,
          session.query == nil, session.percentEncodedPath == "/preview-session",
          let source = URLComponents(string: origin),
          source.scheme == "https", source.host != nil,
          source.user == nil, source.password == nil, source.query == nil,
          source.fragment == nil, source.path.isEmpty,
          source.url?.absoluteString == origin else {
      throw PrivatePreviewRequestError.invalidURL
    }
    self.apiURL = apiURL
    self.mediaURL = mediaURL
    self.sessionURL = sessionURL
    self.origin = origin
  }

  func grant(token: String) throws -> URLRequest {
    guard !token.isEmpty, !token.contains("\r"), !token.contains("\n") else {
      throw PrivatePreviewRequestError.invalidCredential
    }
    var request = URLRequest(url: apiURL.appendingPathComponent("api/upload/preview"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["url": mediaURL.absoluteString])
    return request
  }

  func exchange(grant: String) throws -> URLRequest {
    guard !grant.isEmpty, grant.utf8.count <= 4096 else {
      throw PrivatePreviewRequestError.invalidCredential
    }
    var request = URLRequest(url: sessionURL)
    request.httpMethod = "POST"
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["grant": grant])
    return request
  }

  func range(cookie: String, start: Int64, length: Int64) throws -> URLRequest {
    guard cookie.hasPrefix("__Secure-gbfm-preview="),
          !cookie.contains(";"), !cookie.contains("\r"), !cookie.contains("\n") else {
      throw PrivatePreviewRequestError.invalidCredential
    }
    guard start >= 0, length > 0, length <= 1_048_576,
          start <= Int64.max - length else {
      throw PrivatePreviewRequestError.invalidRange
    }
    var request = URLRequest(url: mediaURL)
    request.httpMethod = "GET"
    request.setValue(cookie, forHTTPHeaderField: "Cookie")
    request.setValue("bytes=\(start)-\(start + length - 1)", forHTTPHeaderField: "Range")
    return request
  }
}
