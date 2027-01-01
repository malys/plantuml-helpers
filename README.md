# Plantuml Helpers for productivity

Write C4, cloud architecture and UML diagrams as code, fast, in VS Code.

Everything is generated each week from the official PlantUML documentation and repositories, so it follows the libraries as they evolve.

## VS Code extension (recommended)

Download `plantuml-helpers.vsix` from the [latest release](https://github.com/malys/plantuml-helpers/releases/latest), then:

```bash
code --install-extension plantuml-helpers.vsix     # or: codium --install-extension ...
```

The extension then tells you when a new version is there, and installs it after a click, or without asking if you prefer.

Run **PlantUML Helpers: New Diagram**, or type `c4-container`, `cloud-aws` or `sequence` in a `.puml` file. See the [extension documentation](./vscode/README.md).

With Claude Code or Codex, run **Generate or Change Diagram with AI** and describe the diagram: the agent uses the real icons of the PlantUML libraries.

## In the browser

The visual editor also runs on <https://malys.github.io/plantuml-helpers/>, with nothing to install. The page draws the diagrams itself, ELK layout included: they stay in the browser, unless you give the address of your own PlantUML server.

* **Options > PlantUML server**: optional. The images are then the ones of your PlantUML, and the bar reminds you that diagrams are sent there. The server must answer in HTTPS and allow other sites (`Access-Control-Allow-Origin`). For ELK it needs the full `plantuml.jar`: the public servers plantuml.com and kroki.io do not have it.
* The ELK layout of the page can place shapes a little differently from the one of `plantuml.jar`.
* `!include` works for the PlantUML libraries, not for your local files. Outline and AI generation are only in the extension.
* **Import** draws the files of a project: docker-compose, Kubernetes manifests, SQL (`CREATE TABLE`), OpenAPI or Swagger, and the realms that Keycloak exports or imports. Take several files at once if needed. They stay in the browser, and the values of variables, passwords and secrets never get in the diagram. A realm becomes a global view of all the groups, users, clients and roles, a table of the rights of each group, a table for each client, and the details of the roles.
* **Save** writes the PlantUML file, or an SVG or PNG image. **Copy > Image** puts the diagram in the clipboard, to paste in a message or a slide. **Copy > Link** makes an address that holds the whole file: nothing is stored on a server, but whoever has the link can read the diagrams. Some mail and chat programs cut very long links: send the `.puml` file then. A link opens in its own tab and leaves your own diagram alone.
* On a phone or a tablet: one finger moves the page, two fingers zoom. Tap a shape to select it, then drag it.
* Drop a file on the page to open it: a PlantUML file, or a docker-compose, Kubernetes, SQL, OpenAPI or Keycloak file.
* `Ctrl+S` saves the PlantUML file, `/` goes to the quick line, and `?` shows all the shortcuts.
* The page is in French or in English, after the language of the browser. **Options > Language** changes it. The diagrams that are made for you stay in English.
* Write `Web > API > PostgreSQL, Redis : reads` in the quick line, and use **Icons**, **Beautify**, **Tips**, **Style > My style**, **Show links** and **Present**: they are described in the [extension documentation](./vscode/README.md#fast-and-good-looking).
* Drag the line between the code and the diagram to resize them, down to the diagram alone. A double-click hides the code or shows it again. The full screen button, at the top right, shows only the diagram; `Esc` comes back.
* A file can hold several diagrams: choose one in the list, or place the cursor in its text. **Add diagram** adds one at the end.
* **Icon** has an **Apps** tab, with the logos of applications, also those you host yourself: SilverBullet, Jellyfin, Immich, Home Assistant... Its **Online** tab has everything: more than 200 000 icons of [Iconify](https://iconify.design). Only the searched words are sent. The chosen icon is written in the diagram, as a sprite, so the file needs nothing else. The licence of its set is shown with each icon.
* **Style > Theme** gives the diagram one of the themes of PlantUML (`!theme`), in place of the Clean style. **Options** makes the page light or dark.

## Diagrams as code in CI

Render the diagrams of your repository on each push, with a pinned PlantUML version:

```yaml
name: Diagrams
on:
  push:
    paths: ["docs/**.puml"]
jobs:
  render:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # -failfast2 stops the build when a diagram has a syntax error
      - run: docker run --rm -u "$(id -u)" -v "$PWD:/data" plantuml/plantuml:PLANTUML_VERSION -failfast2 -tsvg "docs/**.puml"
      - uses: actions/upload-artifact@v4
        with:
          name: diagrams
          path: docs/**/*.svg
```

## Build

```bash
npm ci
npm run build   # downloads the sources, writes release/ and vscode/data/
npm test
cd vscode && npx @vscode/vsce package

# Web version: js-plantuml-<version>.zip comes from the PlantUML releases
node web/build.mjs <unzipped folder>   # writes site/
npx serve site
```

GitHub disables scheduled workflows after 60 days without activity. The build now re-arms itself, but once disabled it must be enabled by hand: `gh workflow enable Build`.

---

# Without the extension

The release also has `vscode-helpers.zip`, with the snippets and the files for "complete from file".

## Installation

### [vscode-complete-from-file](https://github.com/rioj7/vscode-complete-from-file)

* VSCode: `code --install-extension rioj7.complete-from-file`
* VSCodium
```xonsh
extension="rioj7.complete-from-file"

tab=extension.split(".")
publisher=tab[0]
package=tab[1] 
version="latest"
download_url=f"https://{publisher}.gallery.vsassets.io/_apis/public/gallery/publisher/{publisher}/extension/{package}/{version}/assetbyname/Microsoft.VisualStudio.Services.VSIXPackage"
file= "temp.vsix"

# Download the VSIX file using the constructed URL, overwriting if it exists
curl -L -o @(file) @(download_url)

print("Download process completed")
codium --install-extension @(file)

rm @(file)
```
### Autocompletion

* Download latest release
* Unzip file in `.vscode` local folder
* Or create symlinks of *release* folder in *.vscode* folder of your project

## Configuration

* Configure `complete-from-file` extension to load files from *plantuml-helpers*
```json
"complete-from-file.documents": {
     "gcp": {
      "documentSelectors": [
        {
          "language": "plantuml",
          "scheme": "file",
          "pattern": "**/*gcp.puml" //apply autocompletion only on this pattern
        }
      ],
      "files": [ //List of autocompletions
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-C4.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-themes.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-awslib14.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-gcp.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-tupadr3.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-material.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-logos.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-office.complete",
        "${workspaceFolder}${pathSeparator}.vscode${pathSeparator}plantuml-helpers${pathSeparator}plantuml-plantuml-stdlib-k8s.complete"
      ]
    }
}
```

## Usage

### Snippets

Type **p{{mode}}** where @start{{mode}}...@end{{mode}}

ex: puml,pgan(tt),pmin(dmap)

### Autocompletion

Type **include + CTRL+SPACE**

<details>
  <summary>In Action</summary>

![](./media/readme_usage.gif)

</details>

### Tips

* Increase suggestion popup size in VSCode
  
<details>
  <summary>In Action</summary>

![](./media/readme_resize.gif)

</details>