import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {readPreviousEditions} from './previous-pages.ts';
import {readThumbnailGallery} from './thumbnail-gallery.ts';
import {publishPoseModels} from './publish-pose-models.ts';
import {currentClassifier} from '../stories/manju-kowai/source/pose/classifier-release.mjs';
import {projectRoot} from './app-dependency.ts';

import {buildManjuKowai} from 'turbowarp-kamishibai-samples-manju-kowai';

const site = path.join(projectRoot, 'site');
const publish = JSON.parse(await readFile(path.join(site, 'publication.json'), 'utf8')) as {
  title: string;
  story: string;
  edition: string;
  publicUrl: string;
  appVersion: string;
};
const lock = JSON.parse(await readFile(
  path.join(projectRoot, 'stories/manju-kowai/dsl4-artifacts.lock.json'), 'utf8',
)) as {
  runtime: {version: string};
  output: {sha256: string};
  blocks: {sha256: string};
};
const identity = createHash('sha256').update(lock.output.sha256 + lock.blocks.sha256).digest('hex').slice(0, 8);
assert.equal(publish.appVersion, lock.runtime.version);
assert.equal(publish.edition, `editions/app-${publish.appVersion}-${identity}`);
assert.equal(new URL(publish.publicUrl).pathname,
  `/turbowarp-kamishibai-samples-manju-kowai/${publish.edition}/stories/${publish.story}/`);

const previousEditions = await readPreviousEditions(projectRoot);
const previousEditionItems = [...previousEditions].reverse().map(({edition, archive}) => {
  assert(archive, `${edition} has no published archive; run pnpm previous-pages:publish.`);
  const megabytes = Math.round(archive.size / 1e6);
  return `<li><a href="${archive.url}">${path.posix.basename(edition)}</a>`
    + `<span class="work-formats__note">ZIP ${megabytes} MB・sha256 ${archive.sha256.slice(0, 12)}…</span></li>`;
}).join('\n          ');

const thumbnails = await readThumbnailGallery(projectRoot);
const pages = path.join(projectRoot, 'dist/pages');
const edition = path.join(pages, publish.edition);
const story = path.join(edition, 'stories', publish.story);
const encodedWorkUrl = encodeURIComponent(publish.publicUrl);
const details = (await readFile(path.join(site, 'details.html'), 'utf8'))
  .replaceAll('{{edition}}', publish.edition)
  .replaceAll('{{thumbnailPath}}', thumbnails.href)
  .replaceAll('{{storyPath}}', `${publish.edition}/stories/${publish.story}/`)
  .replaceAll('{{encodedWorkUrl}}', encodedWorkUrl)
  .replaceAll('{{appVersion}}', publish.appVersion)
  .replaceAll('{{previousEditions}}', previousEditionItems)
  .replaceAll('{{classifierReleaseUrl}}', currentClassifier.releaseUrl.replace('/download/', '/tag/').replace(/\/$/u, ''));
const storyHtml = (await readFile(path.join(site, 'story.html'), 'utf8'))
  .replaceAll('{{encodedWorkUrl}}', encodedWorkUrl)
  .replaceAll('{{appVersion}}', publish.appVersion);
await rm(pages, {recursive: true, force: true});
await cp(path.join(site, 'thumbnail-history'), path.join(pages, 'media'), {recursive: true});
await Promise.all([thumbnails.publish(pages), publishPoseModels(pages), buildManjuKowai(story)]);

await Promise.all([
  writeFile(path.join(story, 'index.html'), storyHtml),
  copyFile(path.join(site, 'site-shell.css'), path.join(edition, 'site-shell.css')),
  copyFile(path.join(site, 'favicon.png'), path.join(edition, 'favicon.png')),
  copyFile(path.join(site, 'publication.json'), path.join(edition, 'publication.json')),
  copyFile(path.join(site, 'previous-pages.json'), path.join(edition, 'previous-pages.json')),
  copyFile(path.join(projectRoot, 'LICENSE'), path.join(edition, 'LICENSE')),
  writeFile(path.join(pages, '.nojekyll'), ''),
  writeFile(path.join(pages, 'index.html'), details),
]);

for (const [html, directory] of [[storyHtml, story], [details, pages]] as const) {
  for (const match of html.matchAll(/(?:href|src|srcset)="([a-z0-9./-]+)"/giu)) {
    const relative = match[1]!;
    const target = path.join(directory, relative.endsWith('/') ? relative + 'index.html' : relative);
    assert((await stat(target)).isFile(), `Missing public file ${relative}`);
  }
}
