import {currentClassifier} from './pose/classifier-release.mjs';
import {poseGuideArtwork, poseGuides, poseRecognition} from './pose/guides.mjs';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {UnicodeLineBreakProvider, wrapText} from '@kubohiroya/turbowarp-bubble/composition';
import {createSvgTextLayoutComposition} from '@kubohiroya/turbowarp-svg-text/composition';
import {Document, isMap, visit} from 'yaml';
import musicCredit from './music-credit.json' with {type: 'json'};
import {layerBackdropName, layerCostumeName, pngSize} from './install-layers.mjs';
import {renderWallShadows, wallShadowActor, wallShadowLayer} from './wall-shadows.mjs';
import {imaginationActor, imaginationBackdrop, imaginationCuts, imaginationFrames, imaginationFrameName} from './imagination-assets.mjs';

const root = import.meta.dirname;
const assetsDir = path.join(root, 'assets');
const generated = path.join(assetsDir, 'subtitles');
mkdirSync(generated, {recursive: true});
const scenes = JSON.parse(readFileSync(path.join(root, 'story-text.json'), 'utf8'));
const layerLayout = JSON.parse(readFileSync(path.join(root, 'layer-layout.json'), 'utf8'));
const font = process.env.KAMISHIBAI_JAPANESE_FONT ??
  '/System/Library/Fonts/ヒラギノ丸ゴ ProN W4.ttc';
const dark = '#251b17';
const captionArtwork = {
  Bottom: {width: 784, height: 588, gravity: 'North', x: 0, y: 33},
  Left: {width: 768, height: 576, gravity: 'East', x: 48, y: 0},
};
const fearMotions = {
  Kichi: [{dx: 7, dy: 1, magnify: 1.028, seconds: 0.16}],
  Hachi: [{dy: 7, magnify: 1.025, seconds: 0.18}],
  Kuma: [{dx: 7, seconds: 0.22}, {dy: 5, magnify: 1.026, seconds: 0.22, delaySeconds: 0.11}],
  Matsu: [{dx: -5, seconds: 0.135}, {dy: -4, magnify: 0.975, seconds: 0.17, delaySeconds: 0.07}],
};
const modes = [
  ['Bottom', '画面下の字幕', 'Bottom subtitles', '1', 73],
  ['Bubble', '吹き出し', 'Speech bubbles', '2', 27],
  ['Left', '左縁の縦字幕', 'Left-side subtitles', '3', -19],
  ['Intertitle', '活動写真風', 'Silent film cards', '4', -65],
  ['Hidden', '字幕なし', 'No subtitles', '5', -111],
];

function magick(...args) {
  execFileSync('magick', args, {stdio: ['ignore', 'ignore', 'inherit']});
}

function annotate(x, y, size, text, color) {
  return ['-font', font, '-pointsize', String(size), '-stroke', 'none', '-fill', color, '-annotate', `+${x}+${y}`, text];
}

function backdrop(file) {
  return {kind: 'backdrop', file, bitmapResolution: 2};
}

function costume(target, file, bitmapResolution) {
  return {kind: 'costume', target, file, ...(bitmapResolution ? {bitmapResolution} : {})};
}

// Caption.setText uses horizontal rows. Transpose the Japanese columns, right to left.
function verticalCaption(text) {
  const punctuation = {'「':'﹁','」':'﹂','、':'︑','。':'︒','…':'︙','ー':'︱'};
  const columns = text.split('\n').reverse().map(line => Array.from(line));
  return Array.from({length: Math.max(...columns.map(column => column.length))}, (_, row) =>
    columns.map(column => punctuation[column[row]] ?? column[row] ?? '　').join('　')).join('\n');
}

function prepareStaticImages() {
  magick('-size','960x720','xc:black','-strip',path.join(generated,'blackout.png'));
  magick('-size','960x720','xc:white','-strip',path.join(generated,'whiteout.png'));
  magick('-size','960x720','xc:#241914',
    '(',path.join(assetsDir,'cover.jpg'),'-resize','402x302',')',
    '-geometry','+42+209','-composite','-gravity','NorthWest',
    '-quality','92',path.join(generated,'settings.jpg'));
  magick('-size','960x720','xc:#262321',
    '-fill','none','-stroke','#d8be91','-strokewidth','2',
    '-draw','rectangle 49,48 911,672',
    '-stroke','#9f865f','-strokewidth','1','-draw','rectangle 58,57 902,663',
    '-quality','93',path.join(generated,'intertitle.jpg'));
  for (const [id,,,detail] of modes) {
    const featured = id === 'Bottom';
    magick('-size','411x71','xc:none','-fill', featured ? '#e2b57c' : '#4b3227',
      '-stroke',featured ? '#efc792' : '#8d674f','-strokewidth','2',
      '-draw','roundrectangle 1,1 409,69 12,12','-gravity','NorthWest',
      ...annotate(359, 24, 18, detail, featured ? '#54321d' : '#e6c7a1'),
      '-define','png:color-type=6','-strip',path.join(generated,`mode-${id.toLowerCase()}.png`));
  }
}

function preparePoseGuides() {
  mkdirSync(path.join(assetsDir, 'pose-guides'), {recursive: true});
  for (const [pose, artwork] of Object.entries(poseGuideArtwork)) {
    magick(path.join(assetsDir, 'layers', artwork), '-trim', '+repage', '-resize', '240x240>', '-strip',
      path.join(assetsDir, 'pose-guides', `${pose.toLowerCase()}.png`));
  }
}

const stage = backdrop => ({stage: backdrop});
const wait = seconds => ({wait: seconds});
const show = (actor, skin, x, y, scale = 100) => ({[`${actor}.show`]: {skin, x, y, scale}});
const bringToFront = actor => ({[`${actor}.setLayer`]: 'front'});
const hide = actor => ({[`${actor}.hide`]: {}});
const setText = (labelId, style) => ({'Caption.setText': {labelId, style}});
const captionModeIs = mode => ({
  compare: {left: {variable: 'captionMode'}, operator: '==', right: mode},
});
const setLayout = value => ({setVariable: {name: 'captionLayout', value}});
const conditional = (condition, then, otherwise) => ({
  if: {
    condition, then, ...(otherwise ? {else: otherwise} : {}),
  }
});
const condition = (mode, then, otherwise) => conditional(captionModeIs(mode), then, otherwise);
const ref = (scope, field) => ({ref: `${scope}.${field}`});
const each = (as, items, actions) => ({forEach: {as, items, do: actions}});
const param = name => ({param: name});
const call = (macro, args) => ({include: {macro, ...(args ? {args} : {})}});
const overlayActor = 'TransitionOverlay';
const transparency = value => ({[`${overlayActor}.setTransparency`]: value});
const showOverlay = (skin, initialTransparency) => [call('showTransitionOverlay', {skin, initialTransparency})];
const fadeOverlay = (from, to, seconds) => transparency({from, to, seconds});
const stageFade = (effect, seconds, holdSeconds) =>
  ({transition: {effect, layer: 'overlay', seconds, ...(holdSeconds === undefined ? {} : {holdSeconds})}});

const nativeSize = [480, 360];
const bottomBandHeight = nativeSize[1] - captionArtwork.Bottom.height / 2;
const bottomCaptionY = (bottomBandHeight - nativeSize[1]) / 2;
const bottomCaptionBox = {width: 460, height: bottomBandHeight};
const intertitleCaptionBox = {width: 428, height: 300};

const commonEffects = {
  finishInlineCaption: {
    params: {seconds: 'number'},
    actions: [
      // The text and its inline indicator are already drawn by Caption.setText.
      {narration: {text: '\u2060', seconds: param('seconds'), styles: ['InlineCaptionAdvance'], waitFor: 'advance'}},
      hide('Caption'),
    ],
  },
  swayWallShadow: {
    params: {x: 'number', y: 'number'},
    actions: [
      {[`${wallShadowActor}.setTransparency`]: 0},
      {[`${wallShadowActor}.animate`]: {
        to: {x: param('x'), y: param('y'), transparency: 22},
        seconds: 3.2, easing: 'easeInOut', repeat: 20, alternate: true, background: true,
      }},
    ],
  },
  showTransitionOverlay: {
    params: {skin: 'string', initialTransparency: 'number'},
    actions: [
      transparency(param('initialTransparency')), show(overlayActor, param('skin'), 0, 0),
      bringToFront(overlayActor),
    ],
  },
};

const styles = {
  menuTitle: {background: '#00000000', color: '#FFF2DD', font: 'sans-serif', size: 134, align: 'center'},
  menuHint: {background: '#00000000', color: '#DBBA94', font: 'sans-serif', size: 77, align: 'center'},
  menuOption: {background: '#00000000', color: '#FFF2DD', font: 'sans-serif', size: 95, align: 'center'},
  menuDefault: {background: '#00000000', color: '#2C1C15', font: 'sans-serif', size: 95, align: 'center'},
  narration: {background: '#4A4A4A', color: '#FFF1D8', font: 'sans-serif', size: 115, align: 'center'},
  dialogue: {background: '#251B17', color: '#FFFBF3', font: 'sans-serif', size: 115, align: 'center'},
  side: {background: '#00000000', color: '#FFF2DD', font: 'sans-serif', size: 100, align: 'center'},
  bubble: {color: '#251B17', font: 'sans-serif', size: 95, align: 'center'},
  intertitle: {background: '#00000000', color: '#FFF1D8', font: 'serif', size: 135, align: 'center'},
  captionAdvanceBlank: {background: '#00000000', color: '#00000000', font: 'sans-serif', size: 50},
  credits: {background: '#00000000', color: '#FFF1D8', font: 'sans-serif', size: 108, align: 'center'},
};

const captionLayout = createSvgTextLayoutComposition();
for (const name of ['narration', 'dialogue', 'intertitle', 'side']) {
  const {background, color, font, size, align} = styles[name];
  captionLayout.defineStyle({name, backgroundColor: background, textColor: color, font, fontPercent: size, alignment: align});
}

function inlineCaptionScale(text, styleName, box) {
  const {width, height} = captionLayout.layoutText({text, styleName, nativeSize});
  return 100 * Math.min(1, box.width / width, box.height / height);
}

const speakerIds = {松: 'Matsu', 吉: 'Kichi', 八: 'Hachi', 熊: 'Kuma'};
const voiceStyleName = (scene, speaker) => scene.id + speakerIds[speaker];
const continueMark = '▼';
// Keep the marker with the preceding character when the bubble wraps Japanese text.
const bubbleText = text => text.trimEnd() + '\u2060' + continueMark;
const measureDialogueText = text => captionLayout.layoutText({text, styleName: 'default', nativeSize}).lines[0].width;
const dialogueMarkerWidth = measureDialogueText(bubbleText(''));
const dialogueLineBreaks = new UnicodeLineBreakProvider('ja');
const dialogueGraphemes = new Intl.Segmenter('ja', {granularity: 'grapheme'});
const minimumTextBeforeMarker = 3;

function dialogueWithContinueMark(text, maxWidth) {
  const body = text.trimEnd();
  const markedText = bubbleText(body);
  if (maxWidth === undefined) return markedText;
  let tailStart = body.length;
  let remaining = minimumTextBeforeMarker;
  for (const {index, segment} of [...dialogueGraphemes.segment(body)].reverse()) {
    tailStart = index;
    if (!/^[\p{P}\s]+$/u.test(segment)) remaining--;
    if (remaining === 0) break;
  }
  const width = maxWidth + dialogueMarkerWidth;
  const layoutOptions = {text: markedText, maxWidth: width, measureText: measureDialogueText, locale: 'ja'};
  const {lines} = wrapText(layoutOptions);
  if (lines.at(-1).start <= tailStart || measureDialogueText(markedText.slice(tailStart)) > width) {
    return markedText;
  }
  // Keep standard break opportunities everywhere except inside the closing phrase.
  const lineBreakProvider = {
    getBreakOpportunities: value => dialogueLineBreaks.getBreakOpportunities(value)
      .filter(({position, required}) => required || position <= tailStart),
  };
  return wrapText({...layoutOptions, lineBreakProvider}).lines.map(line => line.text).join('\n');
}

const bubbleStyles = {
  NarrationAtTop: {placement: 'HEADER_LIKE', visualStyle: 'NO_BUBBLE', textStyle: 'narration'},
  InlineCaptionAdvance: {placement: 'CENTER', visualStyle: 'NO_BUBBLE', textStyle: 'captionAdvanceBlank'},
  Dialogue: {
    textStyle: 'bubble', textLocale: 'ja',
    reveal: {unit: 'CHARACTER', layout: 'RESERVED', intervalSeconds: 0.035},
  },
  ...Object.fromEntries(
    scenes.flatMap(scene => Object.entries(scene.voices).map(([speaker, voice]) => {
      const {placement, distance, tailLength, maxWidth, offset} = voice;
      return [voiceStyleName(scene, speaker), {
        styles: ['Dialogue'], placement, distance, tailLength,
        ...(maxWidth === undefined ? {} : {maxWidth: maxWidth + dialogueMarkerWidth}),
        ...(offset ? {offset} : {}),
      }];
    })),
  ),
};

function dialogueLines(scene, cue) {
  const lines = [];
  for (const line of cue.text.split('\n')) {
    const speaker = /^([松吉八熊])「(.*)$/.exec(line);
    if (speaker) lines.push({name: speaker[1], text: speaker[2]});
    else lines.at(-1).text += '\n' + line;
  }
  if (!Array.isArray(cue.en) || cue.en.length !== lines.length || cue.en.some(line => !line.trim())) {
    throw new Error(scene.id + ': provide one English line per speaker for ' + cue.text);
  }
  return lines.map((line, index) => {
    // Authored anchors use the illustration's top-left as the origin.
    const {anchor: [x, y], maxWidth} = scene.voices[line.name];
    const text = dialogueWithContinueMark(line.text.replaceAll('\n','').replace(/」$/u,''), maxWidth);
    return {speaker: speakerIds[line.name], text, en: cue.en[index],
      x: x - 240, y: 180 - y, seconds: cue.seconds / lines.length,
      style: voiceStyleName(scene, line.name)};
  });
}

const tracks = {
  ja: {lines: {}, labels: {}, poseGuides: poseGuides.ja},
  en: {lines: {}, labels: {}, poseGuides: poseGuides.en},
};

function wrapEnglish(text, maxWidth) {
  // Keep punctuation and the advance mark with the word, even in the narrow side column.
  return text.split('\n').map(line => {
    const rows = [];
    let row = '';
    for (const word of line.split(/\s+/u)) {
      const next = row ? row + ' ' + word : word;
      if (row && measureDialogueText(next) > maxWidth) {
        rows.push(row);
        row = word;
      } else row = next;
    }
    return [...rows, row].join('\n');
  }).join('\n');
}

// The App resolves literal IDs in each scene. Keep the timing and stage directions shared.
function localizedCue(scene, cue, id, motion) {
  const {kind, seconds} = cue;
  const narration = kind === 'narration';
  if (narration && (typeof cue.en !== 'string' || !cue.en.trim())) {
    throw new Error(scene.id + ': missing English narration for ' + cue.text);
  }
  const lines = narration ? [] : dialogueLines(scene, cue);
  const english = narration ? cue.en : lines.map(line => line.speaker + ': ' + line.en).join('\n');
  const sideId = id + 'Side';
  const caption = cue.text.trimEnd() + continueMark;
  const translated = wrapEnglish(english + continueMark, 365);
  const side = verticalCaption(caption);
  const translatedSide = wrapEnglish(english.replaceAll('\n', ' ') + continueMark, 82);
  const register = (lineId, ja, en) => {
    tracks.ja.lines[scene.id][lineId] = {subtitle: ja, voiceAsset: null};
    tracks.en.lines[scene.id][lineId] = {subtitle: en, voiceAsset: null};
  };
  for (const track of Object.values(tracks)) {
    track.lines[scene.id] ??= {};
    track.labels[scene.id] ??= {};
  }
  Object.assign(tracks.ja.labels[scene.id], {[id]: caption, [sideId]: side});
  Object.assign(tracks.en.labels[scene.id], {[id]: translated, [sideId]: translatedSide});
  const speech = [];
  if (narration) {
    // Narration has no lineId in App 4.0.88. Use a speech line without a bubble.
    register(id, bubbleText(cue.text), bubbleText(cue.en));
    speech.push(...motion, show('Caption', 'NarrationPanel', 0, 128), bringToFront('Caption'),
      {'Caption.say': {lineId: id, seconds, styles: ['NarrationAtTop'], waitFor: 'advance'}}, hide('Caption'));
  } else {
    for (const [index, line] of lines.entries()) {
      const lineId = id + 'Speech' + (index + 1);
      register(lineId, line.text, bubbleText(line.en));
      speech.push(show('Voice', 'VoiceBlank', line.x, line.y),
        ...(line.speaker === cue.reaction ? motion : []),
        {'Voice.say': {lineId, seconds: line.seconds, styles: [line.style], waitFor: 'advance'}}, hide('Voice'));
    }
  }
  const fit = (style, box, ja = caption, en = translated) =>
    Math.min(inlineCaptionScale(ja, style, box), inlineCaptionScale(en, style, box));
  return {id, sideId, speech, bottomScale: fit(kind, bottomCaptionBox),
    cardScale: fit('intertitle', intertitleCaptionBox),
    sideScale: fit('side', {width: 92, height: 356}, side, translatedSide)};
}

prepareStaticImages();
preparePoseGuides();
const assets = {
  Cover: backdrop('assets/cover.jpg'),
  SubtitleSettings: backdrop('assets/subtitles/settings.jpg'),
  PoseClassifier: {
    kind: 'recognitionModel',
    delivery: 'remote',
    loading: 'lazy',
    retention: 'story',
    // Browsers cannot read GitHub Release files from another site, so play from the pinned Pages copy.
    source: {url: currentClassifier.browserUrl},
  },
  Intertitle: backdrop('assets/subtitles/intertitle.jpg'),
  Blackout: backdrop('assets/subtitles/blackout.png'),
  FadeBlack: costume(overlayActor, 'assets/subtitles/blackout.png', 2),
  FadeWhite: costume(overlayActor, 'assets/subtitles/whiteout.png', 2),
  CaptionBlank: costume('Caption','assets/caption.svg'),
  NarrationPanel: costume('Caption', 'assets/narration-panel.svg'),
  VoiceBlank: costume('Voice','assets/caption.svg'),
  ...Object.fromEntries(Object.keys(poseGuideArtwork).map(pose =>
    [`PoseGuide${pose}`, {kind: 'image', file: `assets/pose-guides/${pose.toLowerCase()}.png`}])),
  DialogueNextA: {kind: 'image', file: 'assets/dialogue/next-a.svg'},
  DialogueNextB: {kind: 'image', file: 'assets/dialogue/next-b.svg'},
};
const actors = {Caption:'CaptionBlank', Voice:'VoiceBlank', [overlayActor]:'FadeBlack'};
const sections = {settings: [stage('SubtitleSettings'), {bgm: {sound: 'ManjuTheme', loop: true, volume: 26}}]};

for (const {actor, name} of [imaginationBackdrop, ...imaginationFrames]) {
  assets[name] = {kind: 'costume', target: actor, name, bitmapResolution: 2};
  actors[actor] ??= name;
}

function imaginationActions(subject) {
  const sequence = imaginationCuts[subject];
  if (!sequence) throw new Error(`Unknown imagination cut: ${subject}`);
  const start = [show(imaginationBackdrop.actor, imaginationBackdrop.name, 0, 0), bringToFront(imaginationBackdrop.actor)];
  const frames = sequence.flatMap(([frame, seconds], index) => [
    show(imaginationActor, imaginationFrameName(subject, frame), 0, 0),
    ...(index === 0 ? [bringToFront(imaginationActor)] : []),
    wait(seconds),
  ]);
  return [...start, ...frames, hide(imaginationActor), hide(imaginationBackdrop.actor), wait(0.24)];
}


function prepareLayers(scene) {
  const {folder, layers, initialPoses = {}} = layerLayout[scene.id];
  const initialFiles = new Map(Object.entries(initialPoses));
  const shadow = wallShadowLayer(scene, folder);
  if (shadow) {
    renderWallShadows(root, scene, layers, shadow.file);
    if (initialFiles.size) {
      const initialShadow = `assets/layers/${folder}/wall-shadows-initial.png`;
      renderWallShadows(root, scene, layers.map(layer => ({
        ...layer, file: initialFiles.get(layer.actor) ?? layer.file,
      })), initialShadow);
      initialFiles.set(wallShadowActor, initialShadow);
    }
  }
  return (shadow ? [shadow, ...layers] : layers).map(({actor, file, box}) => {
    const [x, y, width, height] = box;
    const [pixelWidth, pixelHeight] = pngSize(readFileSync(path.join(root, file)));
    const ratio = Math.min(width / pixelWidth, height / pixelHeight);
    const skin = layerCostumeName(scene, actor);
    assets[skin] = {kind: 'costume', target: actor, name: skin, bitmapResolution: 2};
    actors[actor] ??= skin;
    const placement = {actor, file, skin, x: x + width / 2 - 240,
      y: 180 - y - height + pixelHeight * ratio / 2, scale: ratio * 200};
    const initialFile = initialFiles.get(actor);
    if (initialFile) {
      const initialSkin = skin + 'Initial';
      assets[initialSkin] = costume(actor, initialFile, 2);
      // Poses of the same actor share the seated baseline and display scale.
      placement.initialPose = {...placement, file: initialFile, skin: initialSkin};
    }
    return placement;
  });
}

function artworkPose(layer, mode) {
  const frame = captionArtwork[mode];
  if (!frame) return layer;
  const ratio = frame.width / 960;
  return {...layer, x: layer.x * ratio + frame.x, y: layer.y * ratio + frame.y, scale: layer.scale * ratio};
}

function showLayer(actor, {skin, x, y, scale, shadowX, shadowY}) {
  if (actor === wallShadowActor) {
    return [
      {[`${actor}.setLayer`]: 'back'},
      show(actor, skin, x, y, scale),
      call('swayWallShadow', {x: shadowX, y: shadowY}),
    ];
  }
  return [show(actor, skin, x, y, scale), bringToFront(actor)];
}

function placement(layer, mode) {
  const {skin, x, y, scale} = artworkPose(layer, mode);
  return {skin, x, y, scale, ...(layer.actor === wallShadowActor ? {shadowX: x + 1.4, shadowY: y + .6} : {})};
}

function showCaptionLayout(layers, backdrops) {
  // Each DSL 4.0 list row can hold up to 32 scalar values.
  const groups = [[]];
  let columns = backdrops ? 2 : 1;
  for (const layer of layers) {
    const {skin, ...position} = placement(layer);
    const fields = Object.keys(position);
    if (columns + fields.length > 32) {
      groups.push([]);
      columns = 1;
    }
    groups.at(-1).push({layer, skin, fields});
    columns += fields.length;
  }
  const matches = {compare: {left: {variable: 'captionLayout'}, operator: '==', right: ref('layout', 'mode')}};
  return groups.map((group, index) => {
    const changesBackdrop = index === 0 && backdrops;
    const rows = ['Bottom', 'Left', 'Full'].map(mode => {
      const row = {mode, ...(changesBackdrop ? {backdrop: backdrops[mode]} : {})};
      for (const {layer, fields} of group) {
        const position = placement(layer, mode);
        for (const field of fields) row[layer.actor + '_' + field] = position[field];
      }
      return row;
    });
    const actions = group.flatMap(({layer, skin, fields}) => showLayer(layer.actor, {
      skin,
      ...Object.fromEntries(fields.map(field => [field, ref('layout', layer.actor + '_' + field)])),
    }));
    if (changesBackdrop) actions.unshift(stage(ref('layout', 'backdrop')));
    return each('layout', rows, [conditional(matches, actions)]);
  });
}

function showFullArtwork(backdrop, layers) {
  return [stage(backdrop), ...layers.flatMap(layer => showLayer(layer.actor, placement(layer)))];
}

function prepareClosingPicture(scene, backgroundFile, layers) {
  const layeredPicture = `crossfade-${scene.file}`;
  const composite = [];
  for (const {file, x, y, scale} of layers) {
    const layerFile = path.join(root, file);
    const [width, height] = pngSize(readFileSync(layerFile))
      .map(pixels => Math.round(pixels * scale / 100));
    const left = Math.round(480 + x * 2 - width / 2);
    const top = Math.round(360 - y * 2 - height / 2);
    const offset = value => value >= 0 ? '+' + value : String(value);
    composite.push('(', layerFile, '-resize', `${width}x${height}!`, ')',
      '-geometry', offset(left) + offset(top), '-compose', 'over', '-composite');
  }
  magick(path.join(root, backgroundFile), ...composite, '-sampling-factor', '4:4:4', '-quality', '94',
    '-strip', path.join(generated, layeredPicture));
  const full = 'assets/subtitles/' + layeredPicture;
  const pictures = {Full: full};
  for (const [mode, frame] of Object.entries(captionArtwork)) {
    const file = mode.toLowerCase() + '-' + layeredPicture;
    fitCaptionArtwork(path.join(root, full), frame, file);
    pictures[mode] = 'assets/subtitles/' + file;
  }
  return pictures;
}

function showClosingPicture(scene, pictures) {
  const skins = Object.fromEntries(Object.entries(pictures).map(([mode, file]) => {
    const skin = scene.asset + 'Outgoing' + mode;
    assets[skin] = costume(overlayActor, file, 2);
    return [mode, skin];
  }));
  return [
    condition('Bottom', showOverlay(skins.Bottom, 0), [
      condition('Left', showOverlay(skins.Left, 0), showOverlay(skins.Full, 0)),
    ]),
  ];
}

function reactionActions(cue, layers, mode) {
  const actors = cue.sandalHop ? ['Matsu', 'Sandal', 'HeldSandal'] : [cue.reaction].filter(Boolean);
  const ratio = (captionArtwork[mode]?.width ?? 960) / 960;
  // Independent axes with a short phase offset produce an oval; alternating tracks finish at rest.
  return actors.flatMap(actor => {
    const layer = layers.find(layer => layer.actor === actor);
    const tracks = cue.sandalHop ? [{dy: 6, seconds: 0.16, repeat: 3}] : fearMotions[actor];
    if (!layer || !tracks) throw new Error(`Unknown reaction actor: ${actor}`);
    const {x, y, scale} = artworkPose(layer, mode);
    return tracks.map(({dx, dy, magnify, seconds, delaySeconds, repeat = 5}) => ({
      [`${actor}.animate`]: {
        to: {
          ...(dx === undefined ? {} : {x: x + dx * ratio}),
          ...(dy === undefined ? {} : {y: y + dy * ratio}),
          ...(magnify === undefined ? {} : {scale: scale * magnify}),
        },
        seconds, easing: 'easeInOut', repeat, alternate: true, background: true,
        ...(delaySeconds === undefined ? {} : {delaySeconds}),
      },
    }));
  });
}

function captionActions(scene, cue, id, cardArtwork, motions) {
  const {kind, seconds} = cue;
  const {bottom, left, full} = motions;
  const {sideId, speech, bottomScale, cardScale, sideScale} = localizedCue(scene, cue, id, full);
  const cardSeconds = Math.min(seconds - 1.25, cue.text.length <= 25 ? 2.4 : 3.4);
  const bottomCue = [
    show('Caption', 'CaptionBlank', 0, bottomCaptionY, bottomScale),
    setText(id, kind), ...bottom, call('finishInlineCaption', {seconds}),
  ];
  const leftCue = [
    show('Caption', 'CaptionBlank', -192, 0, sideScale),
    setText(sideId, 'side'), ...left, call('finishInlineCaption', {seconds}),
  ];
  const intertitleCue = [
    ...cardArtwork.hide, stage('Intertitle'),
    show('Caption', 'CaptionBlank', 0, 0, cardScale), setText(id, 'intertitle'),
    call('finishInlineCaption', {seconds: cardSeconds}),
    cardArtwork.restore, ...full, wait(seconds - cardSeconds),
  ];
  return condition('Bubble', speech, [
    condition('Intertitle', intertitleCue, [
      condition('Bottom', bottomCue, [condition('Left', leftCue, [...full, wait(seconds)])]),
    ]),
  ]);
}

tracks.ja.labels.settings = {genre: '古典落語の紙芝居', title: '字幕の表示', hint: 'クリック・タップまたは数字で選択'};
tracks.en.labels.settings = {genre: 'A classic rakugo tale', title: 'Subtitle style', hint: 'Click, tap or press 1–5'};
function menuText(actor, x, y) {
  const skin = actor + 'Blank';
  assets[skin] = costume(actor, 'assets/caption.svg');
  actors[actor] = skin;
  sections.settings.push(show(actor, skin, x, y), bringToFront(actor));
}
for (const [labelId, x, y, style] of [
  ['genre', -119, 116, 'menuHint'], ['title', 123, 141, 'menuTitle'], ['hint', 123, 118, 'menuHint'],
]) {
  const actor = 'Menu' + labelId[0].toUpperCase() + labelId.slice(1);
  menuText(actor, x, y);
  sections.settings.push({[`${actor}.setText`]: {labelId, style}});
}
for (const [mode, ja, en,, y] of modes) {
  const actor = 'Mode' + mode;
  const skin = actor + 'Skin';
  assets[skin] = costume(actor, `assets/subtitles/mode-${mode.toLowerCase()}.png`, 2);
  actors[actor] = skin;
  sections.settings.push(show(actor,skin,123,y));
  // The localized text sits above the full-size touch target, clear of the number.
  const labelActor = 'Menu' + mode;
  menuText(labelActor, 112, y);
  tracks.ja.labels.settings[actor] = ja;
  tracks.en.labels.settings[actor] = en;
  sections.settings.push({[`${labelActor}.setText`]: {
    labelId: actor, style: mode === 'Bottom' ? 'menuDefault' : 'menuOption',
  }});
}
sections.settings.push(
  {broadcastMessageAndWait:'manjuSubtitleSettings'},
  condition('Bottom', [setLayout('Bottom')], [
    condition('Left', [setLayout('Left')], [setLayout('Full')]),
  ]),
  {goto:'opening'},
);
sections.opening = [stage('Cover'),wait(3),{goto:scenes[0].id}];

function fitCaptionArtwork(input, {width, height, gravity}, filename) {
  magick(input,'-resize',`${width}x${height}`,'-gravity',gravity,'-background',dark,'-extent','960x720',
    '-sampling-factor','4:4:4','-quality','89','-strip',path.join(generated,filename));
}

let outgoingPictures;
const sceneMacros = {};
for (const [index, scene] of scenes.entries()) {
  const original = scene.asset;
  const bottom = original + 'Bottom';
  const left = original + 'Left';
  const layers = prepareLayers(scene);
  const hiddenProps = new Set(scene.cues.map(cue => cue.revealProp).filter(Boolean));
  let useInitialPoses = layers.some(layer => layer.initialPose);
  const visibleLayers = () => layers
    .filter(layer => !hiddenProps.has(layer.actor))
    .map(layer => (useInitialPoses && layer.initialPose) || layer);
  const layered = hiddenProps.size > 0 || layers.some(layer => layer.actor === wallShadowActor) ||
    scene.cues.some(cue => cue.reaction || cue.sandalHop);
  const background = layerBackdropName(scene);
  const backgroundFile = `assets/layers/${layerLayout[scene.id].folder}/background.jpg`;
  assets[background] = {kind: 'backdrop', name: background, bitmapResolution: 2};
  if (!layered) assets[original] = backdrop('assets/'+scene.file);
  const fitInput = path.join(root, layered ? backgroundFile : 'assets/'+scene.file);
  for (const [mode, asset] of [['Bottom', bottom], ['Left', left]]) {
    const file = `${mode.toLowerCase()}-${scene.file}`;
    fitCaptionArtwork(fitInput, captionArtwork[mode], file);
    assets[asset] = backdrop('assets/subtitles/'+file);
  }
  const fullArtwork = () => showFullArtwork(background, visibleLayers());
  const defaultArtwork = () => layered ? fullArtwork() : [stage(original)];
  const backdrops = {Bottom: bottom, Left: left, Full: layered ? background : original};
  const sceneActions = layered ? showCaptionLayout(visibleLayers(), backdrops) : [
    condition('Bottom', [stage(bottom)], [
      condition('Left', [stage(left)], [condition('Bubble', fullArtwork(), defaultArtwork())]),
    ]),
  ];
  if (scene.openingBlackout) {
    const {fadeToWhiteSeconds, fadeInSeconds} = scene.openingBlackout;
    sceneActions.unshift(stageFade('reset', 0), stageFade('fadeToWhite', fadeToWhiteSeconds));
    sceneActions.push(stageFade('fadeFromWhite', fadeInSeconds));
  }
  if (scene.entryCrossfadeSeconds !== undefined) {
    sceneActions.unshift(...showClosingPicture(scenes[index - 1], outgoingPictures));
    sceneActions.push(bringToFront(overlayActor), fadeOverlay(0, 100, scene.entryCrossfadeSeconds), hide(overlayActor));
  }
  const cardMacros = sceneMacros[scene.id] = {};
  const cardVariants = new Map();
  function cardArtwork() {
    const visible = visibleLayers();
    const state = visible.map(({skin}) => skin).join('/');
    if (cardVariants.has(state)) return cardVariants.get(state);
    const name = scene.asset + (cardVariants.size ? 'AfterReveal' : '');
    const hideName = 'hide' + name + 'Artwork';
    const restoreName = 'restore' + name + 'Artwork';
    if (layered) cardMacros[hideName] = {params: {}, actions: visible.map(({actor}) => hide(actor))};
    cardMacros[restoreName] = {params: {}, actions: defaultArtwork()};
    const variant = {hide: layered ? [call(hideName)] : [], restore: call(restoreName)};
    cardVariants.set(state, variant);
    return variant;
  }
  for (const [cueIndex, cue] of scene.cues.entries()) {
    if (!cue.text) {
      sceneActions.push(wait(cue.seconds));
      continue;
    }
    if (cue.revealProp) {
      const prop = layers.find(layer => layer.actor === cue.revealProp);
      if (!prop) throw new Error(`Unknown revealed prop: ${cue.revealProp}`);
      hiddenProps.delete(prop.actor);
      sceneActions.push(
        ...showCaptionLayout([prop]),
        // Let the revealed artwork get a frame before the line or text card.
        wait(0.2),
      );
    }
    if (cue.revealPoses) {
      useInitialPoses = false;
      for (const layer of layers) {
        if (layer.initialPose) sceneActions.push({[`${layer.actor}.setSkin`]: layer.skin});
      }
      // Render the new pose before an intertitle or on-screen line covers the visual beat.
      sceneActions.push(wait(0.2));
    }
    const fullMotion = reactionActions(cue, layers);
    sceneActions.push(
      captionActions(scene, cue, 'cue' + (cueIndex + 1), cardArtwork(), {
        bottom: reactionActions(cue, layers, 'Bottom'),
        left: reactionActions(cue, layers, 'Left'),
        full: fullMotion,
      }),
    );
    if (cue.reaction) sceneActions.push({[`${cue.reaction}.pose`]: {steps: [{pose: cue.reaction}]}});
    if (cue.imagination) sceneActions.push(...imaginationActions(cue.imagination));
  }

  const nextScene = scenes[index + 1];
  if (nextScene?.openingBlackout) {
    const {fadeOutSeconds, holdSeconds} = nextScene.openingBlackout;
    sceneActions.push(
      stageFade('fadeOut', fadeOutSeconds, holdSeconds),
      ...visibleLayers().map(({actor}) => hide(actor)),
      stage('Blackout'),
    );
  }
  if (nextScene?.entryCrossfadeSeconds !== undefined) {
    outgoingPictures = prepareClosingPicture(scene, backgroundFile, visibleLayers());
  }
  if (!nextScene) {
    sceneActions.push({stopBgm: 0.8});
  }
  sections[scene.id] = sceneActions;
}
const story = {
  kamishibai:'4.0',
  localization: {default: 'ja', tracks: {ja: 'tracks/ja.k4.yml', en: 'tracks/en.k4.yml'}},
  titleScreen: {
    title: 'まんじゅうこわい',
    credits: [{
      title: musicCredit.title, author: musicCredit.creator,
      source: musicCredit.sourceUrl, license: musicCredit.licenseName, licenseUrl: musicCredit.licenseUrl,
    }],
  },
  ending: {
    card: {title: 'おしまい', seconds: 3.2, backgroundColor: '#262321', textColor: '#fff2dd'},
    returnToTitle: true,
  },
  controls:{keymaps:{production:{Space:'navigation.nextAction',ArrowRight:'navigation.nextAction'}}},
  recognition: poseRecognition,
  cover:{backdrop:'Cover'},
  variables: {
    captionMode: 'Bottom',
    captionLayout: 'Bottom',
  },
  include: [],
};
// Definitions get documents of their own so that each block script stays short (about 50 blocks
// at most): assets by kind, with costumes in chunks, the actors, and the text and bubble styles.
const definitionModules = {};
const assetKinds = [['backdrop', 'backdrops'], ['costume', 'costumes'], ['image', 'images'],
  ['sound', 'sounds'], ['recognitionModel', 'recognition-models']];
const assetChunkSize = 40;
const allAssets = Object.entries({...assets, ManjuTheme: {kind: 'sound', file: musicCredit.loop.file}});
for (const [kind, name] of assetKinds) {
  const entries = allAssets.filter(([, asset]) => asset.kind === kind);
  const chunks = Math.ceil(entries.length / assetChunkSize);
  for (let chunk = 0; chunk < chunks; chunk++) {
    const file = `assets-${name}${chunks > 1 ? `-${chunk + 1}` : ''}.k4.yml`;
    definitionModules[file] = {assets: Object.fromEntries(
      entries.slice(chunk * assetChunkSize, (chunk + 1) * assetChunkSize))};
  }
}
if (Object.values(definitionModules).reduce((count, {assets}) => count + Object.keys(assets).length, 0)
  !== allAssets.length) throw new Error('Every asset needs a known kind.');
definitionModules['actors.k4.yml'] = {actors};
definitionModules['styles.k4.yml'] = {textStyles: styles, bubbleStyles};
story.include = [
  ...Object.keys(definitionModules), 'common-effects.k4.yml',
  ...Object.keys(sections).map(id => `scene-${id}.k4.yml`),
];
const generatedHeader = '# Generated from story-text.json by prepare.mjs.\n';
const yamlOptions = {lineWidth:0,aliasDuplicateObjects:false};
function writeYaml(file, content) {
  const document = new Document(content, yamlOptions);
  visit(document, {
    Map(_, map) {
      if (map.items.length === 1 && (map.has('ref') || map.has('param'))) map.flow = true;
      if (map.items.length === 1 && map.has('macro')) map.flow = true;
      const compare = map.get('compare');
      if (map.items.length === 1 && isMap(compare)) map.flow = true;
    },
  });
  writeFileSync(path.join(root, file), generatedHeader + document.toString(yamlOptions));
}
for (const [id, actions] of Object.entries(sections)) {
  writeYaml('scene-'+id+'.k4.yml', {
    ...(sceneMacros[id] ? {macros: sceneMacros[id]} : {}),
    scenes:{
      [id]: actions.some(action => Object.keys(action).some(key => key.endsWith('.pose')))
        ? {recognitionModel: 'PoseClassifier', actions} : actions,
      ...(id === 'tea' ? {'return-to-title': [{broadcastMessageAndWait: 'kamishibaiReturnToTitle'}]} : {}),
    },
  });
}
for (const [file, content] of Object.entries(definitionModules)) writeYaml(file, content);
writeYaml('common-effects.k4.yml', {macros: commonEffects});
writeYaml('manju-kowai.k4.yml', story);
for (const [locale, {lines, labels, poseGuides}] of Object.entries(tracks)) {
  mkdirSync(path.join(root, 'tracks', locale), {recursive: true});
  writeYaml(`tracks/${locale}.k4.yml`, {include: [`${locale}/lines.k4.yml`, `${locale}/labels.k4.yml`, `${locale}/pose-guides.k4.yml`]});
  writeYaml(`tracks/${locale}/lines.k4.yml`, {lines});
  writeYaml(`tracks/${locale}/labels.k4.yml`, {labels});
  writeYaml(`tracks/${locale}/pose-guides.k4.yml`, {poseGuides});
}
