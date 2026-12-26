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
    const fire = (type, [clientX, clientY]) => (document.elementFromPoint(clientX, clientY) ?? document.body)
        .dispatchEvent(new (type === 'dblclick' ? MouseEvent : PointerEvent)(type, { clientX, clientY, bubbles: true, cancelable: true, button: 0 }))
    const drag = (from, to) => { fire('pointerdown', from); fire('pointermove', to); fire('pointerup', to) }
    const take = () => sent.splice(0).filter(m => m.type !== 'reveal')
    window.addEventListener('load', () => {
        try {
            result.start = take()
            window.dispatchEvent(new MessageEvent('message', { data: { svg } }))
            result.picks = [...document.querySelectorAll('#canvas [data-pick]')].map(g => g.dataset.pick).sort()
            const u = center(pick('{"alias":"u"}')), e = center(pick('{"alias":"e"}'))
            const group = pick('{"alias":"v"}').getBoundingClientRect()
            const corner = [group.left + 8, group.bottom - 8], canvas = document.getElementById('canvas').getBoundingClientRect()
            drag(u, e); result.connect = take()
            drag(u, corner); result.into = take()
            drag(e, [canvas.right - 5, canvas.bottom - 5]); result.out = take()
            fire('pointerdown', u); fire('pointerup', u); fire('dblclick', u); result.edit = take()
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' })); result.remove = take()
            fire('pointerdown', corner); fire('pointerup', corner); document.getElementById('add').click(); result.add = take()
            window.dispatchEvent(new MessageEvent('message', { data: { error: 'line 2: <b>Syntax</b>' } }))
            result.error = document.getElementById('error').innerHTML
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
        picks: ['{"alias":"e"}', '{"alias":"u"}', '{"alias":"v"}', '{"from":"u","to":"e","index":0}'],
        connect: [{ type: 'connect', from: 'u', to: 'e' }],
        into: [{ type: 'move', alias: 'u', parent: 'v' }],
        out: [{ type: 'move', alias: 'e' }],
        edit: [{ type: 'edit', alias: 'u' }],
        remove: [{ type: 'remove', alias: 'u' }],
        add: [{ type: 'add', parent: 'v' }],
        error: 'line 2: &lt;b&gt;Syntax&lt;/b&gt;',
        kept: true,
    })
    assert.doesNotMatch(done.stdout, /<title>bad/)
})
