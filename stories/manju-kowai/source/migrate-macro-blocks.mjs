import {readAppRelease} from '../../../scripts/app-dependency.ts';
import {bindRuntime} from '../../../scripts/kamishibai-loader.ts';
import {readRuntime} from '../../../scripts/release-runtime.ts';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [appPath, input, output] = process.argv.slice(2);
assert(appPath && input && output,
  'Usage: node migrate-macro-blocks.mjs APP_PATH INPUT.sb3 OUTPUT.sb3');

const app = pathToFileURL(path.resolve(appPath) + path.sep);
const [{createDsl4ProductionSourceFrontend}, {readSb3, serializeSb3}] = await Promise.all([
  import(new URL('dist/builder/index.js', app)),
  import(new URL('dist/builder/sb3.js', app)),
]);
const {version} = await readAppRelease();
const {source: runtimeExtensionSource, spec} = await readRuntime(appPath, version, 'narrative');
assert.match(runtimeExtensionSource, /^\/\/ Kamishibai capabilities: action-macros-v1$/mu);
assert(runtimeExtensionSource.includes('localized-labels-v1'));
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
const prior = result.project.turboWarpPlus.extensions;
assert.deepEqual(prior, [(await readRuntime(appPath, version, 'playback')).spec]);
prior.pop();
bindRuntime(result.project, spec);
const bytes = serializeSb3(archive, result.project);
const loaded = await loadDsl4RuntimeComponent(readSb3(bytes).project, sourceFrontend, {
  ...dsl4CliDefaultLimits, localizedStoryEnabled: true,
});
assert(loaded.ok, JSON.stringify(loaded.diagnostics));
await writeFile(output, bytes, {flag: 'wx'});
console.log(`Built ${output} (${Object.keys(files).length} documents)`);
