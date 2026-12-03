import Foundation
import CoreImage
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Vision

func render() throws {
    let args = CommandLine.arguments
    guard args.count == 3 || (args.count == 4 && args[3] == "--verify") else { throw CocoaError(.fileReadInvalidFileName) }
    let frames = try String(contentsOfFile: args[1], encoding: .utf8).split(whereSeparator: \.isNewline).map(String.init)
    guard !frames.isEmpty && frames.count <= 110 else { throw CocoaError(.fileReadCorruptFile) }
    let output = URL(fileURLWithPath: args[2])
    if args.count == 4 {
        guard frames.count == 1 else { throw CocoaError(.fileReadCorruptFile) }
        let detect=VNDetectBarcodesRequest();detect.symbologies=[.qr];detect.usesCPUOnly=true
        try VNImageRequestHandler(url:output).perform([detect])
        guard detect.results?.contains(where:{$0.payloadStringValue==frames[0]}) == true else { throw CocoaError(.fileReadCorruptFile) }
        try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:output.path)
        return
    }
    let type = frames.count == 1 ? UTType.png : UTType.gif
    let encoded=NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(encoded, type.identifier as CFString, frames.count, nil) else {
        throw RenderError.destination
    }
    if frames.count > 1 {
        CGImageDestinationSetProperties(destination, [kCGImagePropertyGIFDictionary:[kCGImagePropertyGIFLoopCount:0]] as CFDictionary)
    }
    let ci = CIContext(options:[.useSoftwareRenderer:true])
    let page = 780
    for frame in frames {
        let compact = frame.hasPrefix("HGPLUS3.")
        guard compact || frame.hasPrefix("HGPLUS2."), frame.utf8.count <= (compact ? 2920 : frames.count == 1 ? 1940 : 850),
              let filter = CIFilter(name:"CIQRCodeGenerator") else { throw CocoaError(.fileReadCorruptFile) }
        filter.setValue(Data(frame.utf8), forKey:"inputMessage")
        filter.setValue(compact ? "L" : "M", forKey:"inputCorrectionLevel")
        guard let qr = filter.outputImage,
              let tiles = ci.createCGImage(qr, from:qr.extent),
              let painter = CGContext(data:nil,width:page,height:page,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw RenderError.image }
        let scale = max(1,(page-90)/tiles.width), size = tiles.width*scale, offset = (page-size)/2
        painter.setFillColor(CGColor(gray:1,alpha:1))
        painter.fill(CGRect(x:0,y:0,width:page,height:page))
        painter.interpolationQuality = .none
        painter.draw(tiles,in:CGRect(x:offset,y:offset,width:size,height:size))
        guard let image = painter.makeImage() else { throw RenderError.image }
        let detect = VNDetectBarcodesRequest()
        detect.symbologies = [.qr]
        try VNImageRequestHandler(cgImage:image).perform([detect])
        guard detect.results?.contains(where:{$0.payloadStringValue==frame}) == true else { throw CocoaError(.fileReadCorruptFile) }
        let options = [kCGImagePropertyGIFDictionary:[kCGImagePropertyGIFDelayTime:1.65,kCGImagePropertyGIFUnclampedDelayTime:1.65]] as CFDictionary
        CGImageDestinationAddImage(destination,image,frames.count==1 ? nil : options)
    }
    guard CGImageDestinationFinalize(destination) else { throw RenderError.encode }
    try (encoded as Data).write(to:output,options:.withoutOverwriting)
    try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:output.path)
}
enum RenderError: Error { case destination, image, encode }
do { try render() } catch {
    FileHandle.standardError.write(Data("QR render error: \(error)\n".utf8))
    exit(1)
}
