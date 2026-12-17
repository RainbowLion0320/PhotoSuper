import AppKit
import ImageIO

// The editor keeps layer objects in memory. Other apps get only an ordinary
// PNG. The change count distinguishes our last copy from an external image,
// even when their display pixels happen to be identical.
@MainActor
final class ImageClipboard {
    private let board: NSPasteboard
    private let chunkSize = 768 * 1024
    private let maximum = 192 * 1024 * 1024
    private var outgoing = Data()
    private var expected = 0
    private var incoming = Data()
    private var cursor = 0
    private var ownCount: Int?
    private var startedAt: Int?

    init(board: NSPasteboard) { self.board = board }

    private func validate(_ bytes: Data) throws {
        guard bytes.count <= maximum,
              let src = CGImageSourceCreateWithData(bytes as CFData, nil),
              let info = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
              let w = info[kCGImagePropertyPixelWidth] as? Int,
              let h = info[kCGImagePropertyPixelHeight] as? Int,
              1...16384 ~= w, 1...16384 ~= h, w * h <= 40_000_000 else {
            throw EditorError("剪贴板图像无效或超过画布尺寸限制")
        }
    }

    func perform(_ command: [String: Any]) throws -> Any {
        switch command["step"] as? String {
        case "start":
            guard let size = command["size"] as? Int, 1...maximum ~= size else {
                throw EditorError("拷贝图像过大")
            }
            outgoing = Data()
            startedAt = board.changeCount
            expected = size
        case "chunk":
            guard let text = command["chunk"] as? String,
                  text.utf8.count <= chunkSize / 3 * 4, let bytes = Data(base64Encoded: text),
                  !bytes.isEmpty, outgoing.count + bytes.count <= expected else {
                throw EditorError("剪贴板数据分片无效")
            }
            outgoing.append(bytes)
        case "commit":
            defer { outgoing = Data(); expected = 0; startedAt = nil }
            guard outgoing.count == expected,
                  outgoing.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) else {
                throw EditorError("拷贝图像未传输完整")
            }
            try validate(outgoing)
            let item = NSPasteboardItem()
            guard item.setData(outgoing, forType: .png), board.changeCount == startedAt else {
                throw EditorError("系统剪贴板已经更改，已保留新内容")
            }
            board.clearContents()
            guard board.writeObjects([item]) else { throw EditorError("写入剪贴板失败") }
            ownCount = board.changeCount
        case "inspect":
            incoming = Data()
            cursor = 0
            if ownCount == board.changeCount { return ["kind": "internal"] }
            if let png = board.data(forType: .png) {
                try validate(png)
                incoming = png
            } else if let tiff = board.data(forType: .tiff) {
                try validate(tiff)
                guard let image = NSBitmapImageRep(data: tiff),
                      let png = image.representation(using: .png, properties: [:]) else {
                    throw EditorError("无法解码剪贴板图片")
                }
                try validate(png)
                incoming = png
            } else {
                return ["kind": "empty"]
            }
            return ["kind": "png", "size": incoming.count] as [String: Any]
        case "read":
            guard cursor < incoming.count else { throw EditorError("剪贴板读取已结束") }
            let limit = min(cursor + chunkSize, incoming.count)
            let encoded = incoming[cursor..<limit].base64EncodedString()
            cursor = limit
            if cursor == incoming.count { incoming = Data(); cursor = 0 }
            return encoded
        case "cancel":
            outgoing = Data()
            expected = 0
            startedAt = nil
        default:
            throw EditorError("无效的剪贴板请求")
        }
        return true
    }
}
