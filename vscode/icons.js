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

module.exports = { PROVIDERS, browse, pictures, labelOf, idOf }
