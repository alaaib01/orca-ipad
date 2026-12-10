import Foundation
import UserNotifications

#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

struct PushRegistrationResult {
    let token: String
    let apnsEnvironment: String
    let bundleId: String
}

/// Manages iPadOS & macOS APNs authorization, remote device token registration,
/// foreground banner presentation, and notification tap routing.
final class PushNotificationManager: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushNotificationManager()

    weak var bridge: NativeBridge?

    private var pendingCallbacks: [(Result<PushRegistrationResult, Error>) -> Void] = []
    private var timeoutWorkItem: DispatchWorkItem?
    private(set) var cachedToken: String?
    private(set) var lastError: String?

    /// Resolves the actual APNs environment from the signed provisioning profile's
    /// `aps-environment` entitlement (`production` only when explicitly provisioned for
    /// App Store / TestFlight distribution; defaults to `sandbox` for all Xcode/dev builds,
    /// including Xcode Release launches).
    var apnsEnvironment: String {
        if let provisioned = Self.readProvisionedAPNsEnvironment() {
            return provisioned
        }
        return "sandbox"
    }

    private static func readProvisionedAPNsEnvironment() -> String? {
        #if os(iOS)
        let profileURL: URL? = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision")
        #elseif os(macOS)
        let profileURL: URL? = Bundle.main.bundleURL
            .appendingPathComponent("Contents", isDirectory: true)
            .appendingPathComponent("embedded.provisionprofile")
        #else
        let profileURL: URL? = nil
        #endif

        guard let url = profileURL,
              let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .isoLatin1) else {
            return nil
        }

        // Parse the plist XML embedded inside the CMS-signed provisioning profile.
        // iOS uses `aps-environment`; macOS uses `com.apple.developer.aps-environment`.
        let keyRange =
            text.range(of: "<key>com.apple.developer.aps-environment</key>")
            ?? text.range(of: "<key>aps-environment</key>")
        guard let keyRange else {
            return nil
        }
        let tail = text[keyRange.upperBound...]
        guard let strStart = tail.range(of: "<string>"),
              let strEnd = tail[strStart.upperBound...].range(of: "</string>") else {
            return nil
        }
        let value = tail[strStart.upperBound..<strEnd.lowerBound]
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        if value == "production" {
            return "production"
        }
        if value == "development" || value == "sandbox" {
            return "sandbox"
        }
        return nil
    }

    var bundleId: String {
        Bundle.main.bundleIdentifier ?? "com.orca.ipad.workstation"
    }

    private override init() {
        super.init()
    }

    func configure() {
        UNUserNotificationCenter.current().delegate = self
    }

    private func registerRemoteNotificationsOnMain() {
        #if os(iOS)
        UIApplication.shared.registerForRemoteNotifications()
        #elseif os(macOS)
        NSApplication.shared.registerForRemoteNotifications()
        #endif
    }

    func registerForPush(completion: @escaping (Result<PushRegistrationResult, Error>) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, error in
            DispatchQueue.main.async {
                guard let self else { return }
                if let error {
                    let ns = error as NSError
                    if ns.domain == UNErrorDomain && ns.code == UNError.Code.notificationsNotAllowed.rawValue {
                        // Raised when the binary is unsigned/ad-hoc signed and lacks the push entitlement.
                        let hint = NSError(
                            domain: "OrcaPush",
                            code: 2,
                            userInfo: [NSLocalizedDescriptionKey: "push_unavailable: This build is not code-signed with the push entitlement, so the system blocks notifications. Rebuild signed (scripts/build-ipad.sh --mac, without --unsigned) and relaunch."]
                        )
                        self.lastError = hint.localizedDescription
                        completion(.failure(hint))
                        return
                    }
                    self.lastError = error.localizedDescription
                    completion(.failure(error))
                    return
                }
                guard granted else {
                    let err = NSError(
                        domain: "OrcaPush",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: "push_denied: Notifications permission denied in System Settings."]
                    )
                    self.lastError = err.localizedDescription
                    completion(.failure(err))
                    return
                }

                if let cached = self.cachedToken, !cached.isEmpty {
                    completion(.success(PushRegistrationResult(
                        token: cached,
                        apnsEnvironment: self.apnsEnvironment,
                        bundleId: self.bundleId
                    )))
                    self.registerRemoteNotificationsOnMain()
                    return
                }

                self.pendingCallbacks.append(completion)
                if self.timeoutWorkItem == nil {
                    let work = DispatchWorkItem { [weak self] in
                        guard let self else { return }
                        let err = NSError(
                            domain: "OrcaPush",
                            code: 2,
                            userInfo: [NSLocalizedDescriptionKey: "push_timeout: APNs did not return a device token (requires a signed build with Push Notifications capability)."]
                        )
                        self.lastError = err.localizedDescription
                        self.flushPending(.failure(err))
                    }
                    self.timeoutWorkItem = work
                    DispatchQueue.main.asyncAfter(deadline: .now() + 15.0, execute: work)
                }
                self.registerRemoteNotificationsOnMain()
            }
        }
    }

    func didRegister(deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        DispatchQueue.main.async {
            self.cachedToken = hex
            self.lastError = nil
            let res = PushRegistrationResult(
                token: hex,
                apnsEnvironment: self.apnsEnvironment,
                bundleId: self.bundleId
            )
            self.flushPending(.success(res))
        }
    }

    func didFailToRegister(error: Error) {
        DispatchQueue.main.async {
            self.lastError = error.localizedDescription
            self.flushPending(.failure(error))
        }
    }

    func getStatus(completion: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            let authStatus = settings.authorizationStatus
            DispatchQueue.main.async {
                guard let self else { return }
                let authStr: String
                switch authStatus {
                case .authorized: authStr = "authorized"
                case .provisional: authStr = "provisional"
                case .denied: authStr = "denied"
                case .notDetermined: authStr = "notDetermined"
                #if os(iOS)
                case .ephemeral: authStr = "ephemeral"
                #endif
                @unknown default: authStr = "unknown"
                }

                var payload: [String: Any] = [
                    "authorizationStatus": authStr,
                    "apnsEnvironment": self.apnsEnvironment,
                    "bundleId": self.bundleId,
                    "hasToken": self.cachedToken != nil,
                ]
                if let tok = self.cachedToken, tok.count >= 12 {
                    payload["tokenPreview"] = "\(tok.prefix(6))…\(tok.suffix(6))"
                }
                if let err = self.lastError {
                    payload["lastError"] = err
                }
                completion(payload)
            }
        }
    }

    func sendLocalNotification(
        id: String?,
        title: String,
        subtitle: String?,
        body: String,
        worktreeId: String?,
        sound: Bool,
        completion: @escaping (Bool, String?) -> Void
    ) {
        let center = UNUserNotificationCenter.current()
        let scheduleNow = {
            let content = UNMutableNotificationContent()
            content.title = title
            if let subtitle, !subtitle.isEmpty {
                content.subtitle = subtitle
            }
            content.body = body
            if sound {
                content.sound = .default
            }
            var orcaMeta: [String: Any] = ["source": "pet-local"]
            if let worktreeId, !worktreeId.isEmpty {
                orcaMeta["worktreeId"] = worktreeId
            }
            content.userInfo = ["orca": orcaMeta]

            let reqId = (id?.isEmpty == false ? id! : "orca-local-\(UUID().uuidString)")
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 0.1, repeats: false)
            let req = UNNotificationRequest(identifier: reqId, content: content, trigger: trigger)
            center.add(req) { error in
                DispatchQueue.main.async {
                    if let error {
                        completion(false, error.localizedDescription)
                    } else {
                        completion(true, nil)
                    }
                }
            }
        }

        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional:
                scheduleNow()
            case .notDetermined:
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
                    if granted {
                        scheduleNow()
                    } else {
                        DispatchQueue.main.async {
                            completion(false, error?.localizedDescription ?? "Notifications permission not granted")
                        }
                    }
                }
            case .denied:
                DispatchQueue.main.async {
                    completion(false, "Notifications are disabled for Nexora in System Settings.")
                }
            default:
                scheduleNow()
            }
        }
    }

    func clearLocalNotifications(ids: [String]) {
        guard !ids.isEmpty else { return }
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    func clearBadge() {
        DispatchQueue.main.async {
            #if os(iOS)
            if #available(iOS 17.0, *) {
                UNUserNotificationCenter.current().setBadgeCount(0, withCompletionHandler: nil)
            } else {
                UIApplication.shared.applicationIconBadgeNumber = 0
            }
            #elseif os(macOS)
            NSApplication.shared.dockTile.badgeLabel = nil
            if #available(macOS 14.0, *) {
                UNUserNotificationCenter.current().setBadgeCount(0, withCompletionHandler: nil)
            }
            #endif
        }
    }

    private func flushPending(_ result: Result<PushRegistrationResult, Error>) {
        timeoutWorkItem?.cancel()
        timeoutWorkItem = nil
        let callbacks = pendingCallbacks
        pendingCallbacks.removeAll()
        for cb in callbacks {
            cb(result)
        }
    }

    // MARK: - UNUserNotificationCenterDelegate

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        DispatchQueue.main.async {
            completionHandler([.banner, .list, .sound, .badge])
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        DispatchQueue.main.async { [weak self] in
            #if os(macOS)
            NSApplication.shared.activate(ignoringOtherApps: true)
            if let mainWin = NSApplication.shared.windows.first(where: { !($0 is NSPanel) }) {
                mainWin.deminiaturize(nil)
                mainWin.makeKeyAndOrderFront(nil)
            }
            #endif
            self?.bridge?.dispatchPushTapped(userInfo)
            self?.clearBadge()
            completionHandler()
        }
    }
}
