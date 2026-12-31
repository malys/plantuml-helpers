// Colours of the PlantUML text in the web version.
'use strict'

const KEYWORDS = `abstract|activate|actor|agent|alt|annotation|archimate|artifact|as|autonumber|backward|binary|boundary|bottom|box|break|card|case|center|circle|class|clock|cloud
    |collections|component|concise|control|create|critical|database|deactivate|destroy|detach|diamond|direction|else|elseif|end|endif|endswitch|endwhile|entity|enum|exception|extends
    |file|floating|folder|footer|fork|frame|group|header|hexagon|hide|hnote|if|implements|interface|is|json|kill|label|left|legend|loop|map|metaclass|namespace|network|newpage|node|note
    |object|of|on|only|opt|order|over|package|par|participant|partition|person|port|portin|portout|process|protocol|queue|record|rectangle|ref|remove|repeat|restore|return|right|rnote
    |robust|scale|show|skinparam|split|stack|start|state|stop|storage|struct|switch|then|title|to|together|top|usecase|while`.replace(/\s+/g, '')
// What stands between brackets has a limited length: without it, a long line of "<" is read again from each of them
const TOKEN = new RegExp([
    String.raw`(?<comment>^[ \t]*'.*|\/'[\s\S]*?(?:'\/|$(?![\s\S])))`,
    String.raw`(?<directive>^[ \t]*(?:@(?:start|end)\w+|!\w+))`,
    String.raw`(?<string>"[^"\n]*"|(?<=!include\w*[ \t]+)<[^>\n]{1,200}>)`,
    String.raw`(?<stereotype><<[^>\n]{1,200}>>|<\$[^>\n]{1,200}>|<\/?style>)`,
    String.raw`(?<color>#(?:[\da-fA-F]{3,8}|[A-Za-z]+)\b)`,
    String.raw`(?<arrow>(?:(?<=\s)[<|*o}#+^]+)?(?:[-.=]{2,}|[-.](?=>|\[|(?:left|right|up|down|[lrud])[-.]))(?:\[[^\]\n]{0,200}\])?(?:(?:left|right|up|down|[lrud])(?=[-.=]))?[-.=]*(?:[>|*o{#+^]+(?=[\s"]|$)|\|?>+)?)`,
    String.raw`(?<macro>[A-Za-z_]\w*(?=\())`,
    String.raw`(?<keyword>(?<![\w$.])(?:${KEYWORDS})(?![\w(]))`,
    String.raw`[A-Za-z_$]\w*`, // the other words, whole
].join('|'), 'gm')

/** The text in pieces: [kind, text], without a kind for plain text. Joined, they give the same text. */
function pieces(text) {
    const out = []
    let at = 0
    for (const m of text.matchAll(TOKEN)) {
        const kind = Object.keys(m.groups).find(k => m.groups[k] !== undefined)
        if (!kind) continue
        if (m.index > at) out.push(['', text.slice(at, m.index)])
        out.push([kind, m[0]])
        at = m.index + m[0].length
    }
    if (at < text.length) out.push(['', text.slice(at)])
    return out
}

module.exports = { pieces }
