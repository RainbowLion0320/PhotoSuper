// Render the same layered mark at each native icon resolution.
import AppKit

func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a)
}

func tile(_ y: CGFloat) -> NSBezierPath {
    let path = NSBezierPath()
    path.move(to: NSPoint(x: 547, y: y + 158))
    let point = { (x: CGFloat, delta: CGFloat) in NSPoint(x: x, y: y + delta) }
    path.line(to: point(793, 28))
    path.curve(to: point(793, -28), controlPoint1: point(818, 15), controlPoint2: point(818, -15))
    path.line(to: point(547, -158))
    path.curve(to: point(477, -158), controlPoint1: point(525, -170), controlPoint2: point(499, -170))
    path.line(to: point(231, -28))
    path.curve(to: point(231, 28), controlPoint1: point(206, -15), controlPoint2: point(206, 15))
    path.line(to: point(477, 158))
    path.curve(to: point(547, 158), controlPoint1: point(499, 170), controlPoint2: point(525, 170))
    path.close()
    return path
}

func draw() {
    let background = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824),
                                  xRadius: 192, yRadius: 192)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = color(0, 0, 0, 0.3)
    shadow.shadowBlurRadius = 10
    shadow.shadowOffset = NSSize(width: 0, height: -3)
    shadow.set()
    color(26, 28, 29).setFill()
    background.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGradient(starting: color(13, 15, 17), ending: color(49, 54, 57))!.draw(in: background, angle: 75)
    background.lineWidth = 5
    color(255, 255, 255, 0.16).setStroke()
    background.stroke()

    NSGradient(starting: color(54, 221, 168), ending: color(208, 255, 96))!.draw(in: tile(418), angle: 5)
    let top = tile(605)
    top.lineWidth = 66
    color(27, 31, 32).setStroke()
    top.stroke()
    NSGradient(starting: color(65, 222, 177), ending: color(173, 255, 214))!.draw(in: top, angle: 55)
    color(255, 255, 255, 0.36).setStroke()
    top.lineWidth = 4
    top.stroke()
}

let iconset = URL(fileURLWithPath: CommandLine.arguments[1])
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
                                      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
        let conversion = CGFloat(pixels) / 1024
        NSGraphicsContext.current!.cgContext.scaleBy(x: conversion, y: conversion)
        draw()
        NSGraphicsContext.restoreGraphicsState()
        let file = "icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
        try image.representation(using: .png, properties: [:])!.write(to: iconset.appendingPathComponent(file))
    }
}
