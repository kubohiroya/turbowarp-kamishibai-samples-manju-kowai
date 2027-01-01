import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

test('only official JS for the selected release can be referenced', async () => {
  const {pinnedRuntime, identifyRuntime} = await import('./release-runtime.ts');
  const {readAppRelease} = await import('./app-dependency.ts');
  const {version} = await readAppRelease();
  for (const profile of ['playback', 'narrative'] as const) {
    const spec = pinnedRuntime(version, profile);
    assert.equal(spec.source.type, 'remote-cacheable');
    assert(spec.source.url.includes('turbowarp-kamishibai-app@' + version + '/'));
    assert.deepEqual(identifyRuntime(version, spec.sha256), spec);
    assert.throws(() => pinnedRuntime('latest', profile));
    assert.throws(() => pinnedRuntime('4.0.999999', profile));
    assert.throws(() => identifyRuntime(version, '0'.repeat(64)));
  }
});

test('the work pages offer the story as one SB3, not one file per script view', async () => {
  // The editor shows the same embedded script as blocks or YAML. The block file stays published
  // for its existing URL, but the pages must not present it as another edition.
  for (const name of ['details.html', 'story.html']) {
    const html = await readFile(new URL('../site/' + name, import.meta.url), 'utf8');
    const files = new Set(Array.from(html.matchAll(/[a-z0-9.-]+\.sb3/gu), ([file]) => file));
    assert.deepEqual([...files], ['manju-kowai-4.0.sb3'], name);
    assert.doesNotMatch(html, /web-blocks|ブロック台本/u, name);
  }
});
