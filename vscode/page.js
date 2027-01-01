// Runs in the page of the visual editor of VS Code, after its own script: draws what the extension asks for.
'use strict'
const base = new URL('.', document.currentScript.src).href
// `send` comes from the script of visual.html
const { draw, toPng } = require('./draw.js')({ base, need: require })

// `drawn`, `say` and `tr` too. Only an engine in the page can make the image
$('copy').hidden = false
$('copy').onclick = async () => {
    if (!drawn) return
    try {
        // Given at once as a promise: the browser only allows a copy right after the click
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(drawn).then(bytes => new Blob([bytes], { type: 'image/png' })) })])
        say(tr('Image copied. Paste it with Ctrl+V.'))
    } catch (e) { say(tr('Image not copied: {0}', e.message)) }
}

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
