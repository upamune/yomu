import Foundation
import Security

struct Problem: LocalizedError, Sendable {
    let message: String
    let status: Int?
    var errorDescription: String? { message }

    init(_ message: String, status: Int? = nil) {
        self.message = message
        self.status = status
    }
}

struct Session: Codable, Sendable {
    let origin: URL
    let deviceId: String
    let token: String
}

enum Credentials {
    private static var key: [String: Any] {
        var attributes: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app.upamune.yomu",
            kSecAttrAccount as String: "reader",
        ]
        // A locally signed Mac build has no provisioned keychain access group.
        #if !os(macOS)
            attributes[kSecUseDataProtectionKeychain as String] = true
        #endif
        return attributes
    }

    static func load() throws -> Session? {
        var query = key
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw Problem("キーチェーンを開けませんでした。") }
        return try JSONDecoder().decode(Session.self, from: data)
    }

    static func save(_ session: Session) throws {
        var query = key
        #if !os(macOS)
            query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        #endif
        query[kSecValueData as String] = try JSONEncoder().encode(session)
        guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { throw Problem("端末の鍵を保存できませんでした。") }
    }

    static func remove() throws {
        let status = SecItemDelete(key as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound { throw Problem("端末の鍵を消去できませんでした。") }
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

struct API: Sendable {
    static let transport: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 65
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()
    let origin: URL
    let token: String?

    static func origin(_ text: String) throws -> URL {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
            let host = url.host, !host.isEmpty,
            url.scheme == "https" || (url.scheme == "http" && ["localhost", "127.0.0.1", "[::1]"].contains(host)),
            url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
            ["", "/"].contains(url.path)
        else { throw Problem("サーバーの HTTPS アドレスを入力してください。") }
        return url
    }

    func load(_ path: String, _ method: String = "GET", data: Data? = nil) async throws -> Data {
        guard path.hasPrefix("/v1/"), let url = URL(string: path, relativeTo: origin) else {
            throw Problem("URL が正しくありません。")
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if path == "/v1/agent" || path == "/v1/chat" { request.timeoutInterval = 165 }
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let data {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = data
        }
        let (bytes, response) = try await Self.transport.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw Problem("サーバーの応答を確認できません。") }
        guard 200..<300 ~= http.statusCode else {
            let reason = try? JSONDecoder().decode([String: String].self, from: bytes)["error"]
            throw Problem(reason ?? "通信できませんでした（\(http.statusCode)）。", status: http.statusCode)
        }
        return bytes
    }

    func get<T: Decodable & Sendable>(_ path: String) async throws -> T {
        try await JSONDecoder().decode(T.self, from: load("/v1/" + path))
    }

    func post<T: Decodable & Sendable>(_ path: String, _ body: some Encodable & Sendable, method: String = "POST")
        async throws -> T
    {
        let bytes = try await load("/v1/" + path, method, data: JSONEncoder().encode(body))
        return try JSONDecoder().decode(T.self, from: bytes.isEmpty ? Data("{}".utf8) : bytes)
    }
}
