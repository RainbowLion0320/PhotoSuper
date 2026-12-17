import Foundation
import Vision
import ImageIO
import CoreVideo

// This API only accepts image bytes. It cannot open referenced files or
// resolve URLs supplied by the editor. The caller bounds the raster first.
struct VisionInput: Codable, Sendable {
    let png: Data
    let kind: String
    let region: [Double]?
}

struct VisionOutput: Codable, Sendable {
    let width: Int
    let height: Int
    let mask: Data
    let count: Int
    var landmarks: [[String: [[Double]]]]?
}

enum VisionMasks {
    @MainActor
    static func process(_ value: [String: Any]) async throws -> [String: Any] {
        guard let encoded = value["png"] as? String, encoded.utf8.count <= 23 * 1024 * 1024,
              let data = Data(base64Encoded: encoded),
              let kind = value["kind"] as? String, ["subject", "people", "object", "landmarks"].contains(kind)
        else { throw EditorError("主体识别请求无效") }
        let input = VisionInput(png: data, kind: kind, region: value["region"] as? [Double])
        let result = try await Task.detached(priority: .userInitiated) {
            try VisionMasks.segment(input)
        }.value
        if let points = result.landmarks {
            return ["width": result.width, "height": result.height, "count": points.count, "landmarks": points]
        }
        return ["width": result.width, "height": result.height, "count": result.count,
                "mask": result.mask.base64EncodedString()]
    }

    static func segment(_ input: VisionInput) throws -> VisionOutput {
        guard input.png.count <= 16 * 1024 * 1024,
              input.png.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
              let source = CGImageSourceCreateWithData(input.png as CFData, nil),
              let attributes = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
              let width = attributes[kCGImagePropertyPixelWidth as String] as? Int,
              let height = attributes[kCGImagePropertyPixelHeight as String] as? Int,
              (1...2048).contains(width), (1...2048).contains(height),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
        else { throw EditorError("主体识别需要不超过 2048 像素的 PNG 预览") }
        let handler = VNImageRequestHandler(cgImage: image, orientation: .up)
        if input.kind == "landmarks" {
            let request = VNDetectFaceLandmarksRequest()
            try handler.perform([request])
            let regions = (request.results ?? []).prefix(32).compactMap { face -> [String: [[Double]]]? in
                guard let marks = face.landmarks, face.confidence >= 0.35 else { return nil }
                let b = face.boundingBox
                func points(_ region: VNFaceLandmarkRegion2D?) -> [[Double]] {
                    guard let region = region else { return [] }
                    return region.normalizedPoints.map { p in
                        let x = b.minX + p.x * b.width
                        let y = b.minY + p.y * b.height
                        return [Double(x) * Double(width), (1 - Double(y)) * Double(height)]
                    }
                }
                return [
                    "box": [[Double(b.minX) * Double(width), (1 - Double(b.maxY)) * Double(height)],
                            [Double(b.width) * Double(width), Double(b.height) * Double(height)]],
                    "leftEye": points(marks.leftEye),
                    "rightEye": points(marks.rightEye),
                    "nose": points(marks.nose),
                    "mouth": points(marks.outerLips),
                    "contour": points(marks.faceContour),
                ]
            }
            return VisionOutput(width: width, height: height, mask: Data(), count: regions.count, landmarks: regions)
        }
        if input.kind == "people" {
            let request = VNGeneratePersonSegmentationRequest()
            request.qualityLevel = .accurate
            request.outputPixelFormat = kCVPixelFormatType_OneComponent8
            // The segmentation network alone can classify a close-up of
            // an animal as a person. Seek independent human or face evidence.
            let humans = VNDetectHumanRectanglesRequest()
            let faces = VNDetectFaceRectanglesRequest()
            try handler.perform([humans, faces, request])
            guard humans.results?.contains(where: { $0.confidence >= 0.25 }) == true ||
                    faces.results?.contains(where: { $0.confidence >= 0.4 }) == true
            else { throw EditorError("无法确认人物，请使用选择主体或快速选择") }
            guard let result = request.results?.first else { throw EditorError("没有检测到人物") }
            return try values(result.pixelBuffer, count: 1)
        }
        guard #available(macOS 14.0, *) else { throw EditorError("本机前景识别需要 macOS 14 或更新版本") }
        let request = VNGenerateForegroundInstanceMaskRequest()
        try handler.perform([request])
        guard let result = request.results?.first, !result.allInstances.isEmpty
          else { throw EditorError("没有检测到明显前景") }
        let ids = try instances(result, in: input.region)
        guard !ids.isEmpty else { throw EditorError("选框范围内没有识别到物体") }
        let buffer = try result.generateScaledMaskForImage(forInstances: ids, from: handler)
        return try values(buffer, count: ids.count)
    }

    @available(macOS 14, *)
    static func instances(_ observation: VNInstanceMaskObservation, in box: [Double]?) throws -> IndexSet {
        guard let box else { return observation.allInstances }
        guard box.count == 4, box.allSatisfy({ $0.isFinite && (0...1).contains($0) }),
              box[2] > box[0], box[3] > box[1] else { throw EditorError("识别范围有误") }
        let buffer = observation.instanceMask
        let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer)
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        let x0 = Int(box[0] * Double(width)), x1 = Int(ceil(box[2] * Double(width)))
        let y0 = Int(box[1] * Double(height)), y1 = Int(ceil(box[3] * Double(height)))
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_OneComponent8,
              CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess
          else { throw EditorError("无法读取对象索引") }
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let bytes = CVPixelBufferGetBaseAddress(buffer)?.assumingMemoryBound(to: UInt8.self)
          else { throw EditorError("没有可用的对象索引") }
        var area = Array(repeating: 0, count: 256), overlap = area
        for y in 0..<height {
            for x in 0..<width {
                let value = Int(bytes[y * stride + x])
                area[value] += 1
                if x >= x0 && x < x1 && y >= y0 && y < y1 { overlap[value] += 1 }
            }
        }
        let pixels = (x1 - x0) * (y1 - y0)
        var selected = IndexSet()
        for i in observation.allInstances where i > 0 && i < area.count && overlap[i] > 0 {
            if 2 * overlap[i] >= min(pixels, area[i]) { selected.insert(i) }
        }
        if selected.isEmpty, let best = overlap.indices.dropFirst().max(by: { overlap[$0] < overlap[$1] }),
           overlap[best] > 0, observation.allInstances.contains(best) { selected.insert(best) }
        return selected
    }

    static func values(_ buffer: CVPixelBuffer, count: Int) throws -> VisionOutput {
        let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer)
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        let format = CVPixelBufferGetPixelFormatType(buffer)
        guard (1...4096).contains(width), (1...4096).contains(height),
              CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess
          else { throw EditorError("无法访问蒙版") }
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let bytes = CVPixelBufferGetBaseAddress(buffer)
          else { throw EditorError("没有可用的蒙版像素") }
        var mask = Data(count: width * height)
        try mask.withUnsafeMutableBytes { (out: UnsafeMutableRawBufferPointer) in
            for y in 0..<height {
                let row = bytes.advanced(by: stride * y)
                let dst = out.baseAddress!.advanced(by: width * y)
                switch format {
                case kCVPixelFormatType_OneComponent8:
                    dst.copyMemory(from: row, byteCount: width)
                case kCVPixelFormatType_OneComponent32Float:
                    let src = row.assumingMemoryBound(to: Float.self)
                    let write = dst.assumingMemoryBound(to: UInt8.self)
                    for x in 0..<width {
                        let sample = src[x].isFinite ? src[x] : 0
                        write[x] = UInt8((255 * min(1, max(0, sample))).rounded())
                    }
                default: throw EditorError("不支持的系统蒙版格式")
                }
            }
        }
        guard mask.contains(where: { $0 >= 128 }) else { throw EditorError("没有识别到明确主体") }
        return VisionOutput(width: width, height: height, mask: mask, count: count)
    }
}
