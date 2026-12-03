// Redraw the existing HGhub mark as an opaque, square iOS icon.
// Usage from repo root: swift scripts/render-ios-app-icon.swift
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let side=1024
let rgb=CGColorSpace(name:CGColorSpace.sRGB)!
let context=CGContext(data:nil,width:side,height:side,bitsPerComponent:8,bytesPerRow:0,space:rgb,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
context.setFillColor(red:0,green:103.0/255,blue:192.0/255,alpha:1)
context.fill(CGRect(x:0,y:0,width:side,height:side))
context.translateBy(x:0,y:CGFloat(side));context.scaleBy(x:1,y:-1)
context.scaleBy(x:CGFloat(side)/44,y:CGFloat(side)/44);context.translateBy(x:-2,y:-2)
context.setLineCap(.round);context.setStrokeColor(red:1,green:1,blue:1,alpha:1);context.setFillColor(red:1,green:1,blue:1,alpha:1)
func pt(_ x:CGFloat,_ y:CGFloat)->CGPoint{CGPoint(x:x,y:y)}
let h=CGMutablePath()
h.move(to:pt(14,13));h.addLine(to:pt(14,35))
h.move(to:pt(14,24));h.addLine(to:pt(24,24))
h.move(to:pt(24,13));h.addLine(to:pt(24,35))
context.setLineWidth(4.4);context.addPath(h);context.strokePath()
let curve=CGMutablePath()
curve.move(to:pt(31,17.5))
curve.addCurve(to:pt(36.5,24),control1:pt(34.2,17.5),control2:pt(36.5,20.1))
curve.addCurve(to:pt(31,30.5),control1:pt(36.5,27.9),control2:pt(34.2,30.5))
context.setLineWidth(4);context.addPath(curve);context.strokePath()
let play=CGMutablePath()
play.move(to:pt(33.5,9.5));play.addLine(to:pt(39,12.7));play.addLine(to:pt(33.5,15.9));play.closeSubpath()
context.addPath(play);context.fillPath()
let output=URL(fileURLWithPath:CommandLine.arguments.dropFirst().first ?? "DuoSimulator/Assets.xcassets/AppIcon.appiconset/AppIcon.png")
let png=CGImageDestinationCreateWithURL(output as CFURL,UTType.png.identifier as CFString,1,nil)!
CGImageDestinationAddImage(png,context.makeImage()!,nil)
guard CGImageDestinationFinalize(png) else { throw CocoaError(.fileWriteUnknown) }
