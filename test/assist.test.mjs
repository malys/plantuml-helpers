// Names that become icons, one line that becomes a diagram, and the clean-up of a whole diagram.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const core = require('../vscode/core.js'), edit = require('../vscode/edit.js'), assist = require('../vscode/assist.js')
const data = new URL('../vscode/data/catalog.json', import.meta.url), skip = !fs.existsSync(data) && 'run the build first'
const catalog = skip ? undefined : new core.Catalog(JSON.parse(fs.readFileSync(data, 'utf8')))
const resolve = (text, alias) => {
    const diagram = edit.parse(text, catalog), kind = edit.implicit(diagram).includes(alias) && edit.bracketKind(diagram, alias)
    return edit.named(kind ? edit.declare(text, catalog, alias, kind) : text, catalog, alias)
}
const quick = (typed, text = '@startuml\n@enduml', more) => assist.quick(text, catalog, typed, { resolve, ...more }).text
const body = (text) => text.split('\n').filter(l => !/^(?:@|!|skinparam)/.test(l))

test('a name tells the product and the shape, and common words do not', () => {
    const of = (name) => { const f = assist.identify(name); return f && [f.kind, f.key] }
    assert.deepEqual(['PostgreSQL 16', 'bitnami/kafka:3', 'quay.io/keycloak/keycloak:26', 'Orders (MySQL8)', 'Spring Boot API'].map(of),
        [['database', 'logos/postgresql'], ['queue', 'logos/kafka-icon'], ['component', 'cloudinsight/keycloak'], ['database', 'logos/mysql-icon'], ['component', 'logos/spring-icon']])
    assert.deepEqual(['Apache Kafka', 'MySQL on Docker', 'Java, Kafka client', 'Kafka consumer', 'provectuslabs/kafka-ui:latest', 'Apache'].map(of),
        [['queue', 'logos/kafka-icon'], ['database', 'logos/mysql-icon'], ['component', 'logos/java'], ['component', 'logos/kafka-icon'], ['component', 'logos/kafka-icon'], ['component', 'logos/apache']])
    assert.deepEqual(['Redis cache', 'OrdersDB', 'Base de données clients', 'Order queue', 'Storage API', 'Queue worker', 'Database migration tool'].map(n => assist.identify(n)?.kind), ['database', 'database', 'database', 'queue', undefined, undefined, undefined])
    assert.deepEqual(['Customer', 'Orders DB', 'Event bus', 'Pub/Sub'].map(of), [['actor', undefined], ['database', undefined], ['queue', undefined], ['queue', undefined]])
    assert.deepEqual(['Customer API', 'Go', 'Spring sale', 'Reaction', 'Web', 'constructor', ''].map(of), Array(7).fill(undefined))
})

test('every known product has its icon in the libraries', { skip }, () => {
    const source = fs.readFileSync(new URL('../vscode/assist.js', import.meta.url), 'utf8').match(/const KNOWN = \{[\s\S]*?\n\}/)[0], files = new Set(catalog.icons().map(i => i.key))
    const named = [...source.matchAll(/(?<=[\s`])([^\s=#`]+)(?:=([\w/-]+))?#\w{6}/g)].map(m => m[2] ?? m[1]).map(f => f.includes('/') ? f : `logos/${f}`)
    assert.ok(named.length > 100)
    assert.deepEqual(named.filter(k => !files.has(k)), [])
})

test('one line makes shapes and arrows, and uses again those that are there', { skip }, () => {
    const first = quick('User > Web > API > PostgreSQL, Redis : reads')
    assert.deepEqual(body(first), ['actor "User" as user', 'rectangle "Web" as web', 'rectangle "API" as api', 'database "<$postgresql,color=#336791>\\nPostgreSQL" as postgresql', 'database "<$redis,color=#C6302B>\\nRedis" as redis',
        'user --> web', 'web --> api', 'api --> postgresql : reads', 'api --> redis : reads'])
    assert.match(first, /!include <logos\/postgresql>/)
    assert.equal(quick('user > web; postgresql', first), first, 'nothing twice')
    assert.deepEqual(body(quick('api <> Kafka\nWorker < Kafka', first)).slice(-2), ['api <--> kafka', 'kafka --> worker'])
    assert.deepEqual(body(quick('C > C#; c# > My-App; my app > C')).slice(-3), ['c --> c2', 'c2 --> myapp', 'myapp --> c'])
    // Each type has its own shapes and arrows
    assert.deepEqual(body(quick('User > API: get; API > User: ok', undefined, { type: 'SEQUENCE' })), ['actor "User" as user', 'participant "API" as api', 'user -> api : get', 'api -> user : ok'])
    assert.deepEqual(body(quick('Order > Line', undefined, { type: 'CLASS' })), ['class "Order" as order', 'class "Line" as line', 'order --> line'])
    assert.deepEqual(body(quick('User > MySQL: reads', '@startuml\n!include <C4/C4_Container>\n@enduml')), ['Person(user, "User")', 'ContainerDb(mysql, "MySQL", "MySQL", $sprite="mysql-icon")', 'Rel(user, mysql, "reads")'])
    // Inside a group, and after an element that only an arrow names
    assert.match(quick('Worker', '@startuml\nframe "F" as f {\n}\n@enduml', { parent: 'f' }), /frame "F" as f \{\n\trectangle "Worker" as worker\n\}/)
    assert.match(quick('Shop front > API', '@startuml\n[Shop front] --> [Data]\n@enduml'), /component "Shop front" as shop_front\nrectangle "API" as api\nshop_front --> \[Data\]\nshop_front --> api/)
    for (const nothing of ['', ' > ', ';;', ': x']) assert.equal(quick(nothing), '@startuml\n@enduml')
    assert.match(quick('A"b\\n!include x > C'), /^rectangle "A'b/m)
    assert.throws(() => quick(Array(99).fill('x').join(',')), /60 names/)
})

test('beautify cleans a diagram once, and keeps what was chosen', { skip }, () => {
    const all = (text, more) => assist.beautify(text, catalog, { type: 'DESCRIPTION', resolve, ...more })
    const text = '@startuml\nrectangle "Shop (React)" as s #ffcdd2\n[Redis cache] -left-> s\ns --> [Mongo]\n@enduml'
    const { text: after, done } = all(text, { fileName: '/a/order-flow.puml' })
    assert.deepEqual(done, ['manual placement removed', '3 icons or shapes', 'modern style', 'right-angle lines', 'title'])
    assert.match(after, /!pragma layout elk[\s\S]*title Order flow[\s\S]*rectangle "<\$react[^"]*" as s #ffcdd2\ndatabase "<\$redis[^"]*Redis cache" as redis_cache\nredis_cache --> s\n/)
    assert.deepEqual(all(after, { fileName: 'order-flow.puml' }).done, [])
    assert.deepEqual(['diagram.puml', 'untitled-1', 'x/new 2.puml', 'a_b.puml'].map(assist.titleFrom), ['', '', '', 'A b'])
    // A theme, a direction and the colour of a group are choices too
    const chosen = '@startuml\n!theme plain\nleft to right direction\ntitle T\npackage P #red {\n  node A\n}\nA --> B\nA --> C\n@enduml'
    assert.equal(all(chosen).text, chosen)
    // Colours too, and nothing is said about icons that were there
    assert.deepEqual(all('@startuml\n!include <logos/redis>\nskinparam rectangleBackgroundColor #FFEEDD\ntitle T\ndatabase "<$redis,color=#C6302B>\\nX" as x\n@enduml').done, [])
    const c4 = all('@startuml\n!include <C4/C4_Container>\nContainer(a, "A", "Kafka")\nContainer_Ext(b, "B", "MySQL")\n@enduml')
    assert.match(c4.text, /ContainerQueue\(a, "A", \$techn="Kafka", \$sprite="kafka-icon"\)\nContainerDb_Ext\(b,[\s\S]*\nSHOW_LEGEND\(\)\n@enduml$/)
})

test('a large diagram becomes one for each group, with what it is linked to', { skip }, () => {
    const text = '@startuml big\ntitle Shop\npackage "Front" as f {\n  node A\n  node B\n}\npackage "Back" as b {\n  node C\n  node D\n}\nnode E\nA --> C\nC --> D\nE --> D\n@enduml'
    assert.deepEqual(assist.split(text, catalog), [
        '@startuml\ntitle Shop - Front\npackage "Front" as f {\n  node A\n  node B\n}\npackage "Back" as b {\n  node C\n}\nA --> C\n@enduml',
        '@startuml\ntitle Shop - Back\npackage "Front" as f {\n  node A\n}\npackage "Back" as b {\n  node C\n  node D\n}\nnode E\nA --> C\nC --> D\nE --> D\n@enduml'])
})

test('the look of a company replaces the others, and goes away whole', () => {
    const text = '@startuml\nnode A\n@enduml', brand = { color: '#0F766E', font: 'Georgia', logo: 'data:image/png;base64,iVBORw0KGgo=' }, dressed = core.setBrand(text, brand)
    assert.match(dressed, /FontName Georgia\n[\s\S]*LineColor #0F766E[\s\S]*left header <img:data:image\/png;base64,iVBORw0KGgo=>/)
    assert.equal(core.setBrand(dressed, brand), dressed)
    assert.equal(core.setBrand(dressed, null), text)
    assert.equal(core.setBrand(core.toggleStyle(text), brand), dressed)
    assert.equal(core.toggleStyle(dressed), core.toggleStyle(text))
    assert.equal(core.setTheme(dressed, 'plain'), '@startuml\n!theme plain\nnode A\n@enduml')
    // It comes from settings that anyone may have written
    for (const bad of [null, {}, { color: 'red' }, { color: '#fff\n!include x' }, 'x']) assert.equal(core.readBrand(bad), null)
    assert.deepEqual(core.readBrand({ color: '#0F766E', font: 'a\n!include x', logo: 'https://x.test/a.png' }), { color: '#0F766E', font: '', logo: '' })
})

test('a link holds the whole file', async () => {
    const { linkTo, decode } = require('../vscode/render.js'), text = '@startuml\nnode "é <b>" as a\n@enduml\n'.repeat(50)
    const link = await linkTo('https://x.test/#old', text, 'a b.puml'), values = new URLSearchParams(new URL(link).hash.slice(1))
    assert.ok(link.length < 400 && link.startsWith('https://x.test/#d='))
    assert.deepEqual([await decode(values.get('d')), values.get('n')], [text, 'a b.puml'])
    await assert.rejects(decode('<script>'))
    await assert.rejects(decode(values.get('d').slice(0, 40)))
})
