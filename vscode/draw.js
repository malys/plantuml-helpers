// PlantUML in JavaScript, in a page: the web version and the visual editor of VS Code draw with it, without Java or a server.
'use strict'

/** `base` is the address of the folder of the engine, `need(id)` gives the modules of the page. */
module.exports = ({ base, need }) => {
    const load = (src) => new Promise((resolve, reject) => {
        const script = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error(`${src} was not loaded`)) })
        document.head.append(script)
    })
    /** Runs `task` once. After a failure, such as a lost connection, the next call tries again. */
    const once = (task) => { let done; return () => done ??= task().catch(e => { done = undefined; throw e }) }
    let useElk = false
    const elkLayout = once(async () => {
        await load(`${base}elk-worker.js`)
        return need('./elk.js').layoutWith(need('elk-worker'))
    })
    const engine = once(async () => {
        window.PLANTUML_STDLIB_BASE = base
        const [graphviz, { renderToString }] = await Promise.all([load(`${base}viz-global.js`).then(() => window.Viz.instance()), import(`${base}plantuml.js`)])
        let elk
        window.PLANTUML_VIZ = { instance: async () => ({ renderString: (dot, options) => useElk ? elk(dot) : graphviz.renderString(dot, options) }) }
        return async (text, withElk) => {
            if (withElk) elk = await elkLayout()
            useElk = withElk
            return new Promise((resolve, reject) => renderToString(text.split('\n'), resolve, message => reject(new Error(message)), { maxSvgSize: 0 }))
        }
    })
    return {
        /** Loads the engine before the first diagram needs it. */
        warm: () => engine().catch(() => {}), // draw() tries again, and says what is wrong
        draw: async (text, withElk) => (await engine())(text, withElk),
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
