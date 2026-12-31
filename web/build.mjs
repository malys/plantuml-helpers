// Writes the web version of the visual editor to site/. No bundler: each file becomes a function in modules.js.
// Usage: node web/build.mjs <folder with the content of js-plantuml-<version>.zip>, after `npm run build`
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)), site = path.join(root, 'site')
const engine = process.argv[2]
if (!engine || !fs.existsSync(path.join(engine, 'plantuml.js'))) {
    console.error('Usage: node web/build.mjs <folder with the content of js-plantuml-<version>.zip>')
    process.exit(1)
}
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const asModule = (id, code) => `MODULES[${JSON.stringify(id)}] = (module, exports, require, process, __dirname) => {\n${code}\n}\n`

fs.rmSync(site, { recursive: true, force: true })
fs.mkdirSync(path.join(site, 'engine'), { recursive: true })
fs.writeFileSync(path.join(site, 'modules.js'), [
    'const MODULES = {}\n',
    ...['core', 'edit', 'lines', 'icons', 'visual'].map(name => asModule(`./${name}.js`, read(`vscode/${name}.js`))),
    ...['elk', 'highlight', 'render'].map(name => asModule(`./${name}.js`, read(`web/${name}.js`))),
    asModule('./snippets/architecture.json', `module.exports = ${read('vscode/snippets/architecture.json')}`),
    // The themes this version of PlantUML has
    `MODULES.themes = ${JSON.stringify([...fs.readFileSync(path.join(engine, 'themes.js'), 'utf8').matchAll(/PLANTUML_THEMES\["([\w-]+)"\]=/g)].map(m => m[1]).filter(name => name !== '_none_'))}\n`,
    `MODULES['visual.html'] = ${JSON.stringify(read('vscode/visual.html'))}\n`,
].join(''))
// Only loaded for the first diagram with ELK
fs.writeFileSync(path.join(site, 'elk-worker.js'), asModule('elk-worker', read('node_modules/elkjs/lib/elk-worker.min.js')))
fs.copyFileSync(path.join(root, 'node_modules/elkjs/LICENSE.md'), path.join(site, 'elkjs-LICENSE.md'))
for (const file of ['index.html', 'app.js']) fs.copyFileSync(path.join(root, 'web', file), path.join(site, file))
fs.copyFileSync(path.join(root, 'vscode/data/catalog.json'), path.join(site, 'catalog.json'))
// The engine, and its libraries, each loaded by the diagrams that include it
const files = fs.readdirSync(engine).filter(f => /\.min\.js$/.test(f) || ['plantuml.js', 'viz-global.js', 'themes.js', 'emoji.js', 'openiconic.js', 'jlatexmath.js'].includes(f))
for (const file of files) fs.copyFileSync(path.join(engine, file), path.join(site, 'engine', file))
console.log(`site/: ${files.length} files of PlantUML`)
