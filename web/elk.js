// Lays out diagrams with ELK in the browser. The JavaScript PlantUML has no ELK, but it gives its graphs to
// Graphviz as DOT and finds the shapes back by their colour in the SVG that Graphviz answers: this file
// answers the same kind of SVG, with positions computed by elkjs.
'use strict'

const TOKEN = /\s+|->|[{}[\];,:=]|"((?:[^"\\]|\\.)*)"|-?[\w.#]+/y

/** The DOT that PlantUML writes: { attrs, nodes, edges, children } for the graph and each subgraph. */
function parseDot(dot) {
    const tokens = []
    for (let at = 0; at < dot.length;) {
        // <<TABLE...>>: up to the bracket that closes the first one
        if (dot[at] === '<') {
            let depth = 0, end = at
            do { if (dot[end] === '<') depth++; else if (dot[end] === '>') depth-- } while (++end < dot.length && depth)
            tokens.push({ text: dot.slice(at, end) })
            at = end
            continue
        }
        TOKEN.lastIndex = at
        const m = TOKEN.exec(dot)
        if (!m) throw new Error(`Unexpected DOT: ${dot.slice(at, at + 40)}`)
        if (m[0].trim()) tokens.push({ text: m[1] ?? m[0], sign: m[1] === undefined && /^(?:->|[{}[\];,:=])$/.test(m[0]) })
        at = TOKEN.lastIndex
    }
    let i = 0
    const is = (sign) => tokens[i]?.sign && tokens[i].text === sign
    const skip = (sign) => is(sign) && !!++i
    const attributes = () => {
        const attrs = {}
        if (skip('[')) while (i < tokens.length && !skip(']')) {
            if (skip(',')) continue
            const name = tokens[i++].text
            if (skip('=')) attrs[name] = tokens[i++].text
        }
        return attrs
    }
    const end = () => ({ id: tokens[i++].text, port: skip(':') ? tokens[i++].text : undefined })
    function body(id) {
        const graph = { id, attrs: {}, nodes: [], edges: [], children: [] }
        while (i < tokens.length && !skip('}')) {
            if (skip(';')) continue
            if (is('{')) { i++; graph.children.push(body('')); continue }
            if (tokens[i].text === 'subgraph') { const name = tokens[i + 1].text; i += 3; graph.children.push(body(name)); continue }
            const from = end()
            if (skip('=')) graph.attrs[from.id] = tokens[i++].text
            else if (skip('->')) { const to = end(); graph.edges.push({ from, to, attrs: attributes() }) }
            else graph.nodes.push({ id: from.id, attrs: attributes() })
        }
        return graph
    }
    i = tokens.findIndex(t => t.sign && t.text === '{') + 1
    return body('root')
}

const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'))?.[1]
/** A label is an empty table with the size of the text: { color, width, height } */
const labelOf = (html) => html?.startsWith('<') ? { color: attribute(html, 'BGCOLOR'), width: Number(attribute(html, 'WIDTH')), height: Number(attribute(html, 'HEIGHT')) } : undefined

/** A node drawn as a table: its size, where its coloured part is, and the middle of the rows with a port. */
function tableOf(html) {
    const rows = [...html.matchAll(/<TR>(.*?)<\/TR>/gi)].map(r => [...r[1].matchAll(/<TD[^>]*>/gi)].map(([tag]) =>
        ({ width: Number(attribute(tag, 'WIDTH') ?? 0), height: Number(attribute(tag, 'HEIGHT') ?? 0), color: attribute(tag, 'BGCOLOR'), port: attribute(tag, 'PORT') })))
    const widths = [], ports = {}
    for (const row of rows) row.forEach((cell, n) => { widths[n] = Math.max(widths[n] ?? 0, cell.width) })
    const width = widths.reduce((a, b) => a + b, 0)
    let y = 0, part
    for (const row of rows) {
        const height = Math.max(0, ...row.map(c => c.height))
        row.forEach((cell, n) => {
            if (cell.port) ports[cell.port] = y + height / 2
            if (cell.color) part = { color: cell.color, x: widths.slice(0, n).reduce((a, b) => a + b, 0), y, width: cell.width, height: cell.height }
        })
        y += height
    }
    return { width, height: y, ports, part: part ?? { color: attribute(html.match(/<TABLE[^>]*>/i)[0], 'BGCOLOR'), x: 0, y: 0, width, height: y } }
}

/** The graph for ELK, and what to draw for each of its nodes and edges. */
function toElk(dot) {
    const graph = parseDot(dot), across = graph.attrs.rankdir === 'LR'
    const inches = (value, usual) => (Number(value) || usual) * 72
    const root = { id: 'root', children: [], edges: [], layoutOptions: {
        'elk.algorithm': 'layered', 'elk.direction': across ? 'RIGHT' : 'DOWN', 'elk.edgeRouting': 'ORTHOGONAL', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.spacing.nodeNode': String(inches(graph.attrs.nodesep, .35)), 'elk.layered.spacing.nodeNodeBetweenLayers': String(inches(graph.attrs.ranksep, .6)),
        'elk.spacing.edgeNode': '20', 'elk.layered.spacing.edgeNodeBetweenLayers': '20', 'elk.spacing.edgeEdge': '12', 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    } }
    // A node can be named several times; `at` is the group it is in, `rank` tells the ports of a group
    const nodes = new Map(), edges = [], drawn = new Map()
    function visit(part, group) {
        if (part.attrs.color) {
            const title = labelOf(part.attrs.label)
            const inner = { id: part.id, children: [], ports: [], layoutOptions: {} }
            group.children.push(inner)
            drawn.set(part.id, { color: part.attrs.color, title })
            group = inner
        }
        for (const { id, attrs } of part.nodes) {
            const known = nodes.get(id) ?? {}
            nodes.set(id, { ...known, attrs: { ...known.attrs, ...attrs }, group: part.attrs.rank ? known.group : group, rank: part.attrs.rank ?? known.rank })
            // The point that stands for a group can hold the title of the group
            if (id.startsWith('za') && attrs.label?.startsWith('<')) drawn.get(group.id).title = labelOf(attrs.label)
        }
        edges.push(...part.edges)
        for (const child of part.children) visit(child, group)
    }
    visit(graph, root)

    const ends = new Map() // id in DOT -> id in ELK
    for (const [id, { attrs, group, rank }] of nodes) {
        if (id.startsWith('za')) { ends.set(id, group.id); continue }
        const table = attrs.shape === 'plaintext' && tableOf(attrs.label)
        const width = table ? table.width : inches(attrs.width, 0), height = table ? table.height : inches(attrs.height, 0)
        ends.set(id, id)
        drawn.set(id, { color: attrs.color, shape: attrs.shape, rounded: attrs.style === 'rounded', part: table?.part })
        if (rank && group !== root) {
            const side = { source: across ? 'WEST' : 'NORTH', sink: across ? 'EAST' : 'SOUTH' }[rank]
            group.ports.push({ id, width, height, layoutOptions: { 'elk.port.side': side, 'elk.port.borderOffset': String(-(side === 'NORTH' || side === 'SOUTH' ? height : width) / 2) } })
            group.layoutOptions['elk.portConstraints'] = 'FIXED_SIDE'
        } else group.children.push({ id, width, height, ports: [], table })
    }
    const all = new Map()
    const index = (node) => { all.set(node.id, node); node.children?.forEach(index) }
    index(root)
    for (const [id, { title }] of drawn) {
        const node = all.get(id)
        if (!node?.children) continue
        node.layoutOptions['elk.padding'] = `[top=${(title?.height ?? 0) + 20},left=16,bottom=16,right=16]`
        node.layoutOptions['elk.nodeSize.constraints'] = '[MINIMUM_SIZE, PORTS]'
        node.layoutOptions['elk.nodeSize.minimum'] = `(${(title?.width ?? 0) + 30}, ${(title?.height ?? 0) + 36})`
    }

    /** A row of a table is a port on the side the arrow leaves or enters by. */
    function endOf({ id, port }, leaves) {
        const node = all.get(id), y = node?.table?.ports?.[port]
        if (y === undefined) return ends.get(id)
        const name = `${id}:${port}:${leaves}`
        if (!node.ports.some(p => p.id === name)) node.ports.push({ id: name, x: leaves ? node.width : 0, y, width: 0, height: 0, layoutOptions: { 'elk.port.side': leaves ? 'EAST' : 'WEST' } })
        node.layoutOptions = { 'elk.portConstraints': 'FIXED_POS' }
        return name
    }
    for (const { from, to, attrs } of edges) {
        if (!attrs.color) continue // only there to help Graphviz
        const id = `edge${root.edges.length}`
        const labels = [['label', 'CENTER'], ['taillabel', 'TAIL'], ['headlabel', 'HEAD']].map(([name, place]) => ({ ...labelOf(attrs[name]), place })).filter(l => l.color)
        drawn.set(id, { color: attrs.color, title: `${from.id}->${to.id}`, from: from.id, to: to.id, labels })
        root.edges.push({ id, sources: [endOf(from, true)], targets: [endOf(to, false)],
            labels: labels.map(({ width, height, place }, n) => ({ id: `${id}-${n}`, text: ' ', width, height, layoutOptions: { 'elk.edgeLabels.placement': place } })) })
    }
    for (const node of all.values()) delete node.table
    return { root, drawn }
}

/** Moves the end of an arrow from the box around a round shape to the shape itself. `before` is the previous point. */
function touch(end, before, { x, y, width, height }, shape) {
    if (!/^(?:ellipse|circle|diamond)$/.test(shape)) return end
    const rx = width / 2, ry = height / 2, cx = x + rx, cy = y + ry
    const depth = (d) => shape === 'diamond' ? 1 - Math.min(1, d) : Math.sqrt(Math.max(0, 1 - d * d))
    return Math.abs(end.x - before.x) < Math.abs(end.y - before.y)
        ? { x: end.x, y: cy + Math.sign(end.y - cy) * ry * depth(Math.abs(end.x - cx) / rx) }
        : { x: cx + Math.sign(end.x - cx) * rx * depth(Math.abs(end.y - cy) / ry), y: end.y }
}

/** The SVG Graphviz would answer, as far as PlantUML reads it. */
function toSvg(layout, drawn) {
    const out = [], height = layout.height, places = new Map([['root', { x: 0, y: 0 }]])
    const n = (value) => Number(value.toFixed(2)), at = ({ x, y }) => `${n(x)},${n(y - height)}`
    const corners = (x, y, w, h) => [{ x, y }, { x, y: y + h }, { x: x + w, y: y + h }, { x: x + w, y }, { x, y }]
    const box = (x, y, w, h, paint) => `<polygon ${paint} points="${corners(x, y, w, h).map(at).join(' ')}"/>`
    // Straight lines, written as the curves PlantUML expects
    const path = (points, paint) => `<path ${paint} d="M${at(points[0])}C${points.slice(1).map((p, k) => `${at(points[k])} ${at(p)} ${at(p)}`).join(' ')}"/>`
    const line = (color) => `fill="none" stroke="${color.toLowerCase()}"`, area = (color) => `fill="${color.toLowerCase()}" stroke="none"`
    const title = (text) => `<title>${text.replace('->', '&#45;&gt;')}</title>`
    function place(node, dx, dy) {
        for (const child of [...node.children ?? [], ...node.ports ?? []]) {
            const x = dx + child.x, y = dy + child.y, look = drawn.get(child.id)
            places.set(child.id, { x, y, width: child.width, height: child.height })
            if (look) {
                out.push(title(child.id), look.part ? box(x + look.part.x, y + look.part.y, look.part.width, look.part.height, area(look.part.color))
                    : look.shape === 'ellipse' || look.shape === 'circle' ? `<ellipse ${line(look.color)} cx="${n(x + child.width / 2)}" cy="${n(y + child.height / 2 - height)}" rx="${n(child.width / 2)}" ry="${n(child.height / 2)}"/>`
                        : look.rounded ? path(corners(x, y, child.width, child.height), line(look.color)) : box(x, y, child.width, child.height, line(look.color)))
                if (look.title) out.push(box(x + (child.width - look.title.width) / 2, y + 5, look.title.width, look.title.height, area(look.title.color)))
            }
            place(child, x, y)
        }
    }
    place(layout, 0, 0)
    for (const edge of layout.edges) {
        const look = drawn.get(edge.id), origin = places.get(edge.container ?? 'root'), section = edge.sections?.[0]
        if (!section) continue
        const points = [section.startPoint, ...section.bendPoints ?? [], section.endPoint].map(p => ({ x: p.x + origin.x, y: p.y + origin.y }))
        const last = points.length - 1, start = points[0], end = points[last]
        if (places.has(look.from)) points[0] = touch(start, points[1], places.get(look.from), drawn.get(look.from).shape)
        if (places.has(look.to)) points[last] = touch(end, points[last - 1], places.get(look.to), drawn.get(look.to).shape)
        out.push(title(look.title), path(points, line(look.color)))
        edge.labels?.forEach((label, k) => out.push(box(label.x + origin.x, label.y + origin.y, label.width, label.height, area(look.labels[k].color))))
    }
    const [w, h] = [Math.ceil(layout.width), Math.ceil(height)]
    return `<svg width="${w}pt" height="${h}pt" viewBox="0.00 0.00 ${w}.00 ${h}.00" xmlns="http://www.w3.org/2000/svg">\n<g id="graph0" class="graph" transform="scale(1 1) rotate(0) translate(0 ${n(height)})">\n${out.join('\n')}\n</g>\n</svg>\n`
}

/** DOT to SVG. `Worker` is the one of elkjs/lib/elk-worker: PlantUML needs the answer at once, elk.layout() gives a promise. */
function layoutWith({ Worker }) {
    const worker = new Worker()
    let answer
    worker.onmessage = ({ data }) => { answer = data }
    const ask = (message) => {
        worker.dispatcher.saveDispatch({ data: { id: 0, ...message } })
        if (answer.error) throw new Error(`ELK: ${answer.error.message ?? answer.error}`)
        return answer.data
    }
    ask({ cmd: 'register', algorithms: ['layered'] })
    return (dot) => {
        const { root, drawn } = toElk(dot)
        return toSvg(ask({ cmd: 'layout', graph: root }), drawn)
    }
}

module.exports = { parseDot, layoutWith }
