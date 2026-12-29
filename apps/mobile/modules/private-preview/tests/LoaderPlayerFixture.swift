import AVFoundation
import Foundation

func littleEndian<T: FixedWidthInteger>(_ value: T) -> Data {
  var number = value.littleEndian
  return withUnsafeBytes(of: &number) { Data($0) }
}

func silentWave() -> Data {
  let length: UInt32 = 2_646_000
  var data = Data("RIFF".utf8)
  data.append(littleEndian(length + 36))
  data.append(Data("WAVEfmt ".utf8))
  data.append(littleEndian(UInt32(16)))
  data.append(littleEndian(UInt16(1)))
  data.append(littleEndian(UInt16(1)))
  data.append(littleEndian(UInt32(44_100)))
  data.append(littleEndian(UInt32(88_200)))
  data.append(littleEndian(UInt16(2)))
  data.append(littleEndian(UInt16(16)))
  data.append(Data("data".utf8))
  data.append(littleEndian(length))
  data.append(Data(repeating: 0, count: Int(length)))
  return data
}

func waitUntil(_ condition: () -> Bool) -> Bool {
  let deadline = Date().addingTimeInterval(15)
  while !condition(), Date() < deadline {
    RunLoop.current.run(until: Date().addingTimeInterval(0.01))
  }
  return condition()
}

@main
enum LoaderPlayerFixture {
  static func main() {
    let audio = silentWave()
    let lock = NSLock()
    var offsets: [Int64] = []
    let loader = PrivatePreviewResourceLoader { start, length, completion in
      lock.lock()
      offsets.append(start)
      lock.unlock()
      if start >= Int64(audio.count) {
        completion(.success(PrivatePreviewResponse(
          status: 416,
          headers: ["Content-Range": "bytes */\(audio.count)"],
          data: Data()
        )))
      } else {
        let end = min(Int64(audio.count), start + length)
        completion(.success(PrivatePreviewResponse(
          status: 206,
          headers: [
            "Content-Range": "bytes \(start)-\(end - 1)/\(audio.count)",
            "Content-Type": "audio/wav"
          ],
          data: audio.subdata(in: Int(start)..<Int(end))
        )))
      }
      return {}
    }
    let asset = AVURLAsset(url: URL(string: "gbfm-private-preview://fixture/silence.wav")!)
    asset.resourceLoader.setDelegate(loader, queue: DispatchQueue(label: "fixture.loader"))
    let item = AVPlayerItem(asset: asset)
    let player = AVPlayer(playerItem: item)
    precondition(waitUntil { item.status == .readyToPlay || item.status == .failed })
    guard item.status == .readyToPlay else {
      fatalError("AVPlayer could not load the silent fixture: \(String(describing: item.error))")
    }
    var sought = false
    player.seek(to: CMTime(seconds: 29, preferredTimescale: 600)) { finished in
      sought = finished
    }
    precondition(waitUntil { sought })
    player.play()
    precondition(waitUntil { player.currentTime().seconds >= 29 })
    lock.lock()
    let fetchedBeyondFirstMegabyte = offsets.contains { $0 >= 1_048_576 }
    lock.unlock()
    precondition(fetchedBeyondFirstMegabyte)
    player.pause()
    player.replaceCurrentItem(with: nil)
    loader.cancel()
    print("AVPlayer loaded silent WAV and sought beyond the first megabyte")
  }
}
