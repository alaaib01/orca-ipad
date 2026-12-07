import SwiftUI

#if os(iOS)
import UIKit

final class OrcaAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        PushNotificationManager.shared.configure()
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        PushNotificationManager.shared.didRegister(deviceToken: deviceToken)
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        PushNotificationManager.shared.didFailToRegister(error: error)
    }
}
#elseif os(macOS)
import AppKit

final class OrcaAppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        PushNotificationManager.shared.configure()
    }

    func application(
        _ application: NSApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        PushNotificationManager.shared.didRegister(deviceToken: deviceToken)
    }

    func application(
        _ application: NSApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        PushNotificationManager.shared.didFailToRegister(error: error)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        !FloatingPetPanelController.shared.isVisible
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            FloatingPetPanelController.shared.showMainWindow()
        }
        return true
    }
}
#endif

@main
struct OrcaIPadApp: App {
    #if os(iOS)
    @UIApplicationDelegateAdaptor(OrcaAppDelegate.self) private var appDelegate
    #elseif os(macOS)
    @NSApplicationDelegateAdaptor(OrcaAppDelegate.self) private var appDelegate
    #endif

    @StateObject private var coordinator = WebViewCoordinator()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup("Nexora") {
            ContentView(coordinator: coordinator)
                .onAppear {
                    PushNotificationManager.shared.bridge = coordinator.bridge
                }
                .onChange(of: scenePhase) { _, newPhase in
                    switch newPhase {
                    case .active:
                        PushNotificationManager.shared.bridge = coordinator.bridge
                        PushNotificationManager.shared.clearBadge()
                        coordinator.bridge.dispatchLifecycle("foreground")
                    case .background:
                        coordinator.bridge.dispatchLifecycle("background")
                    case .inactive:
                        coordinator.bridge.dispatchLifecycle("inactive")
                    @unknown default:
                        break
                    }
                }
        }
        #if os(macOS)
        .defaultSize(width: 1440, height: 920)
        .windowStyle(.titleBar)
        #endif
        .commands {
            CommandMenu("Nexora") {
                Button("Command Palette") {
                    coordinator.bridge.dispatchShortcut(key: "k", meta: true, command: "commandPalette")
                }
                .keyboardShortcut("k", modifiers: [.command])

                Button("New Terminal Tab") {
                    coordinator.bridge.dispatchShortcut(key: "t", meta: true, command: "newTerminal")
                }
                .keyboardShortcut("t", modifiers: [.command])

                Button("Split Pane") {
                    coordinator.bridge.dispatchShortcut(key: "\\", meta: true, command: "splitPane")
                }
                .keyboardShortcut("\\", modifiers: [.command])

                Button("Toggle Sidebar") {
                    coordinator.bridge.dispatchShortcut(key: "b", meta: true, command: "toggleSidebar")
                }
                .keyboardShortcut("b", modifiers: [.command])

                Button("Toggle Inspector") {
                    coordinator.bridge.dispatchShortcut(key: "i", meta: true, command: "toggleInspector")
                }
                .keyboardShortcut("i", modifiers: [.command])

                Button("Search Files") {
                    coordinator.bridge.dispatchShortcut(key: "f", meta: true, shift: true, command: "searchFiles")
                }
                .keyboardShortcut("f", modifiers: [.command, .shift])

                Divider()

                Button("Workbench") {
                    coordinator.bridge.dispatchShortcut(key: "1", meta: true, command: "view1")
                }
                .keyboardShortcut("1", modifiers: [.command])

                Button("Activity") {
                    coordinator.bridge.dispatchShortcut(key: "2", meta: true, command: "view2")
                }
                .keyboardShortcut("2", modifiers: [.command])

                Button("Tasks") {
                    coordinator.bridge.dispatchShortcut(key: "3", meta: true, command: "view3")
                }
                .keyboardShortcut("3", modifiers: [.command])

                Button("Automations") {
                    coordinator.bridge.dispatchShortcut(key: "4", meta: true, command: "view4")
                }
                .keyboardShortcut("4", modifiers: [.command])

                Button("Artifacts") {
                    coordinator.bridge.dispatchShortcut(key: "5", meta: true, command: "view5")
                }
                .keyboardShortcut("5", modifiers: [.command])
            }
        }
    }
}
