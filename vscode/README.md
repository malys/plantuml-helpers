# PlantUML Helpers - C4, Cloud, UML & Icons

Write good-looking diagrams as code, fast. Everything stays plain `.puml`: no lock-in, and Git diffs you can read.

## Start in seconds

Run **PlantUML Helpers: New Diagram** from the command palette and pick a template, or type its prefix in a `.puml` file:

| Prefix | Diagram |
|---|---|
| `c4-context`, `c4-container`, `c4-component` | C4 levels 1 to 3 |
| `c4-deployment`, `c4-dynamic`, `c4-sequence` | C4 supporting diagrams |
| `c4-aws` | C4 containers with AWS icons |
| `cloud-aws`, `cloud-azure`, `cloud-gcp`, `cloud-k8s` | Cloud architecture |
| `sequence`, `activity`, `state`, `usecase` | Behaviour |
| `class`, `component`, `er` | Structure and data |
| `auth-roles`, `auth-sequence` | Personas, roles and permissions; login with OpenID Connect |
| `ai-agents`, `ai-agent-activity` | AI agents and their tools; loop of an agent with human approval |
| `gantt`, `mindmap` | Planning and ideas |

All of them share one modern style. The examples of the PlantUML guide are available too: type `puml`, `pgan`, `pmin`...

### From the files of a project

**New Diagram from Files** reads what you already have, one or several files at once:

* **docker-compose**: the services by network, the open ports, and who calls whom, from `depends_on`, `links` and the addresses in the variables;
* **Kubernetes** manifests: ingresses, services, workloads, volumes, config maps and secrets (their names only), by namespace. Render Helm charts first, with `helm template`;
* **SQL**: the tables, columns and keys of `CREATE TABLE` and `ALTER TABLE`, with crow's feet;
* **OpenAPI** or Swagger: the endpoints by tag, then the data.

The values of variables, passwords and secrets never get in the diagram. JSON files of Keycloak work here too.

### From a Keycloak realm

**New Diagram from Keycloak** draws who can do what, from the most general view to the details. They are diagrams of one file: choose one in the list of the visual editor.

* **global**: the whole realm on one page. Each group at the top is a box with its subgroups and users, each client a box with its roles, and arrows tell who uses what. Groups, users and clients without rights are there too;
* **overview**: one table with the groups, the clients, and how many roles each group has in each client. The darker, the more roles;
* **client-...**, one for each client: who has each role, with ● when it is given directly and ○ when it is inherited, and the roles that nobody has;
* **roles**: all the groups and roles, and the roles that these include.

In the other views, users who only have the rights of their groups are counted in these groups. Disabled users are left out.

It reads the JSON files that Keycloak exports or imports, one or several at once: a realm, a list of realms, a partial import, and the `-users-` files of a full export. The *Partial export* of the console, with "Include groups and roles" and "Include clients", has no users. Nothing connects to your server, and passwords and secrets never get in a diagram.

You choose the clients to show; the clients and roles Keycloak creates by itself are left out. Users with the same rights of their own are one persona, and roles with the same links share one box. Permissions of the Authorization Services are not drawn. After a change in Keycloak, export again and make a new diagram.

## Get a clean layout

Three commands, also in the right-click menu:

* **Switch Layout Engine (ELK / Graphviz)**: ELK draws straight lines that go around the boxes. It works with C4, cloud, class, state, component, use case and database diagrams. New diagrams use it as soon as your PlantUML supports it.
* **Clean Up Layout**: removes the manual placement (`-R->`, `Rel_R`, `Lay_R`, hidden links, `nodesep`), which often makes a diagram worse than no hint at all.
* **Add or Remove Modern Style**: the style of the templates, for your existing diagrams.

ELK needs a recent PlantUML and Java 17 or later; the PlantUML bundled with the preview extension is too old. **Install Recent PlantUML** downloads the official one and sets up the preview. With ELK, `left to right direction` is ignored, and groups lose their own colours and dashed borders.

## Fast and good-looking

The second bar of the visual editor:

* **Quick line**: write `Web > API > PostgreSQL, Redis : reads` and press `Enter`. `>` draws an arrow, `<>` both ways, a comma gives several, the text after `:` goes on the arrow, `;` starts another line. Known names get their icon and shape, and names that are already in the diagram are used again. With a group selected, the new shapes go in it. It works for architecture, C4, sequence, class and state diagrams.
* **Icons** gives the known products of the whole diagram their icon and shape.
* **Beautify** does it all in one go: manual placement removed, right-angle lines, modern style, icons, title, and a legend for C4. You see before and after, and nothing changes until *Apply*. Your colours, theme and direction stay.
* **Tips** tells what makes the diagram hard to read, with a button for each: too many shapes, arrows without text, too many colours, elements linked to nothing, no title.
* **Style > My style**: your colour, font and logo, for the diagrams of this file and all the new ones. It is written in the file, so that everybody sees the same. To share it with a team, put `plantumlHelpers.brand` in the settings of the workspace.
* **Show links** (`F`): click an element, and everything that is not linked to it fades.
* **Present**: the diagrams of the file one after the other, with the arrow keys. In the browser it takes the whole screen; in VS Code it fills the panel. The buttons at the bottom right do the same. `Esc` comes back.

## Share on a wiki

* **Export as PNG for a Wiki** (right-click in the diagram) writes an image to attach to your page. PlantUML keeps the code of the diagram inside it.
* **Open the Code of a PNG** (right-click on a `.png` in the explorer, or from the command palette) gives that code back, ready to edit.

Download the original image from the wiki: a screenshot, a thumbnail or a converted image has lost the code. Whoever can download the image can read the code, comments included. Files added with a local `!include` are not opened with it: the command tells you which ones the diagram needs.

### Link and image

* **Copy image**, in the visual editor, puts the diagram in the clipboard.
* **Copy Link to the Web Editor** makes an address that opens the file in the browser, without an account. The link holds the whole text and nothing is stored on a server, but whoever has the link can read it. Some mail and chat programs cut very long links.

### Outline

With an [Outline](https://www.getoutline.com) wiki, version 1.7 or later, no file goes through your hands:

* **Open a Diagram from Outline**: paste the link of a document and choose the diagram. Its code opens, ready to edit.
* **Send to Outline** (right-click in the diagram) draws the image and replaces the one in the document. For a new diagram, choose the document; the image is added at the end. The next times, it goes straight to the same place.

The first time, you are asked for an API key, created in the settings of Outline and kept in the keychain of your system. If the environment variable `OUTLINE_API_KEY` exists, it is used instead, once you have agreed to send it to that server; VS Code must be started with it. To give it only the rights it needs, use these scopes: `/api/documents.info /api/documents.update /api/attachments.create /api/attachments.redirect`.

If someone replaced the image in the meantime, nothing is overwritten: you choose what to do. The rest of the document is not touched, except that a comment placed on the image, or in the same paragraph, can be detached from it. Diagrams made with draw.io are never changed.

## Edit visually

**PlantUML Helpers: Open Visual Editor** (icon at the top right of a `.puml` file) shows the diagram as PlantUML really draws it, and you edit on it. It is the same editor as [in the browser](https://malys.github.io/plantuml-helpers/), and it draws by itself, ELK included: no Java, no server.


* **Several diagrams** in one file: choose one in the list, or place the cursor in its text. *Add diagram* adds one at the end.
* **Style > Theme**: gives the diagram one of the themes of PlantUML.
* **Outline**: *Open from Outline* and *Send to Outline* are in the toolbar.
* **Start** from a gallery: an empty file shows the templates for C4, clouds, UML, security, AI, projects and data.
* **Add** (`A`, or double-click the background): search a shape or one of the 20,000 icons, type its name, done. The shapes offered fit the diagram.
* **Choose a cloud service by its picture**: tabs for AWS, Azure, Google Cloud, Kubernetes and technology logos, with the services people use most first, then every category. In a C4 diagram the icon goes on a C4 element of the right kind (PostgreSQL becomes a `ContainerDb`), and the `!include` lines are added for you.
* **Online icons**: the *Apps* tab has the logos of applications, also those you host yourself (SilverBullet, Jellyfin, Immich, Home Assistant...), from [selfh.st/icons](https://selfh.st/icons), [theSVG](https://thesvg.org) and others. The *Online* tab searches the 200,000 icons of [Iconify](https://iconify.design). Only the words you type are sent there. The icon is written in the diagram as a sprite: no other file, and no network, is needed afterwards.
* **Edit** (double-click, or `Enter`): one small form next to the shape with its label, technology, description, members, kind and group. *Icon* changes the picture of an existing element.
* **Connect**: drag a blue dot of a shape to another one. Drop it on the background to create a new element, already connected. With the keyboard: `C`, choose the other shape, `Enter`.
* **Move**: drag a shape into a group, or out of it. In a sequence diagram, drag from one lifeline to another to insert a message exactly there; the arrows of the small toolbar move it up or down.
* **Several at once**: `Shift`+click (or `Ctrl+A`), then drag them into a group, delete them, colour them, or press `G` to put them in a new group. *Remove the group* does the opposite and keeps the content.
* **Colour**: a palette for shapes and arrows. C4 and cloud elements keep the colours of their library.
* **Find**: `Ctrl+F` searches the names in the image.
* **Arrows**: click one to choose its kind (inheritance, composition, crow's foot, `BiRel`...), reverse it (`R`), make it dashed, edit or delete it (`Del`).
* **Every type of diagram**: C4, architecture, cloud, ArchiMate, use case, class, object, entity relationship, state and sequence are edited by shape. Activity, mind map, work breakdown, Gantt, timing, network, mockup, JSON, YAML, Chen, EBNF and regular expressions are edited by step: click one to change it, add the next one, or drag it elsewhere. Other types show their image next to the text.
* **Quality in one click**: *Style > Modern style*, and in *Layout*: *Clean lines* (ELK), *Left to right* and *Tidy* (removes manual directions that harm the layout). *PNG* exports the image.
* `/` goes to the quick line, `?` shows all the shortcuts. The editor is in French when VS Code is.
* **View**: `Ctrl`+wheel to zoom, drag the background to move, `Ctrl+0` to see everything. `Ctrl+Z`, `Ctrl+Y` and `Ctrl+D` undo, redo and duplicate.

Diagrams that include your own files, or a rare library (`awslib20`, `ibm`...), are drawn by the PlantUML of the preview extension. With the setting `plantumlHelpers.engine`, it draws all of them.

Each action makes a small edit in the text, and typing in the text refreshes the image. While the text has an error, the last good image stays, with a link to the line. PlantUML computes the layout, so shapes are not placed by pixel: that keeps the diffs small. Elements created by loops, or included from another file, are edited in the text.

## Find an icon

**PlantUML Helpers: Insert Icon** (also in the right-click menu) searches more than 20,000 icons: AWS, Azure, Google Cloud, Kubernetes, technology logos, Font Awesome, Material, Bootstrap... Type `s3`, `kafka` or `load balancer`; the icon and its `!include` lines are inserted. With the cursor inside a C4 call such as `Container(...)`, it adds `$sprite="..."` instead.

## Generate with AI (Claude Code, Codex)

**PlantUML Helpers: Generate or Change Diagram with AI**: describe what you want, for example *"C4 container diagram of this repository, with technology icons"*. With a saved `.puml` file open, the agent changes that file instead.

The agent works with a skill which gives it the real icon and macro names, the templates, the linter and a render to look at its own result. **Install AI Skill** makes it available to every Claude Code and Codex session, in or out of VS Code: just ask for a diagram.

Needs the `claude` or `codex` command line tool, and Node.js. The skill renders with the PlantUML set up in the preview extension, and never sends a diagram to a public server unless you configured one. The agent itself sends what it reads to its provider, as usual.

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

* `plantumlHelpers.libraries`: libraries whose macros are always suggested. Default: `C4`, `awslib14`, `azure`, `gcp`, `k8s`. The macros of `awslib20`, `gcp2026` and `ibm` need a PlantUML later than 1.2026.10. A library already included in the diagram always wins.
* `plantumlHelpers.agent`: `claude`, `codex` or `ask` (default).
* `plantumlHelpers.brand`: your colour, font and logo, filled by *My style*.
* `plantumlHelpers.lint`: set to `false` to turn the checks off.
* `plantumlHelpers.updates`: `ask` (default) says when a new version is on GitHub and installs it after a click, `automatic` installs it without asking, `off` never looks. The extension looks at most once a day, when a PlantUML file is open, and checks the downloaded file before it is installed. **Check for Updates** looks at once.
