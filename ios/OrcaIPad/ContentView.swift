import SwiftUI

struct ContentView: View {
    @ObservedObject var coordinator: WebViewCoordinator

    var body: some View {
        #if os(iOS)
        WebViewContainer(coordinator: coordinator)
            .ignoresSafeArea(.container, edges: .bottom)
            .background(Color(red: 0x0A / 255, green: 0x0A / 255, blue: 0x0B / 255))
        #elseif os(macOS)
        WebViewContainer(coordinator: coordinator)
            .frame(minWidth: 960, minHeight: 640)
            .background(Color(red: 0x0A / 255, green: 0x0A / 255, blue: 0x0B / 255))
        #endif
    }
}
