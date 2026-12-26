// Drives the extension through a minimal fake of the `vscode` module.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const file = new URL('../vscode/extension.js', import.meta.url)
const require = createRequire(file)

class Position { constructor(line, character) { Object.assign(this, { line, character }) } }
class Range {
    constructor(a, b, c, d) {
        this.start = typeof a === 'number' ? new Position(a, b) : a
        this.end = typeof a === 'number' ? new Position(c, d) : b
    }
}
const providers = {}, collection = new Map()
const register = (kind) => (_selector, provider) => { providers[kind] = provider; return { dispose() {} } }
const event = () => ({ dispose() {} })
const plain = (...names) => class { constructor(...args) { names.forEach((n, i) => { this[n] = args[i] }) } }
const enumeration = new Proxy({}, { get: (_, name) => name })
const documents = []
const vscode = {
    Position, Range,
    CompletionItem: plain('label', 'kind'), SnippetString: plain('value'), Hover: plain('contents', 'range'),
    SignatureHelp: plain(), SignatureInformation: plain('label'), ParameterInformation: plain('label'),
    Diagnostic: plain('range', 'message', 'severity'), CodeAction: plain('title', 'kind'),
    MarkdownString: class { value = ''; appendCodeblock(s) { this.value += s } appendMarkdown(s) { this.value += s } },
    WorkspaceEdit: class { set(uri, edits) { this.edits = edits } },
    TextEdit: { insert: (position, text) => ({ position, text }) },
    CompletionItemKind: enumeration, CodeActionKind: enumeration, DiagnosticSeverity: enumeration,
    workspace: {
        textDocuments: documents, getConfiguration: () => ({ get: (_key, value) => value }),
        onDidOpenTextDocument: event, onDidChangeTextDocument: event, onDidCloseTextDocument: event, onDidChangeConfiguration: event,
    },
    languages: {
        createDiagnosticCollection: () => ({ set: (uri, d) => collection.set(uri, d), delete: (uri) => collection.delete(uri) }),
        registerCompletionItemProvider: register('completion'), registerSignatureHelpProvider: register('signature'),
        registerHoverProvider: register('hover'), registerCodeActionsProvider: register('fix'),
    },
    commands: { registerCommand: event },
}

function doc(text) {
    const lines = text.split('\n')
    return {
        languageId: 'plantuml', uri: `file:///${text.length}`, getText: (r) => r ? lines[r.start.line].slice(r.start.character, r.end.character) : text,
        lineAt: (p) => ({ text: lines[p.line ?? p] }),
        offsetAt: (p) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character,
        positionAt(offset) {
            const before = text.slice(0, offset).split('\n')
            return new Position(before.length - 1, before.at(-1).length)
        },
        getWordRangeAtPosition(p, regex) {
            for (const m of lines[p.line].matchAll(new RegExp(regex, 'g'))) {
                if (m.index <= p.character && p.character <= m.index + m[0].length) return new Range(p.line, m.index, p.line, m.index + m[0].length)
            }
        },
    }
}

const built = fs.existsSync(new URL('../vscode/data/catalog.json', import.meta.url))
test('completion, signature, hover, diagnostics and quick fixes', { skip: !built && 'run the build first' }, async () => {
    const module = {}
    new Function('require', 'module', fs.readFileSync(file, 'utf8'))(id => id === 'vscode' ? vscode : require(id), module)
    const text = '@startuml\nContai\nContainer(api, "API", \nPerson(u, "User")\nEC2(vm, "VM", "t3")\n@enduml'
    const document = doc(text)
    documents.push(document)
    module.exports.activate({ subscriptions: [] })

    const started = performance.now()
    const items = providers.completion.provideCompletionItems(document, new Position(1, 6))
    assert.ok(performance.now() - started < 1000, 'completion is slow')
    const item = items.find(i => i.label.label === 'ContainerDb')
    assert.equal(item.additionalTextEdits[0].text, '!include <C4/C4_Container>\n')
    assert.ok(providers.completion.resolveCompletionItem(item).documentation.value.includes('ContainerDb($alias'))

    const paths = providers.completion.provideCompletionItems(doc('@startuml\n!include <C4/C4_C\n@enduml'), new Position(1, 17))
    assert.equal(paths.find(i => i.label === '<C4/C4_Container>').range.start.character, 9)
    const help = providers.signature.provideSignatureHelp(document, new Position(2, 22))
    assert.equal(help.signatures[0].parameters[help.activeParameter].label, '$techn=""')
    assert.ok(providers.hover.provideHover(document, new Position(3, 2)).contents.value.includes('C4/C4_Context'))
    assert.equal(providers.hover.provideHover(document, new Position(3, 12)), undefined)

    await new Promise(r => setTimeout(r, 400))
    const diagnostics = collection.get(document.uri).filter(d => d.code === 'missing-include')
    assert.equal(diagnostics.length, 2)
    const actions = providers.fix.provideCodeActions(document, null, { diagnostics: [diagnostics[1]] })
    assert.equal(actions[0].edit.edits[0].text, '!include <awslib14/AWSCommon>\n!include <awslib14/Compute/EC2>\n')
    assert.equal(actions.at(-1).title, 'Add all missing !include')
})
