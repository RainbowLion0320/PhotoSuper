import Foundation
import CryptoKit
import UniformTypeIdentifiers

struct EditorError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

struct ImageFormat {
    static let supported = ["psd", "psb", "psdt", "pdd", "exr", "hdr", "pic", "pfm", "eps", "epsf", "epsi", "dcs2", "zip", "pdf", "ai", "tif", "tiff", "png", "jpg", "jpeg", "webp", "gif", "apng"] +
        "dng cr2 cr3 crw nef nrw arw sr2 srf arq raf rw2 rwl orf ori pef srw mrw iiq mos 3fr fff kdc dcr dcs erf mef x3f ari gpr raw"
        .split(separator: " ").map(String.init)
    static let types = supported.compactMap { UTType(filenameExtension: $0) }
}

final class ImageReader {
    let file: FileHandle
    let size: Int
    let name: String
    let mimeType: String
    let isPhotoshop: Bool
    private let opened: stat
    private var archiveHash: SHA256?
    private var hashAt = 0
    private var archiveCrc = UInt32.max
    private static let crcTable: [UInt32] = (0..<256).map { i in
        var word = UInt32(i)
        for _ in 0..<8 { word = (word >> 1) ^ ((word & 1) == 0 ? 0 : 0xedb88320) }
        return word
    }

    private static func attributes(_ input: FileHandle) throws -> stat {
        var info = stat()
        guard fstat(input.fileDescriptor, &info) == 0 else {
            throw EditorError("无法检查原文件状态")
        }
        return info
    }

    init(url: URL) throws {
        guard url.isFileURL, ImageFormat.supported.contains(url.pathExtension.lowercased()),
              try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
            throw EditorError("请选择 PSD、PSB、EXR、HDR、PFM、EPS、DCS 分色包、PDF、兼容 PDF 的 AI、TIFF、相机 RAW、PNG、JPEG、WebP、GIF 或动画 PNG 图像")
        }
        name = url.lastPathComponent
        mimeType = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        file = try FileHandle(forReadingFrom: url)
        isPhotoshop = ["psd", "psb", "psdt", "pdd"].contains(url.pathExtension.lowercased())
        opened = try Self.attributes(file)
        size = Int(try file.seekToEnd())
        guard size > 0 else { throw EditorError("文件内容为空") }
        guard isPhotoshop || url.pathExtension.lowercased() == "zip" || size <= 512 * 1024 * 1024 else { throw EditorError("文件超过 512 MiB") }
        try file.seek(toOffset: 0)
    }

    // Match requiresWindow in core/psd-header.js before copying into WebKit.
    func needsRegion() throws -> Bool {
        if size > 512 * 1024 * 1024 { return true }
        guard isPhotoshop else { return false }
        guard size >= 26 else { return false }
        let header = try readRange(0, 26)
        try file.seek(toOffset: 0)
        guard header.starts(with: "8BPS".utf8) else { return false }
        func field(_ offset: Int, _ count: Int) -> Int {
            header[offset..<(offset + count)].reduce(0) { $0 * 256 + Int($1) }
        }
        let channels = field(12, 2), h = field(14, 4), w = field(18, 4), depth = field(22, 2)
        return w > 16384 || h > 16384 || w * h > 40_000_000
            || w * h * max(4, channels) * max(1, depth / 8) > 500 * 1024 * 1024
    }

    func validate() throws {
        let current = try Self.attributes(file)
        guard current.st_size == opened.st_size,
              current.st_mtimespec.tv_sec == opened.st_mtimespec.tv_sec,
              current.st_mtimespec.tv_nsec == opened.st_mtimespec.tv_nsec,
              current.st_ctimespec.tv_sec == opened.st_ctimespec.tv_sec,
              current.st_ctimespec.tv_nsec == opened.st_ctimespec.tv_nsec else {
            throw EditorError("大文档在编辑期间已更改，请重新打开")
        }
    }

    func readRange(_ start: Int, _ count: Int) throws -> Data {
        guard start >= 0, count > 0, count <= 4 * 1024 * 1024, start <= size - count else {
            throw EditorError("文件读取范围无效")
        }
        try validate()
        try file.seek(toOffset: UInt64(start))
        guard let data = try file.read(upToCount: count), data.count == count else {
            throw EditorError("大文档区段读取不完整")
        }
        return data
    }

    func regionBatch(_ value: [String: Any]) throws -> Data {
        guard let ops = value["ops"] as? [Int], (2...2048).contains(ops.count), ops.count.isMultiple(of: 2),
              let encoded = value["chunk"] as? String, encoded.utf8.count <= 1024 * 1024,
              let literals = Data(base64Encoded: encoded), literals.count <= 768 * 1024 else {
            throw EditorError("区域分片无效")
        }
        try validate()
        var out = Data(), at = 0
        for i in stride(from: 0, to: ops.count, by: 2) {
            let start = ops[i], count = ops[i+1]
            guard count > 0, count <= 4 * 1024 * 1024 - out.count else {
                throw EditorError("区域分片长度越界")
            }
            if start == -1 {
                guard count <= literals.count - at else { throw EditorError("区域分片不完整") }
                out.append(literals[at..<(at + count)])
                at += count
            } else {
                out.append(try readRange(start, count))
            }
        }
        guard at == literals.count else { throw EditorError("区域分片长度不一致") }
        try validate()
        return out
    }

    func clearDigest() { archiveHash = nil }

    func archiveDigest(_ offset: Int, _ count: Int, begin: Bool, end: Bool) throws -> Any {
        if begin {
            archiveHash = SHA256()
            archiveCrc = UInt32.max
            hashAt = offset
        }
        guard archiveHash != nil, hashAt == offset else {
            clearDigest()
            throw EditorError("迁移包校验顺序无效")
        }
        let data = try readRange(offset, count)
        archiveHash?.update(data: data)
        var crc = archiveCrc
        data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            for byte in bytes {
                crc = Self.crcTable[Int((crc ^ UInt32(byte)) & 255)] ^ (crc >> 8)
            }
        }
        archiveCrc = crc
        hashAt += count
        guard end, let hash = archiveHash else { return true }
        defer { clearDigest() }
        try validate()
        let sha = hash.finalize().map { String(format: "%02x", $0) }.joined()
        return ["sha256": sha, "crc32": Int(crc ^ UInt32.max)] as [String: Any]
    }

    func next() throws -> String {
        guard let data = try file.read(upToCount: 768 * 1024) else {
            throw EditorError("文件在读取期间已更改，请重新打开")
        }
        return data.base64EncodedString()
    }

    deinit { try? file.close() }
}

// Stage writes on the destination volume. The final name never contains a
// partially transferred document if WebKit exits or any IPC chunk fails.
final class ImageWriter {
    let target: URL
    private let staging: URL
    private let file: FileHandle
    private var remaining: Int
    private let archive: Bool

    init(target: URL, size: Int, archive: Bool = false) throws {
        self.archive = archive
        if archive {
            guard size == Int.max, target.pathExtension.lowercased() == "zip",
                  !FileManager.default.fileExists(atPath: target.path) else {
                throw EditorError("请选择新的 ZIP 文件名")
            }
        }
        guard !["psdt","pdd"].contains(target.pathExtension.lowercased()) else {
            throw EditorError("不能覆盖模板或旧版文稿，请另存为 PSD 或 PSB。")
        }
        guard size > 0 else { throw EditorError("无法保存空文件") }
        self.target = target
        self.remaining = size
        staging = target.deletingLastPathComponent().appendingPathComponent(".photosuper-\(UUID().uuidString).tmp")
        let fd = Darwin.open(staging.path, (archive ? O_RDWR : O_WRONLY) | O_CREAT | O_EXCL, 0o600)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }

    func append(_ encoded: String) throws {
        guard let data = Data(base64Encoded: encoded) else { throw EditorError("传输数据无效") }
        try appendData(data)
    }

    func appendData(_ data: Data) throws {
        guard data.count <= remaining else {
            throw EditorError("传输数据错误，已停止保存")
        }
        try file.write(contentsOf: data)
        remaining -= data.count
    }

    func finish(archiveSize: Int? = nil) throws {
        guard archive == (archiveSize != nil) else { throw EditorError("保存会话不匹配") }
        if let size = archiveSize {
            guard size >= 52, size == Int.max - remaining,
                  try file.offset() == UInt64(size) else { throw EditorError("迁移包长度不符") }
            try file.seek(toOffset: 0)
            guard try file.read(upToCount: 4) == Data([80,75,3,4]) else { throw EditorError("迁移包文件头无效") }
            try file.seek(toOffset: UInt64(size - 22))
            guard try file.read(upToCount: 4) == Data([80,75,5,6]) else { throw EditorError("迁移包不完整") }
            try file.synchronize()
            try file.close()
            try FileManager.default.moveItem(at: staging, to: target)
            return
        }
        guard remaining == 0 else { throw EditorError("传输未完成，已停止保存") }
        try file.synchronize()
        try file.close()
        guard Darwin.rename(staging.path, target.path) == 0 else {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
    }

    deinit {
        try? file.close()
        try? FileManager.default.removeItem(at: staging)
    }
}
