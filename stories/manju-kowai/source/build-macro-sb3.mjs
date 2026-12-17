import {installLayers, prepareManjuBgmSource} from './install-layers.mjs';
import {refreshPoseOfferInputs} from './pose/install.mjs';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parse} from 'yaml';

const [appPath, basePath, outputPath, releaseBasePath] = process.argv.slice(2);
assert(appPath && basePath && outputPath, 'Usage: node build-macro-sb3.mjs APP_PATH WORK_ASSETS.sb3 OUTPUT.sb3 [APP_RELEASE.sb3]');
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

const work = readSb3(await readFile(basePath));
prepareManjuBgmSource(work.archive, work.project);
const base = releaseBasePath ? readSb3(await readFile(releaseBasePath)) : work;
const {archive, project} = base;
if (releaseBasePath) {
  const sourceStage = work.project.targets.find(target => target.isStage);
  const stage = project.targets.find(target => target.isStage);
  assert(stage && sourceStage, 'Both projects must have a Stage.');
  const controls = entries => Object.fromEntries(
    Object.entries(entries).filter(([key]) => key.startsWith('manju') && !key.includes('Music')),
  );
  Object.assign(stage.blocks, controls(sourceStage.blocks));
  Object.assign(stage.broadcasts, controls(sourceStage.broadcasts));
  Object.assign(stage.variables, sourceStage.variables);
  stage.costumes.push(...sourceStage.costumes.filter(
    ({name}) => !stage.costumes.some(stock => stock.name === name),
  ));
  project.targets.push(...work.project.targets.filter(target => !target.isStage));
  for (const target of project.targets) {
    for (const {md5ext} of [...target.costumes, ...target.sounds]) {
      if (!archive[md5ext]) {
        assert(work.archive[md5ext], 'Missing work asset ' + md5ext);
        archive[md5ext] = work.archive[md5ext];
      }
    }
  }
  project.extensionURLs.manjupose = work.project.extensionURLs.manjupose;
  installLayers(archive, project);
}
// App 4.0.88 uses the work's Scratch key hats. Give each text sprite the
// same guarded click handler as its button, with independent block IDs.
const {actors} = parse(await readFile(new URL('./actors.k4.yml', import.meta.url), 'utf8'));
const blank = project.targets.find(target => target.name === 'Voice');
for (const name of Object.keys(actors).filter(name => name.startsWith('Menu'))) {
  if (project.targets.some(target => target.name === name)) continue;
  const layerOrder = Math.max(...project.targets.map(target => target.layerOrder ?? 0)) + 1;
  const label = {...structuredClone(blank), name, blocks: {}, layerOrder, visible: false};
  const mode = name.slice('Menu'.length);
  const button = project.targets.find(target => target.name === 'Mode' + mode);
  if (button) {
    const prefix = 'manju' + mode + 'Click';
    const clicks = Object.entries(button.blocks).filter(([key]) => key.startsWith(prefix));
    assert(clicks.some(([, block]) => block.opcode === 'event_whenthisspriteclicked'));
    const ids = new Map(clicks.map(([key]) => [key, key + 'Label']));
    label.blocks = Object.fromEntries(clicks.map(([key, block]) => [
      ids.get(key), JSON.parse(JSON.stringify(block), (_, value) => ids.get(value) ?? value),
    ]));
  }
  project.targets.push(label);
}
refreshPoseOfferInputs(project);
const baseSb3Bytes = serializeSb3(archive, project);
const runtime = project.extensionURLs?.kubohiroyakamishibai4;
const prefix = 'data:text/javascript;base64,';
assert(runtime?.startsWith(prefix), 'Use an SB3 with the App runtime embedded.');
const runtimeExtensionSource = releaseBasePath
  ? Buffer.from(await (await fromApp('scripts/sb3/dsl4-downloadable-release.ts')).createDsl4RuntimeBundleSource({
      profile: 'playback', narrativeControlEnabled: true, actionMacrosEnabled: true, localizedStoryEnabled: true,
    })).toString('utf8')
  : Buffer.from(runtime.slice(prefix.length), 'base64').toString('utf8');
assert(runtimeExtensionSource.includes('// Kamishibai capabilities: action-macros-v1'),
  'Use a work SB3 with the App 4.0 action macros enabled.');

assert(runtimeExtensionSource.includes('// Kamishibai capabilities: localized-labels-v1'),
  'Use an App runtime with localized labels enabled.');

const projectRoot = import.meta.dirname;
const schema = JSON.parse(await readFile(new URL('schema/dsl-4.schema.json', app), 'utf8'));
const sourceFrontend = createDsl4ProductionSourceFrontend(schema, {
  actionMacrosEnabled: true, localizedStoryEnabled: true,
  narrativeControlEnabled: true,
});
const {manifest: sourceManifest} = await resolveDsl4ProjectSource({
  projectRoot,
  source: 'manju-kowai.k4.yml',
});

// Keep the same published App build with the work's authoring macros enabled.
const built = await buildDsl4RuntimeComponent({
  ...dsl4CliDefaultLimits,
  baseSb3Bytes,
  projectRoot,
  sourceManifest,
  sourceFrontend,
  runtimeExtensionSource,
  featureFlags: {dsl4NarrativeControl: true, dsl4ActionMacros: true, dsl4LocalizedStory: true},
  poseNetBundle: createDsl4PoseNetRemoteDescriptor(),
  controlProfile: 'production',
  channel: 'bundled',
  embeddedSourceDocuments: true,
  replaceExisting: true,
});
const loaded = await loadDsl4RuntimeComponent(readSb3(built.bytes).project, sourceFrontend, {
  ...dsl4CliDefaultLimits, localizedStoryEnabled: true,
});
assert(loaded.ok, JSON.stringify(loaded.diagnostics));
await writeFile(outputPath, built.bytes, {flag: 'wx'});
console.log(`Built ${outputPath}`);
