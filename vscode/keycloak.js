// Draws who can do what in a Keycloak realm, from its JSON export: groups, roles, and the roles they contain.
'use strict'
const { STYLE } = require('./core.js')

// What Keycloak creates by itself in every realm
const BUILTIN_CLIENTS = /^(account|account-console|admin-cli|broker|realm-management|security-admin-console)$/
const BUILTIN_ROLES = /^(offline_access|uma_authorization)$/

/** Reads an export, or throws. */
function parseRealm(json) {
    let realm
    try { realm = JSON.parse(json.replace(/^\uFEFF/, '')) } catch { throw new Error('this file is not JSON.') }
    if (typeof realm?.realm !== 'string') throw new Error('this file is not the export of a Keycloak realm.')
    if (!realm.roles) throw new Error('this export has no roles. Export again with "Include groups and roles" and "Include clients".')
    return realm
}

/** Clients that define roles, without those of Keycloak: in "master", each realm has a client named "<realm>-realm". */
const clientsOf = ({ realm, roles }) => Object.keys(roles.client ?? {}).filter(c => roles.client[c].length
    && !BUILTIN_CLIENTS.test(c) && !(realm === 'master' && c.endsWith('-realm'))).sort()

/** Text of a label: no line break, no quote, and none of the marks PlantUML would interpret. */
const escape = (text) => text.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/[\\%$<]/g, c => `<U+00${c.charCodeAt(0).toString(16).toUpperCase()}>`).replace(/([*_/~-])(?=\1)/g, '~$1')

/** The diagram, with the roles of the realm and of the chosen clients. */
function drawRealm(realm, clients = clientsOf(realm)) {
    const id = (client, name) => JSON.stringify([client, name])
    const everyone = realm.defaultRole?.name ?? `default-roles-${realm.realm.toLowerCase()}`
    const roles = new Map(), links = new Map(), personas = []
    const link = (from, to) => links.set(JSON.stringify([from, to]), { from, to })
    const targets = (realmRoles, clientRoles) => [...(realmRoles ?? []).map(r => id('', r)),
        ...Object.entries(clientRoles ?? {}).flatMap(([client, names]) => names.map(r => id(client, r)))].filter(r => roles.has(r))

    const shown = [...(realm.roles.realm ?? []).filter(r => r.name !== everyone && !BUILTIN_ROLES.test(r.name)).map(role => ({ client: '', role })),
        ...clients.flatMap(client => realm.roles.client[client].map(role => ({ client, role })))]
    for (const { client, role } of shown) roles.set(id(client, role.name), { client, name: role.name })
    for (const { client, role } of shown) targets(role.composites?.realm, role.composites?.client).forEach(to => link(id(client, role.name), to))

    // What every user gets: a role in recent versions, a list of names before Keycloak 13
    const shared = (realm.roles.realm ?? []).find(r => r.name === everyone)?.composites
    const forAll = targets(shared?.realm ?? realm.defaultRoles, shared?.client)
    if (forAll.length) personas.push({ key: 'every user', label: 'Every user' })
    forAll.forEach(to => link('every user', to))

    // A subgroup has the roles of its parents, so it only links to the nearest one that is drawn
    const visit = (groups, path, parent) => groups?.forEach(group => {
        const label = [...path, group.name], key = JSON.stringify({ group: label }), own = targets(group.realmRoles, group.clientRoles)
        const drawn = own.length || parent
        if (drawn) personas.push({ key, label: label.join(' / ') })
        if (parent) link(key, parent)
        own.forEach(to => link(key, to))
        visit(group.subGroups, label, drawn ? key : undefined)
    })
    visit(realm.groups, [])

    // Roles of one client with the same links share a box: hundreds of roles stay readable
    const all = [...links.values()], boxes = new Map(), boxOf = new Map()
    for (const [key, { client, name }] of roles) {
        const from = all.filter(l => l.to === key).map(l => l.from).sort(), to = all.filter(l => l.from === key).map(l => l.to).sort()
        const same = JSON.stringify([client, from, to])
        if (!boxes.has(same)) boxes.set(same, { alias: `role${boxes.size + 1}`, client, names: [], alone: !from.length && !to.length })
        boxes.get(same).names.push(name)
        boxOf.set(key, boxes.get(same).alias)
    }
    personas.forEach((p, i) => boxOf.set(p.key, `group${i + 1}`))

    const frame = (client, title) => {
        const mine = [...boxes.values()].filter(b => b.client === client)
        return mine.length ? [`rectangle "${title}" {`, ...mine.map(b =>
            `\trectangle "${[...(b.alone ? ['<i>no group</i>'] : []), ...b.names.sort().map(escape)].join('\\n')}" as ${b.alias}`), '}'] : []
    }
    const hidden = clientsOf(realm).filter(c => !clients.includes(c))
    return [
        `@startuml ${realm.realm.replace(/[^\w-]+/g, '-')}-roles`, STYLE, '',
        `title Roles of the realm ${escape(realm.realm)}`,
        ...(hidden.length ? [`' Clients not shown: ${hidden.join(', ').replace(/\s+/g, ' ')}`] : []), '',
        ...personas.map(p => `actor "${escape(p.label)}" as ${boxOf.get(p.key)}`), '',
        ...frame('', 'Realm roles'), ...clients.flatMap(c => frame(c, `Client ${escape(c)}`)), '',
        ...new Set(all.map(({ from, to }) => `${boxOf.get(from)} --> ${boxOf.get(to)}${from.startsWith('{') && to.startsWith('{') ? ' : inherits' : from.startsWith('[') ? ' : includes' : ''}`)),
        '@enduml', '',
    ].join('\n')
}

module.exports = { parseRealm, clientsOf, drawRealm }
