import {installReturnToTitle} from './install-return-to-title.mjs';
import {refreshPoseOfferInputs} from './pose/install.mjs';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [appPath, basePath, outputPath] = process.argv.slice(2);
assert(appPath && basePath && outputPath, 'Usage: node build-macro-sb3.mjs APP_PATH BASE.sb3 OUTPUT.sb3');
assert.notEqual(path.resolve(basePath), path.resolve(outputPath), 'Use a separate output SB3.');

const app = pathToFileURL(path.resolve(appPath) + path.sep);
const fromApp = module => import(new URL(module, app));
const [{buildDsl4RuntimeComponent, createDsl4ProductionSourceFrontend},
  {readSb3, serializeSb3}, {resolveDsl4ProjectSource}, {dsl4CliDefaultLimits},
  {createDsl4PoseNetRemoteDescriptor}, {loadDsl4RuntimeComponent}] = await Promise.all([
  fromApp('dist/builder/index.js'),
  fromApp('dist/builder/sb3.js'),
  fromApp('dist/builder/dsl4-project-source.js'),
  fromApp('dist/builder/dsl4-cli-default-limits.js'),
  fromApp('dist/dsl4/platform/posenet-remote.js'),
  fromApp('dist/dsl4/runtime-artifact-loader.js'),
]);

const {archive, project} = readSb3(installReturnToTitle(await readFile(basePath)));
refreshPoseOfferInputs(project);
const baseSb3Bytes = serializeSb3(archive, project);
const runtime = project.extensionURLs?.kubohiroyakamishibai4;
const prefix = 'data:text/javascript;base64,';
assert(runtime?.startsWith(prefix), 'Use the work SB3 with an embedded App runtime.');
const runtimeExtensionSource = Buffer.from(runtime.slice(prefix.length), 'base64').toString('utf8');
assert(runtimeExtensionSource.includes('// Kamishibai capabilities: action-macros-v1'),
  'Use a work SB3 with the App 4.0 action macros enabled.');

const projectRoot = import.meta.dirname;
const schema = JSON.parse(await readFile(new URL('schema/dsl-4.schema.json', app), 'utf8'));
const sourceFrontend = createDsl4ProductionSourceFrontend(schema, {
  actionMacrosEnabled: true,
  narrativeControlEnabled: true,
});
const {manifest: sourceManifest} = await resolveDsl4ProjectSource({
  projectRoot,
  source: 'manju-kowai.k4.yml',
});

// App 4.0.71's CLI replaces the base runtime with a Standard runtime with macros disabled.
const built = await buildDsl4RuntimeComponent({
  ...dsl4CliDefaultLimits,
  baseSb3Bytes,
  projectRoot,
  sourceManifest,
  sourceFrontend,
  runtimeExtensionSource,
  featureFlags: {dsl4NarrativeControl: true, dsl4ActionMacros: true},
  poseNetBundle: createDsl4PoseNetRemoteDescriptor(),
  controlProfile: 'production',
  channel: 'bundled',
  embeddedSourceDocuments: true,
  replaceExisting: true,
});
const loaded = await loadDsl4RuntimeComponent(readSb3(built.bytes).project, sourceFrontend, {
  ...dsl4CliDefaultLimits,
});
assert(loaded.ok, JSON.stringify(loaded.diagnostics));
await writeFile(outputPath, built.bytes, {flag: 'wx'});
console.log(`Built ${outputPath}`);
