import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {readRuntime} from '../../scripts/release-runtime.ts';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, cp, glob, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {strFromU8, unzipSync, zipSync} from 'fflate';

import {projectRoot, readAppRelease} from '../../scripts/app-dependency.ts';
import {arrangeSb3} from '../../scripts/arrange-sb3.ts';
import {buildPackagedWeb} from '../../scripts/build-packaged-web.ts';
import {fetchSb3Assets, readSb3Manifest} from '../../scripts/sb3-assets.ts';
import {classifierBrowserFiles, currentClassifier} from './source/pose/classifier-release.mjs';
export {default as manjuMusicCredit} from './source/music-credit.json' with {type: 'json'};

const storyDirectory = fileURLToPath(new URL('.', import.meta.url));

interface Artifact {
  path: string;
  size: number;
  sha256: string;
}

export async function buildManjuKowai(
  outputDirectory: string,
  {fetchAssets = false, writeLock = false, previewDirectory}: {
    fetchAssets?: boolean;
    writeLock?: boolean;
    previewDirectory?: string;
  } = {},
): Promise<string> {
  assert(!(previewDirectory && writeLock), 'Preview builds must keep the published lock intact.');
  const sourceDirectory = path.join(storyDirectory, 'source');
  const lockFilename = 'dsl4-artifacts.lock.json';
  const lock = JSON.parse(await readFile(path.join(storyDirectory, lockFilename), 'utf8')) as {
    runtime: {version: string; commit: string};
    output: Artifact;
    web: Artifact;
    blocks: Artifact;
    blocksWeb: Artifact;
  };
  const provenance = JSON.parse(await readFile(path.join(sourceDirectory, 'build-provenance.json'), 'utf8')) as {
    app: Record<string, unknown>;
    outputs: Artifact[];
    poseParticipation: {sha256: string; modelFiles: {url: string}[]; classifier: {url: string; browserUrl: string; verifiedFiles: {name: string; sha256: string; size: number; url: string}[]}};
  };
  const release = await readAppRelease();
  const appRoot = process.env.TURBOWARP_KAMISHIBAI_APP_ROOT ?? path.join(projectRoot, '.tmp/app');
  const playback = await readRuntime(appRoot, release.version, 'playback');
  const authoring = await readRuntime(appRoot, release.version, 'narrative');
  const {version, tag, commit, sourceIdentity, publishedAt, artifact} = release;
  const repository = 'https://github.com/' + release.repository;
  const app = {version, tag, commit, sourceIdentity, releaseUrl: repository + '/releases/tag/' + tag,
    publishedAt, baseSb3: artifact,
    metadataSource: 'https://raw.githubusercontent.com/' + release.repository + '/' + commit + '/release-metadata/' + version + '.json',
    playbackRuntime: {...playback.record, actionMacrosEnabled: true},
    blockAuthoringRuntime: {...authoring.record, actionMacrosEnabled: true}};
  const runtime = {repository, version, commit};
  if (writeLock || previewDirectory) {
    provenance.app = app;
    lock.runtime = runtime;
  } else {
    assert.deepEqual(lock.runtime, runtime);
    assert.deepEqual(provenance.app, app);
  }
  const classifier = provenance.poseParticipation.classifier;
  if (previewDirectory) {
    const bundle = await readFile(path.join(sourceDirectory, 'pose/extension.bundle.js'));
    provenance.poseParticipation.sha256 = createHash('sha256').update(bundle).digest('hex');
  }
  assert(currentClassifier, 'The story must specify a pose classifier.');
  assert.equal(classifier.url, currentClassifier.releaseUrl);
  assert.equal(classifier.browserUrl, currentClassifier.browserUrl);
  assert.deepEqual(classifier.verifiedFiles, currentClassifier.files.map(({path, sha256, size}) => ({
    name: path, url: new URL(path, classifier.url).href, sha256, size,
  })));
  const formats = [
    {project: 'output', web: 'web', outputDirectory: 'web-4.0'},
    {project: 'blocks', web: 'blocksWeb', outputDirectory: 'web-blocks-4.0'},
  ] as const;

  if (fetchAssets && !previewDirectory) await fetchSb3Assets({});

  // Reuse artwork, controls, audio and the separate pose extension from the verified work.
  async function buildInputs() {
    const generated = previewDirectory ?? await mkdtemp(path.join(tmpdir(), 'manju-build-'));
    try {
      if (!previewDirectory) {
        const input = path.join(storyDirectory, lock.output.path);
        const source = (await readSb3Manifest()).files.find(file =>
          file.path === 'stories/manju-kowai/' + lock.output.path);
        assert(source, 'Missing source work in sb3-assets.json');
        assert.equal(createHash('sha256').update(await readFile(input)).digest('hex'), source.sha256);
        const player = path.join(generated, lock.output.path);
        execFileSync(process.execPath, [path.join(sourceDirectory, 'build-macro-sb3.mjs'), appRoot,
          input, player, path.join(projectRoot, 'app-base', artifact.filename)], {stdio: 'inherit'});
        execFileSync(process.execPath, [path.join(sourceDirectory, 'migrate-macro-blocks.mjs'), appRoot,
          player, path.join(generated, lock.blocks.path)], {stdio: 'inherit'});
      }
      return await Promise.all(formats.map(({project}) => readFile(path.join(generated, lock[project].path))));
    } finally {
      if (!previewDirectory) await rm(generated, {recursive: true, force: true});
    }
  }
  const inputs = await buildInputs();

  const publicSourceFiles = [
    'manju-kowai.k4.yml', 'common-effects.k4.yml',
    'assets/dialogue/next-a.svg', 'assets/dialogue/next-b.svg', 'assets/narration-panel.svg',
  ];
  for (const pattern of ['assets-*.k4.yml', 'actors.k4.yml', 'styles.k4.yml', 'scene-*.k4.yml'])
    for await (const file of glob(pattern, {cwd: sourceDirectory})) publicSourceFiles.push(file);

  await mkdir(path.join(outputDirectory, 'assets/dialogue'), {recursive: true});
  await Promise.all([
    cp(path.join(sourceDirectory, 'tracks'), path.join(outputDirectory, 'tracks'), {recursive: true}),
    ...formats.map(async ({project: key}, index) => {
      const project = lock[key];
      const sb3 = inputs[index]!;
      const projectEntry = unzipSync(sb3)['project.json'];
      assert(projectEntry, `${project.path} must contain project.json.`);
      const scratch = JSON.parse(strFromU8(projectEntry)) as {
        extensionURLs: {manjupose: string; kubohiroyakamishibai4?: string};
        turboWarpPlus: {extensions: unknown[]};
        extensionStorage: {kubohiroyakamishibai4: {components: {kubohiroyakamishibairuntime4: {
          sourceDocuments: {files: Record<string, {source: string}>};
        }}}};
        targets: {
          isStage: boolean;
          blocks: Record<string, {
            opcode?: string;
            next?: string | null;
            parent?: string | null;
            fields?: {DOCUMENT?: [string, ...unknown[]]};
            inputs?: {MODEL_URL?: [number, [number, string]]; MODEL_FILES?: [number, [number, string]]};
          }>;
        }[];
      };
      const expected = key === 'blocks' ? authoring : playback;
      assert.deepEqual(scratch.turboWarpPlus.extensions, [expected.spec]);
      assert(!scratch.extensionURLs.kubohiroyakamishibai4);
      const stage = scratch.targets.find(({isStage}) => isStage);
      assert(stage, `${project.path} must have a Stage.`);
      const poseBundle = Buffer.from(scratch.extensionURLs.manjupose.split(',')[1]!, 'base64');
      assert.equal(createHash('sha256').update(poseBundle).digest('hex'), provenance.poseParticipation.sha256,
        `${project.path} must use the recorded pose extension.`);
      if (previewDirectory) {
        const {files} = scratch.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4.sourceDocuments;
        for (const pattern of ['*.k4.yml', 'tracks/**/*.k4.yml']) {
          for await (const file of glob(pattern, {cwd: sourceDirectory})) {
            assert.equal(files[file.split(path.sep).join('/')]?.source, await readFile(path.join(sourceDirectory, file), 'utf8'),
              `${project.path} must contain the current ${file}.`);
          }
        }
      }
      const offer = stage.blocks.manjuPoseOfferAction?.inputs;
      assert.equal(offer?.MODEL_URL?.[1]?.[1], classifier.url,
        `${project.path} must use the declared classifier when the camera is enabled.`);
      assert.equal(offer?.MODEL_FILES?.[1]?.[1], JSON.stringify(classifierBrowserFiles(currentClassifier)),
        `${project.path} must pin the classifier files used in the browser.`);
      if (key === 'blocks') {
        const blocks = Object.values(stage.blocks);
        const documents = blocks.filter((block) => block?.opcode?.endsWith('__embeddedYaml'));
        // App 4.0.119 keeps settings and actors under the settings hat of their document, so a
        // document of settings only has its body there and an empty script hat.
        const settings = blocks.filter((block) => block?.opcode?.endsWith('__embeddedYamlConfig'));
        assert(settings.length > 0 && settings.every(({next}) => next),
          'The story must keep its settings under settings hats.');
        const settingsDocuments = new Set(settings.map(({fields}) => fields?.DOCUMENT?.[0]));
        assert.equal(settingsDocuments.size, settings.length, 'A document must have one settings hat.');
        assert(documents.length > 0 && documents.every(({next, fields}) =>
          next || settingsDocuments.has(fields?.DOCUMENT?.[0])),
          'Author the YAML documents as native blocks before migrating the macro runtime.');
        for (const block of blocks.filter(({opcode}) => /__(?:actor|asset)$/u.test(opcode ?? ''))) {
          let top = block;
          while (top.parent) top = stage.blocks[top.parent]!;
          assert(top.opcode?.endsWith('__embeddedYamlConfig'),
            'Actors and assets must be under a settings hat, not in the script.');
        }
        assert(blocks.some((block) => block?.opcode?.endsWith('__scene')),
          'The block SB3 must contain editable scene blocks.');
        if (previewDirectory) {
          for (const name of ['localizationTrack', 'localizedLine', 'localizedLabel'])
            assert(blocks.some(block => block.opcode?.endsWith('__' + name)), `Missing editable ${name} blocks.`);
        }
      }
      const arranged = arrangeSb3(sb3);
      const record = {path: project.path, size: arranged.length, sha256: createHash('sha256').update(arranged).digest('hex')};
      if (previewDirectory || writeLock) {
        lock[key] = record;
      } else {
        assert.deepEqual(record, project, `${project.path} after arrangement differs from its artifact lock.`);
      }
      await writeFile(path.join(outputDirectory, project.path), arranged);
    }),
    ...['LICENSES.md', 'card-scenes.gif'].map((file) =>
      copyFile(path.join(storyDirectory, file), path.join(outputDirectory, file)),
    ),
    ...publicSourceFiles.map((file) =>
      copyFile(path.join(sourceDirectory, file), path.join(outputDirectory, file)),
    ),
    copyFile(path.join(sourceDirectory, 'pose/THIRD_PARTY_NOTICES.md'), path.join(outputDirectory, 'THIRD_PARTY_NOTICES.md')),
    cp(path.join(storyDirectory, 'card-scenes'), path.join(outputDirectory, 'card-scenes'), {recursive: true}),
  ]);

  const archive: Record<string, Uint8Array> = {};
  const files: string[] = [];
  for await (const file of glob('**/*', {
    cwd: sourceDirectory,
    exclude: ['node_modules', 'node_modules/**', 'pose/extension.bundle.js', 'assets/music', 'assets/music/**'],
    withFileTypes: true,
  })) {
    if (file.isFile()) files.push(path.relative(sourceDirectory, path.join(file.parentPath, file.name)));
  }
  for (const file of files.sort()) archive[file.split(path.sep).join('/')] = await readFile(path.join(sourceDirectory, file));
  archive['LICENSE'] = await readFile(path.join(projectRoot, 'LICENSE'));
  archive['LICENSES.md'] = await readFile(path.join(storyDirectory, 'LICENSES.md'));
  archive['THIRD_PARTY_NOTICES.md'] = archive['pose/THIRD_PARTY_NOTICES.md']!;
  const pose = provenance.poseParticipation;
  for (const format of formats) {
    const web = await buildPackagedWeb({
      runtimeSource: (format.project === 'blocks' ? authoring : playback).source,
      inputSb3Path: path.join(outputDirectory, lock[format.project].path),
      outputSampleDirectory: outputDirectory,
      rawWebConfig: {
        enabled: true,
        inputProfile: 'dsl4-workshop',
        outputDirectory: format.outputDirectory,
        outputFilename: 'index.html',
        maxOutputBytes: 64 * 1024 * 1024,
        scriptMode: 'embedded',
        assets: 'embedded-project',
        audioUnlock: {enabled: false},
        packager: {
          package: '@turbowarp/packager',
          version: '3.13.0',
          options: {
            target: 'html',
            autoplay: true,
            app: {windowTitle: 'まんじゅうこわい | TurboWarp紙芝居'},
            cloudVariables: {mode: 'disabled'},
          },
        },
        allowedOnlineDependencies: [
          {urlPrefix: new URL('./', pose.modelFiles[0]!.url).href, purpose: 'ポーズの骨格推定モデル'},
          {urlPrefix: classifier.url, purpose: '学習済みポーズ分類モデルの版付きRelease'},
          {urlPrefix: classifier.browserUrl, purpose: 'SHA-256固定の分類モデルのブラウザー用配布先'},
        ],
        runtimeCapabilities: [{capability: 'camera', purpose: '任意のポーズ参加'}],
      },
    });
    assert(web.enabled);
    const {path: filename, size, sha256} = web.output;
    const record = {path: filename, size, sha256};
    if (previewDirectory || writeLock) lock[format.web] = record;
    else assert.deepEqual(record, lock[format.web]);
  }
  const outputs = formats.flatMap(({project, web}) => [lock[project], lock[web]]);
  if (previewDirectory || writeLock) provenance.outputs = outputs;
  else assert.deepEqual(outputs, provenance.outputs);

  const provenanceBytes = Buffer.from(`${JSON.stringify(provenance, null, 2)}\n`);
  const lockBytes = Buffer.from(`${JSON.stringify(lock, null, 2)}\n`);
  archive['build-provenance.json'] = provenanceBytes;
  await Promise.all([
    writeFile(path.join(outputDirectory, 'build-provenance.json'), provenanceBytes),
    writeFile(path.join(outputDirectory, lockFilename), lockBytes),
    writeFile(path.join(outputDirectory, 'manju-kowai-source.zip'), zipSync(archive, {mtime: new Date(1980, 0, 1)})),
  ]);
  if (writeLock) {
    await writeFile(path.join(sourceDirectory, 'build-provenance.json'), provenanceBytes);
    await writeFile(path.join(storyDirectory, lockFilename), lockBytes);
  }
  return lock.runtime.version;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const output = args.find((arg) => !arg.startsWith('--'));
  const outputDirectory = path.resolve(output ?? path.join(projectRoot, '.tmp/work-packages/manju-kowai'));
  const previewDirectory = args.find(arg => arg.startsWith('--preview='))?.slice('--preview='.length);
  await buildManjuKowai(outputDirectory, {fetchAssets: true, writeLock: args.includes('--write-lock'), previewDirectory});
}
