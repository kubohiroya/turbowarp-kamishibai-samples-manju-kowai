import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {parse} from 'yaml';
import {poseGuideArtwork, poseRecognition} from '../stories/manju-kowai/source/pose/guides.mjs';

const source = new URL('../stories/manju-kowai/source/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, source), 'utf8');
const story = parse(read('manju-kowai.k4.yml'));
const scenes = JSON.parse(read('story-text.json'));
const clean = (text: string) => text.replace(/\s|\u2060|▼/gu, '');

function track(locale: string) {
  const entry = story.localization.tracks[locale];
  const modules = parse(read(entry)).include.map((file: string) =>
    parse(readFileSync(new URL(file, new URL(entry, source)), 'utf8')));
  return Object.assign({}, ...modules);
}

test('the audience can copy four poses in both languages, or play without a camera', () => {
  assert.deepEqual(story.recognition, poseRecognition);
  assert.equal(story.recognition.camera, 'optional');
  assert.equal(story.recognition.navigation.allowSkip, true);
  const actors = Object.keys(poseGuideArtwork);
  assert.deepEqual(story.recognition.feedback.dimOthers.actors, actors);
  const {assets} = parse(read('assets-images.k4.yml'));
  const awaited: string[] = [];
  for (const {id} of scenes) {
    JSON.stringify(parse(read('scene-' + id + '.k4.yml')).scenes[id], (key, value) => {
      if (key.endsWith('.pose')) {
        assert.deepEqual(value, {steps: [{pose: key.slice(0, -'.pose'.length)}]});
        awaited.push(value.steps[0].pose);
      }
      return value;
    });
  }
  assert.deepEqual(awaited, actors);
  for (const actor of actors)
    assert.equal(assets[story.recognition.feedback.guides[actor].image].kind, 'image');
  for (const locale of ['ja', 'en']) {
    const {poseGuides} = track(locale);
    assert.deepEqual(Object.keys(poseGuides), [...actors, 'Other']);
    for (const actor of actors) {
      assert.deepEqual(Object.keys(poseGuides[actor]), ['label', 'title', 'hint', 'imageAlt']);
      for (const text of Object.values<string>(poseGuides[actor]))
        assert.equal(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text), locale === 'ja', text);
    }
  }
});

test('the subtitle menu has localized headings and five numbered choices', () => {
  const actions = parse(read('scene-settings.k4.yml')).scenes.settings;
  const labels = Object.fromEntries(actions.flatMap((action: Record<string, {labelId: string}>) =>
    Object.entries(action).filter(([key]) => key.endsWith('.setText'))
      .map(([key, value]) => [key.split('.')[0], value.labelId])));
  assert.equal(labels.MenuGenre, 'genre');
  assert.equal(labels.MenuTitle, 'title');
  assert.equal(labels.MenuHint, 'hint');
  for (const mode of ['Bottom', 'Bubble', 'Left', 'Intertitle', 'Hidden']) {
    assert.equal(labels['Menu' + mode], 'Mode' + mode);
    const y = (actor: string) => actions.find((a: Record<string, unknown>) => a[actor + '.show'])[actor + '.show'].y;
    assert.equal(y('Menu' + mode), y('Mode' + mode));
  }
  for (const locale of ['ja', 'en']) {
    const settings = track(locale).labels.settings;
    assert.deepEqual(Object.keys(settings).sort(), Object.values(labels).sort());
    for (const text of Object.values<string>(settings)) {
      assert.match(text, locale === 'en' ? /^[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u : /[\p{Script=Han}]/u);
    }
  }
});

test('Japanese and English tracks cover the same narration and speakers in every caption mode', () => {
  assert.equal(story.localization.default, 'ja');
  const ja = track('ja');
  const en = track('en');
  for (const {id, cues} of scenes) {
    const actions = parse(read('scene-' + id + '.k4.yml')).scenes[id];
    const lines: string[] = [];
    const labels: string[] = [];
    JSON.stringify(actions, (key, value) => {
      if (key === 'lineId') lines.push(value);
      if (key === 'labelId') labels.push(value);
      return value;
    });
    for (const language of [ja, en]) {
      assert.deepEqual(Object.keys(language.lines[id]), lines);
      assert.deepEqual(new Set(Object.keys(language.labels[id])), new Set(labels));
    }
    for (const [index, cue] of cues.entries()) {
      if (!cue.text) continue;
      const key = 'cue' + (index + 1);
      assert.equal(labels.filter(label => label === key).length, 2);
      assert(labels.includes(key + 'Side'));
      assert.equal(ja.labels[id][key], cue.text + '▼');
      const caption = en.labels[id][key];
      assert.equal(clean(en.labels[id][key + 'Side']), clean(caption));
      assert.doesNotMatch(caption, /[\p{Script=Hiragana}\p{Script=Han}\p{Script=Katakana}]/u);
      const narration = cue.kind === 'narration';
      const speeches = narration ? [cue.text] : Array.from(cue.text.matchAll(/「([^」]+)」/gu), (m: RegExpMatchArray) => m[1]);
      const translations = narration ? [cue.en] : cue.en;
      assert.equal(translations.length, speeches.length);
      for (const [i, speech] of speeches.entries()) {
        const line = narration ? key : key + 'Speech' + (i + 1);
        assert.equal(clean(ja.lines[id][line].subtitle), clean(speech));
        assert.equal(clean(en.lines[id][line].subtitle), clean(translations[i]));
        assert(clean(caption).includes(clean(translations[i])));
      }
    }
  }
});
