// The visual editor of the extension in a web page: a text area takes the place of VS Code.
const $ = (id) => document.getElementById(id)
const area = $('text'), frame = $('visual')
const EMPTY = '@startuml\n\n@enduml\n'
// A shared diagram has its own room, the tab, so that it does not take the place of the one kept in this browser
const shared = new URLSearchParams(location.hash.slice(1)), isShared = shared.has('d')
const roomOf = (key) => isShared && /^(?:text|name|link)$/.test(key) ? sessionStorage : localStorage
const stored = (key) => { try { return roomOf(key).getItem(`plantuml-helpers.${key}`) } catch { return null } }
const store = (key, value) => { try { roomOf(key).setItem(`plantuml-helpers.${key}`, value) } catch { /* private window: nothing is kept */ } }

let timer
function tell(message, isError) {
    $('message').textContent = message
    $('message').classList.toggle('error', !!isError)
    clearTimeout(timer)
    timer = setTimeout(() => { $('message').textContent = '' }, isError ? 12000 : 5000)
}

// ---- The text, with one history for what is typed and what the visual editor changes
const listeners = new Set()
let history = [{ text: EMPTY, at: 0 }], now = 0, typedAt = 0
// ponytail: the whole text is coloured again at each change, by line if very long files get slow
const paint = () => $('colors').replaceChildren(...need('./highlight.js').pieces(area.value).map(([className, textContent]) => className ? Object.assign(document.createElement('span'), { className, textContent }) : textContent))
area.addEventListener('scroll', () => { $('colors').style.transform = `translate(${-area.scrollLeft}px, ${-area.scrollTop}px)` })
function changed() {
    paint()
    follow()
    store('text', area.value)
    for (const listener of listeners) listener({ document: textDocument })
}
function record(typing) {
    if (history[now].text === area.value) return
    // Letters typed in a row are undone together
    const merge = typing && now > 0 && Date.now() - typedAt < 600
    typedAt = typing ? Date.now() : 0
    history.length = merge ? now : now + 1
    history.push({ text: area.value, at: area.selectionStart })
    if (history.length > 300) history.shift()
    now = history.length - 1
    changed()
}
function travel(step) {
    if (!history[now + step]) return
    now += step
    typedAt = 0
    area.value = history[now].text
    area.setSelectionRange(history[now].at, history[now].at)
    changed()
}
function replace(from, to, text) {
    area.setRangeText(text, from, to, 'preserve')
    record()
}
area.addEventListener('input', () => record(true))
area.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const key = e.key.toLowerCase(), step = key === 'z' ? (e.shiftKey ? 1 : -1) : key === 'y' ? 1 : 0
    if (step) { e.preventDefault(); travel(step) }
})

// ---- The cursor: the visual editor shows the diagram it is in
const moves = new Set()
function follow() {
    history[now].at = area.selectionStart // undo comes back here
    for (const listener of moves) listener({ textEditor: editor })
}
for (const event of ['selectionchange', 'keyup', 'click']) area.addEventListener(event, follow)

// ---- The room of the code: a part of the window, in percent, down to nothing
const page = document.documentElement
let size = 34
function resize(percent) {
    const now = percent < 8 ? 0 : Math.min(90, Math.round(percent * 10) / 10)
    if (now) size = now // what comes back after hiding the code
    page.style.setProperty('--code', `${size}%`)
    page.classList.toggle('closed', !now)
    $('split').setAttribute('aria-valuenow', Math.round(now))
    store('code', now)
}
const isClosed = () => page.classList.contains('closed')
const isColumn = () => getComputedStyle($('split').parentElement).flexDirection === 'column'
$('split').onpointerdown = (e) => { e.preventDefault(); $('split').focus(); $('split').setPointerCapture(e.pointerId) } // also over the frame
$('split').onpointermove = (e) => {
    if (!$('split').hasPointerCapture(e.pointerId)) return
    const room = $('split').parentElement.getBoundingClientRect()
    resize(100 * (isColumn() ? (e.clientY - room.top) / room.height : (e.clientX - room.left) / room.width))
}
$('split').ondblclick = () => resize(isClosed() ? size : 0)
$('split').onkeydown = (e) => {
    const step = { ArrowLeft: -5, ArrowUp: -5, ArrowRight: 5, ArrowDown: 5 }[e.key]
    if (step) resize(isClosed() ? (step > 0 ? 10 : 0) : size + step)
    else if (e.key === 'Enter') resize(isClosed() ? size : 0)
    else return
    e.preventDefault()
}
$('full').hidden = !document.fullscreenEnabled
$('full').onclick = () => page.requestFullscreen().catch(e => tell(tr('No full screen: {0}', e.message), true))
document.addEventListener('fullscreenchange', () => {
    page.classList.toggle('full', !!document.fullscreenElement)
    // Esc leaves the full screen without telling the page of the visual editor
    if (!document.fullscreenElement && page.classList.contains('presenting')) { present(false); visual.presenting(false) }
})
/** The diagram alone. Without the right to use the whole screen, in the whole window. */
function present(on) {
    page.classList.toggle('presenting', on)
    if (on) page.requestFullscreen?.().catch(() => {})
    else if (document.fullscreenElement) document.exitFullscreen()
    frame.focus()
}
/** Before going to a line of the code. */
async function showCode() {
    if (document.fullscreenElement) { await document.exitFullscreen(); page.classList.remove('full') }
    if (isClosed()) resize(size)
}

// ---- Light or dark. The page of the visual editor takes its colours from VS Code: here they are given to it
const DARK = Object.entries({
    foreground: '#ccc', descriptionForeground: '#a6a6a6', errorForeground: '#ff9c94', 'editor-background': '#1e1e1e', 'editorWidget-background': '#2a2a2b', 'editorWidget-foreground': '#ccc',
    'widget-border': '#4d4d4d', 'input-background': '#3a3a3b', 'input-foreground': '#ddd', 'input-border': '#6b6b6b', 'inputValidation-errorBackground': '#5a1d1d', focusBorder: '#3794ff',
}).map(([name, color]) => `--vscode-${name}: ${color};`).join('') + 'color-scheme: dark'
const system = matchMedia('(prefers-color-scheme: dark)')
const isDark = () => ($('look').value || (system.matches ? 'dark' : 'light')) === 'dark'
function dress() {
    document.documentElement.classList.toggle('dark', isDark())
    frame.contentWindow.postMessage({ look: isDark() ? DARK : '' }, '*')
}
$('look').onchange = () => { store('look', $('look').value); dress() }
system.addEventListener('change', dress)

// ---- The part of the API of VS Code that visual.js uses
class Position { constructor(line, character) { Object.assign(this, { line, character }) } }
class Range { constructor(start, end) { Object.assign(this, { start, end }) } }
class Selection {
    constructor(a, b, c, d) { [this.start, this.end] = typeof a === 'number' ? [new Position(a, b), new Position(c, d)] : [a, b]; this.active = this.end }
}
const textDocument = {
    languageId: 'plantuml',
    get fileName() { return $('name').value.trim() || 'diagram.puml' },
    getText: () => area.value,
    save: () => save('puml'),
    get lineCount() { return area.value.split('\n').length },
    lineAt: (line) => ({ text: area.value.split('\n')[line] ?? '' }),
    offsetAt: ({ line, character }) => area.value.split('\n').slice(0, line).reduce((n, l) => n + l.length + 1, 0) + character,
    positionAt(offset) {
        const before = area.value.slice(0, offset).split('\n')
        return new Position(before.length - 1, before.at(-1).length)
    },
}
const editor = {
    document: textDocument, viewColumn: 1,
    get selection() { return new Selection(textDocument.positionAt(area.selectionStart), textDocument.positionAt(area.selectionEnd)) },
    set selection({ start, end }) { area.setSelectionRange(textDocument.offsetAt(start), textDocument.offsetAt(end)) },
    revealRange({ start }) { area.scrollTop = area.scrollHeight * start.line / textDocument.lineCount - area.clientHeight / 2 },
}
const panel = {
    webview: {
        // The page runs in a sandbox: an image cannot reach this site
        set html(html) {
            const nonce = html.match(/nonce-(\w+)/)[1]
            const setup = `<script nonce="${nonce}">
window.acquireVsCodeApi = () => ({ postMessage: (m) => parent.postMessage(m, '*') })
document.documentElement.style.cssText = ${JSON.stringify(isDark() ? DARK : '')}
window.addEventListener('message', (e) => { if (e.data.look !== undefined) { e.stopImmediatePropagation(); document.documentElement.style.cssText = e.data.look } })
;(${catchFiles})((files) => parent.postMessage({ dropped: files }, '*'))
</script>`
            frame.srcdoc = html.replace('<body>', () => `<body>${setup}`)
        },
        postMessage: (message) => frame.contentWindow.postMessage(message, '*'),
        onDidReceiveMessage: (listener) => { window.addEventListener('message', ({ source, data }) => { if (source !== frame.contentWindow) return; if (Array.isArray(data.dropped)) take(data.dropped); else listener(data) }) },
    },
    reveal: () => frame.focus(),
    onDidDispose() {},
}
const vscode = {
    Position, Range, Selection, ViewColumn: { Beside: 2 },
    WorkspaceEdit: class { replace(_uri, range, text) { Object.assign(this, { range, text }) } },
    window: {
        activeTextEditor: editor, visibleTextEditors: [editor],
        createWebviewPanel: () => panel,
        onDidChangeTextEditorSelection: (listener) => { moves.add(listener) },
        showTextDocument: async (_document, { selection } = {}) => { if (selection) await showCode(); area.focus(); if (selection) editor.selection = selection; return editor },
        showInformationMessage: (message) => tell(message),
        showWarningMessage: (message) => tell(message, true),
        showErrorMessage: (message) => tell(message, true),
    },
    workspace: {
        applyEdit: async ({ range, text }) => replace(textDocument.offsetAt(range.start), textDocument.offsetAt(range.end), text),
        onDidChangeTextDocument: (listener) => { listeners.add(listener) },
        onDidCloseTextDocument() {},
    },
    commands: { executeCommand: async (name) => commands[name]() },
}

// ---- The files of the extension, unchanged
const loaded = {
    vscode, './cli.js': {}, fs: { readFileSync: () => MODULES['visual.html'] },
    path: { join: (...parts) => parts.join('/'), basename: (name) => name },
    crypto: { randomBytes: (size) => ({ toString: () => Array.from(crypto.getRandomValues(new Uint8Array(size)), b => b.toString(16).padStart(2, '0')).join('') }) },
}
function need(id) {
    if (loaded[id]) return loaded[id]
    const module = { exports: {} }
    MODULES[id](module, module.exports, need, { env: {} }, '')
    return loaded[id] = module.exports
}
const core = need('./core.js')
const language = stored('language') || navigator.language, words = need('./words.js').wordsOf(language), tr = need('./words.js').translator(language)
if (words.lang) {
    page.lang = words.lang
    for (const e of document.body.querySelectorAll('*')) {
        for (const name of ['title', 'placeholder', 'aria-label']) if (e.hasAttribute(name)) e.setAttribute(name, tr(e.getAttribute(name)))
        for (const node of e.childNodes) if (node.nodeType === Node.TEXT_NODE && node.data.trim()) node.data = node.data.replace(node.data.trim(), (text) => tr(text))
    }
}
const { draw, toPng, warm } = need('./draw.js')({ base: new URL('engine/', location.href).href, need, wasm: true })
let visual
loaded['./cli.js'].run = need('./render.js').runWith({ serverOf: () => $('server').value.trim(), draw })

const diagram = () => {
    const found = core.blocks(area.value)[visual?.rank ?? 0]
    if (!found) tell(tr('This file has no @startuml ... @enduml diagram.'), true)
    return found
}
function rewrite(transform) {
    const block = diagram(), after = block && transform(block.text)
    if (!block || after === block.text) return
    const { from, to, text } = core.change(block.text, after)
    replace(block.start + from, block.start + to, text)
    return true
}
const commands = {
    undo: () => travel(-1), redo: () => travel(1),
    'plantumlHelpers.toggleElk': () => rewrite(core.toggleElk),
    'plantumlHelpers.toggleStyle': () => rewrite(core.toggleStyle),
    'plantumlHelpers.cleanLayout': () => rewrite(core.cleanLayout) || tell(tr('No manual placement in this diagram.')),
    'plantumlHelpers.exportPng': () => save('png'),
    'plantumlHelpers.newFromFiles': () => $('import').click(),
}

// ---- Files
function download(blob, extension, part = '') {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${textDocument.fileName.replace(/\.\w+$/, '')}${part}.${extension}` })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
/** The bytes of the image of the diagram that is shown, with its code in it. Throws what goes wrong. */
async function pngOf(block) {
    const { image, error } = await loaded['./cli.js'].run('', block.text)
    if (error) throw new Error(error)
    return new Blob([need('./render.js').withSource(await toPng(image), block.text)], { type: 'image/png' })
}
$('copy').onclick = async () => {
    const block = diagram()
    if (!block) return
    try {
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error(tr('this browser only copies images on a https page'))
        // Given at once as a promise: a browser only allows a copy right after the click
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(block) })])
        tell(tr('Image copied. Paste it with Ctrl+V.'))
    } catch (e) { tell(tr('Image not copied: {0}', e.message), true) }
}
$('share').onclick = async () => {
    try {
        const link = await need('./render.js').linkTo(location.href, area.value, textDocument.fileName)
        await navigator.clipboard.writeText(link)
        tell(tr('Link copied. Whoever has it can read the whole file.') + (link.length > 8000 ? ` ${tr('It is long ({0} letters): some mail and chat programs cut such links, then send the .puml file.', link.length)}` : ''))
    } catch (e) { tell(tr('Link not copied: {0}', e.message), true) }
}
/** What a page gets when files are dropped on it. It also runs in the page of the visual editor, which covers most of this one. */
function catchFiles(give) {
    const page = document.documentElement, hasFiles = (e) => e.dataTransfer?.types.includes('Files')
    let timer
    const show = (on) => { clearTimeout(timer); page.style.opacity = on ? .6 : ''; if (on) timer = setTimeout(show, 500, false) }
    addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); show(true) } })
    addEventListener('drop', (e) => { if (hasFiles(e)) { e.preventDefault(); show(false); give([...e.dataTransfer.files]) } })
}
async function save(format) {
    if (format === 'puml') return download(new Blob([area.value], { type: 'text/plain' }), 'puml')
    const block = diagram()
    if (!block) return
    const part = core.blocks(area.value).length > 1 ? `-${visual.rank + 1}` : ''
    try {
        if (format === 'png') return download(await pngOf(block), 'png', part)
        const { image, error } = await loaded['./cli.js'].run('', block.text)
        if (error) throw new Error(error)
        download(new Blob([image], { type: 'image/svg+xml' }), 'svg', part)
    } catch (e) {
        tell(tr('Diagram not exported: {0}', e.message), true)
    }
}
function open(text, name) {
    area.value = text.replace(/\r\n?/g, '\n')
    area.setSelectionRange(0, 0)
    $('name').value = name
    store('name', name)
    record()
    follow()
}
async function openKeycloak(files) {
    const keycloak = need('./keycloak.js'), realms = keycloak.parseRealms(files), choices = keycloak.choicesOf(realms)
    let chosen = choices
    if (choices.length > 1) {
        const boxes = choices.map(() => Object.assign(document.createElement('input'), { type: 'checkbox', checked: true }))
        $('choices').replaceChildren(...choices.map(({ label }, i) => { const line = document.createElement('label'); line.append(boxes[i], label); return line }))
        $('ask').returnValue = ''
        $('ask').showModal()
        await new Promise(resolve => $('ask').addEventListener('close', resolve, { once: true }))
        if (!$('ask').returnValue) return
        chosen = choices.filter((_, i) => boxes[i].checked)
    }
    open(keycloak.drawRealms(realms, chosen, !$('server').value), `${realms[0].realm.replace(/[^\w-]+/g, '-')}.puml`)
}
/** The look of the user, for the diagrams made outside of the visual editor. */
const brand = { get: () => { try { return JSON.parse(stored('brand')) } catch { return null } }, set: (value) => store('brand', JSON.stringify(value)) }
const branded = (text) => core.readBrand(brand.get()) ? core.blocks(text).reverse().reduce((all, b) => all.slice(0, b.start) + core.setBrand(b.text, brand.get()) + all.slice(b.end), text) : text
$('new').onclick = () => { open(branded(EMPTY), 'diagram.puml'); tell(tr('New diagram. Undo brings the previous one back.')) }
const PLANTUML_FILES = $('file').accept
$('open').onclick = () => { $('file').accept = PLANTUML_FILES; $('file').click() }
$('import').onclick = () => { $('file').accept = '.yml,.yaml,.sql,.ddl,.json'; $('file').click() }
$('file').onchange = async ({ target }) => {
    const chosen = [...target.files]
    target.value = '' // the same file can be opened again
    if (chosen.length) await read(chosen)
}
/** Files that were dropped: anything can be among them. */
async function take(dropped) {
    const known = dropped.filter(file => file instanceof File && /\.(?:puml|plantuml|pu|iuml|wsd|txt|json|ya?ml|sql|ddl)$/i.test(file.name))
    if (!known.length) return tell(tr('Drop a PlantUML file, or a docker-compose, Kubernetes, SQL, OpenAPI or Keycloak file.'), true)
    await read(known)
}
catchFiles(take)
const IMPORTED = /\.(?:json|ya?ml|sql|ddl)$/i
async function read(chosen) {
    const files = await Promise.all(chosen.map(async (file) => ({ name: file.name, text: await file.text() })))
    if (!IMPORTED.test(files[0].name)) {
        // Several files become one, with all their diagrams
        const diagrams = files.filter(f => !IMPORTED.test(f.name))
        return open(diagrams.length > 1 ? diagrams.map(f => f.text.trimEnd()).join('\n\n') + '\n' : files[0].text, files[0].name)
    }
    try {
        const { drawFiles, isKeycloak } = need('./imports.js')
        if (isKeycloak(files)) return await openKeycloak(files)
        const { text, name } = drawFiles(files, { yaml: need('./yaml.js'), catalog })
        open(branded(text), name)
    } catch (e) { tell(`${files.map(f => f.name).join(', ')}: ${tr(e.message)}`, true) }
}
for (const format of ['puml', 'svg', 'png']) $(format).onclick = () => save(format)
// A menu closes after a choice, a click elsewhere or Esc. The options stay open while they are changed
const menus = [...document.querySelectorAll('.menu')], closeMenus = (but) => { for (const menu of menus) if (menu !== but) menu.open = false }
document.addEventListener('click', ({ target }) => closeMenus(target.closest('button') ? undefined : target.closest('.menu')))
// A click in the visual editor only takes the focus. Another window does not close them: the address of the server may be there
window.addEventListener('blur', () => { if (document.activeElement === frame) closeMenus() })
document.addEventListener('keydown', (e) => {
    const menu = e.key === 'Escape' && menus.find(m => m.open)
    if (menu) { closeMenus(); menu.firstElementChild.focus() }
})
document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey
    if (e.altKey || $('ask').open) return
    if (ctrl && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); save('puml') }
    // The other shortcuts are those of the visual editor
    else if (!ctrl && /^[/?]$/.test(e.key) && !e.target.closest?.('input, textarea, select')) {
        e.preventDefault()
        frame.focus()
        panel.webview.postMessage({ shortcut: e.key })
    }
})
$('language').onchange = () => {
    store('language', $('language').value)
    // The page starts again: only if it finds the diagram back
    if (stored('language') === $('language').value && (stored('text') ?? EMPTY) === area.value) location.reload()
    else tell(tr('This browser keeps nothing for this page: the language cannot be changed.'), true)
}
// Under its button, and inside of the window
for (const menu of menus) menu.ontoggle = () => {
    const [{ left, bottom }, list] = [menu.firstElementChild.getBoundingClientRect(), menu.lastElementChild]
    if (menu.open) Object.assign(list.style, { left: `${Math.max(8, Math.min(left, innerWidth - list.offsetWidth - 8))}px`, top: `${bottom + 4}px` })
}
$('name').onchange = () => store('name', $('name').value)
$('server').onchange = () => {
    const address = $('server').value.trim()
    if (address && !/^https?:\/\//.test(address)) { $('server').value = ''; tell(tr('The address of the server starts with https://'), true) }
    store('server', $('server').value.trim())
    showPrivacy()
    changed()
}
const showPrivacy = () => { $('privacy').textContent = $('server').value ? tr('Diagrams are sent to {0}.', URL.canParse($('server').value) ? new URL($('server').value).host : tr('your server')) : '' }

let catalog
window.addEventListener('hashchange', () => location.reload())
async function start() {
    $('look').value = stored('look') || ''
    $('language').value = stored('language') || ''
    resize(Number(stored('code') ?? (innerWidth <= 700 ? 25 : size))) // a phone first shows the diagram
    dress()
    if (isShared && stored('link') !== shared.get('d')) {
        try {
            store('text', (await need('./render.js').decode(shared.get('d'))).replace(/\r\n?/g, '\n'))
            store('name', (shared.get('n') ?? '').slice(0, 100))
            store('link', shared.get('d'))
            tell(tr('Shared diagram, kept in this tab only. Save it as a PlantUML file to keep it.'))
        } catch (e) { tell(tr('This link is damaged: {0}', e.message), true) }
    }
    area.value = stored('text') || EMPTY
    paint()
    history = [{ text: area.value, at: 0 }]
    area.setSelectionRange(0, 0)
    $('name').value = stored('name') || 'diagram.puml'
    $('server').value = stored('server') || ''
    showPrivacy()
    if (!$('server').value) warm() // at the same time as the catalog
    const response = await fetch('catalog.json')
    if (!response.ok) throw new Error(`the catalog answered ${response.status}`)
    catalog = new core.Catalog(await response.json())
    visual = need('./visual.js')({ catalog, libraries: () => core.DEFAULT_LIBRARIES, plantumlEnv: () => ({}), themes: MODULES.themes, brand, present, language })
    follow()
}
start().catch(e => tell(tr('The visual editor did not start: {0}', e.message), true))
