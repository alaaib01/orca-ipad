import Foundation
import WebKit

#if os(iOS)
import GameController
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// WKScriptMessageHandler (`orcaBridge`) bridging `src/native/bridge.ts` to native iPadOS & macOS APIs.
final class NativeBridge: NSObject, WKScriptMessageHandler {
    static let handlerName = "orcaBridge"

    weak var webView: WKWebView? {
        didSet {
            #if os(iOS)
            keyboardMonitor?.webViewDidChange()
            #endif
        }
    }
    private let keychain: KeychainStore
    #if os(iOS)
    private var keyboardMonitor: KeyboardStateMonitor?
    #endif

    init(keychain: KeychainStore = .shared) {
        self.keychain = keychain
        super.init()
        #if os(iOS)
        keyboardMonitor = KeyboardStateMonitor { [weak self] state in
            self?.dispatchNativeEvent("keyboardState", payload: state)
        }
        keyboardMonitor?.window = { [weak self] in self?.webView?.window }
        #endif
    }

    /// Keyboard state for `keyboard.state`. The Mac app has no software keyboard: always hardware.
    private func currentKeyboardState() -> [String: Any] {
        #if os(iOS)
        return keyboardMonitor?.state ?? ["hardwareKeyboard": false, "dockedOverlap": 0]
        #else
        return ["hardwareKeyboard": true, "dockedOverlap": 0]
        #endif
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

        case "keyboard.state":
            let state = currentKeyboardState()
            if let requestId {
                resolveJS(requestId: requestId, result: state, error: nil)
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

        case "notification.send":
            let notifId = payload["id"] as? String
            let title = (payload["title"] as? String) ?? "Nexora"
            let subtitle = payload["subtitle"] as? String
            let body = (payload["body"] as? String) ?? ""
            let worktreeId = payload["worktreeId"] as? String
            let sound = (payload["sound"] as? Bool) ?? true
            PushNotificationManager.shared.sendLocalNotification(
                id: notifId,
                title: title,
                subtitle: subtitle,
                body: body,
                worktreeId: worktreeId,
                sound: sound
            ) { [weak self] ok, err in
                guard let self, let requestId else { return }
                self.resolveJS(requestId: requestId, result: ok, error: err)
            }

        case "notification.clear":
            let ids = (payload["ids"] as? [String]) ?? []
            PushNotificationManager.shared.clearLocalNotifications(ids: ids)
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "floatingPet.setEnabled":
            let enabled = (payload["enabled"] as? Bool) ?? false
            #if os(macOS)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                FloatingPetPanelController.shared.mainBridge = self
                FloatingPetPanelController.shared.setEnabled(enabled)
                if let requestId {
                    self.resolveJS(requestId: requestId, result: true, error: nil)
                }
            }
            #else
            if let requestId {
                resolveJS(requestId: requestId, result: false, error: nil)
            }
            #endif

        case "floatingPet.publishState":
            #if os(macOS)
            if let stateObj = payload["state"] {
                FloatingPetPanelController.shared.mainBridge = self
                FloatingPetPanelController.shared.publishState(stateObj)
            }
            #endif
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "floatingPet.actionResult":
            #if os(macOS)
            if let actionId = payload["id"] as? String {
                FloatingPetPanelController.shared.sendActionResult(id: actionId, result: payload["result"])
            }
            #endif
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "floatingPet.openMain":
            #if os(macOS)
            FloatingPetPanelController.shared.showMainWindow()
            #endif
            if let requestId {
                resolveJS(requestId: requestId, result: true, error: nil)
            }

        case "floatingPet.hideMain":
            #if os(macOS)
            FloatingPetPanelController.shared.hideMainWindow()
            #endif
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

    func dispatchNativeEvent(_ eventName: String, payload: Any) {
        guard let nameJS = encodeJSONString(eventName) else { return }
        let payloadJS: String
        if JSONSerialization.isValidJSONObject(payload),
           let data = try? JSONSerialization.data(withJSONObject: payload),
           let json = String(data: data, encoding: .utf8) {
            payloadJS = json
        } else {
            payloadJS = "{}"
        }
        let js = "window.__orcaNativeEvent && window.__orcaNativeEvent(\(nameJS), \(payloadJS));"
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

#if os(iOS)
/// Tracks hardware-keyboard presence and the docked software keyboard's overlap, and reports every
/// change. The web view is pinned to `keyboardLayoutGuide`, so the page cannot measure the keyboard.
final class KeyboardStateMonitor {
    private(set) var state: [String: Any]
    var window: () -> UIWindow? = { nil }
    private let onChange: ([String: Any]) -> Void
    private var hardware: Bool
    private var overlap: Double = 0
    private var observers: [NSObjectProtocol] = []

    init(onChange: @escaping ([String: Any]) -> Void) {
        self.onChange = onChange
        hardware = GCKeyboard.coalesced != nil
        state = ["hardwareKeyboard": hardware, "dockedOverlap": 0.0]
        let center = NotificationCenter.default
        let hardwareChanged: (Notification) -> Void = { [weak self] _ in
            self?.hardware = GCKeyboard.coalesced != nil
            self?.publish()
        }
        observers.append(center.addObserver(forName: .GCKeyboardDidConnect, object: nil, queue: .main, using: hardwareChanged))
        observers.append(center.addObserver(forName: .GCKeyboardDidDisconnect, object: nil, queue: .main, using: hardwareChanged))
        observers.append(center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
            self?.frameChanged(note)
        })
        observers.append(center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
            self?.overlap = 0
            self?.publish()
        })
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    /// A (re)attached web view gets the current state.
    func webViewDidChange() { publish(force: true) }

    private func frameChanged(_ note: Notification) {
        if let isLocal = note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool, !isLocal { return }
        guard let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        guard let screen = (note.object as? UIScreen) ?? window()?.screen else { return }
        let screenBounds = screen.bounds
        // Docked keyboards span the screen width and sit on its bottom edge; a floating one does not.
        let docked = frame.width >= screenBounds.width * 0.9 && frame.maxY >= screenBounds.maxY - 1
        if docked, let win = window() {
            let local = win.convert(frame, from: win.screen.coordinateSpace)
            overlap = max(0, Double(win.bounds.maxY - local.minY))
        } else {
            overlap = docked ? Double(frame.height) : 0
        }
        publish()
    }

    private func publish(force: Bool = false) {
        let next: [String: Any] = ["hardwareKeyboard": hardware, "dockedOverlap": overlap]
        let unchanged = (state["hardwareKeyboard"] as? Bool) == hardware && (state["dockedOverlap"] as? Double) == overlap
        state = next
        if unchanged && !force { return }
        onChange(next)
    }
}
#endif

#if os(macOS)
/// Borderless, transparent, always-on-top NSPanel that lets the Orca Desktop Pet
/// move anywhere across all macOS monitors & Spaces, and accept keyboard input
/// for inline Pet Chat without opening or activating the main Orca window.
final class FloatingPetPanel: NSPanel {
    var allowsKeyFocus: Bool = false

    override var canBecomeKey: Bool {
        allowsKeyFocus
    }

    override var canBecomeMain: Bool {
        false
    }
}

final class FloatingPetPanelController: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static let shared = FloatingPetPanelController()

    private static let centerXKey = "orca.mac.floatingPet.centerX.v1"
    private static let centerYKey = "orca.mac.floatingPet.centerY.v1"

    weak var mainBridge: NativeBridge?

    private var panel: FloatingPetPanel?
    private var webView: WKWebView?
    private var latestStateJSON: String?
    private var isWebLoaded = false

    private var petCenterScreen: CGPoint = .zero
    private var currentWidth: CGFloat = 148
    private var currentHeight: CGFloat = 148
    private var currentAnchorX: CGFloat = 74
    private var currentAnchorY: CGFloat = 74

    var isVisible: Bool {
        panel?.isVisible ?? false
    }

    private override init() {
        super.init()
    }

    func setEnabled(_ enabled: Bool) {
        DispatchQueue.main.async {
            if enabled {
                self.ensurePanel()
                self.applyFrameFromAnchor()
                self.panel?.orderFrontRegardless()
                self.mainBridge?.dispatchNativeEvent("floatingPetRequestState", payload: [:])
            } else {
                self.panel?.allowsKeyFocus = false
                self.panel?.orderOut(nil)
            }
        }
    }

    func showMainWindow() {
        DispatchQueue.main.async {
            NSApplication.shared.activate(ignoringOtherApps: true)
            if let mainWin = NSApplication.shared.windows.first(where: { !($0 is FloatingPetPanel) }) {
                mainWin.deminiaturize(nil)
                mainWin.makeKeyAndOrderFront(nil)
            }
        }
    }

    func hideMainWindow() {
        DispatchQueue.main.async {
            for win in NSApplication.shared.windows where !(win is FloatingPetPanel) {
                win.orderOut(nil)
            }
        }
    }

    func publishState(_ stateObj: Any) {
        guard JSONSerialization.isValidJSONObject(stateObj),
              let data = try? JSONSerialization.data(withJSONObject: stateObj),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        DispatchQueue.main.async {
            self.latestStateJSON = json
            guard self.isWebLoaded, let wv = self.webView else { return }
            let js = "window.__orcaNativeEvent && window.__orcaNativeEvent('floatingPetState', \(json));"
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func sendActionResult(id: String, result: Any?) {
        var wrapper: [String: Any] = ["id": id]
        if let result {
            wrapper["result"] = result
        }
        guard JSONSerialization.isValidJSONObject(wrapper),
              let data = try? JSONSerialization.data(withJSONObject: wrapper),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        DispatchQueue.main.async {
            guard let wv = self.webView else { return }
            let js = "window.__orcaNativeEvent && window.__orcaNativeEvent('floatingPetActionResult', \(json));"
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func ensurePanel() {
        if panel != nil { return }

        let defaults = UserDefaults.standard
        if defaults.object(forKey: Self.centerXKey) != nil && defaults.object(forKey: Self.centerYKey) != nil {
            petCenterScreen = CGPoint(
                x: defaults.double(forKey: Self.centerXKey),
                y: defaults.double(forKey: Self.centerYKey)
            )
            petCenterScreen = clampPetCenter(petCenterScreen)
        } else {
            let screenFrame = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame
                ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
            petCenterScreen = CGPoint(x: screenFrame.maxX - 84, y: screenFrame.minY + 84)
        }

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AppSchemeHandler(), forURLScheme: AppSchemeHandler.scheme)
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false

        let bootstrapJS = """
        window.__orcaPlatform = 'macos';
        window.__orcaFloatingPet = true;
        """
        config.userContentController.addUserScript(
            WKUserScript(source: bootstrapJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        config.userContentController.add(self, name: NativeBridge.handlerName)

        let initialRect = NSRect(x: 0, y: 0, width: currentWidth, height: currentHeight)
        let wv = WKWebView(frame: initialRect, configuration: config)
        wv.navigationDelegate = self
        wv.setValue(false, forKey: "drawsBackground")
        wv.autoresizingMask = [.width, .height]
        wv.wantsLayer = true
        wv.layer?.backgroundColor = NSColor.clear.cgColor

        let p = FloatingPetPanel(
            contentRect: initialRect,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        p.level = .floating
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        p.hidesOnDeactivate = false
        p.isMovableByWindowBackground = false
        p.contentView = wv

        self.panel = p
        self.webView = wv
        self.isWebLoaded = false

        var comps = URLComponents(url: AppSchemeHandler.appURL, resolvingAgainstBaseURL: false)
        comps?.queryItems = [URLQueryItem(name: "surface", value: "floating-pet")]
        let targetURL = comps?.url ?? AppSchemeHandler.appURL
        wv.load(URLRequest(url: targetURL))
    }

    private func screenContaining(_ point: CGPoint) -> NSScreen? {
        for screen in NSScreen.screens where screen.frame.contains(point) {
            return screen
        }
        return NSScreen.main ?? NSScreen.screens.first
    }

    private func clampPetCenter(_ point: CGPoint) -> CGPoint {
        let screens = NSScreen.screens
        guard !screens.isEmpty else { return point }
        // Find screen closest to point so dragging across multiple displays works effortlessly
        var bestScreen = screens[0]
        var bestDist = CGFloat.greatestFiniteMagnitude
        for s in screens {
            let f = s.visibleFrame
            let cx = min(max(point.x, f.minX), f.maxX)
            let cy = min(max(point.y, f.minY), f.maxY)
            let d = hypot(point.x - cx, point.y - cy)
            if d < bestDist {
                bestDist = d
                bestScreen = s
            }
        }
        let vf = bestScreen.visibleFrame
        let margin: CGFloat = 34
        return CGPoint(
            x: min(max(point.x, vf.minX + margin), vf.maxX - margin),
            y: min(max(point.y, vf.minY + margin), vf.maxY - margin)
        )
    }

    private func computeAlignment() -> [String: String] {
        let vf = screenContaining(petCenterScreen)?.visibleFrame
            ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let alignH = petCenterScreen.x > vf.midX ? "right" : "left"
        let alignV = petCenterScreen.y < vf.midY ? "above" : "below"
        return ["alignH": alignH, "alignV": alignV]
    }

    private func applyFrameFromAnchor() {
        guard let panel else { return }
        let vf = screenContaining(petCenterScreen)?.visibleFrame
            ?? NSRect(x: 0, y: 0, width: 1440, height: 900)

        var originX = petCenterScreen.x - currentAnchorX
        var originY = petCenterScreen.y - (currentHeight - currentAnchorY)

        // Keep expanded hub/bubbles neatly inside the visible screen bounds
        if currentWidth <= vf.width {
            originX = min(max(originX, vf.minX + 6), vf.maxX - currentWidth - 6)
        }
        if currentHeight <= vf.height {
            originY = min(max(originY, vf.minY + 6), vf.maxY - currentHeight - 6)
        }

        let frame = NSRect(
            x: round(originX),
            y: round(originY),
            width: round(currentWidth),
            height: round(currentHeight)
        )
        panel.setFrame(frame, display: true)
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        isWebLoaded = true
        if let json = latestStateJSON {
            let js = "window.__orcaNativeEvent && window.__orcaNativeEvent('floatingPetState', \(json));"
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
        mainBridge?.dispatchNativeEvent("floatingPetRequestState", payload: [:])
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == NativeBridge.handlerName,
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else {
            return
        }
        guard message.frameInfo.isMainFrame,
              let frameURL = message.frameInfo.request.url,
              AppSchemeHandler.isAppURL(frameURL) else {
            return
        }

        let requestId = body["requestId"] as? String
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch action {
        case "floatingPet.move":
            let dx = (payload["dx"] as? Double) ?? 0
            let dy = (payload["dy"] as? Double) ?? 0
            let clampedDx = min(max(dx, -2000), 2000)
            let clampedDy = min(max(dy, -2000), 2000)
            DispatchQueue.main.async {
                self.petCenterScreen = self.clampPetCenter(
                    CGPoint(
                        x: self.petCenterScreen.x + CGFloat(clampedDx),
                        y: self.petCenterScreen.y - CGFloat(clampedDy)
                    )
                )
                UserDefaults.standard.set(Double(self.petCenterScreen.x), forKey: Self.centerXKey)
                UserDefaults.standard.set(Double(self.petCenterScreen.y), forKey: Self.centerYKey)
                self.applyFrameFromAnchor()
                if let requestId {
                    self.resolvePetJS(requestId: requestId, result: self.computeAlignment(), error: nil)
                }
            }

        case "floatingPet.setLayout":
            let width = CGFloat(min(max((payload["width"] as? Double) ?? 148, 80), 960))
            let height = CGFloat(min(max((payload["height"] as? Double) ?? 148, 80), 860))
            let anchorX = CGFloat((payload["anchorX"] as? Double) ?? Double(width / 2))
            let anchorY = CGFloat((payload["anchorY"] as? Double) ?? Double(height / 2))
            let interactive = (payload["interactive"] as? Bool) ?? false
            DispatchQueue.main.async {
                self.currentWidth = width
                self.currentHeight = height
                self.currentAnchorX = anchorX
                self.currentAnchorY = anchorY
                self.applyFrameFromAnchor()
                if let panel = self.panel {
                    panel.allowsKeyFocus = interactive
                    if interactive {
                        panel.makeKeyAndOrderFront(nil)
                    } else {
                        panel.orderFrontRegardless()
                    }
                }
                if let requestId {
                    self.resolvePetJS(requestId: requestId, result: self.computeAlignment(), error: nil)
                }
            }

        case "floatingPet.requestState":
            mainBridge?.dispatchNativeEvent("floatingPetRequestState", payload: [:])
            if let requestId {
                resolvePetJS(requestId: requestId, result: computeAlignment(), error: nil)
            }

        case "floatingPet.action":
            mainBridge?.dispatchNativeEvent("floatingPetAction", payload: payload)
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        case "floatingPet.openMain":
            showMainWindow()
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        case "floatingPet.hideMain":
            hideMainWindow()
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        case "copyToClipboard":
            if let text = payload["text"] as? String {
                DispatchQueue.main.async {
                    let pb = NSPasteboard.general
                    pb.clearContents()
                    pb.setString(text, forType: .string)
                }
            }
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        case "readFromClipboard":
            DispatchQueue.main.async {
                let text = NSPasteboard.general.string(forType: .string) ?? ""
                if let requestId {
                    self.resolvePetJS(requestId: requestId, result: text, error: nil)
                }
            }

        case "haptic":
            let style = (payload["style"] as? String) ?? "light"
            DispatchQueue.main.async {
                let pattern: NSHapticFeedbackManager.FeedbackPattern =
                    style == "selection" ? .alignment : .generic
                NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .default)
            }
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        case "notification.send":
            let notifId = payload["id"] as? String
            let title = (payload["title"] as? String) ?? "Nexora"
            let subtitle = payload["subtitle"] as? String
            let body = (payload["body"] as? String) ?? ""
            let worktreeId = payload["worktreeId"] as? String
            let sound = (payload["sound"] as? Bool) ?? true
            PushNotificationManager.shared.sendLocalNotification(
                id: notifId,
                title: title,
                subtitle: subtitle,
                body: body,
                worktreeId: worktreeId,
                sound: sound
            ) { [weak self] ok, err in
                guard let self, let requestId else { return }
                self.resolvePetJS(requestId: requestId, result: ok, error: err)
            }

        case "notification.clear":
            let ids = (payload["ids"] as? [String]) ?? []
            PushNotificationManager.shared.clearLocalNotifications(ids: ids)
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        case "openExternalUrl":
            if let urlStr = payload["url"] as? String,
               let url = URL(string: urlStr),
               ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(url)
            }
            if let requestId {
                resolvePetJS(requestId: requestId, result: true, error: nil)
            }

        default:
            if let requestId {
                resolvePetJS(requestId: requestId, result: nil, error: "Unsupported floating pet action: \(action)")
            }
        }
    }

    private func resolvePetJS(requestId: String, result: Any?, error: String?) {
        guard let reqData = try? JSONSerialization.data(withJSONObject: [requestId]),
              let reqArr = String(data: reqData, encoding: .utf8),
              reqArr.count >= 2 else { return }
        let reqIdJS = String(reqArr.dropFirst().dropLast())

        let resultJS: String
        if let result {
            if let str = result as? String,
               let d = try? JSONSerialization.data(withJSONObject: [str]),
               let a = String(data: d, encoding: .utf8), a.count >= 2 {
                resultJS = String(a.dropFirst().dropLast())
            } else if let b = result as? Bool {
                resultJS = b ? "true" : "false"
            } else if JSONSerialization.isValidJSONObject(result),
                      let d = try? JSONSerialization.data(withJSONObject: result),
                      let j = String(data: d, encoding: .utf8) {
                resultJS = j
            } else {
                resultJS = "null"
            }
        } else {
            resultJS = "null"
        }

        let errorJS: String
        if let error,
           let d = try? JSONSerialization.data(withJSONObject: [error]),
           let a = String(data: d, encoding: .utf8), a.count >= 2 {
            errorJS = String(a.dropFirst().dropLast())
        } else {
            errorJS = "undefined"
        }

        let js = "window.__orcaNativeResolve && window.__orcaNativeResolve(\(reqIdJS), \(resultJS), \(errorJS));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}
#endif
