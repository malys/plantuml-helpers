import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

export const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && fs.existsSync(p))

/** Opens a page until the end of the test. */
export function browse(t, address) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'))
    const browser = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${profile}`, address], { stdio: 'ignore', detached: true })
    t.after(async () => {
        const closed = new Promise(resolve => browser.once('exit', resolve))
        process.kill(-browser.pid, 'SIGKILL') // with its child processes, which write in the profile
        await closed
        // A folder left in the temporary files says nothing about the page
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch (e) { t.diagnostic(e.message) }
    })
}
