'use strict'
const vscode = require('vscode')
const core = require('./core.js')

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
            return Object.entries(catalog().libs).flatMap(([lib, { files }]) => Object.keys(files).map(file => {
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
            const keys = catalog().missing(macro.key, included)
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
    const document = await vscode.workspace.openTextDocument({ language: 'plantuml', content: '' })
    const editor = await vscode.window.showTextDocument(document)
    await editor.insertSnippet(new vscode.SnippetString(pick.body.join('\n')))
}

function activate(context) {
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
    )
}

module.exports = { activate }
