/***
 * Generate autocompletion for VSCode "complete from files" and snippets from public plantuml documentation
 */
import "zx/globals";
import {
  cleanFolders,
  BASE_FOLDER,
  OUTPUT_FOLDER,
  FASTKEYS_FOLDER,
} from "./libs/folders.mjs";
import { LOG_CONCLUSION, LOG_FAIL } from "./libs/logs.mjs";
import { SEP } from "./libs/processor.mjs";
import stdlibGenerator from "./libs/step_stdlib.mjs";
import tmorinGenerator from "./libs/step_stdlib_tmorin.mjs";
import pdfGenerator from "./libs/step_officialpdf.mjs";
import themesGenerator from "./libs/step_theme.mjs";
import { assertCatalog } from "./libs/catalog.mjs";

$.verbose = false;
$.noquote = async (...args) => {
  const q = $.quote;
  $.quote = (v) => v;
  const p = $(...args);
  await p;
  $.quote = q;
  return p;
};

cleanFolders();

let snippetsCommon = {};
let alternatives={"std":{},"tmorin":{}}
let snip3=0
const catalog = {};

console.log(
  LOG_CONCLUSION(
    `==================================== STDLIB ====================================`
  )
);
await stdlibGenerator(alternatives.std, catalog);
let snip1 = Object.keys(alternatives.std).length;
console.log(LOG_CONCLUSION(`Snippets generated: ${snip1}`));

console.log(
  LOG_CONCLUSION(
    `==================================== STDLIB MORIN ====================================`
  )
);
await tmorinGenerator(alternatives.tmorin);
let snip1a = Object.keys(alternatives.tmorin).length;
console.log(LOG_CONCLUSION(`Snippets generated: ${snip1a}`));

console.log(
  LOG_CONCLUSION(
    `==================================== THEME ====================================`
  )
);
catalog.themes = await themesGenerator();

console.log(
  LOG_CONCLUSION(
    `==================================== GUIDE ====================================`
  )
);
await pdfGenerator(snippetsCommon);
snip3 = Object.keys(snippetsCommon).length;
console.log(LOG_CONCLUSION(`Snippets generated: ${snip3}`));

// Data of the VS Code extension
assertCatalog(catalog);
const DATA_FOLDER = path.join(BASE_FOLDER, "vscode", "data");
fs.mkdirSync(DATA_FOLDER, { recursive: true });
fs.writeFileSync(path.join(DATA_FOLDER, "catalog.json"), JSON.stringify(catalog));
fs.writeFileSync(path.join(DATA_FOLDER, "guide.json"), JSON.stringify(snippetsCommon));

//Export each alternatives
for (let a of Object.keys(alternatives)) {
  //VSCode snippets
  //Sorting snippets
  const all = {...snippetsCommon,...alternatives[a]}
  const snippets = Object.fromEntries(Object.keys(all).sort().map((key) => [key, all[key]]));
  const total = Object.keys(snippets).length;
  fs.writeFileSync(
    path.join(OUTPUT_FOLDER, "..", `plantuml-${a}.code-snippets`),
    JSON.stringify(snippets, null, 2)
  );

  // FastKeys autocomplete
  fs.writeFileSync(
    path.join(FASTKEYS_FOLDER, `plantuml-${a}.txt`),
    Object.keys(snippets)
      .filter((k) => snippets[k].prefix[0].indexOf(SEP) === -1)
      .map((k) => {
        //   if (snippets[k].prefix[0].indexOf(SEP) > -1) {
        //      return snippets[k].body.join('\`n')
        //  } else {
        return snippets[k].description;
        //   }
      })
      .join("\n"),
    { flag: "a" }
  );
  // tmorin alone was at 11 673 when this check started to work: leave room for upstream cleanups
  if (total < 5000) {
    console.log(
      LOG_FAIL("Something went wrong. Not enough snippets generated.")
    );
    process.exit(1);
  }
}
