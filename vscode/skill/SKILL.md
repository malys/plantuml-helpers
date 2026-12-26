---
name: plantuml-diagrams
description: Create or edit PlantUML diagrams (.puml) of any type - C4, cloud architecture (AWS, Azure, Google Cloud, Kubernetes), sequence, class, state, activity, component, use case, database, Gantt, mind map, authentication flows, roles and permissions, AI agents - with a clean layout and real icons. Use when the user asks for a diagram, an architecture schema, a C4 view, a data model, or icons in a diagram.
---

# PlantUML diagrams

`cli.js`, in the same folder as this file, knows every macro and icon of the PlantUML standard library. Call it with its absolute path: `node <folder of this file>/cli.js`.

## Editing an image

A PNG drawn by PlantUML contains its code: `cli.js source image.png` prints it. Use it when the user gives an image of a diagram, for example from a wiki, instead of redrawing it.

## Steps

1. **Understand.** When the diagram describes an existing system, read the code and its configuration first. Draw what is there, and do not invent components.
2. **Start from a template.** `cli.js template` lists them, `cli.js template c4-container` prints one.
   - Software: C4. `c4-context` for the big picture, `c4-container` for applications and databases, `c4-component` for the inside of one application.
   - Behaviour: `sequence` for calls over time, `state` for the life of an object, `activity` for a process, `usecase` for what users can do.
   - Security: `auth-roles` for personas, roles and permissions (beyond ten roles, prefer a table), `auth-sequence` for a login.
   - AI agents: `ai-agents` for the parts of the system, `ai-agent-activity` for the loop of one agent. Show whose identity an agent acts with, and where a human approves.
   - Structure: `class`, `component`, `er` for a database. Planning and ideas: `gantt`, `mindmap`.
   - Infrastructure: `cloud-aws`, `cloud-azure`, `cloud-gcp`, `cloud-k8s`, or `c4-deployment`.
3. **Look up every icon.** `cli.js icons "load balancer" --lib awslib14`. Never write an icon, macro or include name from memory: most guesses do not exist. Copy the `!include` lines and the call it prints. `cli.js macro Rel` gives the parameters of a macro.
4. **Write the `.puml`** where the project keeps its diagrams, else in `docs/diagrams/`.
5. **Check.** `cli.js check file.puml`, and fix everything it reports.
6. **Look at the result.** `cli.js render file.puml` writes a PNG: open it, and follow "Layout" below when lines cross or text is cut. Delete the PNG afterwards unless the user wants it.

When no PlantUML is available, tell the user that the syntax was not checked. Never send a diagram to a public server without their agreement.

## Icons

- In a cloud diagram, use the macro: `EC2(web, "Web server", "t3.small")`.
- In a C4 diagram, keep the C4 element and add the icon: `Container(api, "API", "Node.js", "Business logic", $sprite="nodejs")`.
- Brands and technologies (Docker, Kafka, PostgreSQL...) are in `logos` and `tupadr3`; generic pictograms in `material7` and `bootstrap`.
- Do not mix several versions of a library, such as `awslib14` and `awslib20`.

## Layout

Applies to diagrams made of boxes and links: C4, cloud, class, state, component, use case, database.

- Let the engine place the elements. Write plain `-->` and `Rel(...)`: no `-R->`, `Rel_R`, `Lay_R`, `[hidden]` links, `nodesep` or `together` at first. They usually make the result worse.
- Add `!pragma layout elk` right after `@startuml`: straight lines that avoid the boxes. If `check` says that this PlantUML cannot use ELK, remove the line and use `left to right direction` when the diagram gets too tall.
- With ELK, directions are ignored and groups lose their own colour.
- Still confusing? Split the diagram before adding hints.

## Quality

- One diagram, one question, one level of detail. Split above about 15 elements.
- Give a title, and a legend in C4 (`SHOW_LEGEND()`).
- Label each relation with a verb, and the protocol when known: `Rel(web, api, "Calls", "HTTPS/JSON")`.
- Every container and component has a technology.
- Group with boundaries (`System_Boundary`, `VPCGroup`...).
- Keep the `<style>` block of the templates, the same in every diagram.
- Short lowercase aliases, stable over time, so that Git diffs stay readable.
