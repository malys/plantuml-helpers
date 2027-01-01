// The web version: what replaces VS Code and the Java PlantUML. The last test runs the built page in Chrome.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { browse, chrome } from './fixtures/chrome.mjs'
import { png } from './fixtures/outline.mjs'

const require = createRequire(import.meta.url), root = fileURLToPath(new URL('..', import.meta.url))
const page = (file) => {
    const module = { exports: {} }
    new Function('module', 'exports', fs.readFileSync(path.join(root, 'web', file), 'utf8'))(module, module.exports)
    return module.exports
}
const { typeOf, errorOf, encode, runWith, withSource } = require('../vscode/render.js'), { parseDot, layoutWith } = require('../vscode/elk.js'), { pieces } = page('highlight.js')
const label = (color, width, height) => `<<TABLE BGCOLOR="${color}" FIXEDSIZE="TRUE" WIDTH="${width}" HEIGHT="${height}"><TR><TD></TD></TR></TABLE>>`
// As PlantUML 1.2026.10 writes it: a group with a title and a port, a state, a table with a named row, a use case
const DOT = `digraph unix {
nodesep=.486111;
rankdir=LR;
sh0001 [shape=ellipse,label="",width=1.5,height=.5,color="#000001"];
sh0002 [shape=plaintext,label=<<TABLE BGCOLOR="#000002" BORDER="0"><TR><TD FIXEDSIZE="TRUE" WIDTH="40.0" HEIGHT="20"></TD></TR><TR><TD FIXEDSIZE="TRUE" WIDTH="40.0" HEIGHT="10" PORT="row"></TD></TR></TABLE>>];
subgraph cluster3p0 {label="";subgraph cluster3 {style=solid;color="#00000A";labeljust="c";label=${label('#00000B', 30, 8)};
{rank=source;sh0004;}
sh0004 [shape=rect,label="",width=.166667,height=.166667,color="#000004"];
sh0004->za1;
za1 [shape=point,width=.01,label=""];
sh0005 [shape=rect,style=rounded,label="",width=1,height=.5,color="#000005"];
}}
sh0001->sh0005[arrowtail=none,arrowhead=none,minlen=1,color="#000006",label=${label('#000007', 37, 15)},headlabel=${label('#000008', 7, 13)}];
sh0002:row->za1[arrowtail=none,arrowhead=none,minlen=1,color="#000009"];
sh0004:P->sh0005[arrowtail=none,arrowhead=none,minlen=1,color="#00000C"];
}`

test('ELK answers the SVG that PlantUML expects from Graphviz', () => {
    const graph = parseDot(DOT)
    assert.equal(graph.attrs.rankdir, 'LR')
    assert.deepEqual(graph.edges.map(e => [e.from.id, e.from.port, e.to.id]), [['sh0001', undefined, 'sh0005'], ['sh0002', 'row', 'za1'], ['sh0004', 'P', 'sh0005']])
    const svg = layoutWith(require('elkjs/lib/elk-worker.min.js'))(DOT)
    assert.doesNotMatch(svg, /NaN|undefined/)
    // Every shape, arrow and label is there, once, by its colour
    for (const n of ['1', '2', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c']) assert.equal(svg.split(`"#00000${n}"`).length, 2, n)
    assert.match(svg, /<title>sh0001&#45;&gt;sh0005<\/title>\n<path fill="none" stroke="#000006" d="M[\d.,-]+C/)
    const numbers = (color, name) => svg.match(new RegExp(`"#0000${color}"[^>]*? ${name}="([^"]*)"`))[1].match(/-?[\d.]+/g).map(Number)
    const xs = (list) => list.filter((_, i) => i % 2 === 0), ys = (list) => list.filter((_, i) => i % 2)
    const group = numbers('0a', 'points'), inside = numbers('05', 'd'), start = numbers('06', 'd')
    assert.ok(Math.min(...xs(group)) < Math.min(...xs(inside)) && Math.max(...xs(group)) > Math.max(...xs(inside)), 'the group is around its content')
    // The arrow leaves from the ellipse, not from the box around it, and to the right
    const cx = numbers('01', 'cx')[0], cy = numbers('01', 'cy')[0]
    assert.ok(Math.abs(((start[0] - cx) / 54) ** 2 + ((start[1] - cy) / 18) ** 2 - 1) < .01)
    // The arrow of the row leaves at its height
    assert.ok(Math.abs(numbers('09', 'd')[1] - (Math.min(...ys(numbers('02', 'points'))) + 25)) < .02)
})

test('the type of the diagram and its errors are read from the image and the text', () => {
    const shapes = '<g class="entity"></g>', type = (text, svg = shapes) => typeOf(`@startuml\n${text}\n@enduml`, svg)
    assert.equal(type('A -> B', '<g class="participant participant-head">'), 'SEQUENCE')
    assert.equal(type('start\n:Pay;\nstop', '<rect/>'), 'ACTIVITY')
    assert.equal(type('robust "A" as a', '<rect/>'), 'TIMING')
    assert.equal(type('[*] --> A'), 'STATE')
    assert.equal(type('interface A\nclass B\nA <|-- B'), 'CLASS')
    assert.equal(type('entity A {\n id\n}\nA ||--o{ B'), 'CLASS')
    assert.equal(type('class A\nA -[hidden]right- B'), 'CLASS')
    assert.equal(type('interface A\ncomponent B'), 'DESCRIPTION')
    assert.equal(type('[A] --> (B)'), 'DESCRIPTION')
    assert.equal(type("' class A\n!include <C4/C4_Context>\nPerson(a, \"A\")"), 'DESCRIPTION')
    assert.equal(errorOf(shapes), undefined)
    assert.equal(errorOf('<rect fill="#33FF02"/><text x="1">[From textarea (line 2) ]</text><text>foo</text><text> Syntax &lt;Error&gt;</text>'), 'line 2: Syntax <Error>')
})

test('the text is coloured without changing it', () => {
    const text = `@startuml
' a "comment"
!include <C4/C4_Container>
skinparam backgroundColor #EEE
actor "The User" as u <<admin>>
class node_1
u --> node_1 : it's a note
A -[#red]left-> B
A->B
A->>B
C <|-- D
E ||--o{ F
Person(p, "P")
/' several
lines '/
state x
@enduml
/' not closed`
    const found = pieces(text), all = (kind) => found.filter(p => p[0] === kind).map(p => p[1])
    assert.equal(found.map(p => p[1]).join(''), text)
    assert.deepEqual(all('comment'), ['\' a "comment"', "/' several\nlines '/", "/' not closed"])
    assert.deepEqual(all('directive'), ['@startuml', '!include', '@enduml'])
    assert.deepEqual(all('string'), ['<C4/C4_Container>', '"The User"', '"P"'])
    assert.deepEqual(all('keyword'), ['skinparam', 'actor', 'as', 'class', 'note', 'state'])
    assert.deepEqual(all('arrow'), ['-->', '-[#red]left->', '->', '->>', '<|--', '||--o{'])
    assert.deepEqual([all('color'), all('stereotype'), all('macro')], [['#EEE'], ['<<admin>>'], ['Person']])
    const started = performance.now()
    for (const nasty of ['-', '<', '"', '#', '|', "/'", 'a', '.-', '<<', '<$', '-[', '!include <', ' <']) assert.equal(pieces(nasty.repeat(50000)).map(p => p[1]).join('').length, nasty.length * 50000)
    assert.ok(performance.now() - started < 5000, 'colouring is slow')
})

test('a PNG carries the code of its diagram', () => {
    const text = '@startuml\nA -> é\n@enduml', image = Buffer.from(withSource(png(''), text)), size = image.readUInt32BE(33)
    assert.equal(require('../vscode/cli.js').sourceOf(image), text)
    assert.equal(image.length, 33 + 12 + size)
    assert.equal(image.readUInt32BE(33 + 8 + size), zlib.crc32(image.subarray(37, 41 + size)))
})

test('a server gets the diagram, and says what is wrong', async (t) => {
    const text = '@startuml\nA -> é\n@enduml', encoded = await encode(text)
    const to = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_', from = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    assert.equal(zlib.inflateRawSync(Buffer.from(encoded.replace(/./g, c => from[to.indexOf(c)]), 'base64')).toString(), text)
    let answer = '<svg>ok</svg>', asked
    const server = http.createServer((request, response) => { asked = request.url; response.end(answer) })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => { server.closeAllConnections?.(); server.close() })
    let address = `http://127.0.0.1:${server.address().port}/`
    const run = runWith({ serverOf: () => address, draw: async () => { throw new Error('drawn in the page') } })
    assert.deepEqual(await run('', text), { image: answer })
    assert.equal(asked, `/svg/${encoded}`)
    answer = 'java.lang.NoClassDefFoundError: org/eclipse/elk/core'
    assert.match((await run('', '@startuml\n!pragma layout elk\n@enduml')).error, /has no ELK/)
    address = ''
    assert.deepEqual(await run('', text), { error: 'PlantUML failed: drawn in the page' })
})

test('the page draws neither what is out of date nor the same text twice', async () => {
    const drawn = [], run = runWith({ serverOf: () => '', draw: async (text) => { drawn.push(text); if (text === 'bad' && drawn.length < 4) throw new Error('lost'); return `<svg>${text}</svg>` } })
    let last
    const type = (text) => { last = text; return run('', text, 'svg', {}, () => last !== text) }
    assert.deepEqual((await Promise.all(['a', 'ab', 'abc'].map(type))).map(r => r.image), [undefined, undefined, '<svg>abc</svg>'])
    assert.equal((await run('', 'abc')).image, '<svg>abc</svg>')
    assert.deepEqual(drawn, ['abc'])
    // An error is not kept
    assert.match((await run('', 'bad')).error, /lost/); await run('', 'x'); assert.equal((await run('', 'bad')).image, '<svg>bad</svg>')
    for (let i = 0; i < 8; i++) await run('', `n${i}`)
    drawn.length = 0; await run('', 'abc'); await run('', 'n7')
    assert.deepEqual(drawn, ['abc'])
})

const site = path.join(root, 'site')

/** Runs inside the page: draws with both layouts, edits as the visual editor does, undoes. */
async function scenario() {
    // The buttons of the visual editor, in its sandbox: added to its page before app.js starts
    const inside = () => window.addEventListener('message', async (e) => {
        if (!e.data.test) return
        e.stopImmediatePropagation()
        if (e.data.test === 'look') return parent.postMessage({ look: getComputedStyle(document.querySelector('#canvas')).backgroundColor }, '*')
        const byId = (id) => document.getElementById(id), compare = async () => { for (;;) { if (byId('compare')?.style.display === 'flex') return byId('compare'); await new Promise(r => setTimeout(r, 50)) } }
        if (e.data.test === 'offer') { const pictures = [...(await compare()).querySelectorAll('img')]; await Promise.all(pictures.map(p => p.decode())); return parent.postMessage({ offer: pictures.map(p => p.naturalWidth > 10) }, '*') }
        if (e.data.test === 'apply') return (await compare()).querySelector('.main').click()
        if (e.data.test === 'bar') return parent.postMessage({ bar: { titles: [...byId('list').options].map(o => o.text), one: byId('list').hidden, rank: byId('list').value, theme: byId('theme').value, themes: byId('theme').options.length > 30, outline: !byId('send').hidden, png: !byId('png').hidden } }, '*')
        if (e.data.test === 'click') return byId(e.data.id).click()
        if (e.data.test === 'change') { byId(e.data.id).value = e.data.value; return byId(e.data.id).dispatchEvent(new Event('change')) }
        const find = async (selector) => { for (;;) { const found = document.querySelector(selector); if (found) return found; await new Promise(r => setTimeout(r, 50)) } }
        ;(await find('#add:not(:disabled)')).click()
        ;(await find('#palette .grid button')).click()
        ;(await find('#form input')).value = e.data.test
        ;(await find('#form button[type=submit]')).click()
    })
    document.addEventListener('readystatechange', () => {
        if (document.readyState === 'interactive') MODULES['visual.html'] = MODULES['visual.html'].replace('<script nonce="NONCE">', (tag) => `${tag}(${inside})()\n`)
    })
    const result = {}, blobs = [], $ = (id) => document.getElementById(id)
    const until = async (what, check) => {
        for (let i = 0; i < 300; i++) { const found = await check(); if (found) return found; await new Promise(r => setTimeout(r, 100)) }
        throw new Error(`Nothing after 30 s: ${what}. Message: ${$('message').textContent}`)
    }
    try {
        const ready = new Promise(resolve => window.addEventListener('message', e => e.source === $('visual').contentWindow && e.data.type === 'ready' && resolve(true)))
        const create = URL.createObjectURL
        URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob) }
        HTMLAnchorElement.prototype.click = () => {}
        const type = (text) => { $('text').value = text; $('text').dispatchEvent(new Event('input')) }
        const act = (data) => window.dispatchEvent(new MessageEvent('message', { source: $('visual').contentWindow, data }))
        const draw = async (format) => { blobs.length = 0; $(format).click(); return until(`${format} image`, () => blobs.find(b => b.type === { svg: 'image/svg+xml', png: 'image/png' }[format])) }
        await until('the visual editor', () => Promise.race([ready, new Promise(r => setTimeout(r, 50))]))
        const boxes = '@startuml\nleft to right direction\ncomponent A\ncomponent B\npackage P {\n  component C\n}\nA --> B\nA --> C : to\n@enduml\n'
        type(boxes)
        const colors = $('colors'), [above, under] = [$('text'), colors].map(e => getComputedStyle(e))
        result.colors = colors.textContent === boxes && !!colors.querySelector('.keyword') && !!colors.querySelector('.arrow')
        // A letter must be under the caret: same font, same place, also after a scroll
        result.aligned = ['fontFamily', 'fontSize', 'lineHeight', 'letterSpacing', 'paddingLeft', 'paddingTop', 'tabSize', 'whiteSpace'].filter(k => above[k] !== under[k])
        type(`@startuml\n${`' ${'long '.repeat(60)}\n`.repeat(200)}@enduml`)
        $('text').scrollTop = 1e6; $('text').scrollLeft = 1e6
        await until('the scroll', () => colors.style.transform === `translate(${-$('text').scrollLeft}px, ${-$('text').scrollTop}px)` && $('text').scrollTop > 1000 && $('text').scrollLeft > 100)
        // The letters of 202 long lines take the same room in both, less than half a line or two letters apart
        const range = document.createRange()
        range.selectNodeContents(colors)
        const { width, height } = range.getBoundingClientRect(), padding = 20
        const gaps = [$('text').scrollHeight - padding - height, $('text').scrollWidth - padding - width]
        result.size = Math.abs(gaps[0]) < 9 && Math.abs(gaps[1]) < 14 || gaps
        // The line between both parts, down to the diagram alone, which keeps the place in the text
        const widths = () => [$('code').offsetWidth, $('text').offsetWidth, $('visual').offsetWidth].map(w => Math.round(100 * w / innerWidth)), place = $('text').scrollTop
        const key = (name) => $('split').dispatchEvent(new KeyboardEvent('keydown', { key: name }))
        const pull = (to) => {
            $('split').setPointerCapture = () => {}
            $('split').hasPointerCapture = () => true
            $('split').dispatchEvent(new PointerEvent('pointermove', { clientX: innerWidth * to, clientY: 300 }))
        }
        result.resize = [widths()[0]]
        pull(.6); result.resize.push(widths()[0], widths()[1])
        pull(.01); result.resize.push(widths()[0], widths()[2] >= 99, getComputedStyle($('text')).visibility)
        key('Enter'); result.resize.push(widths()[0], $('text').scrollTop === place)
        $('split').dispatchEvent(new MouseEvent('dblclick'))
        result.resize.push(widths()[0])
        // Menus: one at a time, closed by Esc, a choice, a click elsewhere or in the visual editor
        const [saving, copying] = document.querySelectorAll('.menu'), opened = () => [saving.open, copying.open]
        const list = () => saving.lastElementChild.getBoundingClientRect()
        result.menus = [$('puml').checkVisibility()]
        const placed = () => new Promise(r => setTimeout(r, 50))
        saving.firstElementChild.click(); await placed()
        result.menus.push($('puml').checkVisibility(), list().right <= innerWidth && document.elementFromPoint(list().left + 20, list().bottom - 12)?.closest('button')?.id)
        copying.firstElementChild.click(); await until('one menu', () => !saving.open); result.menus.push(opened())
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); result.menus.push(opened(), document.activeElement === copying.firstElementChild)
        for (const leave of [() => $('puml').click(), () => $('text').click(), () => { $('visual').focus(); window.dispatchEvent(new Event('blur')) }]) { saving.open = true; leave(); result.menus.push(saving.open) }
        // The options stay open while they are changed, and the bar says when diagrams leave the browser
        const options = document.querySelector('.last'), box = () => options.lastElementChild.getBoundingClientRect(), serve = (address) => { $('server').value = address; $('server').dispatchEvent(new Event('change')) }
        options.firstElementChild.click(); $('server').click(); await placed()
        result.options = [options.open, box().left >= 0 && box().right <= innerWidth, $('privacy').textContent]
        serve(location.origin); result.options.push($('privacy').textContent === `Diagrams are sent to ${location.host}.`)
        serve(''); $('text').click(); result.options.push(options.open, $('full').textContent.trim(), $('full').getAttribute('aria-label'))
        // Going to a line shows the code again
        act({ type: 'text', line: 2 })
        await until('the code', () => widths()[0] === 60)
        pull(.34)
        document.documentElement.classList.add('full')
        result.full = [$('visual').offsetWidth === innerWidth, $('visual').offsetHeight === innerHeight, !$('full').hidden]
        document.documentElement.classList.remove('full')
        type(boxes)
        const graphviz = await (await draw('svg')).text()
        act({ type: 'command', name: 'elk' })
        await until('the ELK line', () => $('text').value.includes('!pragma layout elk'))
        const elk = await (await draw('svg')).text()
        result.type = elk.match(/data-diagram-type="(\w+)"/)?.[1]
        result.marks = ['A', 'B', 'P', 'P.C'].every(name => elk.includes(`data-qualified-name="${name}"`)) && /data-source-line/.test(elk)
        // Only ELK draws right angles: each curve is a straight line, horizontal or vertical
        const straight = (svg) => [...svg.matchAll(/class="link"[\s\S]*?<path[^>]* d="M([^"]*)"/g)].every(([, d]) => {
            const p = d.replace(/C/g, ' ').trim().split(/\s+/).map(q => q.split(',').map(Number))
            return p.slice(1).every((q, i) => Math.abs(q[0] - p[i][0]) < .1 || Math.abs(q[1] - p[i][1]) < .1)
        })
        result.straight = [straight(graphviz), straight(elk)]
        act({ type: 'add', kind: 'database', values: { label: 'Data' }, parent: 'P' })
        await until('the new shape', () => /package P \{[^}]*database "?Data/.test($('text').value))
        act({ type: 'undo' })
        await until('undo', () => !$('text').value.includes('Data'))
        result.undone = $('text').value === boxes.replace('\n', '\n!pragma layout elk\n')
        $('visual').contentWindow.postMessage({ test: 'Clicked' }, '*')
        await until('the shape of the Add button', () => $('text').value.includes('Clicked'))
        result.png = (await draw('png')).size > 1000
        type('@startuml\n!pragma layout elk\n!include <C4/C4_Container>\nPerson(u, "User")\nContainer(a, "App", "Go")\nRel(u, a, "Uses")\n@enduml\n')
        result.c4 = /Uses/.test(await (await draw('svg')).text())
        // An icon of the online library, from a fake one
        const fetched = window.fetch
        window.fetch = async (url, options) => !String(url).startsWith('https://api.iconify.design/') ? fetched(url, options)
            : Response.json(url.includes('/search?') ? { icons: ['mdi:key'], collections: {} } : { width: 24, height: 24, icons: { key: { body: `<path fill="#ff0000" d="M2 2h20v20H2z"/>${`<path fill="#ff0000" d="M9 9${'c.1.2.3.4.5.6'.repeat(130)}z"/>`.repeat(5)}` } } })
        type(boxes)
        act({ type: 'search', query: 'key', lib: 'iconify' })
        await until('the online icon', () => $('text').value.includes('<$mdi_key>') || act({ type: 'icon', alias: 'B', icon: 'iconify/mdi key' }) && false)
        const pictured = await (await draw('svg')).text()
        result.online = [/^sprite mdi_key <svg /m.test($('text').value), /#ff0000|#F00\b/i.test(pictured)]
        window.fetch = fetched
        const inFrame = (message) => { $('visual').contentWindow.postMessage(message, '*'); return false }
        const ask = (test) => new Promise(resolve => {
            window.addEventListener('message', function heard({ data }) { if (data[test]) { window.removeEventListener('message', heard); resolve(data[test]) } })
            inFrame({ test })
        })
        const bar = (what, check) => until(what, async () => { const now = await ask('bar'); return check(now) && now })
        // Several diagrams: the list, the cursor and the exports are about the same one
        const texts = async () => { const svg = await (await draw('svg')).text(); return ['One', 'Two'].filter(name => svg.includes(name)) }
        type('@startuml first\ncomponent One\n@enduml\n')
        const seen = [(await bar('one diagram', b => b.titles[0] === '1. first')).one]
        inFrame({ test: 'click', id: 'more' })
        await bar('the added diagram', b => b.titles.length === 2 && b.rank === '1')
        type($('text').value.replace('@startuml\n\n', '@startuml\ntitle Second\ncomponent Two\n'))
        const both = await bar('the title', b => b.titles[1] === '2. Second')
        seen.push(both.one, both.titles, both.rank, both.outline || both.png, await texts())
        await until('the shape in the second diagram', () => $('text').value.includes('Late') || act({ type: 'add', kind: 'node', values: { label: 'Late' } }) && false)
        seen.push($('text').value.indexOf('Late') > $('text').value.indexOf('Second'))
        act({ type: 'undo' })
        await until('undo in the second diagram', () => !$('text').value.includes('Late'))
        await bar('the second diagram', b => b.rank === '1')
        $('text').setSelectionRange(3, 3)
        $('text').dispatchEvent(new Event('click'))
        act({ type: 'add', kind: 'node', values: { label: 'Early' } }) // from the page of the second diagram: ignored
        await bar('the first diagram', b => b.rank === '0')
        seen.push(await texts())
        inFrame({ test: 'change', id: 'list', value: '1' })
        seen.push(await until('the diagram of the list', () => $('text').selectionStart === $('text').value.lastIndexOf('@startuml')), await texts(), $('text').value.includes('Early'))
        result.several = seen
        // A theme is for the diagram that is shown, and is in the exports
        await until('the theme', () => $('text').value.includes('!theme') || inFrame({ test: 'change', id: 'theme', value: 'blueprint' }))
        const image = await draw('png'), picture = await createImageBitmap(image), pixel = new OffscreenCanvas(1, 1).getContext('2d')
        pixel.drawImage(picture, 0, 0)
        result.theme = [(await ask('bar')).themes, /component One\n@enduml\n\n@startuml\n!theme blueprint\n/.test($('text').value), pixel.getImageData(0, 0, 1, 1).data[0] < 60]
        result.code = (await image.text()).includes('plantuml\0\0\0\0\0@startuml\n!theme blueprint\n')
        // The list changes at once, the theme when the editor answers
        for (const [rank, theme] of [['0', ''], ['1', 'blueprint']]) {
            inFrame({ test: 'change', id: 'list', value: rank })
            result.theme.push((await bar(`the theme of diagram ${rank}`, b => b.rank === rank && b.theme === theme)).theme)
        }
        await until('no theme', () => !$('text').value.includes('!theme') || inFrame({ test: 'change', id: 'theme', value: '' }))
        const change = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')) }
        result.look = []
        for (const look of ['dark', 'light']) { change('look', look); result.look.push(getComputedStyle(document.body).backgroundColor, await ask('look')) }
        // Keycloak: two clients, one is chosen
        const realm = { realm: 'shop', groups: [{ name: 'Support', clientRoles: { orders: ['read'], hr: ['boss'] } }] }, files = new DataTransfer()
        files.items.add(new File([JSON.stringify(realm)], 'realm.json'))
        $('file').click = () => { $('file').files = files.files; $('file').dispatchEvent(new Event('change')) }
        $('import').click()
        await until('the choice of clients', () => $('ask').open)
        $('choices').querySelector('input').click()
        $('ask').querySelector('button').click()
        const views = await bar('the views', b => b.titles.length === 4)
        result.keycloak = [$('file').accept, views.titles, $('text').value.includes('Client orders'), $('text').value.includes('Client hr'), (await (await draw('svg')).text()).includes('Support')]
        // Other files of a project, then the new tools on them
        const compose = new DataTransfer()
        compose.items.add(new File(['services:\n  web:\n    image: nginx\n    depends_on: [db]\n  db:\n    image: postgres:16\n'], 'docker-compose.yml'))
        $('file').click = () => { $('file').files = compose.files; $('file').dispatchEvent(new Event('change')) }
        $('import').click()
        await until('the compose file', () => $('text').value.includes('web --> db'))
        result.compose = [$('name').value, /postgres/.test(await (await draw('svg')).text())]
        type('@startuml\n\n@enduml\n')
        await until('the line of text', () => $('text').value.includes('api --> postgresql') || act({ type: 'quick', text: 'API > PostgreSQL : reads' }) && false)
        result.quick = /reads/.test(await (await draw('svg')).text())
        // With a logo, which is drawn too
        const logo = new OffscreenCanvas(20, 20), ink = logo.getContext('2d')
        ink.fillStyle = '#ff00ff'; ink.fillRect(0, 0, 20, 20)
        const address = await new Promise(async resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(await logo.convertToBlob()) })
        act({ type: 'brand', brand: { color: '#0F766E', font: '', logo: address } })
        await until('the look', () => $('text').value.includes('#0F766E'))
        const own = await createImageBitmap(await draw('png')), view = new OffscreenCanvas(own.width, own.height).getContext('2d')
        view.drawImage(own, 0, 0)
        const dots = view.getImageData(0, 0, own.width, own.height).data
        let magenta = 0
        for (let i = 0; i < dots.length; i += 4) if (dots[i] > 240 && dots[i + 1] < 15 && dots[i + 2] > 240) magenta++
        result.logo = magenta >= 300 || [magenta, own.width, own.height]
        $('new').click()
        result.fresh = $('text').value.includes('#0F766E')
        act({ type: 'brand', brand: null })
        await until('no look', () => !$('text').value.includes('#0F766E'))
        // Beautify: the page shows both, and writes only after Apply
        type('@startuml\nnode A\nA -left-> B\n@enduml\n')
        const offered = new Promise(resolve => window.addEventListener('message', function heard({ data }) { if (data.offer) { window.removeEventListener('message', heard); resolve(data.offer) } }))
        act({ type: 'beautify' })
        inFrame({ test: 'offer' })
        result.beautify = [await offered, $('text').value.includes('-left->')]
        inFrame({ test: 'apply' })
        await until('the cleaner diagram', () => $('text').value.includes('A --> B'))
        // What goes to the clipboard
        const clips = []
        Object.defineProperty(navigator, 'clipboard', { value: { write: async ([item]) => { clips.push(await item.getType('image/png')) }, writeText: async (text) => { clips.push(text) } } })
        $('copy').click()
        const clip = await until('the copied image', () => clips[0])
        result.copy = [clip.type, clip.size > 500]
        $('share').click()
        result.shared = { link: await until('the link', () => clips[1]), text: $('text').value }
        act({ type: 'present', on: true })
        await until('the presentation', () => document.documentElement.classList.contains('presenting'))
        result.present = [$('visual').offsetWidth === innerWidth, $('visual').offsetHeight === innerHeight]
        act({ type: 'present', on: false })
        await until('the end of the presentation', () => !document.documentElement.classList.contains('presenting'))
        result.present.push($('visual').offsetHeight < innerHeight)
        type('@startuml\nfoo bar baz\n@enduml\n')
        $('message').textContent = ''
        $('svg').click()
        result.error = await until('the error', () => $('message').textContent)
    } catch (e) { result.failure = String(e.stack) }
    await fetch('/result', { method: 'POST', body: JSON.stringify(result) })
}

/** The built page, with a function that runs in it before its own scripts, and what it posts. */
async function serve(t, inside) {
    let finish
    const result = new Promise(resolve => { finish = resolve })
    const server = http.createServer(async (request, response) => {
        if (request.method === 'POST') { let body = ''; for await (const part of request) body += part; response.end(); return finish(JSON.parse(body)) }
        const name = path.normalize(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html'), file = path.join(site, name)
        if (!fs.existsSync(file)) { response.statusCode = 404; return response.end() }
        response.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }[path.extname(file)] ?? 'text/plain')
        const content = fs.readFileSync(file)
        response.end(name === '/index.html' ? content.toString().replace('<script src="modules.js">', () => `<script>(${inside})()</script><script src="modules.js">`) : content)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => { server.closeAllConnections?.(); server.close() })
    return { address: `http://127.0.0.1:${server.address().port}/`, result }
}

test('the built page draws with Graphviz and ELK, edits and exports', { skip: !chrome ? 'no Chrome' : !fs.existsSync(site) && 'run web/build.mjs first', timeout: 120000 }, async (t) => {
    const { address, result } = await serve(t, scenario)
    browse(t, address)
    const { failure, error, shared, ...others } = await result
    assert.equal(failure, undefined)
    const values = new URLSearchParams(new URL(shared.link).hash.slice(1))
    assert.equal(await require('../vscode/render.js').decode(values.get('d')), shared.text)
    assert.deepEqual(others, { options: [true, true, '', true, false, '', 'Full screen'], menus: [false, true, 'png', [false, true], [false, false], true, false, false, false], colors: true, aligned: [], size: true, resize: [34, 60, 60, 0, true, 'hidden', 60, true, 0], full: [true, true, true], keycloak: ['.yml,.yaml,.sql,.ddl,.json', ['1. shop-global', '2. shop-overview', '3. shop-client-orders', '4. shop-roles'], true, false, true], compose: ['docker-compose.puml', true], quick: true, logo: true, fresh: true, beautify: [[true, true], true], copy: ['image/png', true], present: [true, true, true], type: 'DESCRIPTION', marks: true, straight: [false, true], undone: true, png: true, c4: true, online: [true, true],
        several: [true, false, ['1. first', '2. Second'], '1', false, ['Two'], true, ['One'], true, ['Two'], false], code: true,
        theme: [true, true, true, '', 'blueprint'], look: ['rgb(30, 30, 30)', 'rgb(30, 30, 30)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'] })
    assert.match(error, /line 2: .*Syntax Error/)
})

/** Runs inside the page of a link: what it shows, and where it is kept. */
async function visit() {
    localStorage.setItem('plantuml-helpers.text', 'mine')
    const text = () => document.getElementById('text').value
    for (let i = 0; i < 100 && !text().includes('Shared'); i++) await new Promise(r => setTimeout(r, 100))
    await fetch('/result', { method: 'POST', body: JSON.stringify([text(), document.getElementById('name').value, localStorage.getItem('plantuml-helpers.text')]) })
}

test('a link opens its diagram, and leaves the one of the reader alone', { skip: !chrome ? 'no Chrome' : !fs.existsSync(site) && 'run web/build.mjs first', timeout: 60000 }, async (t) => {
    const text = '@startuml\nnode "Shared é"\n@enduml\n'
    const { address, result } = await serve(t, visit)
    browse(t, await require('../vscode/render.js').linkTo(address, text, 'x.puml'))
    assert.deepEqual(await result, [text, 'x.puml', 'mine'])
})

/** Runs in the page, and again in the same page in a frame with the size of a phone. */
function phone() {
    if (parent !== window) {
        const measure = () => addEventListener('message', async ({ data }) => {
            if (!data.measure || document.getElementById('add').disabled) return // not ready yet
            const menus = []
            for (const menu of document.querySelectorAll('.menu')) {
                menu.open = true
                await new Promise(resolve => menu.addEventListener('toggle', () => setTimeout(resolve), { once: true }))
                const { left, right, top, bottom, width } = menu.lastElementChild.getBoundingClientRect()
                menus.push(width > 150 && left >= 0 && right <= innerWidth && document.elementFromPoint(left + width / 2, (top + bottom) / 2)?.closest('.menu') === menu)
                menu.open = false
            }
            const bars = ['bar', 'quickbar'].map(id => document.getElementById(id).offsetHeight)
            document.getElementById('add').click()
            const { left, right, width } = document.getElementById('palette').getBoundingClientRect()
            top.postMessage({ menus, bars, palette: left >= 0 && right <= innerWidth && width > 350, over: document.documentElement.scrollWidth - innerWidth, stage: document.getElementById('stage').offsetHeight }, '*')
        })
        document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive') MODULES['visual.html'] = MODULES['visual.html'].replace('<script nonce="NONCE">', (tag) => `${tag}(${measure})()\n`) })
        return
    }
    addEventListener('load', () => {
        const frame = Object.assign(document.createElement('iframe'), { src: '/?phone', style: 'flex:none;width:390px;height:720px;border:0' })
        localStorage.clear() // what this large page kept: the phone comes for the first time
        document.body.replaceChildren(frame)
        let timer
        addEventListener('message', async ({ data }) => {
            if (!data.bars) return
            clearInterval(timer)
            const page = frame.contentDocument, fits = []
            for (const menu of page.querySelectorAll('.menu')) {
                menu.open = true
                await new Promise(r => setTimeout(r, 50))
                const { left, right, top } = menu.lastElementChild.getBoundingClientRect()
                fits.push(left >= 0 && right <= 390 && top >= menu.getBoundingClientRect().bottom)
                menu.open = false
            }
            fetch('/result', { method: 'POST', body: JSON.stringify({ ...data, fits, heights: ['code', 'split', 'visual'].map(id => page.getElementById(id).offsetHeight), header: page.querySelector('header').offsetHeight, wide: page.documentElement.scrollWidth }) })
        })
        timer = setInterval(() => { const add = frame.contentDocument?.getElementById('visual'); add?.contentWindow?.postMessage({ measure: true }, '*') }, 1500)
    })
}

test('on a phone, nothing is out of the screen and the diagram has most of it', { skip: !chrome ? 'no Chrome' : !fs.existsSync(site) && 'run web/build.mjs first', timeout: 60000 }, async (t) => {
    const { address, result } = await serve(t, phone)
    browse(t, address)
    const { bars, stage, header, heights, ...others } = await result
    assert.ok(bars.every(height => height < 50) && header < 90 && stage > 300, JSON.stringify({ bars, stage, header, heights }))
    assert.deepEqual(others, { menus: [true, true], palette: true, over: 0, fits: [true, true, true], wide: 390 })
})

/** Runs in the page, in French: files that are dropped, and the shortcuts. */
async function french() {
    localStorage.setItem('plantuml-helpers.language', 'fr')
    const inside = () => addEventListener('message', ({ data }) => {
        const $ = (id) => document.getElementById(id)
        if (data.tell) return parent.postMessage({ told: { lang: document.documentElement.lang, first: $('first').textContent, looks: $('looks').firstElementChild.textContent, hint: $('quick').placeholder, drop: $('drop').checkVisibility(), strong: $('blank').firstElementChild.textContent,
            focus: document.activeElement?.id, form: $('form').style.display === 'block' && $('form-title').textContent } }, '*')
        if (!data.drop) return
        const files = new DataTransfer()
        files.items.add(new File([data.drop], data.name))
        document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
    })
    document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive') MODULES['visual.html'] = MODULES['visual.html'].replace('<script nonce="NONCE">', (tag) => `${tag}(${inside})()\n`) })
    const result = {}, $ = (id) => document.getElementById(id), frame = () => $('visual').contentWindow
    const until = async (what, check) => { for (let i = 0; i < 300; i++) { const found = await check(); if (found) return found; await new Promise(r => setTimeout(r, 100)) } throw new Error(`Nothing after 30 s: ${what}. Message: ${$('message')?.textContent}`) }
    const ask = () => new Promise(resolve => { addEventListener('message', function heard({ data }) { if (data.told) { removeEventListener('message', heard); resolve(data.told) } }); frame().postMessage({ tell: true }, '*'); setTimeout(resolve, 1000, {}) })
    const press = (key, more) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
    try {
        const { focus, form, ...page } = await until('the page in French', async () => { const now = await ask(); return now.strong?.includes(':') && now })
        result.page = page
        result.header = [document.documentElement.lang, $('open').textContent, $('png').textContent, $('full').getAttribute('aria-label'), $('server').placeholder]
        const files = new DataTransfer()
        files.items.add(new File(['CREATE TABLE client (id INT PRIMARY KEY);'], 'shop.sql'))
        document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
        await until('the tables', () => $('text').value.includes('client'))
        frame().postMessage({ drop: '@startuml\nnode Dropped\n@enduml\n', name: 'dropped.puml' }, '*')
        await until('the file dropped on the visual editor', () => $('text').value.includes('Dropped'))
        result.name = $('name').value
        const two = new DataTransfer()
        for (const name of ['One', 'Two']) two.items.add(new File([`@startuml\nnode ${name}\n@enduml`], `${name}.puml`))
        document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: two, bubbles: true, cancelable: true }))
        result.both = await until('both files', () => $('text').value.includes('Two') && [$('text').value, $('name').value])
        frame().postMessage({ drop: 'x', name: 'photo.jpg' }, '*')
        result.refused = await until('the message', () => $('message').textContent)
        press('/'); result.quick = !!await until('the quick line', async () => (await ask()).focus === 'quick')
        press('?'); result.keys = await until('the shortcuts', async () => (await ask()).form)
        const saved = []
        HTMLAnchorElement.prototype.click = function () { saved.push(this.download) }
        press('s', { ctrlKey: true }); result.saved = saved
    } catch (e) { result.failure = String(e.stack) }
    await fetch('/result', { method: 'POST', body: JSON.stringify(result) })
}

test('in French, files are dropped and the shortcuts work', { skip: !chrome ? 'no Chrome' : !fs.existsSync(site) && 'run web/build.mjs first', timeout: 60000 }, async (t) => {
    const { address, result } = await serve(t, french)
    browse(t, address)
    assert.deepEqual(await result, {
        page: { lang: 'fr', first: 'Ajouter le premier élément', looks: 'Style', hint: 'Web > API > PostgreSQL, Redis : lit', drop: true, strong: 'Diagramme vide : ajoutez un élément, ou partez d’un modèle' },
        header: ['fr', 'Ouvrir', 'Image PNG avec le code dedans', 'Plein écran', 'https://plantuml.example.com'],
        name: 'dropped.puml', both: ['@startuml\nnode One\n@enduml\n\n@startuml\nnode Two\n@enduml\n', 'One.puml'], refused: 'Déposez un fichier PlantUML, docker-compose, Kubernetes, SQL, OpenAPI ou Keycloak.', quick: true, keys: 'Raccourcis clavier', saved: ['One.puml'],
    })
})

test('WebAssembly: what it cannot draw goes to the other engine', { skip: !fs.existsSync(site) && 'run web/build.mjs first' }, () => {
    const { NOT_IN_WASM, freezes } = require('../vscode/draw.js'), agent = (name) => `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ${name} Safari/537.36`
    assert.deepEqual(['Code/1.92.0 Chrome/124.0.6367.243 Electron/30.5.1', 'Code/1.110.0 Chrome/142.0.7444.265 Electron/39.2.0', 'HeadlessChrome/120.0.0.0', 'Version/18.2'].map(a => freezes(agent(a))), [true, false, true, false])
    for (const text of ['!include <awslib14/AWSCommon>', '!include <ibm/all>', 'a : <img:data:image/png;base64,AA{scale=0.5}>', 'a : <math>x</math>', '@startlatex\nx', '@startditaa\n+', '@startuml\nsudoku']) assert.match(text, NOT_IN_WASM)
    for (const text of ['!include <C4/C4_Container>', '!include <logos/docker>', 'node "math, latex and scale"', '<img:data:image/png;base64,AA>']) assert.doesNotMatch(text, NOT_IN_WASM)
    // The libraries whose icons are such images: a new version of PlantUML may have others
    const engine = path.join(site, 'engine')
    for (const file of fs.readdirSync(engine).filter(f => f.endsWith('.min.js'))) {
        if (fs.readFileSync(path.join(engine, file), 'utf8').includes('<img')) assert.match(`!include <${file.replace('.min.js', '')}/x>`, NOT_IN_WASM)
    }
})

/** Runs inside the page: the engine that draws each diagram, and how many images it has. */
async function engines() {
    const result = {}, asked = () => performance.getEntriesByType('resource').map(e => e.name.match(/(plantuml(?:-wasm)?)\.js$/)?.[1]).filter(Boolean).sort()
    try {
        for (let i = 0; i < 300 && !document.getElementById('visual')?.contentWindow; i++) await new Promise(r => setTimeout(r, 100))
        const create = URL.createObjectURL, blobs = []
        URL.createObjectURL = (blob) => { blobs.push(blob); return create(blob) }
        HTMLAnchorElement.prototype.click = () => {}
        const draw = async (text) => {
            blobs.length = 0
            const area = document.getElementById('text')
            area.value = text; area.dispatchEvent(new Event('input')); document.getElementById('svg').click()
            for (let i = 0; i < 200; i++) { const svg = blobs.find(b => b.type === 'image/svg+xml'); if (svg) return svg.text(); await new Promise(r => setTimeout(r, 100)) }
            throw new Error(`no image: ${document.getElementById('message').textContent}`)
        }
        const c4 = await draw('@startuml\n!include <C4/C4_Container>\nPerson(u, "User")\nContainer(a, "App", "Go")\nRel(u, a, "Uses")\n@enduml')
        result.c4 = [/Uses/.test(c4), asked()]
        const aws = await draw('@startuml\n!include <awslib14/AWSCommon>\n!include <awslib14/Groups/VPC>\nVPCGroup(v, "v") {\nrectangle a\n}\n@enduml')
        result.aws = [(aws.match(/<image/g) ?? []).length, asked()]
    } catch (e) { result.failure = String(e.stack) }
    await fetch('/result', { method: 'POST', body: JSON.stringify(result) })
}

test('the page draws with WebAssembly, and the groups of AWS keep their icon', { skip: !chrome ? 'no Chrome' : !fs.existsSync(path.join(site, 'engine/plantuml.wasm')) && 'no WebAssembly in the build', timeout: 90000 }, async (t) => {
    const { address, result } = await serve(t, `() => addEventListener('load', ${engines})`)
    browse(t, address)
    assert.deepEqual(await result, { c4: [true, ['plantuml-wasm']], aws: [1, ['plantuml', 'plantuml-wasm']] })
})
