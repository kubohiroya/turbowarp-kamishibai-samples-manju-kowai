import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, cp, glob, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {strFromU8, unzipSync, zipSync} from 'fflate';

import {projectRoot} from '../../scripts/app-dependency.ts';
import {arrangeSb3} from '../../scripts/arrange-sb3.ts';
import {buildPackagedWeb} from '../../scripts/build-packaged-web.ts';
import {fetchSb3Assets} from '../../scripts/sb3-assets.ts';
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
    app: {version: string; commit: string};
    outputs: Artifact[];
    poseParticipation: {sha256: string; modelFiles: {url: string}[]; classifier: {url: string; browserUrl: string; verifiedFiles: {name: string; sha256: string; size: number; url: string}[]}};
  };
  assert.equal(lock.runtime.version, provenance.app.version);
  assert.equal(lock.runtime.commit, provenance.app.commit);
  const classifier = provenance.poseParticipation.classifier;
  if (previewDirectory || writeLock) {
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

  if (fetchAssets && !previewDirectory) {
    const storyPath = path.relative(projectRoot, storyDirectory).split(path.sep).join('/');
    await fetchSb3Assets({paths: formats.map(({project}) => path.posix.join(storyPath, lock[project].path))});
  }

  const publicSourceFiles = [
    'manju-kowai.k4.yml', 'common-effects.k4.yml',
    'assets/dialogue/next-a.svg', 'assets/dialogue/next-b.svg', 'assets/narration-panel.svg',
  ];
  for (const pattern of ['assets-*.k4.yml', 'actors.k4.yml', 'styles.k4.yml', 'scene-*.k4.yml'])
    for await (const file of glob(pattern, {cwd: sourceDirectory})) publicSourceFiles.push(file);

  await mkdir(path.join(outputDirectory, 'assets/dialogue'), {recursive: true});
  await Promise.all([
    cp(path.join(sourceDirectory, 'tracks'), path.join(outputDirectory, 'tracks'), {recursive: true}),
    ...formats.map(async ({project: key}) => {
      const project = lock[key];
      const sb3 = await readFile(path.join(previewDirectory ?? storyDirectory, project.path));
      const projectEntry = unzipSync(sb3)['project.json'];
      assert(projectEntry, `${project.path} must contain project.json.`);
      const scratch = JSON.parse(strFromU8(projectEntry)) as {
        extensionURLs: {manjupose: string};
        extensionStorage: {kubohiroyakamishibai4: {components: {kubohiroyakamishibairuntime4: {
          sourceDocuments: {files: Record<string, {source: string}>};
        }}}};
        targets: {
          isStage: boolean;
          blocks: Record<string, {
            opcode?: string;
            next?: string | null;
            inputs?: {MODEL_URL?: [number, [number, string]]; MODEL_FILES?: [number, [number, string]]};
          }>;
        }[];
      };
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
        assert(documents.length > 0 && documents.every(({next}) => next),
          'Author the YAML documents as native blocks before migrating the macro runtime.');
        assert(blocks.some((block) => block?.opcode?.endsWith('__scene')),
          'The block SB3 must contain editable scene blocks.');
        if (previewDirectory) {
          for (const name of ['localizationTrack', 'localizedLine', 'localizedLabel'])
            assert(blocks.some(block => block.opcode?.endsWith('__' + name)), `Missing editable ${name} blocks.`);
        }
      }
      const arranged = arrangeSb3(sb3);
      const record = {path: project.path, size: arranged.length, sha256: createHash('sha256').update(arranged).digest('hex')};
      // The previous release may still be the input until the arranged SB3 is published.
      const inputMatches = sb3.length === project.size && createHash('sha256').update(sb3).digest('hex') === project.sha256;
      if (previewDirectory || (writeLock && inputMatches)) {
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
    for (const {project} of formats) {
      const {path: filename} = lock[project];
      await copyFile(path.join(outputDirectory, filename), path.join(storyDirectory, filename));
    }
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
