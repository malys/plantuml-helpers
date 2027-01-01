// The icons the visual editor offers: by cloud, then by category, with the picture PlantUML draws.
'use strict'
const core = require('./core.js')

/** `name:Label` when the official name is not the one people use. */
const PROVIDERS = [
    { lib: 'awslib14', title: 'AWS', popular: `EC2 Lambda ElasticContainerService:ECS ElasticKubernetesService:EKS Fargate SimpleStorageService:S3 RDS Aurora DynamoDB:DynamoDB ElastiCache:ElastiCache
        APIGateway:API_Gateway CloudFront:CloudFront Route53:Route_53 ElasticLoadBalancing:Load_balancer SimpleQueueService:SQS SimpleNotificationService:SNS EventBridge:EventBridge StepFunctions Cognito IdentityandAccessManagement:IAM
        SecretsManager KeyManagementService:KMS CloudWatch:CloudWatch Kinesis SageMaker:SageMaker Redshift WAF ElasticContainerRegistry:ECR`,
    groups: 'AWSCloudGroup:AWS_Cloud RegionGroup:Region VPCGroup:VPC AvailabilityZoneGroup:Availability_Zone PublicSubnetGroup:Public_subnet PrivateSubnetGroup:Private_subnet SecurityGroupGroup:Security_group AutoScalingGroupGroup:Auto_Scaling AWSAccountGroup:AWS_account CorporateDataCenterGroup:Data_center' },
    { lib: 'azure', title: 'Azure', popular: `AzureVirtualMachine AzureFunction:Functions AzureAppService AzureContainerService:AKS AzureContainerApp AzureContainerInstance AzureContainerRegistry AzureStorage AzureBlobStorage AzureSqlDatabase:SQL_Database
        AzureCosmosDb:Cosmos_DB AzureRedisCache AzureDatabaseForPostgreSQL:PostgreSQL AzureAPIManagement:API_Management AzureFrontDoorService:Front_Door AzureLoadBalancer AzureApplicationGateway AzureVirtualNetwork AzureServiceBus AzureEventHub AzureEventGrid AzureLogicApps
        AzureActiveDirectory:Entra_ID AzureKeyVault AzureMonitor AzureApplicationInsights AzureCognitiveServices:AI_Services AzureDataFactory`,
    shapes: 'Subscription Resource_group Region Virtual_network Subnet' },
    { lib: 'gcp1', title: 'Google Cloud', popular: `Compute_Engine Cloud_Run Cloud_Functions Kubernetes_Engine:GKE App_Engine Cloud_Storage Cloud_SQL Cloud_Spanner:Spanner Cloud_Bigtable:Bigtable Cloud_Firestore:Firestore Cloud_Memorystore:Memorystore BigQuery:BigQuery
        Cloud_PubSub:Pub/Sub Cloud_Dataflow:Dataflow Cloud_Load_Balancing:Load_balancing Cloud_CDN Cloud_DNS Virtual_Private_Cloud:VPC Cloud_Endpoints Cloud_IAM:IAM Cloud_Armor Key_Management_Service:KMS Container_Registry Cloud_Build`,
    shapes: 'Project Region Zone VPC_network Subnet' },
    { lib: 'k8s', title: 'Kubernetes', popular: `KubernetesPod KubernetesDeploy:Deployment KubernetesSts:StatefulSet KubernetesDs:DaemonSet KubernetesJob KubernetesCronjob:CronJob KubernetesSvc:Service KubernetesIng:Ingress KubernetesCm:ConfigMap KubernetesSecret
        KubernetesPvc:Volume_claim KubernetesPv:Volume KubernetesHpa:Autoscaler KubernetesNetpol:Network_policy KubernetesSa:Service_account KubernetesRole KubernetesRb:Role_binding KubernetesNode KubernetesApi:API_server KubernetesEtcd:etcd`,
    groups: 'Cluster_Boundary:Cluster Namespace_Boundary:Namespace' },
    { lib: 'logos', title: 'Logos', popular: `docker-icon:Docker kubernetes:Kubernetes react:React angular-icon:Angular vue:Vue nodejs-icon:Node.js python:Python java:Java go:Go spring-icon:Spring postgresql:PostgreSQL mysql:MySQL mongodb-icon:MongoDB redis:Redis kafka-icon:Kafka
        rabbitmq-icon:RabbitMQ elasticsearch:Elasticsearch nginx:NGINX graphql:GraphQL github-icon:GitHub gitlab:GitLab jenkins:Jenkins terraform-icon:Terraform grafana:Grafana prometheus:Prometheus` },
]
/** Their macros give the icons the colours of the cloud. */
const COLOURED = new Set(['awslib14', 'azure', 'gcp1', 'k8s'])
const names = (list = '') => list.split(/\s+/).filter(Boolean).map(s => { const [name, label] = s.split(':'); return { name, label: label?.replace(/_/g, ' ') } })
const labels = new Map(PROVIDERS.flatMap(p => [...names(p.popular), ...names(p.groups)].filter(n => n.label).map(n => [`${p.lib} ${n.name}`, n.label])))
/** AzureKeyVault -> Key Vault, docker-icon -> docker */
const labelOf = ({ lib, name }) => labels.get(`${lib} ${name}`) ?? (name.replace(lib === 'azure' ? /^Azure(?=.)/ : lib === 'k8s' ? /^Kubernetes(?=.)/ : /^$/, '')
    .replace(/-icon$/, '').replace(/[-_]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').trim() || name)

const categoryOf = (icon) => icon.key.split('/').slice(1, -1)[0] ?? ''
const idOf = (icon) => `${icon.key} ${icon.name}`
const category = (name) => name.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')

/** One tab of the palette: { categories, icons, groups }. Without a category, the services people use most. */
function browse(catalog, lib, wanted) {
    const provider = PROVIDERS.find(p => p.lib === lib), all = catalog.icons().filter(i => i.lib === lib)
    const byName = new Map(all.map(i => [i.name, i]).reverse())
    const folders = [...new Set(all.map(categoryOf))].filter(c => c && !/^(?:Groups|GroupIcons|OSS)$/.test(c)).sort()
    const group = ({ name }) => {
        const macro = (catalog.byName.get(name) ?? []).find(m => m.lib === lib)
        return macro && (byName.get(name) ?? { name, lib, key: macro.key, macro, words: [] })
    }
    return {
        categories: folders.map(id => ({ id, title: category(id) })),
        icons: wanted === 'all' ? all.filter(i => !core.isContainer(i.macro ?? i)) : wanted ? all.filter(i => categoryOf(i) === wanted) : names(provider?.popular).map(n => byName.get(n.name)).filter(Boolean),
        groups: wanted ? [] : names(provider?.groups).map(group).filter(Boolean),
        shapes: wanted ? [] : names(provider?.shapes).map(n => n.name.replace(/_/g, ' ')),
    }
}

/** The pictures of some icons, drawn by PlantUML in one image: Map id -> data: address. */
async function pictures(catalog, icons, render) {
    const found = new Map(), drawable = icons.filter(i => i.sprite)
    if (!drawable.length) return found
    const none = catalog.included('')
    const includes = [...new Set(drawable.flatMap(i => catalog.missing(i.key, none)))]
    const svg = await render(['@startuml', ...includes.map(k => `!include <${k}>`), ...drawable.map((i, n) => i.macro && COLOURED.has(i.lib) ? `${i.macro.name}(i${n}, "", "")` : `rectangle "<$${i.sprite}>" as i${n}`), '@enduml'].join('\n'))
    if (!svg) {
        // One icon this PlantUML does not know must not hide the others
        if (drawable.length === 1) return found
        const half = drawable.length >> 1
        for (const part of [drawable.slice(0, half), drawable.slice(half)]) for (const [id, p] of await pictures(catalog, part, render)) found.set(id, p)
        return found
    }
    for (const part of svg.split(/(?=<g class="entity")/).slice(1)) {
        const n = part.match(/data-qualified-name="i(\d+)"/)?.[1], picture = part.match(/<image[^>]*?href="(data:image\/(?:png|svg\+xml);base64,[\w+/=]+)"/)?.[1]
        if (n && picture) found.set(idOf(drawable[n]), picture)
    }
    return found
}

/** Icons of Iconify, a free service with more than 200 000 of them. Only the searched words are sent there. */
const ONLINE = { lib: 'iconify', title: 'Online' }
/** The same, in its sets of logos only: among all the icons, "outline" gives hundreds that are not the application. */
const APPS = { lib: 'apps', title: 'Apps', sets: 'selfhst,thesvg-color,logos,devicon,skill-icons', popular: `home-assistant jellyfin immich nextcloud paperless-ngx bitwarden traefik portainer proxmox gitea forgejo plex sonarr radarr pi-hole adguard-home
    authentik authelia thesvg-color:uptime-kuma n8n node-red outline bookstack thesvg-color:silverbullet obsidian joplin mealie homepage nginx-proxy-manager material-icon-theme:caddy tailscale syncthing navidrome audiobookshelf frigate mosquitto esphome coolicons:ollama open-webui minio
    mattermost rocket-chat unraid truenas-scale opnsense pfsense influxdb prometheus` }
const ICONIFY = 'https://api.iconify.design'
/** What PlantUML draws: the others, such as gradients and masks, give a wrong picture. */
const DRAWN = /^(?:\s*<\/?(?:g|path|circle|ellipse|rect|line|polyline|polygon)(?:\s+[\w:-]+="[^"<>]*")*\s*\/?>)+\s*$/
/** The same outline without what PlantUML does not draw but that can be written otherwise: one colour for a gradient, a copy for <use>. */
function flatten(body) {
    if (body.length > 20000) return body
    if (TURNED.test(body)) body = body.replace(/ d="([^"]*)"/g, (_, d) => ` d="${curved(d)}"`)
    const kept = new Map([...body.matchAll(/<(path|circle|ellipse|rect|polygon) ([^<>]*?)\bid="([^"]+)"([^<>]*)\/>/g)].map(([, tag, before, id, after]) => [id, `<${tag} ${before}${after.trimStart()}/>`]))
    const stops = new Map(), heirs = []
    for (const [, attributes, , inside = ''] of body.matchAll(/<(?:linear|radial)Gradient\b([^<>]*?)(\/>|>([\s\S]*?)<\/(?:linear|radial)Gradient>)/g)) {
        const id = attributes.match(/\bid="([^"]+)"/)?.[1], from = attributes.match(/\bhref="#([^"]+)"/)?.[1]
        // What fades to nothing has no colour of its own
        const colors = /stop-opacity/.test(inside) ? [] : [...inside.matchAll(/<stop\b[^<>]*?\bstop-color="([^"]+)"/g)].map(m => m[1])
        if (colors.length) stops.set(id, mean(colors))
        else if (from && !inside) heirs.push([id, from])
    }
    for (const [id, from] of heirs) if (stops.has(from)) stops.set(id, stops.get(from))
    return body
        .replace(/<(linear|radial)Gradient\b[^<>]*?(?:\/>|>[\s\S]*?<\/\1Gradient>)/g, '')
        .replace(/<defs>[\s\S]*?<\/defs>/g, (defs) => /<(?:clipPath|mask|filter|pattern|symbol)\b/.test(defs) ? defs : '')
        .replace(/<use\b([^<>]*?) (?:xlink:)?href="#([^"]+)"([^<>]*)\/>/g, (all, before, id, after) => kept.has(id) && !/\s[xy]="/.test(before + after) ? `<g${before}${after.trimEnd()}>${kept.get(id)}</g>` : all)
        .replace(/="url\(#([^)"]+)\)"/g, (all, id) => stops.has(id) ? `="${stops.get(id)}"` : all)
}
const TURNED = /\b(?:rotate|matrix|skew[XY])\(/
/** The seven numbers of an arc. The two in the middle have one digit, and nothing has to follow them. */
const ARC = (number => new RegExp([number, number, number, '([01])', '([01])', number, number].join('[\\s,]*'), 'gi'))('([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?)')
/** The relative arcs of an outline as curves: PlantUML loses the radius of an arc that is turned. */
function curved(d) {
    return d.replace(/a([^a-df-z]*)/gi, (all, numbers) => {
        const values = [...numbers.matchAll(ARC)]
        return all[0] === 'A' || !values.length ? all : values.map(([, ...v]) => arc(...v.map(Number))).join('')
    })
}
/** One arc from 0,0 to x,y as curves of a quarter turn at most: see "Elliptical arc implementation notes" of SVG. */
function arc(rx, ry, angle, large, sweep, x, y) {
    rx = Math.abs(rx), ry = Math.abs(ry)
    if (!rx || !ry || (!x && !y)) return `l${x} ${y}`
    const turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn), px = -(cos * x + sin * y) / 2, py = (sin * x - cos * y) / 2
    const grow = Math.max(1, Math.hypot(px / rx, py / ry))
    rx *= grow, ry *= grow
    const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 / ((rx * py) ** 2 + (ry * px) ** 2) - 1)), qx = k * rx * py / ry, qy = -k * ry * px / rx
    const from = Math.atan2((py - qy) / ry, (px - qx) / rx), to = Math.atan2((-py - qy) / ry, (-px - qx) / rx)
    const sweeps = sweep ? (to - from + 4 * Math.PI) % (2 * Math.PI) : -((from - to + 4 * Math.PI) % (2 * Math.PI)), count = Math.ceil(Math.abs(sweeps) / (Math.PI / 2) - 1e-6), step = sweeps / count, h = 4 / 3 * Math.tan(step / 4)
    const at = (u, v) => [cos * rx * u - sin * ry * v, sin * rx * u + cos * ry * v], round = (n) => Math.round(n * 1000) / 1000
    return Array.from({ length: count }, (_, i) => {
        const a = from + i * step, b = a + step, start = at(Math.cos(a), Math.sin(a))
        return 'c' + [at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), at(Math.cos(b), Math.sin(b))].map(p => `${round(p[0] - start[0])} ${round(p[1] - start[1])}`).join(' ')
    }).join('')
}
/** The colour between several, or the middle one when they have names. */
function mean(colors) {
    const all = colors.map(c => c.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1]).map(c => c?.length === 3 ? c.replace(/./g, '$&$&') : c)
    if (all.includes(undefined)) return colors[colors.length >> 1]
    return `#${[0, 2, 4].map(i => Math.round(all.reduce((sum, c) => sum + parseInt(c.slice(i, i + 2), 16), 0) / all.length).toString(16).padStart(2, '0')).join('')}`
}
/** Without words, the applications people use most. */
async function searchOnline(query, get = fetch, { sets: only, popular = '' } = ONLINE) {
    const ask = async (path) => {
        const response = await get(`${ICONIFY}/${path}`, { signal: AbortSignal.timeout(10000) })
        if (!response.ok) throw new Error(`it answered ${response.status}`)
        return response.json()
    }
    const { icons = [], collections = {} } = query ? await ask(`search?query=${encodeURIComponent(query)}&limit=64${only ? `&prefixes=${only}` : ''}`)
        : { icons: popular.split(/\s+/).map(name => name.includes(':') ? name : `selfhst:${name}`), collections: { selfhst: { name: 'selfh.st/icons', license: { title: 'CC BY 4.0' } }, 'thesvg-color': { name: 'theSVG Color', license: { title: 'MIT' } } } }
    const wanted = icons.map(i => i.split(':')).filter(parts => parts.length === 2 && parts.every(p => /^[a-z\d]+(?:-[a-z\d]+)*$/.test(p)))
    const sets = new Map()
    await Promise.all([...new Set(wanted.map(([set]) => set))].map(async (set) => {
        // One set that does not answer must not hide the others
        try { sets.set(set, await ask(`${set}.json?icons=${wanted.filter(w => w[0] === set).map(w => w[1]).join(',')}`)) } catch { /* its icons are not offered */ }
    }))
    if (!query && !sets.size) throw new Error('no answer')
    return wanted.flatMap(([set, name]) => {
        const found = sets.get(set), icon = found?.icons?.[name]
        const body = flatten(String(icon?.body ?? '').replace(/\s+/g, ' ')).replace(/"currentColor"/gi, `"${INK}"`), width = icon?.width ?? found?.width ?? 16, height = icon?.height ?? found?.height ?? 16
        // The JavaScript PlantUML, in Chrome, fails on an outline of more than 2000 letters
        if (body.length > 10000 || /<[^>]{1800}/.test(body) || !DRAWN.test(body) || body.includes('url(') || (TURNED.test(body) && /\bd="[^"]*A/.test(body)) || !(width > 0 && height > 0)) return []
        // PlantUML takes the size of the viewBox: here the same for every icon
        const scale = SIZE / Math.max(width, height), round = (n) => Math.round(n * 1000) / 1000
        const svg = `viewBox="0 0 ${SIZE} ${SIZE}"><g transform="translate(${round((SIZE - width * scale) / 2)} ${round((SIZE - height * scale) / 2)}) scale(${round(scale)})">${body}</g></svg>`
        const sprite = `${set}_${name}`.replace(/-/g, '_'), { name: title = set, license } = collections[set] ?? {}
        return [{ lib: ONLINE.lib, key: `${ONLINE.lib}/${set}`, name, sprite, definition: `sprite ${sprite} <svg ${svg}`, origin: [title, license?.title].filter(Boolean).join(', '),
            picture: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${svg}`)}` }]
    })
}
const SIZE = 48
/** For the icons without a colour, which PlantUML draws in white: seen on a light box and on a dark one. */
const INK = '#64748B'

module.exports = { PROVIDERS, ONLINE, APPS, browse, pictures, searchOnline, labelOf, idOf }
