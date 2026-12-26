#!/usr/bin/env node
// Command line used by the AI skill. Same data and rules as the extension, no dependency.
'use strict'
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const { spawn } = require('child_process')
const core = require('./core.js')

const USAGE = `Usage: node cli.js <command>
  icons <words> [--lib <library>] [--limit <n>]   search an icon in the PlantUML standard library
  macro <name>                                    signature and include of a macro (C4: Person, Rel...)
  libs                                            list the libraries
  template [name]                                 list the templates (all types of diagrams), or print one
  check <file.puml>...                            lint, plus the syntax when a PlantUML is available
  render <file.puml> [--svg]                      write the image next to the file, print its path
  source <file.png>                               print the code hidden in a PNG drawn by PlantUML

PlantUML is found in this order: PLANTUML_SERVER (URL), PLANTUML_JAR (path), "plantuml" on the PATH.`

// The extension only needs run(): it has its own catalog
const isMain = require.main === module
const catalog = isMain && new core.Catalog(require('./data/catalog.json'))
const templates = require('./snippets/architecture.json')
const nothing = isMain && catalog.included('')
const includes = (key) => catalog.missing(key, nothing).map(k => `!include <${k}>`)

function icons(words, { lib, limit = 12 }) {
    const found = catalog.searchIcons(words.join(' '), { only: lib, limit: Number(limit) || 12 })
    if (!found.length) return fail(`No icon for "${words.join(' ')}". Try a shorter or more general word.`)
    for (const icon of found) {
        console.log([`${icon.name} [${icon.lib}]`, ...includes(icon.key), core.expand(core.iconSnippet(icon)).split('\n')[0],
            ...(icon.sprite ? [`C4 argument: $sprite="${icon.sprite}"`] : [])].join('\n  '))
    }
}

function macro([name]) {
    const all = catalog.byName.get(name)
    if (!all) return fail(`Unknown macro ${name}`)
    const best = catalog.find(name, nothing) ?? all[0]
    console.log([...includes(best.key), ...best.signatures.map(s => best.kind === 'c' ? name : `${name}(${s})`)].join('\n'))
}

function template([name]) {
    const all = Object.values(templates)
    if (!name) return console.log(all.map(t => `${t.prefix[0]}: ${t.description}`).join('\n'))
    const found = all.find(t => t.prefix[0] === name)
    if (!found) return fail(`Unknown template ${name}`)
    console.log(core.expand(found.body.join('\n')))
}

async function check(files) {
    if (!files.length) return fail(USAGE)
    for (const file of files) {
        const text = fs.readFileSync(file, 'utf8')
        if (!core.blocks(text).length) fail(`${file}: no @startuml ... @enduml block`)
        for (const p of core.lint(text, catalog)) {
            console.log(`${file}:${text.slice(0, p.start).split('\n').length}: ${p.severity}: ${p.message}`)
            if (p.severity === 'warning') process.exitCode = 1
        }
        const result = await run(file, text, 'svg')
        if (!result) console.log(`${file}: syntax NOT checked, no PlantUML found (see PLANTUML_SERVER, PLANTUML_JAR)`)
        else if (result.error) fail(`${file}: error: ${result.error}`)
        else console.log(`${file}: syntax ok`)
    }
}

async function render([file], { svg }) {
    if (!file) return fail(USAGE)
    const format = svg ? 'svg' : 'png'
    const result = await run(file, fs.readFileSync(file, 'utf8'), format)
    if (!result) return fail('No PlantUML found: set PLANTUML_SERVER or PLANTUML_JAR, or put "plantuml" on the PATH')
    if (result.error) return fail(`${file}: error: ${result.error}`)
    const output = path.join(path.dirname(file), `${path.parse(file).name}.${format}`)
    fs.writeFileSync(output, result.image)
    console.log(output)
}

const USES_ELK = /^[ \t]*!pragma[ \t]+layout[ \t]+elk\b/m
const ELK_HELP = 'This PlantUML cannot use "!pragma layout elk": it needs a recent plantuml.jar and Java 17 or later. Remove that line, or update PlantUML'
/** Without ELK, PlantUML reports a success and draws its stack trace. */
const elkFailed = (text, ...outputs) => USES_ELK.test(text) && /org[./]eclipse[./]elk/.test(Buffer.concat(outputs).toString('latin1'))

/** { image } or { error }, or null without PlantUML. Never falls back to a public server: diagrams are private. */
async function run(file, text, format, env = process.env) {
    const { PLANTUML_SERVER: server, PLANTUML_JAR: jar } = env
    if (server) {
        let response
        try {
            response = await fetch(`${server.replace(/\/+$/, '')}/${format}/${encode(text)}`, { signal: AbortSignal.timeout(60000) })
        } catch (e) {
            return { error: `${server} does not answer: ${e.message}` }
        }
        const message = response.headers.get('x-plantuml-diagram-error')
        if (message) return { error: `line ${response.headers.get('x-plantuml-diagram-error-line')}: ${message}` }
        const image = Buffer.from(await response.arrayBuffer())
        if (elkFailed(text, image) || (!response.ok && USES_ELK.test(text))) return { error: `${ELK_HELP} (${server})` }
        if (!response.ok) return { error: `${server} answered ${response.status}` }
        return { image }
    }
    const [command, ...args] = jar ? ['java', '-Djava.awt.headless=true', '-jar', jar] : ['plantuml']
    return new Promise(resolve => {
        // Run from the folder of the file, so that relative !include work
        const child = spawn(command, [...args, `-t${format}`, '-charset', 'UTF-8', '-pipe'],
            { cwd: path.dirname(path.resolve(file)), env, windowsHide: true })
        // Not the `timeout` option: it keeps Node alive for its whole length when the command does not exist
        const timer = setTimeout(() => child.kill('SIGKILL'), 120000)
        timer.unref()
        const out = [], err = []
        child.stdout.on('data', d => out.push(d))
        child.stderr.on('data', d => err.push(d))
        child.stdin.on('error', () => {}) // the exit code tells more
        child.on('error', e => resolve(e.code === 'ENOENT' && !jar ? null : { error: `${command}: ${e.message}` }))
        child.on('close', code => resolve(elkFailed(text, ...out, ...err) ? { error: ELK_HELP } : code === 0 ? { image: Buffer.concat(out) }
            : { error: Buffer.concat(err).toString().trim().split('\n').slice(0, 5).join(' ') || `${command} exited with ${code}` }))
        child.stdin.end(text)
    })
}

/** The code PlantUML hides in its PNG images (an iTXt chunk), as it was written, or undefined. */
function sourceOf(png) {
    if (png.toString('latin1', 1, 4) !== 'PNG') return
    for (let at = 8; at + 12 <= png.length;) {
        const size = png.readUInt32BE(at), data = png.subarray(at + 8, at + 8 + size)
        if (png.toString('latin1', at + 4, at + 8) === 'iTXt' && data.toString('latin1', 0, 9) === 'plantuml\0') {
            // keyword \0 compressed? method language \0 translated keyword \0 text
            const start = data.indexOf(0, data.indexOf(0, 11) + 1) + 1
            const text = data[9] ? zlib.inflateSync(data.subarray(start), { maxOutputLength: 20e6 }) : data.subarray(start)
            // Then come the same diagram with its includes expanded, and the version of PlantUML
            return core.blocks(text.toString('utf8').replace(/\r\n/g, '\n'))[0]?.text
        }
        at += 12 + size
    }
}

function source([file]) {
    if (!file) return fail(USAGE)
    const text = sourceOf(fs.readFileSync(file))
    if (!text) return fail(`${file}: no PlantUML code in this image`)
    console.log(text)
}

/** Text encoding of PlantUML servers: raw deflate, then base64 with their own alphabet. */
function encode(text) {
    const from = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const to = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
    return zlib.deflateRawSync(text, { level: 9 }).toString('base64').replace(/=/g, '').replace(/./g, c => to[from.indexOf(c)])
}

function fail(message) {
    console.error(message)
    process.exitCode = 1
}

async function main([command, ...rest]) {
    const options = {}, args = []
    while (rest.length) {
        const arg = rest.shift()
        if (arg === '--svg') options.svg = true
        else if (arg === '--lib' || arg === '--limit') options[arg.slice(2)] = rest.shift()
        else args.push(arg)
    }
    const commands = { icons, macro, template, check, render, source, libs: () => console.log([...Object.keys(catalog.libs), ...Object.keys(catalog.links)].sort().join('\n')) }
    if (!Object.hasOwn(commands, command ?? '')) return fail(USAGE)
    await commands[command](args, options)
}

module.exports = { run, sourceOf }
if (isMain) main(process.argv.slice(2)).catch(e => fail(e.message))
