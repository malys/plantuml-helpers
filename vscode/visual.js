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
const assist = require('./assist.js')
const templates = Object.entries(require('./snippets/architecture.json'))
const { run } = require('./cli.js')
const { runWith, withSource } = require('./render.js')
const { wordsOf, translator } = require('./words.js')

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
const COMMANDS = { elk: 'toggleElk', style: 'toggleStyle', tidy: 'cleanLayout' }
/** Those that ask questions or write elsewhere: the page does not wait for them. */
const EXPORTS = { png: 'exportPng', link: 'copyLink', open: 'openFromOutline', send: 'sendToOutline', import: 'newFromFiles' }
/** Actions that do not change the diagram on the page. */
const FREE = ['ready', 'go', 'more', 'brand', 'present', 'save']
/** The types that one line of text can draw, and those with colours of their own to replace. */
const QUICK = /^(?:DESCRIPTION|SEQUENCE|CLASS|STATE)$/, BRANDED = /^[ \t]*@start(?:uml|mindmap|wbs|gantt)\b/

const titleOf = ({ text }, i, name) => `${i + 1}. ${(text.match(/^[ \t]*@start\w+[ \t]+(\S.*)/)?.[1] ?? text.match(/^[ \t]*title[ \t]+(\S.*)/m)?.[1] ?? name).trim().slice(0, 40)}`
/** The visual editors that are open, by document. */
const opened = new Map()

/**
 * Opens the visual editor of the active document, or shows it again.
 * `engine`, if any: { folder, draws(text) }, the PlantUML that runs in the page and the diagrams it can draw. The others use run().
 * `outline`: whether the host is VS Code, with its commands for Outline.
 * `language`: the one of the words, such as `fr`.
 * `brand`: { get(), set(value) } keeps the colours, font and logo of the user. `present(on)`, if any, gives the page the whole screen.
 */
function openVisualEditor({ catalog, libraries, plantumlEnv, engine, themes = [], outline = false, brand: kept = { get() {}, set() {} }, present, language }) {
    const tr = translator(language)
    const editor = vscode.window.activeTextEditor
    if (editor?.document.languageId !== 'plantuml') return vscode.window.showWarningMessage(tr('Open a PlantUML file first.'))
    const { document } = editor
    if (opened.has(document)) {
        opened.get(document).reveal()
        return opened.get(document)
    }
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
        { viewColumn: vscode.ViewColumn.Beside }, { enableScripts: true, enableFindWidget: true, retainContextWhenHidden: true, localResourceRoots: engine ? [vscode.Uri.file(engine.folder)] : [] })
    const nonce = crypto.randomBytes(16).toString('hex')
    const html = fs.readFileSync(path.join(__dirname, 'visual.html'), 'utf8')
    panel.webview.html = (engine ? withEngine(html, panel.webview, engine.folder) : html).replace('const WORDS = {}', () => `const WORDS = ${JSON.stringify(wordsOf(language))}`).replaceAll('NONCE', nonce)

    let timer, turn = 0, type = 'DESCRIPTION', select, icons = new Map(), looking = 0
    const pictures = new Map()
    /** A new diagram gets the look of the user, if there is one. */
    const brandNow = () => core.readBrand(kept.get()), dress = (text) => brandNow() ? core.setBrand(text, brandNow()) : text
    let proposal // the cleaner diagram that the page shows next to the present one
    // What the page is drawing. It says when its script has started
    const jobs = new Map()
    let started, lastJob = 0
    const ready = new Promise(resolve => { started = resolve })
    const ask = (job) => new Promise((resolve, reject) => {
        const id = ++lastJob, done = ({ image, error }) => {
            clearTimeout(late)
            jobs.delete(id)
            error === undefined ? resolve(image) : reject(new Error(error))
        }
        const late = setTimeout(done, 60000, { error: tr('the diagram took more than a minute') })
        jobs.set(id, done)
        ready.then(() => panel.webview.postMessage({ draw: { id, ...job } }))
    })
    const inPage = runWith({ serverOf: () => '', draw: (text, elk) => ask({ text, elk }) })
    const render = (text, stale) => (engine?.draws(text) ? inPage : run)(document.fileName, text, 'svg', { ...process.env, ...plantumlEnv() }, stale)

    /** Tells the page which diagrams the file has, and which one is shown. */
    let told
    function tell() {
        const all = core.blocks(document.getText())
        const file = { titles: all.map((b, i) => titleOf(b, i, tr('Diagram'))), rank, theme: all[rank] ? core.themeOf(all[rank].text) : '', themes, outline, brand: brandNow() }
        if (told === (told = JSON.stringify(file))) return
        panel.webview.postMessage({ file })
    }
    /** Shows another diagram of the file. */
    function show(next) {
        if (next === rank) return
        rank = next
        select = undefined
        type = 'DESCRIPTION'
        panel.webview.postMessage({ other: true })
        return refresh()
    }
    /** Shows the diagram the cursor is in. Outside of them, the last one stays. */
    function follow(at) {
        const all = core.blocks(document.getText()), inside = at === undefined ? -1 : all.findLastIndex(b => at >= b.start && at <= b.end)
        show(inside >= 0 ? inside : Math.max(0, Math.min(rank, all.length - 1)))
        tell()
    }
    const visibleEditor = () => vscode.window.visibleTextEditors?.find(e => e.document === document)
    async function goTo(next) {
        const found = core.blocks(document.getText())[next], visible = visibleEditor()
        if (!found) return
        if (visible) {
            const start = document.positionAt(found.start)
            visible.selection = new vscode.Selection(start, start)
            visible.revealRange(new vscode.Range(start, start))
        }
        await show(next)
        tell()
    }

    /** What the page needs to know about the text. */
    function describe(text) {
        if (lines.TYPES[type]) {
            const steps = lines.steps(text, type), labels = [...new Set(steps.filter(s => s.fields.duration).map(s => s.fields.label))]
            const who = [...text.matchAll(/^[ \t]*(?:robust|concise|binary|clock|analog)\b(?:.* as)? (\w+)/gm)].map(m => m[1])
            return { type, title: core.titleOf(text), tree: !!lines.TYPES[type].tree, empty: !steps.length, steps: steps.map(({ line, end, opens, fields }) => ({ line, end, opens, fields })),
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
            type, empty, isC4, title: core.titleOf(text), quick: QUICK.test(type), groups: assist.groupsOf(diagram).length, elements: known,
            relations: relations.map(({ from, to, line, arrow, macro, fields }) => ({ from, to, line, fields, arrow: arrow ? edit.paint(arrow) : macro.name, color: edit.colorOf(diagram, { line, arrow, macro }), dashed: arrow && /^(DESCRIPTION|CLASS|SEQUENCE)$/.test(type) ? edit.isDashed(arrow, type === 'SEQUENCE') : undefined })),
            arrows: ARROWS[isC4 ? 'C4' : type] ?? {}, cloud,
            providers: type === 'DESCRIPTION' || (empty && PALETTES[type]) ? [...icon.PROVIDERS, icon.APPS, icon.ONLINE].map(({ lib, title }) => ({ lib, title })) : [],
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

    const dressed = (text) => BRANDED.test(text) ? dress(text) : text

    async function refresh() {
        const mine = ++turn
        tell()
        const current = block()
        if (!current) return panel.webview.postMessage({ error: tr('This file has no @startuml ... @enduml diagram.') })
        panel.webview.postMessage({ busy: true })
        const result = await render(current.text, () => mine !== turn)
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
        if (block()?.raw !== before.raw) return vscode.window.showWarningMessage(tr('The diagram changed meanwhile: please try again.'))
        const { from, to, text } = core.change(before.raw, before.raw.includes('\r\n') ? after.replace(/\n/g, '\r\n') : after)
        select = then
        await write(before.start + from, before.start + to, text)
    }
    async function write(from, to, text) {
        const change = new vscode.WorkspaceEdit()
        change.replace(document.uri, new vscode.Range(document.positionAt(from), document.positionAt(to)), text)
        await vscode.workspace.applyEdit(change)
    }

    /** Runs a command that needs the text editor, then comes back here. */
    async function inText(command, back = true) {
        const visible = visibleEditor()
        const shown = await vscode.window.showTextDocument(document, { viewColumn: visible?.viewColumn ?? editor.viewColumn })
        const { start, raw } = block() ?? { start: 0, raw: '' }
        const cursor = shown && document.offsetAt(shown.selection.active)
        if (shown && (cursor < start || cursor > start + raw.length)) shown.selection = new vscode.Selection(document.positionAt(start), document.positionAt(start))
        const done = vscode.commands.executeCommand(command)
        if (!back) return
        await done
        panel.reveal()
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
    /** What assist.js needs to know. */
    const context = () => ({ type, resolve, libraries: libraries(document) })
    const elementOf = (text, alias) => edit.parse(text, catalog).elements.get(alias)
    const relationOf = (text, { from, to, line }) => edit.parse(text, catalog).relations.find(r => r.line === line && r.from === from && r.to === to)
    const strings = (values) => Object.fromEntries(Object.entries(values ?? {}).filter(([k, v]) => /^(label|techn|type|descr|members|then|else|duration|after|date|time|who|state|note|address|value|code|from|to)$/.test(k) && typeof v === 'string'))

    const actions = {
        ready() { told = undefined; return refresh() },
        go: (_before, { rank: next }) => goTo(next),
        async more() {
            const text = document.getText()
            await write(text.length, text.length, `${/[^\n]$/.test(text) ? '\n' : ''}\n${dress('@startuml\n\n@enduml')}\n`)
            await goTo(core.blocks(document.getText()).length - 1)
        },
        theme: (before, { name }) => (name === '' || themes.includes(name)) && apply(before, core.setTheme(before.text, name)),
        save: () => document.save(),
        undo: () => inText('undo'),
        redo: () => inText('redo'),
        command: (_before, { name }) => Object.hasOwn(COMMANDS, name) ? inText(`plantumlHelpers.${COMMANDS[name]}`)
            : Object.hasOwn(EXPORTS, name) && (outline || /^(?:png|import)$/.test(name)) && inText(`plantumlHelpers.${EXPORTS[name]}`, false),
        across: (before) => apply(before, edit.toggleAcross(before.text)),
        search: (_before, { query, lib }) => [icon.APPS, icon.ONLINE].some(p => p.lib === lib) ? online(String(query), lib) : offer({ query, lib }, { icons: catalog.searchIcons(String(query), { only: lib || undefined, libraries: libraries(document), limit: 60 }) }),
        browse: (_before, { lib, category }) => icon.PROVIDERS.some(p => p.lib === lib) && offer({ query: '', lib, category }, icon.browse(catalog, lib, category)),
        template(before, { name }) {
            const found = templates.find(([, t]) => t.prefix[0] === name)
            return found && apply(before, dressed(core.expand(found[1].body.join('\n')).replace(/\n\n(@end\w+)$/, '\n$1')))
        },
        quick(before, { text, parent }) {
            if (typeof text !== 'string' || !text.trim() || !QUICK.test(type)) return
            const fresh = describe(before.text).empty && !core.themeOf(before.text) && !core.hasBrand(before.text) && !before.text.includes(core.STYLE)
            const after = assist.quick(fresh ? (brandNow() ? dress(before.text) : core.toggleStyle(before.text)) : before.text, catalog, text, { ...context(), parent })
            return after.alias && apply(before, after.text, { alias: after.alias })
        },
        icons(before) {
            const { text, count } = type === 'DESCRIPTION' ? assist.addIcons(before.text, catalog, context()) : { count: 0 }
            return count ? apply(before, text) : vscode.window.showInformationMessage(tr('No other known product in the names of this diagram.'))
        },
        async beautify(before) {
            const one = core.blocks(document.getText()).length === 1
            const { text, done } = assist.beautify(before.text, catalog, { ...context(), brand: brandNow(), fileName: one ? document.fileName : '' })
            if (!done.length) return vscode.window.showInformationMessage(tr('This diagram is already clean.'))
            const result = await render(text), image = result?.image?.toString('utf8')
            if (!image?.includes('<svg')) return vscode.window.showWarningMessage(tr('The cleaner diagram cannot be drawn: {0}', result?.error ?? tr('no PlantUML found')))
            proposal = { before, text }
            panel.webview.postMessage({ proposal: { image, done } })
        },
        accept() {
            const made = proposal
            proposal = undefined
            return made && apply(made.before, made.text)
        },
        title: (before, { title }) => typeof title === 'string' && title.trim() && apply(before, core.setTitle(before.text, title.trim().slice(0, 200))),
        /** The texts of several arrows at once: [{ from, to, line, label }] */
        labels(before, { labels }) {
            let text = before.text
            for (const { label, ...link } of Array.isArray(labels) ? labels : []) {
                const item = relationOf(text, link)
                if (item && typeof label === 'string' && label.trim()) text = edit.setFields(text, catalog, item, { label: label.trim() })
            }
            return apply(before, text)
        },
        plain(before) {
            const { elements, relations } = edit.parse(before.text, catalog)
            return apply(before, [...elements.values(), ...relations].reduce((text, item) => edit.setColor(text, catalog, item, ''), before.text))
        },
        async split(before) {
            const parts = assist.split(before.text, catalog), text = document.getText()
            if (!parts.length) return
            await write(text.length, text.length, `${/[^\n]$/.test(text) ? '\n' : ''}\n${parts.join('\n\n')}\n`)
            vscode.window.showInformationMessage(tr('{0} diagrams added to the file: choose one in the list.', parts.length))
        },
        /** Keeps the look of the user, and gives it to every diagram of the file. Null forgets it. */
        async brand(_before, { brand }) {
            const wanted = brand === null ? null : core.readBrand(brand)
            if (brand !== null && !wanted) return
            await kept.set(wanted)
            const text = document.getText(), unix = text.replace(/\r\n/g, '\n')
            let after = unix
            for (const b of core.blocks(unix).reverse()) if (BRANDED.test(b.text)) after = after.slice(0, b.start) + core.setBrand(b.text, wanted) + after.slice(b.end)
            told = undefined
            if (after === unix) return tell()
            const { from, to, text: put } = core.change(text, text.includes('\r\n') ? after.replace(/\n/g, '\r\n') : after)
            await write(from, to, put)
        },
        present: (_before, { on }) => present?.(!!on),
        text(before, { alias, link, step, line }) {
            const item = step !== undefined ? { line: step } : alias ? elementOf(before.text, alias) ?? edit.parse(before.text, catalog).relations.find(r => r.from === alias || r.to === alias)
                : link ? relationOf(before.text, link) : { line: Math.max(0, line - 1) }
            return item && showLine(before, item.line, true)
        },
        reveal(before, { alias, link, step }) {
            const item = step !== undefined ? { line: step } : alias ? elementOf(before.text, alias) : relationOf(before.text, link)
            return item && showLine(before, item.line)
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
    /** The other actions do not wait for the answer. */
    function online(query, lib) {
        const mine = ++looking, asked = { query, lib }
        icon.searchOnline(query, undefined, lib === icon.APPS.lib ? icon.APPS : undefined).then(icons => ({ icons }), e => ({ icons: [], note: tr('The online icons cannot be reached: {0}.', e.message) }))
            .then(found => { if (mine === looking) offer(asked, found) })
    }
    /** Sends the icons, then their pictures as PlantUML draws them. */
    async function offer(asked, { icons: found, groups = [], shapes = [], categories = [], note }) {
        for (const i of found) if (i.picture) pictures.set(icon.idOf(i), i.picture)
        const mine = ++looking, entry = (i) => ({ id: icon.idOf(i), name: icon.labelOf(i), lib: i.origin ?? i.lib, title: i.name, picture: pictures.get(icon.idOf(i)) })
        icons = new Map([...found, ...groups].map(i => [icon.idOf(i), i]))
        panel.webview.postMessage({ asked, icons: found.map(entry), groups: groups.map(entry), shapes, categories, note })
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
    const unknown = () => vscode.window.showInformationMessage(tr('This element is not declared in a form the visual editor can change: edit its text.'))

    /** Shows a line of the diagram in the text, if the text is visible or if asked to. */
    async function showLine(before, number, open) {
        const visible = visibleEditor() ?? (open && await vscode.window.showTextDocument(document, { viewColumn: editor.viewColumn }))
        if (!visible) return
        const line = Math.min(document.positionAt(before.start).line + number, document.lineCount - 1)
        visible.selection = new vscode.Selection(line, 0, line, document.lineAt(line).text.length)
        visible.revealRange(visible.selection)
        if (open) await vscode.window.showTextDocument(document, { viewColumn: visible.viewColumn, selection: visible.selection })
    }

    let queue = Promise.resolve()
    const subscriptions = [
        panel.webview.onDidReceiveMessage(({ type: action, ...target }) => {
            // The actions wait for these answers
            if (action === 'engine') return started()
            if (action === 'drawn') return jobs.get(target.id)?.(target)
            // One action at a time: each starts from the text the previous one left
            return queue = queue.then(async () => {
                const before = block()
                if (!Object.hasOwn(actions, action) || (!FREE.includes(action) && (!before || shown !== rank))) return
                try { await actions[action](before, target) } catch (e) { vscode.window.showErrorMessage(tr('Visual editor: {0}', e.message)) }
            })
        }),
        vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document !== document) return
            follow()
            later()
        }),
        vscode.window.onDidChangeTextEditorSelection(e => { if (e.textEditor.document === document) follow(document.offsetAt(e.textEditor.selection.active)) }),
        vscode.workspace.onDidCloseTextDocument(d => { if (d === document) panel.dispose() }),
    ]
    panel.onDidDispose(() => {
        opened.delete(document)
        turn++
        clearTimeout(timer)
        for (const done of jobs.values()) done({ error: 'the visual editor was closed' })
        subscriptions.forEach(s => s.dispose())
    })
    const visual = {
        /** The page left or entered the whole screen. */
        presenting: (on) => panel.webview.postMessage({ present: on }),
        /** The rank of the diagram that is shown. */
        get rank() { return rank },
        reveal: () => panel.reveal(),
        /** A PNG drawn by the engine of the page, which carries its code. Throws the errors of PlantUML. */
        async png(text) {
            const { image, error } = await inPage(document.fileName, text)
            if (error) throw new Error(error)
            return Buffer.from(withSource(Buffer.from(await ask({ svg: image }), 'base64'), text))
        },
    }
    opened.set(document, visual)
    return visual
}

/** The page with the engine: its files are the only other scripts, and it reads and compiles WebAssembly from there. */
const withEngine = (html, webview, folder) => html
    .replace("script-src 'nonce-NONCE'", () => `script-src 'nonce-NONCE' ${webview.cspSource} 'wasm-unsafe-eval'; connect-src ${webview.cspSource}`)
    .replace('</body>', () => `<script nonce="NONCE" src="${webview.asWebviewUri(vscode.Uri.file(path.join(folder, 'page.js')))}"></script>\n</body>`)

module.exports = openVisualEditor
