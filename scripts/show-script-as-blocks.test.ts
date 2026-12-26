import assert from 'node:assert/strict';
import {test} from 'node:test';

import {assertShownAsBlocks, type EmbeddedStoryProject} from './show-script-as-blocks.ts';

const prefix = 'kubohiroyakamishibai4_kubohiroyakamishibairuntime4__';

/** A story of two documents: one shown under its script hat, one under its settings hat. */
function story() {
  const views: Record<string, {activeKind: string}> = {
    main: {activeKind: 'schema-blocks'},
    actors: {activeKind: 'schema-blocks'},
  };
  const project: EmbeddedStoryProject = {
    targets: [{
      isStage: true,
      blocks: {
        main: {opcode: `${prefix}embeddedYaml`, topLevel: true, next: 'scene', fields: {DOCUMENT: ['main']}},
        scene: {opcode: `${prefix}scene`, next: null},
        actors: {opcode: `${prefix}embeddedYaml`, topLevel: true, next: null, fields: {DOCUMENT: ['actors']}},
        settings: {opcode: `${prefix}embeddedYamlConfig`, topLevel: true, next: 'actor', fields: {DOCUMENT: ['actors']}},
        actor: {opcode: `${prefix}actor`, next: null},
      },
    }],
    extensionStorage: {kubohiroyakamishibai4: {components: {kubohiroyakamishibairuntime4: {
      source: {text: ''},
      sourceDocuments: {entryPath: 'main.k4.yml', files: {'main.k4.yml': {source: ''}, 'actors.k4.yml': {source: ''}}},
      editorViews: {views},
    }}}},
  };
  return {project, views};
}

test('すべての文書がブロックで開く SB3 を受け入れる', () => {
  assertShownAsBlocks(story().project);
});

test('YAML のまま残った文書があれば、配布前に止める', () => {
  const {project, views} = story();
  views.actors!.activeKind = 'source';
  assert.throws(() => assertShownAsBlocks(project), /must open as blocks/u);
  delete views.actors;
  assert.throws(() => assertShownAsBlocks(project), /must open as blocks/u);
});

test('ブロックがつながっていない文書があれば、配布前に止める', () => {
  const {project} = story();
  project.targets[0]!.blocks.settings!.next = null;
  assert.throws(() => assertShownAsBlocks(project), /must have blocks on the Stage/u);
});
