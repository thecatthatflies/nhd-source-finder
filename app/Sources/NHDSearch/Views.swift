import SwiftUI

struct ContentView: View {
    @Environment(Store.self) private var store

    var body: some View {
        @Bindable var store = store
        NavigationSplitView {
            FiltersView()
                .navigationSplitViewColumnWidth(min: 250, ideal: 280, max: 340)
        } content: {
            ResultsView()
                .navigationSplitViewColumnWidth(min: 400, ideal: 500)
        } detail: {
            if let r = store.selectedRecord {
                DetailView(record: r)
            } else {
                ContentUnavailableView(
                    "Pick a source",
                    systemImage: "doc.text.magnifyingglass",
                    description: Text("Select a result to see why it's trusted, whether it's primary, and its citation.")
                )
            }
        }
        .searchable(text: $store.query, placement: .toolbar, prompt: "Search any topic")
        .searchSuggestions {
            ForEach(store.suggestions, id: \.self) { s in
                Text(s).searchCompletion(s)
            }
        }
        .onSubmit(of: .search) { store.search() }
        .onChange(of: store.query) { store.loadSuggestions() }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Picker("Sort", selection: $store.sort) {
                    Text("Best match").tag("best")
                    Text("Relevance").tag("relevance")
                    Text("Most trusted").tag("trust")
                    Text("Most cited").tag("cited")
                    Text("Oldest first").tag("oldest")
                    Text("Newest first").tag("newest")
                }
                .pickerStyle(.menu)
                .help("Sort results")
                .onChange(of: store.sort) { if store.response != nil { store.search() } }
            }
            ToolbarItem(placement: .primaryAction) {
                Button {
                    store.showBibliography = true
                } label: {
                    Label(store.saved.isEmpty ? "Bibliography" : "Bibliography (\(store.saved.count))", systemImage: "books.vertical")
                }
                .help("Your saved sources")
            }
        }
        .sheet(isPresented: $store.showBibliography) {
            BibliographyView().environment(store)
        }
        .overlay(alignment: .bottom) {
            if let t = store.toast {
                Label(t, systemImage: "checkmark.circle.fill")
                    .font(.callout.weight(.medium))
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(.regularMaterial, in: Capsule())
                    .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
                    .padding(.bottom, 18)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.smooth(duration: 0.25), value: store.toast)
    }
}

// MARK: - Filters

struct FiltersView: View {
    @Environment(Store.self) private var store

    var body: some View {
        @Bindable var store = store
        Form {
            Section {
                HStack {
                    TextField("From", text: $store.eventFrom).frame(maxWidth: .infinity)
                    Text("to").foregroundStyle(.secondary)
                    TextField("To", text: $store.eventTo).frame(maxWidth: .infinity)
                }
                Stepper("Within \(store.window) years counts as primary", value: $store.window, in: 0...60, step: 5)
                    .font(.callout)
            } header: {
                Text("When did your event happen?")
            } footer: {
                Text("Used to tell sources made at the time from ones written later.")
            }

            Section("Refine words") {
                TextField("Exact phrase", text: $store.phrase)
                TextField("Leave out these words", text: $store.exclude)
            }

            Section("Source type") {
                Picker("Show", selection: $store.kind) {
                    Text("Everything").tag("any")
                    Text("Primary sources").tag("primary")
                    Text("Definitely primary").tag("strict_primary")
                    Text("Secondary sources").tag("secondary")
                    Text("Reference only").tag("tertiary")
                }
                Toggle("Rank primary sources higher", isOn: $store.preferPrimary)
            }

            Section("Media") {
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 6) {
                    ForEach(MediaFilter.allCases) { m in
                        Toggle(m.label, isOn: Binding(
                            get: { store.medias.contains(m) },
                            set: { on in if on { store.medias.insert(m) } else { store.medias.remove(m) } }
                        ))
                        .toggleStyle(.checkbox)
                    }
                }
                if !store.medias.isEmpty {
                    Button("Show all media") { store.medias.removeAll() }
                        .buttonStyle(.link)
                }
            }

            Section("Source dates") {
                HStack {
                    TextField("From", text: $store.dateFrom)
                    Text("to").foregroundStyle(.secondary)
                    TextField("To", text: $store.dateTo)
                }
                Toggle("Include undated sources", isOn: $store.includeUndated)
            }

            Section {
                VStack(alignment: .leading) {
                    Text("Minimum trust: \(Int(store.minTrust))")
                    Slider(value: $store.minTrust, in: 0...90, step: 5)
                }
                Stepper("\(store.perSource) results per database", value: $store.perSource, in: 5...50, step: 5)
            } header: {
                Text("Quality")
            }

            Section {
                ForEach(store.allSources.filter(\.enabled)) { s in
                    Toggle(isOn: Binding(
                        get: { s.enabled && !store.disabledSources.contains(s.id) },
                        set: { on in if on { store.disabledSources.remove(s.id) } else { store.disabledSources.insert(s.id) } }
                    )) {
                        Text(s.name)
                    }
                }
                if store.allSources.isEmpty {
                    if store.serverOnline == false {
                        Text("Can't connect right now. Make sure you're on your home Wi-Fi.")
                            .foregroundStyle(.secondary)
                        Button("Try again") { Task { await store.connect() } }
                    } else {
                        HStack { ProgressView().controlSize(.small); Text("Connecting…").foregroundStyle(.secondary) }
                    }
                }
            } header: {
                Text("Collections to search")
            }

            if store.hasFilters {
                Section {
                    Button("Reset filters") { store.clearFilters() }
                }
            }

            Section {
                Button {
                    store.search()
                } label: {
                    Label("Search", systemImage: "magnifyingglass").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .keyboardShortcut(.return, modifiers: [.command])
            }
        }
        .formStyle(.grouped)
    }
}

// MARK: - Results

struct ResultsView: View {
    @Environment(Store.self) private var store

    var body: some View {
        @Bindable var store = store
        VStack(spacing: 0) {
            if let err = store.errorMessage {
                ContentUnavailableView {
                    Label("Couldn't search right now", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(err)
                } actions: {
                    Button("Try again") { store.search() }.buttonStyle(.borderedProminent)
                }
            } else if store.isSearching && store.results.isEmpty {
                SkeletonList()
            } else if let resp = store.response, resp.results.isEmpty {
                ContentUnavailableView {
                    Label("No sources found", systemImage: "magnifyingglass")
                } description: {
                    Text("Nothing matched \u{201c}\(store.query)\u{201d}. Try fewer or different words, or the words people used at the time.")
                } actions: {
                    if store.hasFilters {
                        Button("Reset filters and search again") { store.clearFilters(); store.search() }
                    }
                }
            } else if let resp = store.response {
                List(selection: $store.selection) {
                    Section {
                        SummaryHeader(resp: resp)
                    }
                    Section {
                        ForEach(store.results) { r in
                            ResultRow(record: r).tag(r.id)
                        }
                    }
                    if !resp.launch.isEmpty {
                        Section("More places to look (opens in your browser)") {
                            ForEach(resp.launch) { l in
                                Link(destination: URL(string: l.url) ?? URL(string: "about:blank")!) {
                                    HStack {
                                        Image(systemName: "arrow.up.right.square").foregroundStyle(.secondary)
                                        VStack(alignment: .leading) {
                                            Text(l.name)
                                            Text(l.note).font(.caption).foregroundStyle(.secondary)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                .listStyle(.inset)
            } else {
                ContentUnavailableView(
                    "Search any topic",
                    systemImage: "magnifyingglass",
                    description: Text("One search covers the Library of Congress, old newspapers, archives, museums, books and journals. Every source is checked for how trustworthy it is and whether it's primary or secondary.")
                )
            }
        }
        .navigationTitle(store.response.map { "\($0.returned) sources" } ?? "NHD Search")
    }
}

struct SummaryHeader: View {
    @Environment(Store.self) private var store
    let resp: SearchResponse
    @State private var showSources = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                let okCount = resp.sources.filter(\.ok).count
                Text("\(resp.returned) sources from \(okCount) collections")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                Spacer()
                if store.isLoadingSlow {
                    ProgressView().controlSize(.small)
                    Text("Still checking the Library of Congress…").font(.caption).foregroundStyle(.secondary)
                }
            }
            DisclosureGroup("Where we looked", isExpanded: $showSources) {
                ForEach(resp.sources) { s in
                    HStack {
                        Image(systemName: s.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(s.ok ? .green : .orange)
                        Text(s.name)
                        Spacer()
                        Text(Store.friendly(s))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
            .font(.callout)
            ForEach(resp.tips, id: \.self) { t in
                Label(t, systemImage: "lightbulb").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

struct KindBadge: View {
    let kind: Kind
    var color: Color {
        switch kind.label {
        case "primary": return .green
        case "likely_primary": return .teal
        case "secondary": return .blue
        case "tertiary": return .gray
        default: return .secondary
        }
    }
    var body: some View {
        Text(kind.display)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(color.opacity(0.15), in: Capsule())
            .foregroundStyle(color)
    }
}

struct TrustRing: View {
    let score: Int
    var size: CGFloat = 30
    var color: Color { score >= 65 ? .green : score >= 45 ? .yellow : score >= 25 ? .orange : .red }
    var body: some View {
        ZStack {
            Circle().stroke(color.opacity(0.2), lineWidth: 3)
            Circle().trim(from: 0, to: CGFloat(score) / 100).stroke(color, style: StrokeStyle(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90))
            Text("\(score)").font(.system(size: size * 0.36, weight: .semibold, design: .rounded))
        }
        .frame(width: size, height: size)
        .help("Trust score: \(score)/100")
    }
}

struct Thumb: View {
    let record: Record
    var size: CGFloat = 44
    var body: some View {
        Group {
            if let t = record.thumbnail, let u = URL(string: t) {
                AsyncImage(url: u) { img in
                    img.resizable().scaledToFill()
                } placeholder: {
                    Image(systemName: record.mediaSymbol).foregroundStyle(.secondary)
                }
            } else {
                Image(systemName: record.mediaSymbol).font(.title3).foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
        .background(.quaternary.opacity(0.5))
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }
}

struct ResultRow: View {
    @Environment(Store.self) private var store
    let record: Record

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Thumb(record: record)
            VStack(alignment: .leading, spacing: 3) {
                Text(record.title).font(.body.weight(.medium)).lineLimit(2)
                if !record.metaLine.isEmpty {
                    Text(record.metaLine).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                HStack(spacing: 6) {
                    KindBadge(kind: record.kind)
                    Label(record.media.capitalized, systemImage: record.mediaSymbol)
                        .font(.caption2).foregroundStyle(.secondary)
                    if record.foundIn.count > 1 {
                        Label("\(record.foundIn.count) databases", systemImage: "checkmark.seal")
                            .font(.caption2).foregroundStyle(.green)
                    }
                    if !record.trust.flags.isEmpty {
                        Image(systemName: "exclamationmark.triangle").font(.caption2).foregroundStyle(.orange)
                            .help(record.trust.flags.joined(separator: "\n"))
                    }
                }
            }
            Spacer(minLength: 4)
            VStack(spacing: 6) {
                TrustRing(score: record.trust.score)
                Button {
                    store.toggleSaved(record)
                } label: {
                    Image(systemName: store.isSaved(record) ? "star.fill" : "star")
                        .foregroundStyle(store.isSaved(record) ? .yellow : .secondary)
                }
                .buttonStyle(.plain)
                .help(store.isSaved(record) ? "Remove from bibliography" : "Save to bibliography")
            }
        }
        .padding(.vertical, 4)
        .contextMenu {
            Button("Open source") { if let u = URL(string: record.url) { NSWorkspace.shared.open(u) } }
            Button("Copy MLA citation") { Citation.copy([record.cite.mla]) }
            Button("Copy Chicago citation") { Citation.copy([record.cite.chicago]) }
            Button(store.isSaved(record) ? "Remove from bibliography" : "Save to bibliography") { store.toggleSaved(record) }
        }
    }
}

// MARK: - Detail

struct DetailView: View {
    @Environment(Store.self) private var store
    let record: Record

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .top, spacing: 14) {
                    Thumb(record: record, size: 96)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(record.title).font(.title2.weight(.semibold)).textSelection(.enabled)
                        if !record.authors.isEmpty {
                            Text(record.authors.prefix(5).joined(separator: ", ")).foregroundStyle(.secondary)
                        }
                        Text([record.date ?? record.year.map(String.init), record.container, record.publisher].compactMap { $0 }.joined(separator: " · "))
                            .font(.callout).foregroundStyle(.secondary)
                        HStack {
                            KindBadge(kind: record.kind)
                            Text("Found in: " + record.foundIn.map(sourceName).joined(separator: ", "))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }

                HStack {
                    Button {
                        if let u = URL(string: record.url) { NSWorkspace.shared.open(u) }
                    } label: { Label("Open source", systemImage: "safari") }
                    .buttonStyle(.borderedProminent)
                    Button {
                        store.toggleSaved(record)
                    } label: {
                        Label(store.isSaved(record) ? "Saved" : "Save to bibliography", systemImage: store.isSaved(record) ? "star.fill" : "star")
                    }
                    Button {
                        store.verify(record)
                    } label: {
                        if store.verifying.contains(record.id) {
                            ProgressView().controlSize(.small)
                        } else {
                            Label("Check the link", systemImage: "link")
                        }
                    }
                    .disabled(store.verifying.contains(record.id))
                }

                if let v = store.verifications[record.id] {
                    VerifyBox(result: v)
                }

                if let d = record.description, !d.isEmpty {
                    GroupBox("About") {
                        Text(d).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                    }
                }

                GroupBox {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(record.kind.reasons, id: \.self) { r in
                            Label(r, systemImage: "arrow.right.circle").font(.callout)
                        }
                        Text("This is a best guess. Read the source to be sure.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } label: {
                    HStack { Text("Primary or secondary?"); KindBadge(kind: record.kind) }
                }

                GroupBox {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(record.trust.factors, id: \.self) { f in
                            HStack {
                                Text(f.label).font(.callout)
                                Spacer()
                                Text(f.points >= 0 ? "+\(f.points)" : "\(f.points)")
                                    .font(.callout.monospacedDigit())
                                    .foregroundStyle(f.points >= 0 ? .green : .red)
                            }
                        }
                        ForEach(record.trust.flags, id: \.self) { f in
                            Label(f, systemImage: "exclamationmark.triangle.fill")
                                .font(.callout).foregroundStyle(.orange)
                        }
                    }
                } label: {
                    HStack { Text("Trust score"); TrustRing(score: record.trust.score, size: 26) }
                }

                GroupBox("Citation") {
                    VStack(alignment: .leading, spacing: 12) {
                        CitationRow(style: "MLA 9", text: record.cite.mla)
                        Divider()
                        CitationRow(style: "Chicago", text: record.cite.chicago)
                        Text("Check capitalization and the publisher before you submit. Metadata from databases isn't always perfect.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }

                if let i = store.saved.firstIndex(where: { $0.record.sameWork(as: record) }) {
                    @Bindable var store = store
                    GroupBox("Your annotation") {
                        TextEditor(text: $store.saved[i].annotation)
                            .font(.body)
                            .frame(minHeight: 90)
                            .scrollContentBackground(.hidden)
                        Text("Say what the source is, and how it helped your project.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }

                HStack {
                    if let c = record.citations, c > 0 { Text("Cited by \(c) other works") }
                    if let doi = record.doi { Text("DOI \(doi)").textSelection(.enabled) }
                }
                .font(.caption).foregroundStyle(.tertiary)
            }
            .padding(20)
            .frame(maxWidth: 760, alignment: .leading)
        }
    }

    func sourceName(_ id: String) -> String {
        store.allSources.first { $0.id == id }?.name ?? id
    }
}

struct CitationRow: View {
    let style: String
    let text: String
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(style).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                Button(copied ? "Copied" : "Copy") {
                    Citation.copy([text])
                    copied = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copied = false }
                }
                .controlSize(.small)
            }
            Text(Citation.attributed(text)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct VerifyBox: View {
    let result: VerifyResult
    var body: some View {
        GroupBox("Link check") {
            VStack(alignment: .leading, spacing: 4) {
                if result.live == true {
                    Label("The link works", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                } else if result.live == false {
                    Label("This link doesn't work anymore. Use the saved copy below if there is one.", systemImage: "xmark.octagon.fill").foregroundStyle(.red)
                } else {
                    Label("Couldn't check this link right now. Try again in a minute.", systemImage: "questionmark.circle").foregroundStyle(.orange)
                }
                if result.redirected == true, let f = result.finalUrl {
                    Text("It now goes to \(f)").font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                }
                if result.https == false {
                    Text("Not a secure link, so be careful with this site").font(.caption).foregroundStyle(.orange)
                }
                if let w = result.wayback, w.available, let u = w.url, let url = URL(string: u) {
                    Link("Saved copy on the Wayback Machine (\(formatTS(w.timestamp)))", destination: url).font(.callout)
                } else {
                    Text("No saved copy on the Wayback Machine yet").font(.caption).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    func formatTS(_ ts: String?) -> String {
        guard let ts, ts.count >= 8 else { return "archived" }
        let y = ts.prefix(4), m = ts.dropFirst(4).prefix(2), d = ts.dropFirst(6).prefix(2)
        return "\(y)-\(m)-\(d)"
    }
}

// MARK: - Bibliography

struct BibliographyView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var style = "mla"
    @State private var includeAnnotations = true
    @State private var picked: Set<String> = []

    func removePicked() {
        let ids = picked
        withAnimation(.smooth(duration: 0.25)) {
            store.saved.removeAll { ids.contains($0.id) }
        }
        if !ids.isEmpty { store.showToast(ids.count == 1 ? "Removed from your bibliography" : "Removed \(ids.count) sources") }
        picked = []
    }

    var primary: [SavedSource] { sorted(store.saved.filter { $0.record.kind.isPrimaryish }) }
    var secondary: [SavedSource] { sorted(store.saved.filter { !$0.record.kind.isPrimaryish }) }

    func sorted(_ s: [SavedSource]) -> [SavedSource] {
        s.sorted { Citation.plain(cite($0)).localizedCaseInsensitiveCompare(Citation.plain(cite($1))) == .orderedAscending }
    }

    func cite(_ s: SavedSource) -> String { style == "mla" ? s.record.cite.mla : s.record.cite.chicago }

    var exportLines: [String] {
        var lines = ["Annotated Bibliography", "", "Primary Sources", ""]
        for s in primary {
            lines.append(cite(s))
            if includeAnnotations, !s.annotation.isEmpty { lines.append("    " + s.annotation) }
            lines.append("")
        }
        lines += ["Secondary Sources", ""]
        for s in secondary {
            lines.append(cite(s))
            if includeAnnotations, !s.annotation.isEmpty { lines.append("    " + s.annotation) }
            lines.append("")
        }
        return lines
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text("Bibliography").font(.title2.weight(.semibold))
                    .lineLimit(1)
                    .layoutPriority(1)
                Spacer(minLength: 8)
                Picker("Citation style", selection: $style) {
                    Text("MLA 9").tag("mla")
                    Text("Chicago").tag("chicago")
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
                Toggle("Annotations", isOn: $includeAnnotations)
                    .toggleStyle(.checkbox)
                    .fixedSize()
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            Divider()
            Group {
            if store.saved.isEmpty {
                ContentUnavailableView {
                    Label("No saved sources yet", systemImage: "star")
                } description: {
                    Text("Star a result to save it. Your annotated bibliography builds itself, with primary and secondary sources split for you.")
                } actions: {
                    Button("Find sources") { dismiss() }
                }
            } else {
                List(selection: $picked) {
                    if !primary.isEmpty {
                        Section("Primary sources (\(primary.count))") {
                            ForEach(primary) { s in row(s).tag(s.id) }
                        }
                    }
                    if !secondary.isEmpty {
                        Section("Secondary sources (\(secondary.count))") {
                            ForEach(secondary) { s in row(s).tag(s.id) }
                        }
                    }
                }
                .onDeleteCommand { removePicked() }
            }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            HStack(spacing: 8) {
                Text(store.saved.isEmpty ? "Nothing saved yet" : "\(store.saved.count) saved · \(primary.count) primary, \(secondary.count) secondary")
                    .font(.callout).foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 8)
                Button("Copy all") { Citation.copy(exportLines); store.showToast("Bibliography copied") }
                    .disabled(store.saved.isEmpty)
                Button("Save as RTF…") { saveRTF() }
                    .disabled(store.saved.isEmpty)
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
        }
        // Flexible, so the sheet always fits inside the window instead of being clipped.
        .frame(minWidth: 520, idealWidth: 720, maxWidth: 900, minHeight: 380, idealHeight: 560, maxHeight: .infinity)
    }

    @ViewBuilder
    func row(_ s: SavedSource) -> some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text(Citation.attributed(cite(s))).textSelection(.enabled)
                if !s.annotation.isEmpty {
                    Text(s.annotation).font(.callout).foregroundStyle(.secondary).padding(.leading, 24)
                } else {
                    Text("No annotation yet. Open the source to add one.").font(.caption).foregroundStyle(.tertiary).padding(.leading, 24)
                }
            }
            Spacer(minLength: 0)
            Button {
                withAnimation(.smooth(duration: 0.25)) { store.toggleSaved(s.record) }
            } label: {
                Image(systemName: "minus.circle.fill")
                    .font(.title3)
                    .symbolRenderingMode(.hierarchical)
                    .foregroundStyle(.red)
            }
            .buttonStyle(.borderless)
            .help("Remove from bibliography")
            .accessibilityLabel("Remove \(s.record.title)")
        }
        .padding(.vertical, 3)
        .contextMenu {
            Button("Open source") { if let u = URL(string: s.record.url) { NSWorkspace.shared.open(u) } }
            Button("Show in results") { store.selection = s.id; dismiss() }
            Button("Remove from bibliography", role: .destructive) { store.toggleSaved(s.record) }
        }
    }

    func saveRTF() {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.rtf]
        panel.nameFieldStringValue = "Annotated Bibliography.rtf"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Citation.copy(exportLines)
        if let data = NSPasteboard.general.data(forType: .rtf) {
            try? data.write(to: url)
        }
    }
}


/// Placeholder rows shaped like real results while the first search runs.
struct SkeletonList: View {
    @State private var pulse = false
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Searching libraries, archives and journals…")
                .font(.callout).foregroundStyle(.secondary)
                .padding(.horizontal, 16).padding(.vertical, 12)
            ForEach(0..<7, id: \.self) { i in
                HStack(alignment: .top, spacing: 10) {
                    RoundedRectangle(cornerRadius: 6).frame(width: 44, height: 44)
                    VStack(alignment: .leading, spacing: 6) {
                        RoundedRectangle(cornerRadius: 3).frame(width: CGFloat(220 + (i * 37) % 120), height: 12)
                        RoundedRectangle(cornerRadius: 3).frame(width: CGFloat(140 + (i * 53) % 90), height: 9)
                        RoundedRectangle(cornerRadius: 3).frame(width: 90, height: 9)
                    }
                    Spacer()
                    Circle().frame(width: 30, height: 30)
                }
                .foregroundStyle(.quaternary)
                .padding(.horizontal, 16).padding(.vertical, 10)
            }
            Spacer()
        }
        .opacity(pulse ? 0.55 : 1)
        .animation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: pulse)
        .onAppear { pulse = true }
        .accessibilityLabel("Searching")
    }
}
