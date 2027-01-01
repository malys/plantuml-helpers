// What makes a diagram faster to write and nicer to read: icons found from the names, one line of text that becomes shapes
// and arrows, and the clean-up of a whole diagram. Pure text in, pure text out.
'use strict'
const core = require('./core.js')
const edit = require('./edit.js')

/**
 * The products that are recognised, by shape: `name=file#colour`, when the file of the icon has another name. Spaces are written "_".
 * Only names that mean nothing else: "Go" or "Spring" alone could be anything, so they need their usual companions.
 */
const KNOWN = {
    database: `postgresql#336791 postgres=postgresql#336791 postgis=postgresql#336791 mysql=mysql-icon#00618A mariadb=mariadb-icon#1F4E79 mongodb=mongodb-icon#3F9142 mongo=mongodb-icon#3F9142 redis#C6302B valkey=redis#C6302B
        cassandra#1287B1 couchdb=couchdb-icon#E42528 couchbase#EA2328 elasticsearch#00857C opensearch=aws-open-search#005EB8 influxdb=influxdb-icon#22ADF6 neo4j#018BFF sqlite#0F80CC oracle#C74634 oracle_database=oracle#C74634 sql_server=cloudinsight/sqlserver#A91D22
        mssql=cloudinsight/sqlserver#A91D22 memcached#288D85 snowflake=snowflake-icon#29B5E8 dynamodb=aws-dynamodb#4053D6 aurora=aws-aurora#4053D6 rds=aws-rds#4053D6 redshift=aws-redshift#8C4FFF etcd#419EDA supabase=supabase-icon#1F9D68 cockroachdb=* clickhouse=* timescaledb=*
        bigquery=* cosmos_db=* cloud_sql=* spanner=* firestore=*`,
    queue: `kafka=kafka-icon#231F20 rabbitmq=rabbitmq-icon#FF6600 activemq=cloudinsight/activemq#B12F7C nats=nats-icon#27AAE1 sqs=aws-sqs#E7157B sns=aws-sns#E7157B kinesis=aws-kinesis#8C4FFF eventbridge=aws-eventbridge#E7157B pulsar=* pubsub=* pub/sub=* service_bus=* event_hub=*`,
    storage: `s3=aws-s3#3F8624 minio=* blob_storage=* cloud_storage=* glacier=aws-glacier#3F8624`,
    component: `docker=docker-icon#1D63ED kubernetes#326CE5 k8s=kubernetes#326CE5 nginx#009639 traefik=* haproxy=cloudinsight/haproxy#106DA9 apache#D22128 tomcat#B8860B envoy=envoy-icon#AC6199 kong=kong-icon#1456CB istio=* consul#E03875 vault=vault-icon#1F2937
        react#0A7EA4 angular=angular-icon#C3002F vue#2F855A vue.js=vue#2F855A vuejs=vue#2F855A svelte=svelte-icon#FF3E00 next.js=nextjs-icon#111827 nextjs=nextjs-icon#111827 nuxt=nuxt-icon#00A86B node.js=nodejs-icon#3C873A nodejs=nodejs-icon#3C873A nestjs#E0234E fastify=fastify-icon#111827
        python#3776AB django=django-icon#092E20 flask#111827 fastapi=* java#E76F00 spring_boot=spring-icon#5FA134 quarkus=quarkus-icon#4695EB kotlin=kotlin-icon#7F52FF golang=go#007D9C php#6C78AF laravel#FF2D20 symfony#111827 ruby#CC342D rails#CC0000 .net=dotnet#512BD4 dotnet#512BD4 rust#111827
        graphql#E10098 grpc#244C5A keycloak=cloudinsight/keycloak#4D4D4D okta=okta-icon#111827 auth0=auth0-icon#EB5424 entra_id=* cognito=aws-cognito#DD344C
        grafana#F46800 prometheus#E6522C kibana#D6338A logstash#B8860B jaeger#3F7D95 opentelemetry=opentelemetry-icon#425CC7 datadog#632CA6 sentry=sentry-icon#362D59 splunk#111827 zabbix#D40000 loki=*
        jenkins#D24939 gitlab#E24329 github=github-icon#111827 github_actions=github-actions#2088FF argo_cd=argo-icon#EF7B4D argocd=argo-icon#EF7B4D terraform=terraform-icon#5C4EE5 ansible#1A1918 sonarqube#4E9BCD airflow=airflow-icon#017CEE
        wordpress=wordpress-icon#21759B drupal=drupal-icon#0678BE shopify#7AB55C stripe#635BFF paypal#003087 salesforce#00A1E0 slack=slack-icon#4A154B twilio=twilio-icon#F22F46 sendgrid=sendgrid-icon#1A82E2 mailgun=mailgun-icon#C02126 openai=openai-icon#111827
        lambda=aws-lambda#D86613 ec2=aws-ec2#D86613 ecs=aws-ecs#D86613 eks=aws-eks#D86613 fargate=aws-fargate#D86613 cloudfront=aws-cloudfront#8C4FFF route_53=aws-route53#8C4FFF route53=aws-route53#8C4FFF api_gateway=* cloudflare#F38020 firebase#E08A00 supervisord=*`,
}
const plain = (text) => ` ${text.toLowerCase().replace(/<[^>]*>|\\n/g, ' ').replace(/[^\p{L}\p{N}.+/]+/gu, ' ').trim()} `
const PRODUCTS = Object.entries(KNOWN).flatMap(([kind, names]) => names.trim().split(/\s+/).map(entry => {
    const [, name, file = name, color] = entry.match(/^([^=#]+)(?:=([^#]+))?(#\w+)?$/)
    return { name: plain(name), kind, color, key: file === '*' ? undefined : file.includes('/') ? file : `logos/${file}` }
// "Spring Boot" before a shorter name
})).sort((a, b) => b.name.length - a.name.length)
const WORDS = [
    ['actor', /^ (?:the )?(?:end )?(?:users?|customers?|clients?|visitors?|admins?|administrators?|operators?|people|utilisateurs?|clientes?|administrateurs?|internautes?|visiteurs?) $/],
    // At the end, as "Storage API" is an API. French says it first
    ['database', /(?: (?:databases?|sql|cache|data ?warehouse|data ?lake)|db|database) $|^ (?:bdd|cache|base de donn[ée]es) /],
    ['queue', / (?:queues?|topics?|brokers?|event bus|message bus|pub sub) $|^ file d attente /],
    ['storage', / (?:buckets?|storage|file share|nas) $|^ stockage /],
    ['cloud', /^ (?:internet|web site externe|cloud) $/],
]

/** What only talks to the product named before it: "Kafka consumer" is no queue. */
const TALKS = / (?:ui|api|apps?|workers?|jobs?|consumers?|producers?|publishers?|subscribers?|exporters?|importers?|adapters?|connectors?|connect|proxy|managers?|admin|backups?|migrations?|migrator|tools?|monitor|monitoring|dashboard|cli|sdk|driver|operator|sync) /
/** What a name stands for: { kind, key?, color? }, or undefined. `key` is the file of its icon. */
function identify(text) {
    // "bitnami/kafka" is Kafka, and "pub/sub" a name
    const words = plain(text) + plain(text.replace(/\//g, ' ')), all = words + words.replace(/(\p{L})\d[\d.]*(?= )/gu, '$1') // "PostgreSQL16"
    // The first one that is named, the longest when several start there: "MySQL on Docker", "Spring Boot". "Apache Kafka" is Kafka
    let product, at = Infinity
    for (const p of PRODUCTS) {
        const i = all.indexOf(p.name), place = i < 0 ? Infinity : p.name === ' apache ' ? 1e9 : i
        if (place < at) [product, at] = [p, place]
    }
    if (product && product.kind !== 'component' && TALKS.test(words.slice(words.indexOf(product.name) + product.name.length - 1))) return { ...product, kind: 'component' }
    return product ?? WORDS.flatMap(([kind, regex]) => regex.test(plain(text)) ? [{ kind }] : [])[0]
}
/** The icon of a product as the functions of edit.js take it, with its colour unless it is for C4, which draws white icons on blue. */
function iconOf(catalog, found, white) {
    const icon = found?.key && catalog.icons().find(i => i.key === found.key && i.sprite)
    return icon && !white ? { ...icon, sprite: `${icon.sprite},color=${found.color}` } : icon || undefined
}
/** Names under their icon, not on the left of it. */
const centred = (text, before) => /<\$[\w-]+,color=/.test(text) && !/<\$[\w-]+,color=/.test(before) && !/defaultTextAlignment/i.test(text) ? text.slice(0, core.includeOffset(text)) + 'skinparam defaultTextAlignment center\n' + text.slice(core.includeOffset(text)) : text

const C4_KINDS = { actor: 'Person', database: 'ContainerDb', queue: 'ContainerQueue' }
/** Shapes that say nothing by themselves. */
const VAGUE = /^(?:rectangle|component|node|agent|card|artifact|process|hexagon)$/
const WITH_ICON = /^(?:rectangle|component|node|agent|card|artifact|process|hexagon|database|queue|storage|stack|collections|cloud|folder|frame|package)$/
const isC4 = (diagram) => diagram.included.keys.has('C4/C4_Context')

/**
 * Gives the known products of an architecture diagram their icon and their shape: { text, count }. What was chosen by hand stays.
 * `resolve(text, name)` gives { text, alias } for an element that only an arrow names, such as [Redis].
 */
function addIcons(blockText, catalog, { libraries, resolve }) {
    let text = blockText, count = 0
    const start = edit.parse(text, catalog)
    for (const name of edit.implicit(start)) if (edit.bracketKind(start, name) === 'component' && identify(name)?.key) text = resolve(text, name).text
    let diagram = edit.parse(text, catalog) // read again after a change only
    for (const name of [...diagram.elements.keys()]) {
        const element = diagram.elements.get(name), { container, macro, kind, fields, members, line } = element
        if (container || members !== undefined || (macro ? macro.lib !== 'C4' : !WITH_ICON.test(kind)) || /<\$|\$sprite/.test(diagram.lines[line])) continue
        const found = identify(`${fields.label ?? name} ${fields.techn ?? ''}`), icon = iconOf(catalog, found, macro)
        if (!found || found.kind === 'actor') continue
        const shape = macro ? kind.replace(/^(System|Container|Component)(?=_Ext$|$)/, (all) => found.kind === 'database' ? `${all}Db` : found.kind === 'queue' ? `${all}Queue` : all)
            : VAGUE.test(kind) && found.kind !== 'component' ? found.kind : kind
        if (!icon && shape === kind) continue
        let alias
        ;({ text, alias } = edit.named(text, catalog, name))
        const item = () => edit.parse(text, catalog).elements.get(alias)
        if (shape !== kind) text = edit.setKind(text, catalog, item(), shape, libraries)
        if (icon) text = edit.setIcon(text, catalog, item(), icon, libraries)
        diagram = edit.parse(text, catalog)
        count++
    }
    return { text: count ? centred(text, blockText) : blockText, count }
}

// The longest first: "<->" is not "<-" then ">"
const REGEX_LINK = /\s*(<[-=]*>|[-=]+>{1,2}|<{1,2}[-=]+|→|↔|←|>|<)\s*/
const MOST = 60
/**
 * Adds what a short text says: "Web > API > PostgreSQL, Redis : reads". One chain per line, or between semicolons. Names that the
 * diagram has are reused. `resolve(text, name)` gives { text, alias } for an element that only an arrow names. Returns { text, alias }.
 */
function quick(blockText, catalog, typed, { type = 'DESCRIPTION', parent, libraries, resolve }) {
    let text = blockText, first
    const named = (diagram, name) => {
        const simple = (s) => s.replace(edit.REGEX_ICON, '').toLowerCase().replace(/<[^>]*>|\\n|[\s_-]+/g, ' ').trim(), same = (s) => simple(s) === simple(name) // "C#" is not "C"
        return [...diagram.elements.values()].find(e => same(e.alias) || same(e.fields.label ?? ''))?.alias ?? edit.implicit(diagram).find(same)
    }
    const aliasOf = (name) => {
        const diagram = edit.parse(text, catalog), known = named(diagram, name)
        if (known !== undefined) {
            let alias
            ;({ text, alias } = resolve(text, known))
            return alias
        }
        const alias = edit.aliasFor(name, new Set([...diagram.elements.keys(), ...edit.implicit(diagram)])), found = identify(name)
        const shape = type === 'CLASS' ? 'class' : type === 'STATE' ? 'state' : type === 'SEQUENCE' ? (/^(?:actor|database|queue)$/.test(found?.kind) ? found.kind : 'participant')
            : found && found.kind !== 'component' ? found.kind : 'rectangle'
        const c4 = isC4(diagram) && (C4_KINDS[found?.kind] ?? 'Container'), icon = type === 'DESCRIPTION' ? iconOf(catalog, found, c4) : undefined
        text = edit.addElement(text, catalog, { macro: c4 ? catalog.find(c4, diagram.included) : undefined, icon, kind: c4 || undefined, shape, alias, label: name, libraries,
            techn: c4 && found?.key ? name : '', parent: diagram.elements.get(parent)?.container ? parent : undefined })
        return alias
    }
    const c4 = isC4(edit.parse(text, catalog)), both = c4 ? 'BiRel' : type === 'SEQUENCE' ? '<->' : '<-->', one = c4 ? 'Rel' : type === 'SEQUENCE' ? '->' : '-->'
    let names = 0
    for (const sentence of typed.split(/[\n;]+/)) {
        const [, chain, label = ''] = sentence.match(/^(.*?)(?:\s*:\s+(.*?))?\s*$/), parts = chain.split(REGEX_LINK)
        let before = []
        parts.forEach((part, i) => {
            if (i % 2) return
            const here = part.split(',').map(s => s.trim().slice(0, 80)).filter(Boolean)
            if ((names += here.length) > MOST) throw new Error(`no more than ${MOST} names at once`)
            const aliases = here.map(aliasOf), link = parts[i - 1] ?? '', back = /^[<←]/.test(link) && !/[>↔]$/.test(link)
            first ??= aliases[0]
            for (const a of before) for (const b of aliases) {
                const [from, to] = back ? [b, a] : [a, b], words = i === parts.length - 1 ? label : ''
                const known = type !== 'SEQUENCE' && edit.parse(text, catalog).relations.some(r => r.from === from && r.to === to && (!words || r.fields.label === words))
                if (!known) text = edit.addRelation(text, catalog, { from, to, label: words, arrow: /^<.*>$|↔/.test(link) ? both : one })
            }
            // Nothing between two arrows: the chain goes on from the last names
            if (aliases.length) before = aliases
        })
    }
    return { text: centred(text, blockText), alias: first }
}

/** "order-flow.puml" -> "Order flow", or '' for a name that says nothing. */
function titleFrom(fileName) {
    const name = fileName.replace(/^.*[\\/]|\.\w+$/g, '').replace(/[-_.]+/g, ' ').trim()
    return /^(?:diagram|untitled|new|test|sans titre)?[ \d]*$/i.test(name) ? '' : name[0].toUpperCase() + name.slice(1)
}

/** Everything that makes a diagram cleaner, in one go: { text, done: what was changed, in words }. */
function beautify(blockText, catalog, { type, libraries, resolve, brand, fileName = '' }) {
    const done = []
    let text = blockText
    const step = (what, after) => { if (after !== text) { text = after; done.push(what) } }
    const boxes = /^(?:DESCRIPTION|CLASS|STATE)$/.test(type)
    if (boxes) step('manual placement removed', core.cleanLayout(text))
    if (type === 'DESCRIPTION') {
        const { text: after, count } = addIcons(text, catalog, { libraries, resolve })
        step(`${count} ${count === 1 ? 'icon or shape' : 'icons or shapes'}`, after)
    }
    if (brand) step('your colours', core.setBrand(text, brand))
    else if (!core.themeOf(text) && !core.hasBrand(text) && !text.includes(core.STYLE) && !/^[ \t]*(?:<style>|skinparam\b[^\n]*(?:color|\{))/im.test(text)) step('modern style', core.toggleStyle(text))
    const diagram = edit.parse(text, catalog)
    // ELK ignores the direction, and the colours of groups
    if (boxes && diagram.relations.length > 1 && !edit.isAcross(text) && !core.usesElk(text) && ![...diagram.elements.values()].some(e => e.container && edit.colorOf(diagram, e))) step('right-angle lines', core.toggleElk(text))
    if (!core.titleOf(text) && titleFrom(fileName)) step('title', core.setTitle(text, titleFrom(fileName)))
    if (isC4(diagram) && type === 'DESCRIPTION' && !/^[ \t]*(?:SHOW_\w*LEGEND|LAYOUT_WITH_LEGEND|legend)\b/m.test(text)) step('legend', text.replace(/\n([ \t]*@end\w+[^\n]*\s*)$/, '\nSHOW_LEGEND()\n$1'))
    return { text, done }
}

/** The groups that deserve a diagram of their own, by alias. */
const groupsOf = ({ elements }) => [...elements.values()].filter(e => e.container && !e.parent && [...elements.values()].filter(x => !x.container && x.line > e.line && x.end < e.end).length > 1).map(e => e.alias)
/** One more diagram for each group: what it has, and what it is linked to. Returns their texts. */
function split(blockText, catalog) {
    const diagram = edit.parse(blockText, catalog), { lines, elements, relations } = diagram, all = [...elements.values()]
    return groupsOf(diagram).map(alias => {
        const group = elements.get(alias), inside = (line) => line >= group.line && line <= group.end
        const mine = new Set(all.filter(e => inside(e.line)).map(e => e.alias)), links = relations.filter(r => mine.has(r.from) || mine.has(r.to))
        const kept = new Set([...mine, ...links.flatMap(r => [r.from, r.to])]), gone = new Set(relations.filter(r => !links.includes(r)).map(r => r.line))
        for (const e of all) {
            if (kept.has(e.alias)) continue
            // A group around something that stays keeps its name and its braces
            if (all.some(x => kept.has(x.alias) && x.line > e.line && x.end <= e.end)) continue
            for (let i = e.line; i <= e.end; i++) gone.add(i)
        }
        const name = (group.fields.label ?? alias).replace(/<[^>]*>|\\n/g, ' ').trim(), title = core.titleOf(blockText)
        const text = lines.filter((_, i) => !gone.has(i)).join('\n').replace(/^([ \t]*@start\w+)[^\n]*/, '$1')
        return core.setTitle(text, title ? `${title} - ${name}` : name)
    })
}

module.exports = { identify, iconOf, addIcons, quick, beautify, titleFrom, groupsOf, split }
