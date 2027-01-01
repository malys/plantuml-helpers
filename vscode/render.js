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

/** The text that encode() packed. Throws when it is damaged, or longer than any diagram. */
async function decode(packed) {
    const from = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
    const to = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const bytes = Uint8Array.from(atob(packed.replace(/./g, c => to[from.indexOf(c)] ?? '*')), c => c.charCodeAt(0))
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), decoder = new TextDecoder()
    let text = ''
    for (let part; !(part = await reader.read()).done;) {
        text += decoder.decode(part.value, { stream: true })
        if (text.length > 5e6) throw new Error('it is too long')
    }
    return text + decoder.decode()
}
/** The address of the web editor with a whole file in it. What follows # is never sent to the site. */
const linkTo = async (site, text, name) => `${site.replace(/#.*/, '')}#d=${await encode(text)}&n=${encodeURIComponent(name)}`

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
 * `stale()`, if any, tells that nobody waits for the image any more: what waits for its turn is then not drawn.
 */
const runWith = ({ serverOf, draw }) => {
    const images = new Map() // the last ones: to export what is shown, or to come back to it, draws nothing
    const keep = (text, image) => {
        images.delete(text)
        images.set(text, image)
        if (images.size > 8) images.delete(images.keys().next().value)
        return { image }
    }
    return (_file, text, _format, _env, stale) => {
        const server = serverOf()
        if (server) return fromServer(server, text)
        // One at a time: the layout engine is chosen for the whole page
        const result = queue.then(async () => {
            if (images.has(text)) return keep(text, images.get(text))
            if (stale?.()) return {}
            try {
                const svg = await draw(text, USES_ELK.test(text)), error = errorOf(svg)
                if (error) return { error }
                const type = /^\s*@startuml\b/.test(text) && !svg.includes('data-diagram-type=') && typeOf(text, svg)
                return keep(text, type ? svg.replace('<svg ', `<svg data-diagram-type="${type}" `) : svg)
            } catch (e) {
                return { error: `PlantUML failed: ${e.message ?? e}` }
            }
        })
        queue = result
        return result
    }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n })
/** Puts the code of a diagram in its PNG, where PlantUML puts it: an iTXt chunk named "plantuml". */
function withSource(png, text) {
    const data = new TextEncoder().encode(`iTXtplantuml\0\0\0\0\0${text}`), chunk = new Uint8Array(data.length + 8), view = new DataView(chunk.buffer)
    view.setUint32(0, data.length - 4)
    chunk.set(data, 4)
    view.setUint32(data.length + 4, ~data.reduce((crc, byte) => CRC[(crc ^ byte) & 255] ^ (crc >>> 8), -1))
    const header = 33 // the signature, then the first chunk, always of the same size
    const result = new Uint8Array(png.length + chunk.length)
    result.set(png.subarray(0, header))
    result.set(chunk, header)
    result.set(png.subarray(header), header + chunk.length)
    return result
}

module.exports = { withSource, typeOf, errorOf, encode, decode, linkTo, runWith }
