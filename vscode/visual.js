// Visual editor: the image is the one PlantUML renders, every action edits the text of the document.
// The page (visual.html) gets the image and what the text says about it, and sends back what to change.
'use strict'
const vscode = require('vscode')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const core = require('./core.js')
const edit = require('./edit.js')
const lines = require('./lines.js')
const icon = require('./icons.js')
const templates = Object.entries(require('./snippets/architecture.json'))
const { run } = require('./cli.js')

const C4 = { title: 'C4', kinds: ['Person', 'System', 'SystemDb', 'SystemQueue', 'Container', 'ContainerDb', 'ContainerQueue', 'Component', 'ComponentDb', 'ComponentQueue',
    'Person_Ext', 'System_Ext', 'SystemDb_Ext', 'SystemQueue_Ext', 'Container_Ext', 'ContainerDb_Ext', 'ContainerQueue_Ext', 'Component_Ext', 'ComponentDb_Ext', 'ComponentQueue_Ext'],
    groups: ['Enterprise_Boundary', 'System_Boundary', 'Container_Boundary', 'Boundary', 'Deployment_Node'] }
const PALETTES = {
    DESCRIPTION: { title: 'Architecture', kinds: ['actor', 'rectangle', 'component', 'database', 'queue', 'cloud', 'node', 'storage', 'file', 'usecase', 'interface', 'person', 'artifact', 'card', 'stack', 'hexagon', 'process', 'collections', 'boundary', 'control', 'entity'],
        groups: ['package', 'rectangle', 'node', 'folder', 'frame', 'cloud', 'component', 'database'] },
    SEQUENCE: { title: 'Sequence', kinds: ['participant', 'actor', 'boundary', 'control', 'entity', 'database', 'collections', 'queue'], groups: [] },
    CLASS: { title: 'Class', kinds: ['class', 'interface', 'abstract', 'enum', 'entity', 'object', 'map', 'annotation', 'exception', 'record', 'struct'], groups: ['package'] },
    STATE: { title: 'State', kinds: ['state'], groups: ['state'] },
}
/** The arrows offered for each type, with their usual meaning. */
const ARROWS = {
    C4: { Rel: 'Arrow', BiRel: 'Both ways', Rel_Back: 'Backwards', Rel_D: 'Arrow, down', Rel_U: 'Arrow, up', Rel_L: 'Arrow, left', Rel_R: 'Arrow, right' },
    DESCRIPTION: { '-->': 'Arrow', '..>': 'Dashed arrow', '--': 'Line', '..': 'Dashed line', '<-->': 'Both ways', '->': 'Arrow, to the side', '==>': 'Thick arrow', '--|>': 'Is a kind of', '--*': 'Part of', '--o': 'Belongs to' },
    CLASS: { '-->': 'Association', '--|>': 'Extends', '..|>': 'Implements', '*--': 'Composed of', 'o--': 'Aggregates', '..>': 'Depends on', '--': 'Link',
        '||--||': 'One to one', '||--o{': 'One to zero or many', '||--|{': 'One to one or many', '}o--o{': 'Many to many', '}o--||': 'Zero or many to one', '|o--o{': 'Zero or one to many' },
    SEQUENCE: { '->': 'Call', '-->': 'Answer', '->>': 'Asynchronous', '-->>': 'Asynchronous answer', '->x': 'Lost message', '<->': 'Both ways' },
    STATE: { '-->': 'Arrow', '->': 'Arrow, to the side', '-up->': 'Arrow, up', '-[dashed]->': 'Dashed arrow' },
}
/** Type of a diagram without an image, from its first line. */
const STARTS = { mindmap: 'MINDMAP', wbs: 'WBS', gantt: 'GANTT', json: 'JSON', yaml: 'YAML', salt: 'SALT', nwdiag: 'NWDIAG', ebnf: 'EBNF', regex: 'REGEX', chen: 'CHEN_EER', board: 'BOARD', files: 'FILES' }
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
    let rank = Math.max(0, core.blocks(document.getText()).findIndex(b => at >= b.start && at <= b.end))
    let shown = rank // the diagram on the page: what is done there is never for another one
    /** `text` always has Unix line ends, `raw` is what the file holds. */
    const block = () => {
        const found = core.blocks(document.getText())[rank]
        return found && { start: found.start, raw: found.text, text: found.text.replace(/\r\n/g, '\n') }
    }

    const panel = vscode.window.createWebviewPanel('plantumlHelpers.visual', `Visual: ${path.basename(document.fileName)}`,
        { viewColumn: vscode.ViewColumn.Beside }, { enableScripts: true, enableFindWidget: true, retainContextWhenHidden: true, localResourceRoots: [] })
    const nonce = crypto.randomBytes(16).toString('hex')
    panel.webview.html = fs.readFileSync(path.join(__dirname, 'visual.html'), 'utf8').replaceAll('NONCE', nonce)

    let timer, turn = 0, type = 'DESCRIPTION', select, icons = new Map(), looking = 0
    const pictures = new Map()
    const render = (text) => run(document.fileName, text, 'svg', { ...process.env, ...plantumlEnv() })

    /** What the page needs to know about the text. */
    function describe(text) {
        if (lines.TYPES[type]) {
            const steps = lines.steps(text, type), labels = [...new Set(steps.filter(s => s.fields.duration).map(s => s.fields.label))]
            const who = [...text.matchAll(/^[ \t]*(?:robust|concise|binary|clock|analog)\b(?:.* as)? (\w+)/gm)].map(m => m[1])
            return { type, title: lines.TYPES[type].title, tree: !!lines.TYPES[type].tree, empty: !steps.length, steps: steps.map(({ line, end, opens, fields }) => ({ line, end, opens, fields })),
                choices: { ...(labels.length ? { after: labels } : {}), ...(who.length ? { who } : {}) },
                elements: {}, relations: [], palettes: [{ title: lines.TYPES[type].title, kinds: lines.kindsOf(type), groups: [] }].filter(p => p.kinds.length), style: text.includes(core.STYLE) }
        }
        const diagram = edit.parse(text, catalog), { elements, relations, included } = diagram
        const isC4 = included.keys.has('C4/C4_Context')
        const empty = !elements.size && !relations.length
        const fields = (kind) => {
            const macro = macroOf(kind, included)
            return macro ? edit.fieldsOf(macro) : ['label']
        }
        const isSequence = included.keys.has('C4/C4_Sequence')
        const cloud = icon.PROVIDERS.find(p => included.libs.has(p.lib))?.lib
        const plain = ({ label, ...others }) => ({ ...others, ...(label === undefined ? {} : { label: label.replace(edit.REGEX_ICON, '') }) })
        const palette = ({ title, kinds, groups }) => ({ title, kinds: kinds.map(kind => ({ kind, fields: fields(kind) })), groups: groups.map(kind => ({ kind, fields: fields(kind) })) })
        const known = Object.fromEntries([...elements.values()].map(({ alias, kind, line, fields, members, container, parent }) =>
            [alias, { kind, line, fields: type === 'CLASS' && members !== undefined ? { ...plain(fields), members } : plain(fields), container, parent, color: edit.colorOf(diagram, elements.get(alias)) }]))
        for (const alias of edit.implicit(diagram)) {
            const kind = IMPLICIT[type] ?? edit.bracketKind(diagram, alias)
            if (kind) known[alias] = { kind, fields: { label: alias, ...(type === 'CLASS' ? { members: '' } : {}) }, implicit: true, color: '' }
        }
        return {
            type, empty, isC4, elements: known,
            relations: relations.map(({ from, to, line, arrow, macro, fields }) => ({ from, to, line, fields, arrow: arrow ? edit.paint(arrow) : macro.name, color: edit.colorOf(diagram, { line, arrow, macro }), dashed: arrow && /^(DESCRIPTION|CLASS|SEQUENCE)$/.test(type) ? edit.isDashed(arrow, type === 'SEQUENCE') : undefined })),
            arrows: ARROWS[isC4 ? 'C4' : type] ?? {}, cloud,
            providers: type === 'DESCRIPTION' || (empty && PALETTES[type]) ? icon.PROVIDERS.map(({ lib, title }) => ({ lib, title })) : [],
            templates: empty && !isC4 ? templates.map(([title, { prefix, description }]) => ({ name: prefix[0], title, description })) : undefined,
            // Boundaries of C4 sequence diagrams have no braces
            palettes: (empty && !isC4 && PALETTES[type] ? [PALETTES.DESCRIPTION, C4, PALETTES.SEQUENCE, PALETTES.CLASS, PALETTES.STATE]
                : isC4 ? [isSequence ? { ...C4, groups: [] } : C4] : [...(included.libs.has('archimate') ? archimate() : []), PALETTES[type]]).filter(Boolean).map(palette),
            elk: /^[ \t]*!pragma[ \t]+layout[ \t]+elk\b/m.test(text), style: text.includes(core.STYLE), across: edit.isAcross(text),
        }
    }

    /** Kinds with a capital are macros: C4, ArchiMate. */
    const macroOf = (kind, included) => /^[A-Z]/.test(kind) ? catalog.find(kind, included, [...core.DEFAULT_LIBRARIES, 'archimate']) : undefined
    /** ArchiMate elements, one palette per layer. */
    function archimate() {
        const names = [...new Set((catalog.file('archimate/Archimate')?.m ?? []).filter(m => /^\$alias, \$label/.test(m[2])).map(m => m[0]))].filter(n => /^(?:Strategy|Business|Application|Technology|Physical|Motivation|Implementation)_/.test(n))
        return [...new Set(names.map(n => n.split('_')[0]))].map(layer => ({ title: layer, kinds: names.filter(n => n.startsWith(`${layer}_`)), groups: [] }))
    }

    async function refresh() {
        const mine = ++turn
        const current = block()
        if (!current) return panel.webview.postMessage({ error: 'This file has no @startuml ... @enduml diagram.' })
        panel.webview.postMessage({ busy: true })
        const result = await render(current.text)
        if (mine !== turn) return // a newer text is being rendered
        // Some types, such as ditaa, are always PNG
        const png = result?.image?.[0] === 0x89 && result.image[1] === 0x50
        const svg = png ? undefined : result?.image?.toString('utf8')
        const start = STARTS[current.text.match(/^\s*@start(\w+)/)?.[1]] ?? (/^\s*@startuml\b/.test(current.text) ? undefined : 'OTHER')
        // PlantUML draws a welcome page, an error or nothing for a diagram without content
        const drawn = svg && !svg.includes('Welcome to PlantUML') && /<text|<rect|<path|<ellipse|<polygon/.test(svg)
        type = svg?.match(/data-diagram-type="(\w+)"/)?.[1] ?? start ?? (drawn || !svg ? (Object.values(STARTS).includes(type) || type === 'OTHER' ? 'DESCRIPTION' : type) : 'DESCRIPTION')
        const model = describe(current.text)
        shown = rank
        if (png) return panel.webview.postMessage({ image: `data:image/png;base64,${result.image.toString('base64')}`, model })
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

    /** Declares an element that only arrows name, and gives an alias to one without, so that it can be changed: { text, alias } */
    function resolve(text, alias) {
        const diagram = edit.parse(text, catalog)
        const kind = edit.implicit(diagram).includes(alias) && (IMPLICIT[type] ?? edit.bracketKind(diagram, alias))
        return edit.named(kind ? edit.declare(text, catalog, alias, kind) : text, catalog, alias)
    }
    /** The same for several elements, without the unknown ones: { text, names } */
    function resolveAll(text, aliases) {
        const names = []
        for (const wanted of Array.isArray(aliases) ? aliases : []) {
            const found = resolve(text, wanted)
            if (elementOf(found.text, found.alias)) { text = found.text; names.push(found.alias) }
        }
        return { text, names }
    }
    const elementOf = (text, alias) => edit.parse(text, catalog).elements.get(alias)
    const relationOf = (text, { from, to, line }) => edit.parse(text, catalog).relations.find(r => r.line === line && r.from === from && r.to === to)
    const strings = (values) => Object.fromEntries(Object.entries(values ?? {}).filter(([k, v]) => /^(label|techn|type|descr|members|then|else|duration|after|date|time|who|state|note|address|value|code|from|to)$/.test(k) && typeof v === 'string'))

    const actions = {
        ready: refresh,
        undo: () => inText('undo'),
        redo: () => inText('redo'),
        command: (_before, { name }) => Object.hasOwn(COMMANDS, name) && inText(`plantumlHelpers.${COMMANDS[name]}`),
        across: (before) => apply(before, edit.toggleAcross(before.text)),
        search: (_before, { query, lib }) => offer({ query, lib }, { icons: catalog.searchIcons(String(query), { only: lib || undefined, libraries: libraries(document), limit: 60 }) }),
        browse: (_before, { lib, category }) => icon.PROVIDERS.some(p => p.lib === lib) && offer({ query: '', lib, category }, icon.browse(catalog, lib, category)),
        template(before, { name }) {
            const found = templates.find(([, t]) => t.prefix[0] === name)
            return found && apply(before, core.expand(found[1].body.join('\n')).replace(/\n\n(@end\w+)$/, '\n$1'))
        },
        text(before, { alias, link, step, line }) {
            const item = step !== undefined ? { line: step } : alias ? elementOf(before.text, alias) ?? edit.parse(before.text, catalog).relations.find(r => r.from === alias || r.to === alias)
                : link ? relationOf(before.text, link) : { line: Math.max(0, line - 1) }
            return item && show(before, item.line, true)
        },
        reveal(before, { alias, link, step }) {
            const item = step !== undefined ? { line: step } : alias ? elementOf(before.text, alias) : relationOf(before.text, link)
            return item && show(before, item.line)
        },
        async add(before, { kind, icon: id, group, values, parent, from, arrow, link }) {
            const picked = id ? icons.get(id) : undefined
            const { included, elements } = edit.parse(before.text, catalog)
            const { palettes } = describe(before.text)
            const known = palettes.some(p => [...p.kinds, ...p.groups].some(k => k.kind === kind))
            if (id ? !picked || (kind && !known) : !known) return
            const { label = '', techn = '', ...others } = strings(values)
            if (!label.trim() || (parent && !elements.get(parent)?.container)) return
            let text = before.text
            if (from) ({ text, alias: from } = resolve(text, from))
            const alias = edit.aliasFor(label, new Set([...elements.keys(), ...edit.implicit(edit.parse(before.text, catalog))]))
            const macro = macroOf(kind ?? '', included)
            let after = edit.addElement(text, catalog, { macro: id ? undefined : macro, icon: picked, kind, shape: kind, group: group && !id, alias, label, techn, parent, libraries: libraries(document) })
            const item = elementOf(after, alias)
            if (item && Object.values(others).some(Boolean)) after = edit.setFields(after, catalog, item, others)
            if (from) after = edit.addRelation(after, catalog, { from, to: alias, arrow: arrowOf(before.text, arrow), label: typeof link === 'string' ? link : '' })
            await apply(before, after, { alias })
        },
        async set(before, { alias, values, kind, parent }) {
            const known = describe(before.text).elements[alias], same = known && !kind && parent === undefined && Object.entries(strings(values)).every(([k, v]) => (known.fields[k] ?? '') === v)
            if (same) return
            let after
            ({ text: after, alias } = resolve(before.text, alias))
            if (!elementOf(after, alias)) return unknown()
            const item = elementOf(after, alias), typed = strings(values), sign = item.fields.label?.match(edit.REGEX_ICON)?.[0]
            if (sign && typed.label !== undefined) typed.label = sign + typed.label // the form shows the label without its icon
            after = edit.setFields(after, catalog, item, typed)
            const { palettes } = describe(before.text)
            if (kind && palettes.some(p => [...p.kinds, ...p.groups].some(k => k.kind === kind))) after = edit.setKind(after, catalog, elementOf(after, alias), kind, libraries(document))
            if (parent !== undefined) after = edit.moveElement(after, catalog, alias, parent || undefined) ?? after
            await apply(before, after, { alias })
        },
        move(before, { aliases, parent }) {
            const { text, names } = resolveAll(before.text, aliases)
            const after = edit.moveAll(text, catalog, names, parent)
            return names.length ? after !== text && apply(before, after, { alias: names[0] }) : unknown()
        },
        group(before, { aliases, kind, values }) {
            const { text, names } = resolveAll(before.text, aliases), { label = '' } = strings(values)
            if (!names.length) return unknown()
            if (!label.trim() || !describe(before.text).palettes.some(p => p.groups.some(k => k.kind === kind))) return
            const { included, elements } = edit.parse(text, catalog)
            const alias = edit.aliasFor(label, new Set([...elements.keys(), ...edit.implicit(edit.parse(text, catalog))]))
            return apply(before, edit.wrap(text, catalog, names, { macro: macroOf(kind, included), shape: kind, group: true, alias, label, libraries: libraries(document) }), { alias })
        },
        ungroup: (before, { alias }) => apply(before, edit.ungroup(before.text, catalog, alias)),
        color(before, { aliases, link, color }) {
            if (color !== '' && !/^#[0-9a-f]{6}$/i.test(color)) return
            if (link) {
                const item = relationOf(before.text, link)
                return item ? apply(before, edit.setColor(before.text, catalog, item, color), { link }) : unknown()
            }
            const { text, names } = resolveAll(before.text, aliases)
            return names.length ? apply(before, names.reduce((t, alias) => edit.setColor(t, catalog, elementOf(t, alias), color), text), names.length === 1 ? { alias: names[0] } : undefined) : unknown()
        },
        duplicate(before, { alias }) {
            const { text, alias: known } = resolve(before.text, alias)
            if (!elementOf(text, known) || elementOf(text, known).container) return unknown()
            const copy = edit.duplicate(text, catalog, known)
            return apply(before, copy.text, { alias: copy.alias })
        },
        icon(before, { alias, icon: id }) {
            const { text, alias: known } = resolve(before.text, alias), item = elementOf(text, known), picked = icons.get(id)
            return item && picked ? apply(before, edit.setIcon(text, catalog, item, picked, libraries(document)), { alias: known }) : unknown()
        },
        // Diagrams made of lines: `step` is the line
        step(before, { step, values, change, target }) {
            if (!lines.steps(before.text, type).some(s => s.line === step)) return
            if (change === 'remove') return apply(before, lines.removeStep(before.text, type, step))
            const moved = change === 'up' || change === 'down' ? lines.shiftStep(before.text, type, step, change === 'up' ? -1 : 1) : change === 'move' ? lines.moveStep(before.text, type, step, target)
                : { text: lines.setStep(before.text, type, step, strings(values)), line: step }
            return moved && apply(before, moved.text, { step: moved.line })
        },
        addStep(before, { kind, values, step }) {
            if (!lines.TYPES[type]?.kinds.some(k => k.name === kind)) return
            const added = lines.addStep(before.text, type, kind, strings(values), step)
            return apply(before, added.text, { step: added.line })
        },
        connect(before, { from, to, values, after, arrow }) {
            const diagram = edit.parse(before.text, catalog), names = [...diagram.elements.keys(), ...edit.implicit(diagram)]
            if (!names.includes(from) || !names.includes(to)) return unknown()
            const start = resolve(before.text, from), end = resolve(start.text, to === from ? start.alias : to)
            // Declarations added above move the place asked for
            if (after !== undefined) after += end.text.split('\n').length - before.text.split('\n').length
            return apply(before, edit.addRelation(end.text, catalog, { from: start.alias, to: end.alias, after, arrow: arrowOf(before.text, arrow), ...strings(values) }))
        },
        link(before, { link, values, change, arrow }) {
            const item = relationOf(before.text, link)
            if (!item) return unknown()
            if (change === 'reverse') return apply(before, edit.reverse(before.text, catalog, item), { link: { from: item.to, to: item.from, line: item.line } })
            if (change === 'dashed') return !item.arrow ? undefined : apply(before, edit.toggleDashed(before.text, catalog, item, type === 'SEQUENCE'), { link })
            if (change === 'up' || change === 'down') {
                const moved = edit.shift(before.text, catalog, item, change === 'up' ? -1 : 1)
                return moved && apply(before, moved.text, { link: { ...link, line: moved.line } })
            }
            const text = edit.setFields(before.text, catalog, item, strings(values))
            return apply(before, arrow && arrowOf(before.text, arrow) === arrow ? edit.setArrow(text, catalog, relationOf(text, link), arrow) : text, { link })
        },
        remove(before, { aliases, link }) {
            if (link) return relationOf(before.text, link) ? apply(before, edit.removeLine(before.text, link.line)) : unknown()
            const { text, names } = resolveAll(before.text, aliases)
            return names.length ? apply(before, names.reduce((t, alias) => elementOf(t, alias) ? edit.removeElement(t, catalog, alias) : t, text)) : unknown()
        },
    }
    /** An arrow of the list, or the usual one. */
    function arrowOf(text, wanted) {
        const offered = Object.keys(describe(text).arrows ?? {})
        return offered.includes(wanted) ? wanted : offered[0]
    }
    /** Sends the icons, then their pictures as PlantUML draws them. */
    async function offer(asked, { icons: found, groups = [], shapes = [], categories = [] }) {
        const mine = ++looking, entry = (i) => ({ id: icon.idOf(i), name: icon.labelOf(i), lib: i.lib, title: i.name, picture: pictures.get(icon.idOf(i)) })
        icons = new Map([...found, ...groups].map(i => [icon.idOf(i), i]))
        panel.webview.postMessage({ asked, icons: found.map(entry), groups: groups.map(entry), shapes, categories })
        const missing = found.filter(i => !pictures.has(icon.idOf(i)))
        const draw = async () => {
            for (let i = 0; i < missing.length && mine === looking; i += 40) {
                const drawn = await icon.pictures(catalog, missing.slice(i, i + 40), async (text) => (await render(text))?.image?.toString('utf8'))
                for (const [id, picture] of drawn) pictures.set(id, picture)
                if (mine === looking) panel.webview.postMessage({ pictures: Object.fromEntries(drawn) })
            }
        }
        draw().catch(() => {}) // without pictures, the names are enough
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
            if (!Object.hasOwn(actions, action) || (action !== 'ready' && (!before || shown !== rank))) return
            try { await actions[action](before, target) } catch (e) { vscode.window.showErrorMessage(`Visual editor: ${e.message}`) }
        })),
        vscode.workspace.onDidChangeTextDocument(e => { if (e.document === document) later() }),
        vscode.workspace.onDidCloseTextDocument(d => { if (d === document) panel.dispose() }),
    ]
    panel.onDidDispose(() => { turn++; clearTimeout(timer); subscriptions.forEach(s => s.dispose()) })
    return {
        /** Goes to another diagram of the file. */
        show(next) {
            if (next === rank) return
            rank = next
            select = undefined
            type = 'DESCRIPTION'
            panel.webview.postMessage({ other: true })
            refresh()
        },
    }
}

module.exports = openVisualEditor
