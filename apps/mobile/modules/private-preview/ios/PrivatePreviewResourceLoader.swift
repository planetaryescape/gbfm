import AVFoundation
import Foundation
import UniformTypeIdentifiers

enum PrivatePreviewResourceError: Error {
  case invalidRangeResponse
  case unavailable
}

final class PrivatePreviewResourceLoader: NSObject, AVAssetResourceLoaderDelegate {
  typealias Fetch = (
    _ start: Int64,
    _ length: Int64,
    _ completion: @escaping (Result<PrivatePreviewResponse, Error>) -> Void
  ) -> () -> Void

  private let queue = DispatchQueue(label: "fm.goosebumps.private-preview.resource-loader")
  private let fetch: Fetch
  private var requests: [ObjectIdentifier: AVAssetResourceLoadingRequest] = [:]
  private var cancellations: [ObjectIdentifier: () -> Void] = [:]
  private var closed = false

  init(fetch: @escaping Fetch) {
    self.fetch = fetch
  }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest
  ) -> Bool {
    queue.async {
      guard !self.closed else {
        loadingRequest.finishLoading(with: PrivatePreviewResourceError.unavailable)
        return
      }
      self.requests[ObjectIdentifier(loadingRequest)] = loadingRequest
      self.load(loadingRequest)
    }
    return true
  }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    didCancel loadingRequest: AVAssetResourceLoadingRequest
  ) {
    queue.async {
      let id = ObjectIdentifier(loadingRequest)
      self.requests.removeValue(forKey: id)
      self.cancellations.removeValue(forKey: id)?()
    }
  }

  func cancel() {
    queue.async {
      self.closed = true
      let current = self.requests.values
      self.requests.removeAll()
      let cancellations = self.cancellations.values
      self.cancellations.removeAll()
      for cancel in cancellations { cancel() }
      for request in current {
        request.finishLoading(with: PrivatePreviewResourceError.unavailable)
      }
    }
  }

  private func load(_ request: AVAssetResourceLoadingRequest) {
    guard requests[ObjectIdentifier(request)] != nil else { return }
    let dataRequest = request.dataRequest
    let start = max(dataRequest?.requestedOffset ?? 0, dataRequest?.currentOffset ?? 0)
    let toEnd = dataRequest?.requestsAllDataToEndOfResource ?? false
    guard let plan = Self.rangePlan(
      start: start,
      requestedOffset: dataRequest?.requestedOffset ?? 0,
      requestedLength: Int64(dataRequest?.requestedLength ?? 1),
      toEnd: toEnd
    ) else {
      finish(request, error: PrivatePreviewResourceError.invalidRangeResponse)
      return
    }
    let end = plan.end
    let length = plan.length
    let id = ObjectIdentifier(request)
    let cancel = fetch(start, length) { result in
      self.queue.async {
        guard self.requests[id] != nil else { return }
        self.cancellations.removeValue(forKey: id)
        do {
          let response = try result.get()
          if let total = Self.endOfFile(response, start: start) {
            if let information = request.contentInformationRequest {
              information.contentLength = total
              information.isByteRangeAccessSupported = true
            }
            self.finish(request, error: nil)
            return
          }
          let total = try Self.validate(response, start: start, length: length)
          if let information = request.contentInformationRequest {
            information.contentLength = total
            information.isByteRangeAccessSupported = response.status == 206
            if let contentType = Self.header(response, named: "content-type"),
               let mime = contentType.split(separator: ";").first,
               let type = UTType(mimeType: mime.trimmingCharacters(in: .whitespaces)) {
              information.contentType = type.identifier
            }
          }
          dataRequest?.respond(with: response.data)
          let next = start + Int64(response.data.count)
          if dataRequest == nil || (!toEnd && next >= end) || next >= total {
            self.finish(request, error: nil)
          } else {
            self.load(request)
          }
        } catch {
          self.finish(request, error: error)
        }
      }
    }
    cancellations[id] = cancel
  }

  private func finish(_ request: AVAssetResourceLoadingRequest, error: Error?) {
    let id = ObjectIdentifier(request)
    guard requests.removeValue(forKey: id) != nil else { return }
    cancellations.removeValue(forKey: id)?()
    if let error {
      request.finishLoading(with: error)
    } else {
      request.finishLoading()
    }
  }

  private static func header(_ response: PrivatePreviewResponse, named name: String) -> String? {
    response.headers.first(where: {
      String(describing: $0.key).lowercased() == name
    })?.value as? String
  }

  static func endOfFile(_ response: PrivatePreviewResponse, start: Int64) -> Int64? {
    guard response.status == 416,
          let value = header(response, named: "content-range"),
          value.hasPrefix("bytes */"),
          let total = Int64(value.dropFirst(8)), total >= 0, start >= total else {
      return nil
    }
    return total
  }

  static func rangePlan(
    start: Int64,
    requestedOffset: Int64,
    requestedLength: Int64,
    toEnd: Bool
  ) -> (end: Int64, length: Int64)? {
    let requestedEnd = requestedOffset.addingReportingOverflow(requestedLength)
    guard start >= 0, requestedOffset >= 0,
          toEnd || (!requestedEnd.overflow && requestedEnd.partialValue > start) else {
      return nil
    }
    let end = toEnd ? Int64.max : requestedEnd.partialValue
    guard end > start else { return nil }
    return (end, min(1_048_576, end - start))
  }

  static func validate(
    _ response: PrivatePreviewResponse,
    start: Int64,
    length: Int64
  ) throws -> Int64 {
    if response.status == 200, start == 0,
       let value = header(response, named: "content-length"),
       let total = Int64(value), total > 0, total <= length,
       total == Int64(response.data.count) {
      return total
    }
    guard response.status == 206,
          let value = header(response, named: "content-range"),
          value.hasPrefix("bytes ") else {
      throw PrivatePreviewResourceError.invalidRangeResponse
    }
    let sections = value.dropFirst(6).split(separator: "/")
    guard sections.count == 2, let total = Int64(sections[1]), total > 0 else {
      throw PrivatePreviewResourceError.invalidRangeResponse
    }
    let range = sections[0].split(separator: "-")
    guard range.count == 2, let first = Int64(range[0]), let last = Int64(range[1]),
          first == start, last >= first, last < total,
          last - first < length, last - first + 1 == Int64(response.data.count) else {
      throw PrivatePreviewResourceError.invalidRangeResponse
    }
    return total
  }
}
