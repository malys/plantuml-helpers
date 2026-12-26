/**
 * Builds the data file of the VS Code extension from a checkout of plantuml-stdlib/stdlib.
 *
 * { libs: { C4: { version, files: { C4_Context: { m: [[name, kind, params], ...], s: [sprite, ...], d: ['C4/C4'] } } } },
 *   links: { awslib: 'awslib14' } }
 *
 * kind: p(rocedure) | f(unction) | c(onstant, no parentheses). An overloaded macro has one entry per signature.
 *
 * Standalone use: node libs/catalog.mjs <stdlib folder> <output file>
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REGEX_MACRO = /^[ \t]*!(?:unquoted\s+|final\s+)*(define|definelong|procedure|function)\s+([A-Za-z]\w*)[ \t]*(\()?/gm
const REGEX_SPRITE = /^[ \t]*sprite[ \t]+\$?([\w-]+)/gm
const REGEX_INCLUDE = /^[ \t]*!include(?:_once|_many)?\s+<([^>]+)>/gm
const frontMatter = (readme, key) => readme.match(new RegExp(`^${key}:[ \\t]*(\\S+)`, 'm'))?.[1]

/** Text up to the parenthesis closing the one just before `start`, ignoring those in quotes. */
function readParams(text, start) {
    let depth = 1, quote = ''
    for (let i = start; i < text.length && text[i] !== '\n'; i++) {
        const c = text[i]
        if (quote) { if (c === quote) quote = '' }
        else if (c === '"' || c === "'") quote = c
        else if (c === '(') depth++
        else if (c === ')' && --depth === 0) return text.slice(start, i).trim()
    }
    return null
}

export function parseMacros(text) {
    const macros = new Map()
    for (const m of text.matchAll(REGEX_MACRO)) {
        const params = m[3] ? readParams(text, m.index + m[0].length) : ''
        if (params === null) continue
        const kind = m[1] === 'function' ? 'f' : m[3] || m[1] === 'procedure' ? 'p' : 'c'
        macros.set(`${m[2]}(${params}`, [m[2], kind, params])
    }
    return [...macros.values()]
}

/** Library a folder is an alias of (front matter `link:` of its README), if any. */
export function linkOf(folder) {
    const readme = path.join(folder, 'README.md')
    return fs.existsSync(readme) ? frontMatter(fs.readFileSync(readme, 'utf8'), 'link') : undefined
}

export function buildCatalog(root) {
    const libs = {}, links = {}
    for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        const folder = path.join(root, dir.name)
        const link = linkOf(folder)
        if (link) { links[dir.name] = link; continue }
        const files = {}
        for (const f of fs.readdirSync(folder, { recursive: true }).map(String).sort()) {
            if (!f.endsWith('.puml') || f.includes('_examples_') || f.includes('LARGE')) continue
            const text = fs.readFileSync(path.join(folder, f), 'utf8')
            const name = f.slice(0, -5).split(path.sep).join('/')
            const entry = {}
            // "all" files repeat the macros of their folder
            const isAll = path.basename(name) === 'all'
            const macros = isAll ? [] : parseMacros(text)
            const sprites = isAll ? [] : [...text.matchAll(REGEX_SPRITE)].map(m => m[1])
            const deps = [...text.matchAll(REGEX_INCLUDE)].map(m => m[1].replace(/\.puml$/, ''))
            if (macros.length) entry.m = macros
            if (sprites.length) entry.s = [...new Set(sprites)]
            if (deps.length) entry.d = [...new Set(deps)]
            files[name] = entry
        }
        if (!Object.keys(files).length) continue
        const readme = path.join(folder, 'README.md')
        const version = fs.existsSync(readme) ? frontMatter(fs.readFileSync(readme, 'utf8'), 'version') : undefined
        libs[dir.name] = { version, files }
    }
    return { libs, links }
}

/** Fails the build when upstream changes make the priority libraries disappear. */
export function assertCatalog(catalog) {
    for (const [lib, macros] of Object.entries({
        C4: ['Person', 'System', 'Container', 'Component', 'Deployment_Node', 'Rel'],
        awslib14: ['EC2', 'VPCGroup'],
        azure: ['AzureFunction'],
        gcp1: ['Compute_Engine'],
        k8s: ['KubernetesPod'],
    })) {
        const names = new Set(Object.values(catalog.libs?.[lib]?.files ?? {}).flatMap(f => (f.m ?? []).map(m => m[0])))
        const missing = macros.filter(m => !names.has(m))
        if (missing.length) throw new Error(`Catalog: ${lib} has no macro ${missing.join(', ')}`)
    }
    if (!catalog.libs.logos?.files.docker?.s) throw new Error('Catalog: logos has no sprite docker')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const catalog = buildCatalog(process.argv[2])
    assertCatalog(catalog)
    fs.mkdirSync(path.dirname(process.argv[3]), { recursive: true })
    fs.writeFileSync(process.argv[3], JSON.stringify(catalog))
}
