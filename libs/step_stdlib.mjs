import { buildCatalog } from './catalog.mjs'
import stdlibGenerator from './stdlib.mjs'
/**
 * @param {object} snippets - filled with the generated snippets
 * @param {object} catalog - filled with the data of the VS Code extension
 */
async function generator(snippets, catalog) {
    const REPOSITORY="https://github.com/plantuml/plantuml-stdlib"
    const LIB_NAME="plantuml-stdlib"
    const GIT_ROOT_FOLDER=`${LIB_NAME}/stdlib`
    const README=`${LIB_NAME}/README.md`

    return stdlibGenerator(snippets,LIB_NAME,REPOSITORY,README,GIT_ROOT_FOLDER,undefined,undefined,undefined,
        () => Object.assign(catalog, buildCatalog(GIT_ROOT_FOLDER)))
}

export default generator;

