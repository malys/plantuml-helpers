'use strict'
const vscode = require('vscode')
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFile } = require('child_process')
const core = require('./core.js')
const { run, sourceOf } = require('./cli.js')
const openVisualEditor = require('./visual.js')
const { Outline, parseLink } = require('./outline.js')
const keycloak = require('./keycloak.js')
const imports = require('./imports.js')
const { linkTo } = require('./render.js')
const { update } = require('./update.js')

const SELECTOR = { language: 'plantuml' }
const KINDS = { p: vscode.CompletionItemKind.Function, f: vscode.CompletionItemKind.Method, c: vscode.CompletionItemKind.Constant }

let cached
/** Read on first use, so that opening VS Code costs nothing. */
const catalog = () => cached ??= new core.Catalog(require('./data/catalog.json'))
const settings = (document) => vscode.workspace.getConfiguration('plantumlHelpers', document)
const libraries = (document) => settings(document).get('libraries', core.DEFAULT_LIBRARIES)
const includeText = (keys) => keys.map(k => `!include <${k}>\n`).join('')

function contextAt(document, position) {
    const block = core.blockAt(document.getText(), document.offsetAt(position))
    return block && { block, included: catalog().included(block.text) }
}

function includeEdit(document, block, keys) {
    return keys.length ? [vscode.TextEdit.insert(document.positionAt(block.start + core.includeOffset(block.text)), includeText(keys))] : []
}

const describe = (macro) => {
    const md = new vscode.MarkdownString()
    md.appendCodeblock(macro.signatures.map(s => macro.kind === 'c' ? macro.name : `${macro.name}(${s})`).join('\n'), 'plantuml')
    md.appendMarkdown(`\`!include <${macro.key}>\``)
    return md
}

const completion = {
    provideCompletionItems(document, position) {
        const line = document.lineAt(position).text
        const before = line.slice(0, position.character)
        if (/^\s*'/.test(before)) return

        const include = before.match(/^\s*!include\s+<?([^>]*)$/)
        if (include) {
            const start = position.character - include[1].length - (before.at(-include[1].length - 1) === '<' ? 1 : 0)
            const end = position.character + line.slice(position.character).match(/^[^\s>]*>?/)[0].length
            const range = new vscode.Range(position.line, start, position.line, end)
            const { libs, links } = catalog()
            const names = [...Object.keys(libs).map(l => [l, l]), ...Object.entries(links)].filter(([, target]) => libs[target])
            return names.flatMap(([lib, target]) => Object.keys(libs[target].files).map(file => {
                const item = new vscode.CompletionItem(`<${lib}/${file}>`, vscode.CompletionItemKind.File)
                item.range = range
                return item
            }))
        }
        const theme = before.match(/^\s*!theme\s+(\S*)$/)
        if (theme) return catalog().themes.map(t => new vscode.CompletionItem(t, vscode.CompletionItemKind.Color))

        const context = contextAt(document, position)
        if (!context) return
        const { block, included } = context
        const call = core.callAt(before)
        if (call) {
            const macro = catalog().find(call.name, included, libraries(document))
            if (!macro || call.quote) return
            const range = document.getWordRangeAtPosition(position, /\$?\w+/) ?? new vscode.Range(position, position)
            return core.paramsOf(macro.signatures[0]).filter(p => p.startsWith('$') && p.includes('=')).map(p => {
                const name = core.paramName(p)
                const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Property)
                item.insertText = new vscode.SnippetString(`\\${name}="$1"`)
                item.detail = p
                item.range = range
                return item
            })
        }
        if (!/^\s*\w*$/.test(before)) return
        const sequence = included.keys.has('C4/C4_Sequence')
        return catalog().macros(included, libraries(document)).map(macro => {
            const keys = catalog().missing(macro.key, included, libraries(document))
            const item = new vscode.CompletionItem({ label: macro.name, description: macro.lib }, KINDS[macro.kind])
            item.insertText = new vscode.SnippetString(core.callSnippet(macro, { sequence }))
            item.additionalTextEdits = includeEdit(document, block, keys)
            // What the diagram already includes comes first
            item.sortText = `${keys.length ? 1 : 0}${macro.name}`
            item.macro = macro
            return item
        })
    },
    resolveCompletionItem(item) {
        if (item.macro) item.documentation = describe(item.macro)
        return item
    },
}

const signatureHelp = {
    provideSignatureHelp(document, position) {
        const call = core.callAt(document.lineAt(position).text.slice(0, position.character))
        const context = call && contextAt(document, position)
        const macro = context && catalog().find(call.name, context.included, libraries(document))
        if (!macro || macro.kind === 'c') return
        const help = new vscode.SignatureHelp()
        help.signatures = macro.signatures.map(s => {
            const info = new vscode.SignatureInformation(`${macro.name}(${s})`)
            info.parameters = core.paramsOf(s).map(p => new vscode.ParameterInformation(p))
            info.activeParameter = Math.max(0, core.activeParameter(s, call))
            return info
        })
        const fits = macro.signatures.findIndex(s => core.paramsOf(s).length > call.index)
        help.activeSignature = Math.max(0, fits)
        help.activeParameter = help.signatures[help.activeSignature].activeParameter
        return help
    },
}

const hover = {
    provideHover(document, position) {
        const range = document.getWordRangeAtPosition(position, /[A-Za-z]\w*/)
        const context = range && contextAt(document, position)
        const macro = context && catalog().find(document.getText(range), context.included, libraries(document))
        // Words such as "System" are common in labels: only a call or an included constant counts
        const called = range && /^\s*\(/.test(document.lineAt(position).text.slice(range.end.character))
        if (macro && (called || (macro.kind === 'c' && context.included.keys.has(macro.key)))) return new vscode.Hover(describe(macro), range)
    },
}

const SEVERITIES = { warning: vscode.DiagnosticSeverity.Warning, info: vscode.DiagnosticSeverity.Information }

function lintDocument(document, collection) {
    if (document.languageId !== 'plantuml') return
    if (!settings(document).get('lint', true)) return collection.delete(document.uri)
    collection.set(document.uri, core.lint(document.getText(), catalog(), libraries(document)).map(p => {
        const range = new vscode.Range(document.positionAt(p.start), document.positionAt(p.end))
        const diagnostic = new vscode.Diagnostic(range, p.message, SEVERITIES[p.severity])
        diagnostic.source = 'plantuml-helpers'
        diagnostic.code = p.code
        return diagnostic
    }))
}

const quickFix = {
    provideCodeActions(document, _range, { diagnostics }) {
        const problems = core.lint(document.getText(), catalog(), libraries(document))
        const actions = diagnostics.filter(d => d.source === 'plantuml-helpers').flatMap(d => {
            const problem = problems.find(p => p.code === d.code && p.start === document.offsetAt(d.range.start))
            if (!problem?.keys && !problem?.insert) return []
            const title = problem.keys ? `Add !include ${problem.keys.map(k => `<${k}>`).join(', ')}`
                : `Add ${problem.insert.text.trim()}`
            const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix)
            action.diagnostics = [d]
            action.isPreferred = true
            action.edit = new vscode.WorkspaceEdit()
            action.edit.set(document.uri, problem.keys
                ? includeEdit(document, core.blockAt(document.getText(), problem.start), problem.keys)
                : [vscode.TextEdit.insert(document.positionAt(problem.insert.offset), problem.insert.text)])
            return [action]
        })
        const missing = problems.filter(p => p.keys)
        if (missing.length > 1 && diagnostics.some(d => d.code === 'missing-include')) {
            const all = new vscode.CodeAction('Add all missing !include', vscode.CodeActionKind.QuickFix)
            all.edit = new vscode.WorkspaceEdit()
            all.edit.set(document.uri, core.blocks(document.getText()).flatMap(b => includeEdit(document, b,
                [...new Set(missing.filter(p => p.start >= b.start && p.start <= b.end).flatMap(p => p.keys))])))
            actions.push(all)
        }
        return actions
    },
}

async function newDiagram() {
    const templates = Object.entries(require('./snippets/architecture.json'))
    const pick = await vscode.window.showQuickPick(
        templates.map(([label, t]) => ({ label, description: t.prefix[0], detail: t.description, body: t.body })),
        { placeHolder: 'Template of the new diagram', matchOnDetail: true })
    if (!pick) return
    let body = pick.body.join('\n')
    // Only the diagrams made of boxes and links have a layout engine
    if (body.startsWith('@startuml') && !/sequence|activity/.test(pick.description) && await supportsElk()) body = core.toggleElk(body)
    const document = await vscode.workspace.openTextDocument({ language: 'plantuml', content: '' })
    const editor = await vscode.window.showTextDocument(document)
    await editor.insertSnippet(new vscode.SnippetString(body))
}

/** Lets the user search an icon. Undefined when cancelled. */
function pickIcon(document) {
    return new Promise(resolve => {
        const pick = vscode.window.createQuickPick()
        pick.placeholder = 'Search an icon: s3, load balancer, kafka, user...'
        // alwaysShow: the search also finds synonyms, which the filter of the list would hide
        const search = (text) => pick.items = catalog().searchIcons(text, { libraries: libraries(document), limit: 100 })
            .map(i => ({ label: i.name, description: i.lib, detail: i.words.join(' '), alwaysShow: true, icon: i }))
        pick.onDidChangeValue(search)
        pick.onDidAccept(() => { resolve(pick.selectedItems[0]?.icon); pick.hide() })
        pick.onDidHide(() => { resolve(); pick.dispose() })
        pick.show()
    })
}

async function insertIcon() {
    const editor = vscode.window.activeTextEditor
    if (editor?.document.languageId !== 'plantuml' || !contextAt(editor.document, editor.selection.active)) {
        return vscode.window.showWarningMessage('Place the cursor inside a @startuml ... @enduml diagram first.')
    }
    const { document } = editor
    const icon = await pickIcon(document)
    if (!icon) return
    const { block, included } = contextAt(document, editor.selection.active)
    const line = document.lineAt(editor.selection.active).text.slice(0, editor.selection.active.character)
    const edits = includeEdit(document, block, catalog().missing(icon.key, included, libraries(document)))
    if (edits.length) await editor.edit(b => edits.forEach(e => b.insert(e.range.start, e.newText)))
    await editor.insertSnippet(new vscode.SnippetString(core.iconInsertion(icon, line)))
}

const AGENTS = {
    claude: { label: 'Claude Code', skills: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'skills') },
    codex: { label: 'Codex', skills: () => path.join(os.homedir(), '.agents', 'skills') },
}
const SKILL = 'plantuml-diagrams'
const skillFolder = (agent) => path.join(AGENTS[agent].skills(), SKILL)
const installedVersion = (agent) => {
    try { return fs.readFileSync(path.join(skillFolder(agent), 'version'), 'utf8') } catch { return undefined }
}

/** Copies the skill for an agent. The files keep the layout of the extension, so cli.js runs unchanged. */
function installSkill(agent, { extensionPath, extension }) {
    const target = skillFolder(agent)
    if (fs.existsSync(target) && installedVersion(agent) === undefined) {
        throw new Error(`${target} exists and was not created by this extension`)
    }
    for (const [from, to] of [['skill/SKILL.md', 'SKILL.md'], ...['cli.js', 'core.js', 'data/catalog.json', 'snippets/architecture.json'].map(f => [f, f])]) {
        fs.mkdirSync(path.dirname(path.join(target, to)), { recursive: true })
        fs.copyFileSync(path.join(extensionPath, from), path.join(target, to))
    }
    fs.writeFileSync(path.join(target, 'version'), extension.packageJSON.version)
}

async function installSkills(context) {
    const picks = await vscode.window.showQuickPick(
        Object.entries(AGENTS).map(([agent, { label }]) => ({ label, detail: skillFolder(agent), picked: true, agent })),
        { canPickMany: true, placeHolder: 'Install the diagram skill for' })
    if (!picks?.length) return
    try {
        picks.forEach(p => installSkill(p.agent, context))
        vscode.window.showInformationMessage(`Diagram skill installed for ${picks.map(p => p.label).join(' and ')}. Ask for a diagram in your own words.`)
    } catch (e) {
        vscode.window.showErrorMessage(`Diagram skill: ${e.message}`)
    }
}

/** Gives the skill the PlantUML that the preview extension uses. */
function plantumlEnv() {
    const config = vscode.workspace.getConfiguration('plantuml')
    if (config.get('render') === 'PlantUMLServer' && config.get('server')) return { PLANTUML_SERVER: config.get('server') }
    const bundled = path.join(vscode.extensions.getExtension('jebbs.plantuml')?.extensionPath ?? '', 'plantuml.jar')
    const jar = [config.get('jar'), bundled].find(j => j && path.isAbsolute(j) && fs.existsSync(j))
    return jar ? { PLANTUML_JAR: jar } : {}
}

const PLANTUML = '1.2026.10'
const PLANTUML_SHA256 = 'e9bc9e6b2eb715e8c0c929f3dcb5fc1923be13f37599b09c293c66d354e88686'

// PlantUML in JavaScript, for the page of the visual editor. Written by web/build.mjs
const ENGINE = path.join(__dirname, 'engine')
const hasEngine = () => vscode.workspace.getConfiguration('plantumlHelpers').get('engine', 'builtin') !== 'configured' && fs.existsSync(path.join(ENGINE, 'page.js'))
/** Whether it can draw a text: it reads no file and no address, and has the most used libraries only. */
function engineDraws(text) {
    if (!hasEngine()) return false
    const source = core.blankComments(text)
    if (/%load_json|%getenv|<img(?!:?[ \t]*data:)|^[ \t]*(?:@start(?:board|ditaa|dot|files)\b|ditaa\b|!import\b|!includeurl\b|!includesub\b|!theme[ \t].*\bfrom\b|sprite[ \t]+\$?\w+[ \t]+[^\s[{<])/im.test(source)) return false
    return [...source.matchAll(/^[ \t]*!include(?:_once|_many|def)?[ \t]+(.*)$/gm)].every(([, what]) => {
        const library = what.match(/^<([\w.-]+)\//)?.[1].toLowerCase()
        return library && fs.existsSync(path.join(ENGINE, `${library}.min.js`))
    })
}
/** The colour, font and logo for every diagram. A workspace that has its own keeps it. */
const brand = {
    get: () => vscode.workspace.getConfiguration('plantumlHelpers').get('brand'),
    set(value) {
        const all = vscode.workspace.getConfiguration('plantumlHelpers')
        return all.update('brand', value ?? undefined, all.inspect('brand')?.workspaceValue ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global)
    },
}
const WEB_EDITOR = 'https://malys.github.io/plantuml-helpers/'
/** A link that opens the file in the web editor: it holds the whole text, and nothing is sent. */
async function copyLink() {
    const document = vscode.window.activeTextEditor?.document
    if (document?.languageId !== 'plantuml') return vscode.window.showWarningMessage('Open a PlantUML file first.')
    await vscode.env.clipboard.writeText(await linkTo(WEB_EDITOR, document.getText(), path.basename(document.fileName)))
    vscode.window.showInformationMessage('Link copied. Whoever has it can read the whole file.')
}
const visualEditor = () => openVisualEditor({ catalog: catalog(), libraries, plantumlEnv, outline: true, brand, language: vscode.env.language,
    ...(hasEngine() ? { engine: { folder: ENGINE, draws: engineDraws }, themes: JSON.parse(fs.readFileSync(path.join(ENGINE, 'themes.json'), 'utf8')) } : {}) })

let elkWorksWith
/** Asks the configured PlantUML to draw one box with ELK: versions, servers and Java all matter. Only a success is remembered. */
async function supportsElk() {
    const env = plantumlEnv(), key = JSON.stringify(env)
    if (elkWorksWith === key) return true
    const result = await run(path.join(os.tmpdir(), 'elk.puml'), '@startuml\n!pragma layout elk\nclass A\n@enduml\n', 'svg', { ...process.env, ...env })
    if (result?.image) elkWorksWith = key
    return !!result?.image
}

/** Major version of Java, or 0 without Java. */
const javaVersion = () => new Promise(resolve => execFile('java', ['-version'], { windowsHide: true },
    (_error, stdout, stderr) => resolve(Number(`${stdout}${stderr}`.match(/version "(?:1\.)?(\d+)/)?.[1] ?? 0))))

/** Downloads a PlantUML with ELK and makes the preview use it. */
async function installPlantuml(context) {
    const java = await javaVersion()
    if (java < 17) {
        return vscode.window.showErrorMessage(`ELK needs Java 17 or later (${java ? `Java ${java} found` : 'Java was not found'}). Install it, for example from https://adoptium.net, then try again.`)
    }
    const install = 'Download'
    const answer = await vscode.window.showInformationMessage(`Install PlantUML ${PLANTUML}?`, { modal: true,
        detail: 'Downloads 28 MB from the PlantUML releases on GitHub, then sets "plantuml.jar" and "plantuml.render": "Local" in your user settings.' }, install)
    if (answer !== install) return
    try {
        const folder = context.globalStorageUri.fsPath, jar = path.join(folder, `plantuml-${PLANTUML}.jar`)
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Downloading PlantUML ${PLANTUML}...` }, async () => {
            const response = await fetch(`https://github.com/plantuml/plantuml/releases/download/v${PLANTUML}/plantuml-${PLANTUML}.jar`, { signal: AbortSignal.timeout(300000) })
            if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
            const content = Buffer.from(await response.arrayBuffer())
            if (crypto.createHash('sha256').update(content).digest('hex') !== PLANTUML_SHA256) throw new Error('the downloaded file is not the expected one')
            fs.mkdirSync(folder, { recursive: true })
            fs.writeFileSync(jar, content)
        })
        const config = vscode.workspace.getConfiguration('plantuml')
        await config.update('jar', jar, vscode.ConfigurationTarget.Global)
        await config.update('render', 'Local', vscode.ConfigurationTarget.Global)
        if (await supportsElk()) vscode.window.showInformationMessage(`PlantUML ${PLANTUML} is ready, with the ELK layout.`)
        else vscode.window.showWarningMessage('PlantUML is installed, but ELK still fails: check that no workspace setting overrides "plantuml.jar" or "plantuml.render".')
    } catch (e) {
        vscode.window.showErrorMessage(`PlantUML was not installed: ${e.message}`)
    }
}

/** Applies `transform` to the diagram under the cursor. Returns its new text, or undefined. */
async function rewrite(transform) {
    const editor = vscode.window.activeTextEditor
    const block = editor?.document.languageId === 'plantuml' && core.blockAt(editor.document.getText(), editor.document.offsetAt(editor.selection.active))
    if (!block) return void vscode.window.showWarningMessage('Place the cursor inside a @startuml ... @enduml diagram first.')
    // Windows files: the transformations only know \n, and VS Code restores the line ends of the document
    const before = block.text.replace(/\r\n/g, '\n'), after = transform(before)
    if (after === before) return after
    const { from, to, text } = block.text === before ? core.change(before, after) : { from: 0, to: block.text.length, text: after }
    const at = (offset) => editor.document.positionAt(block.start + offset)
    await editor.edit(b => b.replace(new vscode.Range(at(from), at(to)), text))
    return after
}

async function toggleElk(context) {
    let before
    const after = await rewrite(text => core.toggleElk(before = text))
    if (!after || after.length < before.length || engineDraws(after) || await supportsElk()) return
    const install = `Install PlantUML ${PLANTUML}`
    const answer = await vscode.window.showWarningMessage('The PlantUML in use cannot draw with ELK. The one bundled with the preview extension is too old.', install)
    if (answer === install) await installPlantuml(context)
}

async function cleanLayout() {
    let before
    const after = await rewrite(text => core.cleanLayout(before = text))
    if (after !== undefined && after === before) vscode.window.showInformationMessage('No manual placement in this diagram.')
}

/** The diagram under the cursor, or undefined after a warning. */
function currentDiagram() {
    const editor = vscode.window.activeTextEditor
    const block = editor?.document.languageId === 'plantuml' && core.blockAt(editor.document.getText(), editor.document.offsetAt(editor.selection.active))
    if (block) return { document: editor.document, block }
    vscode.window.showWarningMessage('Place the cursor inside a @startuml ... @enduml diagram first.')
}

const withProgress = (title, task) => vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, task)

/** Draws a diagram as a PNG, or throws. The engine of the extension runs in the visual editor, which opens if needed. */
async function drawPng(document, block) {
    if (engineDraws(block.text)) {
        if (vscode.window.activeTextEditor?.document !== document) await vscode.window.showTextDocument(document)
        return visualEditor().png(block.text.replace(/\r\n/g, '\n'))
    }
    // PlantUML silently cuts images above 4096 pixels by default
    const env = { PLANTUML_LIMIT_SIZE: '16384', ...process.env, ...plantumlEnv() }
    const result = await run(document.fileName, block.text, 'png', env)
    if (!result?.image) throw new Error(result?.error ?? 'no PlantUML found. Install Java, or set "plantuml.server".')
    return result.image
}

/** Writes the diagram under the cursor as a PNG, which carries its own code. */
async function exportPng() {
    const { document, block } = currentDiagram() ?? {}
    if (!block) return
    const { fileName } = document
    const target = await vscode.window.showSaveDialog({
        title: 'Export the diagram as PNG', filters: { PNG: ['png'] },
        defaultUri: vscode.Uri.file(path.join(path.dirname(path.resolve(fileName)), `${path.parse(fileName).name}.png`)),
    })
    if (!target) return
    let image
    try {
        image = await withProgress('Exporting the diagram...', () => drawPng(document, block))
        fs.writeFileSync(target.fsPath, image)
    } catch (e) {
        return vscode.window.showErrorMessage(`Diagram not exported: ${e.message}`)
    }
    if (!sourceOf(image)) return vscode.window.showWarningMessage('Diagram exported, but this PlantUML does not put the code in the image: keep the .puml file.')
    const show = 'Show in Folder'
    const answer = await vscode.window.showInformationMessage('Diagram exported. The image contains its code: whoever downloads it can read and edit the diagram.', show)
    if (answer === show) await vscode.commands.executeCommand('revealFileInOS', target)
}

/** Opens the code hidden in a PNG as a new document. `uri` comes from the explorer. */
async function openPng(uri) {
    const file = uri ?? (await vscode.window.showOpenDialog({ title: 'Open the code of a PNG', filters: { PNG: ['png'] } }))?.[0]
    if (!file) return
    let content
    try { content = sourceOf(fs.readFileSync(file.fsPath)) } catch (e) { return vscode.window.showErrorMessage(`${path.basename(file.fsPath)}: ${e.message}`) }
    if (!content) {
        return vscode.window.showWarningMessage(`${path.basename(file.fsPath)} has no PlantUML code. A screenshot or a resized image loses it: download the original image from the wiki.`)
    }
    await openCode(content)
}

/** Opens code as a new document, and returns it. */
async function openCode(content) {
    const document = await vscode.workspace.openTextDocument({ language: 'plantuml', content: `${content}\n` })
    await vscode.window.showTextDocument(document)
    const local = [...core.blankComments(content).matchAll(/^[ \t]*!include(?:_once|_many)?[ \t]+(?!<|https?:)(.+?)[ \t]*$/gm)].map(m => m[1])
    if (local.length) vscode.window.showWarningMessage(`This diagram also needs ${local.join(', ')}: save it next to these files.`)
    return document
}

// Where a diagram lives in Outline: { origin, id, attachment }. Names such as "Untitled-1" come back, so these documents are not saved
const untitled = new WeakMap()
/** Undefined for an unnamed diagram among others in a file: its position changes, and the wrong image would be replaced. */
function placeKey(document, block) {
    const name = block.text.match(/^[ \t]*@start\w+[ \t]+(\S.*)/)?.[1].trim()
    return core.blocks(document.getText()).length === 1 ? document.uri.toString() : name && `${document.uri}#${name}`
}
function placeOf(context, document, block) {
    const key = placeKey(document, block)
    if (!key) return
    if (!document.isUntitled) return context.globalState.get(`outline:${key}`)
    return untitled.get(document)?.key === key ? untitled.get(document).place : undefined
}
function rememberPlace(context, document, block, place) {
    const key = placeKey(document, block)
    if (key && document.isUntitled) untitled.set(document, { key, place })
    else if (key) return context.globalState.update(`outline:${key}`, place)
}

/** Runs `task` with the API key of this Outline: OUTLINE_API_KEY, or a key asked once and kept by VS Code in the keychain. Undefined when cancelled. */
async function withOutline(context, origin, title, task) {
    const secret = `outline:${origin}`, allowed = `outlineEnv:${origin}`
    let fromEnv = process.env.OUTLINE_API_KEY?.trim()
    for (let refused = false; ; refused = true) {
        const stored = await context.secrets.get(secret)
        // The server comes from a pasted link: the key of the environment only goes where the user agreed
        if (fromEnv && !stored && !context.globalState.get(allowed)) {
            const use = 'Use OUTLINE_API_KEY', other = 'Enter Another Key'
            const answer = await vscode.window.showWarningMessage(`Send the key in OUTLINE_API_KEY to ${origin}?`,
                { modal: true, detail: 'Accept only if this is your Outline server. You are asked once for each server.' }, use, other)
            if (!answer) return
            if (answer === use) await context.globalState.update(allowed, true)
        }
        const env = fromEnv && context.globalState.get(allowed) ? fromEnv : undefined
        fromEnv = undefined // one try
        let key = env || stored
        if (!key) {
            key = (await vscode.window.showInputBox({
                title: `API key for ${origin}`, password: true, ignoreFocusOut: true,
                prompt: `${refused ? 'Outline refused this key. ' : ''}Create one in Outline, in the API section of the settings. It is kept in the keychain of your system.`,
            }))?.trim()
            if (!key) return
        }
        try {
            const result = await withProgress(title, () => task(new Outline(origin, key)))
            if (key !== env) await context.secrets.store(secret, key)
            return result
        } catch (e) {
            if (e.status !== 401) throw e
            if (key !== env) await context.secrets.delete(secret)
        }
    }
}

async function askDocument() {
    const link = await vscode.window.showInputBox({
        title: 'Link of the Outline document', placeHolder: 'https://wiki.example.com/doc/architecture-Ab12Cd34Ef', ignoreFocusOut: true,
        validateInput: (value) => !value || parseLink(value) ? undefined : 'Open the document in Outline and copy its address: https://.../doc/...',
    })
    return link && parseLink(link)
}

const diagramItems = (diagrams) => diagrams.map(d => ({
    label: d.label || d.code.match(/^[ \t]*title[ \t]+(.+)/m)?.[1] || 'Diagram',
    detail: d.code.split('\n').slice(1).map(l => l.trim()).filter(l => l && !/^[!'<]/.test(l)).slice(0, 3).join(' | '), diagram: d,
}))

async function openFromOutline(context) {
    try {
        const place = await askDocument()
        const found = place && await withOutline(context, place.origin, 'Reading the document...', o => o.diagrams(place.id))
        if (!found) return
        const { diagrams, unreadable } = found
        if (!diagrams.length) {
            return vscode.window.showWarningMessage(unreadable ? `${unreadable} image(s) of this document could not be read. Check the permissions of the API key.`
                : 'No image of this document contains PlantUML code. A screenshot or a converted image loses it.')
        }
        const pick = diagrams.length === 1 ? { diagram: diagrams[0] } : await vscode.window.showQuickPick(diagramItems(diagrams), { placeHolder: 'Diagram to open' })
        if (!pick) return
        const document = await openCode(pick.diagram.code)
        await rememberPlace(context, document, core.blocks(document.getText())[0], { ...place, attachment: pick.diagram.attachment })
        visualEditor()
    } catch (e) {
        vscode.window.showErrorMessage(`Outline: ${e.message}`)
    }
}

/** Replaces the image the diagram comes from. Otherwise asks for the document, then for the image. */
async function sendToOutline(context) {
    const { document, block } = currentDiagram() ?? {}
    if (!block) return
    try {
        const image = await withProgress('Drawing the diagram...', () => drawPng(document, block))
        if (!sourceOf(image)) throw new Error('nothing was sent, because this PlantUML does not put the code in the image.')
        const name = (document.isUntitled ? '' : path.parse(document.fileName).name).replace(/[^\p{L}\p{N} _-]/gu, ' ').trim() || 'diagram'
        const send = ({ origin, id, attachment }) => withOutline(context, origin, 'Sending to Outline...',
            async o => await o.send(id, name, image, attachment) ?? { moved: true })
        let place = placeOf(context, document, block)
        let sent = place && await send(place)
        if (place && !sent) return
        if (sent?.moved) vscode.window.showWarningMessage('This image was replaced or removed in Outline since you opened it. Choose where to send yours.')
        if (!sent || sent.moved) {
            place = sent ? place : await askDocument()
            const found = place && await withOutline(context, place.origin, 'Reading the document...', o => o.diagrams(place.id))
            if (!found) return
            const pick = await vscode.window.showQuickPick([{ label: '$(add) Add at the end of the document' }, ...diagramItems(found.diagrams)],
                { placeHolder: `Add to "${found.document.title}", or replace one of its diagrams`, ignoreFocusOut: true })
            if (!pick) return
            place = { ...place, attachment: pick.diagram?.attachment }
            sent = await send(place)
            if (!sent) return
            if (sent.moved) throw new Error('nothing was sent, because the document is being changed. Try again.')
        }
        await rememberPlace(context, document, block, { ...place, attachment: sent.attachment })
        const open = 'Open'
        const answer = await vscode.window.showInformationMessage(`Diagram sent to "${sent.document.title}".`, open)
        if (answer === open) await vscode.env.openExternal(vscode.Uri.parse(`${place.origin}/doc/${place.id}`))
    } catch (e) {
        vscode.window.showErrorMessage(`Outline: ${e.message}`)
    }
}

/** Draws docker-compose, Kubernetes, SQL and OpenAPI files. Keycloak has its own questions. */
async function newFromFiles() {
    const picked = await vscode.window.showOpenDialog({ title: 'docker-compose, Kubernetes, SQL or OpenAPI files', canSelectMany: true, filters: { 'Project files': ['yml', 'yaml', 'sql', 'ddl', 'json'] } })
    if (!picked?.length) return
    try {
        const files = picked.map(f => ({ name: f.fsPath, text: fs.readFileSync(f.fsPath, 'utf8') }))
        if (imports.isKeycloak(files)) return await drawKeycloak(files)
        if (!fs.existsSync(path.join(ENGINE, 'yaml.js'))) throw new Error('this installation has no YAML reader.')
        const look = core.readBrand(brand.get()), { text } = imports.drawFiles(files, { yaml: require('./engine/yaml.js'), catalog: catalog() })
        const dressed = look ? core.blocks(text).map(b => core.setBrand(b.text, look)).join('\n\n') + '\n' : text
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'plantuml', content: dressed }))
        visualEditor()
    } catch (e) {
        vscode.window.showErrorMessage(`${picked.map(f => path.basename(f.fsPath)).join(', ')}: ${e.message}`)
    }
}

/** Draws the users, groups and roles of realms, from the JSON files that Keycloak exports or imports. */
async function newFromKeycloak() {
    const files = await vscode.window.showOpenDialog({ title: 'Export or import files of Keycloak', canSelectMany: true, filters: { JSON: ['json'] } })
    if (!files?.length) return
    try {
        await drawKeycloak(files.map(f => ({ name: f.fsPath, text: fs.readFileSync(f.fsPath, 'utf8') })))
    } catch (e) {
        vscode.window.showErrorMessage(`${files.map(f => path.basename(f.fsPath)).join(', ')}: ${e.message}`)
    }
}
async function drawKeycloak(files) {
    const realms = keycloak.parseRealms(files), choices = keycloak.choicesOf(realms)
    const chosen = choices.length ? await vscode.window.showQuickPick(choices.map(c => ({ ...c, picked: true })),
        { canPickMany: true, placeHolder: 'Clients whose roles are shown' }) : []
    if (!chosen) return
    const document = await vscode.workspace.openTextDocument({ language: 'plantuml', content: keycloak.drawRealms(realms, chosen, hasEngine() || await supportsElk()) })
    await vscode.window.showTextDocument(document)
    visualEditor()
}

async function generate(context) {
    const editor = vscode.window.activeTextEditor
    const current = editor?.document.languageId === 'plantuml' && !editor.document.isUntitled ? editor.document : undefined
    const description = await vscode.window.showInputBox({
        title: current ? `Change ${path.basename(current.fileName)} with AI` : 'Generate a diagram with AI',
        placeHolder: current ? 'Add a Redis cache between the API and the database' : 'C4 container diagram of this repository, with technology icons',
        ignoreFocusOut: true,
    })
    if (!description) return
    const setting = vscode.workspace.getConfiguration('plantumlHelpers').get('agent', 'ask')
    const agent = AGENTS[setting] ? setting : (await vscode.window.showQuickPick(
        Object.entries(AGENTS).map(([id, { label }]) => ({ label, id })), { placeHolder: 'Generate with' }))?.id
    if (!agent) return
    try {
        installSkill(agent, context)
    } catch (e) {
        return vscode.window.showErrorMessage(`Diagram skill: ${e.message}`)
    }
    if (current) await current.save()
    const folder = vscode.workspace.getWorkspaceFolder(editor?.document.uri ?? vscode.Uri.file('/')) ?? vscode.workspace.workspaceFolders?.[0]
    // The agent is the process of the terminal: no shell, so nothing in the description can be run as a command
    vscode.window.createTerminal({
        name: `Diagram - ${AGENTS[agent].label}`,
        cwd: folder?.uri,
        env: plantumlEnv(),
        shellPath: agent,
        shellArgs: [`Use the ${SKILL} skill. ${current ? `Edit the diagram ${current.fileName}` : 'Create a diagram'}: ${description}`],
    }).show()
}

function activate(context) {
    // The skill follows the version of the extension once installed
    for (const agent of Object.keys(AGENTS)) {
        const version = installedVersion(agent)
        if (version === undefined || version === context.extension.packageJSON.version) continue
        try { installSkill(agent, context) } catch (e) { console.error('plantuml-helpers: skill not updated', e) }
    }
    const collection = vscode.languages.createDiagnosticCollection('plantuml-helpers')
    const timers = new Map()
    const later = (document) => {
        if (document.languageId !== 'plantuml') return
        const key = document.uri.toString()
        clearTimeout(timers.get(key))
        timers.set(key, setTimeout(() => { timers.delete(key); lintDocument(document, collection) }, 300))
    }
    vscode.workspace.textDocuments.forEach(later)
    context.subscriptions.push(
        collection,
        { dispose: () => timers.forEach(clearTimeout) },
        vscode.languages.registerCompletionItemProvider(SELECTOR, completion, '<', '/', '$'),
        vscode.languages.registerSignatureHelpProvider(SELECTOR, signatureHelp, '(', ','),
        vscode.languages.registerHoverProvider(SELECTOR, hover),
        vscode.languages.registerCodeActionsProvider(SELECTOR, quickFix, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
        vscode.workspace.onDidOpenTextDocument(later),
        vscode.workspace.onDidChangeTextDocument(e => later(e.document)),
        vscode.workspace.onDidCloseTextDocument(d => {
            clearTimeout(timers.get(d.uri.toString()))
            collection.delete(d.uri)
        }),
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('plantumlHelpers')) vscode.workspace.textDocuments.forEach(later)
        }),
        vscode.commands.registerCommand('plantumlHelpers.newDiagram', newDiagram),
        vscode.commands.registerCommand('plantumlHelpers.newFromKeycloak', newFromKeycloak),
        vscode.commands.registerCommand('plantumlHelpers.newFromFiles', newFromFiles),
        vscode.commands.registerCommand('plantumlHelpers.copyLink', copyLink),
        vscode.commands.registerCommand('plantumlHelpers.insertIcon', insertIcon),
        vscode.commands.registerCommand('plantumlHelpers.visualEditor', () => void visualEditor()),
        vscode.commands.registerCommand('plantumlHelpers.toggleElk', () => toggleElk(context)),
        vscode.commands.registerCommand('plantumlHelpers.cleanLayout', cleanLayout),
        vscode.commands.registerCommand('plantumlHelpers.toggleStyle', () => rewrite(core.toggleStyle)),
        vscode.commands.registerCommand('plantumlHelpers.installPlantuml', () => installPlantuml(context)),
        vscode.commands.registerCommand('plantumlHelpers.exportPng', exportPng),
        vscode.commands.registerCommand('plantumlHelpers.openPng', openPng),
        vscode.commands.registerCommand('plantumlHelpers.openFromOutline', () => openFromOutline(context)),
        vscode.commands.registerCommand('plantumlHelpers.sendToOutline', () => sendToOutline(context)),
        vscode.commands.registerCommand('plantumlHelpers.generate', () => generate(context)),
        vscode.commands.registerCommand('plantumlHelpers.installSkill', () => installSkills(context)),
        vscode.commands.registerCommand('plantumlHelpers.update', () => update(context, true)),
    )
    void update(context)
}

module.exports = { activate }
