import Foundation
import CryptoKit

// Only UUIDs address recovery packages. Neither filenames nor paths supplied
// by a document are ever used to read, replace, or remove files. A version is
// visible only after the image digest and descriptor have both been committed.
final class RecoveryStore {
    private let fm = FileManager.default
    private let root: URL
    private var pending: URL?
    private var writer: ImageWriter?
    private var reader: ImageReader?
    private var target: URL?
    private var expected = ""
    private var hasher = SHA256()
    private var paused: URL { root.appendingPathComponent("paused") }
    private let maxSize = 512 * 1024 * 1024

    init(root: URL? = nil) {
        self.root = root ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("org.photosuper.editor/Recovery", isDirectory: true)
    }

    private func folder(_ url: URL) -> Bool {
        guard let attrs = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]) else { return false }
        return attrs.isDirectory == true && attrs.isSymbolicLink != true
    }

    private func prepare() throws {
        if !fm.fileExists(atPath: root.path) {
            try fm.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        }
        guard folder(root) else { throw EditorError("恢复目录不可用") }
    }

    private func url(_ id: Any?) throws -> URL {
        guard let name = id as? String, let uuid = UUID(uuidString: name), name == uuid.uuidString.lowercased() else {
            throw EditorError("无效的本地版本编号")
        }
        return root.appendingPathComponent(name, isDirectory: true)
    }

    private func entry(_ dir: URL) throws -> [String: Any] {
        guard folder(dir) else { throw EditorError("本地版本不存在") }
        let path = dir.appendingPathComponent("entry.json")
        let attr = try path.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard attr.isRegularFile == true, attr.isSymbolicLink != true, (attr.fileSize ?? .max) <= 256 * 1024,
              let item = try JSONSerialization.jsonObject(with: Data(contentsOf: path)) as? [String: Any],
              item["id"] as? String == dir.lastPathComponent else { throw EditorError("本地版本信息不完整") }
        return item
    }

    private func image(_ dir: URL, _ meta: [String: Any]) -> URL {
        dir.appendingPathComponent(meta["psb"] as? Bool == true ? "image.psb" : "image.psd")
    }

    private func start(_ meta: [String: Any]) throws {
        guard pending == nil, let size = meta["size"] as? Int, size > 0, size <= maxSize,
              let hash = meta["hash"] as? String, hash.count == 64,
              meta["version"] as? Int == 1, meta["automatic"] is Bool,
              meta["name"] is String, meta["label"] is String else { throw EditorError("无法写入此版本") }
        let dest = try url(meta["id"])
        guard !fm.fileExists(atPath: dest.path) else { throw EditorError("版本已存在") }
        let data = try JSONSerialization.data(withJSONObject: meta)
        guard data.count <= 256 * 1024 else { throw EditorError("版本信息过大") }
        let dir = root.appendingPathComponent(".partial-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        pending = dir
        do {
            try data.write(to: dir.appendingPathComponent("entry.json"), options: .withoutOverwriting)
            writer = try ImageWriter(target: image(dir, meta), size: size)
            target = dest
            expected = hash
            hasher = SHA256()
        } catch { cancel(); throw error }
    }

    private func finish() throws {
        defer { cancel() }
        guard let writer, let pending, let target,
              hasher.finalize().map({ String(format: "%02x", $0) }).joined() == expected else {
            throw EditorError("版本校验失败，上一个版本仍在")
        }
        try writer.finish()
        try fm.moveItem(at: pending, to: target)
        self.pending = nil
    }

    private func cancel() {
        writer = nil
        if let pending { try? fm.removeItem(at: pending) }
        pending = nil
        target = nil
        expected = ""
    }
    func reset() { reader = nil; cancel() }
    deinit { reset() }

    func perform(_ values: [String: Any]) throws -> Any {
        try prepare()
        switch values["step"] as? String {
        case "enabled":
            return !fm.fileExists(atPath: paused.path)
        case "configure":
            guard let enabled = values["enabled"] as? Bool else { throw EditorError("无效的保存偏好") }
            if enabled {
                if fm.fileExists(atPath: paused.path) { try fm.removeItem(at: paused) }
            } else { try Data().write(to: paused, options: .atomic) }
        case "list":
            let dirs = try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil,
                                                   options: .skipsHiddenFiles)
            return dirs.compactMap { dir -> [String: Any]? in
                guard UUID(uuidString: dir.lastPathComponent) != nil else { return nil }
                return try? entry(dir)
            }
        case "begin":
            guard let meta = values["entry"] as? [String: Any] else { throw EditorError("缺少版本信息") }
            try start(meta)
        case "write":
            guard let writer, let s = values["chunk"] as? String, s.utf8.count <= 1024 * 1024,
                  let data = Data(base64Encoded: s) else { throw EditorError("恢复数据块无效") }
            try writer.appendData(data)
            hasher.update(data: data)
        case "finish": try finish()
        case "cancel": cancel()
        case "load":
            let dir = try url(values["id"])
            let meta = try entry(dir)
            let file = image(dir, meta)
            guard try file.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true,
                  reader == nil else { throw EditorError("无法打开此版本") }
            let r = try ImageReader(url: file)
            reader = r
            return r.size
        case "read":
            guard let reader else { throw EditorError("未选择本地版本") }
            return try reader.next()
        case "end": reader = nil
        case "remove":
            guard let ids = values["ids"] as? [String] else { throw EditorError("没有选择本地版本") }
            let dirs = try ids.map { try url($0) }
            for dir in dirs where fm.fileExists(atPath: dir.path) {
                let meta = try entry(dir)
                let names = Set(try fm.contentsOfDirectory(atPath: dir.path))
                let allowed: Set<String> = ["entry.json", image(dir, meta).lastPathComponent, ".DS_Store"]
                guard names.isSubset(of: allowed) else { throw EditorError("版本目录还有其他文件，已保留") }
                try fm.removeItem(at: dir)
            }
        default: throw EditorError("未知的恢复操作")
        }
        return true
    }
}
