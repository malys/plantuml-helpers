/** Text left in the editor once a snippet is accepted without typing anything. */
export function expand(snippet) {
    const values = {}
    return snippet
        .replace(/(?<!\\)\$\{(\d+):((?:\\.|[^}\\])*)\}/g, (_, n, value) => values[n] = value)
        .replace(/(?<!\\)\$(\d+)/g, (_, n) => values[n] ?? '')
        .replace(/\\([\\$}])/g, '$1')
}
