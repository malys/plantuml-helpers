// Every text of the visual editor and of the web page has its French one, and no translation is left over.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url), { wordsOf, translator } = require('../vscode/words.js')
const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const all = (text, pattern) => [...text.matchAll(pattern)].flatMap(m => m.slice(1)).filter(Boolean)
const QUOTED = "'((?:[^'\\\\]|\\\\.)*)'"

/** The texts a file shows, where they are written as such. */
function textsOf(name) {
    const file = read(name), script = name.endsWith('.html') ? file.slice(file.indexOf('<script')) : file, page = name.endsWith('.html') ? file.slice(file.indexOf('<body>'), file.indexOf('<script')) : ''
    const tips = all(script, new RegExp(`\\[${QUOTED}, (?:\\(\\) =>|command\\()`, 'g'))
    return [
        ...all(script, new RegExp(`\\btr\\(${QUOTED}`, 'g')), ...all(script, new RegExp(`\\? tr\\(${QUOTED}\\) : tr\\(${QUOTED}`, 'g')),
        ...all(script, new RegExp(`\\bbutton\\([^,()]*, ${QUOTED}, ${QUOTED}`, 'g')), ...all(script, new RegExp(`\\bbutton\\([^,()]*, [^,']*, ${QUOTED}`, 'g')),
        ...all(script, new RegExp(`\\b(?:labelled|picker|section)\\([^']{0,20}${QUOTED}`, 'g')), ...all(script, new RegExp(`\\bok: ${QUOTED}`, 'g')), ...all(script, new RegExp(`\\bpick\\('\\w+', ${QUOTED}`, 'g')),
        ...all(script, new RegExp(`\\bmenu\\('\\w+', '\\w+', ${QUOTED}, ${QUOTED}`, 'g')), ...tips,
        ...all(page, /(?:title|placeholder|aria-label)="([^"]+)"/g), ...all(page, />([^<>]+)</g).map(s => s.trim()).filter(Boolean),
    ].map(s => s.replace(/&gt;/g, '>').replace(/\\u203a|\\u2039|\\u2715/g, ''))
}
const SAME = /^(?:|[^A-Za-z]*|\.puml|PNG|PlantUML Helpers|https:.*|English|Français)$/

test('every text has its French one', () => {
    const french = wordsOf('fr-CA'), used = new Set(['vscode/visual.html', 'vscode/visual.js', 'vscode/page.js', 'web/index.html', 'web/app.js'].flatMap(textsOf))
    assert.ok(used.size > 200, `${used.size} texts found`)
    assert.deepEqual([...used].filter(text => !SAME.test(text) && !Object.hasOwn(french, text)), [])
    const { TYPES, kindsOf } = require('../vscode/lines.js'), kinds = Object.keys(TYPES).flatMap(type => kindsOf(type).map(k => k.kind))
    const templates = Object.entries(JSON.parse(read('vscode/snippets/architecture.json'))).flatMap(([title, { description }]) => [...title.split(' - ').slice(1), description])
    // Tables whose texts are translated where they are shown
    const page = read('vscode/visual.html'), tables = [...[...page.slice(page.indexOf('const TITLES'), page.indexOf('// 16x16')).matchAll(/: '([^']+)'/g)], ...[...page.slice(page.indexOf('const KEYS'), page.indexOf('function openKeys')).matchAll(/, '([^']+)'\]/g)],
        ...[...read('vscode/visual.js').match(/const ARROWS = \{[\s\S]*?\n\}/)[0].matchAll(/: '([^']+)'/g)]].map(m => m[1])
    assert.ok(tables.length > 60, `${tables.length} texts in tables`)
    const names = /^(?:AWS|Azure|Google Cloud|Kubernetes|Gantt|ArchiMate|JSON|YAML)$/
    assert.deepEqual([...new Set([...kinds, ...templates, ...tables])].filter(text => !names.test(text) && !Object.hasOwn(french, text)), [])
})

test('no translation is left over, and each keeps its places', () => {
    const sources = ['visual.html', 'visual.js', 'lines.js', 'icons.js', 'assist.js', 'imports.js', 'keycloak.js', 'snippets/architecture.json'].map(f => read(`vscode/${f}`)).concat(read('web/index.html'), read('web/app.js')).join('\n').replace(/&gt;/g, '>')
    const { lang, ...french } = wordsOf('fr')
    assert.equal(lang, 'fr')
    assert.deepEqual(Object.keys(french).filter(text => !sources.includes(text)), [])
    const places = (text) => text.match(/\{\d\}/g)?.sort().join() ?? ''
    assert.deepEqual(Object.entries(french).filter(([a, b]) => places(a) !== places(b)).map(([a]) => a), [])
})

test('a name is never translated, nor read as a place', () => {
    assert.equal(translator('fr')('Move into {0}', 'Save {1} $&'), 'Déplacer dans Save {1} $&')
    assert.equal(translator('fr')('constructor'), 'constructor')
    assert.equal(translator('de')('Save'), 'Save')
    assert.deepEqual(wordsOf(undefined), {})
})
