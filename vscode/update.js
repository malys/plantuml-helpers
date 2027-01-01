// Updates the extension from its GitHub releases: VS Code only updates what comes from a marketplace.
'use strict'
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const LATEST = 'https://api.github.com/repos/malys/plantuml-helpers/releases/latest'
const FILES = 'https://github.com/malys/plantuml-helpers/releases/download/'
const DAY = 24 * 3600 * 1000

const isNewer = (a, b) => {
    const [x, y] = [a, b].map(v => v.split('.').map(Number)), i = x.findIndex((n, k) => n !== y[k])
    return i >= 0 && x[i] > y[i]
}

/** The last release: { version, page, address, sha256 }. Throws when it is not the expected one. */
async function latest() {
    const response = await fetch(LATEST, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const { tag_name: tag, html_url: page, assets = [] } = await response.json()
    const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1], file = assets.find(a => a.name === 'plantuml-helpers.vsix')
    const sha256 = /^sha256:([\da-f]{64})$/.exec(file?.digest)?.[1]
    if (!version || !sha256 || !file.browser_download_url.startsWith(FILES)) throw new Error('the last release is not complete')
    return { version, page, address: file.browser_download_url, sha256 }
}

async function install(context, { version, address, sha256 }) {
    const folder = context.globalStorageUri.fsPath, file = path.join(folder, `plantuml-helpers-${version}.vsix`)
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Installing PlantUML Helpers ${version}...` }, async () => {
        const response = await fetch(address, { signal: AbortSignal.timeout(300000) })
        if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
        const content = Buffer.from(await response.arrayBuffer())
        if (crypto.createHash('sha256').update(content).digest('hex') !== sha256) throw new Error('the downloaded file is not the expected one')
        fs.mkdirSync(folder, { recursive: true })
        fs.writeFileSync(file, content)
        try { await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file)) } finally { fs.rmSync(file, { force: true }) }
    })
    await context.globalState.update('update.installed', version)
    const reload = 'Reload Window'
    if (await vscode.window.showInformationMessage(`PlantUML Helpers ${version} is installed. It is used once the window is loaded again.`, reload) === reload) await vscode.commands.executeCommand('workbench.action.reloadWindow')
}

/** Looks for a new version: once a day in silence, or at once when `asked` by the user. */
async function update(context, asked = false) {
    const config = vscode.workspace.getConfiguration('plantumlHelpers'), state = context.globalState
    try {
        if (!asked) {
            // Not from the sources, where there is nothing to replace
            if (context.extensionMode !== vscode.ExtensionMode.Production || config.get('updates', 'ask') === 'off' || Date.now() - state.get('update.checked', 0) < DAY) return
            await state.update('update.checked', Date.now()) // before the answer: the other windows do not ask too
        }
        const found = await latest(), current = context.extension.packageJSON.version
        if (!isNewer(found.version, current)) return asked && void vscode.window.showInformationMessage(`PlantUML Helpers ${current} is the last version.`)
        // Already there, and waits for the window to be loaded again
        if (!asked && state.get('update.installed') === found.version) return
        if (config.get('updates', 'ask') !== 'automatic') {
            const once = 'Install', always = 'Always Install', changes = 'What Is New'
            const answer = await vscode.window.showInformationMessage(`PlantUML Helpers ${found.version} is available (you have ${current}).`, once, always, changes)
            if (answer === changes) return void vscode.env.openExternal(vscode.Uri.parse(found.page))
            if (answer === always) await config.update('updates', 'automatic', vscode.ConfigurationTarget.Global)
            else if (answer !== once) return
        }
        await install(context, found)
    } catch (e) {
        // Without a network, the daily check says nothing
        if (asked) vscode.window.showErrorMessage(`PlantUML Helpers was not updated: ${e.message}`)
        else console.error('plantuml-helpers: not updated', e)
    }
}

module.exports = { update }
