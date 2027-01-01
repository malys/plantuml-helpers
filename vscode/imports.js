// Draws technical files: docker-compose, Kubernetes, SQL schemas and OpenAPI. Names, images, ports and types are read.
// Values of variables and secrets never get in a diagram: in them, only the names of the other services are looked for.
'use strict'
const core = require('./core.js')
const { aliasFor } = require('./edit.js')
const { identify, iconOf } = require('./assist.js')

const list = (value) => Array.isArray(value) ? value : []
const isMap = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const map = (value) => isMap(value) ? value : {}
const word = (value) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
const code = (c) => `<U+00${c.charCodeAt(0).toString(16).toUpperCase()}>`
/** Text of a label: no line break, no quote, and none of the marks PlantUML would interpret, above all at the start of a line: !include, @enduml, } */
const escape = (text) => word(text).replace(/\s+/g, ' ').trim().replace(/"/g, "'").replace(/[\\%$<|]|^[!@'{}]|\/(?=')/g, code).replace(/([*_/~-])(?=\1)/g, '~$1')
const grey = (text) => `<color:#64748B>${text}</color>`
/** An address without its user and password. */
const bare = (address) => address.replace(/(\/\/)[^/]*@/g, '$1')
const short = (text, most) => text.length > most ? `${text.slice(0, most - 1)}…` : text
const quote = (lines) => `"${lines.join('\\n')}"`

/** The statements of a diagram, which know the files to include and the names already used. */
class Drawing {
    constructor(catalog, title) { Object.assign(this, { catalog, title, keys: new Set(), names: new Set(), lines: [] }) }
    alias(name) { const alias = aliasFor(name, this.names); this.names.add(alias); return alias }
    /** The icon and the shape of what runs an image: "bitnami/postgresql:16" */
    lookOf(...texts) {
        const found = texts.map(text => identify(text)).find(f => f?.key) ?? texts.map(text => identify(text)).find(f => f && f.kind !== 'actor'), icon = iconOf(this.catalog, found)
        if (icon) this.keys.add(icon.key)
        return { shape: found && found.kind !== 'component' ? found.kind : 'rectangle', lines: icon ? [`<$${icon.sprite}>`] : [] }
    }
    text({ elk, before = [] } = {}) {
        const name = this.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase()
        const text = [`@startuml ${name}`, ...[...this.keys].map(k => `!include <${k}>`), core.STYLE, 'skinparam defaultTextAlignment center', ...before, `title ${escape(this.title)}`, '', ...this.lines, '@enduml', ''].join('\n')
        return elk ? core.toggleElk(text) : text
    }
}

/**
 * The services that the values of a configuration point to: Map name -> port. A name counts in an address, before a port,
 * or alone in a variable that holds the name of a machine.
 */
function targetsIn(variables, known) {
    const found = new Map()
    for (const [key, value] of variables) {
        const isHost = /(?:HOST|HOSTNAME|SERVERS?|ADDR|ADDRESS|ENDPOINT|BROKERS?|URLS?|URI)$/i.test(key)
        for (const [, before, host, port] of word(value).matchAll(/(:\/\/(?:[^\s/@]*@)?|^|[\s,;=@])([a-z\d][\w.-]*)(?::(\d{2,5}))?(?![\w-])/gi)) {
            // "orders.shop.svc.cluster.local" is the service "orders"
            const name = known(host) ?? known(host.split('.')[0])
            if (name !== undefined && (port || before.includes('://') || isHost)) found.set(name, port ?? found.get(name))
        }
    }
    return found
}
const portLabel = (port) => port ? ` : port ${port}` : ''

// ---- docker-compose
const environmentOf = (env) => Array.isArray(env) ? env.map(word).map(line => { const [, key, value = ''] = line.match(/^([^=]*)=?([\s\S]*)$/); return [key, value] }) : Object.entries(map(env))
/** "127.0.0.1:8080:80/tcp" -> "8080" */
const publishedPort = (port) => isMap(port) ? word(port.published) : ((parts) => parts.length > 1 ? parts.at(-2) : '')(word(port).replace(/\/\w+$/, '').replace(/\$\{[^}]*?(?::?-([^}]*))?\}/g, '$1').split(':'))

function drawCompose(documents, { catalog, title = 'Services' }) {
    const services = {}
    for (const document of documents) for (const [name, service] of Object.entries(map(document.services))) services[name] = { ...services[name], ...map(service) }
    const names = Object.keys(services)
    if (!names.length) throw new Error('this file has no services.')
    const drawing = new Drawing(catalog, documents.map(d => word(d.name)).find(Boolean) || title)
    drawing.names.add('outside')
    const aliases = new Map(names.map(name => [name, drawing.alias(name)]))
    const host = new Map(names.flatMap(name => [[word(services[name].container_name) || name, name], [name, name]]))
    const networksOf = (s) => (Array.isArray(s.networks) ? s.networks.map(word) : Object.keys(map(s.networks))).sort()
    const areas = new Map(), exposed = [], arrows = []
    for (const name of names) {
        const service = services[name], image = word(service.image), build = bare(word(service.build) || word(service.build?.context))
        const { shape, lines } = drawing.lookOf(image, name)
        const volumes = list(service.volumes).map(v => isMap(v) ? (v.type === 'volume' ? word(v.source) : '') : (word(v).match(/^([\w][\w.-]*):/)?.[1] ?? '')).filter(Boolean)
        const label = [...lines, `<b>${escape(name)}</b>`, ...(image || build ? [grey(escape(short(image || `built from ${build}`, 44)))] : []), ...(volumes.length ? [grey(`volume ${escape(short(volumes.join(', '), 40))}`)] : []),
            ...(service.profiles ? [grey(`profile ${escape(list(service.profiles).join(', '))}`)] : [])]
        const area = networksOf(service).join(', ')
        areas.set(area, [...areas.get(area) ?? [], `${shape} ${quote(label)} as ${aliases.get(name)}`])
        const ports = list(service.ports).map(publishedPort).filter(Boolean)
        if (ports.length) exposed.push(`outside --> ${aliases.get(name)} : port ${escape(short(ports.join(', '), 40))}`)
        const links = targetsIn(environmentOf(service.environment), h => host.get(h))
        const waits = Array.isArray(service.depends_on) ? service.depends_on.map(word) : Object.keys(map(service.depends_on))
        for (const other of [...waits, ...list(service.links).map(l => word(l).split(':')[0])]) if (aliases.has(other) && !links.has(other)) links.set(other, undefined)
        for (const [other, port] of links) if (other !== name) arrows.push(`${aliases.get(name)} --> ${aliases.get(other)}${portLabel(port)}`)
    }
    if (exposed.length) drawing.lines.push('cloud "Outside" as outside', '')
    for (const [area, members] of areas) {
        // One frame around everything says nothing
        if (areas.size === 1 || !area) drawing.lines.push(...members)
        else drawing.lines.push(`frame "${area.includes(',') ? 'networks' : 'network'} ${escape(area)}" {`, ...members.map(m => `\t${m}`), '}')
    }
    drawing.lines.push('', ...exposed, ...new Set(arrows))
    return drawing.text({ elk: names.length > 2 })
}

// ---- Kubernetes
const WORKLOADS = /^(?:Deployment|StatefulSet|DaemonSet|ReplicaSet|Job|CronJob|Pod)$/
const DRAWN_KINDS = { ConfigMap: 'file', Secret: 'file', PersistentVolumeClaim: 'storage' }
const podOf = (r) => r.kind === 'Pod' ? { metadata: r.metadata, spec: r.spec } : map(r.kind === 'CronJob' ? r.spec?.jobTemplate?.spec?.template : r.spec?.template)
function drawKubernetes(documents, { catalog, title = 'Kubernetes' }) {
    const all = documents.flatMap(d => d.kind === 'List' || /List$/.test(word(d.kind)) && Array.isArray(d.items) ? list(d.items) : [d]).filter(r => isMap(r) && word(r.kind) && word(r.metadata?.name))
    if (!all.length) throw new Error('this file has no Kubernetes resources.')
    const drawing = new Drawing(catalog, title), spaceOf = (r) => word(r.metadata.namespace) || 'default', areas = new Map(), nodes = new Map(), arrows = new Set(), others = []
    const key = (kind, name, space) => `${kind} ${space}/${name}`
    const add = (kind, name, space, shape, lines) => {
        if (nodes.has(key(kind, name, space))) return nodes.get(key(kind, name, space))
        const alias = drawing.alias(`${name} ${kind}`)
        nodes.set(key(kind, name, space), alias)
        areas.set(space, [...areas.get(space) ?? [], `${shape} ${quote([...lines, `<b>${escape(name)}</b>`, grey(kind)])} as ${alias}`])
        return alias
    }
    const workloads = all.filter(r => WORKLOADS.test(r.kind)), services = all.filter(r => r.kind === 'Service')
    for (const r of all) {
        const name = word(r.metadata.name), space = spaceOf(r)
        if (WORKLOADS.test(r.kind)) {
            const containers = list(map(podOf(r).spec).containers), images = containers.map(c => word(c?.image)).filter(Boolean), { shape, lines } = drawing.lookOf(...images, name)
            const count = Number(r.spec?.replicas) > 1 ? ` × ${Number(r.spec.replicas)}` : '', alias = drawing.alias(`${name} ${r.kind}`)
            nodes.set(key(r.kind, name, space), alias)
            areas.set(space, [...areas.get(space) ?? [], `${shape} ${quote([...lines, `<b>${escape(name)}</b>`, grey(r.kind + count), ...images.slice(0, 4).map(i => grey(escape(short(i, 44))))])} as ${alias}`])
        } else if (r.kind === 'Service') {
            const ports = list(r.spec?.ports).map(p => word(p?.port)).filter(Boolean)
            add('Service', name, space, 'hexagon', [])
            if (/^(?:LoadBalancer|NodePort)$/.test(word(r.spec?.type))) arrows.add(`outside --> ${nodes.get(key('Service', name, space))}${ports.length ? ` : port ${escape(ports.join(', '))}` : ''}`)
        } else if (r.kind === 'Ingress') add('Ingress', name, space, 'boundary', [])
        else if (!DRAWN_KINDS[r.kind] && !/^(?:Namespace|HorizontalPodAutoscaler)$/.test(r.kind)) others.push(`${escape(r.kind)}: ${escape(name)}`)
    }
    for (const r of all.filter(r => DRAWN_KINDS[r.kind])) add(r.kind, word(r.metadata.name), spaceOf(r), DRAWN_KINDS[r.kind], [])
    for (const r of all.filter(r => r.kind === 'Ingress')) {
        const from = nodes.get(key('Ingress', r.metadata.name, spaceOf(r))), rules = list(r.spec?.rules)
        const hosts = [...new Set(rules.map(rule => word(rule?.host)).filter(Boolean))]
        arrows.add(`outside --> ${from}${hosts.length ? ` : ${escape(short(hosts.join(', '), 60))}` : ''}`)
        const ends = rules.flatMap(rule => list(rule?.http?.paths).map(p => [word(p?.path), word(p?.backend?.service?.name) || word(p?.backend?.serviceName)]))
        const fallback = word(r.spec?.defaultBackend?.service?.name)
        for (const [path, service] of [...ends, ...(fallback ? [['', fallback]] : [])]) if (service) arrows.add(`${from} --> ${add('Service', service, spaceOf(r), 'hexagon', [])}${path && path !== '/' ? ` : ${escape(path)}` : ''}`)
    }
    for (const s of services) {
        const selector = Object.entries(map(s.spec?.selector))
        for (const w of workloads) {
            const labels = map(podOf(w).metadata?.labels)
            if (selector.length && spaceOf(w) === spaceOf(s) && selector.every(([k, v]) => word(labels[k]) === word(v))) arrows.add(`${nodes.get(key('Service', s.metadata.name, spaceOf(s)))} --> ${nodes.get(key(w.kind, w.metadata.name, spaceOf(w)))}`)
        }
    }
    const maps = new Map(all.filter(r => r.kind === 'ConfigMap').map(r => [key('ConfigMap', r.metadata.name, spaceOf(r)), Object.entries(map(r.data))]))
    for (const w of workloads) {
        const space = spaceOf(w), from = nodes.get(key(w.kind, w.metadata.name, space)), spec = map(podOf(w).spec), variables = [], uses = new Set()
        const use = (kind, name) => { if (word(name)) uses.add(JSON.stringify([kind, word(name)])) }
        for (const c of [...list(spec.containers), ...list(spec.initContainers)].filter(isMap)) {
            for (const e of list(c.env).filter(isMap)) {
                variables.push([word(e.name), e.value])
                use('ConfigMap', e.valueFrom?.configMapKeyRef?.name)
                use('Secret', e.valueFrom?.secretKeyRef?.name)
            }
            for (const e of list(c.envFrom).filter(isMap)) { use('ConfigMap', e.configMapRef?.name); use('Secret', e.secretRef?.name) }
        }
        for (const v of list(spec.volumes).filter(isMap)) { use('ConfigMap', v.configMap?.name); use('Secret', v.secret?.secretName); use('PersistentVolumeClaim', v.persistentVolumeClaim?.claimName) }
        for (const [kind, name] of [...uses].map(u => JSON.parse(u))) {
            variables.push(...maps.get(key(kind, name, space)) ?? [])
            arrows.add(`${from} ..> ${add(kind, name, space, DRAWN_KINDS[kind], [])}`)
        }
        for (const t of list(w.spec?.volumeClaimTemplates)) if (word(t?.metadata?.name)) arrows.add(`${from} ..> ${add('PersistentVolumeClaim', word(t.metadata.name), space, 'storage', [])}`)
        const known = new Map(services.filter(s => spaceOf(s) === space).map(s => [s.metadata.name, s])), full = new Map(services.map(s => [`${s.metadata.name}.${spaceOf(s)}`, s]))
        for (const [s, port] of targetsIn(variables, h => full.get(h.split('.').slice(0, 2).join('.')) ?? (h.includes('.') ? undefined : known.get(h)))) arrows.add(`${from} --> ${nodes.get(key('Service', s.metadata.name, spaceOf(s)))}${portLabel(port)}`)
    }
    const scaled = all.filter(r => r.kind === 'HorizontalPodAutoscaler').map(r => `Autoscaler: ${escape(r.metadata.name)}, ${escape(r.spec?.scaleTargetRef?.name)} × ${Number(r.spec?.minReplicas) || 1} to ${Number(r.spec?.maxReplicas) || 1}`)
    const lines = [...arrows]
    if (lines.some(a => a.startsWith('outside '))) drawing.lines.push('cloud "Outside" as outside', '')
    for (const [space, members] of areas) {
        if (areas.size === 1 && space === 'default') drawing.lines.push(...members)
        else drawing.lines.push(`frame "namespace ${escape(space)}" {`, ...members.map(m => `\t${m}`), '}')
    }
    drawing.lines.push('', ...lines)
    if (scaled.length || others.length) drawing.lines.push('', 'legend right', '<b>Also in these files</b>', ...[...scaled, ...others].slice(0, 30), ...(scaled.length + others.length > 30 ? [`+${scaled.length + others.length - 30} more`] : []), 'end legend')
    return drawing.text({ elk: nodes.size > 2 })
}

// ---- SQL
const NAME = String.raw`(?:"(?:[^"]|"")+"|\x60[^\x60]+\x60|\[[^\]]+\]|[\p{L}_][\p{L}\d_$#]*)`, FULL_NAME = `${NAME}(?:\\s*\\.\\s*${NAME}){0,2}`
const nameParts = (name) => [...name.matchAll(new RegExp(NAME, 'gu'))].map(([part]) => part.replace(/^["`[]|["`\]]$/g, '').replace(/""/g, '"'))
/** The parts between commas from `from`, just after a parenthesis, until it is closed. Comments are dropped, and texts are kept whole. */
function partsFrom(text, from) {
    const parts = ['']
    for (let i = from, depth = 0; i < text.length; i++) {
        const c = text[i], two = text.slice(i, i + 2)
        if (two === '--' || c === '#') { i = (text.indexOf('\n', i) + 1 || text.length + 1) - 2; parts[parts.length - 1] += ' '; continue }
        if (two === '/*') { i = (text.indexOf('*/', i + 2) + 1 || text.length); continue }
        if (/['"`[]/.test(c)) {
            const close = c === '[' ? ']' : c
            let end = i + 1
            while (end < text.length && (text[end] !== close || text[end + 1] === close && close !== ']')) end += text[end] === close ? 2 : 1
            parts[parts.length - 1] += text.slice(i, end + 1)
            i = end
            continue
        }
        if (c === '(') depth++
        else if (c === ')' && depth-- === 0) break
        else if (c === ',' && !depth) { parts.push(''); continue }
        parts[parts.length - 1] += c
    }
    return parts.map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean)
}
/** The tables of a schema: Map key -> { schema, name, columns: [{ name, type, required, primary, unique }], links: [{ columns, to }] } */
function readSql(text) {
    const tables = new Map(), keyOf = (parts) => parts.slice(-2).join('.').toLowerCase()
    const find = (name) => { const parts = nameParts(name); return tables.get(keyOf(parts)) ?? [...tables.values()].find(t => t.name.toLowerCase() === parts.at(-1).toLowerCase()) }
    const columnsIn = (s) => s ? nameParts(s) : []
    const foreign = new RegExp(`FOREIGN\\s+KEY\\s*(?:${NAME}\\s*)?\\(([^)]*)\\)\\s*REFERENCES\\s+(${FULL_NAME})`, 'iu'), later = []
    const constraint = (table, part) => {
        const link = part.match(foreign), same = (names) => table.columns.filter(c => names.some(n => n.toLowerCase() === c.name.toLowerCase()))
        if (link) return void later.push([table, columnsIn(link[1]), link[2]])
        const [, kind, names] = part.match(/\b(PRIMARY\s+KEY|UNIQUE)\b[^(]*\(([^)]*)\)/i) ?? [], mine = same(columnsIn(names))
        if (/^P/i.test(kind ?? '')) mine.forEach(c => { c.primary = c.required = true; c.unique ||= mine.length === 1 })
        else if (mine.length === 1) mine[0].unique = true
    }
    const comments = [...text.matchAll(/\/\*(?!!)[\s\S]*?\*\//g)].map(m => [m.index, m.index + m[0].length])
    for (const m of text.matchAll(new RegExp(`\\bCREATE\\s+(?:GLOBAL\\s+|LOCAL\\s+|TEMP(?:ORARY)?\\s+|UNLOGGED\\s+|EXTERNAL\\s+)*TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${FULL_NAME})\\s*\\(`, 'giu'))) {
        // In a comment, it is not a table
        if (/--|^\s*#/.test(text.slice(text.lastIndexOf('\n', m.index) + 1, m.index)) || comments.some(([from, to]) => m.index > from && m.index < to)) continue
        const parts = nameParts(m[1]), table = { schema: parts.at(-2) ?? '', name: parts.at(-1), columns: [], links: [] }, rest = []
        for (const part of partsFrom(text, m.index + m[0].length)) {
            // "key text" and "index varchar(9)" are columns, "KEY name (column)" is not
            if (/^(?:CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|FULLTEXT|SPATIAL|EXCLUDE|LIKE|PERIOD\s+FOR)\b|^(?:KEY|INDEX)\b[^(]*\((?!\s*(?:\d|max\b))/i.test(part)) { rest.push(part); continue }
            const column = part.match(new RegExp(`^(${NAME})\\s*(.*)$`, 'u'))
            if (!column) continue
            const [type] = column[2].match(/^[\p{L}_]\w*(?:\s+(?:varying|precision|unsigned))?(?:\s*\([^)]*\))?(?:\s+with(?:out)?\s+time\s+zone)?(?:\[\])*/iu) ?? [''], primary = /\bPRIMARY\s+KEY\b/i.test(column[2])
            const item = { name: nameParts(column[1])[0], type: type.toLowerCase(), required: primary || /\bNOT\s+NULL\b/i.test(column[2]), primary, unique: primary || /\bUNIQUE\b/i.test(column[2]) }
            table.columns.push(item)
            const to = column[2].match(new RegExp(`\\bREFERENCES\\s+(${FULL_NAME})`, 'iu'))
            if (to) later.push([table, [item.name], to[1]])
        }
        rest.forEach(part => constraint(table, part))
        tables.set(keyOf(parts), table)
    }
    for (const m of text.matchAll(new RegExp(`\\bALTER\\s+TABLE\\s+(?:ONLY\\s+|IF\\s+EXISTS\\s+)*(${FULL_NAME})\\s+([^;]*)`, 'giu'))) {
        const table = /\b(?:KEY|UNIQUE)\b/i.test(m[2]) && find(m[1])
        if (table) for (const part of partsFrom(m[2], 0)) if (/^ADD\b/i.test(part)) constraint(table, part)
    }
    for (const [table, columns, to] of later) { const target = find(to); if (target) table.links.push({ columns, to: target }) }
    return [...tables.values()]
}
function drawSql(text, { title = 'Database' }) {
    const tables = readSql(text)
    if (!tables.length) throw new Error('this file has no CREATE TABLE.')
    const schemas = [...new Set(tables.map(t => t.schema))]
    const draw = (name, details) => {
        const drawing = new Drawing(undefined, name), aliases = new Map(tables.map(t => [t, drawing.alias(t.name)]))
        const entity = (t, indent) => {
            const linked = new Set(t.links.flatMap(l => l.columns.map(c => c.toLowerCase()))), line = (c) => `${indent}\t${t.columns.some(k => k.primary) ? '' : '{field} '}${c.required ? '*' : ' '} ${escape(c.name)}${c.type ? ` : ${escape(c.type)}` : ''}${c.primary ? ' <<PK>>' : ''}${linked.has(c.name.toLowerCase()) ? ' <<FK>>' : ''}`
            const keys = t.columns.filter(c => c.primary), others = t.columns.filter(c => !c.primary)
            return details ? [`${indent}entity "${escape(t.name)}" as ${aliases.get(t)} {`, ...keys.map(line), ...(keys.length ? [`${indent}\t--`] : []), ...others.map(line), `${indent}}`] : [`${indent}entity "${escape(t.name)}" as ${aliases.get(t)}`]
        }
        for (const schema of schemas) {
            const mine = tables.filter(t => t.schema === schema), framed = schema && schemas.length > 1
            drawing.lines.push(...(framed ? [`package "${escape(schema)}" {`] : []), ...mine.flatMap(t => entity(t, framed ? '\t' : '')), ...(framed ? ['}'] : []))
        }
        drawing.lines.push('', ...new Set(tables.flatMap(t => t.links.map(({ columns, to }) => {
            const mine = t.columns.filter(c => columns.some(n => n.toLowerCase() === c.name.toLowerCase()))
            return `${aliases.get(to)} ${mine.length && mine.every(c => c.required) ? '||' : '|o'}--${mine.length === 1 && mine[0].unique ? 'o|' : 'o{'} ${aliases.get(t)}${details ? ` : ${columns.map(escape).join(', ')}` : ''}`
        }))))
        return drawing.text({ elk: tables.length > 2, before: ['hide circle', 'hide empty members'] }).replace('skinparam defaultTextAlignment center\n', '')
    }
    return [...(tables.length > 20 ? [draw(`${title} - overview`, false)] : []), draw(title, true)].join('\n')
}

// ---- OpenAPI
const METHODS = { get: '#2563EB', post: '#15803D', put: '#B45309', patch: '#7E22CE', delete: '#DC2626', head: '#475569', options: '#475569', trace: '#475569' }
const referenced = (schema) => word(schema?.$ref).split('/').at(-1)
/** "Pet", "Pet[]", "string (date)", with the schemas it names. */
function typeOf(schema, depth = 0) {
    if (!isMap(schema) || depth > 5) return { text: '', refs: [] }
    if (schema.$ref) return { text: referenced(schema), refs: [referenced(schema)] }
    if (schema.type === 'array' || schema.items) { const { text, refs } = typeOf(schema.items, depth + 1); return { text: `${text || 'any'}[]`, refs, many: true } }
    const parts = ['oneOf', 'anyOf', 'allOf'].flatMap(k => list(schema[k])).map(s => typeOf(s, depth + 1))
    if (parts.length) return { text: short(parts.map(p => p.text).filter(Boolean).join(' or '), 50), refs: parts.flatMap(p => p.refs) }
    const extra = isMap(schema.additionalProperties) ? typeOf(schema.additionalProperties, depth + 1) : undefined
    if (extra) return { text: `map of ${extra.text || 'any'}`, refs: extra.refs, many: true }
    return { text: `${Array.isArray(schema.type) ? schema.type.map(word).join(' or ') : word(schema.type)}${word(schema.format) ? ` (${word(schema.format)})` : ''}`, refs: [] }
}
function drawOpenApi(document, { title = 'API' }) {
    const name = word(document.info?.title) || title, drawing = new Drawing(undefined, `${name} - endpoints`), tags = new Map()
    for (const [path, methods] of Object.entries(map(document.paths))) for (const [method, operation] of Object.entries(map(methods))) {
        if (!Object.hasOwn(METHODS, method) || !isMap(operation)) continue
        const tag = word(list(operation.tags)[0]) || path.split('/').find(p => p && !/^(?:api|v\d+)$|^\{/.test(p)) || 'Others'
        const summary = word(operation.summary) || word(operation.operationId)
        tags.set(tag, [...tags.get(tag) ?? [], `<color:${METHODS[method]}><b>${method.toUpperCase()}</b></color> ${operation.deprecated ? `<s>${escape(path)}</s>` : escape(path)}${summary ? `  ${grey(escape(short(summary, 60)))}` : ''}`])
    }
    const views = []
    if (tags.size) {
        const servers = list(document.servers).map(s => bare(word(s?.url))).concat(document.host ? [`${word(document.host)}${word(document.basePath)}`] : []).filter(Boolean)
        const security = Object.entries(map(document.components?.securitySchemes ?? document.securityDefinitions)).map(([id, s]) => `${id} (${[s?.type, s?.scheme, s?.in].map(word).filter(Boolean).join(', ')})`)
        drawing.lines.push(`rectangle ${quote([`<b>${escape(name)}</b>`, ...(word(document.info?.version) ? [grey(`version ${escape(document.info.version)}`)] : []), ...servers.slice(0, 4).map(s => grey(escape(short(s, 60)))), ...security.slice(0, 6).map(s => grey(escape(`access: ${s}`)))])} as api`, '')
        drawing.names.add('api')
        for (const [tag, lines] of tags) { const alias = drawing.alias(tag); drawing.lines.push(`rectangle ${quote([`<b>${escape(tag)}</b>`, ...lines])} as ${alias}`, `api --> ${alias}`) }
        views.push(drawing.text({ before: ['left to right direction', 'skinparam nodesep 12'] }).replace('skinparam defaultTextAlignment center\n', ''))
    }
    const schemas = Object.entries(map(document.components?.schemas ?? document.definitions)).filter(([, s]) => isMap(s))
    if (schemas.length) {
        const model = new Drawing(undefined, `${name} - data`), aliases = new Map(schemas.map(([id]) => [id, model.alias(id)])), arrows = new Set()
        for (const [id, schema] of schemas) {
            const alias = aliases.get(id), all = [schema, ...list(schema.allOf).filter(s => isMap(s) && !s.$ref)], required = new Set(all.flatMap(s => list(s.required)).map(word)), fields = all.flatMap(s => Object.entries(map(s.properties)))
            for (const parent of list(schema.allOf).map(referenced)) if (aliases.has(parent)) arrows.add(`${aliases.get(parent)} <|-- ${alias}`)
            if (Array.isArray(schema.enum)) { model.lines.push(`enum "${escape(id)}" as ${alias} {`, ...schema.enum.slice(0, 20).map(v => `\t${escape(String(v))}`), ...(schema.enum.length > 20 ? ['\t...'] : []), '}'); continue }
            const own = fields.length ? undefined : typeOf({ ...schema, allOf: undefined })
            model.lines.push(`class "${escape(id)}" as ${alias} {`, ...fields.map(([field, s]) => `\t{field} ${required.has(field) ? '*' : ' '} ${escape(field)}${typeOf(s).text ? ` : ${escape(typeOf(s).text)}` : ''}`), ...(own?.text && own.text !== 'object' ? [`\t${escape(own.text)}`] : []), '}')
            for (const [field, s] of [...fields, ...(own ? [['', { ...schema, allOf: undefined }]] : [])]) { const { refs, many } = typeOf(s); for (const ref of refs) if (aliases.has(ref)) arrows.add(`${alias} --> ${many ? '"*" ' : ''}${aliases.get(ref)}${field ? ` : ${escape(field)}` : ''}`) }
        }
        model.lines.push('', ...arrows)
        views.push(model.text({ elk: schemas.length > 2, before: ['hide circle', 'hide empty members'] }).replace('skinparam defaultTextAlignment center\n', ''))
    }
    if (!views.length) throw new Error('this description has neither endpoints nor schemas.')
    return views.join('\n')
}

/**
 * The diagrams of some files, of one or several kinds: { text, name }. Throws when nothing is known in them.
 * `yaml` is the module of that name. `files`: [{ name, text }]
 */
function drawFiles(files, { yaml, catalog }) {
    const compose = [], kubernetes = [], views = [], sql = [], baseOf = (file) => file.replace(/^.*[\\/]|\.\w+$/g, '')
    for (const { name, text: raw } of files) {
        const text = raw.replace(/^\uFEFF/, ''), fail = (why) => { throw new Error(files.length > 1 ? `${name.replace(/^.*[\\/]/, '')}: ${why}` : why) }
        if (/\.(?:sql|ddl)$/i.test(name)) { sql.push(text); continue }
        const helm = 'this is a Helm template. Give the result of "helm template" instead.'
        if (/\{\{-?\s*(?:\.(?:Values|Release|Chart)\b|include\s)/.test(text)) fail(helm)
        let documents
        try {
            documents = yaml.parseAllDocuments(text, { merge: true, logLevel: 'silent' }).map(d => { if (d.errors.length) throw d.errors[0]; return d.toJS({ maxAliasCount: 1000 }) }).filter(isMap)
        } catch (e) { fail(/\{\{/.test(text) ? helm : `this file cannot be read: ${e.message.split('\n')[0]}`) }
        const before = compose.length + kubernetes.length + views.length
        for (const d of documents) {
            if (d.openapi || d.swagger) views.push(drawOpenApi(d, { title: baseOf(name) }))
            else if (d.apiVersion && d.kind) kubernetes.push(d)
            else if (isMap(d.services)) compose.push(d)
        }
        if (before === compose.length + kubernetes.length + views.length) fail('this is neither docker-compose, Kubernetes, SQL, OpenAPI nor Keycloak.')
    }
    const name = baseOf(files[0].name).replace(/[^\p{L}\p{N}-]+/gu, '-') || 'diagram'
    if (compose.length) views.push(drawCompose(compose, { catalog }))
    if (kubernetes.length) views.push(drawKubernetes(kubernetes, { catalog }))
    if (sql.length) views.push(drawSql(sql.join('\n'), { title: /^(?:schema|dump|init|structure|db)?$/i.test(name) ? 'Database' : name.replace(/[-_]+/g, ' ') }))
    return { text: views.join('\n'), name: `${name}.puml` }
}
/** Whether these files are the ones of Keycloak, which has its own module. */
const isKeycloak = (files) => files.every(({ name, text }) => /\.json$/i.test(name) && !/"(?:openapi|swagger|apiVersion)"\s*:/.test(text.slice(0, 20000)))

module.exports = { drawFiles, isKeycloak, readSql, targetsIn }
