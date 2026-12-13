import AppKit
import Foundation
import Observation

@MainActor
@Observable
final class Store {
    // Connection
    var serverURL: String = UserDefaults.standard.string(forKey: "serverURL") ?? "http://192.168.4.23:8787" {
        didSet { UserDefaults.standard.set(serverURL, forKey: "serverURL") }
    }
    var serverOnline: Bool? = nil

    // Query + parameters
    var query = ""
    var phrase = ""
    var exclude = ""
    var eventFrom = ""
    var eventTo = ""
    var window = 10
    var dateFrom = ""
    var dateTo = ""
    var includeUndated = true
    var kind = "any"
    var preferPrimary = true
    var medias: Set<MediaFilter> = []
    var minTrust: Double = 0
    var perSource = 20
    var sort = "best"
    var allSources: [SourceInfo] = []
    var disabledSources: Set<String> = []

    // Results
    var response: SearchResponse?
    var results: [Record] = []
    var isSearching = false
    var isLoadingSlow = false
    var errorMessage: String?
    var selection: Record.ID?
    var suggestions: [String] = []
    var verifications: [String: VerifyResult] = [:]
    var verifying: Set<String> = []

    // Bibliography
    var saved: [SavedSource] = [] {
        didSet { persist() }
    }
    var showBibliography = false
    var toast: String?
    private var toastTask: Task<Void, Never>?

    private var generation = 0
    private var suggestTask: Task<Void, Never>?

    private let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()

    init() {
        load()
    }

    var selectedRecord: Record? {
        guard let s = selection else { return nil }
        return results.first { $0.id == s } ?? saved.first { $0.id == s }?.record
    }

    func isSaved(_ r: Record) -> Bool { saved.contains { $0.record.sameWork(as: r) } }

    func toggleSaved(_ r: Record) {
        if saved.contains(where: { $0.record.sameWork(as: r) }) {
            saved.removeAll { $0.record.sameWork(as: r) }
            showToast("Removed from your bibliography")
        } else {
            saved.append(SavedSource(record: r, annotation: "", added: Date()))
            showToast(r.kind.isPrimaryish ? "Saved as a primary source" : "Saved to your bibliography")
            NSHapticFeedbackManager.defaultPerformer.perform(.levelChange, performanceTime: .now)
        }
    }

    func showToast(_ text: String) {
        toastTask?.cancel()
        toast = text
        toastTask = Task {
            try? await Task.sleep(for: .seconds(2.5))
            guard !Task.isCancelled else { return }
            toast = nil
        }
    }

    var hasFilters: Bool {
        !phrase.isEmpty || !exclude.isEmpty || !dateFrom.isEmpty || !dateTo.isEmpty || kind != "any"
            || !medias.isEmpty || minTrust > 0 || !disabledSources.isEmpty || !includeUndated
    }

    func clearFilters() {
        phrase = ""; exclude = ""; dateFrom = ""; dateTo = ""; kind = "any"
        medias = []; minTrust = 0; disabledSources = []; includeUndated = true
    }

    /// A collection's result, said the way a person would say it.
    static func friendly(_ s: SourceStatus) -> String {
        if s.ok { return s.count == 0 ? "Nothing found" : "\(s.count) found" }
        let e = (s.error ?? "").lowercased()
        if e.contains("rate limit") || e.contains("cooling") || e.contains("queued") { return "Busy, try again in a few minutes" }
        if e.contains("timed out") { return "Took too long this time" }
        if e.contains("connect") { return "Couldn't reach it" }
        return "Unavailable right now"
    }

    // MARK: Networking

    private func get<T: Decodable>(_ path: String, _ items: [URLQueryItem] = [], timeout: TimeInterval = 30) async throws -> T {
        guard var comps = URLComponents(string: serverURL.trimmingCharacters(in: .whitespaces) + path) else {
            throw URLError(.badURL)
        }
        if !items.isEmpty { comps.queryItems = items }
        guard let url = comps.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.timeoutInterval = timeout
        let (data, resp) = try await URLSession.shared.data(for: req)
        if let h = resp as? HTTPURLResponse, !(200..<300).contains(h.statusCode) {
            throw NSError(domain: "engine", code: h.statusCode, userInfo: [NSLocalizedDescriptionKey: "Search isn't working right now."])
        }
        return try decoder.decode(T.self, from: data)
    }

    func connect() async {
        do {
            let s: SourcesResponse = try await get("/sources", timeout: 6)
            allSources = s.sources
            serverOnline = true
        } catch {
            serverOnline = false
        }
    }

    private func params(fast: Bool) -> [URLQueryItem] {
        var q: [URLQueryItem] = [
            .init(name: "q", value: query),
            .init(name: "sort", value: sort),
            .init(name: "per_source", value: String(perSource)),
            .init(name: "window", value: String(window)),
            .init(name: "kind", value: kind),
            .init(name: "min_trust", value: String(Int(minTrust))),
            .init(name: "include_undated", value: includeUndated ? "true" : "false"),
            .init(name: "prefer_primary", value: preferPrimary ? "true" : "false"),
            .init(name: "fast", value: fast ? "true" : "false"),
        ]
        func add(_ k: String, _ v: String) {
            let t = v.trimmingCharacters(in: .whitespaces)
            if !t.isEmpty { q.append(.init(name: k, value: t)) }
        }
        add("phrase", phrase)
        add("exclude", exclude)
        func addYear(_ k: String, _ v: String) {
            let digits = v.filter(\.isNumber)
            if let y = Int(digits), (1...2100).contains(y) { q.append(.init(name: k, value: String(y))) }
        }
        addYear("event_from", eventFrom)
        addYear("event_to", eventTo)
        addYear("from", dateFrom)
        addYear("to", dateTo)
        if !medias.isEmpty { add("media", medias.map(\.rawValue).joined(separator: ",")) }
        let enabled = allSources.filter { $0.enabled && !disabledSources.contains($0.id) }.map(\.id)
        if !disabledSources.isEmpty, !enabled.isEmpty { add("sources", enabled.joined(separator: ",")) }
        return q
    }

    /// Two passes: fast sources first so results show right away, then the full set
    /// (with the slow Library of Congress) replaces them when it lands.
    func search() {
        let text = query.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty || !phrase.isEmpty else { return }
        generation += 1
        let gen = generation
        isSearching = true
        isLoadingSlow = false
        errorMessage = nil
        Task {
            do {
                let fast: SearchResponse = try await get("/search", params(fast: true), timeout: 45)
                guard gen == generation else { return }
                apply(fast)
                isSearching = false
                if !fast.skippedSlow.isEmpty {
                    isLoadingSlow = true
                    let full: SearchResponse = try await get("/search", params(fast: false), timeout: 90)
                    guard gen == generation else { return }
                    apply(full)
                    isLoadingSlow = false
                }
            } catch {
                guard gen == generation else { return }
                isSearching = false
                isLoadingSlow = false
                if results.isEmpty {
                    errorMessage = "Make sure this Mac is on your home Wi-Fi, then try again."
                }
            }
        }
    }

    private func apply(_ r: SearchResponse) {
        response = r
        results = r.results
        serverOnline = true
        if let s = selection, !results.contains(where: { $0.id == s }), !saved.contains(where: { $0.id == s }) {
            selection = nil
        }
    }

    func loadSuggestions() {
        suggestTask?.cancel()
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 3 else { suggestions = []; return }
        suggestTask = Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            if let s: SuggestResponse = try? await get("/suggest", [.init(name: "q", value: q)], timeout: 8) {
                guard !Task.isCancelled else { return }
                suggestions = s.suggestions
            }
        }
    }

    func verify(_ r: Record) {
        verifying.insert(r.id)
        Task {
            let link = r.doi.map { "https://doi.org/\($0)" } ?? r.url
            let v: VerifyResult? = try? await get("/verify", [.init(name: "url", value: link)], timeout: 40)
            verifying.remove(r.id)
            if let v { verifications[r.id] = v }
        }
    }

    // MARK: Persistence

    private var storeURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("NHD Search", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("bibliography.json")
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(saved) {
            try? data.write(to: storeURL, options: .atomic)
        }
    }

    private func load() {
        if let data = try? Data(contentsOf: storeURL),
           let s = try? JSONDecoder().decode([SavedSource].self, from: data) {
            var unique: [SavedSource] = []
            for item in s where !unique.contains(where: { $0.record.sameWork(as: item.record) }) {
                unique.append(item)
            }
            saved = unique
        }
    }
}

// MARK: Citation helpers

enum Citation {
    /// Citations come with *italic* markers. Turn them into rich text.
    static func attributed(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }

    static func plain(_ s: String) -> String {
        s.replacingOccurrences(of: "*", with: "")
    }

    /// Copies as rich text (keeps italics in Docs and Word) with a plain-text fallback.
    static func copy(_ lines: [String]) {
        let pb = NSPasteboard.general
        pb.clearContents()
        let full = NSMutableAttributedString()
        let font = NSFont(name: "Times New Roman", size: 12) ?? NSFont.systemFont(ofSize: 12)
        let italic = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask)
        for (i, line) in lines.enumerated() {
            var italicOn = false
            for chunk in line.split(separator: "*", omittingEmptySubsequences: false) {
                full.append(NSAttributedString(string: String(chunk), attributes: [.font: italicOn ? italic : font]))
                italicOn.toggle()
            }
            if i < lines.count - 1 { full.append(NSAttributedString(string: "\n", attributes: [.font: font])) }
        }
        if let rtf = try? full.data(from: NSRange(location: 0, length: full.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf]) {
            pb.setData(rtf, forType: .rtf)
        }
        pb.setString(lines.map(plain).joined(separator: "\n"), forType: .string)
    }
}
