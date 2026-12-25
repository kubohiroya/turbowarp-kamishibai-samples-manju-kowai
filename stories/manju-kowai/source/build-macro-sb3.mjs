import {createHash} from 'node:crypto';
import {readAppRelease} from '../../../scripts/app-dependency.ts';
import {bindRuntime} from '../../../scripts/kamishibai-loader.ts';
import {readRuntime} from '../../../scripts/release-runtime.ts';
import {installLayers, prepareManjuBgmSource} from './install-layers.mjs';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parse} from 'yaml';

const [appPath, basePath, outputPath, releaseBasePath] = process.argv.slice(2);
assert(appPath && basePath && outputPath && releaseBasePath, 'Usage: node build-macro-sb3.mjs APP_PATH WORK_ASSETS.sb3 OUTPUT.sb3 APP_RELEASE.sb3');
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
const {version, artifact} = await readAppRelease();
const bytes = await readFile(releaseBasePath);
assert.equal(createHash('sha256').update(bytes).digest('hex'), artifact.sha256);
const base = readSb3(bytes);
const {archive, project} = base;
{
  const sourceStage = work.project.targets.find(target => target.isStage);
  const stage = project.targets.find(target => target.isStage);
  assert(stage && sourceStage, 'Both projects must have a Stage.');
  const controls = entries => Object.fromEntries(
    Object.entries(entries).filter(([key]) => key.startsWith('manju') && !key.includes('Music') && !key.startsWith('manjuPose')),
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
const baseSb3Bytes = serializeSb3(archive, project);
const {source: runtimeExtensionSource, spec} = await readRuntime(appPath, version, 'playback');
const projectRoot = import.meta.dirname;
assert.match(runtimeExtensionSource, /^\/\/ Kamishibai capabilities: action-macros-v1$/mu);
for (const capability of ['localized-labels-v1', 'localized-pose-guides-v1', 'optional-camera-v1', 'pose-dim-others-v1'])
  assert(runtimeExtensionSource.includes(capability), 'The App lacks ' + capability);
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
const output = readSb3(built.bytes);
bindRuntime(output.project, spec);
const loaded = await loadDsl4RuntimeComponent(output.project, sourceFrontend, {
  ...dsl4CliDefaultLimits, localizedStoryEnabled: true,
});
assert(loaded.ok, JSON.stringify(loaded.diagnostics));
await writeFile(outputPath, serializeSb3(output.archive, output.project), {flag: 'wx'});
console.log(`Built ${outputPath}`);
