import Foundation
import Security

/// Secure persistent storage for the remote Orca host pairing record.
/// On macOS, ad-hoc signed builds (`pnpm build:mac`) change CDHash on every build,
/// which invalidates legacy Keychain ACLs; we persist to a 0600-protected file in
/// Application Support so rebuilds and `.app` copies always preserve the connection.
final class KeychainStore {
    static let shared = KeychainStore()
    static let pairingKey = "orca.ipad.pairing.v1"

    private let service: String
    private let lock = NSLock()

    init(service: String = (Bundle.main.bundleIdentifier ?? "com.orca.ipad.workstation") + ".keychain") {
        self.service = service
    }

    #if os(macOS)
    private var macStoreURL: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support", isDirectory: true)
        let dir = base.appendingPathComponent("Nexora", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("secure-store.json", isDirectory: false)
    }

    private func loadMacStore() -> [String: String] {
        guard let data = try? Data(contentsOf: macStoreURL),
              let dict = try? JSONDecoder().decode([String: String].self, from: data) else {
            return [:]
        }
        return dict
    }

    private func saveMacStore(_ dict: [String: String]) -> Bool {
        guard let data = try? JSONEncoder().encode(dict) else { return false }
        let url = macStoreURL
        do {
            try data.write(to: url, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
            return true
        } catch {
            return false
        }
    }
    #endif

    private func baseQuery(for account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
    }

    func get(_ key: String = KeychainStore.pairingKey) -> String? {
        #if os(macOS)
        lock.lock()
        let stored = loadMacStore()[key]
        lock.unlock()
        if let stored, !stored.isEmpty {
            return stored
        }
        #endif

        var query = baseQuery(for: key)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data,
              let value = String(data: data, encoding: .utf8) else {
            return nil
        }

        #if os(macOS)
        // Migrate readable Keychain item into persistent Application Support store
        lock.lock()
        var dict = loadMacStore()
        dict[key] = value
        _ = saveMacStore(dict)
        lock.unlock()
        #endif

        return value
    }

    @discardableResult
    func set(_ value: String, for key: String = KeychainStore.pairingKey) -> Bool {
        #if os(macOS)
        lock.lock()
        var dict = loadMacStore()
        dict[key] = value
        let ok = saveMacStore(dict)
        lock.unlock()
        return ok
        #else
        let data = Data(value.utf8)
        let query = baseQuery(for: key)
        let updateStatus = SecItemUpdate(
            query as CFDictionary,
            [kSecValueData as String: data] as CFDictionary
        )
        if updateStatus == errSecSuccess {
            return true
        }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(addQuery as CFDictionary, nil) == errSecSuccess
        #endif
    }

    @discardableResult
    func delete(_ key: String = KeychainStore.pairingKey) -> Bool {
        #if os(macOS)
        lock.lock()
        var dict = loadMacStore()
        dict.removeValue(forKey: key)
        let ok = saveMacStore(dict)
        lock.unlock()
        _ = SecItemDelete(baseQuery(for: key) as CFDictionary)
        return ok
        #else
        let status = SecItemDelete(baseQuery(for: key) as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
        #endif
    }
}
