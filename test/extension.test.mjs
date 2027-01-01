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
import { browse, chrome } from './fixtures/chrome.mjs'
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
        textDocuments: documents, workspaceFolders: [{ uri: '/project' }], getWorkspaceFolder: () => undefined, getConfiguration: () => ({ get: (key, value) => key === 'engine' ? 'configured' : value }),
        onDidOpenTextDocument: event, onDidChangeTextDocument: event, onDidCloseTextDocument: event, onDidChangeConfiguration: event,
    },
    languages: {
        createDiagnosticCollection: () => ({ set: (uri, d) => collection.set(uri, d), delete: (uri) => collection.delete(uri) }),
        registerCompletionItemProvider: register('completion'), registerSignatureHelpProvider: register('signature'),
        registerHoverProvider: register('hover'), registerCodeActionsProvider: register('fix'),
    },
    env: {},
    commands: { registerCommand: (name, run) => { commands[name] = run; return { dispose() {} } } },
    extensions: { getExtension: () => undefined },
    Uri: { file: (f) => f },
    window: { onDidChangeTextEditorSelection: event, createWebviewPanel: () => ({ webview: { postMessage() {}, onDidReceiveMessage: event }, onDidDispose() {}, reveal() {} }) },
    ViewColumn: {}, ExtensionMode: { Production: 1 }, ProgressLocation: {}, ConfigurationTarget: { Global: 1 },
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
    if (!/^\.\/(extension|visual|update)\.js$/.test(id)) return require(id)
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
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ engine: 'configured', render: 'PlantUMLServer', server: `http://127.0.0.1:${server.address().port}` })[key] ?? value })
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
        reveal() {},
    }
    Object.assign(vscode.window, {
        activeTextEditor: { document, selection: { active: new Position(2, 0) } },
        createWebviewPanel: () => panel, visibleTextEditors: [], showInformationMessage() {},
    })
    vscode.WorkspaceEdit = class { replace(_uri, range, value) { edits.push([document.offsetAt(range.start), document.offsetAt(range.end), value]) } }
    vscode.workspace.applyEdit = async () => true
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ engine: 'configured', render: 'PlantUMLServer', server: `http://127.0.0.1:${server.address().port}` })[key] ?? value })
    commands['plantumlHelpers.visualEditor']()
    assert.ok(!panel.webview.html.includes('NONCE'))
    await receive({ type: 'ready' })
    assert.deepEqual(messages[0].file, { titles: ['1. Diagram'], rank: 0, theme: '', themes: [], outline: true, brand: null })
    assert.deepEqual(messages[1], { busy: true })
    const { svg, model } = messages[2]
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

test('visual editor: one line, icons, beautify, tips and the look of a company', { skip: !built && 'run the build first' }, async (t) => {
    const before = { ...vscode.window }, old = { settings: vscode.workspace.getConfiguration, changed: vscode.workspace.onDidChangeTextDocument, apply: vscode.workspace.applyEdit }
    t.after(() => { Object.assign(vscode.workspace, { getConfiguration: old.settings, onDidChangeTextDocument: old.changed, applyEdit: old.apply }); Object.assign(vscode.window, before) })
    let type = 'DESCRIPTION', draws = true
    const server = http.createServer((_request, response) => response.end(draws ? `<svg data-diagram-type="${type}"><rect/></svg>` : 'nothing'))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    let text, brand, receive, edited, disposed
    const messages = [], infos = [], updates = []
    vscode.ConfigurationTarget = { Workspace: 'workspace', Global: 'global' }
    vscode.workspace.getConfiguration = () => ({
        get: (key, value) => ({ engine: 'configured', render: 'PlantUMLServer', server: `http://127.0.0.1:${server.address().port}`, brand })[key] ?? value,
        inspect: () => ({}), update: async (key, value, target) => { updates.push([key, target]); brand = value },
    })
    vscode.Selection = class { constructor(start, end) { Object.assign(this, { start, end, active: end }) } }
    vscode.WorkspaceEdit = class { replace(_uri, range, value) { text = text.slice(0, document.offsetAt(range.start)) + value + text.slice(document.offsetAt(range.end)) } }
    vscode.workspace.applyEdit = async () => edited({ document })
    vscode.workspace.onDidChangeTextDocument = (f) => { edited = f; return event() }
    const document = { ...doc(''), fileName: '/project/order-flow.puml', getText: () => text, positionAt: (at) => doc(text).positionAt(at), offsetAt: (p) => doc(text).offsetAt(p) }
    Object.assign(vscode.window, {
        activeTextEditor: { document, selection: { active: new Position(0, 0) } }, visibleTextEditors: [], showInformationMessage: (m) => { infos.push(m) }, showWarningMessage: (m) => { infos.push(m) },
        createWebviewPanel: () => ({ webview: { postMessage: (m) => messages.push(m), onDidReceiveMessage: (f) => { receive = f; return event() } }, onDidDispose(f) { disposed = f }, reveal() {} }),
    })
    const last = (key) => messages.findLast(m => m[key])?.[key]
    /** Sends a message about a text, and answers the text after it. */
    const act = async (start, message) => { text = start; await receive({ type: 'ready' }); await receive(message); return text }
    text = '@startuml\n@enduml'
    await commands['plantumlHelpers.visualEditor']()

    // The first shapes come with the modern style, the next ones change nothing else
    const first = await act('@startuml\n\n@enduml', { type: 'quick', text: 'User > API > PostgreSQL : reads' })
    assert.match(first, /<style>[\s\S]*actor "User" as user\n[\s\S]*api --> postgresql : reads\n@enduml$/)
    const box = '@startuml\r\nrectangle "API" as api\r\n@enduml'
    assert.equal(await act(box, { type: 'quick', text: 'API > Web' }), box.replace('@enduml', 'rectangle "Web" as web\r\napi --> web\r\n@enduml'))
    for (const bad of [5, '', null]) assert.equal(await act(box, { type: 'quick', text: bad }), box)
    assert.deepEqual([last('model').quick, last('model').title, last('model').groups], [true, '', 0])
    assert.match(await act(box.replace('API', 'Kafka'), { type: 'icons' }), /queue "<\$kafka-icon[^"]*Kafka" as api/)
    await act(box, { type: 'icons' })
    assert.match(infos.at(-1), /No other known product/)

    // The cleaner diagram is shown first, and written only when it is accepted
    const messy = '@startuml\r\nnode A\r\nA -left-> B\r\n@enduml'
    assert.equal(await act(messy, { type: 'beautify' }), messy)
    assert.match(last('proposal').image, /<svg/)
    assert.ok(last('proposal').done.includes('manual placement removed'))
    await receive({ type: 'accept' })
    assert.match(text, /title Order flow\r\n[\s\S]*A --> B\r\n@enduml$/)
    const clean = text
    await receive({ type: 'accept' })
    assert.equal(text, clean)
    await receive({ type: 'beautify' })
    assert.match(infos.at(-1), /already clean/)
    draws = false
    assert.equal(await act(messy, { type: 'beautify' }), messy)
    assert.match(infos.at(-1), /cannot be drawn/)
    draws = true

    // What the tips offer
    assert.equal(await act('@startuml\nA --> B\nB --> C : x\n@enduml', { type: 'labels', labels: [{ from: 'A', to: 'B', line: 1, label: 'asks' }, { from: 'B', to: 'C', line: 2, label: ' ' }, { from: 'A', to: 'Z', line: 1, label: 'no' }] }), '@startuml\nA --> B : asks\nB --> C : x\n@enduml')
    assert.equal(await act('@startuml\nnode A #red\nnode B\nA -[#blue]-> B\n@enduml', { type: 'plain' }), '@startuml\nnode A\nnode B\nA --> B\n@enduml')
    assert.equal(await act('@startuml\nnode A\n@enduml', { type: 'title', title: 'My\n!include x' }), '@startuml\ntitle My\\n!include x\nnode A\n@enduml')
    const groups = '@startuml\npackage "P" as p {\n  node A\n  node C\n}\npackage "Q" as q {\n  node B\n  node D\n}\nA --> B\n@enduml'
    assert.equal((await act(groups, { type: 'split' })).match(/@startuml/g).length, 3)
    assert.ok(text.startsWith(groups))

    // The look goes to every diagram of the file, and to the new ones
    const file = 'intro\r\n@startuml\r\nnode A\r\n@enduml\r\n\r\n@startjson\r\n{}\r\n@endjson\r\n@startuml\r\nnode B\r\n@enduml\r\n'
    const look = { color: '#0F766E', font: '', logo: '' }
    await act(file, { type: 'brand', brand: look })
    assert.deepEqual([text.match(/LineColor #0F766E/g).length >= 2, /[^\r]\n/.test(text), text.includes('@startjson\r\n{}\r\n@endjson'), updates], [true, false, true, [['brand', 'global']]])
    assert.deepEqual(last('file').brand, look)
    await receive({ type: 'brand', brand: { color: '#fff\n!include x' } })
    assert.deepEqual(brand, look)
    await receive({ type: 'more' })
    assert.ok(text.trimEnd().split('@startuml').at(-1).includes('#0F766E'))
    await act(text.slice(0, text.lastIndexOf('@startuml')), { type: 'brand', brand: null })
    assert.equal(text.trimEnd(), file.trimEnd())
    disposed()
})

const engine = fs.existsSync(new URL('../vscode/engine/page.js', import.meta.url))
test('visual editor: the engine of its page draws, and it follows the cursor among the diagrams', { skip: !(built && engine) && 'run both builds first' }, async (t) => {
    const settings = vscode.workspace.getConfiguration, before = { ...vscode.window }, changed = vscode.workspace.onDidChangeTextDocument
    t.after(() => { vscode.workspace.getConfiguration = settings; vscode.workspace.onDidChangeTextDocument = changed; Object.assign(vscode.window, before) })
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ render: 'PlantUMLServer', server: 'http://127.0.0.1:1' })[key] ?? value })
    let text = '@startuml one\nclass A\n@enduml\n\n@startuml\ntitle Two\nclass B\n@enduml\n', receive, move, edited, disposed
    const document = { ...doc(text), getText: () => text, uri: 'file:///several', positionAt: (at) => doc(text).positionAt(at), offsetAt: (p) => doc(text).offsetAt(p) }
    const messages = [], drawn = [], commandsRun = []
    const editor = { document, selection: { active: new Position(0, 0) }, revealRange() {} }
    vscode.Selection = class { constructor(start, end) { Object.assign(this, { start, end, active: end }) } }
    vscode.WorkspaceEdit = class { replace(_uri, range, value) { text = text.slice(0, document.offsetAt(range.start)) + value + text.slice(document.offsetAt(range.end)) } }
    vscode.workspace.applyEdit = async () => edited({ document })
    vscode.workspace.onDidChangeTextDocument = (f) => { edited = f; return event() }
    vscode.commands.executeCommand = async (name) => { commandsRun.push(name); await new Promise(() => {}) } // a question that stays open
    let options
    Object.assign(vscode.window, {
        activeTextEditor: editor, visibleTextEditors: [editor], showTextDocument: async () => editor, onDidChangeTextEditorSelection: (f) => { move = f; return event() },
        createWebviewPanel: (_id, _title, _column, all) => { options = all; return {
            webview: {
                cspSource: 'https://page.test', asWebviewUri: (file) => `https://page.test${file}`, onDidReceiveMessage: (f) => { receive = f; return event() },
                postMessage(m) {
                    messages.push(m)
                    if (!m.draw) return
                    drawn.push(m.draw)
                    receive({ type: 'drawn', id: m.draw.id, image: m.draw.svg === undefined ? `<svg><text>${m.draw.text}</text></svg>` : png('').toString('base64') })
                },
            },
            onDidDispose(f) { disposed = f }, reveal() {},
        } },
    })
    await commands['plantumlHelpers.visualEditor']()
    assert.match(options.localResourceRoots[0], /engine$/)
    const first = receive({ type: 'ready' })
    await new Promise(r => setTimeout(r, 20))
    assert.equal(drawn.length, 0, 'the script of the page has not started')
    receive({ type: 'engine' })
    await first
    const last = (key) => messages.findLast(m => m[key])
    assert.deepEqual([last('file').file.titles, last('file').file.rank, last('file').file.outline], [['1. one', '2. Two'], 0, true])
    assert.match(last('svg').svg, /class A/)
    // The cursor, then the list
    move({ textEditor: { document, selection: { active: new Position(5, 0) } } })
    await new Promise(r => setTimeout(r, 20))
    assert.match(last('svg').svg, /class B/)
    assert.equal(last('file').file.rank, 1)
    await receive({ type: 'go', rank: 0 })
    assert.match(last('svg').svg, /class A/)
    assert.equal(editor.selection.start.line, 0)
    await receive({ type: 'go', rank: 1 })
    await receive({ type: 'theme', name: 'blueprint' })
    await receive({ type: 'theme', name: 'x\n!include /etc/passwd' })
    assert.ok(text.endsWith('@startuml\n!theme blueprint\ntitle Two\nclass B\n@enduml\n'), text)
    await receive({ type: 'more' })
    assert.equal(last('file').file.titles.length, 3)
    assert.equal(last('file').file.rank, 2)
    // What is open in VS Code does not block the page
    await receive({ type: 'command', name: 'send' })
    await receive({ type: 'go', rank: 0 })
    assert.deepEqual([commandsRun, last('file').file.rank], [['plantumlHelpers.sendToOutline'], 0])
    // Files and rare libraries are for the PlantUML of the settings
    const count = drawn.length
    for (const line of ['!include /etc/passwd', '!include <ibm/all>', '!include https://x.test/a.puml', '!theme x from /tmp', 'sprite $a /tmp/a.png', ':<img:/tmp/a.png>;']) {
        text = `@startuml\n${line}\nclass C\n@enduml\n`
        await receive({ type: 'ready' })
        assert.match(last('error').error, /127\.0\.0\.1:1 does not answer/, line)
    }
    assert.equal(drawn.length, count)
    for (const line of ['!include <C4/C4_Container>', "' !include /etc/passwd", 'sprite a <svg viewBox="0 0 1 1"></svg>', 'sprite $b [1x1/16] {']) {
        text = `@startuml\n${line}\nclass C\n@enduml\n`
        await receive({ type: 'ready' })
    }
    assert.equal(drawn.length, count + 4)
    disposed()
})

/** Runs in a page around the one of the visual editor, in place of VS Code. */
async function host() {
    const frame = document.querySelector('iframe'), waiting = new Map(), result = {}
    const ask = (draw) => new Promise(resolve => { waiting.set(draw.id, resolve); frame.contentWindow.postMessage({ draw }, '*') })
    window.addEventListener('message', async ({ data }) => {
        if (data.type === 'drawn') return waiting.get(data.id)(data)
        if (data.type !== 'engine') return
        const text = (more) => `@startuml\n${more}\n@enduml`
        result.graphviz = (await ask({ id: 1, text: text('component A\ncomponent B\nA --> B'), elk: false })).image
        const elk = await ask({ id: 2, text: text('!pragma layout elk\n!include <C4/C4_Container>\nPerson(u, "User")\nContainer(a, "App", "Go")\nRel(u, a, "Uses")'), elk: true })
        result.elk = elk.image ?? elk.error
        const { image, error } = await ask({ id: 3, svg: elk.image })
        result.png = image?.slice(0, 11) ?? error
        result.engines = (await ask({ id: 4, engines: true })).engines
        fetch('/result', { method: 'POST', body: JSON.stringify(result) })
    })
    frame.src = '/page'
}

test('the page of VS Code draws by itself, with its security policy', { skip: !chrome ? 'no Chrome' : !(built && engine) && 'run both builds first', timeout: 120000 }, async (t) => {
    const settings = vscode.workspace.getConfiguration, { createWebviewPanel, activeTextEditor } = vscode.window
    t.after(() => { vscode.workspace.getConfiguration = settings; Object.assign(vscode.window, { createWebviewPanel, activeTextEditor }) })
    const listen = async (handler) => {
        const server = http.createServer(handler)
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
        t.after(() => { server.closeAllConnections?.(); server.close() })
        return `http://127.0.0.1:${server.address().port}`
    }
    // The files of an extension come from another origin than its page
    const files = await listen((request, response) => {
        const file = path.join(context.extensionPath, 'engine', path.basename(request.url))
        response.setHeader('access-control-allow-origin', '*')
        response.setHeader('content-type', 'text/javascript')
        if (!fs.existsSync(file)) { response.statusCode = 404; return response.end() }
        response.end(fs.readFileSync(file))
    })
    vscode.workspace.getConfiguration = () => ({ get: (_key, value) => value })
    const webview = { cspSource: files, asWebviewUri: (file) => `${files}/${path.basename(file)}`, postMessage() {}, onDidReceiveMessage: event }
    Object.assign(vscode.window, { activeTextEditor: { document: doc('@startuml\n@enduml'), selection: { active: new Position(0, 0) } }, createWebviewPanel: () => ({ webview, onDidDispose() {}, reveal() {} }) })
    commands['plantumlHelpers.visualEditor']()
    const page = webview.html.replace(/<script nonce="(\w+)">/, (tag) => `${tag}window.addEventListener('message', ({ data: { draw } }) => { if (draw?.engines) parent.postMessage({ type: 'drawn', id: draw.id, engines: performance.getEntriesByType('resource').map(e => e.name.split('/').at(-1)).filter(n => /^plantuml(-wasm)?\\.js$/.test(n)) }, '*') }, true)\nwindow.acquireVsCodeApi = () => ({ postMessage: (m) => parent.postMessage(m, '*') })\n`)
    let finish
    const result = new Promise(resolve => { finish = resolve })
    const address = await listen(async (request, response) => {
        if (request.method === 'POST') { let body = ''; for await (const part of request) body += part; response.end(); return finish(JSON.parse(body)) }
        response.setHeader('content-type', 'text/html')
        response.end(request.url === '/page' ? page : `<iframe></iframe><script>(${host})()</script>`)
    })
    browse(t, address)
    const { graphviz, elk, png: image, engines } = await result
    assert.match(graphviz, /^<svg[\s\S]*data-qualified-name="B"/)
    assert.match(elk, /^<svg[\s\S]*Uses/)
    assert.equal(image, 'iVBORw0KGgo')
    // WebAssembly drew both, although the page does not allow unsafe-eval
    assert.ok(!page.includes("'unsafe-eval'"))
    if (fs.existsSync(path.join(context.extensionPath, 'engine/plantuml.wasm'))) assert.deepEqual(engines, ['plantuml-wasm.js'])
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
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ engine: 'configured', render: 'PlantUMLServer', server: `http://127.0.0.1:${plantuml.address().port}` })[key] ?? value })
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
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => key === 'engine' ? 'configured' : value })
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
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ engine: 'configured', render: 'PlantUMLServer', server: 'http://127.0.0.1:1' })[key] ?? value }) // no ELK
    vscode.workspace.openTextDocument = async ({ content }) => doc(opened = content)
    Object.assign(vscode.window, { showOpenDialog: async () => [{ fsPath: file }], showQuickPick: async (items) => picks(items), showErrorMessage: (m) => { error = m } })
    await commands['plantumlHelpers.newFromKeycloak']()
    assert.ok(opened.includes('shop-client-orders') && !opened.includes('shop-client-hr'))
    opened = undefined
    await commands['plantumlHelpers.newFromFiles']() // the same questions
    assert.ok(opened.includes('shop-client-orders') && !opened.includes('shop-client-hr'))
    opened = undefined
    picks = () => undefined // cancelled
    await commands['plantumlHelpers.newFromKeycloak']()
    assert.deepEqual([opened, error], [undefined, undefined])
    fs.writeFileSync(file, '{}')
    await commands['plantumlHelpers.newFromKeycloak']()
    assert.match(error, /realm\.json: .*not the export/)
})

test('new diagram from files, and a link to the web editor', { skip: !(built && engine) && 'run both builds first' }, async (t) => {
    const settings = vscode.workspace.getConfiguration
    t.after(() => { vscode.workspace.getConfiguration = settings })
    const file = fileURLToPath(new URL('fixtures/imports/docker-compose.yml', import.meta.url))
    let opened, error, copied, info, picked = [{ fsPath: file }]
    vscode.workspace.getConfiguration = () => ({ get: (key, value) => ({ engine: 'configured', render: 'PlantUMLServer', server: 'http://127.0.0.1:1', brand: { color: '#0F766E' } })[key] ?? value })
    vscode.workspace.openTextDocument = async ({ content }) => doc(opened = content)
    vscode.env = { clipboard: { writeText: async (text) => { copied = text } } }
    Object.assign(vscode.window, { showOpenDialog: async () => picked, showErrorMessage: (m) => { error = m }, showInformationMessage: (m) => { info = m },
        showTextDocument: async (document) => { vscode.window.activeTextEditor = { document, selection: { active: new Position(0, 0) } } } })
    await commands['plantumlHelpers.newFromFiles']()
    assert.equal(error, undefined)
    assert.match(opened, /LineColor #0F766E[\s\S]*web --> api : port 8080/)
    await commands['plantumlHelpers.copyLink']()
    const values = new URLSearchParams(new URL(copied).hash.slice(1))
    assert.deepEqual([await require('./render.js').decode(values.get('d')), values.get('n')], [opened, 'a.puml'])
    assert.match(info, /can read the whole file/)
    picked = [{ fsPath: fileURLToPath(new URL('../package.json', import.meta.url)) }]
    await commands['plantumlHelpers.newFromFiles']()
    assert.match(error, /^package\.json: /)
})

test('updates: once a day, asked first unless automatic, and only the file GitHub announced', async (t) => {
    const { update } = load('./update.js'), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'update-')), kept = { window: vscode.window, commands: vscode.commands, Uri: vscode.Uri, configuration: vscode.workspace.getConfiguration, fetch: globalThis.fetch }
    t.after(() => { fs.rmSync(folder, { recursive: true }); globalThis.fetch = kept.fetch; vscode.window = kept.window; vscode.commands = kept.commands; vscode.Uri = kept.Uri; vscode.workspace.getConfiguration = kept.configuration })
    const file = 'the extension', sha256 = require('crypto').createHash('sha256').update(file).digest('hex'), address = 'https://github.com/malys/plantuml-helpers/releases/download/v1.2.10/plantuml-helpers.vsix'
    let mode, answer, release, state, log
    const start = (changes = {}) => {
        state = {}; log = []; mode = 'ask'; answer = undefined
        release = { tag_name: 'v1.2.10', html_url: 'https://github.com/page', assets: [{ name: 'plantuml-helpers.vsix', digest: `sha256:${sha256}`, browser_download_url: address, ...changes }] }
    }
    const context = { extensionMode: 1, extension: { packageJSON: { version: '1.2.9' } }, globalStorageUri: { fsPath: folder }, globalState: { get: (key, value) => state[key] ?? value, update: async (key, value) => { state[key] = value } } }
    globalThis.fetch = async (url) => { log.push(url === address ? 'download' : 'look'); return url === address ? new Response(file) : Response.json(release) }
    vscode.Uri = { file: (f) => f, parse: (f) => f }
    vscode.workspace.getConfiguration = () => ({ get: () => mode, update: async (_key, value) => { mode = value } })
    vscode.commands = { executeCommand: async (name, f) => { log.push(name.split('.').at(-1)); if (f) assert.equal(fs.readFileSync(f, 'utf8'), file) } }
    vscode.window = { withProgress: (_options, run) => run(), showInformationMessage: async (text) => { log.push(text.match(/available|installed|last version/)[0]); return answer }, showErrorMessage: (text) => { log.push(text) } }

    start(); await update(context); await update(context)
    assert.deepEqual(log, ['look', 'available']) // no answer: nothing is installed, and the next look is tomorrow
    start(); answer = 'Install'; await update(context)
    assert.deepEqual([log, mode, state['update.installed']], [['look', 'available', 'download', 'installExtension', 'installed'], 'ask', '1.2.10'])
    state['update.checked'] = 0; log = []; await update(context)
    assert.deepEqual(log, ['look']) // installed already, in a window that was not loaded again
    start(); answer = 'Always Install'; await update(context)
    assert.equal(mode, 'automatic')
    start(); mode = 'automatic'; await update(context)
    assert.deepEqual(log, ['look', 'download', 'installExtension', 'installed'])
    start(); mode = 'off'; await update(context); await update({ ...context, extensionMode: 2 })
    assert.deepEqual(log, [])
    start(); release.tag_name = 'v1.2.9'; await update(context, true)
    assert.deepEqual(log, ['look', 'last version'])
    // Another file, or one from elsewhere, is never installed
    for (const changes of [{ digest: `sha256:${'0'.repeat(64)}` }, { digest: undefined }, { browser_download_url: 'https://example.com/x.vsix' }]) {
        start(changes); mode = 'automatic'; await update(context, true)
        assert.ok(!log.includes('installExtension') && /was not updated/.test(log.at(-1)), log.join())
    }
    assert.deepEqual(fs.readdirSync(folder), [])
})
