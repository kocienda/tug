import AppKit
import Foundation
import PDFKit

/// Where a share render's files live: `NSTemporaryDirectory()/tug-share/`,
/// in a directory of this process's own, so an artifact is still there for
/// Save… and Share… after its preview and is gone with the app run that made
/// it.
///
/// The per-process directory is what lets that sweep be safe. Several Tug
/// processes can run at once under one user — the user's app beside an
/// app-test's — and they share one temporary directory; a launch that cleared
/// all of `tug-share/` would take a file out from under a preview standing in
/// the other app. So a launch removes only the directories whose process is
/// gone.
///
/// Pure paths and file operations, no window: compiled into the tests too.
enum ShareRenderOutput {
    /// The most pixels an image is rendered with at the display's own scale:
    /// 250 million, a gigabyte of bitmap. An image has no height cap; this
    /// only decides how sharp a very tall one is.
    static let imagePixelBudget: Double = 250_000_000

    /// The scale an image `width` by `height` CSS pixels is rendered at:
    /// `backing` (the display's, 2 on a Retina screen) while the bitmap stays
    /// inside `imagePixelBudget`, and 1 past it — a very tall share is drawn
    /// at one pixel per point rather than refused. At 720 wide and 2× that is
    /// every image up to about 86,800 pixels tall; a figure, wider or
    /// narrower, is budgeted by the width it drew at.
    static func imageScale(height: Double, width: Double, backing: Double) -> Double {
        let scale = max(1, backing)
        return width * scale * height * scale <= imagePixelBudget ? scale : 1
    }

    /// The width a figure's view starts at, in CSS pixels, before the page
    /// has said how wide the figure drew: past the widest chart a spec may
    /// ask for (1,600) and any diagram inside its forms' budgets, with the
    /// page's margin, so no figure is laid out against the view's edge.
    static let figureStartWidth: Double = 2048

    /// The widest a figure renders, in CSS pixels. A report past it is a
    /// page gone wrong, not a figure.
    static let figureMaxWidth: Double = 8192

    /// Whether `document`, a share document as JSON, is a figure document:
    /// an object whose `kind` is `figure`. A turns document has no `kind`.
    /// Anything that does not read is not a figure; the page refuses it.
    static func isFigureDocument(_ document: String) -> Bool {
        guard let data = document.data(using: .utf8),
              let read = try? JSONDecoder().decode(DocumentKind.self, from: data) else { return false }
        return read.kind == "figure"
    }

    /// The one field of a share document the host reads.
    private struct DocumentKind: Decodable {
        var kind: String?
    }

    /// The width a document renders at, in CSS pixels. Turns are `column`
    /// wide whatever the page reported. A figure is as wide as the page
    /// reported, to the whole pixel and inside `figureMaxWidth`; a report
    /// that is no width at all leaves it at `column`.
    static func renderWidth(reported: Double, figure: Bool, column: Double) -> Double {
        guard figure, reported.isFinite, reported >= 1 else { return column }
        return min(figureMaxWidth, reported.rounded(.up))
    }

    /// How the preview sheet shows an artifact: the sheet's size, and the
    /// scale the artifact is drawn at.
    struct PreviewLayout: Equatable {
        var sheet: CGSize
        var scale: CGFloat
    }

    /// Room beside a previewed artifact for the scroller and the view's own
    /// margins.
    static let previewChromeWidth: CGFloat = 48
    /// Room above and below a previewed artifact: the view's margins and the
    /// sheet's button row.
    static let previewChromeHeight: CGFloat = 96
    /// The narrowest and shortest the preview sheet opens.
    static let previewMinSize = CGSize(width: 480, height: 300)
    /// The tallest the preview sheet opens, whatever its parent's height.
    static let previewMaxHeight: CGFloat = 760
    /// The smallest scale a previewed artifact is drawn at. Past it the
    /// sheet scrolls sideways instead: three quarters holds 11-point type
    /// above 8.
    static let previewMinScale: CGFloat = 0.75

    /// The preview sheet's layout for an artifact `artifact` points in size
    /// on a parent window `parent` in size. The sheet is the artifact's
    /// width plus its chrome, between `previewMinSize.width` and what the
    /// parent leaves, so a narrow chart gets a narrow sheet and a wide
    /// diagram a wide one. An artifact wider than the sheet can show is
    /// scaled down to fit, to no less than `previewMinScale`. The sheet is
    /// as tall as the scaled artifact needs, inside what the parent leaves
    /// and `previewMaxHeight`. Text has no size of its own (`nil`): it takes
    /// `column` wide and the full height.
    static func previewLayout(artifact: CGSize?, parent: CGSize, column: CGFloat) -> PreviewLayout {
        let widest = max(previewMinSize.width, parent.width - 80)
        let tallest = min(previewMaxHeight, max(previewMinSize.height, parent.height - 160))
        guard let artifact, artifact.width >= 1, artifact.height >= 1 else {
            return PreviewLayout(
                sheet: CGSize(width: min(column + previewChromeWidth, widest), height: tallest), scale: 1
            )
        }
        let width = min(max(artifact.width + previewChromeWidth, previewMinSize.width), widest)
        let scale = min(1, max(previewMinScale, (width - previewChromeWidth) / artifact.width))
        let needed = (artifact.height * scale).rounded(.up) + previewChromeHeight
        let height = min(tallest, max(previewMinSize.height, needed))
        return PreviewLayout(sheet: CGSize(width: width, height: height), scale: scale)
    }

    /// `pdf` as one page: its pages drawn end to end, top to bottom, on a
    /// single page as wide as the widest and as tall as all of them. WebKit's
    /// `createPDF` breaks a page at 14,400 points, so a long share arrives in
    /// several; a share's PDF has no page breaks, so they are joined. The
    /// pages are redrawn as PDF content, so text stays text. Returns `nil`
    /// when there is nothing to join — one page already, or data that is not
    /// a PDF — and the caller keeps what it has.
    static func joinedIntoOnePage(_ pdf: Data) -> Data? {
        guard let document = PDFDocument(data: pdf), document.pageCount > 1 else { return nil }
        let pages = (0..<document.pageCount).compactMap { document.page(at: $0) }
        let boxes = pages.map { $0.bounds(for: .mediaBox) }
        let width = boxes.map(\.width).max() ?? 0
        let height = boxes.map(\.height).reduce(0, +)
        guard width > 0, height > 0 else { return nil }
        var mediaBox = CGRect(x: 0, y: 0, width: width, height: height)
        let joined = NSMutableData()
        guard let consumer = CGDataConsumer(data: joined),
              let context = CGContext(consumer: consumer, mediaBox: &mediaBox, nil) else { return nil }
        context.beginPDFPage(nil)
        // PDF space rises from the bottom; the first page goes at the top.
        var top = height
        for (page, box) in zip(pages, boxes) {
            top -= box.height
            context.saveGState()
            context.translateBy(x: -box.minX, y: top - box.minY)
            page.draw(with: .mediaBox, to: context)
            context.restoreGState()
        }
        context.endPDFPage()
        context.closePDF()
        return joined as Data
    }

    /// `NSTemporaryDirectory()/tug-share/`.
    static var root: URL {
        URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
            .appendingPathComponent("tug-share", isDirectory: true)
    }

    /// This process's directory under `root`.
    static func directory(pid: Int32 = ProcessInfo.processInfo.processIdentifier) -> URL {
        root.appendingPathComponent(String(pid), isDirectory: true)
    }

    /// The file a render of `id` writes, as `<id>.<ext>`.
    static func outputURL(id: String, format: ShareRenderFormat, pid: Int32 = ProcessInfo.processInfo.processIdentifier) -> URL {
        let ext: String
        switch format {
        case .pdf: ext = "pdf"
        case .png: ext = "png"
        case .rtf: ext = "rtf"
        }
        return directory(pid: pid).appendingPathComponent("\(id).\(ext)", isDirectory: false)
    }

    /// Whether `path` names a file a render of this process wrote: a `.pdf`,
    /// `.png`, `.rtf` or `.rtfd` directly in its own directory, after `..` is resolved.
    /// Save…, Copy and Share… are handed the path back by the page, and send
    /// only a rendered artifact — never any other file a page could name.
    static func isRenderedArtifact(path: String, pid: Int32 = ProcessInfo.processInfo.processIdentifier) -> Bool {
        guard path.hasPrefix("/") else { return false }
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard ["pdf", "png", "rtf", "rtfd"].contains(url.pathExtension) else { return false }
        return url.deletingLastPathComponent().path == directory(pid: pid).standardizedFileURL.path
    }

    /// `html`, a standalone document, as the styled text a Rich Text share is,
    /// read by AppKit's own HTML importer. An `<img>` naming a picture this
    /// process rendered becomes that file, attached as `figure-1.png` and on,
    /// in order. Nil when the HTML does not import or imports empty. The
    /// importer runs WebKit, so this is main-thread only.
    ///
    /// The pictures never go through the importer, which can answer for a
    /// file it has not loaded with a missing-image icon: a marker stands where
    /// each goes, and the file is attached there after. A picture the importer
    /// brought itself is taken out, for the same reason.
    static func richText(fromHTML html: String) -> NSAttributedString? {
        let marker = "tug-picture-\(UUID().uuidString)-"
        var files: [Data] = []
        var marked = ""
        var rest = html[...]
        while let tag = rest.range(of: "<img src=\"file://[^\"]*\">", options: .regularExpression) {
            marked += rest[..<tag.lowerBound]
            let source = rest[tag].dropFirst("<img src=\"".count).dropLast("\">".count)
            if let url = URL(string: String(source)), isRenderedArtifact(path: url.path),
               let bytes = try? Data(contentsOf: url) {
                files.append(bytes)
                marked += "\(marker)\(files.count)."
            } else {
                marked += rest[tag]
            }
            rest = rest[tag.upperBound...]
        }
        marked += rest
        guard let data = marked.data(using: .utf8),
              let imported = try? NSAttributedString(
                  data: data,
                  options: [
                      .documentType: NSAttributedString.DocumentType.html,
                      .characterEncoding: String.Encoding.utf8.rawValue,
                  ],
                  documentAttributes: nil
              ),
              imported.length > 0 else { return nil }
        let text = NSMutableAttributedString(attributedString: imported)
        imported.enumerateAttribute(
            .attachment, in: NSRange(location: 0, length: imported.length), options: .reverse
        ) { value, range, _ in
            if value != nil { text.deleteCharacters(in: range) }
        }
        for (index, bytes) in files.enumerated() {
            let place = (text.string as NSString).range(of: "\(marker)\(index + 1).")
            guard place.location != NSNotFound else { continue }
            let file = FileWrapper(regularFileWithContents: bytes)
            file.preferredFilename = "figure-\(index + 1).png"
            text.replaceCharacters(in: place, with: "\u{FFFC}")
            text.addAttribute(
                .attachment, value: NSTextAttachment(fileWrapper: file),
                range: NSRange(location: place.location, length: 1)
            )
        }
        return text
    }

    /// The files attached to `text`, in order.
    static func pictures(in text: NSAttributedString) -> [FileWrapper] {
        var found: [FileWrapper] = []
        text.enumerateAttribute(.attachment, in: NSRange(location: 0, length: text.length)) { value, _, _ in
            if let file = (value as? NSTextAttachment)?.fileWrapper { found.append(file) }
        }
        return found
    }

    /// `text` as a document of `type`, or nil when it cannot be written.
    static func data(_ text: NSAttributedString, as type: NSAttributedString.DocumentType) -> Data? {
        try? text.data(
            from: NSRange(location: 0, length: text.length), documentAttributes: [.documentType: type]
        )
    }

    /// Write `text` for the render `id`: an `.rtf` file, or an `.rtfd`
    /// package when it holds pictures, which RTF has no place for.
    static func writeRichText(_ text: NSAttributedString, id: String) throws -> URL {
        let rtf = outputURL(id: id, format: .rtf)
        try FileManager.default.createDirectory(
            at: rtf.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        guard !pictures(in: text).isEmpty else {
            guard let data = data(text, as: .rtf) else { throw CocoaError(.fileWriteUnknown) }
            try data.write(to: rtf, options: .atomic)
            return rtf
        }
        let package = rtf.deletingPathExtension().appendingPathExtension("rtfd")
        try text.fileWrapper(
            from: NSRange(location: 0, length: text.length),
            documentAttributes: [.documentType: NSAttributedString.DocumentType.rtfd]
        ).write(to: package, options: .atomic, originalContentsURL: nil)
        return package
    }

    /// The styled text a render wrote at `url`, `.rtf` or `.rtfd`.
    static func readRichText(at url: URL) -> NSAttributedString? {
        try? NSAttributedString(
            url: url,
            options: [
                .documentType: url.pathExtension == "rtfd"
                    ? NSAttributedString.DocumentType.rtfd : NSAttributedString.DocumentType.rtf,
            ],
            documentAttributes: nil
        )
    }

    /// `text` as a web archive whose pictures carry their size in points.
    /// Mail's editor pastes an RTFD picture at one point a pixel, so a figure
    /// rendered at 2× lands twice its size; in an archive the size is said.
    /// The archive is AppKit's own, the same HTML that paste makes, with a
    /// `width` and `height` written into each `<img>`. Nil when it cannot be
    /// made, which leaves the RTFD.
    static func sizedWebArchive(_ text: NSAttributedString) -> Data? {
        guard let archive = data(text, as: .webArchive),
              var plist = try? PropertyListSerialization.propertyList(from: archive, format: nil) as? [String: Any],
              var main = plist["WebMainResource"] as? [String: Any],
              let body = main["WebResourceData"] as? Data,
              var html = String(data: body, encoding: .utf8) else { return nil }
        for picture in pictures(in: text) {
            guard let name = picture.preferredFilename, let bytes = picture.regularFileContents,
                  let size = NSImage(data: bytes)?.size, size.width >= 1, size.height >= 1 else { continue }
            let source = "<img src=\"file:///\(name)\""
            let sized = "\(source) width=\"\(Int(size.width.rounded()))\" height=\"\(Int(size.height.rounded()))\""
            html = html.replacingOccurrences(of: source, with: sized)
        }
        main["WebResourceData"] = Data(html.utf8)
        plist["WebMainResource"] = main
        return try? PropertyListSerialization.data(fromPropertyList: plist, format: .binary, options: 0)
    }

    /// Whether `id` may name a render: it becomes a file name and a query
    /// value, so it is held to letters, digits, `-` and `_`.
    static func isValidId(_ id: String) -> Bool {
        guard !id.isEmpty, id.count <= 128 else { return false }
        return id.unicodeScalars.allSatisfy { scalar in
            (scalar.isASCII && CharacterSet.alphanumerics.contains(scalar)) || scalar == "-" || scalar == "_"
        }
    }

    /// Remove every process directory under `root` whose process is no
    /// longer running, and anything there that is not a process directory.
    /// `isAlive` is the test's seam.
    static func sweepStale(isAlive: (Int32) -> Bool = ShareRenderOutput.processIsAlive) {
        let manager = FileManager.default
        guard let entries = try? manager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) else { return }
        for entry in entries {
            if let pid = Int32(entry.lastPathComponent), isAlive(pid) { continue }
            try? manager.removeItem(at: entry)
        }
    }

    /// Whether a process with `pid` exists (signal 0 delivers nothing; it only
    /// checks). A process owned by another user still exists.
    static func processIsAlive(_ pid: Int32) -> Bool {
        guard pid > 0 else { return false }
        return kill(pid, 0) == 0 || errno == EPERM
    }
}
