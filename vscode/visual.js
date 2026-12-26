// Visual editor: the image is the one PlantUML renders, every action edits the text of the document.
'use strict'
const vscode = require('vscode')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const core = require('./core.js')
const edit = require('./edit.js')
const { run } = require('./cli.js')

const C4_ELEMENTS = ['Person', 'Person_Ext', 'System', 'System_Ext', 'SystemDb', 'Container', 'ContainerDb', 'ContainerQueue', 'Container_Ext',
    'Component', 'ComponentDb', 'System_Boundary', 'Container_Boundary', 'Boundary', 'Deployment_Node']
const SHAPES = ['actor', 'rectangle', 'component', 'database', 'queue', 'cloud', 'node', 'folder', 'package']
const TITLES = { label: 'Label', techn: 'Technology', type: 'Type', descr: 'Description' }

function openVisualEditor({ catalog, libraries, pickIcon, plantumlEnv }) {
    const editor = vscode.window.activeTextEditor
    if (editor?.document.languageId !== 'plantuml') return vscode.window.showWarningMessage('Open a PlantUML file first.')
    const { document } = editor
    // The diagram the cursor is in, followed by its rank when the text moves
    const at = document.offsetAt(editor.selection.active)
    const rank = Math.max(0, core.blocks(document.getText()).findIndex(b => at >= b.start && at <= b.end))
    const block = () => core.blocks(document.getText())[rank]

    const panel = vscode.window.createWebviewPanel('plantumlHelpers.visual', `Visual: ${path.basename(document.fileName)}`,
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] })
    const nonce = crypto.randomBytes(16).toString('hex')
    panel.webview.html = fs.readFileSync(path.join(__dirname, 'visual.html'), 'utf8').replaceAll('NONCE', nonce)

    let timer, turn = 0
    async function refresh() {
        const mine = ++turn
        const current = block()
        const env = { ...process.env, ...plantumlEnv() }
        const result = current ? await run(document.fileName, current.text, 'svg', env) : { error: 'This file has no @startuml ... @enduml diagram' }
        if (mine !== turn) return // a newer text is being rendered
        panel.webview.postMessage(result?.image ? { svg: result.image.toString('utf8') }
            : { error: result?.error ?? 'No PlantUML found. Install Java, or set "plantuml.server" and "plantuml.render": "PlantUMLServer".' })
    }
    const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 400) }

    /** Replaces the changed lines only, so that the undo history and the cursor stay useful. */
    async function apply(before, after) {
        if (after === null || after === before.text) return
        if (block()?.text !== before.text) return vscode.window.showWarningMessage('The diagram changed meanwhile: please try again.')
        let from = 0, to = 0
        const short = Math.min(before.text.length, after.length)
        while (from < short && before.text[from] === after[from]) from++
        while (to < short - from && before.text[before.text.length - 1 - to] === after[after.length - 1 - to]) to++
        const change = new vscode.WorkspaceEdit()
        change.replace(document.uri, new vscode.Range(document.positionAt(before.start + from), document.positionAt(before.end - to)), after.slice(from, after.length - to))
        await vscode.workspace.applyEdit(change)
    }

    const ask = (title, value = '') => vscode.window.showInputBox({ title, value, ignoreFocusOut: true })

    /** Asks each field in turn. Undefined when cancelled. */
    async function askFields(fields, what) {
        const values = {}
        for (const [name, value] of Object.entries(fields)) {
            const typed = await ask(`${what} - ${TITLES[name]}`, value)
            if (typed === undefined) return
            values[name] = typed
        }
        return values
    }

    /** The relation number `index` between two elements, in the order of the text. */
    const relation = (diagram, { from, to, index }) => diagram.relations.filter(r => r.from === from && r.to === to)[index ?? 0]

    async function add(before, parent) {
        const { included } = edit.parse(before.text, catalog)
        const isC4 = included.keys.has('C4/C4_Context')
        const names = isC4 ? C4_ELEMENTS : SHAPES
        const pick = await vscode.window.showQuickPick([{ label: '$(symbol-color) Icon...', icon: true }, ...names.map(label => ({ label }))],
            { placeHolder: parent ? `Add inside ${parent}` : 'Add an element' })
        if (!pick) return
        const icon = pick.icon ? await pickIcon(document) : undefined
        if (pick.icon && !icon) return
        const macro = isC4 && !pick.icon ? catalog.find(pick.label, included) : undefined
        const label = await ask('Label')
        if (!label) return
        const hasTechn = icon || macro?.signatures.some(s => /techn/.test(s))
        const techn = hasTechn ? await ask('Technology (optional)') : ''
        if (techn === undefined) return
        await apply(before, edit.addElement(before.text, catalog, { macro, icon, shape: pick.label, label, techn, parent, libraries: libraries(document) }))
    }

    const actions = {
        ready: refresh,
        add: (before, { parent }) => add(before, parent),
        async undo() {
            await vscode.window.showTextDocument(document, { viewColumn: editor.viewColumn })
            await vscode.commands.executeCommand('undo')
        },
        reveal(before, target) {
            const diagram = edit.parse(before.text, catalog)
            const item = target.alias ? diagram.elements.get(target.alias) : relation(diagram, target)
            const visible = vscode.window.visibleTextEditors.find(e => e.document === document)
            if (!item || !visible) return
            const line = document.positionAt(before.start).line + item.line
            visible.selection = new vscode.Selection(line, 0, line, document.lineAt(line).text.length)
            visible.revealRange(visible.selection)
        },
        async edit(before, target) {
            const diagram = edit.parse(before.text, catalog)
            const item = target.alias ? diagram.elements.get(target.alias) : relation(diagram, target)
            if (!item) return unknown()
            const values = await askFields(item.fields, target.alias ?? `${target.from} to ${target.to}`)
            if (values) await apply(before, edit.setFields(before.text, catalog, item, values))
        },
        async connect(before, { from, to }) {
            const { elements, included } = edit.parse(before.text, catalog)
            if (!elements.has(from) || !elements.has(to)) return unknown()
            const values = await askFields({ label: 'Uses', ...(included.keys.has('C4/C4_Context') ? { techn: '' } : {}) }, `${from} to ${to}`)
            if (values) await apply(before, edit.addRelation(before.text, catalog, { from, to, ...values }))
        },
        move(before, { alias, parent }) {
            if (!edit.parse(before.text, catalog).elements.has(alias)) return unknown()
            return apply(before, edit.moveElement(before.text, catalog, alias, parent))
        },
        remove(before, target) {
            const diagram = edit.parse(before.text, catalog)
            if (target.alias) return diagram.elements.has(target.alias) ? apply(before, edit.removeElement(before.text, catalog, target.alias)) : unknown()
            const found = relation(diagram, target)
            return found ? apply(before, edit.removeLine(before.text, found.line)) : unknown()
        },
    }
    const unknown = () => vscode.window.showInformationMessage('This element is not declared in a form the visual editor can change: edit its text.')

    const subscriptions = [
        panel.webview.onDidReceiveMessage(async ({ type, ...target }) => {
            const before = block()
            if (!Object.hasOwn(actions, type) || (!before && type !== 'ready')) return
            try { await actions[type](before, target) } catch (e) { vscode.window.showErrorMessage(`Visual editor: ${e.message}`) }
        }),
        vscode.workspace.onDidChangeTextDocument(e => { if (e.document === document) later() }),
        vscode.workspace.onDidCloseTextDocument(d => { if (d === document) panel.dispose() }),
    ]
    panel.onDidDispose(() => { turn++; clearTimeout(timer); subscriptions.forEach(s => s.dispose()) })
}

module.exports = openVisualEditor
