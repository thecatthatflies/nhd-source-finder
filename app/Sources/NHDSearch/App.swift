import SwiftUI

@main
struct NHDSearchApp: App {
    @State private var store = Store()

    init() {
        // Launched from a bare bundle: make sure we come to the front as a regular app.
        NSApplication.shared.setActivationPolicy(.regular)
    }

    var body: some Scene {
        WindowGroup("NHD Search") {
            ContentView()
                .environment(store)
                .frame(minWidth: 900, idealWidth: 1280, minHeight: 560, idealHeight: 800)
                .task { await store.connect() }
                .onAppear { NSApplication.shared.activate(ignoringOtherApps: true) }
        }
        .windowToolbarStyle(.unified)
        .commands {
            CommandGroup(after: .newItem) {
                Button("Bibliography") { store.showBibliography = true }
                    .keyboardShortcut("b", modifiers: [.command])
            }
        }

        Settings {
            SettingsView().environment(store)
        }
    }
}

struct SettingsView: View {
    @Environment(Store.self) private var store

    var body: some View {
        @Bindable var store = store
        Form {
            TextField("Search server", text: $store.serverURL)
            HStack {
                StatusDot(online: store.serverOnline)
                Text(store.serverOnline == true ? "Connected" : store.serverOnline == false ? "Can't connect. Are you on your home Wi-Fi?" : "Connecting…")
                    .foregroundStyle(.secondary)
                Spacer()
                Button("Reconnect") { Task { await store.connect() } }
            }
        }
        .formStyle(.grouped)
        .frame(width: 440)
    }
}

struct StatusDot: View {
    let online: Bool?
    var body: some View {
        Circle()
            .fill(online == true ? Color.green : online == false ? Color.red : Color.gray)
            .frame(width: 8, height: 8)
    }
}
