import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {PreviousEdition} from './previous-pages.ts';
import {releasePreviousEditions} from './release-previous-pages.ts';

const sha256 = 'a'.repeat(64);
const name = 'pages-app-4.0.1-1234567.zip';
const tag = 'pages-20261226-12345678';
const edition: PreviousEdition = {
  repository: 'https://github.com/owner/work.git',
  ref: 'legacy/pages-app-4.0.1-1234567',
  commit: 'b'.repeat(40),
  edition: 'editions/app-4.0.1-1234567',
  archive: {name, size: 10, sha256, url: `https://github.com/owner/work/releases/download/${tag}/${name}`},
};

/** Run against a pretend GitHub; returns the names reported and the writes that were made. */
async function release(view: object | Error, {checkOnly = false, built = sha256} = {}) {
  const writes: string[] = [];
  const names = await releasePreviousEditions({
    editions: [edition], target: 'c'.repeat(40), checkOnly,
    build: async () => ({filename: `/tmp/${name}`, size: 10, sha256: built}),
    run: async (_command, args) => {
      if (args[0] !== 'api') { writes.push(args.slice(0, 4).join(' ')); return ''; }
      if (view instanceof Error) throw view;
      return JSON.stringify(view);
    },
  });
  return {names, writes};
}
const notFound = Object.assign(new Error('failed'), {stderr: 'gh: Not Found (HTTP 404)\n'});

test('Release がなければ、記録と一致する ZIP で作る', async () => {
  assert.deepEqual(await release(notFound), {names: [name], writes: [`release create ${tag} /tmp/${name}`]});
});

test('確認だけのときは、何も書き込まない', async () => {
  assert.deepEqual(await release(notFound, {checkOnly: true}), {names: [name], writes: []});
});

test('Release にファイルがなければ添付し、あれば触らない', async () => {
  assert.deepEqual((await release({assets: []})).writes, [`release upload ${tag} /tmp/${name}`]);
  const asset = {name, size: 10, digest: `sha256:${sha256}`};
  assert.deepEqual(await release({assets: [asset]}), {names: [], writes: []});
});

test('記録と違うファイルや GitHub の障害では止める', async () => {
  await assert.rejects(release(notFound, {built: 'd'.repeat(64)}), /differs from its record/u);
  await assert.rejects(release({assets: [{name, size: 10, digest: `sha256:${'d'.repeat(64)}`}]}), /differs from its record/u);
  await assert.rejects(release(Object.assign(new Error('HTTP 503'), {stderr: 'HTTP 503'})), /503/u);
});
