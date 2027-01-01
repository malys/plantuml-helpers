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
    const bodies = { key: `${path}\n${path}`, wide: path, gradient: '<path fill="url(#a)" d="M0 0"/>', script: '<script>x</script>', click: '<path onclick="a>b" d="M0"/>@enduml', huge: path.repeat(300) }
    const get = async (url) => {
        asked.push(url)
        if (url.includes('/search?')) return { ok: true, json: async () => ({ icons: [...Object.keys(bodies).map(n => `a-b:${n}`), 'down:x', '../x:y', 'a:b:c'], collections: { 'a-b': { name: 'Set', license: { title: 'MIT' } } } }) }
        return url.includes('/down.json') ? { ok: false, status: 500 } : { ok: true, json: async () => ({ width: 24, height: 24, icons: Object.fromEntries(Object.entries(bodies).map(([n, body]) => [n, { body, ...(n === 'wide' ? { width: 96 } : {}) }])) }) }
    }
    const found = await icons.searchOnline('a key&x', get)
    assert.deepEqual(found.map(i => [i.sprite, i.origin]), [['a_b_key', 'Set, MIT'], ['a_b_wide', 'Set, MIT']])
    assert.match(found[1].definition, /^sprite a_b_wide <svg viewBox="0 0 48 48"><g transform="translate\(0 18\) scale\(0\.5\)">.*<\/svg>$/)
    assert.ok(!found[0].definition.includes('\n') && found[0].picture.startsWith('data:image/svg+xml,'))
    assert.ok(asked[0].includes('query=a%20key%26x&') && !asked.some(u => u.includes('..')))
    await assert.rejects(icons.searchOnline('x', async () => ({ ok: false, status: 503 })), /503/)
})
