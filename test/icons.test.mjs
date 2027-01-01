import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const core = require('../vscode/core.js')
const icons = require('../vscode/icons.js')

const macro = (name) => ({ m: [[name, 'p', 'e_alias, e_label, e_techn']], s: [name] })
const catalog = new core.Catalog({ libs: { awslib14: { files: {
    AWSCommon: {}, 'Compute/EC2': macro('EC2'), 'Compute/Lambda': macro('Lambda'), 'Storage/SimpleStorageService': macro('SimpleStorageService'),
} } } })

test('offers the popular services, then those of a category', () => {
    const start = icons.browse(catalog, 'awslib14')
    assert.deepEqual(start.icons.map(icons.labelOf), ['EC2', 'Lambda', 'S3'])
    assert.deepEqual(start.categories.map(c => c.id), ['Compute', 'Storage'])
    assert.deepEqual(icons.browse(catalog, 'awslib14', 'Compute').icons.map(i => i.name), ['EC2', 'Lambda'])
})

test('one icon PlantUML does not know does not hide the others', async () => {
    const list = icons.browse(catalog, 'awslib14').icons
    const render = async (text) => text.includes('Lambda(') ? undefined
        : '<svg>' + [...text.matchAll(/\((i\d+),/g)].map(m => `<g class="entity" data-qualified-name="${m[1]}"><image href="data:image/png;base64,AAAA"/></g>`).join('')
    assert.deepEqual([...await icons.pictures(catalog, list, render)].map(([id]) => id.split(' ')[1]), ['EC2', 'SimpleStorageService'])
})

test('online icons: drawn by PlantUML at one size, and nothing else gets in the diagram', async () => {
    const path = '<path fill="currentColor" d="M0 0h1"/>', asked = []
    const bodies = { key: `${path}\n${path}`, wide: path, gradient: '<path fill="url(#a)" d="M0 0"/>', outline: `<path d="M0 0${'h1'.repeat(1000)}"/>`, script: '<script>x</script>', click: '<path onclick="a>b" d="M0"/>@enduml', huge: path.repeat(400) }
    const get = async (url) => {
        asked.push(url)
        if (url.includes('/search?')) return { ok: true, json: async () => ({ icons: [...Object.keys(bodies).map(n => `a-b:${n}`), 'down:x', '../x:y', 'a:b:c'], collections: { 'a-b': { name: 'Set', license: { title: 'MIT' } } } }) }
        return url.includes('/down.json') ? { ok: false, status: 500 } : { ok: true, json: async () => ({ width: 24, height: 24, icons: Object.fromEntries(Object.entries(bodies).map(([n, body]) => [n, { body, ...(n === 'wide' ? { width: 96 } : {}) }])) }) }
    }
    const found = await icons.searchOnline('a key&x', get)
    assert.deepEqual(found.map(i => [i.sprite, i.origin]), [['a_b_key', 'Set, MIT'], ['a_b_wide', 'Set, MIT']])
    assert.match(found[1].definition, /^sprite a_b_wide <svg viewBox="0 0 48 48"><g transform="translate\(0 18\) scale\(0\.5\)">.*<\/svg>$/)
    assert.ok(!found[0].definition.includes('\n') && !found[0].definition.includes('currentColor') && found[0].picture.startsWith('data:image/svg+xml,'))
    assert.ok(asked[0].includes('query=a%20key%26x&') && !asked.some(u => u.includes('..')))
    await assert.rejects(icons.searchOnline('x', async () => ({ ok: false, status: 503 })), /503/)
})

test('online icons: gradients become one colour, and copies are written', async () => {
    const body = (icon) => ({ ok: true, json: async () => ({ width: 48, height: 48, icons: { a: { body: icon } } }) })
    const drawn = async (icon) => (await icons.searchOnline('a', async (url) => url.includes('/search?') ? { ok: true, json: async () => ({ icons: ['s:a'] }) } : body(icon)))[0]?.definition.match(/scale\(1\)">(.*)<\/g><\/svg>$/)[1]
    const gradient = '<defs><linearGradient id="g"><stop stop-color="#000"/><stop offset="1" stop-color="#ff8040"/></linearGradient><radialGradient id="h" href="#g"/><path id="p" d="M0 0h9"/></defs>'
    assert.equal(await drawn(`${gradient}<g fill="url(#g)"><use href="#p" transform="rotate(72 24 24)"/></g><path fill="url(#h)" d="M1 1"/>`),
        '<g fill="#804020"><g transform="rotate(72 24 24)"><path d="M0 0h9"/></g></g><path fill="#804020" d="M1 1"/>')
    // Half a circle that is turned: two curves, through its top
    const half = await drawn('<defs><path id="p" d="M0 0a10 10 0 0120 0z"/></defs><use href="#p" transform="rotate(90 24 24)"/>')
    assert.match(half, /d="M0 0c0 -5\.523 4\.477 -10 10 -10c5\.523 0 10 4\.477 10 10z"/)
    assert.match(await drawn('<path d="M0 0a10 10 0 0120 0z"/>'), /a10 10/)
    // What cannot be written otherwise is still refused
    for (const icon of ['<defs><mask id="m"><path d="M0 0"/></mask></defs><path mask="url(#m)" d="M0 0"/>', '<use href="#none"/>', '<path transform="rotate(9)" d="M0 0A1 1 0 0 1 2 2"/>', '<defs><linearGradient id="g"><stop stop-color="#000" stop-opacity="0"/></linearGradient></defs><path fill="url(#g)" d="M0 0"/>',
        '<defs><linearGradient id="g"><stop stop-color="x&quot;/><script>"/></linearGradient></defs><path fill="url(#g)" d="M0 0"/>']) assert.equal(await drawn(icon), undefined, icon)
})

test('the applications: asked in the sets of logos, the usual ones without a search', async () => {
    const asked = [], get = async (url) => { asked.push(url); return { ok: true, json: async () => url.includes('/search?') ? { icons: [] } : { icons: Object.fromEntries(new URL(url).searchParams.get('icons').split(',').map(n => [n, { body: '<path d="M0 0"/>' }])) } } }
    await icons.searchOnline('outline', get, icons.APPS)
    assert.match(asked[0], /query=outline&limit=64&prefixes=selfhst,/)
    const usual = await icons.searchOnline('', get, icons.APPS)
    assert.ok(usual.length > 40 && usual.some(i => i.name === 'silverbullet') && !asked.slice(1).some(u => u.includes('/search?')))
    assert.match(usual[0].origin, /CC BY 4\.0/)
    await assert.rejects(icons.searchOnline('', async () => { throw new Error('offline') }, icons.APPS), /no answer/)
})
