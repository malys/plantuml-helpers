// Runs in the page of the visual editor of VS Code, after its own script: draws what the extension asks for.
'use strict'
const base = new URL('.', document.currentScript.src).href
// `send` comes from the script of visual.html
const { draw, toPng } = require('./draw.js')({ base, need: require })

window.addEventListener('message', async ({ data: { draw: job } }) => {
    if (!job) return
    try {
        if (job.svg === undefined) return send('drawn', { id: job.id, image: await draw(job.text, job.elk) })
        let bytes = ''
        for (const byte of await toPng(job.svg)) bytes += String.fromCharCode(byte)
        send('drawn', { id: job.id, image: btoa(bytes) })
    } catch (e) {
        send('drawn', { id: job.id, error: String(e.message ?? e) })
    }
})
send('engine')
