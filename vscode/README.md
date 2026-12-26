# PlantUML Helpers - C4 & Cloud Architecture

Write good-looking architecture diagrams as code, fast. Everything stays plain `.puml`: no lock-in, and Git diffs you can read.

## Start in seconds

Run **PlantUML Helpers: New Architecture Diagram** from the command palette and pick a template, or type its prefix in a `.puml` file:

| Prefix | Diagram |
|---|---|
| `c4-context`, `c4-container`, `c4-component` | C4 levels 1 to 3 |
| `c4-deployment`, `c4-dynamic`, `c4-sequence` | C4 supporting diagrams |
| `c4-aws` | C4 containers with AWS icons |
| `cloud-aws`, `cloud-azure`, `cloud-gcp`, `cloud-k8s` | Cloud architecture |

The examples of the PlantUML guide are available too: type `puml`, `pgan`, `pmin`...

## Write

* **Macros with automatic include**: accept `ContainerDb` or `EC2`, and the `!include` lines it needs are added for you.
* **Signature help and hover** on C4 and cloud macros, with named arguments (`$tags`, `$sprite`, `$link`...).
* **Include and theme completion** for the whole PlantUML standard library: `!include <`, `!theme `.

## Keep the quality

Problems appear as you type, with quick fixes for the ones that can be repaired:

* a macro used without its `!include` (quick fix);
* a relation to an alias that does not exist, or an alias declared twice;
* a C4 diagram without legend or title (quick fix), or a container without technology.

## Preview and export

The [PlantUML](https://marketplace.visualstudio.com/items?itemName=jebbs.plantuml) extension is installed along with this one: `Alt+D` opens the live preview. It needs Java, or a PlantUML server.

To avoid sending your diagrams to a public server, render with a local one:

```bash
docker run -d -p 127.0.0.1:8080:8080 plantuml/plantuml-server:jetty
```

```json
"plantuml.render": "PlantUMLServer",
"plantuml.server": "http://localhost:8080"
```

## Settings

* `plantumlHelpers.libraries`: libraries whose macros are always suggested. Default: `C4`, `awslib14`, `azure`, `gcp1`, `k8s`. Recent PlantUML versions also ship `awslib20` and `gcp2026`. A library already included in the diagram always wins.
* `plantumlHelpers.lint`: set to `false` to turn the checks off.
