// Edits of a diagram made from the visual editor. Pure text in, pure text out.
'use strict'
const core = require('./core.js')

const REGEX_ARROW = /^[ \t]*(\w+)[ \t]+(?:<\|?|\*|o)?[-.]+(?:\[[^\]]*\]|left|right|up|down|[lrud])?[-.]*(?:\|?>|\*|o)?[ \t]+(\w+)[ \t]*(?::[ \t]*(.*))?$/
const REGEX_PLAIN = /^([ \t]*\w+[ \t]+)"([^"]*)"([ \t]+as[ \t]+(\w+)\b.*)$/
const FIELD = /^(label|techn|type|descr)$/
const shortName = (param) => core.paramName(param).replace(/^\$|^[a-z]?_/, '')
const unquote = (s) => s.replace(/^"([\s\S]*)"$/, '$1')
/** User text for a quoted argument: a quote or a line break would end it. */
const quote = (s) => `"${s.replace(/"/g, "'").replace(/\r?\n/g, '\\n')}"`

/** Splits `  Name(a, "b") {` into { head: '  Name(', name, args, tail: ') {' }, or null. */
function parseCall(line) {
    const m = line.match(/^[ \t]*([A-Za-z]\w*)[ \t]*\(/)
    if (!m) return null
    const rest = line.slice(m[0].length)
    const { args, closed } = core.splitArgs(rest)
    if (!closed) return null
    let depth = 0, quoted = false, end = 0
    for (; end < rest.length; end++) {
        const c = rest[end]
        if (c === '"') quoted = !quoted
        else if (!quoted && c === '(') depth++
        else if (!quoted && c === ')' && depth-- === 0) break
    }
    return { head: m[0], name: m[1], args: args.length === 1 && !args[0] ? [] : args, tail: rest.slice(end) }
}

/** The overload with the most parameters: it has every field the element can show. */
const fullParams = (macro) => macro.signatures.map(core.paramsOf).sort((a, b) => b.length - a.length)[0]

/** Value of a parameter in a call, named or by position: { index, value } */
function argument(call, params, name) {
    const named = call.args.findIndex(a => new RegExp(`^\\$${name}\\s*=`).test(a))
    if (named >= 0) return { index: named, value: unquote(call.args[named].replace(/^\$\w+\s*=\s*/, '')) }
    const index = params.findIndex(p => shortName(p) === name)
    const value = call.args[index]
    return index < 0 || value === undefined || /^\$\w+\s*=/.test(value) ? { index: -1 } : { index, value: unquote(value) }
}

/** { lines, elements: Map alias -> { alias, line, end, fields, container }, relations: [{ from, to, line, fields }] } */
function parse(blockText, catalog) {
    const lines = blockText.split('\n')
    const source = core.blankComments(blockText).split('\n')
    const included = catalog.included(blockText)
    const elements = new Map(), relations = []
    source.forEach((line, i) => {
        const call = parseCall(line)
        const macro = call && catalog.find(call.name, included)
        if (macro && macro.kind !== 'c') {
            const params = fullParams(macro)
            const read = (names) => Object.fromEntries(names.map(n => [n, argument(call, params, n).value ?? '']))
            const names = params.map(shortName)
            if (names.includes('from') && names.includes('to')) {
                const { from, to } = read(['from', 'to'])
                if (from && to) relations.push({ from, to, line: i, macro, fields: read(names.filter(n => FIELD.test(n))) })
            } else if (names.includes('alias')) {
                const { alias } = read(['alias'])
                if (/^\w+$/.test(alias)) elements.set(alias, { alias, line: i, macro, fields: read(names.filter(n => FIELD.test(n))) })
            }
            return
        }
        const plain = line.match(REGEX_PLAIN)
        if (plain) return elements.set(plain[4], { alias: plain[4], line: i, fields: { label: plain[2] } })
        const arrow = line.match(REGEX_ARROW)
        if (arrow) relations.push({ from: arrow[1], to: arrow[2], line: i, fields: { label: arrow[3] ?? '' } })
    })
    for (const e of elements.values()) {
        e.container = /\{\s*$/.test(source[e.line])
        e.end = e.container ? closing(source, e.line) : e.line
    }
    return { lines, source, elements, relations, included }
}

function closing(source, from) {
    let depth = 0
    for (let i = from; i < source.length; i++) {
        if (/\{\s*$/.test(source[i])) depth++
        if (/^\s*\}/.test(source[i]) && --depth === 0) return i
    }
    return from
}

const indentOf = (line) => line.match(/^[ \t]*/)[0]

/** Changes label, technology... of an element or a relation. */
function setFields(blockText, catalog, item, values) {
    const { lines } = parse(blockText, catalog)
    const line = lines[item.line]
    if (!item.macro) {
        lines[item.line] = REGEX_PLAIN.test(line) ? line.replace(REGEX_PLAIN, (_, a, _label, b) => `${a}${quote(values.label)}${b}`)
            : line.replace(/[ \t]*(?::.*)?$/, '') + (values.label ? ` : ${values.label.replace(/\r?\n/g, '\\n')}` : '')
        return lines.join('\n')
    }
    const call = parseCall(line), params = fullParams(item.macro)
    for (const [name, value] of Object.entries(values)) {
        const { index } = argument(call, params, name)
        if (index >= 0) {
            const prefix = call.args[index].match(/^\$\w+\s*=\s*/)?.[0] ?? ''
            call.args[index] = prefix + quote(value)
        } else if (value) {
            const at = params.findIndex(p => shortName(p) === name)
            if (core.paramName(params[at]).startsWith('$')) call.args.push(`$${name}=${quote(value)}`)
            else {
                while (call.args.length < at) call.args.push('""')
                call.args.push(quote(value))
            }
        }
    }
    lines[item.line] = call.head + call.args.join(', ') + call.tail
    return lines.join('\n')
}

/** Line where a new statement goes: inside a container, else before the relations, the legend or the end. */
function insertionLine(diagram, parent, relation = false) {
    if (parent) return diagram.elements.get(parent).end
    const { source, relations } = diagram
    if (relation && relations.length) return relations[relations.length - 1].line + 1
    let end = source.findIndex(l => /^\s*(?:SHOW_\w*LEGEND|LAYOUT_WITH_LEGEND)\b|^\s*@end/.test(l))
    if (end < 0) end = source.length
    // Relations inside a container would put the element in it
    const first = relation ? undefined : relations.find(r => !indentOf(source[r.line]))
    return first ? Math.min(first.line, end) : end
}

function aliasFor(label, elements) {
    const base = label.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '_').toLowerCase().replace(/^(\d)/, 'e$1') || 'element'
    let alias = base
    for (let n = 2; elements.has(alias); n++) alias = `${base}${n}`
    return alias
}

/** Adds an element made of a macro, or of an icon. C4 diagrams keep C4 elements and get the icon as a sprite. */
function addElement(blockText, catalog, { macro, icon, shape, label, techn = '', parent, libraries }) {
    const diagram = parse(blockText, catalog)
    const alias = aliasFor(label, diagram.elements)
    const isC4 = diagram.included.keys.has('C4/C4_Context')
    let sprite = ''
    if (icon && isC4 && icon.sprite) {
        macro = catalog.find('Container', diagram.included)
        sprite = `, $sprite="${icon.sprite}"`
    } else if (icon) macro = icon.macro
    let statement
    if (macro) {
        const values = { alias, label: quote(label), techn: quote(techn), color: 'black', scale: '1', shape: 'rectangle' }
        const args = core.paramsOf(core.bestSignature(macro)).filter(p => !p.includes('=') || shortName(p) === 'label' || (shortName(p) === 'techn' && techn))
            .map(p => values[shortName(p)] ?? '""')
        statement = `${macro.name}(${args.join(', ')}${sprite})${core.isContainer(macro) ? ' {\n}' : ''}`
    } else {
        const image = icon ? `<$${icon.sprite}>\\n` : ''
        statement = `${shape ?? 'rectangle'} "${image}${quote(label).slice(1, -1)}" as ${alias}`
    }
    const keys = [...(sprite ? [`C4/C4_Container`] : []), ...(icon ? [icon.key] : macro ? [macro.key] : [])]
        .flatMap(k => catalog.missing(k, diagram.included, libraries))
    insert(diagram, insertionLine(diagram, parent), statement, parent)
    return withIncludes(diagram.lines.join('\n'), keys)
}

function insert({ lines, elements }, at, statement, parent) {
    const indent = parent ? `${indentOf(lines[elements.get(parent).line])}\t` : ''
    lines.splice(at, 0, ...statement.split('\n').map(l => indent + l))
}

function withIncludes(text, keys) {
    const at = core.includeOffset(text)
    return text.slice(0, at) + [...new Set(keys)].map(k => `!include <${k}>\n`).join('') + text.slice(at)
}

function addRelation(blockText, catalog, { from, to, label, techn = '' }) {
    const diagram = parse(blockText, catalog)
    const macro = diagram.included.keys.has('C4/C4_Context')
    const statement = macro ? `Rel(${from}, ${to}, ${quote(label)}${techn ? `, ${quote(techn)}` : ''})`
        : `${from} --> ${to}${label ? ` : ${label.replace(/\r?\n/g, '\\n')}` : ''}`
    insert(diagram, insertionLine(diagram, undefined, true), statement)
    return diagram.lines.join('\n')
}

/** Aliases inside a container, itself included. */
const family = ({ elements }, e) => new Set([...elements.values()].filter(x => x.line >= e.line && x.line <= e.end).map(x => x.alias))

function removeElement(blockText, catalog, alias) {
    const diagram = parse(blockText, catalog)
    const element = diagram.elements.get(alias)
    const gone = family(diagram, element)
    const dropped = new Set(diagram.relations.filter(r => gone.has(r.from) || gone.has(r.to)).map(r => r.line))
    return diagram.lines.filter((_, i) => !(i >= element.line && i <= element.end) && !dropped.has(i)).join('\n')
}

const removeLine = (blockText, line) => blockText.split('\n').filter((_, i) => i !== line).join('\n')

/** Moves an element and its content into another container, or out of all of them. Null when it makes no sense. */
function moveElement(blockText, catalog, alias, parent) {
    const diagram = parse(blockText, catalog)
    const element = diagram.elements.get(alias)
    if (parent && (family(diagram, element).has(parent) || !diagram.elements.get(parent)?.container)) return null
    const containers = [...diagram.elements.values()].filter(e => e.container && e.line < element.line && e.end > element.end)
    if (containers.sort((a, b) => b.line - a.line)[0]?.alias === parent) return null
    const old = indentOf(diagram.lines[element.line])
    const moved = diagram.lines.slice(element.line, element.end + 1).map(l => l.startsWith(old) ? l.slice(old.length) : l.trimStart())
    const rest = parse(diagram.lines.filter((_, i) => i < element.line || i > element.end).join('\n'), catalog)
    insert(rest, insertionLine(rest, parent), moved.join('\n'), parent)
    return rest.lines.join('\n')
}

module.exports = { parse, setFields, addElement, addRelation, removeElement, removeLine, moveElement }
