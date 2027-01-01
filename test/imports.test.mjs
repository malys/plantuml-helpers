// Diagrams of docker-compose, Kubernetes, SQL and OpenAPI files.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url), yaml = require('yaml')
const core = require('../vscode/core.js'), { drawFiles, isKeycloak, readSql, targetsIn } = require('../vscode/imports.js')
const data = new URL('../vscode/data/catalog.json', import.meta.url), skip = !fs.existsSync(data) && 'run the build first'
const catalog = skip ? undefined : new core.Catalog(JSON.parse(fs.readFileSync(data, 'utf8')))
const fixture = (name) => ({ name, text: fs.readFileSync(new URL(`fixtures/imports/${name}`, import.meta.url), 'utf8') })
const draw = (...files) => drawFiles(files, { yaml, catalog })
const has = (text, ...parts) => parts.forEach(part => assert.ok(text.includes(part), `${part}\n\n${text}`))

test('docker-compose: services, networks, ports, and who calls whom', { skip }, () => {
    const { text, name } = draw(fixture('docker-compose.yml'))
    assert.equal(name, 'docker-compose.puml')
    has(text, 'title web shop', 'frame "network front" {', 'frame "networks back, front" {', 'outside --> proxy : port 80, 8443', 'proxy --> web\n', 'web --> api : port 8080', 'api --> db : port 5432', 'api --> kafka : port 9092',
        'api --> cache\n', 'api --> auth\n', 'worker --> mongo\n', 'database "<$postgresql', 'volume pgdata', 'built from ./api')
    assert.doesNotMatch(text, /S3cr3t|restart/)
    assert.equal(text.match(/api --> db/g).length, 1)
    // A second file completes the first
    has(draw(fixture('docker-compose.yml'), { name: 'docker-compose.override.yml', text: 'services: { api: { ports: ["9000:8080"] } }' }).text, 'outside --> api : port 9000', 'api --> db')
})

test('Kubernetes: from the ingress to the volumes, across namespaces', { skip }, () => {
    const { text } = draw(fixture('kubernetes.yaml')), [service, deployment] = ['Service', 'Deployment'].map(kind => (name) => `${name}_${kind}`.toLowerCase())
    has(text, 'frame "namespace data" {', 'outside --> shop_ingress : shop.example.com', `shop_ingress --> ${service('api')} : /api`, `${service('web')} --> ${deployment('web')}`, 'Deployment × 3',
        `${deployment('api')} --> ${service('postgres')} : port 5432`, `${deployment('api')} ..> apisecret_secret`, 'postgres_statefulset ..> pgdata_persistentvolumeclaim', 'Autoscaler: api, api × 2 to 6', 'ServiceAccount: deployer')
    assert.doesNotMatch(text, /S3cr3t/)
})

test('only the names of the other services are taken from the variables', () => {
    const known = (name) => ['db', 'api', 'auth'].includes(name) ? name : undefined, of = (key, value) => [...targetsIn([[key, value]], known)]
    assert.deepEqual(of('DATABASE_URL', 'postgres://api:auth@db:5432/api'), [['db', '5432']])
    assert.deepEqual(of('X', 'http://api.shop.svc:80/auth'), [['api', '80']])
    assert.deepEqual(of('AUTH_HOST', 'auth'), [['auth', undefined]])
    assert.deepEqual(of('SERVERS', 'db:1111,api:2222'), [['db', '1111'], ['api', '2222']])
    for (const [key, value] of [['NAME', 'db'], ['PATH', '/srv/api'], ['TEXT', 'the db of api'], ['NUMBER', 5], ['NONE', null]]) assert.deepEqual(of(key, value), [], key)
})

test('SQL: tables, keys and links of several dialects', () => {
    const tables = readSql(fixture('shop.sql').text), table = (name) => tables.find(t => t.name === name)
    assert.deepEqual(tables.map(t => [t.name, t.columns.length, t.links.map(l => l.to.name)]), [['customers', 4, []], ['orders', 4, ['coupons', 'customers']], ['order_lines', 3, ['orders', 'products']], ['products', 2, []], ['coupons', 2, []], ['invoices', 2, ['orders']]])
    assert.deepEqual(table('customers').columns.map(c => [c.name, c.type, c.required]), [['id', 'bigserial', true], ['email', 'varchar(255)', true], ['name', 'text', false], ['created_at', 'timestamp with time zone', true]])
    assert.ok(table('products').columns[0].primary)
    const { text } = draw(fixture('shop.sql'))
    has(text, 'customers ||--o{ orders : customer_id', 'coupons |o--o{ orders : coupon_id', 'orders ||--o| invoices : order_id', '* order_id : bigint <<PK>> <<FK>>')
    // MySQL comments, brackets of SQL Server, schemas
    const other = draw({ name: 'x.sql', text: "CREATE TABLE [dbo].[A b] ([id] INT NOT NULL PRIMARY KEY, # note, here\n[n] NVARCHAR(MAX) /* ( */ DEFAULT ')');\ncreate table hr.c (a int references dbo.\"A b\"(id));" }).text
    has(other, 'package "dbo" {', 'entity "A b" as a_b {', '* id : int <<PK>>', ' n : nvarchar(max)', 'a_b |o--o{ c : a')
    // Words of SQL as names of columns, and a table in a comment
    assert.deepEqual(readSql("/* CREATE TABLE old (id int); */ CREATE TABLE s (key text primary key, index varchar(9), period int, KEY k (period), INDEX (index), unique (period));").map(t => [t.name, t.columns.map(c => c.name + (c.unique ? '!' : ''))]), [['s', ['key!', 'index', 'period!']]])
    const many = draw({ name: 'x.sql', text: Array.from({ length: 21 }, (_, i) => `CREATE TABLE t${i} (id int);`).join('\n') }).text
    assert.equal(core.blocks(many).length, 2)
    // A long dump does not block the page
    const start = Date.now()
    readSql(`CREATE TABLE a (id int);\n${"INSERT INTO a VALUES ('ALTER TABLE', '(((', 1);\n".repeat(50000)}CREATE TABLE b (id int`)
    assert.ok(Date.now() - start < 3000)
})

test('OpenAPI: the endpoints by tag, then the data', { skip }, () => {
    const { text } = draw(fixture('openapi.yaml'))
    assert.equal(core.blocks(text).length, 2)
    has(text, '<b>GET</b></color> /pets  ', '<s>/pets/{id}</s>', 'access: token (http, bearer)', 'rectangle "<b>login</b>', 'animal <|-- pet', 'order --> "*" pet : pets', 'pet --> status : status', 'enum "Status" as status {', '{field} * id : integer (int64)')
    const swagger = { swagger: '2.0', info: { title: 'Old "one"' }, host: 'x.test', basePath: '/v2', paths: { '/a': { get: {}, parameters: [] } }, definitions: { Node: { properties: { next: { $ref: '#/definitions/Node' } } } } }
    has(draw({ name: 'a.json', text: JSON.stringify(swagger) }).text, "title Old 'one' - endpoints", 'x.test/v2', 'node --> node : next')
})

test('files that are something else are refused with a reason', { skip }, () => {
    const fails = (name, text, why) => assert.throws(() => draw({ name, text }), why)
    fails('a.yaml', 'a: b', /neither docker-compose/)
    fails('a.yaml', '', /neither/)
    fails('a.yaml', 'a: [', /cannot be read/)
    fails('a.yaml', 'a: {{ .Values.x }}\n{{- if x }}\nb: 1\n{{ end }}', /helm template/)
    fails('a.sql', 'SELECT 1', /CREATE TABLE/)
    assert.throws(() => draw(fixture('shop.sql'), { name: 'dir/b.yml', text: 'x: 1' }), /^Error: b\.yml: /)
    fails('a.yaml', 'kind: Pod\napiVersion: v1\nmetadata: { name: a }\nspec:\n  x: {{ .Values.x }}', /helm template/)
    // The templates of other programs are texts like others
    has(draw({ name: 'a.yaml', text: 'apiVersion: v1\nkind: ConfigMap\nmetadata: { name: alerts }\ndata:\n  t: |\n    {{ range .Alerts }}\n    {{ end }}\n' }).text, 'alerts')
    // No line of a file becomes a line of PlantUML
    const nasty = ['!include /etc/passwd', '}', '@enduml', "'x", "/' x", ' !include y']
    for (const text of [draw({ name: 'a.json', text: JSON.stringify({ openapi: '3', components: { schemas: { E: { enum: nasty } } } }) }).text,
        draw({ name: 'a.sql', text: `CREATE TABLE t (id int primary key, ${nasty.map(n => `"${n}" int`)});` }).text,
        draw({ name: 'a.yml', text: nasty.map(n => JSON.stringify({ apiVersion: 'v1', kind: n, metadata: { name: 'legend' } })).join('\n---\n') }).text]) {
        assert.doesNotMatch(text, /^\s*(?:!include \/|!include y|'|\/')/m)
        assert.equal(text.match(/^\s*@enduml/gm).length, 1)
    }
    // No password of an address, and a service may have the name of the cloud
    const git = draw({ name: 'a.yml', text: 'services: { outside: { build: "https://me:S3cr3t@git.test/x.git", ports: ["80:80"] }, b: { build: { context: "https://S3cr3t@git.test/y" } } }' }).text
    assert.doesNotMatch(git, /S3cr3t/)
    has(git, 'cloud "Outside" as outside', 'as outside2', 'outside --> outside2')
    // Any text of a file stays a text
    const text = draw({ name: 'a.yml', text: 'services: { "x\\"\\n!include y": { image: "<$a>\\n@enduml" }, constructor: { image: 7 }, empty: }' }).text
    assert.equal(core.blocks(text).length, 1)
    assert.doesNotMatch(text, /^\s*!include y|^@enduml[\s\S]*@enduml/m)
    assert.deepEqual([isKeycloak([{ name: 'a.json', text: '{"realm":"x"}' }]), isKeycloak([{ name: 'a.json', text: '{"openapi":"3"}' }]), isKeycloak([{ name: 'a.yml', text: '' }])], [true, false, false])
})

test('PlantUML for Java also draws these diagrams', { skip }, () => {
    const assist = require('../vscode/assist.js')
    const line = assist.quick(core.setBrand('@startuml\n@enduml', { color: '#0F766E', font: 'Georgia', logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC' }), catalog,
        'Customer > React > Spring Boot > PostgreSQL, Redis, Kafka : uses', { resolve: (text, alias) => ({ text, alias }) }).text
    // The build checks this file with plantuml.jar
    const all = [...['docker-compose.yml', 'kubernetes.yaml', 'shop.sql', 'openapi.yaml'].map(f => draw(fixture(f)).text), `${line}\n`].join('\n'), file = new URL('fixtures/imports.puml', import.meta.url)
    if (process.env.UPDATE_FIXTURES) fs.writeFileSync(file, all)
    assert.equal(fs.readFileSync(file, 'utf8'), all, 'UPDATE_FIXTURES=1 writes it again')
})
