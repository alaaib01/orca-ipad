import Foundation
import WebKit

/// Serves the bundled Orca web application from `WebBundle/` over the custom
/// `orca-ipad://app/` scheme (providing a secure origin for WebCrypto, IndexedDB, and WebSockets).
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "orca-ipad"
    static let host = "app"
    static let appURL = URL(string: "orca-ipad://app/")!

    private let bundleRoot: URL

    init(bundleRoot: URL = (Bundle.main.resourceURL ?? Bundle.main.bundleURL).appendingPathComponent("WebBundle", isDirectory: true)) {
        self.bundleRoot = bundleRoot.standardizedFileURL
        super.init()
    }

    static func isAppURL(_ url: URL) -> Bool {
        url.scheme?.lowercased() == scheme && url.host?.lowercased() == host
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let requestURL = urlSchemeTask.request.url ?? Self.appURL
        guard Self.isAppURL(requestURL),
              let fileURL = resolveFileURL(for: requestURL),
              let data = try? Data(contentsOf: fileURL) else {
            respondNotFound(urlSchemeTask, url: requestURL)
            return
        }

        let headers = [
            "Content-Type": mimeType(for: fileURL.pathExtension.lowercased()),
            "Content-Length": String(data.count),
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
            "Access-Control-Allow-Origin": "orca-ipad://app",
            "Vary": "Origin",
        ]
        guard let response = HTTPURLResponse(
            url: requestURL,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            respondNotFound(urlSchemeTask, url: requestURL)
            return
        }

        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Synchronous local bundle reads finish immediately.
    }

    private func resolveFileURL(for url: URL) -> URL? {
        let rawPath = url.path
        let trimmed = rawPath.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let relativePath = trimmed.isEmpty ? "index.html" : trimmed

        // Strict path traversal guard: reject any ".." segment and verify resolved prefix.
        let segments = relativePath.split(separator: "/")
        if segments.contains("..") {
            return nil
        }

        let candidate = bundleRoot.appendingPathComponent(relativePath).standardizedFileURL
        let rootPrefix = bundleRoot.path.hasSuffix("/") ? bundleRoot.path : bundleRoot.path + "/"
        guard candidate.path.hasPrefix(rootPrefix) else {
            return nil
        }

        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDir), !isDir.boolValue {
            return candidate
        }

        // SPA fallback for client-side routes without a file extension.
        if candidate.pathExtension.isEmpty {
            let fallback = bundleRoot.appendingPathComponent("index.html").standardizedFileURL
            if FileManager.default.fileExists(atPath: fallback.path) {
                return fallback
            }
        }
        return nil
    }

    private func respondNotFound(_ task: WKURLSchemeTask, url: URL) {
        let headers = [
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
        ]
        if let response = HTTPURLResponse(
            url: url,
            statusCode: 404,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) {
            task.didReceive(response)
        }
        task.didReceive(Data("Not Found".utf8))
        task.didFinish()
    }

    private func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "map": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "wasm": return "application/wasm"
        default: return "application/octet-stream"
        }
    }
}
