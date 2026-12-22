import {strict as assert} from 'node:assert';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

import {cleanUpSb3Archive} from '@kubohiroya/sb3-toolchain';

import {estimateSize, placeSettingsHats} from './settings-hat-layout.ts';
import type {ScratchProject} from './scratch.ts';

// The same fixed timestamp as the SB3 toolchain's deterministic archives (local 1980-01-01).
const fixedZipTimestamp = new Date(1980, 0, 1, 0, 0, 0, 0);

/** Arrange scripts on the Stage and every sprite before the archive is distributed. */
export function arrangeSb3(archive: Uint8Array): Buffer {
  const arranged = cleanUpSb3Archive(archive).archive;
  const entries = unzipSync(arranged);
  const project = JSON.parse(strFromU8(entries['project.json']!)) as ScratchProject;
  const stage = project.targets.find((target) => target.isStage);
  assert(stage, 'The SB3 must have a Stage.');
  const {blocks} = stage;
  const places = placeSettingsHats(
    blocks,
    (id) => estimateSize(blocks, id),
    (id) => ({x: Number(blocks[id]!.x), y: Number(blocks[id]!.y)}),
  );
  if (!places) return Buffer.from(arranged);
  assert.equal(Object.keys(stage.comments ?? {}).length, 0, 'Moving Stage comments with their scripts is not supported.');
  for (const [id, point] of Object.entries(places)) Object.assign(blocks[id]!, point);
  entries['project.json'] = strToU8(`${JSON.stringify(project)}\n`);
  return Buffer.from(zipSync(entries, {level: 6, mtime: fixedZipTimestamp}));
}
