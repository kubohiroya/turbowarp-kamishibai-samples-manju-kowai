import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  archiveName,
  manifestFilename,
  readPreviousEditions,
  releaseTag,
  writePreviousEditions,
  type PreviousEdition,
} from './previous-pages.ts';

const repository = 'https://github.com/kubohiroya/turbowarp-kamishibai-samples-manju-kowai.git';
const digest = 'a'.repeat(64);
const commit = 'b'.repeat(40);

function entry(overrides: Partial<PreviousEdition> = {}): PreviousEdition {
  const edition = overrides.edition ?? 'editions/app-4.0.78-adbe07b9';
  return {
    repository,
    ref: `legacy/pages-${path.posix.basename(edition)}`,
    commit,
    edition,
    archive: {
      name: archiveName(edition),
      size: 178_800_000,
      sha256: digest,
      url: `https://github.com/kubohiroya/turbowarp-kamishibai-samples-manju-kowai/releases/download/pages-20261208-0123abcd/${archiveName(edition)}`,
    },
    ...overrides,
  };
}

async function withManifest(
  editions: readonly unknown[],
  body: (root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'previous-pages-test-'));
  try {
    await mkdir(path.join(root, path.dirname(manifestFilename)), {recursive: true});
    await writeFile(path.join(root, manifestFilename), JSON.stringify(editions, null, 2));
    await body(root);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

test('reads editions whose archives are recorded, and those not published yet', async () => {
  const published = entry();
  const pending = entry({edition: 'media/card-scenes-4f9aa2fc19786e06', archive: undefined});
  await withManifest([pending, published], async (root) => {
    const editions = await readPreviousEditions(root);
    assert.deepEqual(editions.map(({edition}) => edition), [pending.edition, published.edition]);
    assert.equal(editions[0]!.archive, undefined);
    assert.equal(editions[1]!.archive!.name, 'pages-app-4.0.78-adbe07b9.zip');
  });
});

test('refuses a record that would publish bytes nobody can verify', async () => {
  const cases: [string, unknown, RegExp][] = [
    [
      'an edition outside the published shapes',
      {...entry(), edition: 'editions/app-9.9.9'},
      /not a published edition path/u,
    ],
    [
      'a snapshot branch that is not the edition\'s',
      entry({ref: 'legacy/pages-other'}),
      /ref must name its own snapshot branch/u,
    ],
    ['a commit that is not a full object name', entry({commit: 'abc'}), /commit must be a full object name/u],
    ['another repository', entry({repository: 'https://github.com/kubohiroya/other.git'}), /repository/u],
    [
      'an archive named after another edition',
      entry({archive: {...entry().archive!, name: 'pages-samples-d316974.zip'}}),
      /archive\.name/u,
    ],
    ['an empty archive', entry({archive: {...entry().archive!, size: 0}}), /archive\.size/u],
    ['a truncated digest', entry({archive: {...entry().archive!, sha256: 'abc'}}), /archive\.sha256/u],
    [
      'a URL outside this repository\'s pages-* releases',
      entry({archive: {...entry().archive!, url: 'https://example.org/pages-app-4.0.78-adbe07b9.zip'}}),
      /archive\.url/u,
    ],
    ['the same edition twice', null, /listed twice/u],
  ];
  for (const [name, record, expected] of cases) {
    const editions = record === null ? [entry(), entry()] : [record];
    await withManifest(editions, async (root) => {
      await assert.rejects(readPreviousEditions(root), expected, name);
    });
  }
});

test('writes the manifest back in order, ready to commit', async () => {
  const editions = [entry({edition: 'editions/samples-d316974'}), entry()];
  await withManifest([], async (root) => {
    await writePreviousEditions(editions, root);
    const written = await readFile(path.join(root, manifestFilename), 'utf8');
    assert(written.endsWith('}\n]\n'), 'The manifest needs a trailing newline.');
    assert.deepEqual(await readPreviousEditions(root), editions);
  });
});

test('names a release after the day and the archives it carries', () => {
  const date = new Date('2026-12-08T01:23:45Z');
  const tag = releaseTag([{name: archiveName('editions/app-4.0.78-adbe07b9'), sha256: digest}], date);
  assert.match(tag, /^pages-20261208-[a-f0-9]{8}$/u);
  assert.notEqual(
    tag,
    releaseTag([{name: archiveName('editions/app-4.0.78-adbe07b9'), sha256: 'c'.repeat(64)}], date),
  );
});
