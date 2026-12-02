import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {Document, isMap, isScalar, isSeq, stringify, visit} from 'yaml';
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
const ivory = '#fff2dd';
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
  ['Bottom', '画面下の字幕', '1', 73],
  ['Bubble', '吹き出し', '2', 27],
  ['Left', '左縁の縦字幕', '3', -19],
  ['Intertitle', '活動写真風', '4', -65],
  ['Hidden', '字幕なし', '5', -111],
];

function magick(...args) {
  execFileSync('magick', args, {stdio: ['ignore', 'ignore', 'inherit']});
}

function annotate(x, y, size, text, color = ivory) {
  return ['-font', font, '-pointsize', String(size), '-stroke', 'none', '-fill', color, '-annotate', `+${x}+${y}`, text];
}

function backdrop(file) {
  return {kind: 'backdrop', file, bitmapResolution: 2};
}

function costume(target, file, bitmapResolution) {
  return {kind: 'costume', target, file, ...(bitmapResolution ? {bitmapResolution} : {})};
}

function verticalCaption(text, file) {
  const punctuation = {'「':'﹁','」':'﹂','、':'︑','。':'︒','…':'︙','ー':'︱'};
  const columns = text.split('\n').map(line => Array.from(line));
  const longest = Math.max(...columns.map(column => column.length));
  const step = Math.min(29, Math.floor(644 / longest));
  const size = Math.min(28, step);
  const args = ['-size','184x720','xc:none','-gravity','NorthWest'];
  for (const [index, column] of columns.entries()) {
    const x = Math.round(92 - size / 2 + (columns.length / 2 - .5 - index) * 49);
    const top = Math.round((720 - longest * step) / 2);
    for (const [row, glyph] of column.entries()) {
      if (glyph.trim()) args.push(...annotate(x, top + row * step, size, punctuation[glyph] ?? glyph));
    }
  }
  magick(...args, '-define','png:color-type=6','-strip', file);
}

function prepareStaticImages() {
  magick('-size','960x720','xc:black','-strip',path.join(generated,'blackout.png'));
  magick('-size','960x720','xc:white','-strip',path.join(generated,'whiteout.png'));
  magick('-size','960x720','xc:#241914',
    '(',path.join(assetsDir,'cover.jpg'),'-resize','402x302',')',
    '-geometry','+42+209','-composite','-gravity','NorthWest',
    ...annotate(42, 115, 24, '古典落語の紙芝居', '#d6ab79'),
    ...annotate(499, 59, 38, '字幕の表示'),
    ...annotate(500, 108, 21, 'クリック・タップまたは数字で選択', '#dbba94'),
    '-quality','92',path.join(generated,'settings.jpg'));
  magick('-size','960x720','xc:#262321',
    '-fill','none','-stroke','#d8be91','-strokewidth','2',
    '-draw','rectangle 49,48 911,672',
    '-stroke','#9f865f','-strokewidth','1','-draw','rectangle 58,57 902,663',
    '-quality','93',path.join(generated,'intertitle.jpg'));
  for (const [id, label, detail] of modes) {
    const featured = id === 'Bottom';
    magick('-size','411x71','xc:none','-fill', featured ? '#e2b57c' : '#4b3227',
      '-stroke',featured ? '#efc792' : '#8d674f','-strokewidth','2',
      '-draw','roundrectangle 1,1 409,69 12,12','-gravity','NorthWest',
      ...annotate(17, 19, 27, label, featured ? '#2c1c15' : ivory),
      ...annotate(359, 24, 18, detail, featured ? '#54321d' : '#e6c7a1'),
      '-define','png:color-type=6','-strip',path.join(generated,`mode-${id.toLowerCase()}.png`));
  }
}

const stage = backdrop => ({stage: backdrop});
const wait = seconds => ({wait: seconds});
const show = (actor, skin, x, y, scale = 100) => ({[`${actor}.show`]: {skin, x, y, scale}});
const bringToFront = actor => ({[`${actor}.setLayer`]: 'front'});
const hide = actor => ({[`${actor}.hide`]: {}});
const setText = (text, style) => ({'Caption.setText': {text, style}});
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

function timedSubtitles({text, kind, seconds, verticalSkin}, {bottom = [], left = [], full = []} = {}) {
  return [
    condition('Bottom', [call('showBottomCaption', {text, style: kind}), ...bottom], [
      condition('Left', [show('Caption', verticalSkin, -192, 0), ...left], full),
    ]),
    wait(seconds),
    conditional({any: ['Bottom', 'Left'].map(captionModeIs)}, [hide('Caption')]),
  ];
}

const commonEffects = {
  showBottomCaption: {
    params: {text: 'string', style: 'string'},
    actions: [show('Caption', 'CaptionBlank', 0, -146), setText(param('text'), param('style'))],
  },
  showNarration: {
    params: {text: 'string'},
    actions: [show('Caption', 'CaptionBlank', 0, 130), bringToFront('Caption'), setText(param('text'), 'narration')],
  },
  showTimedSubtitles: {
    params: {text: 'string', kind: 'string', seconds: 'number', verticalSkin: 'string'},
    actions: timedSubtitles({
      text: param('text'), kind: param('kind'), seconds: param('seconds'), verticalSkin: param('verticalSkin'),
    }),
  },
  finishCaption: {
    params: {seconds: 'number'},
    actions: [wait(param('seconds')), hide('Caption')],
  },
  showIntertitle: {
    params: {text: 'string', seconds: 'number'},
    actions: [
      stage('Intertitle'), show('Caption', 'CaptionBlank', 0, 0), setText(param('text'), 'intertitle'),
      call('finishCaption', {seconds: param('seconds')}),
    ],
  },
  speak: {
    params: {x: 'number', y: 'number', text: 'string', seconds: 'number', style: 'string'},
    actions: [
      show('Voice', 'VoiceBlank', param('x'), param('y')),
      call('finishSpeech', {text: param('text'), seconds: param('seconds'), style: param('style')}),
    ],
  },
  finishSpeech: {
    params: {text: 'string', seconds: 'number', style: 'string'},
    actions: [
      {'Voice.say': {text: param('text'), seconds: param('seconds'), styles: [param('style')], waitFor: 'advance'}},
      hide('Voice'),
    ],
  },
  readBubbleLine: {
    params: {kind: 'string', text: 'string', seconds: 'number', x: 'number', y: 'number', style: 'string'},
    actions: [conditional(
      {compare: {left: param('kind'), operator: '==', right: 'narration'}},
      narrationActions(param('text'), param('seconds')),
      sayLine({text: param('text'), seconds: param('seconds'), x: param('x'), y: param('y'), style: param('style')}),
    )],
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
  narration: {background: '#251B17', color: '#FFF1D8', font: 'sans-serif', size: 115, align: 'center'},
  dialogue: {background: '#251B17', color: '#FFFBF3', font: 'sans-serif', size: 115, align: 'center'},
  bubble: {color: '#251B17', font: 'sans-serif', size: 95, align: 'center'},
  intertitle: {background: '#00000000', color: '#FFF1D8', font: 'serif', size: 135, align: 'center'},
  credits: {background: '#00000000', color: '#FFF1D8', font: 'sans-serif', size: 108, align: 'center'},
};

const speakerIds = {松: 'Matsu', 吉: 'Kichi', 八: 'Hachi', 熊: 'Kuma'};
const voiceStyleName = (scene, speaker) => scene.id + speakerIds[speaker];
const bubbleStyles = {
  Dialogue: {
    textStyle: 'bubble', textLocale: 'ja',
    reveal: {unit: 'CHARACTER', layout: 'RESERVED', intervalSeconds: 0.035},
    continueIndicator: {frames: ['DialogueNextA', 'DialogueNextB'], frameIntervalSeconds: 0.24},
  },
  ...Object.fromEntries(
    scenes.flatMap(scene => Object.entries(scene.voices).map(([speaker, voice]) => {
      const {placement, distance, tailLength, maxWidth, offset} = voice;
      return [voiceStyleName(scene, speaker), {
        styles: ['Dialogue'], placement, distance, tailLength, maxWidth,
        ...(offset ? {offset} : {}),
      }];
    })),
  ),
};

function narrationActions(text, seconds, motion = []) {
  return [call('showNarration', {text}), ...motion, call('finishCaption', {seconds})];
}

function dialogueLines(scene, cue) {
  const lines = [];
  for (const line of cue.text.split('\n')) {
    const speaker = /^([松吉八熊])「(.*)$/.exec(line);
    if (speaker) lines.push({name: speaker[1], text: speaker[2]});
    else lines.at(-1).text += '\n' + line;
  }
  return lines.map(line => {
    // Authored anchors use the illustration's top-left as the origin.
    const [x, y] = scene.voices[line.name].anchor;
    return {speaker: speakerIds[line.name], text: line.text.replaceAll('\n','').replace(/」$/u,''),
      x: x - 240, y: 180 - y, seconds: cue.seconds / lines.length,
      style: voiceStyleName(scene, line.name)};
  });
}

function sayLine({x, y, text, seconds, style}, motion = []) {
  return motion.length
    ? [show('Voice', 'VoiceBlank', x, y), ...motion, call('finishSpeech', {text, seconds, style})]
    : [call('speak', {x, y, text, seconds, style})];
}

function speechActions(scene, cue, motion, captionText = cue.text) {
  return cue.kind === 'narration'
    ? narrationActions(captionText, cue.seconds, motion)
    : dialogueLines(scene, cue).flatMap(line => sayLine(line, line.speaker === cue.reaction ? motion : []));
}

prepareStaticImages();
const assets = {
  Cover: backdrop('assets/cover.jpg'),
  SubtitleSettings: backdrop('assets/subtitles/settings.jpg'),
  PoseClassifier: {
    kind: 'recognitionModel',
    delivery: 'remote',
    loading: 'lazy',
    retention: 'story',
    source: {url: 'https://teachablemachine.withgoogle.com/models/j-sxs6FA-/'},
  },
  Intertitle: backdrop('assets/subtitles/intertitle.jpg'),
  Blackout: backdrop('assets/subtitles/blackout.png'),
  FadeBlack: costume(overlayActor, 'assets/subtitles/blackout.png', 2),
  FadeWhite: costume(overlayActor, 'assets/subtitles/whiteout.png', 2),
  CaptionBlank: costume('Caption','assets/caption.svg'),
  VoiceBlank: costume('Voice','assets/caption.svg'),
  DialogueNextA: {kind: 'image', file: 'assets/dialogue/next-a.svg'},
  DialogueNextB: {kind: 'image', file: 'assets/dialogue/next-b.svg'},
};
const actors = {Caption:'CaptionBlank', Voice:'VoiceBlank', [overlayActor]:'FadeBlack'};
const sections = {settings: [stage('SubtitleSettings'), {broadcastMessageAndWait: 'manjuMusicStart'}]};

for (const {actor, name} of [imaginationBackdrop, ...imaginationFrames]) {
  assets[name] = {kind: 'costume', target: actor, name, bitmapResolution: 2};
  actors[actor] ??= name;
}

function imaginationActions(subject) {
  const sequence = imaginationCuts[subject];
  if (!sequence?.length) throw new Error(`Empty or unknown imagination cut: ${subject}`);
  const macro = 'playImagination' + sequence.length + 'Frames';
  const args = {};
  const params = {};
  const frames = sequence.flatMap(([frame, seconds], index) => {
    const skin = 'skin' + (index + 1);
    const duration = 'seconds' + (index + 1);
    Object.assign(args, {[skin]: imaginationFrameName(subject, frame), [duration]: seconds});
    Object.assign(params, {[skin]: 'string', [duration]: 'number'});
    return [
      show(imaginationActor, param(skin), 0, 0),
      ...(index === 0 ? [bringToFront(imaginationActor)] : []),
      wait(param(duration)),
    ];
  });
  commonEffects[macro] ??= {
    params,
    actions: [
      show(imaginationBackdrop.actor, imaginationBackdrop.name, 0, 0),
      bringToFront(imaginationBackdrop.actor),
      ...frames, hide(imaginationActor), hide(imaginationBackdrop.actor), wait(0.24),
    ],
  };
  return [call(macro, args)];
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
  const actions = [show(actor, skin, x, y, scale), bringToFront(actor)];
  if (actor === wallShadowActor) {
    actions.push(call('swayWallShadow', {x: shadowX, y: shadowY}));
  }
  return actions;
}

function placement(layer, mode) {
  const {skin, x, y, scale} = artworkPose(layer, mode);
  return {skin, x, y, scale, ...(layer.actor === wallShadowActor ? {shadowX: x + 1.4, shadowY: y + .6} : {})};
}

const visibleParam = actor => 'show' + actor;
const skinParam = actor => actor + 'Skin';

function showCaptionLayout(layers, backdrops, revealable) {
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
    const actions = group.flatMap(({layer, skin, fields}) => {
      const {actor, initialPose} = layer;
      const steps = showLayer(actor, {
        skin: revealable && initialPose ? param(skinParam(actor)) : skin,
        ...Object.fromEntries(fields.map(field => [field, ref('layout', actor + '_' + field)])),
      });
      return revealable?.has(actor) ? [conditional(param(visibleParam(actor)), steps)] : steps;
    });
    if (changesBackdrop) actions.unshift(stage(ref('layout', 'backdrop')));
    return each('layout', rows, [conditional(matches, actions)]);
  });
}

function showFullArtwork(backdrop, layers) {
  return [stage(backdrop), ...layers.flatMap(layer => showLayer(layer.actor, placement(layer)))];
}

function sceneArtwork(scene, layers, revealable, backdrops, macros) {
  const visibilityParams = Object.fromEntries([...revealable].map(actor => [visibleParam(actor), 'boolean']));
  const poseLayers = layers.filter(layer => layer.initialPose);
  const drawName = 'show' + scene.asset + 'Artwork';
  const hideName = 'hide' + scene.asset + 'Artwork';
  macros[drawName] = {
    params: {...visibilityParams, ...Object.fromEntries(poseLayers.map(layer => [skinParam(layer.actor), 'string']))},
    actions: showCaptionLayout(layers, backdrops, revealable),
  };
  macros[hideName] = {
    params: visibilityParams,
    actions: layers.map(({actor}) => revealable.has(actor)
      ? conditional(param(visibleParam(actor)), [hide(actor)])
      : hide(actor)),
  };
  const visibility = hidden => Object.fromEntries(
    [...revealable].map(actor => [visibleParam(actor), !hidden.has(actor)]),
  );
  return {
    show(hidden, initial) {
      const args = visibility(hidden);
      for (const layer of poseLayers) args[skinParam(layer.actor)] = (initial ? layer.initialPose : layer).skin;
      return call(drawName, Object.keys(args).length ? args : undefined);
    },
    hide(hidden) {
      return call(hideName, revealable.size ? visibility(hidden) : undefined);
    },
  };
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
    const args = {};
    const actions = tracks.map(({dx, dy, magnify, seconds, delaySeconds, repeat = 5}, index) => {
      const destination = {
        ...(dx === undefined ? {} : {x: x + dx * ratio}),
        ...(dy === undefined ? {} : {y: y + dy * ratio}),
        ...(magnify === undefined ? {} : {scale: scale * magnify}),
      };
      const to = Object.fromEntries(Object.entries(destination).map(([field, value]) => {
        const argument = field + (index + 1);
        args[argument] = value;
        return [field, param(argument)];
      }));
      return {[`${actor}.animate`]: {
        to, seconds, easing: 'easeInOut', repeat, alternate: true, background: true,
        ...(delaySeconds === undefined ? {} : {delaySeconds}),
      }};
    });
    const macro = (cue.sandalHop ? 'hop' : 'recoil') + actor;
    commonEffects[macro] ??= {
      params: Object.fromEntries(Object.keys(args).map(argument => [argument, 'number'])),
      actions,
    };
    return [call(macro, args)];
  });
}

function captionsWithoutBubbles(cue, cardArtwork, motions = {}) {
  const {text, kind, seconds, verticalSkin, cardSeconds, remainingSeconds} = cue;
  const {bottom = [], left = [], full = []} = motions;
  const intertitleCue = [
    ...cardArtwork.hide, call('showIntertitle', {text, seconds: cardSeconds}),
    cardArtwork.restore, ...full, wait(remainingSeconds),
  ];
  const subtitles = bottom.length || left.length || full.length
    ? timedSubtitles(cue, motions)
    : [call('showTimedSubtitles', {text, kind, seconds, verticalSkin})];
  return condition('Intertitle', intertitleCue, subtitles);
}

function captionActions(cue, cardArtwork, speech, motions) {
  return condition('Bubble', speech, [captionsWithoutBubbles(cue, cardArtwork, motions)]);
}

function sharedCaptions(scene, cues, cardArtwork) {
  const fallbackStyle = voiceStyleName(scene, Object.keys(scene.voices)[0]);
  const spoken = cues.flatMap(cue => cue.kind === 'narration'
    ? [{kind: 'narration', text: cue.text, seconds: cue.seconds, x: 0, y: 0, style: fallbackStyle}]
    : dialogueLines(scene, cue).map(({speaker, ...line}) => ({kind: 'dialogue', ...line})));
  const captions = cues.map(({text, kind, seconds, verticalSkin, cardSeconds, remainingSeconds}) =>
    ({text, kind, seconds, verticalSkin, cardSeconds, remainingSeconds}));
  const referenceFields = (scope, row) => Object.fromEntries(Object.keys(row).map(key => [key, ref(scope, key)]));
  return condition('Bubble', [
    each('line', spoken, [call('readBubbleLine', referenceFields('line', spoken[0]))]),
  ], [
    each('cue', captions, [captionsWithoutBubbles(referenceFields('cue', captions[0]), cardArtwork)]),
  ]);
}

for (const [mode,,,y] of modes) {
  const actor = 'Mode' + mode;
  const skin = actor + 'Skin';
  assets[skin] = costume(actor, `assets/subtitles/mode-${mode.toLowerCase()}.png`, 2);
  actors[actor] = skin;
  sections.settings.push(show(actor,skin,123,y));
}
sections.settings.push(
  {broadcastMessageAndWait:'manjuPoseOffer'},
  {broadcastMessageAndWait:'manjuSubtitleSettings'},
  {broadcastMessageAndWait:'manjuPoseCloseOffer'},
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
const sceneConstants = {};
for (const [index, scene] of scenes.entries()) {
  const original = scene.asset;
  const bottom = original + 'Bottom';
  const left = original + 'Left';
  const layers = prepareLayers(scene);
  const revealable = new Set(scene.cues.map(cue => cue.revealProp).filter(Boolean));
  const hiddenProps = new Set(revealable);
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
  const backdrops = {Bottom: bottom, Left: left, Full: background};
  const artwork = layered
    ? sceneArtwork(scene, layers, revealable, backdrops, sceneMacros[scene.id] = {})
    : null;
  const sceneActions = artwork ? [artwork.show(hiddenProps, useInitialPoses)] : [
    condition('Bottom', [stage(bottom)], [
      condition('Left', [stage(left)], [
        condition('Bubble', showFullArtwork(background, visibleLayers()), [stage(original)]),
      ]),
    ]),
  ];
  if (scene.openingBlackout) {
    const {holdSeconds, fadeToWhiteSeconds, fadeInSeconds} = scene.openingBlackout;
    sceneActions.unshift(
      stage('Blackout'), wait(holdSeconds),
      ...showOverlay('FadeWhite', 100), fadeOverlay(100, 0, fadeToWhiteSeconds),
    );
    sceneActions.push(bringToFront(overlayActor), fadeOverlay(0, 100, fadeInSeconds), hide(overlayActor));
  }
  if (scene.entryCrossfadeSeconds !== undefined) {
    sceneActions.unshift(...showClosingPicture(scenes[index - 1], outgoingPictures));
    sceneActions.push(bringToFront(overlayActor), fadeOverlay(0, 100, scene.entryCrossfadeSeconds), hide(overlayActor));
  }
  function cardArtwork() {
    // Intertitle uses the Full caption layout set by the subtitle menu.
    return {
      hide: artwork ? [artwork.hide(hiddenProps)] : [],
      restore: artwork ? artwork.show(hiddenProps, useInitialPoses) : stage(original),
    };
  }
  let captionRun = [];
  const constants = sceneConstants[scene.id] = {};
  function captionWithSharedText(cue, motions = {}) {
    const name = scene.id + 'Line' + cue.number;
    constants[name] = cue.text;
    const text = {constant: name};
    return captionActions({...cue, text}, cardArtwork(),
      speechActions(scene, cue, motions.full ?? [], text), motions);
  }
  function emitCaptionRun() {
    if (captionRun.length === 1) {
      sceneActions.push(captionWithSharedText(captionRun[0]));
    } else if (captionRun.length > 1) {
      sceneActions.push(sharedCaptions(scene, captionRun, cardArtwork()));
    }
    captionRun = [];
  }
  for (const [cueIndex, cue] of scene.cues.entries()) {
    if (!cue.text) {
      emitCaptionRun();
      sceneActions.push(wait(cue.seconds));
      continue;
    }
    const verticalSkin = `Vertical${index+1}Line${cueIndex+1}`;
    const image = `line-${index+1}-${cueIndex+1}.png`;
    verticalCaption(cue.text, path.join(generated,image));
    assets[verticalSkin] = costume('Caption', 'assets/subtitles/'+image,2);
    const cardSeconds = Math.min(cue.seconds - 1.25, cue.text.length <= 25 ? 2.4 : 3.4);
    const timedCue = {...cue, number: cueIndex + 1, verticalSkin, cardSeconds, remainingSeconds: cue.seconds - cardSeconds};
    if (!cue.revealProp && !cue.revealPoses && !cue.reaction && !cue.sandalHop && !cue.imagination) {
      captionRun.push(timedCue);
      continue;
    }
    emitCaptionRun();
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
    sceneActions.push(
      captionWithSharedText(timedCue, {
        bottom: reactionActions(cue, layers, 'Bottom'),
        left: reactionActions(cue, layers, 'Left'),
        full: reactionActions(cue, layers),
      }),
    );
    if (cue.reaction) sceneActions.push({broadcastMessageAndWait:'manjuPose'+cue.reaction});
    if (cue.imagination) sceneActions.push(...imaginationActions(cue.imagination));
  }
  emitCaptionRun();

  const nextScene = scenes[index + 1];
  if (nextScene?.openingBlackout) {
    sceneActions.push(...showOverlay('FadeBlack', 100),
      fadeOverlay(100, 0, nextScene.openingBlackout.fadeOutSeconds), stage('Blackout'));
  }
  if (nextScene?.entryCrossfadeSeconds !== undefined) {
    outgoingPictures = prepareClosingPicture(scene, backgroundFile, visibleLayers());
  }
  if (!nextScene) {
    sceneActions.push(
      {broadcastMessageAndWait: 'manjuPoseFinish'},
      ...(artwork ? [artwork.hide(hiddenProps)] : visibleLayers().map(({actor}) => hide(actor))),
      stage('Intertitle'),
      show('Caption', 'CaptionBlank', 0, 0),
      setText(`音楽\n${musicCredit.title}\nby ${musicCredit.creator} via Pixabay`, 'credits'),
      wait(3.2),
      {broadcastMessageAndWait: 'manjuMusicFinish'},
      hide('Caption'),
    );
  }
  sections[scene.id] = sceneActions;
}
const story = {
  kamishibai:'4.0',
  titleScreen:{title:'まんじゅうこわい'},
  controls:{keymaps:{production:{Space:'navigation.nextAction',ArrowRight:'navigation.nextAction'}}},
  assets, actors, cover:{backdrop:'Cover'},
  variables: {
    captionMode: 'Bottom',
    captionLayout: 'Bottom',
    poseClassKichi: 'Kichi',
    poseClassHachi: 'Hachi',
    poseClassKuma: 'Kuma',
    poseClassMatsu: 'Matsu',
    poseClassOther: 'Other',
  },
  textStyles:styles,
  bubbleStyles,
  include: ['common-effects.k4.yml', ...Object.keys(sections).map(id => `scene-${id}.k4.yml`)],
};
const generatedHeader = '# Generated from story-text.json by prepare.mjs.\n';
const yamlOptions = {lineWidth:0,aliasDuplicateObjects:false};
const inlineOptions = {collectionStyle: 'flow', lineWidth: 0};
function compactRecord(map, maxWidth) {
  if (!isMap(map) || map.items.some(({value}) => isScalar(value) &&
    typeof value.value === 'string' && value.value.includes('\n'))) return;
  const line = stringify(map.toJSON(), inlineOptions).trim();
  // Account for the extra display width of Japanese text.
  if (line.length + (line.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0) <= maxWidth) {
    map.flow = true;
  }
}

function writeYaml(file, content) {
  const document = new Document(content, yamlOptions);
  for (const name of ['assets', 'textStyles', 'bubbleStyles']) {
    const declarations = document.get(name, true);
    if (!isMap(declarations)) continue;
    for (const {key, value} of declarations.items) {
      if (!isMap(value) || !value.items.every(({value: field}) =>
        isScalar(field) || (isSeq(field) && field.items.every(isScalar)))) continue;
      const inline = stringify({[key.value]: value.toJSON()}, inlineOptions).trim();
      if (inline.length <= 120) value.flow = true;
    }
  }
  visit(document, {
    Map(_, map) {
      if (map.items.length === 1 && (map.has('ref') || map.has('param') || map.has('constant'))) map.flow = true;
      compactRecord(map.get('params', true), 100);
      compactRecord(map.get('args', true), 96);
      if (map.has('macro') && (!map.has('args') || map.get('args', true)?.flow)) compactRecord(map, 96);
      if ((map.has('skin') && map.has('x') && map.has('y')) ||
        (map.has('text') && map.has('kind') && map.has('seconds'))) {
        compactRecord(map, 112);
      }
      const compare = map.get('compare');
      if (map.items.length === 1 && isMap(compare)) map.flow = true;
    },
  });
  writeFileSync(path.join(root, file), generatedHeader + document.toString(yamlOptions));
}
for (const [id, actions] of Object.entries(sections)) {
  writeYaml('scene-'+id+'.k4.yml', {
    ...(Object.keys(sceneConstants[id] ?? {}).length ? {constants: sceneConstants[id]} : {}),
    ...(sceneMacros[id] ? {macros: sceneMacros[id]} : {}),
    scenes:{[id]:actions},
  });
}
writeYaml('common-effects.k4.yml', {macros: commonEffects});
writeYaml('manju-kowai.k4.yml', story);
