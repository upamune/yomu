import SwiftUI

struct ProposalList: View {
    @Environment(Library.self) var library
    var body: some View {
        List(library.state.proposals) { proposal in
            NavigationLink {
                ReviewProposal(proposal: proposal)
            } label: {
                VStack(alignment: .leading) {
                    Text(proposal.title).font(.headline)
                    Text(proposal.after).lineLimit(2).foregroundStyle(.secondary)
                }
            }
        }.overlay {
            if library.state.proposals.isEmpty {
                ContentUnavailableView("確認待ちの変更はありません", systemImage: "checkmark.circle")
            }
        }
    }
}

struct ReviewProposal: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var busy = false
    let proposal: Proposal
    var body: some View {
        Form {
            Section(proposal.title) {
                ForEach(Array(proposal.warnings.enumerated()), id: \.offset) { _, warning in
                    Label(warning, systemImage: "exclamationmark.triangle").foregroundStyle(Ink.danger)
                }
                if !proposal.before.isEmpty {
                    Text("変更前").font(.caption)
                    Text(proposal.before).textSelection(.enabled).foregroundStyle(.secondary)
                }
                Text("変更後").font(.caption)
                Text(proposal.after).textSelection(.enabled)
            }
            if !proposal.citations.isEmpty {
                Section("出典") { Citations(items: proposal.citations) }
            }
            Section {
                AsyncButton("承認して反映", icon: "checkmark") { try await resolve(true) }
                AsyncButton("破棄", icon: "trash") { try await resolve(false) }
            }.disabled(busy)
        }.navigationTitle("変更案を確認")
    }

    private func resolve(_ accept: Bool) async throws {
        struct Decision: Encodable {
            let id: String
            let accept: Bool
        }
        busy = true
        defer { busy = false }
        try await library.send("approve", Decision(id: proposal.id, accept: accept))
        reader.panel = nil
    }
}
