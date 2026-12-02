import {cleanUpSb3Archive} from '@kubohiroya/sb3-toolchain';

/** Arrange scripts on the Stage and every sprite before the archive is distributed. */
export function arrangeSb3(archive: Uint8Array): Buffer {
  return Buffer.from(cleanUpSb3Archive(archive).archive);
}
