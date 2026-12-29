import Foundation

enum PrivatePreviewCookieError: Error {
  case invalidExchange
}

func privatePreviewCookie(
  response: PrivatePreviewResponse,
  grant: String,
  mediaURL: URL
) throws -> String {
  guard response.status == 204,
        !grant.isEmpty,
        grant.utf8.count <= 4096,
        grant.unicodeScalars.allSatisfy({
          CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.").contains($0)
        }),
        let header = response.headers.first(where: {
          String(describing: $0.key).lowercased() == "set-cookie"
        })?.value as? String else {
    throw PrivatePreviewCookieError.invalidExchange
  }

  let fields = header.split(separator: ";", omittingEmptySubsequences: false)
    .map { $0.trimmingCharacters(in: .whitespaces) }
  guard fields.first == "__Secure-gbfm-preview=\(grant)" else {
    throw PrivatePreviewCookieError.invalidExchange
  }
  let attributes = fields.dropFirst().map { $0.lowercased() }
  guard attributes.contains("secure"), attributes.contains("httponly"),
        !attributes.contains(where: { $0.hasPrefix("domain=") }),
        fields.dropFirst().filter({ $0.lowercased().hasPrefix("path=") }).count == 1,
        fields.dropFirst().contains("Path=\(mediaURL.path)"),
        let maxAge = attributes.first(where: { $0.hasPrefix("max-age=") }),
        let seconds = Int(maxAge.dropFirst("max-age=".count)), seconds > 0 else {
    throw PrivatePreviewCookieError.invalidExchange
  }
  return "__Secure-gbfm-preview=\(grant)"
}
