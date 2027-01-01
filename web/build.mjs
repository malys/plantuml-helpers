// Writes the web version of the visual editor to site/, and the engine of the extension to vscode/engine/.
// No bundler: each file becomes a function in modules.js.
// Usage: node web/build.mjs <folder with the content of js-plantuml-<version>.zip, and the three files of its WebAssembly>, after `npm run build`
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import v8 from 'node:v8'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)), site = path.join(root, 'site'), extension = path.join(root, 'vscode/engine')
const engine = process.argv[2]
if (!engine || !fs.existsSync(path.join(engine, 'plantuml.js'))) {
    console.error('Usage: node web/build.mjs <folder with the content of js-plantuml-<version>.zip>')
    process.exit(1)
}
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const asModule = (id, code) => `MODULES[${JSON.stringify(id)}] = (module, exports, require, process, __dirname) => {\n${code}\n}\n`
const shared = (...names) => names.map(name => asModule(`./${name}.js`, read(`vscode/${name}.js`)))

// The engine, and its libraries, each loaded by the diagrams that include it
const libraries = fs.readdirSync(engine).filter(f => /\.min\.js$/.test(f))
const parts = ['plantuml.js', 'viz-global.js', 'themes.js', 'emoji.js', 'openiconic.js', 'jlatexmath.js'].filter(f => fs.existsSync(path.join(engine, f)))
// Old versions and rarely used libraries would double the size of the extension. Their diagrams use the PlantUML of the settings
const rare = /^(?:adaml|awslib10|awslib20|bootstrap1|ibm|material2|osa)/
/** The same engine in WebAssembly. */
const wasm = ['plantuml-wasm.js', 'plantuml.wasm'].filter(f => fs.existsSync(path.join(engine, f)))
/**
 * It makes its small functions from texts when it starts, which the page of VS Code does not allow (`unsafe-eval`).
 * They are always the same: they are noted here, and written in a file that the pages load before it.
 */
const runtime = wasm.length && await (async () => {
    const code = fs.readFileSync(path.join(engine, 'plantuml.wasm-runtime.js'), 'utf8').replaceAll('new Function(', 'PLANTUML_FUNCTION(')
    const noted = new Map(), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-')), file = path.join(folder, 'runtime.mjs')
    globalThis.PLANTUML_FUNCTION = (...texts) => { noted.set(JSON.stringify(texts), texts); return new Function(...texts) }
    fs.writeFileSync(file, code)
    v8.setFlagsFromString('--liftoff-only') // the optimizer of Node 22 never ends on this engine
    try { await (await import(pathToFileURL(file))).load(fs.readFileSync(path.join(engine, 'plantuml.wasm')), {}) } finally { fs.rmSync(folder, { recursive: true }) }
    const functions = [...noted].map(([key, texts]) => `${JSON.stringify(key)}: function (${texts.slice(0, -1).join(', ')}) {\n${texts.at(-1)}\n}`)
    return { code, functions: `// Written by web/build.mjs: the functions of plantuml.wasm-runtime.js
window.PLANTUML_FUNCTION = (() => {
const functions = {\n${functions.join(',\n')}\n}
return (...texts) => {
    const found = functions[JSON.stringify(texts)], name = texts.length === 1 && /^return ([\\w$.]+);$/.exec(texts[0])?.[1]
    if (found) return found
    if (name) return () => name.split('.').reduce((value, key) => value[key], window)
    throw new Error('PlantUML in WebAssembly needs another function: ' + texts.at(-1).slice(0, 80))
}
})()\n` }
})()
/** Only loaded for the first diagram with ELK. */
const elk = asModule('elk-worker', read('node_modules/elkjs/lib/elk-worker.min.js'))
/** The module that reads YAML, for the import of files: its parts call each other by their relative path. */
const yaml = (() => {
    const folder = path.join(root, 'node_modules/yaml/dist'), parts = []
    const visit = (file) => {
        if (parts.some(([name]) => name === file)) return
        const code = fs.readFileSync(path.join(folder, file), 'utf8').replace(/require\('(\.[^']+)'\)/g, (_, to) => `require('${path.posix.join(path.posix.dirname(file), to)}')`)
        parts.push([file, code])
        for (const [, to] of code.matchAll(/require\('([^']+\.js)'\)/g)) visit(to)
    }
    visit('index.js')
    return `/*\n${fs.readFileSync(path.join(root, 'node_modules/yaml/LICENSE'), 'utf8')}*/\nconst parts = {\n${parts.map(([name, code]) => `${JSON.stringify(name)}: (module, exports, require) => {\n${code}\n}`).join(',\n')}\n}
const loaded = {}, load = (id) => { if (!loaded[id]) { loaded[id] = { exports: {} }; parts[id](loaded[id], loaded[id].exports, load) } return loaded[id].exports }
module.exports = load('index.js')\n`
})()
// The themes this version of PlantUML has
const themes = [...fs.readFileSync(path.join(engine, 'themes.js'), 'utf8').matchAll(/PLANTUML_THEMES\["([\w-]+)"\]=/g)].map(m => m[1]).filter(name => name !== '_none_')

function writeEngine(folder, files) {
    fs.mkdirSync(folder, { recursive: true })
    for (const file of files) fs.copyFileSync(path.join(engine, file), path.join(folder, file))
    fs.writeFileSync(path.join(folder, 'elk-worker.js'), elk)
    if (runtime) {
        fs.writeFileSync(path.join(folder, 'plantuml.wasm-runtime.js'), runtime.code)
        fs.writeFileSync(path.join(folder, 'plantuml.wasm-functions.js'), runtime.functions)
    }
    fs.copyFileSync(path.join(root, 'node_modules/elkjs/LICENSE.md'), path.join(folder, 'elkjs-LICENSE.md'))
}

fs.rmSync(site, { recursive: true, force: true })
writeEngine(path.join(site, 'engine'), [...parts, ...wasm, ...libraries])
fs.writeFileSync(path.join(site, 'modules.js'), [
    'const MODULES = {}\n',
    ...shared('core', 'edit', 'lines', 'icons', 'assist', 'imports', 'keycloak', 'visual', 'elk', 'render', 'draw', 'words'),
    asModule('./yaml.js', yaml),
    asModule('./highlight.js', read('web/highlight.js')),
    asModule('./snippets/architecture.json', `module.exports = ${read('vscode/snippets/architecture.json')}`),
    `MODULES.themes = ${JSON.stringify(themes)}\n`,
    `MODULES['visual.html'] = ${JSON.stringify(read('vscode/visual.html'))}\n`,
].join(''))
for (const file of ['index.html', 'app.js']) fs.copyFileSync(path.join(root, 'web', file), path.join(site, file))
fs.copyFileSync(path.join(root, 'vscode/data/catalog.json'), path.join(site, 'catalog.json'))

fs.rmSync(extension, { recursive: true, force: true })
writeEngine(extension, [...parts, ...wasm, ...libraries.filter(f => !rare.test(f))])
fs.writeFileSync(path.join(extension, 'yaml.js'), yaml)
fs.writeFileSync(path.join(extension, 'themes.json'), JSON.stringify(themes))
fs.writeFileSync(path.join(extension, 'page.js'), [
    'const MODULES = {}\n', ...shared('core', 'elk', 'draw', 'page'),
    '{\nconst loaded = {}\nconst need = (id) => { if (!loaded[id]) { const module = { exports: {} }; loaded[id] = module; MODULES[id](module, module.exports, need, { env: {} }, "") } return loaded[id].exports }\nneed(\'./page.js\')\n}\n',
].join(''))
console.log(`site/: ${parts.length + libraries.length} files of PlantUML`)
