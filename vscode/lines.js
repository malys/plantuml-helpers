// Edits of the diagrams PlantUML draws without telling which shape is which: activity, mind map, Gantt, JSON...
// The unit is a step: a line of the text, with what it contains. Pure text in, pure text out.
'use strict'
const core = require('./core.js')

const value = (fields, name) => (fields[name] ?? '').trim().replace(/\r?\n/g, '\\n')
const alias = (label) => label.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '_').replace(/^(\d)/, 'e$1') || 'element'
/** A kind of step the palette offers. In `text`, {name} is a field; a tab is one level. */
const kind = (name, fields, text, more) => ({ name, fields: fields ? fields.split(' ') : [], text, ...more })

const TREE = {
    // The fields of a step are the named groups of the first rule that matches its line
    rules: [/^(?:[*+-]+|#+)(?:\[#?\w+\])?_?[<>]? *:?(?<label>.*?);?$/], tree: true,
    kinds: [kind('Topic below', 'label', '{label}', { child: true }), kind('Topic after', 'label', '{label}')],
}
const TYPES = {
    ACTIVITY: {
        title: 'Activity',
        rules: [/^:(?<label>.*?)[;|<>\/\]}]?$/, /^(?:else ?)?if \((?<label>.*?)\)(?: ?(?:then|is|equals) ?\((?<then>.*?)\))?.*$/, /^else \((?<label>.*?)\)$/,
            /^(?:repeat ?)?while \((?<label>.*?)\)(?: ?is ?\((?<then>.*?)\))?.*$/, /^end ?while \((?<label>.*?)\)$/, /^(?:switch|case) \((?<label>.*?)\)$/,
            /^\|(?:#\w+\|)?(?<label>[^|]*)\|$/, /^(?:partition|group|package|rectangle|card) "?(?<label>[^"{]*?)"? ?\{?$/, /^(?:floating )?note (?:left|right) ?: ?(?<label>.*)$/, /^->(?<label>.*?);?$/],
        open: /^(?:if|switch|while) ?\(|^(?:fork|split|repeat)(?: ?:.*)?$|\{$|^group\b|^(?:floating )?note (?:left|right)$/, close: /^(?:endif|end ?while|endswitch|end ?fork|fork end|end ?merge|end ?split|split end|repeat ?while|end ?group|end ?note)\b|^\}/,
        last: /^(?:stop|end|kill|detach)$/,
        kinds: [kind('Action', 'label', ':{label};'), kind('Decision', 'label then else', 'if ({label}) then ({then})\n\t:Continue;\nelse ({else})\n\t:Stop here;\nendif', { values: { then: 'yes', else: 'no' } }),
            kind('Choice', 'label', 'switch ({label})\ncase (A)\n\t:First;\ncase (B)\n\t:Second;\nendswitch'),
            kind('Loop', 'label', 'while ({label}) is (yes)\n\t:Work;\nendwhile (no)'), kind('In parallel', 'label', 'fork\n\t:{label};\nfork again\n\t:Another action;\nend fork'),
            kind('Lane', 'label', '|{label}|'), kind('Group', 'label', 'partition "{label}" {\n\t:Work;\n}'), kind('Note', 'label', 'note right: {label}'), kind('Start', '', 'start'), kind('Stop', '', 'stop')],
    },
    MINDMAP: { title: 'Mind map', ...TREE },
    WBS: { title: 'Work breakdown', ...TREE },
    GANTT: {
        title: 'Gantt', refs: true,
        rules: [/^\[(?<label>[^\]]+)\](?: as \[\w+\])? (?:requires|lasts) (?<duration>\d+ \w+)(?: and starts at \[(?<after>[^\]]+)\]'s end)?.*$/, /^\[(?<label>[^\]]+)\] (?:starts|happens) at \[(?<after>[^\]]+)\]'s (?:end|start).*$/,
            /^\[(?<label>[^\]]+)\] (?:starts|happens|ends)(?: on| at)? (?<date>[\d/-]+).*$/, /^\[(?<label>[^\]]+)\] is (?<value>.*)$/, /^-- ?(?<label>.*?) ?--$/, /^Project starts (?:on )?(?:the )?(?<date>.*)$/i],
        kinds: [kind('Task', 'label duration after', '[{label}] requires {duration}', { values: { duration: '5 days' }, then: { after: "[{label}] starts at [{after}]'s end" } }),
            kind('Milestone', 'label after', "[{label}] happens at [{after}]'s end"), kind('Section', 'label', '-- {label} --')],
    },
    TIMING: {
        title: 'Timing',
        rules: [/^(?:robust|concise|binary|clock|analog)(?: "(?<label>[^"]*)" as)? \w+.*$/, /^@(?<time>[^<].*)$/, /^(?<who>\w+) is (?<state>.*?)(?: ?: ?(?<note>.*))?$/],
        kinds: [kind('Line with states', 'label', 'robust "{label}" as {alias}', { first: true }), kind('Compact line', 'label', 'concise "{label}" as {alias}', { first: true }),
            kind('Time', 'time', '@{time}'), kind('State', 'who state', '{who} is {state}')],
    },
    NWDIAG: {
        title: 'Network', open: /\{$/, close: /^\}/,
        rules: [/^(?:network|group) (?<label>\w+) ?\{$/, /^(?<label>\w+) ?\[.*?address ?= ?"(?<address>[^"]*)".*$/, /^address ?= ?"(?<address>[^"]*)"$/, /^(?<label>\w+);?$/, /^(?<label>\w+) -- (?<to>\w+);?$/],
        kinds: [kind('Network', 'label address', 'network {alias} {\n\taddress = "{address}"\n}'), kind('Server', 'label address', '{alias} [address = "{address}"];', { inside: true }), kind('Group', 'label', 'group {alias} {\n}')],
    },
    SALT: {
        title: 'Mockup', open: /^\{[\w+#!\-/*^"^]*(?: |$)(?!.*\})|\{$/, close: /^\}/, within: true, rules: [],
        kinds: [kind('Label', 'label', '{label}'), kind('Text field', 'label value', '{label} | "{value}          "'), kind('Button', 'label', '[{label}]'), kind('Checkbox', 'label', '[X] {label}'), kind('Choice', 'label', '() {label}'),
            kind('List', 'label', '^{label}^'), kind('Separator', '', '--')],
    },
    JSON: { title: 'JSON', open: /[{[]$/, close: /^[}\]]/, within: true, rules: [/^"(?<label>(?:\\.|[^"\\])*)"\s*:\s*(?<value>[^{[].*?),?$/, /^"(?<label>(?:\\.|[^"\\])*)"\s*:\s*[{[]$/, /^(?<value>[^{}[\]].*?),?$/],
        kinds: [kind('Property', 'label value', '"{label}": {json}'), kind('Object', 'label', '"{label}": {\n\t"name": "value"\n}'), kind('List', 'label', '"{label}": [\n\t"first"\n]')] },
    YAML: { title: 'YAML', rules: [/^(?:- )?(?<label>[^:#]+):(?: +(?<value>.*))?$/, /^- (?<value>.*)$/], indented: true,
        kinds: [kind('Property', 'label value', '{label}: {value}'), kind('Property inside', 'label value', '{label}: {value}', { child: true }), kind('List item', 'value', '- {value}')] },
    EBNF: { title: 'EBNF', rules: [/^(?<label>[^=(]+?)\s*=\s*(?<value>.*?);?$/], kinds: [kind('Rule', 'label value', '{label} = {value};')] },
    REGEX: { title: 'Regular expression', rules: [], kinds: [] },
    CHEN_EER: {
        title: 'Entity relationship (Chen)', open: /\{$/, close: /^\}/, rules: [/^(?:entity|relationship) "?(?<label>[^"{<]*?)"?(?: as \w+)? ?(?:<<\w+>> ?)?\{?$/, /^(?<label>\w+)(?: ?: ?(?<type>\w+))?(?: ?<<\w+>>)?$/],
        kinds: [kind('Entity', 'label', 'entity "{label}" as {alias} {\n\tid <<key>>\n}'), kind('Relationship', 'label', 'relationship "{label}" as {alias} {\n}'), kind('Attribute', 'label', '{label}', { inside: true }), kind('Link', 'from to', '{from} -1- {to}')],
    },
    BOARD: { title: 'Board', rules: [/^\+*(?<label>.*)$/], kinds: [kind('Activity', 'label', '{label}'), kind('Task', 'label', '+{label}'), kind('Story', 'label', '++{label}')] },
    FILES: { title: 'Files', rules: [/^(?<label>\/.*)$/], kinds: [kind('File', 'label', '/{label}')] },
}

const REGEX_SETTINGS = /^(?:@|!|'|title\b|header\b|footer\b|caption\b|skinparam\b|hide\b|show\b|scale\b|mainframe\b|legend\b|end ?legend\b|printscale\b|projectscale\b|(?:left|right) side$|(?:left to right|top to bottom) direction|nwdiag \{)/
const indentOf = (line) => line.match(/^[ \t]*/)[0]
const markOf = (line) => line.trim().match(/^(?:[*+-]+|#+)/)?.[0]

/** [{ line, end, depth, fields, opens }]: `end` is the last line of what the step contains. */
function steps(text, type) {
    const { rules, tree, open, close, indented } = TYPES[type] ?? { rules: [] }
    const source = core.blankComments(text).split('\n'), found = [], stack = []
    let style = false
    source.forEach((raw, line) => {
        const s = raw.trim()
        if (s === '<style>') style = true
        if (style || !s || REGEX_SETTINGS.test(s)) { if (s === '</style>') style = false; return }
        if (close?.test(s)) {
            const at = stack.pop()
            if (at) at.end = line
            // `endwhile (no)` has a text of its own
            if (!rules.some(r => r.exec(s)?.groups?.label)) return
        }
        const groups = rules.map(r => r.exec(s)).find(Boolean)?.groups
        const step = { line, end: line, fields: groups ? { ...groups } : { code: s }, depth: tree ? markOf(raw)?.length ?? 1 : indentOf(raw).length, opens: !!open?.test(s) }
        for (const k of Object.keys(step.fields)) step.fields[k] ??= ''
        found.push(step)
        if (step.opens) stack.push(step)
    })
    if (tree || indented) found.forEach((step, i) => { for (const next of found.slice(i + 1)) { if (next.depth <= step.depth) break; step.end = next.end } })
    return found
}
const stepAt = (text, type, line) => steps(text, type).find(s => s.line === line)

/** A comma after each value but the last: adding, moving or removing lines breaks that. */
function commas(text) {
    const lines = text.split('\n')
    lines.forEach((l, i) => {
        const next = lines.slice(i + 1).find(x => x.trim())?.trim(), s = l.trimEnd()
        if (!/^\s*["\d\-tfn{}[\]]/.test(s) || !next || /[{[]$/.test(s)) return
        lines[i] = /^[}\]@]/.test(next) ? s.replace(/,$/, '') : s.replace(/,?$/, ',')
    })
    return lines.join('\n')
}
const done = (lines, type) => type === 'JSON' ? commas(lines.join('\n')) : lines.join('\n')
/** JSON on one line has no line to work on. */
function unfold(text) {
    const lines = text.split('\n'), body = lines.slice(1, -1).join('\n')
    try { return core.blankComments(text).trim().split('\n').length <= 3 ? [lines[0], ...JSON.stringify(JSON.parse(body), null, 2).split('\n'), lines.at(-1)].join('\n') : text } catch { return text }
}
const json = (s) => /^(?:-?\d+(?:\.\d+)?|true|false|null|".*"|\[.*\]|\{.*\})$/.test(s) ? s : JSON.stringify(s)

/** Changes the fields of a step, and nothing else on its line. */
function setStep(text, type, line, fields) {
    const lines = text.split('\n'), item = stepAt(text, type, line), raw = lines[line], indent = indentOf(raw), s = raw.trim()
    if ('code' in item.fields) lines[line] = indent + value(fields, 'code')
    else {
        const rule = TYPES[type].rules.find(r => r.test(s)), { indices } = new RegExp(rule.source, `${rule.flags}d`).exec(s)
        let after = s
        for (const [name, at] of Object.entries(indices.groups).filter(([name, at]) => at && fields[name] !== undefined).sort((a, b) => b[1][0] - a[1][0])) {
            const typed = value(fields, name)
            after = after.slice(0, at[0]) + (type === 'JSON' && name === 'value' ? json(typed) : typed) + after.slice(at[1])
        }
        lines[line] = indent + after
    }
    const { label } = item.fields, changed = value(fields, 'label')
    // The other lines name the task
    if (TYPES[type]?.refs && label && changed && changed !== label) return done(lines, type).replaceAll(`[${label}]`, `[${changed}]`)
    return done(lines, type)
}

/** Adds a step after another one, or inside it. Returns { text, line }. */
function addStep(text, type, name, fields, at) {
    const { kinds, tree, last, within } = TYPES[type], wanted = kinds.find(k => k.name === name)
    if (type === 'JSON') text = unfold(text)
    const lines = text.split('\n'), all = steps(text, type)
    let after = all.find(s => s.line === at)
    const chosen = !!after
    let inside = chosen && (wanted.child || (wanted.inside && after.opens))
    if (wanted.first && !chosen) after = undefined
    else if (!chosen) {
        // At the end, but before what closes the diagram
        const root = within && all[0]?.opens ? all[0] : undefined
        const top = all.filter(s => s !== root && !last?.test(lines[s.line].trim()) && !all.some(o => o !== root && s.line > o.line && s.line <= o.end))
        after = tree ? all[0] : top.at(-1)
        inside = tree ? !!after : false
        if (wanted.inside) { const open = all.filter(s => s.opens).at(-1); if (open) { after = open; inside = true } }
        if (!after && within && all[0]?.opens) { after = all[0]; inside = true }
    }
    const given = { ...fields, alias: alias(value(fields, 'label')), json: json(value(fields, 'value')) }
    const fill = (s) => s.replace(/\{(\w+)\}/g, (all, k) => k in given ? value(given, k) : all)
    let added = [fill(wanted.text), ...Object.entries(wanted.then ?? {}).filter(([k]) => value(fields, k)).map(([, s]) => fill(s))].join('\n').split('\n')
    let place, indent = '', from
    const step = core.stepOf(lines)
    if (tree) {
        const mark = after ? markOf(lines[after.line]) : '*'
        added = [`${after && (inside || after === all[0]) ? mark + mark.at(-1) : mark} ${added[0]}`]
        place = after ? after.end + 1 : undefined
    } else if (after) {
        from = lines[after.line]
        indent = indentOf(from) + (inside ? step : '')
        place = inside && after.opens ? (wanted.inside || type === 'JSON' ? after.end : after.line + 1) : after.end + 1
    }
    if (place === undefined) {
        const body = lines.findLastIndex?.(l => REGEX_SETTINGS.test(l.trim()) && !/^@end/.test(l.trim()) || l.trim() === '</style>') ?? 0
        place = wanted.first && all.length ? all[0].line : Math.max(1, body + 1)
    }
    lines.splice(place, 0, ...added.map(l => indent + l.replace(/^\t+/, t => step.repeat(t.length))))
    return { text: done(lines, type), line: place }
}

function removeStep(text, type, line) {
    const { end } = stepAt(text, type, line), lines = text.split('\n')
    const [{ label } = {}] = [stepAt(text, type, line).fields]
    lines.splice(line, end - line + 1)
    // A task that is gone cannot be named by the others
    const rest = TYPES[type]?.refs && label && /requires|lasts/.test(text.split('\n')[line]) ? lines.filter(l => !l.includes(`[${label}]`)) : lines
    return done(rest, type)
}

/** Puts a step and its content after another one; in a tree, under it. Null when it makes no sense. */
function moveStep(text, type, line, target) {
    const item = stepAt(text, type, line), to = stepAt(text, type, target)
    if (!item || !to || (target >= item.line && target <= item.end)) return null
    const lines = text.split('\n'), tree = TYPES[type]?.tree
    let moved = lines.slice(item.line, item.end + 1)
    if (tree) {
        const mark = markOf(lines[to.line]), depth = item.depth
        moved = moved.map(l => l.replace(/[*+\-#]+/, m => mark.at(-1).repeat(m.length - depth + to.depth + 1)))
    } else {
        const old = indentOf(moved[0]), indent = indentOf(lines[to.line])
        moved = moved.map(l => l.startsWith(old) ? indent + l.slice(old.length) : l)
    }
    const at = to.end + 1
    lines.splice(at, 0, ...moved)
    lines.splice(item.line < at ? item.line : item.line + moved.length, moved.length)
    return { text: done(lines, type), line: item.line < at ? at - moved.length : at }
}

/** Swaps a step with the one before (-1) or after (1) at the same level. */
function shiftStep(text, type, line, by) {
    const all = steps(text, type), item = all.find(s => s.line === line)
    const inside = (s) => all.filter(o => o !== s && s.line > o.line && s.line <= o.end).at(-1)
    const near = all.filter(s => inside(s) === inside(item)), other = near[near.indexOf(item) + by]
    if (!other) return null
    const lines = text.split('\n'), [a, b] = by < 0 ? [other, item] : [item, other]
    const first = lines.slice(a.line, a.end + 1), gap = lines.slice(a.end + 1, b.line), second = lines.slice(b.line, b.end + 1)
    lines.splice(a.line, b.end - a.line + 1, ...second, ...gap, ...first)
    return { text: done(lines, type), line: by < 0 ? a.line : a.line + second.length + gap.length }
}

/** What the palette offers for a type, without the texts. */
const kindsOf = (type) => (TYPES[type]?.kinds ?? []).map(({ name, fields, values }) => ({ kind: name, fields, values }))

module.exports = { TYPES, steps, setStep, addStep, removeStep, moveStep, shiftStep, kindsOf }
