---
name: plantuml-diagrams
description: Create or edit PlantUML diagrams (.puml), C4 models and cloud architecture diagrams (AWS, Azure, Google Cloud, Kubernetes) with real icons from the PlantUML standard library. Use when the user asks for a diagram, an architecture schema, a C4 view, or icons in a diagram.
---

# PlantUML diagrams

`cli.js`, in the same folder as this file, knows every macro and icon of the PlantUML standard library. Call it with its absolute path: `node <folder of this file>/cli.js`.

## Steps

1. **Understand.** When the diagram describes an existing system, read the code and its configuration first. Draw what is there, and do not invent components.
2. **Start from a template.** `cli.js template` lists them, `cli.js template c4-container` prints one.
   - Software: C4. `c4-context` for the big picture, `c4-container` for applications and databases, `c4-component` for the inside of one application.
   - Infrastructure: `cloud-aws`, `cloud-azure`, `cloud-gcp`, `cloud-k8s`, or `c4-deployment`.
3. **Look up every icon.** `cli.js icons "load balancer" --lib awslib14`. Never write an icon, macro or include name from memory: most guesses do not exist. Copy the `!include` lines and the call it prints. `cli.js macro Rel` gives the parameters of a macro.
4. **Write the `.puml`** where the project keeps its diagrams, else in `docs/diagrams/`.
5. **Check.** `cli.js check file.puml`, and fix everything it reports.
6. **Look at the result.** `cli.js render file.puml` writes a PNG: open it, and improve the layout when lines cross or text is cut. Delete the PNG afterwards unless the user wants it.

When no PlantUML is available, tell the user that the syntax was not checked. Never send a diagram to a public server without their agreement.

## Icons

- In a cloud diagram, use the macro: `EC2(web, "Web server", "t3.small")`.
- In a C4 diagram, keep the C4 element and add the icon: `Container(api, "API", "Node.js", "Business logic", $sprite="nodejs")`.
- Brands and technologies (Docker, Kafka, PostgreSQL...) are in `logos` and `tupadr3`; generic pictograms in `material7` and `bootstrap`.
- Do not mix several versions of a library, such as `awslib14` and `awslib20`.

## Quality

- One diagram, one question, one level of detail. Split above about 15 elements.
- Give a title, and a legend in C4 (`SHOW_LEGEND()`).
- Label each relation with a verb, and the protocol when known: `Rel(web, api, "Calls", "HTTPS/JSON")`.
- Every container and component has a technology.
- Group with boundaries (`System_Boundary`, `VPCGroup`...). Guide the layout with `Rel_D`, `Rel_R` or `left to right direction`, not with fixed positions.
- Short lowercase aliases, stable over time, so that Git diffs stay readable.
