// Visual editor: the image is the one PlantUML renders, every action edits the text of the document.
// The page (visual.html) gets the image and what the text says about it, and sends back what to change.
'use strict'
const vscode = require('vscode')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const core = require('./core.js')
const edit = require('./edit.js')
const { run } = require('./cli.js')

const C4 = { title: 'C4', kinds: ['Person', 'Person_Ext', 'System', 'System_Ext', 'SystemDb', 'Container', 'ContainerDb', 'ContainerQueue', 'Container_Ext',
    'Component', 'ComponentDb'], groups: ['System_Boundary', 'Container_Boundary', 'Boundary', 'Deployment_Node'] }
const PALETTES = {
    DESCRIPTION: { title: 'Architecture', kinds: ['actor', 'rectangle', 'component', 'database', 'queue', 'cloud', 'node', 'storage', 'file', 'usecase', 'interface', 'person'],
        groups: ['package', 'rectangle', 'node', 'folder', 'frame', 'cloud'] },
    SEQUENCE: { title: 'Sequence', kinds: ['participant', 'actor', 'boundary', 'control', 'entity', 'database', 'collections', 'queue'], groups: [] },
    CLASS: { title: 'Class', kinds: ['class', 'interface', 'abstract', 'enum', 'entity'], groups: ['package'] },
    STATE: { title: 'State', kinds: ['state'], groups: ['state'] },
}
/** What an arrow declares when it names an unknown element. */
const IMPLICIT = { SEQUENCE: 'participant', CLASS: 'class', STATE: 'state' }
/** Commands of the extension that work on the diagram under the cursor. */
const COMMANDS = { elk: 'toggleElk', style: 'toggleStyle', tidy: 'cleanLayout', png: 'exportPng' }

function openVisualEditor({ catalog, libraries, plantumlEnv }) {
    const editor = vscode.window.activeTextEditor
    if (editor?.document.languageId !== 'plantuml') return vscode.window.showWarningMessage('Open a PlantUML file first.')
    const { document } = editor
    // The diagram the cursor is in, followed by its rank when the text moves
    const at = document.offsetAt(editor.selection.active)
    const rank = Math.max(0, core.blocks(document.getText()).findIndex(b => at >= b.start && at <= b.end))
    /** `text` always has Unix line ends, `raw` is what the file holds. */
    const block = () => {
        const found = core.blocks(document.getText())[rank]
        return found && { start: found.start, raw: found.text, text: found.text.replace(/\r\n/g, '\n') }
    }

    const panel = vscode.window.createWebviewPanel('plantumlHelpers.visual', `Visual: ${path.basename(document.fileName)}`,
        { viewColumn: vscode.ViewColumn.Beside }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] })
    const nonce = crypto.randomBytes(16).toString('hex')
    panel.webview.html = fs.readFileSync(path.join(__dirname, 'visual.html'), 'utf8').replaceAll('NONCE', nonce)

    let timer, turn = 0, type = 'DESCRIPTION', select, icons = new Map()

    /** What the page needs to know about the text. */
    function describe(text) {
        const diagram = edit.parse(text, catalog), { elements, relations, included } = diagram
        const isC4 = included.keys.has('C4/C4_Context')
        const empty = !elements.size && !relations.length
        const fields = (kind) => {
            const macro = C4.kinds.includes(kind) || C4.groups.includes(kind) ? catalog.find(kind, included) : undefined
            return macro ? edit.fieldsOf(macro) : ['label']
        }
        const palette = ({ title, kinds, groups }) => ({ title, kinds: kinds.map(kind => ({ kind, fields: fields(kind) })), groups: groups.map(kind => ({ kind, fields: fields(kind) })) })
        const known = Object.fromEntries([...elements.values()].map(({ alias, kind, line, fields, members, container, parent }) =>
            [alias, { kind, line, fields: type === 'CLASS' && members !== undefined ? { ...fields, members } : fields, container, parent }]))
        if (IMPLICIT[type]) for (const alias of edit.implicit(diagram)) known[alias] = { kind: IMPLICIT[type], fields: { label: alias, ...(type === 'CLASS' ? { members: '' } : {}) }, implicit: true }
        return {
            type, empty, isC4, elements: known,
            relations: relations.map(({ from, to, line, arrow, fields }) => ({ from, to, line, fields, dashed: arrow && /^(DESCRIPTION|CLASS|SEQUENCE)$/.test(type) ? edit.isDashed(arrow, type === 'SEQUENCE') : undefined })),
            palettes: (empty && !isC4 && PALETTES[type] ? [PALETTES.DESCRIPTION, C4, PALETTES.SEQUENCE, PALETTES.CLASS, PALETTES.STATE] : [isC4 ? C4 : PALETTES[type]]).filter(Boolean).map(palette),
            elk: /^[ \t]*!pragma[ \t]+layout[ \t]+elk\b/m.test(text), style: text.includes(core.STYLE), across: edit.isAcross(text),
        }
    }

    async function refresh() {
        const mine = ++turn
        const current = block()
        if (!current) return panel.webview.postMessage({ error: 'This file has no @startuml ... @enduml diagram.' })
        panel.webview.postMessage({ busy: true })
        const result = await run(document.fileName, current.text, 'svg', { ...process.env, ...plantumlEnv() })
        if (mine !== turn) return // a newer text is being rendered
        const svg = result?.image?.toString('utf8')
        // PlantUML draws a welcome page, an error or nothing for a diagram without content
        const drawn = svg && !svg.includes('Welcome to PlantUML') && /<text|<rect|<path|<ellipse|<polygon/.test(svg)
        type = svg?.match(/data-diagram-type="(\w+)"/)?.[1] ?? (drawn || !svg ? type : 'DESCRIPTION')
        const model = describe(current.text)
        if (model.empty && !drawn) return panel.webview.postMessage({ model })
        panel.webview.postMessage(svg ? { svg, model, select }
            : { model, line: Number(result?.error?.match(/\bline (\d+)|^ERROR (\d+)/)?.slice(1).find(Boolean)) || undefined, error: result?.error ?? 'No PlantUML found. Install Java, or set "plantuml.server" and "plantuml.render": "PlantUMLServer".' })
        if (svg) select = undefined
    }
    const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 250) }

    /** Replaces the changed lines only, so that the undo history and the cursor stay useful. `then` is selected in the next image. */
    async function apply(before, after, then) {
        if (after === null || after === before.text) return
        if (block()?.raw !== before.raw) return vscode.window.showWarningMessage('The diagram changed meanwhile: please try again.')
        const { from, to, text } = core.change(before.raw, before.raw.includes('\r\n') ? after.replace(/\n/g, '\r\n') : after)
        const change = new vscode.WorkspaceEdit()
        change.replace(document.uri, new vscode.Range(document.positionAt(before.start + from), document.positionAt(before.start + to)), text)
        select = then
        await vscode.workspace.applyEdit(change)
    }

    /** Runs a command that needs the text editor, then comes back here. */
    async function inText(command, back = true) {
        const visible = vscode.window.visibleTextEditors?.find(e => e.document === document)
        const shown = await vscode.window.showTextDocument(document, { viewColumn: visible?.viewColumn ?? editor.viewColumn })
        const { start, raw } = block() ?? { start: 0, raw: '' }
        const cursor = shown && document.offsetAt(shown.selection.active)
        if (shown && (cursor < start || cursor > start + raw.length)) shown.selection = new vscode.Selection(document.positionAt(start), document.positionAt(start))
        await vscode.commands.executeCommand(command)
        if (back) panel.reveal()
    }

    /** Declares an element that only arrows name, so that it can be changed. */
    const declared = (text, alias) => IMPLICIT[type] && edit.implicit(edit.parse(text, catalog)).includes(alias) ? edit.declare(text, catalog, alias, IMPLICIT[type]) : text
    const elementOf = (text, alias) => edit.parse(text, catalog).elements.get(alias)
    const relationOf = (text, { from, to, line }) => edit.parse(text, catalog).relations.find(r => r.line === line && r.from === from && r.to === to)
    const strings = (values) => Object.fromEntries(Object.entries(values ?? {}).filter(([k, v]) => /^(label|techn|type|descr|members)$/.test(k) && typeof v === 'string'))

    const actions = {
        ready: refresh,
        undo: () => inText('undo'),
        redo: () => inText('redo'),
        command: (_before, { name }) => Object.hasOwn(COMMANDS, name) && inText(`plantumlHelpers.${COMMANDS[name]}`),
        across: (before) => apply(before, edit.toggleAcross(before.text)),
        search(_before, { query }) {
            const found = catalog.searchIcons(String(query), { libraries: libraries(document), limit: 60 })
            icons = new Map(found.map(i => [`${i.key} ${i.name}`, i]))
            panel.webview.postMessage({ icons: [...icons].map(([id, { name, lib }]) => ({ id, name, lib })), query })
        },
        text(before, { alias, link, line }) {
            const item = alias ? elementOf(before.text, alias) ?? edit.parse(before.text, catalog).relations.find(r => r.from === alias || r.to === alias)
                : link ? relationOf(before.text, link) : { line: Math.max(0, line - 1) }
            return item && show(before, item.line, true)
        },
        reveal(before, { alias, link }) {
            const item = alias ? elementOf(before.text, alias) : relationOf(before.text, link)
            return item && show(before, item.line)
        },
        async add(before, { kind, icon, group, values, parent, from }) {
            const picked = icon ? icons.get(icon) : undefined
            const { included, elements } = edit.parse(before.text, catalog)
            const { palettes } = describe(before.text)
            if (icon ? !picked : !palettes.some(p => [...p.kinds, ...p.groups].some(k => k.kind === kind))) return
            const { label = '', techn = '', ...others } = strings(values)
            if (!label.trim() || (parent && !elements.get(parent)?.container)) return
            const alias = edit.aliasFor(label, new Set([...elements.keys(), ...edit.implicit(edit.parse(before.text, catalog))]))
            const macro = [...C4.kinds, ...C4.groups].includes(kind) ? catalog.find(kind, included) : undefined
            let after = edit.addElement(before.text, catalog, { macro, icon: picked, shape: kind, group, alias, label, techn, parent, libraries: libraries(document) })
            const item = elementOf(after, alias)
            if (item && Object.values(others).some(Boolean)) after = edit.setFields(after, catalog, item, others)
            if (from) after = edit.addRelation(after, catalog, { from, to: alias, arrow: type === 'SEQUENCE' ? '->' : undefined })
            await apply(before, after, { alias })
        },
        async set(before, { alias, values, kind, parent }) {
            let after = declared(before.text, alias)
            if (!elementOf(after, alias)) return unknown()
            after = edit.setFields(after, catalog, elementOf(after, alias), strings(values))
            const { palettes } = describe(before.text)
            if (kind && palettes.some(p => [...p.kinds, ...p.groups].some(k => k.kind === kind))) after = edit.setKind(after, catalog, elementOf(after, alias), kind, libraries(document))
            if (parent !== undefined) after = edit.moveElement(after, catalog, alias, parent || undefined) ?? after
            await apply(before, after, { alias })
        },
        move: (before, { alias, parent }) => elementOf(before.text, alias) ? apply(before, edit.moveElement(before.text, catalog, alias, parent), { alias }) : unknown(),
        duplicate(before, { alias }) {
            if (!elementOf(before.text, alias) || elementOf(before.text, alias).container) return unknown()
            const copy = edit.duplicate(before.text, catalog, alias)
            return apply(before, copy.text, { alias: copy.alias })
        },
        connect(before, { from, to, values, after }) {
            const diagram = edit.parse(before.text, catalog), names = [...diagram.elements.keys(), ...edit.implicit(diagram)]
            if (!names.includes(from) || !names.includes(to)) return unknown()
            return apply(before, edit.addRelation(before.text, catalog, { from, to, after, arrow: type === 'SEQUENCE' ? '->' : undefined, ...strings(values) }))
        },
        link(before, { link, values, change }) {
            const item = relationOf(before.text, link)
            if (!item) return unknown()
            if (change === 'reverse') return apply(before, edit.reverse(before.text, catalog, item), { link: { from: item.to, to: item.from, line: item.line } })
            if (change === 'dashed') return !item.arrow ? undefined : apply(before, edit.toggleDashed(before.text, catalog, item, type === 'SEQUENCE'), { link })
            if (change === 'up' || change === 'down') {
                const moved = edit.shift(before.text, catalog, item, change === 'up' ? -1 : 1)
                return moved && apply(before, moved.text, { link: { ...link, line: moved.line } })
            }
            return apply(before, edit.setFields(before.text, catalog, item, strings(values)), { link })
        },
        remove(before, { alias, link }) {
            if (link) return relationOf(before.text, link) ? apply(before, edit.removeLine(before.text, link.line)) : unknown()
            const text = declared(before.text, alias)
            return elementOf(text, alias) ? apply(before, edit.removeElement(text, catalog, alias)) : unknown()
        },
    }
    const unknown = () => vscode.window.showInformationMessage('This element is not declared in a form the visual editor can change: edit its text.')

    /** Shows a line of the diagram in the text, if the text is visible or if asked to. */
    async function show(before, number, open) {
        const visible = vscode.window.visibleTextEditors.find(e => e.document === document) ?? (open && await vscode.window.showTextDocument(document, { viewColumn: editor.viewColumn }))
        if (!visible) return
        const line = Math.min(document.positionAt(before.start).line + number, document.lineCount - 1)
        visible.selection = new vscode.Selection(line, 0, line, document.lineAt(line).text.length)
        visible.revealRange(visible.selection)
        if (open) await vscode.window.showTextDocument(document, { viewColumn: visible.viewColumn, selection: visible.selection })
    }

    let queue = Promise.resolve()
    const subscriptions = [
        // One action at a time: each starts from the text the previous one left
        panel.webview.onDidReceiveMessage(({ type: action, ...target }) => queue = queue.then(async () => {
            const before = block()
            if (!Object.hasOwn(actions, action) || (!before && action !== 'ready')) return
            try { await actions[action](before, target) } catch (e) { vscode.window.showErrorMessage(`Visual editor: ${e.message}`) }
        })),
        vscode.workspace.onDidChangeTextDocument(e => { if (e.document === document) later() }),
        vscode.workspace.onDidCloseTextDocument(d => { if (d === document) panel.dispose() }),
    ]
    panel.onDidDispose(() => { turn++; clearTimeout(timer); subscriptions.forEach(s => s.dispose()) })
}

module.exports = openVisualEditor
