import Foundation
import Darwin

// Enumerate only standard, non-recursive ColorSync and Adobe profile
// folders on request. Document commands never accept catalog tokens.
final class ColorCatalog {
    private struct Entry: Sendable {
        let url: URL
        let group: String
        let mode: String
        let size: Int
        let stamp: String
    }
    private var entries: [String: Entry] = [:]

    private static func folders() -> [(URL, String)] {
        let home = FileManager.default.homeDirectoryForCurrentUser
        var result: [(URL, String)] = [(URL(fileURLWithPath: "/System/Library/ColorSync/Profiles"), "macOS")]
        for lib in [URL(fileURLWithPath: "/Library"), home.appendingPathComponent("Library")] {
            result.append((lib.appendingPathComponent("ColorSync/Profiles"), "ColorSync"))
            for sub in ["Settings", "Settings/Recommended", "Settings/ExtraSettings", "Profiles", "Profiles/Recommended"] {
                result.append((lib.appendingPathComponent("Application Support/Adobe/Color/" + sub), "Adobe"))
            }
        }
        return result
    }

    private static func inspect(_ url: URL, group: String, expected: Entry? = nil,
                                offset: Int = 0, count: Int = 0) throws -> (Entry, Data)? {
        let ext = url.pathExtension.lowercased()
        guard ["icc", "icm", "csf"].contains(ext), url.lastPathComponent.utf16.count <= 160,
              url.resolvingSymlinksInPath().path == url.path else { return nil }
        let fd = url.withUnsafeFileSystemRepresentation { path in
            path.map { Darwin.open($0, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC) } ?? -1
        }
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG),
              info.st_size >= 132, info.st_size <= 68 * 1024 * 1024,
              let head = try file.read(upToCount: 40), head.count == 40 else { return nil }
        func sig(_ i: Int) -> String { String(decoding: head[i..<(i + 4)], as: UTF8.self) }
        let size = head.prefix(4).reduce(0) { $0 * 256 + Int($1) }
        guard size >= 132, size <= Int(info.st_size) else { return nil }
        let mode: String
        if ext == "csf" {
            guard sig(36) == "AsCs", size == Int(info.st_size) else { return nil }
            mode = "CSF"
        } else {
            guard sig(36) == "acsp", size <= 16 * 1024 * 1024, [2, 4].contains(head[8]),
                  ["mntr", "prtr", "scnr", "spac"].contains(sig(12)),
                  let space = ["RGB ": "RGB", "CMYK": "CMYK", "GRAY": "Grayscale"][sig(16)] else { return nil }
            mode = space
        }
        let stamp = "\(info.st_dev) \(info.st_ino) \(info.st_size) \(info.st_ctimespec.tv_sec) \(info.st_ctimespec.tv_nsec)"
        let entry = Entry(url: url, group: group, mode: mode, size: size, stamp: stamp)
        guard let expected = expected else { return (entry, Data()) }
        guard stamp == expected.stamp, mode == expected.mode, size == expected.size else { return nil }
        try file.seek(toOffset: UInt64(offset))
        guard let data = try file.read(upToCount: count), data.count == count else { return nil }
        return (entry, data)
    }

    private static func scan() -> [String: Entry] {
        var result: [String: Entry] = [:]
        for (url, group) in folders() {
            guard url.resolvingSymlinksInPath().path == url.path,
                  let files = try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: nil,
                                                                         options: [.skipsHiddenFiles]) else { continue }
            for item in files.prefix(4096) {
                if result.count >= 768 { return result }
                if let (entry, _) = try? inspect(item, group: group) { result[UUID().uuidString] = entry }
            }
        }
        return result
    }

    @MainActor func list() async -> [[String: Any]] {
        entries = await Task.detached(priority: .userInitiated) { Self.scan() }.value
        return entries.map { token, e in
            ["token": token, "name": e.url.lastPathComponent, "group": e.group, "mode": e.mode, "size": e.size]
        }
    }

    @MainActor func read(_ value: [String: Any]) throws -> String {
        guard let token = value["token"] as? String, let e = entries[token],
              let offset = value["offset"] as? Int, let count = value["count"] as? Int,
              count > 0, count <= 768 * 1024, offset >= 0, offset <= e.size - count else {
            throw EditorError("本机颜色配置请求无效，请重新选择。")
        }
        guard let (_, data) = try? Self.inspect(e.url, group: e.group, expected: e, offset: offset, count: count) else {
            throw EditorError("本机颜色配置已改变或无法读取，请刷新列表。")
        }
        return data.base64EncodedString()
    }
}
