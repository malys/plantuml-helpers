// PlantUML in JavaScript, in a page: the web version and the visual editor of VS Code draw with it, without Java or a server.
'use strict'

/**
 * What PlantUML in WebAssembly does not draw, often without an error: images with a scale, which the icons of some libraries are,
 * and what its edition does not have. PlantUML in JavaScript draws them.
 */
const NOT_IN_WASM = /\{scale\b|<(?:awslib|ibm\b)|<(?:math|latex)>|@start(?:math|latex|ditaa)\b|^\s*sudoku\b/im

/**
 * Before version 136, or about, Chrome says that it has all this WebAssembly needs, then freezes while it optimizes it: seen with the
 * V8 of Chrome 124, right with the one of Chrome 136. VS Code has such a Chrome until the middle of 2025.
 */
const freezes = (browser) => Number(/Chrom(?:e|ium)\/(\d+)/.exec(browser)?.[1] ?? Infinity) < 136

/**
 * `base` is the address of the folder of the engine, `need(id)` gives the modules of the page.
 * PlantUML in WebAssembly draws when it can: the same images, two to three times faster.
 */
module.exports = ({ base, need }) => {
    const load = (src) => new Promise((resolve, reject) => {
        const script = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error(`${src} was not loaded`)) })
        document.head.append(script)
    })
    /** Runs `task` once. After a failure, such as a lost connection, the next call tries again. */
    const once = (task) => { let done; return () => done ??= task().catch(e => { done = undefined; throw e }) }
    let useElk = false, elk
    const elkLayout = once(async () => {
        await load(`${base}elk-worker.js`)
        return need('./elk.js').layoutWith(need('elk-worker'))
    })
    const layouts = once(async () => {
        window.PLANTUML_STDLIB_BASE = base
        await load(`${base}viz-global.js`)
        const graphviz = await window.Viz.instance()
        window.PLANTUML_VIZ = { instance: async () => ({ renderString: (dot, options) => useElk ? elk(dot) : graphviz.renderString(dot, options) }) }
    })
    const inJs = once(async () => (await import(`${base}plantuml.js`)).renderToString)
    const inWasm = once(async () => {
        if (freezes(navigator.userAgent)) throw new Error('this browser is too old for it')
        await load(`${base}plantuml.wasm-functions.js`)
        const engine = await import(`${base}plantuml-wasm.js`)
        if (!engine.isWasmGCSupported()) throw new Error('this browser is too old for it')
        // Compiled while it is read, which needs the right type: VS Code does not say it
        await engine.ready().catch(() => engine.ready({ wasm: fetch(`${base}plantuml.wasm`) }))
        return engine.renderToString
    })
    const render = (renderToString, text) => new Promise((resolve, reject) => renderToString(text.split('\n'), resolve, message => reject(new Error(message)), { maxSvgSize: 0 }))
    async function draw(text, withElk) {
        // Loaded at the same time as the layouts. Without it, the other engine is enough
        const fast = !NOT_IN_WASM.test(text) && inWasm().catch(() => undefined)
        if (!fast) inJs().catch(() => {})
        await layouts()
        if (withElk) elk = await elkLayout()
        useElk = withElk
        const renderFast = await fast
        if (renderFast) {
            try { return await render(renderFast, text) } catch { /* the other engine draws it, or says what is wrong */ }
        }
        return render(await inJs(), text)
    }
    return {
        /** Loads the engine before the first diagram needs it. */
        warm: () => Promise.all([layouts(), inWasm().catch(inJs)]).catch(() => {}), // draw() tries again, and says what is wrong
        draw,
        /** The bytes of a PNG, twice the size of the image for sharp text, within what browsers can draw. */
        async toPng(svg) {
            const picture = new Image()
            picture.src = `data:image/svg+xml,${encodeURIComponent(svg)}`
            await picture.decode()
            const scale = Math.min(2, 16000 / Math.max(picture.width, picture.height))
            const canvas = Object.assign(document.createElement('canvas'), { width: picture.width * scale, height: picture.height * scale })
            const context = canvas.getContext('2d')
            context.fillStyle = '#fff'
            context.fillRect(0, 0, canvas.width, canvas.height)
            context.drawImage(picture, 0, 0, canvas.width, canvas.height)
            const png = await new Promise(resolve => canvas.toBlob(resolve))
            if (!png) throw new Error('the image is too large, export it as SVG')
            return new Uint8Array(await png.arrayBuffer())
        },
    }
}
Object.assign(module.exports, { NOT_IN_WASM, freezes })
