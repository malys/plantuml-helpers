// Draws who can do what in a Keycloak realm, from the JSON files that Keycloak exports and imports: users, groups, roles,
// and the roles they contain. Only names are read: passwords and secrets of these files never get in a diagram.
'use strict'
const { STYLE, toggleElk } = require('./core.js')

// What Keycloak creates by itself in every realm
const BUILTIN_CLIENTS = /^(account|account-console|admin-cli|broker|realm-management|security-admin-console)$/
const BUILTIN_ROLES = /^(offline_access|uma_authorization)$/

const list = (value) => Array.isArray(value) ? value : []
const everyoneOf = (realm) => realm.defaultRole?.name ?? `default-roles-${realm.realm.toLowerCase()}`

/**
 * Reads the files of one or several realms, or throws: a realm, a list of realms, a partial import (without the name of its realm),
 * and the users that Keycloak puts in files of their own. `files`: [{ name, text }]
 */
function parseRealms(files) {
    const realms = new Map()
    for (const { name = 'realm', text } of files) {
        let content
        try { content = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { throw new Error('this file is not JSON.') }
        for (const part of Array.isArray(content) ? content : [content]) {
            const isPart = part && typeof part === 'object' && ['roles', 'groups', 'users', 'clients'].some(k => part[k] && typeof part[k] === 'object')
            const realm = typeof part?.realm === 'string' ? part.realm : isPart ? name.replace(/^.*[\\/]|\.\w+$/g, '') : undefined
            if (!realm) throw new Error('this file is not the export or the import of a Keycloak realm.')
            const known = realms.get(realm) ?? {}
            realms.set(realm, { ...part, ...known, realm, users: [...list(known.users), ...list(part.users), ...list(part.federatedUsers)],
                groups: [...list(known.groups), ...list(part.groups)], roles: known.roles ?? part.roles })
        }
    }
    if (!realms.size) throw new Error('this file is not the export or the import of a Keycloak realm.')
    return [...realms.values()].map(realm => {
        const roles = declared(realm)
        if (!roles.realm.length && !Object.keys(roles.client).length) throw new Error(`"${realm.realm}" has no roles. Export again with "Include groups and roles" and "Include clients".`)
        return { ...realm, roles }
    })
}
const parseRealm = (text) => parseRealms([{ text }])[0]

/** The roles of a realm, with those that an import file gives without declaring them. */
function declared(realm) {
    const roles = { realm: [...list(realm.roles?.realm)], client: Object.fromEntries(Object.entries(realm.roles?.client ?? {}).map(([client, all]) => [client, [...list(all)]])) }
    const add = (all, name) => { if (!all.some(r => r.name === name)) all.push({ name }) }
    const given = (realmRoles, clientRoles) => {
        list(realmRoles).forEach(name => add(roles.realm, name))
        for (const [client, names] of Object.entries(clientRoles ?? {})) list(names).forEach(name => add(roles.client[client] ??= [], name))
    }
    const visit = (groups) => list(groups).forEach(g => { given(g.realmRoles, g.clientRoles); visit(g.subGroups) })
    visit(realm.groups)
    list(realm.users).forEach(u => given(u.realmRoles, u.clientRoles))
    for (const { composites } of [...roles.realm, ...Object.values(roles.client).flat()]) given(composites?.realm, composites?.client)
    return roles
}

/** Clients that define roles, without those of Keycloak: in "master", each realm has a client named "<realm>-realm". */
const clientsOf = ({ realm, roles }) => Object.keys(roles.client ?? {}).filter(c => roles.client[c].length
    && !BUILTIN_CLIENTS.test(c) && !(realm === 'master' && c.endsWith('-realm'))).sort()

/** Text of a label: no line break, no quote, and none of the marks PlantUML would interpret. */
const escape = (text) => text.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/[\\%$<|]/g, c => `<U+00${c.charCodeAt(0).toString(16).toUpperCase()}>`).replace(/([*_/~-])(?=\1)/g, '~$1')
/** The first names of a long list, on several lines. */
const few = (names, most) => [...names.slice(0, names.length > most + 1 ? most : names.length).map(escape), ...(names.length > most + 1 ? [`<i>+${names.length - most} more</i>`] : [])].join('\\n')

/**
 * What the diagrams show:
 * - roles: key -> { client, name }, `client` being '' for the roles of the realm
 * - who: key -> { kind, names, path, parent, groups }. Users with the same groups and the same roles are one persona.
 * - links: [{ from, to }], from who or what has a role to what it gets
 */
function read(realm, clients) {
    const id = (client, name) => JSON.stringify([client, name])
    const everyone = everyoneOf(realm)
    const roles = new Map(), links = new Map(), who = new Map()
    const link = (from, to) => links.set(JSON.stringify([from, to]), { from, to })
    const targets = (realmRoles, clientRoles) => [...new Set([...list(realmRoles).map(r => id('', r)),
        ...Object.entries(clientRoles ?? {}).flatMap(([client, names]) => list(names).map(r => id(client, r)))])].filter(r => roles.has(r))

    const shown = [...realm.roles.realm.filter(r => r.name !== everyone && !BUILTIN_ROLES.test(r.name)).map(role => ({ client: '', role })),
        ...clients.flatMap(client => (realm.roles.client[client] ?? []).map(role => ({ client, role })))]
    for (const { client, role } of shown) roles.set(id(client, role.name), { client, name: role.name })
    for (const { client, role } of shown) targets(role.composites?.realm, role.composites?.client).forEach(to => link(id(client, role.name), to))

    // A subgroup has the roles of its parents, so it only links to the nearest one that is drawn
    const groupKey = (path) => JSON.stringify({ group: path })
    const visit = (groups, path, parent) => list(groups).forEach(group => {
        const names = [...path, group.name], key = groupKey(names), own = targets(group.realmRoles, group.clientRoles)
        const drawn = own.length || parent
        if (drawn) who.set(key, { kind: 'group', names: [group.name], path: names, parent })
        if (parent) link(key, parent)
        own.forEach(to => link(key, to))
        visit(group.subGroups, names, drawn ? key : undefined)
    })
    visit(realm.groups, [])
    // "/Support/Lead", where a name with a slash has "~/"
    const groupsOf = (paths) => list(paths).map(p => groupKey(p.replace(/^\//, '').split(/(?<!~)\//).map(s => s.replace(/~\//g, '/')))).filter(key => who.has(key)).sort()

    // What every user gets: a role in recent versions, a list of names before Keycloak 13
    const shared = realm.roles.realm.find(r => r.name === everyone)?.composites
    const forAll = [...targets(shared?.realm ?? realm.defaultRoles, shared?.client), ...groupsOf(realm.defaultGroups)]
    if (forAll.length) who.set('every user', { kind: 'all', names: ['Every user'], path: ['Every user'] })
    forAll.forEach(to => link('every user', to))

    for (const user of list(realm.users)) {
        const own = targets(user.realmRoles, user.clientRoles).sort(), groups = groupsOf(user.groups), name = user.serviceAccountClientId ?? user.username
        if (user.enabled === false || !name || !(own.length || groups.length)) continue
        const kind = user.serviceAccountClientId ? 'service' : 'user', key = JSON.stringify({ [kind]: [own, groups] })
        if (!who.has(key)) who.set(key, { kind, names: [], path: [], groups })
        who.get(key).names.push(name)
        for (const to of [...own, ...groups]) link(key, to)
    }
    return { roles, who, links: [...links.values()] }
}

const fileName = (realm, view) => `${realm.realm.replace(/[^\w-]+/g, '-')}-${view}`
const notShown = (realm, clients) => {
    const hidden = clientsOf(realm).filter(c => !clients.includes(c))
    return hidden.length ? [`' Clients not shown: ${hidden.join(', ').replace(/\s+/g, ' ')}`] : []
}
/** Roles of one client with the same links share a box: hundreds of roles stay readable. */
function boxesOf({ roles, links }) {
    const boxes = new Map(), boxOf = new Map()
    for (const [key, { client, name }] of roles) {
        const from = links.filter(l => l.to === key).map(l => l.from).sort(), to = links.filter(l => l.from === key).map(l => l.to).sort()
        const same = JSON.stringify([client, from, to])
        if (!boxes.has(same)) boxes.set(same, { alias: `role${boxes.size + 1}`, client, names: [], alone: !from.length && !to.length })
        boxes.get(same).names.push(name)
        boxOf.set(key, boxes.get(same).alias)
    }
    return { boxes: [...boxes.values()], boxOf }
}

/** The general view, with the roles of the realm and of the chosen clients. */
function drawRealm(realm, clients = clientsOf(realm)) {
    const { roles, who, links } = read(realm, clients), { boxes, boxOf } = boxesOf({ roles, links })
    const people = [...who]
    people.forEach(([key], i) => boxOf.set(key, `group${i + 1}`))
    const frame = (client, title) => {
        const mine = boxes.filter(b => b.client === client)
        return mine.length ? [`rectangle "${title}" {`, ...mine.map(b =>
            `\trectangle "${[...(b.alone ? ['<i>no group</i>'] : []), ...b.names.sort().map(escape)].join('\\n')}" as ${b.alias}`), '}'] : []
    }
    const meaning = ({ from, to }) => roles.has(from) ? ' : includes' : who.get(from).kind === 'group' && who.has(to) ? ' : inherits' : ''
    return [
        `@startuml ${fileName(realm, 'roles')}`, STYLE, '',
        `title Roles of the realm ${escape(realm.realm)}`, ...notShown(realm, clients), '',
        ...people.map(([key, p]) => `${{ user: 'person', service: 'component' }[p.kind] ?? 'actor'} "${p.path.length ? escape(p.path.join(' / ')) : few(p.names, 5)}" as ${boxOf.get(key)}`), '',
        ...frame('', 'Realm roles'), ...clients.flatMap(c => frame(c, `Client ${escape(c)}`)), '',
        ...new Set(links.map(l => `${boxOf.get(l.from)} --> ${boxOf.get(l.to)}${meaning(l)}`)),
        '@enduml', '',
    ].join('\n')
}

// One colour for each group at the top, or persona without a group: [line, background]
const COLORS = [['#2563EB', '#DBEAFE'], ['#C2410C', '#FFEDD5'], ['#15803D', '#DCFCE7'], ['#7E22CE', '#F3E8FF'], ['#BE185D', '#FCE7F3'], ['#0F766E', '#CCFBF1'], ['#A16207', '#FEF9C3'], ['#475569', '#E2E8F0']]
const ICONS = { all: 'actor', user: 'person', service: 'component' }

/** Who gets what: groups are boxes inside each other, as their rights are, with their members, and arrows of their colour go to the roles. */
function drawMap(realm, clients = clientsOf(realm)) {
    const { roles, who, links } = read(realm, clients), { boxes, boxOf } = boxesOf({ roles, links })
    const all = [...who], aliasOf = new Map(all.map(([key], i) => [key, `who${i + 1}`])), homes = new Map(), colors = new Map()
    // A member of several groups is drawn in the first one
    for (const [key, p] of all) homes.set(key, p.kind === 'group' ? p.parent : p.groups?.[0])
    const rootOf = (key) => homes.get(key) ? rootOf(homes.get(key)) : key
    for (const [key] of all) if (!homes.get(key)) colors.set(key, COLORS[colors.size % COLORS.length])
    const drawn = ([key, p], depth) => {
        const tab = '\t'.repeat(depth), [line, back] = colors.get(rootOf(key)), inside = all.filter(([other]) => homes.get(other) === key)
        const label = p.kind === 'group' ? `<b>${escape((p.parent ? p.names : p.path).join(' / '))}</b>` : few(p.names, 5)
        return [`${tab}${p.kind === 'group' ? 'rectangle' : ICONS[p.kind]} "${label}" as ${aliasOf.get(key)} ${p.kind === 'group' ? back : '#FFFFFF'};line:${line.slice(1)}${inside.length ? ' {' : ''}`,
            ...inside.flatMap(other => drawn(other, depth + 1)), ...(inside.length ? [`${tab}}`] : [])]
    }
    const frame = (client, title) => {
        const mine = boxes.filter(b => b.client === client && !b.alone)
        return mine.length ? [`rectangle "${title}" {`, ...mine.map(b => `\trectangle "${b.names.sort().map(escape).join('\\n')}" as ${b.alias}`), '}'] : []
    }
    const arrows = links.flatMap(({ from, to }) => {
        if (roles.has(from)) return [`${boxOf.get(from)} -[#64748B,dashed]-> ${boxOf.get(to)} : includes`]
        if (homes.get(from) === to) return [] // being inside says it
        return [`${aliasOf.get(from)} -[${colors.get(rootOf(from))[0]},${roles.has(to) ? 'thickness=2' : 'dashed'}]-> ${boxOf.get(to) ?? aliasOf.get(to)}${roles.has(to) ? '' : ' : member'}`]
    })
    return [
        `@startuml ${fileName(realm, 'access-map')}`, STYLE, 'left to right direction', '',
        `title Who gets what in the realm ${escape(realm.realm)}`, ...notShown(realm, clients), 'caption What is inside a group has all the rights of this group', '',
        ...all.filter(([key]) => !homes.get(key)).flatMap(entry => drawn(entry, 0)), '',
        ...frame('', 'Realm roles'), ...clients.flatMap(c => frame(c, `Client ${escape(c)}`)), '',
        ...new Set(arrows), '@enduml', '',
    ].join('\n')
}

/** The rights of each one, as a table for each client: given, or inherited from a group or from a role that includes others. */
function drawMatrix(realm, clients = clientsOf(realm)) {
    const { roles, who, links } = read(realm, clients), next = new Map(), most = 10
    for (const { from, to } of links) next.set(from, [...next.get(from) ?? [], to])
    const reached = (key, seen = new Set()) => { for (const to of next.get(key) ?? []) if (!seen.has(to)) { seen.add(to); reached(to, seen) } return seen }
    const order = ['all', 'group', 'user', 'service'], depth = (key) => who.get(key).parent ? depth(who.get(key).parent) + 1 : 0
    const rows = [...who].map(([key, p]) => ({ kind: p.kind, direct: new Set(next.get(key)), rights: reached(key),
        label: p.kind === 'group' ? `${'<U+00A0>'.repeat(4 * depth(key))}<b>${escape((p.parent ? p.names : p.path).join(' / '))}</b>` : `${p.kind === 'service' ? '<i>service</i> ' : ''}${few(p.names, 5)}` }))
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    const cell = (row, role) => row.direct.has(role) ? '<#2563EB> <color:#FFFFFF>●</color> ' : row.rights.has(role) ? '<#DBEAFE> <color:#1E3A8A>○</color> ' : ' '
    const table = (client, title) => {
        // The roles that everybody has in the same way share a column
        const columns = new Map(), nobody = []
        for (const [key, role] of roles) {
            if (role.client !== client) continue
            const cells = rows.map(row => cell(row, key))
            if (cells.every(c => c === ' ')) nobody.push(role.name)
            else columns.set(cells.join('|'), [...columns.get(cells.join('|')) ?? [], { ...role, cells }])
        }
        const lines = [], all = [...columns.values()]
        for (let at = 0; at < all.length; at += most) {
            const part = all.slice(at, at + most)
            lines.push(`|= |${part.map(same => `= ${same.map(r => escape(r.name)).sort().join('\\n')} |`).join('')}`,
                ...rows.flatMap((row, i) => part.some(([{ cells }]) => cells[i] !== ' ') ? [`| ${row.label} |${part.map(([{ cells }]) => `${cells[i]}|`).join('')}`] : []), ' ')
        }
        if (nobody.length) {
            lines.push('<i>Roles that nobody has here:</i>')
            for (nobody.sort(); nobody.length;) lines.push(nobody.splice(0, most).map(escape).join(', '))
            lines.push(' ')
        }
        return lines.length ? [`<size:16><b>${title}</b></size>`, ...lines] : []
    }
    return [
        `@startuml ${fileName(realm, 'access-matrix')}`, '',
        `title Access matrix of the realm ${escape(realm.realm)}`, ...notShown(realm, clients), '',
        'label matrix [', '<color:#2563EB>●</color> given directly   <color:#1E3A8A>○</color> inherited from a group, or from a role that includes it',
        ...(who.has('every user') ? ['The others also have the rights of <b>Every user</b>'] : []), ' ',
        ...table('', 'Realm roles'), ...clients.flatMap(c => table(c, `Client ${escape(c)}`)),
        ']', '@enduml', '',
    ].join('\n')
}

/** The clients to choose from, when there are several. */
const choicesOf = (realms) => realms.flatMap(realm => clientsOf(realm).map(client => ({ realm: realm.realm, client, label: realms.length > 1 ? `${realm.realm} / ${client}` : client })))
/** The text of a file with three views of every realm, for the chosen clients. */
const drawRealms = (realms, chosen = choicesOf(realms), elk = false) => realms.flatMap(realm => {
    const clients = chosen.filter(c => c.realm === realm.realm).map(c => c.client), general = drawRealm(realm, clients)
    // Not the map: with ELK, groups lose their colours
    return [elk ? toggleElk(general) : general, drawMap(realm, clients), drawMatrix(realm, clients)]
}).join('\n')

module.exports = { choicesOf, drawRealms, parseRealms, parseRealm, clientsOf, drawRealm, drawMap, drawMatrix }
