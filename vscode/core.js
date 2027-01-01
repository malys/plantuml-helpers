// Pure logic: no dependency on the `vscode` module, so it runs in plain Node tests.
'use strict'

const REGEX_INCLUDE = /^[ \t]*!include(?:url|_once|_many)?[ \t]+(.+?)[ \t]*$/gm
const REGEX_CALL = /^[ \t]*([A-Za-z]\w*)[ \t]*\(/
const REGEX_BRACES = /^(?:(?:\w+_)?Boundary|(?:Deployment_)?Node(?:_[LR])?|(?!Add|Update|AWSGroup)\w+Group|Cluster|Namespace)$/
const REGEX_TEXT_PARAM = /label|descr|techn|title|text|type|name/i
const REGEX_ALIAS_PARAM = /^(?:\$|[a-z]?_)?alias$/
const DEFAULT_LIBRARIES = ['C4', 'awslib14', 'azure', 'gcp', 'k8s']
/** Order of the icon libraries in a search, after the ones of the settings. */
const ICON_LIBRARIES = ['logos', 'tupadr3', 'kubernetes', 'elastic', 'cloudogu', 'office', 'material7', 'bootstrap']
/** Older versions of a library, or macros that fail with PlantUML 1.2026.10: only searched when asked for. */
const HIDDEN_LIBRARIES = ['aws', 'awslib10', 'awslib20', 'gcp2026', 'ibm', 'bootstrap1.12.1']
/** Libraries built on the common file of another one, which their files neither include nor mention. */
const BORROWED_COMMON = { office: 'tupadr3/common', osa: 'aws/common' }
/** Short names people use, against the official names of the icons. */
const SYNONYMS = {
    s3: 'simple storage service', sqs: 'simple queue service', sns: 'simple notification service',
    ses: 'simple email service', elb: 'elastic load balancing', alb: 'application load balancer',
    nlb: 'network load balancer', eks: 'elastic kubernetes service', ecs: 'elastic container service',
    ecr: 'elastic container registry', iam: 'identity access management', kms: 'key management service',
    aks: 'azure kubernetes service', gke: 'kubernetes engine', gcs: 'cloud storage', k8s: 'kubernetes',
    postgres: 'postgresql',
}

/** One look for every type of diagram. C4 and cloud macros keep the colours of their elements. */
const STYLE = `<style>
root {
  FontColor #1E293B
}
element {
  BackgroundColor #EFF6FF
  LineColor #3B82F6
  RoundCorner 8
}
group {
  BackgroundColor #F8FAFC
  LineColor #94A3B8
}
arrow {
  LineColor #64748B
}
note {
  BackgroundColor #FEF9C3
  LineColor #EAB308
}
circle, activityBar {
  BackgroundColor #1E293B
  LineColor #1E293B
}
</style>`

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

/** One level of indentation, as the text already has it outside <style>. */
const stepOf = (lines) => lines.join('\n').replace(/^[ \t]*<style>[\s\S]*?<\/style>/gm, '').match(/^([ \t]+)\S/m)?.[1] ?? '\t'

class Catalog {
    constructor(data) {
        this.libs = data.libs
        this.links = data.links ?? {}
        this.themes = data.themes ?? []
        this.byName = new Map() // macro name -> [{ name, kind, key, lib, signatures }]
        this.byBase = new Map() // file base name -> ['lib/file']
        for (const [lib, { files }] of Object.entries(this.libs)) {
            const common = Object.keys(files).find(f => /^[^/]*common$/i.test(f))
            this.libs[lib].common = common ? `${lib}/${common}` : BORROWED_COMMON[lib]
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

    /** What the includes of a block bring in: { keys: Set of 'lib/file', libs: Set, names: library -> name used by the diagram, opaque: has unknown files } */
    included(blockText) {
        const keys = new Set(), libs = new Set(), names = new Map()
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
                names.set(key.split('/')[0], std[1].split('/')[0])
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
        return { keys, libs, names, opaque }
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

    /**
     * Files to include, in order, before a macro of `key` works. Uses the library name of the diagram, else the
     * one of `libraries`, else an alias: an alias such as <gcp/...> also works with PlantUML versions that do not know <gcp1/...>.
     */
    missing(key, included, libraries = DEFAULT_LIBRARIES) {
        const [lib] = key.split('/')
        const name = included.names.get(lib) ?? libraries.find(l => l === lib || this.links[l] === lib) ??
            Object.keys(this.links).find(l => this.links[l] === lib) ?? lib
        const common = this.libs[lib].common
        return [...new Set([...(common ? [common] : []), key])].filter(k => !included.keys.has(k))
            .map(k => k.startsWith(`${lib}/`) ? name + k.slice(lib.length) : k)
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

    /** One entry per icon: { name, lib, key, macro?, sprite?, words } */
    icons() {
        return this._icons ??= Object.entries(this.libs).flatMap(([lib, { files, common }]) =>
            Object.entries(files).flatMap(([file, { m = [], s = [] }]) => {
                const key = `${lib}/${file}`
                if (key === common || lib === 'C4') return []
                const icon = (name, rest) => ({ name, lib, key, words: words(`${file.split('/').pop()} ${name}`), ...rest })
                const usable = m.map(([name]) => this.byName.get(name).find(x => x.key === key)).find(x =>
                    x.kind === 'p' && !x.name.endsWith('Participant') && !/\bthis\b/.test(x.signatures[0]) &&
                    paramsOf(bestSignature(x)).some(p => REGEX_ALIAS_PARAM.test(paramName(p))))
                if (usable && s.length < 10) return [icon(usable.name, { macro: usable, sprite: s[0] })]
                // Two sprites or so are variants of one icon, many are a collection
                return (s.length < 10 ? s.slice(0, 1) : s).map(sprite => icon(sprite, { sprite }))
            }))
    }

    /** Icons matching every word of the query, best first. */
    searchIcons(query, { libraries = DEFAULT_LIBRARIES, only, limit = 50 } = {}) {
        const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
        if (!terms.length) return []
        const order = [...libraries, ...ICON_LIBRARIES].map(l => this.links[l] ?? l)
        const rank = (lib) => order.includes(lib) ? order.indexOf(lib) : order.length
        const wanted = only && (this.links[only] ?? only)
        const variants = [terms, terms.flatMap(t => SYNONYMS[t]?.split(' ') ?? t)]
        const found = []
        for (const icon of this.icons()) {
            if (wanted ? icon.lib !== wanted : HIDDEN_LIBRARIES.includes(icon.lib) && !order.includes(icon.lib)) continue
            const joined = icon.words.join('')
            const score = Math.min(...variants.map(v => {
                if (!v.every(t => icon.words.some(w => w.startsWith(t)) || (t.length > 3 && joined.includes(t)))) return Infinity
                // Extra words mean a more specific icon than what was asked
                const extra = icon.words.filter(w => !v.some(t => w.startsWith(t))).length
                return extra * 10 + (v.every(t => icon.words.includes(t)) ? 0 : 100)
            }))
            if (score < Infinity) found.push([score + rank(icon.lib) * 3, icon])
        }
        return found.sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length).slice(0, limit).map(f => f[1])
    }
}

/** 'SimpleStorageService' -> simple, storage, service. Prefixes that only repeat the library are dropped. */
function words(text) {
    const found = text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
        .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    return [...new Set(found)].filter(w => !['off', 'ma', 'mdi', 'bi', 'fa', 'fa5', 'fa6', 'dev', 'dev2', 'gov', 'sprite', 'legacy'].includes(w))
}

/** The overload with an alias and a label: some libraries start with a bare sprite. */
const bestSignature = (macro) => macro.signatures.find(s => {
    const names = paramsOf(s).map(paramName)
    return names.some(n => REGEX_ALIAS_PARAM.test(n)) && names.some(n => /label$/.test(n))
}) ?? macro.signatures[0]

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

const isContainer = (macro) => REGEX_BRACES.test(macro.name)

/** Snippet inserting a call: mandatory parameters, plus technology and description which make a good diagram. */
function callSnippet(macro, { sequence = false } = {}) {
    const escape = (s) => s.replace(/[\\$}]/g, '\\$&')
    if (macro.kind === 'c') return escape(macro.name)
    let stop = 0
    const args = paramsOf(bestSignature(macro))
        .filter(p => !p.includes('=') || /^\$(techn|descr)$/.test(paramName(p)) || /^g_label$/.test(paramName(p)))
        .map(p => {
            const name = paramName(p).replace(/^\$|^[a-z]?_/, '')
            const value = p.includes('=') ? p.split('=').slice(1).join('=').trim().replace(/^"|"$/g, '') : ''
            const hole = `\${${++stop}:${escape(value || { color: 'black', scale: '1', shape: 'rectangle' }[name] || name)}}`
            return REGEX_TEXT_PARAM.test(name) ? `"${hole}"` : hole
        })
    const call = `${escape(macro.name)}(${args.join(', ')})`
    if (!isContainer(macro)) return call
    return sequence && /Boundary$/.test(macro.name) ? `${call}\n\t$0\nBoundary_End()` : `${call} {\n\t$0\n}`
}

/** Snippet placing an icon in a diagram, with its macro or as a rectangle around its sprite. */
const iconSnippet = (icon) => icon.macro ? callSnippet(icon.macro)
    : `rectangle "<\\$${icon.sprite}>\\\\n\${2:${icon.words.join(' ')}}" as \${1:alias}`

/** What to insert for an icon after `line`: its sprite inside a C4 call, else a whole element. */
function iconInsertion(icon, line) {
    const call = callAt(line)
    if (!call || !icon.sprite) return iconSnippet(icon)
    if (/^\$sprite\s*=\s*"?$/.test(call.arg)) return call.arg.endsWith('"') ? icon.sprite : `"${icon.sprite}"`
    return `${call.arg || !/,\s*$/.test(line) ? ', ' : /\s$/.test(line) ? '' : ' '}\\$sprite="${icon.sprite}"`
}

/** Text a snippet leaves when accepted without typing anything. */
function expand(snippet) {
    const values = {}
    return snippet
        .replace(/(?<!\\)\$\{(\d+):((?:\\.|[^}\\])*)\}/g, (_, n, value) => values[n] = value)
        .replace(/(?<!\\)\$(\d+)/g, (_, n) => values[n] ?? '')
        .replace(/\\([\\$}])/g, '$1')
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
                const keys = catalog.missing(macro.key, included, libraries)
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
        if (REGEX_ALIAS_PARAM.test(params[0] ?? '') && /^\w+$/.test(args[0])) {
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

const REGEX_PRAGMA = /^[ \t]*!pragma[ \t]+layout[ \t]+(\w+)[^\n]*\n/m
/** Switches a diagram between ELK and the default engine of PlantUML. */
function toggleElk(blockText) {
    const engine = blockText.match(REGEX_PRAGMA)?.[1]
    const text = blockText.replace(REGEX_PRAGMA, '')
    return engine === 'elk' ? text : text.replace(/\n/, '\n!pragma layout elk\n')
}

const usesElk = (blockText) => blockText.match(REGEX_PRAGMA)?.[1] === 'elk'

/** Adds the common style after the includes, or removes it. */
function toggleStyle(blockText) {
    if (blockText.includes(STYLE)) return blockText.replace(`${STYLE}\n`, '')
    blockText = setBrand(blockText, null)
    const at = includeOffset(blockText)
    return `${blockText.slice(0, at)}${STYLE}\n${blockText.slice(at)}`
}

const REGEX_THEME = /^[ \t]*!theme[ \t]+(\S+)[^\n]*\n/m
/** The theme that gives its colours to a diagram. The common style hides all the colours of a theme. */
const themeOf = (blockText) => blockText.includes(STYLE) || hasBrand(blockText) ? '' : blockText.match(REGEX_THEME)?.[1] ?? ''
/** Sets the theme, or removes it when `name` is empty. After the includes: C4 would replace its colours. */
function setTheme(blockText, name) {
    const text = (name ? setBrand(blockText, null) : blockText).replace(new RegExp(REGEX_THEME, 'gm'), '').replace(name ? `${STYLE}\n` : '', ''), at = includeOffset(text)
    return name ? `${text.slice(0, at)}!theme ${name}\n${text.slice(at)}` : text
}

const REGEX_BRAND = /^' brand: begin\n[\s\S]*?^' brand: end\n/m
const hasBrand = (blockText) => REGEX_BRAND.test(blockText)
/** The colours, the font and the logo of a company, as they can be written in a diagram, or null. Never trust where they come from. */
function readBrand(value) {
    const { color, font = '', logo = '' } = value ?? {}
    if (!/^#[0-9a-f]{6}$/i.test(color ?? '')) return null
    return { color, font: /^[\p{L}\d _-]{1,40}$/u.test(font) ? font : '', logo: /^data:image\/png;base64,[\w+/=]{1,80000}$/.test(logo) ? logo : '' }
}
/** Gives a diagram the look of a company instead of any other, or removes it when `brand` is null. */
function setBrand(blockText, brand) {
    const text = blockText.replace(REGEX_BRAND, '')
    brand = readBrand(brand)
    if (!brand) return text
    const mix = (share) => `#${[1, 3, 5].map(i => Math.round(255 - (255 - parseInt(brand.color.slice(i, i + 2), 16)) * share).toString(16).padStart(2, '0')).join('').toUpperCase()}`
    const style = STYLE.replace('#EFF6FF', mix(.1)).replace('#3B82F6', brand.color).replace('#F8FAFC', mix(.03)).replace('#94A3B8', mix(.5)).replace('#64748B', mix(.75))
        .replace('  FontColor #1E293B\n', `  FontColor #1E293B\n${brand.font ? `  FontName ${brand.font}\n` : ''}`)
    const bare = setTheme(text, '').replace(`${STYLE}\n`, ''), at = includeOffset(bare)
    return `${bare.slice(0, at)}' brand: begin\n${style}\n${brand.logo ? `left header <img:${brand.logo}>\n` : ''}' brand: end\n${bare.slice(at)}`
}

const REGEX_TITLE = /^[ \t]*title[ \t]+(\S.*)$/m
const titleOf = (blockText) => blockText.match(REGEX_TITLE)?.[1].trim() ?? (/^[ \t]*title[ \t]*$/m.test(blockText) ? ' ' : '')
function setTitle(blockText, title) {
    const line = `title ${title.replace(/\s*\n\s*/g, '\\n').trim()}`, at = includeOffset(blockText)
    return REGEX_TITLE.test(blockText) ? blockText.replace(REGEX_TITLE, () => line) : `${blockText.slice(0, at)}${line}\n${blockText.slice(at)}`
}

// An arrow with a direction: `-R->`, `.up.>`, `-[#red]left->`, `<==D==>`
const REGEX_DIRECTION = /"[^"]*"|(?<=[\s"\])])([<|*o#x{}+^(0@]*)([-.=~])[-.=~]*(\[[^\]]*\])?(?:left|right|up|down|le|ri|do|[lrud])(\[[^\]]*\])?[-.=~]+([>|*o#x{}+^)0@]*)(?=[\s"[(])/gi
const REGEX_HIDDEN = /^\s*(.+?)\s*[-.=~]+\[[^\]]*\bhidden\b[^\]]*\]\w*[-.=~]*>?\s*(.+?)\s*$/
/** Removes the hand-made placement (directions, hidden links, distances): the layout engine usually does better alone. */
function cleanLayout(blockText) {
    const lines = blockText.split('\n')
    const source = blankComments(blockText).split('\n')
    const others = source.filter(l => !REGEX_HIDDEN.test(l)).join('\n')
    const known = (name) => /^\w+$/.test(name) ? new RegExp(`\\b${name}\\b`).test(others) : others.includes(name)
    return lines.flatMap((line, i) => {
        if (!source[i].trim()) return [line]
        // A hidden link may be the only place that declares an element: then it stays
        const hidden = source[i].match(REGEX_HIDDEN)
        if (hidden && known(hidden[1]) && known(hidden[2])) return []
        if (/^\s*Lay_\w+\s*\(/.test(line) || /^\s*skinparam\s+(nodesep|ranksep)\b/i.test(line)) return []
        const call = line.replace(/^(\s*(?:Bi)?Rel(?:Index)?(?:_Back)?)_(?:Up|U|Down|D|Left|L|Right|R|Neighbor)(?=\s*\()/, '$1')
        if (call !== line) return [call]
        // Not in the label, which comes after " : "
        const [, link, label] = line.match(/^(.*?)((?:^|\s):.*)?$/)
        return [link.replace(REGEX_DIRECTION, (all, head, body, a = '', b = '', tail) => all[0] === '"' ? all : `${head}${body}${a || b}${body}${tail}`) + (label ?? '')]
    }).join('\n')
}

/** The smallest replacement that turns `before` into `after`: { from, to, text } */
function change(before, after) {
    let from = 0, to = 0
    const short = Math.min(before.length, after.length)
    while (from < short && before[from] === after[from]) from++
    while (to < short - from && before[before.length - 1 - to] === after[after.length - 1 - to]) to++
    return { from, to: before.length - to, text: after.slice(from, after.length - to) }
}

module.exports = { usesElk, hasBrand, readBrand, setBrand, titleOf, setTitle, STYLE, stepOf, toggleElk, toggleStyle, themeOf, setTheme, cleanLayout, change, Catalog, DEFAULT_LIBRARIES, blockAt, blocks, includeOffset, splitArgs, paramsOf, paramName, callSnippet, iconSnippet, iconInsertion, expand, bestSignature, blankComments, isContainer, callAt, activeParameter, lint }
