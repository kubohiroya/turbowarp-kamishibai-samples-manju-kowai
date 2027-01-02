import {cleanUpSb3Archive} from '@kubohiroya/sb3-toolchain';

import {loadWorkSb3} from './app-dependency.ts';

/** Arrange every target, then put the script of each document beside its settings. */
export async function sb3Arranger(appRoot: string): Promise<(archive: Uint8Array) => Buffer> {
  const {placeSettingsHatsInSb3} = await loadWorkSb3(appRoot);
  return (archive) => placeSettingsHatsInSb3(cleanUpSb3Archive(archive).archive);
}
