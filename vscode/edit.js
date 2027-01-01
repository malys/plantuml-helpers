// Edits of a diagram made from the visual editor. Pure text in, pure text out.
'use strict'
const core = require('./core.js')

const KEYWORDS = 'actor|agent|artifact|boundary|card|cloud|collections|component|control|database|entity|file|folder|frame|hexagon|interface|node|package|participant|person|process|queue|rectangle|stack|storage|usecase|state|class|abstract class|abstract|annotation|enum|exception|record|struct|object|map|json'
/** Their braces hold members, not other elements. */
const WITH_MEMBERS = /^(?:class|abstract class|abstract|annotation|enum|exception|record|struct|object|map|json|interface|entity)$/
const REGEX_PLAIN = [
    /^([ \t]*)(?<kind>abstract class|archimate[ \t]+#\w+|\w+)[ \t]+"(?<label>[^"]*)"[ \t]+as[ \t]+(?<alias>\w+)\b(?<rest>.*)$/,
    new RegExp(`^([ \\t]*)(?<kind>${KEYWORDS})[ \\t]+(?<alias>\\w+)[ \\t]+as[ \\t]+"(?<label>[^"]*)"(?<rest>.*)$`),
    new RegExp(`^([ \\t]*)(?<kind>${KEYWORDS})[ \\t]+(?<label>\\w+)[ \\t]+as[ \\t]+(?<alias>\\w+)\\b(?<rest>.*)$`),
    new RegExp(`^([ \\t]*)(?<kind>${KEYWORDS})[ \\t]+(?<alias>\\w+)(?<rest>(?:[ \\t]*(?:[#<{]|order\\b|extends\\b|implements\\b).*)?[ \\t]*)$`),
    // Use cases: (Pay) as p, and actors: :Customer: as c
    /^([ \t]*)(?:usecase[ \t]+)?\((?<label>[^()]+)\)[ \t]+as[ \t]+(?<alias>\w+)\b(?<rest>.*)$/,
    /^([ \t]*)(?:actor[ \t]+)?:(?<label>[^:;]+):[ \t]+as[ \t]+(?<alias>\w+)\b(?<rest>.*)$/,
    /^([ \t]*)\[(?<label>[^\]]+)\][ \t]+as[ \t]+(?<alias>\w+)\b(?<rest>.*)$/,
    // Without alias, the name is the reference: [First Component], (Use it), :Main Admin:, package "Some Services" {
    /^([ \t]*)\[(?<alias>(?!\*\])[^\]]+)\](?<rest>[ \t]*(?:[#<].*)?)$/,
    /^([ \t]*)(?:usecase[ \t]+)?\((?<alias>(?!\*\))[^()]+)\)(?<rest>[ \t]*(?:[#<].*)?)$/,
    /^([ \t]*)(?:actor[ \t]+)?:(?<alias>[^:;]+):(?<rest>[ \t]*(?:[#<].*)?)$/,
    new RegExp(`^([ \\t]*)(?<kind>${KEYWORDS})[ \\t]+"(?<alias>[^"]+)"(?<rest>[ \\t]*(?:(?:[#<{]|order\\b|extends\\b|implements\\b).*)?)$`),
]
const END = String.raw`\w+|\[(?!\*\])[^\]]+\]|\((?!\*\))[^()]+\)|:[^:]+:|"[^"]+"`, CARDINALITY = String.raw`(?:"[^"]*"[ \t]*)?`
const REGEX_ARROW = new RegExp(String.raw`^(?<indent>[ \t]*)(?<from>${END})(?<gap>[ \t]*)(?<near>${CARDINALITY})`
    + String.raw`(?<arrow>(?:[<|*#}+^\\/]|(?<=[\s}|])[ox])*[-.=~]+(?:\[[^\]]*\])?(?:left|right|up|down|[lrud](?=[-.=~\[]))?(?:\[[^\]]*\])?[-.=~]*(?:[>|*#{+^\\/]|[ox](?=[\s{|]))*)`
    + String.raw`(?<gap2>[ \t]*)(?<far>${CARDINALITY})(?<to>${END})(?<mark>(?:[ \t]*(?:\+\+|--|\*\*|!!))?)[ \t]*(?::[ \t]*(?<label>.*))?$`)
const FIELD = /^(label|techn|type|descr)$/
const shortName = (param) => core.paramName(param).replace(/^\$|^[a-z]?_/, '')
const bare = (end) => end.replace(/^[[(:"]|[\]):"]$/g, '')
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

/** What [A], (A) and :A: stand for. */
const kindOf = (line) => /^\s*(?:usecase\s*)?\(/.test(line) ? 'usecase' : /^\s*(?:actor\s*)?:/.test(line) ? 'actor' : 'component'

/** { lines, elements: Map alias -> { alias, kind, line, end, fields, container, parent }, relations: [{ from, to, line, fields }] } */
function parse(blockText, catalog) {
    const lines = blockText.split('\n')
    const source = core.blankComments(blockText).split('\n')
    const included = catalog.included(blockText)
    const elements = new Map(), relations = []
    let skipTo = 0
    source.forEach((line, i) => {
        if (i < skipTo) return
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
                if (/^\w+$/.test(alias)) elements.set(alias, { alias, kind: macro.name, line: i, macro, fields: read(names.filter(n => FIELD.test(n))) })
            }
            return
        }
        const plain = REGEX_PLAIN.reduce((found, r) => found ?? line.match(r), null)?.groups
        if (plain) {
            const { alias, kind = kindOf(line), label = alias } = plain
            const element = { alias, kind, line: i, fields: { label } }
            if (WITH_MEMBERS.test(kind)) {
                const end = /\{\s*$/.test(line) ? closing(source, i) : i
                element.members = dedent(lines.slice(i + 1, end)).join('\n')
                skipTo = end + 1
            }
            // A second mention, such as `class A` then `class A {`, does not hide the first
            if (!elements.has(alias)) elements.set(alias, element)
            return
        }
        const arrow = line.match(REGEX_ARROW)?.groups
        if (arrow) relations.push({ from: bare(arrow.from), to: bare(arrow.to), line: i, arrow: arrow.arrow, fields: { label: arrow.label ?? '' } })
    })
    const containers = []
    for (const e of elements.values()) {
        const open = /\{\s*$/.test(source[e.line])
        e.container = open && e.members === undefined
        e.end = open ? closing(source, e.line) : e.line
        while (containers.length && containers[containers.length - 1].end < e.line) containers.pop()
        e.parent = containers[containers.length - 1]?.alias
        if (e.container) containers.push(e)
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
function dedent(lines) {
    const shared = lines.filter(l => l.trim()).map(indentOf).sort((a, b) => a.length - b.length)[0] ?? ''
    return lines.map(l => l.startsWith(shared) ? l.slice(shared.length) : l.trimStart())
}

const oneLine = (s) => s.replace(/\r?\n/g, '\\n')

/** Rewrites `actor "Name" as a #red` with another label, alias or keyword. */
function plainLine(line, changes) {
    const short = kindOf(line) // written with brackets only
    const { kind = short === 'component' ? undefined : short, alias, rest, label } = { label: undefined, ...REGEX_PLAIN.reduce((found, r) => found ?? line.match(r), null).groups, ...changes }
    if (!kind) return `${indentOf(line)}[${oneLine(label ?? alias).replace(/[[\]]/g, '')}] as ${alias}${rest}`
    if (!/^\w+$/.test(alias)) return `${indentOf(line)}${kind} ${quote(alias)}${rest}`
    return `${indentOf(line)}${kind} ${label === undefined || label === alias ? alias : `${quote(label)} as ${alias}`}${rest}`
}

/** Changes label, technology, members... of an element or a relation. */
function setFields(blockText, catalog, item, values) {
    const { lines } = parse(blockText, catalog)
    const line = lines[item.line]
    if (!item.macro) {
        const arrow = item.from && line.match(REGEX_ARROW).groups
        if (arrow) {
            const base = arrow.label === undefined ? line.trimEnd() : line.slice(0, line.length - arrow.label.length).replace(/[ \t]*:[ \t]*$/, '')
            lines[item.line] = base + (values.label ? ` : ${oneLine(values.label)}` : '')
        } else if (values.label !== undefined && values.label !== item.fields.label) lines[item.line] = plainLine(line, { label: values.label })
        if (values.members !== undefined && values.members !== item.members) {
            const indent = indentOf(line), head = lines[item.line].replace(/\s*\{\s*$/, '')
            const body = values.members.trimEnd() ? [`${head} {`, ...values.members.trimEnd().split(/\r?\n/).map(l => indent + core.stepOf(lines) + l), `${indent}}`] : [head]
            lines.splice(item.line, item.end - item.line + 1, ...body)
        }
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
function addElement(blockText, catalog, { macro, icon, kind, shape, group, alias, label, techn = '', parent, libraries }) {
    const diagram = parse(blockText, catalog)
    alias ??= aliasFor(label, diagram.elements)
    const isC4 = diagram.included.keys.has('C4/C4_Context')
    let sprite = ''
    if (icon && isC4 && icon.sprite && !(icon.macro && core.isContainer(icon.macro))) {
        macro = catalog.find(kind ?? 'Container', diagram.included)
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
        statement = `${shape ?? 'rectangle'} "${image}${quote(label).slice(1, -1)}" as ${alias}${group ? ' {\n}' : ''}`
    }
    const keys = [...(sprite ? [macro.key] : []), ...(icon ? (icon.definition ? [] : [icon.key]) : macro ? [macro.key] : [])]
        .flatMap(k => catalog.missing(k, diagram.included, libraries))
    insert(diagram, insertionLine(diagram, parent), statement, parent)
    return withSprite(withIncludes(diagram.lines.join('\n'), keys), icon)
}

function insert({ lines, elements }, at, statement, parent) {
    const indent = parent ? `${indentOf(lines[elements.get(parent).line])}${core.stepOf(lines)}` : ''
    lines.splice(at, 0, ...statement.split('\n').map(l => indent + l))
}

function withIncludes(text, keys) {
    const at = core.includeOffset(text)
    return text.slice(0, at) + [...new Set(keys)].map(k => `!include <${k}>\n`).join('') + text.slice(at)
}

/** An icon that is not in the libraries of PlantUML is written in the diagram, which then needs no other file. */
function withSprite(text, icon, replaced) {
    if (icon?.definition && !text.includes(`\n${icon.definition.split('<')[0]}`)) {
        const at = core.includeOffset(text)
        text = `${text.slice(0, at)}${icon.definition}\n${text.slice(at)}`
    }
    // The icon that was there before goes with its definition, unless another element has it
    return replaced && text.match(new RegExp(`\\b${replaced}\\b`, 'g'))?.length === 1 ? text.replace(new RegExp(`^sprite ${replaced} <svg .*\\n`, 'm'), '') : text
}

/** `after`: the line it follows, in a sequence diagram. Next to another relation, or it is ignored. */
function addRelation(blockText, catalog, { from, to, label = '', techn = '', after, arrow = '-->' }) {
    const diagram = parse(blockText, catalog)
    const macro = diagram.included.keys.has('C4/C4_Context')
    const statement = macro ? `${/^\w+$/.test(arrow) ? arrow : 'Rel'}(${from}, ${to}, ${quote(label)}${techn ? `, ${quote(techn)}` : ''})`
        : `${from} ${arrow} ${to}${label ? ` : ${oneLine(label)}` : ''}`
    const place = after !== undefined && diagram.relations.some(r => r.line === after || r.line === after + 1) ? after + 1 : insertionLine(diagram, undefined, true)
    insert(diagram, place, statement)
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

/** The elements of `aliases`, in the order of the text, without those already inside another one of them. */
function outermost({ elements }, aliases) {
    const wanted = new Set(aliases)
    return [...elements.values()].filter(e => wanted.has(e.alias) && !ancestors(elements, e).some(a => wanted.has(a)))
}
function ancestors(elements, element) {
    const up = []
    for (let a = element.parent; a; a = elements.get(a).parent) up.push(a)
    return up
}

/** Moves several elements, as moveElement does. The ones that cannot go there stay where they are. */
const moveAll = (blockText, catalog, aliases, parent) => outermost(parse(blockText, catalog), aliases)
    .reduce((text, { alias }) => moveElement(text, catalog, alias, parent) ?? text, blockText)

/** Puts elements in a new group, made with the options of addElement, inside the closest group they share. */
function wrap(blockText, catalog, aliases, options) {
    const diagram = parse(blockText, catalog), tops = outermost(diagram, aliases)
    if (!tops.length) return null
    const [first, ...others] = tops.map(e => ancestors(diagram.elements, e))
    const parent = first.find(a => others.every(up => up.includes(a)))
    return moveAll(addElement(blockText, catalog, { ...options, parent }), catalog, tops.map(e => e.alias), options.alias)
}

/** Removes a group and keeps what it contains. The relations of the group itself go with it. */
function ungroup(blockText, catalog, alias) {
    const { lines, elements, relations } = parse(blockText, catalog), group = elements.get(alias)
    if (!group?.container) return null
    const gone = new Set([group.line, group.end, ...relations.filter(r => r.from === alias || r.to === alias).map(r => r.line)])
    const indent = indentOf(lines[group.line]), inner = dedent(lines.slice(group.line + 1, group.end)).map(l => l.trim() ? indent + l : l)
    return lines.map((l, i) => i > group.line && i < group.end ? inner[i - group.line - 1] : l).filter((_, i) => !gone.has(i)).join('\n')
}

/** What follows the name: the colour goes after stereotypes, tags and order, before `extends` and the brace. */
const REGEX_REST = /^(?<before>(?:[ \t]*(?:<<.*?>>|<[^<>]*>|\[\[.*?\]\]|\$\w+|order[ \t]+-?\d+))*)(?<color>[ \t]*#(?!#)[^\s{]+)?(?<after>.*)$/
const restOf = (line) => REGEX_PLAIN.reduce((found, r) => found ?? line.match(r), null).groups.rest
/** An arrow with another colour, or without: --> to -[#red]->. Other styles between the brackets stay. */
function paint(arrow, color) {
    const plain = arrow.replace(/\[([^\]]*)\]/g, (_, styles) => { const kept = styles.split(',').filter(s => s && !/^\s*#/.test(s)).join(','); return kept && `[${kept}]` })
    return !color ? plain : plain.includes('[') ? plain.replace('[', `[${color},`) : plain.replace(/[-.=~]/, `$&[${color}]`)
}
/** Colour of an element or a relation. Macros have none of their own. */
const colorOf = ({ lines }, item) => item.macro ? undefined : (item.arrow ? item.arrow.match(/\[[^\]]*?(#\w+)/)?.[1] : restOf(lines[item.line]).match(REGEX_REST).groups.color?.trim()) ?? ''
function setColor(blockText, catalog, item, color) {
    if (item.macro) return blockText
    if (item.arrow) return writeArrow(blockText, catalog, item, paint(item.arrow, color))
    const { lines } = parse(blockText, catalog), line = lines[item.line], rest = restOf(line), { before, after } = rest.match(REGEX_REST).groups
    lines[item.line] = line.slice(0, line.length - rest.length) + before + (color && ` ${color}`) + after
    return lines.join('\n')
}

/** Turns a relation round: A --> B becomes B --> A. */
function reverse(blockText, catalog, item) {
    const { lines } = parse(blockText, catalog)
    const line = lines[item.line]
    if (item.macro) {
        const call = parseCall(line), params = fullParams(item.macro)
        const from = argument(call, params, 'from').index, to = argument(call, params, 'to').index
        const value = (i) => call.args[i].match(/^(\$\w+\s*=\s*)?([\s\S]*)$/)
        const [a, b] = [value(from), value(to)]
        call.args[from] = (a[1] ?? '') + b[2]
        call.args[to] = (b[1] ?? '') + a[2]
        lines[item.line] = call.head + call.args.join(', ') + call.tail
    } else {
        const { indent, from, gap, near, arrow, gap2, far, to, mark, label } = line.match(REGEX_ARROW).groups
        lines[item.line] = `${indent}${to}${gap}${far}${arrow}${gap2}${near}${from}${mark}${label === undefined ? '' : ` : ${label}`}`
    }
    return lines.join('\n')
}

/** Two dashes make a dashed line in a sequence diagram, dots do in the others. */
const isDashed = (arrow, sequence) => sequence ? /-.*-/.test(arrow.replace(/\[[^\]]*\]/g, '')) : arrow.includes('.')

/** Solid or dashed line. */
function toggleDashed(blockText, catalog, item, sequence) {
    const { lines } = parse(blockText, catalog)
    const { arrow } = lines[item.line].match(REGEX_ARROW).groups
    const at = lines[item.line].indexOf(arrow, lines[item.line].match(REGEX_ARROW).groups.indent.length)
    let dashes = 0
    const other = arrow.replace(/\[[^\]]*\]|[-.]/g, sequence ? c => c !== '-' ? c : dashes++ ? '' : isDashed(arrow, true) ? '-' : '--'
        : c => c === '-' ? '.' : c === '.' ? '-' : c)
    lines[item.line] = lines[item.line].slice(0, at) + other + lines[item.line].slice(at + arrow.length)
    return lines.join('\n')
}

/** Another arrow, of the same colour: --> to ..>, Rel to BiRel. */
const setArrow = (blockText, catalog, item, arrow) => writeArrow(blockText, catalog, item, item.macro ? arrow : paint(arrow, colorOf(parse(blockText, catalog), item)))
function writeArrow(blockText, catalog, item, arrow) {
    const { lines } = parse(blockText, catalog), line = lines[item.line]
    if (item.macro) lines[item.line] = line.replace(item.macro.name, arrow)
    else {
        const { indent, from, gap, near, arrow: old } = line.match(REGEX_ARROW).groups, at = (indent + from + gap + near).length
        lines[item.line] = line.slice(0, at) + arrow + line.slice(at + old.length)
    }
    return lines.join('\n')
}

const REGEX_ICON = /^<\$[^>]+>(?:\\n)?/
/** Gives an element an icon: as a sprite of a C4 element, as another cloud service, or in the label of a shape. */
function setIcon(blockText, catalog, item, icon, libraries) {
    const { lines, included } = parse(blockText, catalog), line = lines[item.line]
    const params = item.macro ? fullParams(item.macro) : [], [, a, b] = line.match(/<\$(\w+)>|\$sprite\s*=\s*"(\w+)"/) ?? []
    if (icon.sprite && params.some(p => shortName(p) === 'sprite')) {
        const call = parseCall(line), { index } = argument(call, params, 'sprite'), sprite = quote(icon.sprite)
        if (index >= 0) call.args[index] = /^\$/.test(call.args[index]) ? `$sprite=${sprite}` : sprite
        else call.args.push(`$sprite=${sprite}`)
        lines[item.line] = call.head + call.args.join(', ') + call.tail
    } else if (item.macro && icon.macro) lines[item.line] = line.replace(item.macro.name, icon.macro.name)
    else {
        if (!icon.sprite || (item.container && item.macro)) return blockText
        const label = `<$${icon.sprite}>\\n${(item.fields.label ?? item.alias).replace(REGEX_ICON, '')}`
        lines[item.line] = item.macro ? `${indentOf(line)}rectangle ${quote(label)} as ${item.alias}` : plainLine(line, { label })
    }
    return withSprite(withIncludes(lines.join('\n'), icon.definition ? [] : catalog.missing(icon.key, included, libraries)), icon, a ?? b)
}

/** Swaps a relation with the previous (-1) or the next (1) one: their order is the time in a sequence diagram. */
function shift(blockText, catalog, item, step) {
    const { lines, relations } = parse(blockText, catalog)
    const other = relations[relations.findIndex(r => r.line === item.line) + step]
    if (!other) return null
    ;[lines[item.line], lines[other.line]] = [lines[other.line], lines[item.line]]
    return { text: lines.join('\n'), line: other.line }
}

/** Another kind of element: rectangle to database, Container to ContainerDb... */
function setKind(blockText, catalog, item, kind, libraries) {
    const { lines, included } = parse(blockText, catalog)
    const line = lines[item.line]
    if (!item.macro) {
        lines[item.line] = plainLine(line, { kind, label: item.fields.label })
        return lines.join('\n')
    }
    const macro = catalog.find(kind, included)
    const call = parseCall(line), known = fullParams(macro).map(shortName)
    const kept = call.args.filter(a => /^\$\w+\s*=/.test(a) && !FIELD.test(a.match(/^\$(\w+)/)[1]) && known.includes(a.match(/^\$(\w+)/)[1]))
    // Sprites and tags given by position get a name, because the positions differ
    for (const [i, p] of fullParams(item.macro).entries()) {
        const name = shortName(p), { index, value } = argument(call, fullParams(item.macro), name)
        if (index === i && value && !FIELD.test(name) && name !== 'alias' && known.includes(name)) kept.push(`$${name}=${quote(value)}`)
    }
    const named = Object.entries(item.fields).filter(([name, value]) => name !== 'label' && value && known.includes(name)).map(([name, value]) => `$${name}=${quote(value)}`)
    lines[item.line] = `${indentOf(line)}${kind}(${[item.alias, quote(item.fields.label ?? item.alias), ...named, ...kept].join(', ')}${call.tail}`
    return withIncludes(lines.join('\n'), catalog.missing(macro.key, included, libraries))
}

/** Copies one element, without its relations. */
function duplicate(blockText, catalog, alias) {
    const { lines, elements } = parse(blockText, catalog)
    const item = elements.get(alias), copy = aliasFor(alias, elements)
    const content = lines.slice(item.line, item.end + 1)
    if (item.macro) {
        const call = parseCall(content[0]), { index } = argument(call, fullParams(item.macro), 'alias')
        call.args[index] = call.args[index].replace(alias, copy)
        content[0] = call.head + call.args.join(', ') + call.tail
    } else content[0] = plainLine(content[0], { alias: copy, label: item.fields.label })
    lines.splice(item.end + 1, 0, ...content)
    return { text: lines.join('\n'), alias: copy }
}

/** Elements that exist only because an arrow names them, as sequence, class and state diagrams allow. */
const implicit = ({ elements, relations }) => [...new Set(relations.flatMap(r => [r.from, r.to]))].filter(a => !elements.has(a))

/** What the brackets of an arrow say about its end: [A], (A) or :A:. */
const bracketKind = ({ lines, relations }, name) => relations.flatMap(r => { const ends = lines[r.line].match(REGEX_ARROW)?.groups; return ends ? [ends.from, ends.to] : [] })
    .filter(end => bare(end) === name).map(end => ({ '[': 'component', '(': 'usecase', ':': 'actor' })[end[0]]).find(Boolean)

/** Gives an alias to an element whose name cannot be one, in its declaration and in the arrows: { text, alias } */
function named(blockText, catalog, name) {
    const diagram = parse(blockText, catalog), { lines, elements, relations } = diagram, element = elements.get(name)
    if (/^\w+$/.test(name) || !element) return { text: blockText, alias: name }
    const alias = aliasFor(name, new Set([...elements.keys(), ...implicit(diagram)]))
    lines[element.line] = plainLine(lines[element.line], { label: name, alias })
    for (const { line, from, to, macro } of relations) {
        if (macro || (from !== name && to !== name)) continue
        const g = lines[line].match(REGEX_ARROW).groups, before = g.indent + g.from + g.gap + g.near + g.arrow + g.gap2 + g.far + g.to
        lines[line] = g.indent + (from === name ? alias : g.from) + g.gap + g.near + g.arrow + g.gap2 + g.far + (to === name ? alias : g.to) + lines[line].slice(before.length)
    }
    return { text: lines.join('\n'), alias }
}

/** Declares such an element. The participants before it are declared too, or their order would change. */
function declare(blockText, catalog, alias, kind) {
    const diagram = parse(blockText, catalog), { lines, relations } = diagram
    const names = implicit(diagram)
    const first = kind === 'participant' ? relations[0] : relations.find(r => r.from === alias || r.to === alias)
    const wanted = kind === 'participant' ? names.slice(0, names.indexOf(alias) + 1) : [alias]
    lines.splice(first.line, 0, ...wanted.map(a => `${indentOf(lines[first.line])}${bracketKind(diagram, a) ?? kind} ${/^\w+$/.test(a) ? a : quote(a)}`))
    return lines.join('\n')
}

const REGEX_ACROSS = /^[ \t]*(?:left to right direction|LAYOUT_LEFT_RIGHT\(\)|LAYOUT_LANDSCAPE\(\))[ \t]*\r?\n/m
const isAcross = (blockText) => REGEX_ACROSS.test(blockText)
/** Draws from left to right, or from top to bottom again. */
function toggleAcross(blockText) {
    if (isAcross(blockText)) return blockText.replace(REGEX_ACROSS, '')
    const at = core.includeOffset(blockText)
    return `${blockText.slice(0, at)}left to right direction\n${blockText.slice(at)}`
}

module.exports = { parse, setFields, addElement, addRelation, removeElement, removeLine, moveElement, moveAll, wrap, ungroup, paint, colorOf, setColor, reverse, isDashed, toggleDashed, setArrow, setIcon, REGEX_ICON, shift, setKind, duplicate, implicit, bracketKind, named, declare, isAcross, toggleAcross, aliasFor, fieldsOf: (macro) => fullParams(macro).map(shortName).filter(n => FIELD.test(n)) }
