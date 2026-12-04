import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {classifierReleases} from '../stories/manju-kowai/source/pose/classifier-release.mjs';

/** GitHub's release download redirects are not browser-CORS readable. Publish verified copies. */
export async function publishPoseModels(pages: string): Promise<void> {
  for (const {tag, releaseUrl, files} of classifierReleases) {
    assert.match(tag, /^pose-[A-Za-z0-9_-]+-[a-f0-9]{12}$/u);
    const identity = createHash('sha256').update(files.map(({sha256}) => sha256).join('')).digest('hex').slice(0, 12);
    assert(tag.endsWith(`-${identity}`), `${tag} differs from its file hashes.`);
    const verified = await Promise.all(files.map(async ({path: filename, size, sha256}) => {
      assert.match(filename, /^[a-zA-Z0-9_.-]+\.(?:json|bin)$/u);
      const url = new URL(filename, releaseUrl);
      const response = await fetch(url, {signal: AbortSignal.timeout(60_000)});
      assert(response.ok, `${url}: HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.length, size, `${url}: unexpected size`);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, `${url}: SHA-256 mismatch`);
      return {filename, bytes};
    }));
    const directory = path.join(pages, 'models', tag);
    await mkdir(directory, {recursive: true});
    await Promise.all(verified.map(({filename, bytes}) =>
      writeFile(path.join(directory, filename), bytes)));
  }
}
