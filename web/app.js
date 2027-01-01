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
$('full').onclick = () => page.requestFullscreen().catch(e => tell(`No full screen: ${e.message}`, true))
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
</script>`
            frame.srcdoc = html.replace('<body>', () => `<body>${setup}`)
        },
        postMessage: (message) => frame.contentWindow.postMessage(message, '*'),
        onDidReceiveMessage: (listener) => { window.addEventListener('message', ({ source, data }) => { if (source === frame.contentWindow) listener(data) }) },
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
const { draw, toPng } = need('./draw.js')({ base: new URL('engine/', location.href).href, need })
let visual
loaded['./cli.js'].run = need('./render.js').runWith({ serverOf: () => $('server').value.trim(), draw })

const diagram = () => {
    const found = core.blocks(area.value)[visual?.rank ?? 0]
    if (!found) tell('There is no @startuml ... @enduml diagram.', true)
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
    'plantumlHelpers.cleanLayout': () => rewrite(core.cleanLayout) || tell('No manual placement in this diagram.'),
    'plantumlHelpers.exportPng': () => save('png'),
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
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error('this browser only copies images on a https page')
        // Given at once as a promise: a browser only allows a copy right after the click
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(block) })])
        tell('Image copied. Paste it with Ctrl+V.')
    } catch (e) { tell(`Image not copied: ${e.message}`, true) }
}
$('share').onclick = async () => {
    try {
        const link = await need('./render.js').linkTo(location.href, area.value, textDocument.fileName)
        await navigator.clipboard.writeText(link)
        tell(`Link copied. Whoever has it can read the whole file.${link.length > 8000 ? ` It is long (${link.length} letters): some mail and chat programs cut such links, then send the .puml file.` : ''}`)
    } catch (e) { tell(`Link not copied: ${e.message}`, true) }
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
        tell(`Diagram not exported: ${e.message}`, true)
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
$('new').onclick = () => { open(branded(EMPTY), 'diagram.puml'); tell('New diagram. Undo brings the previous one back.') }
const PLANTUML_FILES = $('file').accept
$('open').onclick = () => { $('file').accept = PLANTUML_FILES; $('file').click() }
$('import').onclick = () => { $('file').accept = '.yml,.yaml,.sql,.ddl,.json'; $('file').click() }
$('file').onchange = async ({ target }) => {
    const files = await Promise.all([...target.files].map(async (file) => ({ name: file.name, text: await file.text() })))
    target.value = '' // the same file can be opened again
    if (!files.length) return
    if (!/\.(?:json|ya?ml|sql|ddl)$/i.test(files[0].name)) return open(files[0].text, files[0].name)
    try {
        const { drawFiles, isKeycloak } = need('./imports.js')
        if (isKeycloak(files)) return await openKeycloak(files)
        const { text, name } = drawFiles(files, { yaml: need('./yaml.js'), catalog })
        open(branded(text), name)
    } catch (e) { tell(`${files.map(f => f.name).join(', ')}: ${e.message}`, true) }
}
for (const format of ['puml', 'svg', 'png']) $(format).onclick = () => save(format)
$('name').onchange = () => store('name', $('name').value)
$('server').onchange = () => {
    const address = $('server').value.trim()
    if (address && !/^https?:\/\//.test(address)) { $('server').value = ''; tell('The address of the server starts with https://', true) }
    store('server', $('server').value.trim())
    showPrivacy()
    changed()
}
const showPrivacy = () => { $('privacy').textContent = $('server').value ? 'Diagrams are sent to this server.' : 'Diagrams stay in this browser.' }

let catalog
window.addEventListener('hashchange', () => location.reload())
async function start() {
    $('look').value = stored('look') || ''
    resize(Number(stored('code') ?? size))
    dress()
    if (isShared && stored('link') !== shared.get('d')) {
        try {
            store('text', (await need('./render.js').decode(shared.get('d'))).replace(/\r\n?/g, '\n'))
            store('name', (shared.get('n') ?? '').slice(0, 100))
            store('link', shared.get('d'))
            tell('Shared diagram, kept in this tab only. Save .puml to keep it.')
        } catch (e) { tell(`This link is damaged: ${e.message}`, true) }
    }
    area.value = stored('text') || EMPTY
    paint()
    history = [{ text: area.value, at: 0 }]
    area.setSelectionRange(0, 0)
    $('name').value = stored('name') || 'diagram.puml'
    $('server').value = stored('server') || ''
    showPrivacy()
    const response = await fetch('catalog.json')
    if (!response.ok) throw new Error(`the catalog answered ${response.status}`)
    catalog = new core.Catalog(await response.json())
    visual = need('./visual.js')({ catalog, libraries: () => core.DEFAULT_LIBRARIES, plantumlEnv: () => ({}), themes: MODULES.themes, brand, present })
    follow()
}
start().catch(e => tell(`The visual editor did not start: ${e.message}`, true))
