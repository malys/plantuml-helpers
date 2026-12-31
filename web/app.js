// The visual editor of the extension in a web page: a text area takes the place of VS Code.
const $ = (id) => document.getElementById(id)
const area = $('text'), frame = $('visual')
const EMPTY = '@startuml\n\n@enduml\n'
const stored = (key) => { try { return localStorage.getItem(`plantuml-helpers.${key}`) } catch { return null } }
const store = (key, value) => { try { localStorage.setItem(`plantuml-helpers.${key}`, value) } catch { /* private window: nothing is kept */ } }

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

// ---- The diagram that is shown, among the ones of the text: the one the cursor is in, or was in
let rank = 0, visual, titles
function follow() {
    const all = core.blocks(area.value), at = area.selectionStart, inside = all.findLastIndex(b => at >= b.start && at <= b.end)
    history[now].at = at // undo comes back here
    rank = inside >= 0 ? inside : Math.max(0, Math.min(rank, all.length - 1))
    const names = all.map(({ text }, i) => `${i + 1}. ${(text.match(/^[ \t]*@start\w+[ \t]+(\S.*)/)?.[1] ?? text.match(/^[ \t]*title[ \t]+(\S.*)/m)?.[1] ?? 'Diagram').slice(0, 40)}`)
    if (titles !== names.join('\n')) {
        titles = names.join('\n')
        $('list').replaceChildren(...names.map((name, i) => new Option(name, i)))
    }
    $('list').value = rank
    $('list').hidden = all.length < 2
    const theme = all.length ? core.themeOf(all[rank].text) : ''
    if (![...$('theme').options].some(o => o.value === theme)) $('theme').append(new Option(theme, theme))
    $('theme').value = theme
    $('theme').disabled = !all.length
    visual?.show(rank)
}
function goTo(next) {
    const { start } = core.blocks(area.value)[next]
    area.setSelectionRange(start, start)
    editor.revealRange({ start: textDocument.positionAt(start) })
    follow()
}
for (const event of ['selectionchange', 'keyup', 'click']) area.addEventListener(event, follow)
$('list').onchange = () => goTo(Number($('list').value))
$('more').onclick = () => {
    const end = area.value.length
    replace(end, end, `${/[^\n]$/.test(area.value) ? '\n' : ''}\n${EMPTY}`)
    goTo(core.blocks(area.value).length - 1)
}
$('theme').onchange = () => rewrite(text => core.setTheme(text, $('theme').value))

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
        showTextDocument: async (_document, { selection } = {}) => { area.focus(); if (selection) editor.selection = selection; return editor },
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

// ---- PlantUML in the browser
const load = (src) => new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error(`${src} was not loaded`)) })
    document.head.append(script)
})
/** Runs `task` once. After a failure, such as a lost connection, the next call tries again. */
const once = (task) => { let done; return () => done ??= task().catch(e => { done = undefined; throw e }) }
let useElk = false
const elkLayout = once(async () => {
    await load('elk-worker.js')
    return need('./elk.js').layoutWith(need('elk-worker'))
})
const engine = once(async () => {
    window.PLANTUML_STDLIB_BASE = new URL('engine/', location.href).href
    await load('engine/viz-global.js')
    const graphviz = await window.Viz.instance(), { renderToString } = await import('./engine/plantuml.js')
    let elk
    window.PLANTUML_VIZ = { instance: async () => ({ renderString: (dot, options) => useElk ? elk(dot) : graphviz.renderString(dot, options) }) }
    return async (text, withElk) => {
        if (withElk) elk = await elkLayout()
        useElk = withElk
        return new Promise((resolve, reject) => renderToString(text.split('\n'), resolve, message => reject(new Error(message)), { maxSvgSize: 0 }))
    }
})
const draw = async (text, elk) => (await engine())(text, elk)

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
loaded['./cli.js'].run = need('./render.js').runWith({ serverOf: () => $('server').value.trim(), draw })

const diagram = () => {
    const found = core.blocks(area.value)[rank]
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
async function save(format) {
    if (format === 'puml') return download(new Blob([area.value], { type: 'text/plain' }), 'puml')
    const block = diagram()
    if (!block) return
    const part = core.blocks(area.value).length > 1 ? `-${rank + 1}` : ''
    const { image, error } = await loaded['./cli.js'].run('', block.text)
    if (error) return tell(`Diagram not exported: ${error}`, true)
    const svg = new Blob([image], { type: 'image/svg+xml' })
    if (format === 'svg') return download(svg, 'svg', part)
    const picture = new Image(), url = URL.createObjectURL(svg)
    try {
        picture.src = url
        await picture.decode()
        // Twice the size, for sharp text, within what browsers can draw
        const scale = Math.min(2, 16000 / Math.max(picture.width, picture.height))
        const canvas = Object.assign(document.createElement('canvas'), { width: picture.width * scale, height: picture.height * scale })
        const context = canvas.getContext('2d')
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(picture, 0, 0, canvas.width, canvas.height)
        const png = await new Promise(resolve => canvas.toBlob(resolve))
        if (!png) throw new Error('the image is too large, export it as SVG')
        download(png, 'png', part)
    } catch (e) {
        tell(`Diagram not exported: ${e.message}`, true)
    } finally {
        URL.revokeObjectURL(url)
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
$('new').onclick = () => { open(EMPTY, 'diagram.puml'); tell('New diagram. Undo brings the previous one back.') }
$('open').onclick = () => $('file').click()
$('file').onchange = async ({ target }) => {
    const [file] = target.files
    if (file) open(await file.text(), file.name)
    target.value = '' // the same file can be opened again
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

async function start() {
    $('look').value = stored('look') || ''
    dress()
    $('theme').append(...MODULES.themes.map(name => new Option(name, name)))
    area.value = stored('text') || EMPTY
    paint()
    history = [{ text: area.value, at: 0 }]
    area.setSelectionRange(0, 0)
    $('name').value = stored('name') || 'diagram.puml'
    $('server').value = stored('server') || ''
    showPrivacy()
    const response = await fetch('catalog.json')
    if (!response.ok) throw new Error(`the catalog answered ${response.status}`)
    const catalog = new core.Catalog(await response.json())
    visual = need('./visual.js')({ catalog, libraries: () => core.DEFAULT_LIBRARIES, plantumlEnv: () => ({}) })
    follow()
}
start().catch(e => tell(`The visual editor did not start: ${e.message}`, true))
