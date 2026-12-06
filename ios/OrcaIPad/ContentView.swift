import SwiftUI

struct ContentView: View {
    @ObservedObject var coordinator: WebViewCoordinator

    var body: some View {
        WebViewContainer(coordinator: coordinator)
            .ignoresSafeArea(.container, edges: .bottom)
            .background(Color(red: 0x0A / 255, green: 0x0A / 255, blue: 0x0B / 255))
    }
}
