import Foundation

@main
struct VisionRunner {
    static func main() {
        do {
            let buffer = FileHandle.standardInput.readDataToEndOfFile()
            guard buffer.count <= 23 * 1024 * 1024 else { throw EditorError("输入预览过大") }
            let input = try JSONDecoder().decode(VisionInput.self, from: buffer)
            let output = try VisionMasks.segment(input)
            FileHandle.standardOutput.write(try JSONEncoder().encode(output))
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }
}
