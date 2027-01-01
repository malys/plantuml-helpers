// Runs the page of the visual editor in Chrome, on an image rendered by PlantUML 1.2026.10. Skipped without Chrome.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    .find(p => p && fs.existsSync(p))

/** Runs inside the page. The image holds: u --> e, with e inside the group v. */
function scenario(svg) {
    const sent = [], result = {}
    window.acquireVsCodeApi = () => ({ postMessage: (m) => sent.push(m) })
    const report = () => {
        const out = document.createElement('pre')
        out.id = 'result'
        out.textContent = JSON.stringify(result)
        document.body.append(out)
    }
    const pick = (json) => [...document.querySelectorAll('#canvas [data-pick]')].find(g => g.dataset.pick === json)
    const center = (g) => { const r = g.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }
    const fire = (type, [clientX, clientY], more) => (document.elementFromPoint(clientX, clientY) ?? document.body)
        .dispatchEvent(new (type === 'dblclick' ? MouseEvent : PointerEvent)(type, { ...more, clientX, clientY, bubbles: true, cancelable: true, button: 0 }))
    const drag = (from, to) => { fire('pointerdown', from); fire('pointermove', to); fire('pointerup', to) }
    const take = () => sent.splice(0).filter(m => m.type !== 'reveal')
    window.addEventListener('load', () => {
        try {
            result.start = take()
            const message = (data) => window.dispatchEvent(new MessageEvent('message', { data }))
            const $ = (id) => document.getElementById(id), shown = (id) => $(id).style.display !== 'none' && $(id).style.display !== ''
            const save = (label) => { if (label !== undefined) document.querySelector('#form input').value = label; $('form').requestSubmit() }
            const key = (key, more) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more }))
            const element = (label, more) => ({ kind: 'rectangle', line: 1, fields: { label }, color: '', ...more })
            const model = {
                type: 'DESCRIPTION', elements: { u: element('<b>User</b>'), v: element('VPC', { container: true }), e: element('EC2', { parent: 'v' }) },
                relations: [{ from: 'u', to: 'e', line: 7, fields: { label: '' }, dashed: false }],
                palettes: [{ title: 'Architecture', kinds: ['database', 'rectangle'].map(kind => ({ kind, fields: ['label'] })), groups: [{ kind: 'node', fields: ['label'] }] }],
            }
            message({ model: { ...model, empty: true, elements: {}, relations: [] } })
            result.blank = shown('blank')
            message({ svg, model })
            result.filled = !shown('blank')
            result.picks = [...document.querySelectorAll('#canvas [data-pick]')].map(g => g.dataset.pick).sort()
            const u = center(pick('{"alias":"u"}')), e = center(pick('{"alias":"e"}'))
            const group = pick('{"alias":"v"}').getBoundingClientRect()
            const corner = [group.left + 8, group.bottom - 8], canvas = document.getElementById('canvas').getBoundingClientRect()
            drag(u, e); save('reads'); result.connect = take()
            drag(u, corner); result.into = take()
            drag(e, [canvas.right - 5, canvas.bottom - 5]); result.out = take()
            fire('pointerdown', u); fire('pointerup', u); fire('dblclick', u)
            result.title = $('form-title').textContent
            save(' '); result.noName = take()
            document.querySelector('#form select').value = 'database'; save('Users'); result.edit = take()
            // From a dot to the background: a new element, already connected
            const dot = [...document.querySelectorAll('.dot')].at(-1)
            dot.dispatchEvent(new PointerEvent('pointerdown', { clientX: u[0], clientY: u[1], bubbles: true, cancelable: true }))
            fire('pointermove', [canvas.left + 5, canvas.bottom - 5]); fire('pointerup', [canvas.left + 5, canvas.bottom - 5])
            document.querySelector('#palette .grid button').click(); save('Data'); result.fromDot = take()
            fire('pointerdown', u); fire('pointerup', u); key('Delete'); result.remove = take()
            fire('pointerdown', corner); fire('pointerup', corner); $('add').click()
            document.querySelector('#palette .grid button').click(); save('Data'); result.add = take()
            // Several: a group, a colour, a drag of both, and a click that selects one again
            const click = (at, more) => { fire('pointerdown', at, more); fire('pointerup', at, more) }
            click(u); click(e, { shiftKey: true })
            result.several = [document.querySelectorAll('.also').length, $('status').textContent]
            key('g'); save('Both'); result.group = take()
            message({ svg, model }); result.still = document.querySelectorAll('.also').length
            $('tools').querySelector('[aria-label="Colour"]').click(); document.querySelector('[aria-label="Red"]').click(); result.color = take()
            drag(u, [canvas.right - 5, canvas.bottom - 5]); result.apart = take()
            drag(u, corner); result.both = take()
            click(u, { shiftKey: true }); result.fewer = $('status').textContent
            click(e, { shiftKey: true }); result.none = $('tools').style.display
            click(u); click(e, { shiftKey: true }); click(u); result.one = $('status').textContent
            document.activeElement.blur(); key('a', { ctrlKey: true }); result.all = $('status').textContent
            key('Delete'); result.removeAll = take()
            click(corner); $('tools').querySelector('[aria-label^="Remove the group"]').click(); result.ungroup = take()
            pick('{"link":{"from":"u","to":"e","line":7}}').focus(); key('r'); result.reverse = take()
            pick('{"alias":"u"}').focus(); key('c'); pick('{"alias":"v"}').focus(); key('Enter'); save('in'); result.keyboard = take()
            const level = $('level').textContent; key('+', { ctrlKey: true }); result.zoomed = $('level').textContent !== level
            message({ error: 'line 2: <b>Syntax</b>', line: 2 })
            result.error = document.querySelector('#error span').innerHTML
            $('fix').click(); result.fix = take()
            // One line of text, in the group that is selected
            const bare = { svg, model: { ...model, quick: true, groups: 1, title: '' } }
            message(bare); document.activeElement.blur(); key('Escape'); key('Escape')
            $('quick').value = 'A > B'; $('quick').focus(); key('Enter'); click(corner); $('quick').value = 'C'; $('quick').focus(); key('Enter'); result.quick = [take(), $('quick').value]
            message({ ...bare, select: { alias: 'u' } }); result.quick.push(document.activeElement.id)
            // The links of one element: what is not linked to it fades
            document.activeElement.blur(); key('Escape'); click(u); key('f')
            const faded = () => [...document.querySelectorAll('#canvas [data-pick]')].filter(g => Number(getComputedStyle(g).opacity) < .5).map(g => g.dataset.pick)
            result.light = [faded()]
            message({ svg, model: { ...bare.model, relations: [] } }); click(u); result.light.push(faded().includes('{"alias":"e"}')); key('f'); result.light.push(faded())
            message(bare); take()
            // Tips, with their fixes
            result.tips = [$('tips').textContent.trim()]
            $('tips').click(); result.tips.push([...document.querySelectorAll('#form li')].map(li => li.firstChild.textContent))
            ;[...document.querySelectorAll('#form button')].find(b => b.textContent === 'Write the texts').click(); save('uses'); result.labels = take()
            $('tips').click(); [...document.querySelectorAll('#form button')].find(b => b.textContent === 'Write a title').click(); save('Shop'); result.named = take()
            // Nothing changes before Apply
            $('beautify').click(); message({ proposal: { image: '<svg xmlns="http://www.w3.org/2000/svg"/>', done: ['title'] } })
            result.compare = [shown('compare'), $('compare').querySelectorAll('img').length, $('compare-title').textContent]
            key('Delete'); key('g'); key('Escape'); result.compare.push(shown('compare'), take())
            message({ proposal: { image: '<svg/>', done: ['title'] } }); $('compare').querySelector('.main').click(); result.compare.push(take())
            $('brand').click(); $('form').querySelector('[name=color]').value = '#0f766e'; $('form').querySelector('[name=font]').value = 'a;b'; $('form').requestSubmit(); result.brand = [take()]
            $('form').querySelector('[name=font]').value = 'Georgia'; $('form').requestSubmit(); result.brand.push(take())
            // Presentation: the arrows change the diagram, nothing else can be changed
            message({ file: { titles: ['1. A', '2. B', '3. C'], rank: 1, theme: '', themes: [], outline: false, brand: null } })
            $('present').click(); key('ArrowRight'); key('ArrowLeft'); key('Delete'); fire('dblclick', center(pick('{"alias":"u"}')))
            result.present = [take(), $('slide').textContent.trim(), getComputedStyle($('bar')).display, shown('form')]
            key('Escape'); key('Escape'); result.present.push(take(), getComputedStyle($('bar')).display !== 'none')
            result.kept = !!document.querySelector('#canvas svg')
        } catch (error) { result.failure = String(error.stack) }
        report()
    })
}

test('the page picks, connects, moves, edits and deletes', { skip: !chrome && 'no Chrome' }, () => {
    const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8')
    // A hostile image must not run anything
    const svg = read('./fixtures/aws.svg').replace('</svg>', '<script>document.title="bad"</script><image href="x" onerror="document.title=\'bad\'"/></svg>')
    const setup = `<script nonce="NONCE">(${scenario})(${JSON.stringify(svg).replace(/</g, '\\u003c')})</script>`
    const page = read('../vscode/visual.html').replace('<body>', () => `<body>${setup}`).replaceAll('NONCE', 'abc')
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'page-'))
    const file = path.join(folder, 'page.html')
    fs.writeFileSync(file, page)
    const done = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1200,900', `--user-data-dir=${folder}/profile`,
        '--virtual-time-budget=3000', '--dump-dom', `file://${file}`], { encoding: 'utf8', timeout: 60000 })
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
    const json = done.stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1]
    assert.ok(json, done.stderr)
    const result = JSON.parse(json.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
    assert.equal(result.failure, undefined)
    assert.deepEqual(result, {
        start: [{ type: 'ready' }],
        picks: ['{"alias":"e"}', '{"alias":"u"}', '{"alias":"v"}', '{"link":{"from":"u","to":"e","line":7}}'],
        blank: true, filled: true, title: 'User', noName: [], zoomed: true,
        connect: [{ type: 'connect', from: 'u', to: 'e', values: { label: 'reads' }, arrow: '' }],
        into: [{ type: 'move', aliases: ['u'], parent: 'v' }],
        out: [{ type: 'move', aliases: ['e'] }],
        edit: [{ type: 'set', alias: 'u', values: { label: 'Users' }, kind: 'database' }],
        fromDot: [{ type: 'add', kind: 'database', group: false, values: { label: 'Data' }, from: 'u' }],
        remove: [{ type: 'remove', aliases: ['u'] }],
        several: [1, '2 elements selected'], still: 1, fewer: 'rectangle EC2', none: 'none', one: 'rectangle User', all: '3 elements selected',
        group: [{ type: 'group', aliases: ['e', 'u'], kind: 'node', values: { label: 'Both' } }],
        color: [{ type: 'color', aliases: ['e', 'u'], color: '#ffcdd2' }],
        apart: [{ type: 'move', aliases: ['e', 'u'] }], both: [{ type: 'move', aliases: ['e', 'u'], parent: 'v' }],
        removeAll: [{ type: 'remove', aliases: ['v', 'e', 'u'] }],
        ungroup: [{ type: 'ungroup', alias: 'v' }],
        add: [{ type: 'add', kind: 'database', group: false, values: { label: 'Data' }, parent: 'v' }],
        reverse: [{ type: 'link', link: { from: 'u', to: 'e', line: 7 }, change: 'reverse' }],
        keyboard: [{ type: 'connect', from: 'u', to: 'v', values: { label: 'in' }, arrow: '' }],
        fix: [{ type: 'text', line: 2 }],
        error: 'line 2: &lt;b&gt;Syntax&lt;/b&gt;',
        kept: true,
        quick: [[{ type: 'quick', text: 'A > B' }, { type: 'quick', text: 'C', parent: 'v' }], '', 'quick'],
        light: [[], true, []],
        tips: ['Tips 2', ['1 arrow does not say what it means.', 'No title: alone in a document, the diagram does not say what it shows.']],
        labels: [{ type: 'labels', labels: [{ from: 'u', to: 'e', line: 7, label: 'uses' }] }],
        named: [{ type: 'title', title: 'Shop' }],
        compare: [true, 2, 'Beautify: title', false, [{ type: 'beautify' }], [{ type: 'accept' }]],
        brand: [[], [{ type: 'brand', brand: { color: '#0f766e', font: 'Georgia', logo: '' } }]],
        present: [[{ type: 'present', on: true }, { type: 'go', rank: 2 }, { type: 'go', rank: 0 }], '2. B   2/3', 'none', false, [{ type: 'present', on: false }], true],
    })
    assert.doesNotMatch(done.stdout, /<title>bad/)
})
