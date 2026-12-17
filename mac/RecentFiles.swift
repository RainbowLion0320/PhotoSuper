import Foundation
import CryptoKit

// A native list for successfully opened files and completed saves. Listing
// uses stored display names only. Resolve a bookmark on explicit open.
final class RecentFiles {
    private struct Item: Codable {
        var identity: UUID
        var fingerprint: Data
        var bookmark: Data
        var name, folder: String
        var pinned: Bool
    }
    private struct History: Codable {
        var paused = false
        var items = [Item]()
    }
    private let key = "RecentFiles.v1"
    private var tickets = [String: UUID]()

    private func load() throws -> History {
        guard let saved = UserDefaults.standard.data(forKey: key) else { return History() }
        let value = try PropertyListDecoder().decode(History.self, from: saved)
        guard value.items.count <= 24 else { throw EditorError("最近文件列表无效") }
        return value
    }

    private func save(_ state: History) throws {
        let data = try PropertyListEncoder().encode(state)
        UserDefaults.standard.set(data, forKey: key)
    }

    func remember(_ url: URL, exported: Bool = false) {
        let ext = url.pathExtension.lowercased()
        guard url.isFileURL, ImageFormat.supported.contains(ext), !(exported && ext == "zip"),
              var state = try? load(), !state.paused,
              let bookmark = try? url.bookmarkData(options: .minimalBookmark,
                                                   includingResourceValuesForKeys: nil, relativeTo: nil) else { return }
        let digest = Data(SHA256.hash(data: Data(url.standardizedFileURL.path.utf8)))
        let index = state.items.firstIndex { $0.fingerprint == digest || $0.bookmark == bookmark }
        let previous = index.map { state.items.remove(at: $0) }
        let item = Item(identity: previous?.identity ?? UUID(), fingerprint: digest, bookmark: bookmark,
                        name: url.lastPathComponent, folder: url.deletingLastPathComponent().lastPathComponent,
                        pinned: previous?.pinned ?? false)
        state.items.insert(item, at: 0)
        if state.items.count > 24, let last = state.items.lastIndex(where: { !$0.pinned }) {
            state.items.remove(at: last)
        }
        try? save(state)
    }

    private func index(_ state: History, _ ticket: String?) throws -> Int {
        guard let token = ticket, let id = tickets[token],
              let match = state.items.firstIndex(where: { $0.identity == id }) else {
            throw EditorError("最近文件已变更，请重新打开列表")
        }
        return match
    }

    func resolve(_ ticket: String?) throws -> URL {
        let state = try load()
        let item = state.items[try index(state, ticket)]
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: item.bookmark, options: [.withoutUI, .withoutMounting],
                                 relativeTo: nil, bookmarkDataIsStale: &stale),
              url.isFileURL, ImageFormat.supported.contains(url.pathExtension.lowercased()) else {
            throw EditorError("找不到文件，请使用“打开”重新选择")
        }
        return url
    }

    func handle(_ step: String, _ ticket: String?) throws -> [String: Any] {
        var state: History
        var damaged = false
        do { state = try load() }
        catch {
            guard step == "clear" || step == "list" else { throw EditorError("请清空损坏的最近记录") }
            state = History(paused: true)
            damaged = step == "list"
        }
        if step == "status" { return ["paused": state.paused] }
        switch step {
        case "list": break
        case "clear": state.items.removeAll()
        case "pause": state.paused = true
        case "resume": state.paused = false
        case "remove":
            let position = try index(state, ticket)
            state.items.remove(at: position)
        case "pin":
            let position = try index(state, ticket)
            if !state.items[position].pinned && state.items.filter({ $0.pinned }).count >= 8 {
                throw EditorError("最多固定 8 份文稿，请先取消一份")
            }
            state.items[position].pinned.toggle()
        default: throw EditorError("未知的最近文件操作")
        }
        if step != "list" { try save(state) }
        tickets.removeAll()
        let ordered = state.items.filter { $0.pinned } + state.items.filter { !$0.pinned }
        let result: [[String: Any]] = ordered.map { item in
            let token = UUID().uuidString
            tickets[token] = item.identity
            return ["token": token, "name": item.name, "folder": item.folder, "pinned": item.pinned]
        }
        return ["items": result, "paused": state.paused, "damaged": damaged]
    }
}
