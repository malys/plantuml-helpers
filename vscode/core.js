// Pure logic: no dependency on the `vscode` module, so it runs in plain Node tests.
'use strict'

const REGEX_INCLUDE = /^[ \t]*!include(?:url|_once|_many)?[ \t]+(.+?)[ \t]*$/gm
const REGEX_CALL = /^[ \t]*([A-Za-z]\w*)[ \t]*\(/
const REGEX_BRACES = /^(?:(?:\w+_)?Boundary|(?:Deployment_)?Node(?:_[LR])?|(?!Add|Update|AWSGroup)\w+Group|Cluster|Namespace)$/
const REGEX_TEXT_PARAM = /label|descr|techn|title|text|type|name/i
const DEFAULT_LIBRARIES = ['C4', 'awslib14', 'azure', 'gcp1', 'k8s']

/** The @start...@end block holding `offset`, or null. */
function blockAt(text, offset) {
    return blocks(text).find(b => offset >= b.start && offset <= b.end) ?? null
}

function blocks(text) {
    const found = []
    let start = -1
    for (const m of text.matchAll(/^[ \t]*@(start|end)[a-z]+.*$/gm)) {
        if (m[1] === 'start') {
            if (start >= 0) found.push({ start, end: m.index })
            start = m.index
        } else if (start >= 0) {
            found.push({ start, end: m.index + m[0].length })
            start = -1
        }
    }
    if (start >= 0) found.push({ start, end: text.length })
    return found.map(b => ({ ...b, text: text.slice(b.start, b.end) }))
}

/** Replaces comments with blanks: offsets do not move. */
const blankComments = (text) => text
    .replace(/\/'[\s\S]*?'\//g, c => c.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*'.*$/gm, c => ' '.repeat(c.length))

class Catalog {
    constructor(data) {
        this.libs = data.libs
        this.links = data.links ?? {}
        this.themes = data.themes ?? []
        this.byName = new Map() // macro name -> [{ name, kind, key, lib, signatures }]
        this.byBase = new Map() // file base name -> ['lib/file']
        for (const [lib, { files }] of Object.entries(this.libs)) {
            this.libs[lib].common = Object.keys(files).find(f => /^[^/]*common$/i.test(f))
            for (const [file, { m = [] }] of Object.entries(files)) {
                const key = `${lib}/${file}`
                push(this.byBase, file.split('/').pop(), key)
                for (const [name, kind, params] of m) {
                    const known = this.byName.get(name)?.find(x => x.key === key)
                    if (known) known.signatures.push(params)
                    else push(this.byName, name, { name, kind, key, lib, signatures: [params] })
                }
            }
        }
    }

    /** What the includes of a block bring in: { keys: Set of 'lib/file', libs: Set, opaque: has unknown files } */
    included(blockText) {
        const keys = new Set(), libs = new Set()
        let opaque = false
        const visit = (key) => {
            if (keys.has(key)) return
            keys.add(key)
            libs.add(key.split('/')[0])
            for (const dep of this.file(key)?.d ?? []) visit(this.resolve(dep))
        }
        for (const m of blankComments(blockText).matchAll(REGEX_INCLUDE)) {
            const std = m[1].match(/^<(.+)>$/)
            if (std) {
                const key = this.resolve(std[1].replace(/\.puml$/, ''))
                visit(key)
                if (/(^|\/)all$/.test(key)) {
                    const folder = key.slice(0, -3)
                    const [lib] = key.split('/')
                    for (const f of Object.keys(this.libs[lib]?.files ?? {})) {
                        if (`${lib}/${f}`.startsWith(folder)) keys.add(`${lib}/${f}`)
                    }
                }
            } else {
                // Remote or local copy of a library file: recognised by its name
                const same = this.byBase.get(m[1].split(/[\\/]/).pop().replace(/\.puml$/, ''))
                if (same && /^https?:/.test(m[1])) same.forEach(visit)
                else opaque = true
            }
        }
        return { keys, libs, opaque }
    }

    /** awslib/Compute/EC2 -> awslib14/Compute/EC2 */
    resolve(key) {
        const [lib, ...rest] = key.split('/')
        return [this.links[lib] ?? lib, ...rest].join('/')
    }

    file(key) {
        const i = key.indexOf('/')
        return this.libs[key.slice(0, i)]?.files[key.slice(i + 1)]
    }

    /** Files to include, in order, before a macro of `key` works. */
    missing(key, included) {
        const [lib] = key.split('/')
        const common = this.libs[lib].common
        return [...new Set([...(common ? [`${lib}/${common}`] : []), key])].filter(k => !included.keys.has(k))
    }

    /** One macro per name: a library the diagram already includes wins, then the order of `libraries`. */
    macros(included, libraries = DEFAULT_LIBRARIES) {
        const order = [...included.libs, ...libraries.map(l => this.links[l] ?? l)]
        const found = new Map()
        for (const lib of new Set(order)) {
            for (const [file, { m = [] }] of Object.entries(this.libs[lib]?.files ?? {})) {
                for (const [name] of m) {
                    if (found.has(name)) continue
                    found.set(name, this.find(name, included, [lib]) )
                }
            }
        }
        return [...found.values()]
    }

    /** Best definition of a macro name: already included first, then by library order. */
    find(name, included, libraries = DEFAULT_LIBRARIES) {
        const all = this.byName.get(name) ?? []
        const order = [...included.libs, ...libraries.map(l => this.links[l] ?? l)]
        return all.find(m => included.keys.has(m.key)) ??
            all.filter(m => order.includes(m.lib)).sort((a, b) => order.indexOf(a.lib) - order.indexOf(b.lib))[0]
    }
}

function push(map, key, value) {
    if (map.has(key)) map.get(key).push(value)
    else map.set(key, [value])
}

/** Offset in `blockText` where a new !include goes: after the last one, else after the @start line. */
function includeOffset(blockText) {
    const last = [...blankComments(blockText).matchAll(REGEX_INCLUDE)].pop()
    const from = last ? last.index : 0
    const eol = blockText.indexOf('\n', from)
    return eol < 0 ? blockText.length : eol + 1
}

/** Splits on commas outside quotes and parentheses. `closed` tells whether the parenthesis was closed. */
function splitArgs(text) {
    const args = ['']
    let depth = 0, quote = false
    for (const c of text) {
        if (c === '"') quote = !quote
        else if (!quote) {
            if (c === '(') depth++
            else if (c === ')' && depth-- === 0) return { args: args.map(a => a.trim()), closed: true }
            else if (c === ',' && depth === 0) { args.push(''); continue }
        }
        args[args.length - 1] += c
    }
    return { args: args.map(a => a.trim()), closed: false }
}

const paramsOf = (signature) => signature ? splitArgs(signature).args : []
const paramName = (param) => param.split('=')[0].trim()

/** Snippet inserting a call: mandatory parameters, plus technology and description which make a good diagram. */
function callSnippet(macro, { sequence = false } = {}) {
    const escape = (s) => s.replace(/[\\$}]/g, '\\$&')
    if (macro.kind === 'c') return escape(macro.name)
    let stop = 0
    const args = paramsOf(macro.signatures[0])
        .filter(p => !p.includes('=') || /^\$(techn|descr)$/.test(paramName(p)) || /^g_label$/.test(paramName(p)))
        .map(p => {
            const name = paramName(p).replace(/^\$|^[a-z]_/, '')
            const value = p.includes('=') ? p.split('=').slice(1).join('=').trim().replace(/^"|"$/g, '') : ''
            const hole = `\${${++stop}:${escape(value || name)}}`
            return REGEX_TEXT_PARAM.test(name) ? `"${hole}"` : hole
        })
    const call = `${escape(macro.name)}(${args.join(', ')})`
    if (!REGEX_BRACES.test(macro.name)) return call
    return sequence && /Boundary$/.test(macro.name) ? `${call}\n\t$0\nBoundary_End()` : `${call} {\n\t$0\n}`
}

/** The macro call the cursor is in: { name, index, arg }, or null. `line` is the text before the cursor. */
function callAt(line) {
    const stack = []
    let quote = false
    for (let i = 0; i < line.length; i++) {
        const c = line[i]
        if (c === '"') quote = !quote
        else if (!quote && c === '(') stack.push(i)
        else if (!quote && c === ')') stack.pop()
    }
    if (!stack.length) return null
    const open = stack.pop()
    const name = line.slice(0, open).match(/([A-Za-z]\w*)\s*$/)?.[1]
    if (!name) return null
    const { args } = splitArgs(line.slice(open + 1))
    return { name, index: args.length - 1, arg: args[args.length - 1], quote }
}

/** Parameter the cursor is on, following C4 named arguments ($tags="..."). */
function activeParameter(signature, call) {
    const params = paramsOf(signature)
    const named = call.arg.match(/^(\$\w+)\s*=/)?.[1]
    return named ? params.findIndex(p => paramName(p) === named) : call.index
}

/**
 * Problems of every diagram of `text`:
 * { code, message, start, end, severity: 'warning' | 'info', keys?: files to include, insert?: { offset, text } }
 */
function lint(text, catalog, libraries = DEFAULT_LIBRARIES) {
    return blocks(text).flatMap(b => lintBlock(b, catalog, libraries))
}

function lintBlock(block, catalog, libraries) {
    const problems = []
    // Bodies of local procedures are templates, not diagram content
    const source = blankComments(block.text)
        .replace(/^[ \t]*!(?:unquoted\s+|final\s+)*(procedure|function|definelong)\b[\s\S]*?^[ \t]*!end\s?\1/gm, s => s.replace(/[^\n]/g, ' '))
    const local = new Set([...block.text.matchAll(/^[ \t]*!(?:unquoted\s+|final\s+)*(?:procedure|function|define|definelong)\s+(\w+)/gm)].map(m => m[1]))
    // Loops, variables and unknown files may create elements this linter cannot see
    const included = catalog.included(block.text)
    const dynamic = included.opaque || /^[ \t]*!(?:foreach|while|\$\w+\s*=|import|includesub|includedef)/m.test(source) || local.size > 0
    const isC4 = included.keys.has('C4/C4_Context')
    const declared = new Map(), uses = []
    const add = (code, severity, message, start, length, extra) => problems.push(
        { code, severity, message, start: block.start + start, end: block.start + start + length, ...extra })

    let offset = 0
    for (const line of source.split('\n')) {
        const at = offset
        offset += line.length + 1
        for (const m of line.matchAll(/\bas[ \t]+"?(\w+)/g)) declared.set(m[1], declared.get(m[1]) ?? -1)
        const plain = line.match(/^[ \t]*(?:actor|agent|artifact|boundary|cloud|component|container|control|database|entity|file|folder|frame|interface|node|package|participant|queue|rectangle|stack|storage|usecase)[ \t]+(\w+)[ \t]*(?:[{#<[]|$)/)
        if (plain) declared.set(plain[1], declared.get(plain[1]) ?? -1)

        const call = line.match(REGEX_CALL)
        if (!call || local.has(call[1])) continue
        const name = call[1]
        const start = at + line.indexOf(name)
        const { args, closed } = splitArgs(line.slice(call[0].length))
        const defined = catalog.byName.get(name)
        if (!defined || !closed) continue

        const inScope = defined.some(d => included.keys.has(d.key))
        // `name(alias, "Label"` or `Rel(a, b, "Label"`: a macro call, not a class method
        const looksLikeMacro = /^\w+$/.test(args[0]) && args.slice(1).some(a => a.startsWith('"'))
        if (!inScope && !included.opaque && looksLikeMacro) {
            const macro = catalog.find(name, included, libraries)
            if (macro) {
                const keys = catalog.missing(macro.key, included)
                add('missing-include', 'warning', `${name} needs !include ${keys.map(k => `<${k}>`).join(' and ')}`, start, name.length, { keys })
            }
        }
        const macro = catalog.find(name, included, libraries)
        const params = macro ? paramsOf(macro.signatures[0]).map(paramName) : []
        const ends = params.flatMap((p, i) => /^\$(from|to)$/.test(p) ? [i] : [])
        if (ends.length === 2) {
            for (const i of ends) {
                if (/^\w+$/.test(args[i] ?? '')) uses.push({ alias: args[i], start: at + line.indexOf(args[i], call[0].length - 1), from: i === ends[0] })
            }
            continue
        }
        if (/^(\$|[a-z]_)?alias$/.test(params[0] ?? '') && /^\w+$/.test(args[0])) {
            if (declared.has(args[0]) && !dynamic) {
                add('duplicate-alias', 'warning', `Alias "${args[0]}" is already used`, at + line.indexOf(args[0], call[0].length - 1), args[0].length)
            }
            declared.set(args[0], start)
        }
        if (macro?.lib === 'C4' && /^(Container|Component)(Db|Queue)?$/.test(name)) {
            const techn = args.find(a => /^\$techn\s*=/.test(a))?.replace(/^\$techn\s*=\s*/, '') ?? (args[2]?.startsWith('$') ? '' : args[2])
            if (!techn || techn === '""') add('c4-technology', 'info', `${name} "${args[0]}" has no technology: C4 recommends one`, start, name.length)
        }
    }
    if (!dynamic && isC4) {
        for (const u of uses) {
            if (!declared.has(u.alias)) add('unknown-alias', 'warning', `Alias "${u.alias}" is not declared in this diagram`, u.start, u.alias.length)
        }
        const legend = /^[ \t]*(?:SHOW_LEGEND|SHOW_FLOATING_LEGEND|LAYOUT_WITH_LEGEND|legend)\b/m
        const end = block.text.match(/\n([ \t]*)@end[a-z]+[^\n]*$/)
        if (end && declared.size > 0 && !legend.test(source)) {
            const line = block.text.indexOf('\n')
            add('c4-legend', 'info', 'C4 diagram without a legend', 0, line, { insert: { offset: block.start + end.index + 1, text: 'SHOW_LEGEND()\n' } })
        }
        if (declared.size > 0 && !/^[ \t]*title\b/m.test(source)) {
            add('c4-title', 'info', 'C4 diagram without a title', 0, block.text.indexOf('\n'),
                { insert: { offset: block.start + includeOffset(block.text), text: 'title Diagram title\n' } })
        }
    }
    return problems
}

module.exports = { Catalog, DEFAULT_LIBRARIES, blockAt, blocks, includeOffset, splitArgs, paramsOf, paramName, callSnippet, callAt, activeParameter, lint }
