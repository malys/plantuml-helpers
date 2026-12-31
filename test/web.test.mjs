// The web version: what replaces VS Code and the Java PlantUML. The last test runs the built page in Chrome.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url), root = fileURLToPath(new URL('..', import.meta.url))
// Files of the page use the names of the built site
const page = (file) => {
    const module = { exports: {} }
    new Function('module', 'exports', 'require', fs.readFileSync(path.join(root, 'web', file), 'utf8'))(module, module.exports, (id) => require(path.join(root, 'vscode', id)))
    return module.exports
}
const { typeOf, errorOf, encode, runWith } = page('render.js'), { parseDot, layoutWith } = page('elk.js'), { pieces } = page('highlight.js')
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

const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && fs.existsSync(p))
const site = path.join(root, 'site')

/** Runs inside the page: draws with both layouts, edits as the visual editor does, undoes. */
async function scenario() {
    // The buttons of the visual editor, in its sandbox: added to its page before app.js starts
    const inside = () => window.addEventListener('message', async (e) => {
        if (!e.data.test) return
        e.stopImmediatePropagation()
        if (e.data.test === 'look') return parent.postMessage({ look: getComputedStyle(document.querySelector('#canvas')).backgroundColor }, '*')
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
        // The corner that resizes is not covered, and the frame follows the text area
        const corner = $('text').getBoundingClientRect(), wide = $('code').offsetWidth
        $('text').style.width = `${corner.width + 50}px`
        result.resize = [document.elementFromPoint(corner.right - 3, corner.bottom - 3)?.id, above.resize, $('code').offsetWidth - wide, Math.round($('code').clientHeight - corner.height)]
        $('text').style.width = ''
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
        // Several diagrams: the list, the cursor and the exports are about the same one
        const change = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')) }
        type('@startuml first\ncomponent One\n@enduml\n')
        const single = $('list').hidden
        $('more').click()
        act({ type: 'add', kind: 'node', values: { label: 'Early' } }) // from the page of the first diagram: ignored
        type($('text').value.replace('@startuml\n\n', '@startuml\ntitle Second\ncomponent Two\n'))
        const texts = async () => { const svg = await (await draw('svg')).text(); return ['One', 'Two'].filter(name => svg.includes(name)) }
        const seen = [single, $('list').hidden, [...$('list').options].map(o => o.text), $('list').value, await texts()]
        await until('the shape in the second diagram', () => $('text').value.includes('Late') || act({ type: 'add', kind: 'node', values: { label: 'Late' } }) && false)
        seen.push($('text').value.indexOf('Late') > $('text').value.indexOf('Second'), $('text').value.includes('Early'))
        act({ type: 'undo' })
        await until('undo in the second diagram', () => !$('text').value.includes('Late'))
        seen.push($('list').value)
        $('text').setSelectionRange(3, 3)
        await until('the first diagram', () => $('list').value === '0')
        seen.push(await texts())
        change('list', '1')
        seen.push($('text').selectionStart === $('text').value.lastIndexOf('@startuml'), await texts())
        result.several = seen
        // A theme is for the diagram that is shown, and is in the exports
        change('theme', 'blueprint')
        const picture = await createImageBitmap(await draw('png')), pixel = new OffscreenCanvas(1, 1).getContext('2d')
        pixel.drawImage(picture, 0, 0)
        result.theme = [$('theme').options.length > 30, /component One\n@enduml\n\n@startuml\n!theme blueprint\n/.test($('text').value), pixel.getImageData(0, 0, 1, 1).data[0] < 60]
        change('list', '0')
        result.theme.push($('theme').value)
        change('list', '1')
        result.theme.push($('theme').value)
        change('theme', '')
        result.theme.push($('text').value.includes('!theme'))
        const inFrame = () => new Promise(resolve => {
            window.addEventListener('message', function heard({ data }) { if (data.look) { window.removeEventListener('message', heard); resolve(data.look) } })
            $('visual').contentWindow.postMessage({ test: 'look' }, '*')
        })
        result.look = []
        for (const look of ['dark', 'light']) { change('look', look); result.look.push(getComputedStyle(document.body).backgroundColor, await inFrame()) }
        type('@startuml\nfoo bar baz\n@enduml\n')
        $('message').textContent = ''
        $('svg').click()
        result.error = await until('the error', () => $('message').textContent)
    } catch (e) { result.failure = String(e.stack) }
    await fetch('/result', { method: 'POST', body: JSON.stringify(result) })
}

test('the built page draws with Graphviz and ELK, edits and exports', { skip: !chrome ? 'no Chrome' : !fs.existsSync(site) && 'run web/build.mjs first', timeout: 120000 }, async (t) => {
    let finish
    const result = new Promise(resolve => { finish = resolve })
    const server = http.createServer(async (request, response) => {
        if (request.method === 'POST') { let body = ''; for await (const part of request) body += part; response.end(); return finish(JSON.parse(body)) }
        const name = path.normalize(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html'), file = path.join(site, name)
        if (!fs.existsSync(file)) { response.statusCode = 404; return response.end() }
        response.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }[path.extname(file)] ?? 'text/plain')
        const content = fs.readFileSync(file)
        response.end(name === '/index.html' ? content.toString().replace('<script src="modules.js">', () => `<script>(${scenario})()</script><script src="modules.js">`) : content)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'))
    const browser = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore', detached: true })
    t.after(async () => {
        const closed = new Promise(resolve => browser.once('exit', resolve))
        process.kill(-browser.pid, 'SIGKILL') // with its child processes, which write in the profile
        await closed
        server.closeAllConnections?.()
        server.close()
        // A folder left in the temporary files says nothing about the page
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch (e) { t.diagnostic(e.message) }
    })
    const { failure, error, ...others } = await result
    assert.equal(failure, undefined)
    assert.deepEqual(others, { colors: true, aligned: [], size: true, resize: ['text', 'horizontal', 50, 0], type: 'DESCRIPTION', marks: true, straight: [false, true], undone: true, png: true, c4: true,
        several: [true, false, ['1. first', '2. Second'], '1', ['Two'], true, false, '1', ['One'], true, ['Two']],
        theme: [true, true, true, '', 'blueprint', false], look: ['rgb(30, 30, 30)', 'rgb(30, 30, 30)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'] })
    assert.match(error, /line 2: .*Syntax Error/)
})
