/**
 * Open an embedded story as blocks: do for every document of the SB3 what the editor's
 * "Block view" does for one, so the work opens with its script and subtitles as blocks.
 *
 * The App has no command for this, so the conversion its editor uses is imported from the pinned
 * App. The embedded YAML stays the source of playback and is not changed: this step fails unless
 * the App reads exactly the same text back from the blocks.
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

interface RuntimeComponent {
  source: {text: string};
  sourceDocuments: {entryPath: string; files: Record<string, {source: string}>};
  editorViews?: {views?: Record<string, {activeKind?: string}>};
}

export interface EmbeddedStoryProject {
  targets: {
    isStage: boolean;
    blocks: Record<string, {
      opcode?: string;
      next?: string | null;
      topLevel?: boolean;
      inputs?: Record<string, unknown[]>;
      fields?: Record<string, unknown[]>;
    }>;
  }[];
  extensionStorage?: Record<string, {components?: Record<string, unknown>}>;
}

/** The runtime component that carries the embedded story. */
export function storyComponent(project: EmbeddedStoryProject): RuntimeComponent {
  const component = project.extensionStorage?.kubohiroyakamishibai4?.components
    ?.kubohiroyakamishibairuntime4 as RuntimeComponent | undefined;
  assert(component?.sourceDocuments, 'The SB3 must embed its source documents.');
  return component;
}

/** Every document must open as script blocks; one left as YAML would look like a missing script. */
export function assertShownAsBlocks(project: EmbeddedStoryProject): void {
  const {sourceDocuments, editorViews} = storyComponent(project);
  const documents = Object.keys(sourceDocuments.files);
  const kinds = Object.values(editorViews?.views ?? {}).map(({activeKind}) => activeKind);
  assert.deepEqual(kinds, documents.map(() => 'schema-blocks'),
    'Every document of the story must open as blocks.');
  // A document shows its body under its script hat, its settings hat, or both.
  const shown = new Set(project.targets.flatMap(({blocks}) => Object.values(blocks))
    .filter(({opcode, next}) => /__embeddedYaml(?:Config)?$/u.test(opcode ?? '') && next)
    .map(({fields}) => fields?.DOCUMENT?.[0]));
  assert.equal(shown.size, documents.length, 'Every document of the story must have blocks on the Stage.');
}

export async function showScriptAsBlocks(archive: Uint8Array, appRoot: string): Promise<Buffer> {
  const load = (name: string) => import(pathToFileURL(path.join(appRoot, 'dist/dsl4', name)).href);
  const [views, provider, graphs, identity, production, state] = await Promise.all([
    'embedded-yaml-graph-views.js', 'embedded-yaml-graph-provider.js', 'embedded-yaml-source-graph.js',
    'embedded-yaml-identity.js', 'production-source-frontend.js', 'embedded-yaml-view-state.js',
  ].map(load));
  const frontend = production.createDsl4ProductionSourceFrontend(
    JSON.parse(await readFile(path.join(appRoot, 'schema/dsl-4.schema.json'), 'utf8')),
    {localizedStoryEnabled: true},
  );
  const files = unzipSync(archive);
  const project = JSON.parse(strFromU8(files['project.json']!)) as EmbeddedStoryProject;
  const before = structuredClone(storyComponent(project));
  const graph = graphs.readEmbeddedYamlSourceGraphRecord(before.sourceDocuments);
  // The editor converts a whole project at once; a story of one document has its own conversion.
  const [convert, kind] = Object.keys(graph.files).length > 1
    ? [views.buildKamishibaiGraphProjectViewCandidate, identity.kamishibaiProjectSchemaRepresentation]
    : [views.buildKamishibaiGraphDocumentViewCandidate, 'schema-blocks'];
  const {project: converted} = await convert({
    project,
    source: graph.files[graph.entryPath].source,
    reference: {
      providerId: identity.kamishibaiEmbeddedYamlProviderId,
      documentId: graphs.sourceGraphDocumentId(graph, graph.entryPath),
    },
    request: {kind, direction: 'from-source'},
  }, {
    frontend,
    replaceSource: (candidate: unknown, id: string, source: string, related?: Record<string, string>) =>
      provider.replaceGraphDocumentSource(candidate, id, source, frontend, true, related),
  }) as {project: EmbeddedStoryProject};
  // The App's own start check: it reads every block view back and compares it with the YAML.
  state.assertKamishibaiDocumentSourceReady(converted);
  assertShownAsBlocks(converted);
  const {editorViews: _views, ...after} = storyComponent(converted);
  const {editorViews: _none, ...unchanged} = before;
  assert.deepEqual(after, unchanged, 'Showing the script as blocks must not change the story.');
  files['project.json'] = strToU8(JSON.stringify(converted));
  return Buffer.from(zipSync(files, {mtime: new Date(1980, 0, 1)}));
}
