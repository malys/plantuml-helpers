// Takes the place of cli.js in the browser: the same run(), with PlantUML in JavaScript or with a server.
'use strict'
const core = require('./core.js')

const USES_ELK = /^[ \t]*!pragma[ \t]+layout[ \t]+elk\b/m

/** The JavaScript PlantUML does not say the type of a @startuml diagram, which the visual editor needs. */
function typeOf(source, svg) {
    if (/class="(?:participant|message)\b/.test(svg)) return 'SEQUENCE'
    const text = core.blankComments(source).replace(/^[ \t]*<style>[\s\S]*?^[ \t]*<\/style>/gm, '')
    const has = (regex) => regex.test(text)
    if (has(/^[ \t]*(?:robust|concise|clock|binary|analog)\b/m)) return 'TIMING'
    if (!/class="(?:entity|cluster)"/.test(svg)) return has(/^[ \t]*(?:start|stop|end|:.*[;|<>\]}])[ \t]*$|^[ \t]*(?:if|while|switch)[ \t]*\(/m) ? 'ACTIVITY' : undefined
    if (has(/^[ \t]*state\b|\[\*\]/m)) return 'STATE'
    // Names of shapes and brackets that class diagrams do not have, and libraries, which draw architecture
    if (has(/^[ \t]*(?:!include|actor|agent|artifact|boundary|card|cloud|collections|component|control|database|file|folder|frame|hexagon|node|person|portin|portout|port|process|queue|rectangle|stack|storage|usecase)\b|^[ \t]*(?:\[|\(|:)|(?:[-.]>|[-.>][ \t])[ \t]*(?:\[[^\]\n]+\]|\([^)\n]+\))/m)) return 'DESCRIPTION'
    return has(/^[ \t]*(?:abstract|annotation|class|dataclass|diamond|enum|entity|exception|json|map|metaclass|object|protocol|record|struct)\b|^[ \t]*interface\b.*\{|<\|[-.]|[-.]\|>|[*o][-.]{2}|[-.]{2}[*o]|[|}][|o]?[-.]{2}|[-.]{2}[|o]?[|{]/m) ? 'CLASS' : 'DESCRIPTION'
}

/** PlantUML draws its errors, green on black: "[From textarea (line 2) ]", then the message below the line at fault. */
function errorOf(svg) {
    if (!svg.includes('#33FF02')) return
    const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#160;|\u00a0/g, ' ').replace(/&amp;/g, '&').trim())
    const line = texts.map(t => t.match(/^\[From .*\(line (\d+)\)/)?.[1]).find(Boolean)
    return line && `line ${line}: ${texts.at(-1)}`
}

/** Text encoding of PlantUML servers: raw deflate, then base64 with their own alphabet. */
async function encode(text) {
    const from = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const to = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
    const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    return btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/=/g, '').replace(/./g, c => to[from.indexOf(c)])
}

async function fromServer(server, text) {
    let response, svg
    try {
        response = await fetch(`${server.replace(/\/+$/, '')}/svg/${await encode(text)}`, { signal: AbortSignal.timeout(60000) })
        svg = await response.text()
    } catch (e) {
        return { error: `${server} cannot be used from this page: ${e.message}. It must answer in HTTPS and allow other sites (CORS).` }
    }
    if (USES_ELK.test(text) && /org[./]eclipse[./]elk/.test(svg)) return { error: `${server} has no ELK layout. Empty the server address to draw in the browser, or start this server with the full plantuml.jar.` }
    const error = errorOf(svg)
    if (error) return { error }
    return response.ok ? { image: svg } : { error: `${server} answered ${response.status}` }
}

let queue = Promise.resolve()
/**
 * run() for the visual editor: { image } or { error }, `image` being a string.
 * `serverOf()` gives the address of the server, if any. `draw(text, elk)` draws in the browser.
 */
const runWith = ({ serverOf, draw }) => (_file, text) => {
    const server = serverOf()
    if (server) return fromServer(server, text)
    // One at a time: the layout engine is chosen for the whole page
    const result = queue.then(async () => {
        try {
            const svg = await draw(text, USES_ELK.test(text)), error = errorOf(svg)
            if (error) return { error }
            const type = /^\s*@startuml\b/.test(text) && !svg.includes('data-diagram-type=') && typeOf(text, svg)
            return { image: type ? svg.replace('<svg ', `<svg data-diagram-type="${type}" `) : svg }
        } catch (e) {
            return { error: `PlantUML failed: ${e.message ?? e}` }
        }
    })
    queue = result
    return result
}

module.exports = { typeOf, errorOf, encode, runWith }
