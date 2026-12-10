import ObjectiveC
import SwiftUI
import WebKit

#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// Observable coordinator owning the live WKWebView + NativeBridge so SwiftUI
/// scene lifecycle and hardware keyboard commands can forward events directly.
final class WebViewCoordinator: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let bridge = NativeBridge()
    weak var webView: WKWebView?

    private func openExternal(_ url: URL) {
        #if os(iOS)
        UIApplication.shared.open(url)
        #elseif os(macOS)
        NSWorkspace.shared.open(url)
        #endif
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if AppSchemeHandler.isAppURL(url) {
            decisionHandler(.allow)
            return
        }
        if navigationAction.navigationType == .linkActivated,
           let scheme = url.scheme?.lowercased(),
           scheme == "http" || scheme == "https" {
            openExternal(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.cancel)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           scheme == "http" || scheme == "https" {
            openExternal(url)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        // Allow microphone capture only for main frame of our bundled orca-ipad://app origin.
        if frame.isMainFrame,
           origin.protocol.lowercased() == AppSchemeHandler.scheme,
           origin.host.lowercased() == AppSchemeHandler.host,
           type == .microphone {
            decisionHandler(.grant)
        } else {
            decisionHandler(.deny)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView.url == nil {
            webView.load(URLRequest(url: AppSchemeHandler.appURL))
        } else {
            webView.reload()
        }
    }

    // MARK: JavaScript dialogs
    // Without these delegates WebKit answers window.alert/confirm/prompt silently
    // (confirm is always false, prompt always null). Only the bundled app may open them.

    private static func isAppFrame(_ frame: WKFrameInfo) -> Bool {
        frame.isMainFrame
            && frame.securityOrigin.protocol.lowercased() == AppSchemeHandler.scheme
            && frame.securityOrigin.host.lowercased() == AppSchemeHandler.host
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        guard Self.isAppFrame(frame) else { return completionHandler() }
        presentDialog(in: webView, message: message, cancelTitle: nil, text: nil) { _, _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        guard Self.isAppFrame(frame) else { return completionHandler(false) }
        presentDialog(in: webView, message: message, cancelTitle: "Cancel", text: nil) { ok, _ in completionHandler(ok) }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        guard Self.isAppFrame(frame) else { return completionHandler(nil) }
        presentDialog(in: webView, message: prompt, cancelTitle: "Cancel", text: defaultText ?? "") { ok, value in
            completionHandler(ok ? (value ?? "") : nil)
        }
    }

    /// Shows one native dialog and calls `done` exactly once (WebKit requires it): `ok` is true for
    /// the OK button, `value` is the text field's content when `text` is given.
    private func presentDialog(
        in webView: WKWebView,
        message: String,
        cancelTitle: String?,
        text: String?,
        done: @escaping (_ ok: Bool, _ value: String?) -> Void
    ) {
        #if os(iOS)
        guard var presenter = webView.window?.rootViewController else { return done(false, nil) }
        while let next = presenter.presentedViewController { presenter = next }
        if presenter.isBeingDismissed || presenter is UIAlertController { return done(false, nil) }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        if let text { alert.addTextField { $0.text = text } }
        if let cancelTitle {
            alert.addAction(UIAlertAction(title: cancelTitle, style: .cancel) { _ in done(false, nil) })
        }
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            done(true, alert?.textFields?.first?.text)
        })
        presenter.present(alert, animated: true)
        #elseif os(macOS)
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        if let cancelTitle { alert.addButton(withTitle: cancelTitle) }
        var field: NSTextField?
        if let text {
            let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
            input.stringValue = text
            alert.accessoryView = input
            field = input
        }
        let finish: (NSApplication.ModalResponse) -> Void = { response in
            done(response == .alertFirstButtonReturn, field?.stringValue)
        }
        if let window = webView.window {
            alert.beginSheetModal(for: window, completionHandler: finish)
        } else {
            finish(alert.runModal())
        }
        #endif
    }
}

#if os(iOS)

/// Full-bleed WKWebView host configured for iPadOS 17+ Split View, Slide Over,
/// Stage Manager, hardware keyboard, and keyboardLayoutGuide viewport resizing.
struct WebViewContainer: UIViewControllerRepresentable {
    @ObservedObject var coordinator: WebViewCoordinator

    func makeUIViewController(context: Context) -> WebViewHostController {
        WebViewHostController(coordinator: coordinator)
    }

    func updateUIViewController(_ uiViewController: WebViewHostController, context: Context) {}
}

final class WebViewHostController: UIViewController {
    private static let darkBackground = UIColor(red: 0x0A / 255, green: 0x0A / 255, blue: 0x0B / 255, alpha: 1)

    private let coordinator: WebViewCoordinator
    private var webView: WKWebView!

    init(coordinator: WebViewCoordinator) {
        self.coordinator = coordinator
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func loadView() {
        let root = UIView()
        root.backgroundColor = Self.darkBackground
        view = root
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.setURLSchemeHandler(AppSchemeHandler(), forURLScheme: AppSchemeHandler.scheme)
        let platformScript = WKUserScript(
            source: "window.__orcaPlatform = 'ipados';",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(platformScript)
        config.userContentController.add(coordinator.bridge, name: NativeBridge.handlerName)

        let web = WKWebView(frame: .zero, configuration: config)
        #if DEBUG
        web.isInspectable = true
        #endif
        web.allowsBackForwardNavigationGestures = false
        web.isOpaque = false
        web.backgroundColor = Self.darkBackground
        web.scrollView.backgroundColor = Self.darkBackground
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = coordinator
        web.uiDelegate = coordinator
        web.translatesAutoresizingMaskIntoConstraints = false
        Self.hideKeyboardAccessoryBar(of: web)

        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])

        webView = web
        coordinator.webView = web
        coordinator.bridge.webView = web

        web.load(URLRequest(url: AppSchemeHandler.appURL))
    }

    /// Removes WebKit's redundant `< > Done` bar above the iPad software keyboard so
    /// Orca's own TerminalAccessoryBar sits cleanly flush with the keyboard.
    private static func hideKeyboardAccessoryBar(of webView: WKWebView) {
        guard let contentView = webView.scrollView.subviews.first(where: {
            String(describing: type(of: $0)).hasPrefix("WKContent")
        }) else {
            return
        }
        let baseClass: AnyClass = type(of: contentView)
        let subclassName = "\(NSStringFromClass(baseClass))_OrcaIPadNoAccessory"
        let subclass: AnyClass
        if let existing = NSClassFromString(subclassName) {
            subclass = existing
        } else {
            guard let created = objc_allocateClassPair(baseClass, subclassName, 0) else {
                return
            }
            let nilAccessory: @convention(block) (AnyObject) -> UIView? = { _ in nil }
            let selector = #selector(getter: UIResponder.inputAccessoryView)
            if let method = class_getInstanceMethod(UIResponder.self, selector),
               let typeEncoding = method_getTypeEncoding(method) {
                class_addMethod(created, selector, imp_implementationWithBlock(nilAccessory), typeEncoding)
            }
            objc_registerClassPair(created)
            subclass = created
        }
        object_setClass(contentView, subclass)
    }

    deinit {
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: NativeBridge.handlerName)
    }
}

#elseif os(macOS)

/// Native macOS AppKit WKWebView host sharing the exact bundled web app,
/// custom `orca-ipad://app/` scheme, E2EE v2 transport, Keychain, and NativeBridge.
struct WebViewContainer: NSViewRepresentable {
    @ObservedObject var coordinator: WebViewCoordinator

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.setURLSchemeHandler(AppSchemeHandler(), forURLScheme: AppSchemeHandler.scheme)
        let platformScript = WKUserScript(
            source: "window.__orcaPlatform = 'macos';",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(platformScript)
        config.userContentController.add(coordinator.bridge, name: NativeBridge.handlerName)
        #if DEBUG
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        #endif

        let web = WKWebView(frame: .zero, configuration: config)
        #if DEBUG
        web.isInspectable = true
        #endif
        web.allowsBackForwardNavigationGestures = false
        web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = coordinator
        web.uiDelegate = coordinator

        coordinator.webView = web
        coordinator.bridge.webView = web

        web.load(URLRequest(url: AppSchemeHandler.appURL))
        return web
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}

    static func dismantleNSView(_ nsView: WKWebView, coordinator: ()) {
        nsView.configuration.userContentController.removeScriptMessageHandler(forName: NativeBridge.handlerName)
    }
}

#endif
