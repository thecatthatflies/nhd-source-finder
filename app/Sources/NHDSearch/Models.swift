import Foundation

struct Factor: Codable, Hashable {
    let label: String
    let points: Int
}

struct Trust: Codable, Hashable {
    let score: Int
    let tier: String
    let factors: [Factor]
    let flags: [String]
}

struct Kind: Codable, Hashable {
    let label: String
    let confidence: Double
    let reasons: [String]

    var display: String {
        switch label {
        case "primary": return "Primary"
        case "likely_primary": return "Likely primary"
        case "secondary": return "Secondary"
        case "tertiary": return "Tertiary"
        default: return "Unclear"
        }
    }

    var isPrimaryish: Bool { label == "primary" || label == "likely_primary" }
}

struct Cite: Codable, Hashable {
    let mla: String
    let chicago: String
}

struct Record: Codable, Hashable, Identifiable {
    let id: String
    let title: String
    let url: String
    let authors: [String]
    let year: Int?
    let date: String?
    let publisher: String?
    let container: String?
    let description: String?
    let media: String
    let source: String
    let foundIn: [String]
    let doi: String?
    let citations: Int?
    let thumbnail: String?
    let peerReviewed: Bool
    let rawType: String?
    let relevance: Double
    let score: Double
    let trust: Trust
    let kind: Kind
    let cite: Cite

    var metaLine: String {
        var parts: [String] = []
        if let a = authors.first {
            parts.append(authors.count > 1 ? "\(a) et al." : a)
        }
        if let d = date ?? year.map(String.init) { parts.append(d) }
        if let c = container ?? publisher { parts.append(c) }
        return parts.joined(separator: " · ")
    }

    /// Identity that survives re-merging across databases: DOI, else link, else title + year.
    var matchKeys: Set<String> {
        var k: Set<String> = ["id:\(id)"]
        if let d = doi?.lowercased(), !d.isEmpty { k.insert("doi:\(d)") }
        let u = url.lowercased()
            .replacingOccurrences(of: "https://", with: "")
            .replacingOccurrences(of: "http://", with: "")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if !u.isEmpty { k.insert("url:\(u)") }
        let t = title.lowercased().filter { $0.isLetter || $0.isNumber }
        if t.count >= 12 { k.insert("t:\(t.prefix(80))|\(year.map(String.init) ?? "")") }
        return k
    }

    func sameWork(as other: Record) -> Bool { !matchKeys.isDisjoint(with: other.matchKeys) }

    var mediaSymbol: String {
        switch media {
        case "book": return "book.closed"
        case "article": return "doc.text"
        case "newspaper": return "newspaper"
        case "image": return "photo"
        case "audio": return "waveform"
        case "video": return "film"
        case "map": return "map"
        case "manuscript": return "scroll"
        case "web": return "globe"
        case "reference": return "character.book.closed"
        case "dataset": return "tablecells"
        default: return "archivebox"
        }
    }
}

struct SourceStatus: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let ok: Bool
    let count: Int
    let ms: Int
    let error: String?
}

struct Launch: Codable, Hashable, Identifiable {
    let name: String
    let url: String
    let note: String
    var id: String { name }
}

struct SearchResponse: Codable {
    let query: String
    let tookMs: Int
    let totalRaw: Int
    let totalUnique: Int
    let returned: Int
    let sources: [SourceStatus]
    let results: [Record]
    let launch: [Launch]
    let tips: [String]
    let skippedSlow: [String]
}

struct SourceInfo: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let kind: String
    let enabled: Bool
    let needs: String?
}

struct SourcesResponse: Codable {
    let sources: [SourceInfo]
}

struct Wayback: Codable, Hashable {
    let available: Bool
    let url: String?
    let timestamp: String?
}

struct VerifyResult: Codable, Hashable {
    let ok: Bool?
    let live: Bool?
    let status: Int?
    let finalUrl: String?
    let redirected: Bool?
    let https: Bool?
    let contentType: String?
    let error: String?
    let wayback: Wayback?
}

struct SuggestResponse: Codable {
    let suggestions: [String]
}

/// A source saved to the bibliography, with the student's annotation.
struct SavedSource: Codable, Hashable, Identifiable {
    var record: Record
    var annotation: String
    var added: Date
    var id: String { record.id }
}

enum MediaFilter: String, CaseIterable, Identifiable {
    case newspaper, manuscript, image, audio, video, map, book, article, web, reference, dataset
    var id: String { rawValue }
    var label: String {
        switch self {
        case .newspaper: return "Newspapers"
        case .manuscript: return "Documents"
        case .image: return "Images"
        case .audio: return "Audio"
        case .video: return "Video"
        case .map: return "Maps"
        case .book: return "Books"
        case .article: return "Articles"
        case .web: return "Web"
        case .reference: return "Reference"
        case .dataset: return "Data"
        }
    }
}
