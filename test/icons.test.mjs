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
