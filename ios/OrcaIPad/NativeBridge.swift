import Foundation
import WebKit

#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// WKScriptMessageHandler (`orcaBridge`) bridging `src/native/bridge.ts` to native iPadOS & macOS APIs.
final class NativeBridge: NSObject, WKScriptMessageHandler {
    static let handlerName = "orcaBridge"

    weak var webView: WKWebView?
    private let keychain: KeychainStore

    init(keychain: KeychainStore = .shared) {
        self.keychain = keychain
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == Self.handlerName,
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else {
            return
        }

        // Restrict privileged bridge actions to the main frame of orca-ipad://app.
        guard message.frameInfo.isMainFrame,
              let frameURL = message.frameInfo.request.url,
              AppSchemeHandler.isAppURL(frameURL) else {
            if let reqId = body["requestId"] as? String {
                resolveJS(requestId: reqId, result: nil, error: "Unauthorized origin")
            }
            return
        }

        let requestId = body["requestId"] as? String
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch action {
        case "keychain.get", "getPairingRecord":
            let key = (payload["key"] as? String) ?? KeychainStore.pairingKey
            let value = keychain.get(key)
            if let requestId {
                resolveJS(requestId: requestId, result: value, error: nil)
            }

        case "keychain.set", "savePairingRecord":
            let key = (payload["key"] as? String) ?? KeychainStore.pairingKey
            let value = (payload["value"] as? String) ?? (payload["json"] as? String) ?? ""
            let ok = keychain.set(value, for: key)
            if let requestId {
                resolveJS(requestId: requestId, result: ok, error: ok ? nil : "Keychain write failed")
            }

        case "keychain.delete", "clearPairingRecord":
            let key = (payload["key"] as? String) ?? KeychainStore.pairingKey
            let ok = keychain.delete(key)
            if let requestId {
                resolveJS(requestId: requestId, result: ok, error: ok ? nil : "Keychain delete failed")
            }

        case "haptic":
            let style = (payload["style"] as? String) ?? "light"
            triggerHaptic(style: style)
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "share", "shareText":
            let text = (payload["text"] as? String) ?? ""
            let title = payload["title"] as? String
            presentShareSheet(text: text, title: title)
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "copyToClipboard":
            if let text = payload["text"] as? String {
                DispatchQueue.main.async {
                    #if os(iOS)
                    UIPasteboard.general.string = text
                    #elseif os(macOS)
                    let pb = NSPasteboard.general
                    pb.clearContents()
                    pb.setString(text, forType: .string)
                    #endif
                }
            }
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "readFromClipboard":
            DispatchQueue.main.async { [weak self] in
                #if os(iOS)
                let text = UIPasteboard.general.string ?? ""
                #elseif os(macOS)
                let text = NSPasteboard.general.string(forType: .string) ?? ""
                #endif
                if let requestId {
                    self?.resolveJS(requestId: requestId, result: text, error: nil)
                }
            }

        case "openExternalUrl":
            if let urlStr = payload["url"] as? String,
               let url = URL(string: urlStr),
               ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                #if os(iOS)
                UIApplication.shared.open(url)
                #elseif os(macOS)
                NSWorkspace.shared.open(url)
                #endif
            }
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "push.register":
            PushNotificationManager.shared.registerForPush { [weak self] outcome in
                guard let self, let requestId else { return }
                switch outcome {
                case .success(let res):
                    self.resolveJS(
                        requestId: requestId,
                        result: [
                            "token": res.token,
                            "apnsEnvironment": res.apnsEnvironment,
                            "bundleId": res.bundleId
                        ],
                        error: nil
                    )
                case .failure(let err):
                    self.resolveJS(requestId: requestId, result: nil, error: err.localizedDescription)
                }
            }

        case "push.status":
            PushNotificationManager.shared.getStatus { [weak self] statusDict in
                guard let self, let requestId else { return }
                self.resolveJS(requestId: requestId, result: statusDict, error: nil)
            }

        case "push.clearBadge":
            PushNotificationManager.shared.clearBadge()
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        default:
            if let requestId {
                resolveJS(requestId: requestId, result: nil, error: "Unknown bridge action: \(action)")
            }
        }
    }

    func dispatchLifecycle(_ event: String) {
        guard let encoded = encodeJSONString(event) else { return }
        let js = """
        window.__orcaNativeEvent && window.__orcaNativeEvent('lifecycle', \(encoded));
        window.__orcaNative && window.__orcaNative.dispatchLifecycle && window.__orcaNative.dispatchLifecycle(\(encoded));
        """
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.webView, let url = webView.url, AppSchemeHandler.isAppURL(url) else { return }
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func dispatchShortcut(key: String, meta: Bool = true, shift: Bool = false, command: String? = nil) {
        var dict: [String: Any] = ["key": key, "meta": meta, "shift": shift]
        if let command {
            dict["command"] = command
        }
        guard JSONSerialization.isValidJSONObject(dict),
              let data = try? JSONSerialization.data(withJSONObject: dict),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = """
        window.__orcaNativeEvent && window.__orcaNativeEvent('hardwareShortcut', \(json));
        window.__orcaNative && window.__orcaNative.dispatchShortcut && window.__orcaNative.dispatchShortcut(\(json));
        """
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.webView, let url = webView.url, AppSchemeHandler.isAppURL(url) else { return }
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func dispatchPushTapped(_ userInfo: [AnyHashable: Any]) {
        var dict: [String: Any] = [:]
        if let orca = userInfo["orca"] as? [String: Any] {
            for (k, v) in orca {
                if let s = v as? String {
                    dict[k] = s
                } else if let b = v as? Bool {
                    dict[k] = b
                } else if let n = v as? NSNumber, n.doubleValue.isFinite {
                    dict[k] = n
                }
            }
        }
        if let aps = userInfo["aps"] as? [String: Any],
           let alert = aps["alert"] as? [String: Any] {
            if let title = alert["title"] as? String { dict["title"] = title }
            if let body = alert["body"] as? String { dict["body"] = body }
        }
        guard JSONSerialization.isValidJSONObject(dict),
              let data = try? JSONSerialization.data(withJSONObject: dict),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.__orcaNativeEvent && window.__orcaNativeEvent('pushTapped', \(json));"
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.webView, let url = webView.url, AppSchemeHandler.isAppURL(url) else { return }
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func resolveJS(requestId: String, result: Any?, error: String?) {
        guard let reqIdJS = encodeJSONString(requestId) else { return }
        let resultJS: String
        if let result {
            if let str = result as? String {
                resultJS = encodeJSONString(str) ?? "null"
            } else if let bool = result as? Bool {
                resultJS = bool ? "true" : "false"
            } else if let num = result as? Int {
                resultJS = String(num)
            } else if let dbl = result as? Double, dbl.isFinite {
                resultJS = String(dbl)
            } else if JSONSerialization.isValidJSONObject(result),
                      let data = try? JSONSerialization.data(withJSONObject: result),
                      let encoded = String(data: data, encoding: .utf8) {
                resultJS = encoded
            } else {
                resultJS = "null"
            }
        } else {
            resultJS = "null"
        }
        let errorJS = error.flatMap { encodeJSONString($0) } ?? "undefined"
        let js = "window.__orcaNativeResolve && window.__orcaNativeResolve(\(reqIdJS), \(resultJS), \(errorJS));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func triggerHaptic(style: String) {
        DispatchQueue.main.async {
            #if os(iOS)
            switch style {
            case "selection":
                let gen = UISelectionFeedbackGenerator()
                gen.selectionChanged()
            case "success":
                let gen = UINotificationFeedbackGenerator()
                gen.notificationOccurred(.success)
            case "warning":
                let gen = UINotificationFeedbackGenerator()
                gen.notificationOccurred(.warning)
            case "error":
                let gen = UINotificationFeedbackGenerator()
                gen.notificationOccurred(.error)
            case "medium":
                let gen = UIImpactFeedbackGenerator(style: .medium)
                gen.impactOccurred()
            case "heavy":
                let gen = UIImpactFeedbackGenerator(style: .heavy)
                gen.impactOccurred()
            default:
                let gen = UIImpactFeedbackGenerator(style: .light)
                gen.impactOccurred()
            }
            #elseif os(macOS)
            let pattern: NSHapticFeedbackManager.FeedbackPattern =
                style == "selection" ? .alignment : .generic
            NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .default)
            #endif
        }
    }

    private func presentShareSheet(text: String, title: String?) {
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.webView else { return }
            let items: [Any] = title != nil ? [title!, text] : [text]
            #if os(iOS)
            guard let rootVC = webView.window?.rootViewController else { return }
            let activityVC = UIActivityViewController(activityItems: items, applicationActivities: nil)
            if let popover = activityVC.popoverPresentationController {
                popover.sourceView = webView
                popover.sourceRect = CGRect(
                    x: webView.bounds.midX,
                    y: webView.bounds.midY,
                    width: 1,
                    height: 1
                )
                popover.permittedArrowDirections = []
            }
            var topVC = rootVC
            while let presented = topVC.presentedViewController {
                topVC = presented
            }
            topVC.present(activityVC, animated: true)
            #elseif os(macOS)
            let picker = NSSharingServicePicker(items: items)
            let anchor = NSRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            picker.show(relativeTo: anchor, of: webView, preferredEdge: .minY)
            #endif
        }
    }

    private func encodeJSONString(_ string: String) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: [string]),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else {
            return nil
        }
        return String(arr.dropFirst().dropLast())
    }
}
