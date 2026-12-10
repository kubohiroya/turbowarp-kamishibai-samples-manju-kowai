import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [appPath, input, output, authoringBase] = process.argv.slice(2);
assert(appPath && input && output,
  'Usage: node migrate-macro-blocks.mjs APP_PATH INPUT.sb3 OUTPUT.sb3 [AUTHORING_RUNTIME.sb3|js]');

const app = pathToFileURL(path.resolve(appPath) + path.sep);
const [{createDsl4ProductionSourceFrontend, migrateDsl4EmbeddedYamlFile}, {readSb3}] = await Promise.all([
  import(new URL('dist/builder/index.js', app)),
  import(new URL('dist/builder/sb3.js', app)),
]);
let runtimeExtensionSource;
if (authoringBase) {
  const bytes = await readFile(authoringBase);
  runtimeExtensionSource = bytes.toString('utf8');
  if (path.extname(authoringBase) === '.sb3') {
    const {project} = readSb3(bytes);
    const url = project.extensionURLs?.kubohiroyakamishibai4;
    const prefix = 'data:text/javascript;base64,';
    assert(url?.startsWith(prefix), 'Use a block script SB3 with its App runtime embedded.');
    runtimeExtensionSource = Buffer.from(url.slice(prefix.length), 'base64').toString('utf8');
  }
} else {
  const {createDsl4RuntimeBundleSource} = await import(
    new URL('scripts/sb3/dsl4-downloadable-release.ts', app)
  );
  runtimeExtensionSource = Buffer.from(await createDsl4RuntimeBundleSource({
    profile: 'authoring', narrativeControlEnabled: true, actionMacrosEnabled: true,
  })).toString('utf8');
}
assert(runtimeExtensionSource.includes('// Kamishibai capabilities: action-macros-v1'),
  'Use an authoring runtime with App 4.0 action macros enabled.');

const schema = JSON.parse(await readFile(new URL('schema/dsl-4.schema.json', app), 'utf8'));
const sourceFrontend = createDsl4ProductionSourceFrontend(schema, {
  actionMacrosEnabled: true,
  narrativeControlEnabled: true,
});
// Keep macros enabled in the authoring runtime written into the work.
const result = await migrateDsl4EmbeddedYamlFile({
  input, output, entryFile: 'manju-kowai.k4.yml',
  runtimeExtensionSource, sourceFrontend, narrativeControlEnabled: true,
});
console.log(`Migrated ${result.outputPath} (${result.report.documents.length} documents)`);
