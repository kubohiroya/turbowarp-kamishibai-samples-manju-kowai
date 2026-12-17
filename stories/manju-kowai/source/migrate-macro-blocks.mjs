import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [appPath, input, output, authoringBase] = process.argv.slice(2);
assert(appPath && input && output,
  'Usage: node migrate-macro-blocks.mjs APP_PATH INPUT.sb3 OUTPUT.sb3 [AUTHORING_RUNTIME.sb3|js]');

const app = pathToFileURL(path.resolve(appPath) + path.sep);
const [{createDsl4ProductionSourceFrontend}, {readSb3, serializeSb3}] = await Promise.all([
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
    profile: 'authoring', narrativeControlEnabled: true, actionMacrosEnabled: true, localizedStoryEnabled: true,
  })).toString('utf8');
}
assert(runtimeExtensionSource.includes('// Kamishibai capabilities: action-macros-v1'),
  'Use an authoring runtime with App 4.0 action macros enabled.');

const schema = JSON.parse(await readFile(new URL('schema/dsl-4.schema.json', app), 'utf8'));
const sourceFrontend = createDsl4ProductionSourceFrontend(schema, {
  actionMacrosEnabled: true, localizedStoryEnabled: true,
  narrativeControlEnabled: true,
});
// Use the same whole-project conversion as the App editor. The legacy author-block-dsl
// command does not carry language tracks through the include graph.
const [{buildKamishibaiGraphProjectViewCandidate}, {replaceGraphDocumentSource},
  {sourceGraphDocumentId}, {kamishibaiEmbeddedYamlProviderId, kamishibaiProjectSchemaRepresentation},
  {loadDsl4RuntimeComponent}, {dsl4CliDefaultLimits}] = await Promise.all([
  'dist/dsl4/embedded-yaml-graph-views.js', 'dist/dsl4/embedded-yaml-graph-provider.js',
  'dist/dsl4/embedded-yaml-source-graph.js', 'dist/dsl4/embedded-yaml-identity.js',
  'dist/dsl4/runtime-artifact-loader.js', 'dist/builder/dsl4-cli-default-limits.js',
].map(module => import(new URL(module, app))));
assert(runtimeExtensionSource.includes('// Kamishibai capabilities: localized-labels-v1'),
  'Use an authoring runtime with localized labels enabled.');
const {archive, project} = readSb3(await readFile(input));
const {sourceDocuments} = project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4;
const {entryPath, files} = sourceDocuments;
const result = await buildKamishibaiGraphProjectViewCandidate({
  project, source: files[entryPath].source,
  reference: {providerId: kamishibaiEmbeddedYamlProviderId, documentId: sourceGraphDocumentId(sourceDocuments, entryPath)},
  request: {kind: kamishibaiProjectSchemaRepresentation, direction: 'from-source'},
}, {
  frontend: sourceFrontend,
  replaceSource: (candidate, id, source, related) =>
    replaceGraphDocumentSource(candidate, id, source, sourceFrontend, true, related),
});
result.project.extensionURLs.kubohiroyakamishibai4 =
  'data:text/javascript;base64,' + Buffer.from(runtimeExtensionSource).toString('base64');
const bytes = serializeSb3(archive, result.project);
const loaded = await loadDsl4RuntimeComponent(readSb3(bytes).project, sourceFrontend, {
  ...dsl4CliDefaultLimits, localizedStoryEnabled: true,
});
assert(loaded.ok, JSON.stringify(loaded.diagnostics));
await writeFile(output, bytes, {flag: 'wx'});
console.log(`Built ${output} (${Object.keys(files).length} documents)`);
