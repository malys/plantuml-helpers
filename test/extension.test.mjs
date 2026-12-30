// Drives the extension through a minimal fake of the `vscode` module.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { fakeOutline, png } from './fixtures/outline.mjs'
const require = createRequire(new URL('../vscode/extension.js', import.meta.url))

class Position { constructor(line, character) { Object.assign(this, { line, character }) } }
class Range {
    constructor(a, b, c, d) {
        this.start = typeof a === 'number' ? new Position(a, b) : a
        this.end = typeof a === 'number' ? new Position(c, d) : b
    }
}
const commands = {}, providers = {}, collection = new Map()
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
    TextEdit: { insert: (position, text) => ({ position, text, range: { start: position }, newText: text }) },
    CompletionItemKind: enumeration, CodeActionKind: enumeration, DiagnosticSeverity: enumeration,
    workspace: {
        textDocuments: documents, workspaceFolders: [{ uri: '/project' }], getWorkspaceFolder: () => undefined, getConfiguration: () => ({ get: (_key, value) => value }),
        onDidOpenTextDocument: event, onDidChangeTextDocument: event, onDidCloseTextDocument: event, onDidChangeConfiguration: event,
    },
    languages: {
        createDiagnosticCollection: () => ({ set: (uri, d) => collection.set(uri, d), delete: (uri) => collection.delete(uri) }),
        registerCompletionItemProvider: register('completion'), registerSignatureHelpProvider: register('signature'),
        registerHoverProvider: register('hover'), registerCodeActionsProvider: register('fix'),
    },
    commands: { registerCommand: (name, run) => { commands[name] = run; return { dispose() {} } } },
    extensions: { getExtension: () => undefined },
    Uri: { file: (f) => f },
    window: {},
}

function doc(text) {
    const lines = text.split('\n')
    return {
        languageId: 'plantuml', fileName: '/project/a.puml', uri: `file:///${text.length}`, getText: (r) => r ? lines[r.start.line].slice(r.start.character, r.end.character) : text,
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

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'))
process.env.CLAUDE_CONFIG_DIR = path.join(home, '.claude')
os.homedir = () => home
delete process.env.OUTLINE_API_KEY // the key of the developer must not reach the tests
const context = { subscriptions: [], extensionPath: fileURLToPath(new URL('../vscode', import.meta.url)), extension: { packageJSON: { version: '1.2.3' } } }

/** require() for the files of the extension, with the fake in place of `vscode`. */
function load(id) {
    if (id === 'vscode') return vscode
    if (!/^\.\/(extension|visual)\.js$/.test(id)) return require(id)
    const module = {}, source = new URL(`../vscode/${id}`, import.meta.url)
    new Function('require', 'module', '__dirname', fs.readFileSync(source, 'utf8'))(load, module, context.extensionPath)
    return module.exports
}

const built = fs.existsSync(new URL('../vscode/data/catalog.json', import.meta.url))
test('completion, signature, hover, diagnostics and quick fixes', { skip: !built && 'run the build first' }, async () => {
    const text = '@startuml\nContai\nContainer(api, "API", \nPerson(u, "User")\nEC2(vm, "VM", "t3")\n@enduml'
    const document = doc(text)
    documents.push(document)
    load('./extension.js').activate(context)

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

test('AI generation installs the skill and passes the request without a shell', { skip: !built && 'run the build first' }, async (t) => {
    t.after(() => fs.rmSync(home, { recursive: true }))
    const request = 'shop "x"; $(touch /tmp/no) & more'
    let terminal, error
    vscode.window = Object.assign(vscode.window, {
        showInputBox: async () => request,
        showQuickPick: async (items) => items[0],
        createTerminal: (options) => { terminal = options; return { show() {} } },
        showErrorMessage: (message) => { error = message },
    })
    await commands['plantumlHelpers.generate']()
    assert.equal(terminal.shellPath, 'claude')
    assert.equal(terminal.shellArgs.length, 1)
    assert.ok(terminal.shellArgs[0].endsWith(request))
    const skill = path.join(home, '.claude', 'skills', 'plantuml-diagrams')
    for (const f of ['SKILL.md', 'cli.js', 'core.js', 'data/catalog.json', 'snippets/architecture.json']) assert.ok(fs.existsSync(path.join(skill, f)), f)

    // A folder this extension did not create is left alone
    fs.rmSync(path.join(skill, 'version'))
    terminal = undefined
    await commands['plantumlHelpers.generate']()
    assert.equal(terminal, undefined)
    assert.match(error, /was not created by this extension/)
})

test('layout commands rewrite the diagram under the cursor, and offer a PlantUML with ELK', { skip: !built && 'run the build first' }, async () => {
    let answer = '<svg/>'
    const server = http.createServer((_request, response) => response.end(answer))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ render: 'PlantUMLServer', server: `http://127.0.0.1:${server.address().port}` })[key] ?? value })
    let result, offers = 0
    vscode.window.showWarningMessage = async () => { offers++ }
    const run = async (command, text) => {
        const document = doc(text)
        vscode.window.activeTextEditor = { document, selection: { active: new Position(1, 0) }, edit: async (build) => build({
            replace: (range, value) => { result = text.slice(0, document.offsetAt(range.start)) + value + text.slice(document.offsetAt(range.end)) } }) }
        await commands[`plantumlHelpers.${command}`]()
        return result
    }
    const text = '@startuml\nclass A\nA -r-> B\n@enduml\n'
    assert.equal(await run('cleanLayout', text), text.replace('-r->', '-->'))
    assert.ok((await run('toggleStyle', text)).startsWith('@startuml\n<style>'))
    answer = 'org/eclipse/elk/core/util/IElkProgressMonitor has been compiled by a more recent version of the Java Runtime'
    const elk = await run('toggleElk', text)
    assert.equal(elk, text.replace('\n', '\n!pragma layout elk\n'))
    assert.equal(offers, 1)
    assert.equal(await run('toggleElk', elk), text)
    assert.equal(offers, 1, 'nothing to offer when ELK is switched off')
    server.close()

    // Windows line ends
    assert.equal(await run('cleanLayout', text.replaceAll('\n', '\r\n')), text.replace('-r->', '-->').trimEnd() + '\r\n')
})

test('visual editor: renders, and turns actions into minimal text edits', { skip: !built && 'run the build first' }, async () => {
    const server = http.createServer((_request, response) => response.end('<svg data-diagram-type="DESCRIPTION"><rect/></svg>'))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    // Windows line ends stay as they are
    const text = 'intro\r\n@startuml\r\nactor "U" as u\r\ndatabase "D" as d\r\n@enduml'
    const document = doc(text)
    let receive, edits = []
    const messages = [], panel = {
        webview: { postMessage: (m) => messages.push(m), onDidReceiveMessage: (f) => { receive = f; return event() } },
        onDidDispose() {},
    }
    Object.assign(vscode.window, {
        activeTextEditor: { document, selection: { active: new Position(2, 0) } },
        createWebviewPanel: () => panel, visibleTextEditors: [], showInformationMessage() {},
    })
    vscode.ViewColumn = {}
    vscode.WorkspaceEdit = class { replace(_uri, range, value) { edits.push([document.offsetAt(range.start), document.offsetAt(range.end), value]) } }
    vscode.workspace.applyEdit = async () => true
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ render: 'PlantUMLServer', server: `http://127.0.0.1:${server.address().port}` })[key] ?? value })
    commands['plantumlHelpers.visualEditor']()
    assert.ok(!panel.webview.html.includes('NONCE'))
    await receive({ type: 'ready' })
    assert.deepEqual(messages[0], { busy: true })
    const { svg, model } = messages[1]
    assert.match(svg, /<rect/)
    assert.deepEqual([model.type, model.empty, Object.keys(model.elements), model.palettes.map(p => p.title)], ['DESCRIPTION', false, ['u', 'd'], ['Architecture']])
    await receive({ type: 'connect', from: 'u', to: 'd', values: { label: 'reads' } })
    const apply = ([from, to, value]) => text.slice(0, from) + value + text.slice(to)
    assert.equal(apply(edits[0]), text.replace('@enduml', 'u --> d : reads\r\n@enduml'))
    await receive({ type: 'remove', aliases: ['d', 'nobody'] })
    assert.equal(apply(edits[1]), text.replace('database "D" as d\r\n', ''))
    await receive({ type: 'set', alias: 'u', values: { label: 'Users', line: 'x' }, kind: 'person' })
    assert.equal(apply(edits[2]), text.replace('actor "U"', 'person "Users"'))
    await receive({ type: 'add', kind: 'cloud', values: { label: 'Net' }, from: 'd' })
    assert.equal(apply(edits[3]), text.replace('@enduml', 'cloud "Net" as net\r\nd --> net\r\n@enduml'))
    await receive({ type: 'group', aliases: ['u', 'd'], kind: 'package', values: { label: 'All' } })
    assert.equal(apply(edits[4]), 'intro\r\n@startuml\r\npackage "All" as all {\r\n\tactor "U" as u\r\n\tdatabase "D" as d\r\n}\r\n@enduml')
    await receive({ type: 'color', aliases: ['u', 'd'], color: '#ffcdd2' })
    assert.equal(apply(edits[5]), text.replace('as u', 'as u #ffcdd2').replace('as d', 'as d #ffcdd2'))
    // Nothing the page sends becomes a keyword, a command or a function that was not offered
    await receive({ type: 'add', kind: '!include /etc/passwd\nx', values: { label: 'x' } })
    await receive({ type: 'set', alias: 'u', kind: 'bad\nkind', values: {} })
    await receive({ type: 'command', name: 'constructor' })
    await receive({ type: 'connect', from: 'u\nx', to: 'd', values: {} })
    await receive({ type: 'group', aliases: ['u'], kind: 'bad', values: { label: 'x' } })
    await receive({ type: 'color', aliases: ['u'], color: '#fff\n!include x' })
    await receive({ type: 'remove', aliases: 'u' })
    await receive({ type: 'constructor' })
    assert.equal(edits.length, 6)
    server.close()
})

test('Outline: opens a diagram, sends it back to the same place, and asks when it moved', { skip: !built && 'run the build first' }, async (t) => {
    const code = '@startuml\nclass A\n@enduml', address = (id) => `![x](/api/attachments.redirect?id=${id})`
    const state = await fakeOutline(t, { text: address('old'), files: { old: png(code) } })
    const plantuml = http.createServer((_request, response) => response.end(png(code)))
    await new Promise(resolve => plantuml.listen(0, '127.0.0.1', resolve))
    t.after(() => plantuml.close())
    const secrets = new Map(), errors = [], warnings = [], infos = []
    const answers = [`${state.origin}/doc/d`, 'bad', 'good']
    context.secrets = { get: async (k) => secrets.get(k), store: async (k, v) => { secrets.set(k, v) }, delete: async (k) => { secrets.delete(k) } }
    vscode.ProgressLocation = {}
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ render: 'PlantUMLServer', server: `http://127.0.0.1:${plantuml.address().port}` })[key] ?? value })
    vscode.workspace.openTextDocument = async ({ content }) => Object.assign(doc(content), { isUntitled: true })
    Object.assign(vscode.window, {
        withProgress: (_options, task) => task(), showInputBox: async () => answers.shift(), showQuickPick: async (items) => items[0],
        showTextDocument: async (document) => { vscode.window.activeTextEditor = { document, selection: { active: new Position(1, 0) } } },
        showErrorMessage: async (m) => { errors.push(m) }, showWarningMessage: async (m) => { warnings.push(m) }, showInformationMessage: async (m) => { infos.push(m) },
    })
    await commands['plantumlHelpers.openFromOutline']()
    assert.deepEqual([errors, answers], [[], []])
    assert.deepEqual([...secrets.values()], ['good'])
    assert.equal(vscode.window.activeTextEditor.document.getText(), `${code}\n`)

    for (const id of ['first', 'second']) {
        state.next = id
        await commands['plantumlHelpers.sendToOutline']()
        assert.equal(state.text, address(id))
    }
    assert.equal(infos.at(-1), 'Diagram sent to "Doc".')

    state.text = address('theirs')
    state.next = 'mine'
    await commands['plantumlHelpers.sendToOutline']() // the fake user adds it at the end
    assert.match(warnings[0], /replaced or removed/)
    assert.equal(state.text, `${address('theirs')}\n\n![diagram](/api/attachments.redirect?id=mine)`)
    assert.deepEqual(errors, [])
})

test('Outline: OUTLINE_API_KEY is sent only to a server the user agreed to, and never stored', { skip: !built && 'run the build first' }, async (t) => {
    const state = await fakeOutline(t, { text: '![x](/api/attachments.redirect?id=a)', files: { a: png('@startuml\nclass A\n@enduml') } })
    t.after(() => { delete process.env.OUTLINE_API_KEY })
    const secrets = new Map(), agreed = new Map(), errors = [], inputs = []
    let consent, asked = 0, opened = 0
    context.secrets = { get: async (k) => secrets.get(k), store: async (k, v) => { secrets.set(k, v) }, delete: async (k) => { secrets.delete(k) } }
    context.globalState = { get: (k) => agreed.get(k), update: async (k, v) => { agreed.set(k, v) } }
    vscode.ProgressLocation = {}
    vscode.workspace.openTextDocument = async ({ content }) => Object.assign(doc(content), { isUntitled: true })
    Object.assign(vscode.window, {
        withProgress: (_options, task) => task(), showInputBox: async () => inputs.shift(), showQuickPick: async (items) => items[0],
        showTextDocument: async () => { opened++ }, showErrorMessage: async (m) => { errors.push(m) },
        showWarningMessage: async () => { asked++; return consent },
    })
    const open = async (...keys) => { inputs.splice(0, Infinity, `${state.origin}/doc/d`, ...keys); await commands['plantumlHelpers.openFromOutline']() }

    process.env.OUTLINE_API_KEY = 'good'
    await open() // the question is closed
    assert.deepEqual([asked, opened, agreed.size], [1, 0, 0])
    consent = 'Use OUTLINE_API_KEY'
    await open()
    await open() // not asked again
    assert.deepEqual([asked, opened, secrets.size], [2, 2, 0])

    process.env.OUTLINE_API_KEY = 'expired'
    await open('good') // refused: asks for a key, and keeps that one
    assert.deepEqual([opened, [...secrets.values()], errors], [3, ['good'], []])
})

test('Keycloak: draws the roles of the chosen clients', { skip: !built && 'run the build first' }, async (t) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'realm-')), 'realm.json')
    t.after(() => fs.rmSync(path.dirname(file), { recursive: true }))
    fs.writeFileSync(file, JSON.stringify({ realm: 'shop', roles: { client: { hr: [{ name: 'boss' }], orders: [{ name: 'read' }] } } }))
    let opened, error, picks = (items) => items.filter(i => i.label === 'orders')
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ render: 'PlantUMLServer', server: 'http://127.0.0.1:1' })[key] ?? value }) // no ELK
    vscode.workspace.openTextDocument = async ({ content }) => doc(opened = content)
    Object.assign(vscode.window, { showOpenDialog: async () => [{ fsPath: file }], showQuickPick: async (items) => picks(items), showErrorMessage: (m) => { error = m } })
    await commands['plantumlHelpers.newFromKeycloak']()
    assert.ok(opened.includes('Client orders') && !opened.includes('Client hr'))
    opened = undefined
    picks = () => undefined // cancelled
    await commands['plantumlHelpers.newFromKeycloak']()
    assert.deepEqual([opened, error], [undefined, undefined])
    fs.writeFileSync(file, '{}')
    await commands['plantumlHelpers.newFromKeycloak']()
    assert.match(error, /realm\.json: .*not the export/)
})
