import * as tf from '@tensorflow/tfjs';
import {MobileNet, PoseNet} from '@tensorflow-models/posenet';
import {CustomPoseNet} from '@teachablemachine/pose';
import {createPoseCharge, poseKeypointConfidence, poseScoreThreshold, poseTimeoutSeconds, prompts} from './gestures.mjs';
import {watchStageMarginNavigation} from './stage-margins.mjs';
import {messages, subtitleLanguage} from './language.mjs';

const modelAssets = __MANJU_POSENET_ASSETS__;
const guideImages = __MANJU_POSE_GUIDE_IMAGES__;
const size = 257;
const previewOpacity = 0.2;
const poseTimeoutMs = poseTimeoutSeconds * 1000;
const poseDimmer = 50;
const dialogueFillStyle = `
  :has(> style[data-manju-dialogue-fill]) [data-bubble-surface] > [data-bubble-layer="body"] > path {
    fill-opacity: 0.85;
  }
`;

async function fetchModelAsset(asset, signal) {
  const response = await fetch(asset.url, {signal, credentials: 'omit'});
  if (!response.ok) throw new Error(`Could not fetch pose model file: ${asset.path}`);
  const data = await response.arrayBuffer();
  if (data.byteLength !== asset.size) throw new Error(`Unexpected pose model file size: ${asset.path}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (sha256 !== asset.sha256) throw new Error(`Pose model checksum mismatch: ${asset.path}`);
  return [asset.path, data];
}

function modelArtifacts(descriptor, files) {
  const {modelTopology, weightsManifest, format, generatedBy, convertedBy} = descriptor;
  const parts = weightsManifest.flatMap(group => group.paths.map(name => {
    const data = files.get(name.replace(/^\.\//u, ''));
    if (!data) throw new Error(`Missing verified model weights: ${name}`);
    return new Uint8Array(data);
  }));
  const packed = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    packed.set(part, offset);
    offset += part.byteLength;
  }
  return {modelTopology, weightSpecs: weightsManifest.flatMap(group => group.weights),
    weightData: packed.buffer, format, generatedBy, convertedBy};
}

async function loadPoseNet(signal) {
  const files = new Map(await Promise.all(modelAssets.map(asset => fetchModelAsset(asset, signal))));
  const graph = JSON.parse(new TextDecoder().decode(files.get('model-stride16.json')));
  await tf.ready();
  if (signal.aborted) throw signal.reason;
  const model = await tf.loadGraphModel({load: async () => modelArtifacts(graph, files)});
  if (signal.aborted) {
    model.dispose();
    throw signal.reason;
  }
  return new PoseNet(new MobileNet(model, 16), [size, size]);
}

async function loadClassifier({assets, classes}, signal) {
  const files = new Map(await Promise.all(assets.map(asset => fetchModelAsset(asset, signal))));
  const text = new TextDecoder();
  const metadata = JSON.parse(text.decode(files.get('metadata.json')));
  const descriptor = JSON.parse(text.decode(files.get('model.json')));
  const settings = metadata.modelSettings?.posenet;
  if (settings?.architecture !== 'MobileNetV1' || settings.multiplier !== 0.75 ||
      settings.outputStride !== 16 || settings.inputResolution !== size) {
    throw new Error('The trained classifier requires a different PoseNet configuration.');
  }
  if (!Array.isArray(metadata.labels) || metadata.labels.length !== classes.length ||
      !classes.every(label => metadata.labels.includes(label))) {
    throw new Error('The trained pose model does not supply the five classes declared in the story.');
  }
  const backbone = await loadPoseNet(signal);
  let classifier;
  try {
    classifier = await tf.loadLayersModel({load: async () => modelArtifacts(descriptor, files)});
    if (signal.aborted) throw signal.reason;
    if (classifier.outputs[0]?.shape.at(-1) !== classes.length) {
      throw new Error('The trained pose model output does not match its labels.');
    }
    return new CustomPoseNet(classifier, backbone, metadata);
  } catch (error) {
    classifier?.dispose();
    backbone.dispose();
    throw error;
  }
}

function element(tag, text = '', style = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (style) node.style.cssText = style;
  if (className) node.className = className;
  return node;
}
const controlStyle = 'border:1px solid #c5a67e;border-radius:.42em;padding:.46em .65em;cursor:pointer;color:#241914;background:#f3d4a6;font:inherit;font-weight:700;';
function button(text) {
  const node = element('button', text, controlStyle);
  node.type = 'button';
  return node;
}

const subtitleButtons = new Set(['Bottom', 'Bubble', 'Left', 'Intertitle', 'Hidden']
  .flatMap(mode => ['Mode' + mode, 'Menu' + mode]));

function trackSubtitleHover(renderer, runtime) {
  const canvas = renderer?.canvas;
  if (!canvas || typeof renderer.pick !== 'function') return;
  const originalCursor = canvas.style.cursor;
  const restoreCursor = () => { canvas.style.cursor = originalCursor; };
  const updateCursor = event => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) * canvas.clientWidth / rect.width;
    const y = (event.clientY - rect.top) * canvas.clientHeight / rect.height;
    const hit = renderer.pick(x, y);
    const isChoice = runtime.targets.some(target => target.visible &&
      target.drawableID === hit && subtitleButtons.has(target.getName()));
    canvas.style.cursor = isChoice ? 'pointer' : originalCursor;
  };
  canvas.addEventListener('pointermove', updateCursor);
  canvas.addEventListener('pointerleave', restoreCursor);
  return () => {
    canvas.removeEventListener('pointermove', updateCursor);
    canvas.removeEventListener('pointerleave', restoreCursor);
    restoreCursor();
  };
}

function createCameraIcon(includeOffMark = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const outline = document.createElementNS(ns, 'path');
  outline.setAttribute('d', 'M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v2l5-3v12l-5-3v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z');
  const slash = document.createElementNS(ns, 'path');
  slash.setAttribute('d', 'M3 3 21 21');
  slash.dataset.manjuCameraOffMark = 'true';
  for (const path of [outline, slash]) {
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
  }
  icon.append(outline);
  if (includeOffMark) icon.append(slash);
  return {icon, slash};
}

function createCameraToggle(copy) {
  const control = button('');
  control.style.cssText += 'display:flex;align-items:center;gap:.48em;max-width:100%;min-height:44px;padding:.38em .58em;text-align:left;line-height:1.15;';
  control.setAttribute('aria-label', copy.camera);
  const {icon, slash} = createCameraIcon(true);
  icon.style.cssText = 'width:1.72em;height:1.72em;flex:none;';
  const labels = element('span', '', 'display:grid;gap:.18em;min-width:0;');
  const title = element('span', copy.camera, 'overflow-wrap:anywhere;');
  const label = element('strong', '', 'font-size:.8em;');
  labels.append(title, label);
  control.append(icon, labels);

  const update = state => {
    const on = state === 'on';
    control.dataset.manjuCameraState = state;
    control.setAttribute('aria-pressed', String(on));
    control.setAttribute('aria-busy', String(state === 'starting'));
    control.style.background = on ? '#b9e8c0' : '#f3d4a6';
    control.style.color = on ? '#154b30' : '#402c25';
    slash.style.display = on ? 'none' : '';
    label.textContent = copy[state];
  };
  update('off');
  return {control, update};
}

const poseClassIds = [...Object.keys(prompts), 'Other'];

const guideStyles = `
  [data-manju-pose-guide] {
    position: relative;
    z-index: 1;
    --ink: #fff4e4;
    --muted: #ead7bf;
    --gold: #ffd582;
    --green: #a8efbe;
    --rose: #ffc1ae;
    --status-fill: var(--rose);
    width: 94%;
    margin-top: 1.7cqh;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: clamp(46px, 12cqw, 83px) minmax(0, 1fr) auto;
    gap: clamp(5px, 1.75cqw, 13px);
    align-items: center;
    padding: 7px clamp(5px, 1.65cqw, 11px);
    border: 1px solid #b39778;
    border-radius: 8px;
    background: #271b15f5;
    color: var(--ink);
    font: 600 13px/1.2 system-ui, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  [data-manju-pose-guide] * { box-sizing: border-box; }
  [data-manju-pose-example] {
    display: block;
    width: 100%;
    height: clamp(56px, 13cqw, 94px);
    object-fit: contain;
    border-radius: 5px;
    background: #ecc89b;
  }
  .manju-pose-feedback {
    min-width: 0;
    display: grid;
    gap: 5px;
  }
  .manju-pose-prompt {
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .manju-pose-prompt > * { min-width: 0; }
  [data-manju-pose-instruction] {
    font: 750 clamp(14px, 2.55cqw, 20px)/1.15 system-ui, sans-serif;
    text-wrap: balance;
  }
  [data-manju-pose-hint] { color: var(--muted); font-size: 12px; font-weight: 500; }
  .manju-pose-charge-label {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 3px 7px;
    margin-bottom: 3px;
  }
  [data-manju-pose-result] { color: var(--status-fill); font-weight: 750; }
  [data-manju-pose-guide][data-state="holding"],
  [data-manju-pose-guide][data-state="recognized"] { --status-fill: var(--green); }
  [data-manju-pose-guide][data-state="preparing"] { --status-fill: var(--muted); }
  .manju-pose-charge-value { white-space: nowrap; }
  .manju-pose-charge-track {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 14px;
    gap: 4px;
    align-items: center;
  }
  .manju-pose-finish-mark { text-align: center; color: var(--status-fill); }
  .manju-pose-score-title { color: var(--muted); font-weight: 500; font-size: 11px; margin-bottom: 2px; }
  .manju-pose-classes {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: clamp(2px, .58cqw, 5px);
  }
  [data-manju-pose-score] {
    min-width: 0;
    padding: 2px 3px 3px;
    border-radius: 4px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 500;
  }
  .manju-pose-class-label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 3px;
    margin-bottom: 3px;
  }
  .manju-pose-class-score { grid-column: -2 / -1; white-space: nowrap; }
  .manju-pose-class-label svg { color: var(--green); width: 13px; height: 13px; }
  .manju-pose-track {
    position: relative;
    overflow: hidden;
    height: 4px;
    border-radius: 999px;
    background: #fff3e132;
  }
  .manju-pose-fill {
    display: block;
    width: var(--manju-pose-score, 0%);
    height: 100%;
    border-radius: inherit;
    background: var(--meter-fill, #b99e82);
  }
  [data-manju-pose-progress] { --meter-fill: var(--status-fill); height: clamp(8px, 1.5cqw, 12px); }
  [data-manju-pose-score][data-leading] { --meter-fill: var(--rose); color: var(--rose); }
  [data-manju-pose-score][data-target] { --meter-fill: var(--gold); background: #ffd58224; color: var(--ink); font-weight: 750; }
  [data-manju-pose-guide][data-confidence-ready] [data-manju-pose-score][data-target] {
    --meter-fill: var(--green);
    background: #a8efbe24;
  }
  [data-manju-pose-target] { height: 7px; }
  [data-manju-pose-target]::after {
    position: absolute;
    inset-block: 0;
    left: ${poseScoreThreshold * 100}%;
    width: 1.5px;
    background: var(--ink);
    content: "";
  }
  .manju-pose-timeout {
    display: grid;
    justify-items: center;
    gap: 3px;
  }
  [data-manju-pose-time-ring] {
    display: grid;
    place-items: center;
    width: clamp(54px, 9cqw, 62px);
    height: clamp(54px, 9cqw, 62px);
    border-radius: 50%;
    background: conic-gradient(from 0deg, #fff3e129 0 var(--elapsed, 0%), var(--gold) var(--elapsed, 0%) 100%);
  }
  [data-manju-pose-time-left] { color: var(--muted); font-size: 11px; white-space: nowrap; }
  [data-manju-pose-guide] button {
    pointer-events: auto;
    width: clamp(44px, 7cqw, 48px);
    height: clamp(44px, 7cqw, 48px);
    padding: 0;
    border: 1px solid #d7b08a;
    border-radius: 50%;
    background: #f3d4a6;
    color: #2b1b14;
    cursor: pointer;
    font: 750 clamp(12px, 2cqw, 15px)/1.1 system-ui, sans-serif;
  }
  [data-manju-pose-guide] button:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
  [data-manju-pose-guide][data-state="unavailable"] .manju-pose-confidence { visibility: hidden; }
  @container manju-pose (width < 535px) {
    [data-manju-pose-guide] { padding: 5px; gap: 3px 5px; }
    .manju-pose-feedback { display: contents; }
    .manju-pose-prompt { grid-area: 1 / 1 / 2 / -1; gap: 6px; }
    [data-manju-pose-example] { grid-area: 2 / 1 / 4 / 2; height: 54px; }
    .manju-pose-charge { grid-area: 2 / 2; }
    .manju-pose-confidence { grid-area: 3 / 2; }
    .manju-pose-timeout { grid-area: 2 / 3 / 4 / 4; }
    .manju-pose-class-label { grid-template-columns: 1fr; gap: 1px; }
    .manju-pose-class-label svg { display: none; }
    [data-manju-pose-score][data-target] .manju-pose-class-label {
      grid-template-columns: auto minmax(0, 1fr);
    }
    [data-manju-pose-score][data-target] .manju-pose-class-label svg { display: block; width: 11px; height: 11px; }
    [data-manju-pose-score][data-target] .manju-pose-class-score { grid-column: 1 / -1; }
    .manju-pose-charge-label { font-size: 11px; }
    [data-manju-pose-score] { padding-inline: 2px; }
  }
  @container manju-pose (width < 345px) {
    .manju-pose-confidence { grid-area: 3 / 1 / 4 / -1; }
    [data-manju-pose-example] { grid-area: 2 / 1; }
    .manju-pose-timeout { grid-area: 2 / 3; }
    .manju-pose-class-label,
    [data-manju-pose-score][data-target] .manju-pose-class-label { grid-template-columns: auto 1fr auto; gap: 2px; }
    [data-manju-pose-score][data-target] .manju-pose-class-score { grid-column: -2 / -1; }
  }
  [data-manju-pose-guide]:lang(en) [data-manju-pose-instruction] { flex: none; }
  @container manju-pose (width < 720px) {
    [data-manju-pose-guide]:lang(en) .manju-pose-class-label {
      grid-template-columns: auto minmax(0, 1fr);
      gap: 1px;
    }
    [data-manju-pose-guide]:lang(en) .manju-pose-class-score { grid-column: 1 / -1; }
  }
  @container manju-pose (width < 535px) {
    [data-manju-pose-guide]:lang(en) [data-manju-pose-example] { grid-area: 1 / 1; }
    [data-manju-pose-guide]:lang(en) .manju-pose-prompt {
      grid-area: 1 / 2 / 2 / -1;
      display: grid;
      gap: 2px;
    }
    [data-manju-pose-guide]:lang(en) .manju-pose-charge { grid-area: 2 / 1 / 3 / 3; }
    [data-manju-pose-guide]:lang(en) .manju-pose-confidence { grid-area: 3 / 1 / 4 / 3; }
    [data-manju-pose-guide]:lang(en) .manju-pose-timeout { grid-area: 2 / 3 / 4 / 4; }
    [data-manju-pose-guide]:lang(en) .manju-pose-classes { grid-template-columns: repeat(4, 1fr) minmax(32px, .7fr); }
    [data-manju-pose-guide]:lang(en) [data-manju-pose-score] { font-size: 10.5px; }
    [data-manju-pose-guide]:lang(en) [data-manju-pose-score][data-target] .manju-pose-class-label svg {
      width: 9px;
      height: 9px;
    }
  }
`;

function createMeter(label, role = 'meter') {
  const track = element('div', '', '', 'manju-pose-track');
  track.setAttribute('role', role);
  track.setAttribute('aria-label', label);
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  track.setAttribute('aria-valuenow', '0');
  track.append(element('span', '', '', 'manju-pose-fill'));
  return track;
}

function fillMeter(meter, fraction) {
  const percent = fraction * 100;
  meter.style.setProperty('--manju-pose-score', percent + '%');
  const rounded = String(Math.floor(percent));
  if (meter.getAttribute('aria-valuenow') !== rounded) meter.setAttribute('aria-valuenow', rounded);
  return rounded + '%';
}

function createPoseGuide(guide, actor, classNames, onSkip) {
  const copy = messages[guide.lang];
  const prompt = copy.prompts[actor];
  const picture = document.createElement('img');
  picture.dataset.manjuPoseExample = 'true';
  picture.src = guideImages[actor];
  picture.alt = copy.example(prompt.title);
  const promptLine = element('div', '', '', 'manju-pose-prompt');
  const instruction = element('strong', copy.instruction(prompt.name));
  instruction.dataset.manjuPoseInstruction = 'true';
  const hint = element('span', prompt.hint);
  hint.dataset.manjuPoseHint = 'true';
  promptLine.append(instruction, hint);

  const result = element('span');
  result.setAttribute('role', 'status');
  result.dataset.manjuPoseResult = 'true';
  const charge = element('div', '', '', 'manju-pose-charge');
  const chargeLabel = element('div', '', '', 'manju-pose-charge-label');
  const chargeReadout = element('span', copy.progress + ' 0%', '', 'manju-pose-charge-value');
  chargeLabel.append(result, chargeReadout);
  const chargeTrack = element('div', '', '', 'manju-pose-charge-track');
  const progressMeter = createMeter(copy.progress, 'progressbar');
  progressMeter.dataset.manjuPoseProgress = 'true';
  const finishMark = element('span', '⚑', '', 'manju-pose-finish-mark');
  finishMark.setAttribute('aria-hidden', 'true');
  chargeTrack.append(progressMeter, finishMark);
  charge.append(chargeLabel, chargeTrack);

  const confidence = element('div', '', '', 'manju-pose-confidence');
  const scores = element('div', '', '', 'manju-pose-classes');
  scores.setAttribute('role', 'group');
  scores.setAttribute('aria-label', copy.scoreGroup);
  const meters = poseClassIds.map((id, index) => {
    const {name, shortName} = id === 'Other' ? copy.other : copy.prompts[id];
    const isTarget = id === actor;
    const row = element('div');
    row.dataset.manjuPoseScore = id;
    row.toggleAttribute('data-target', isTarget);
    const label = element('div', '', '', 'manju-pose-class-label');
    label.append(element('span', shortName ?? name));
    if (isTarget) label.append(createCameraIcon().icon);
    const number = element('span', '0%', '', 'manju-pose-class-score');
    label.append(number);
    const accessibleLabel = copy.score(name, isTarget);
    const meter = createMeter(accessibleLabel);
    if (isTarget) meter.dataset.manjuPoseTarget = id;
    row.append(label, meter);
    scores.append(row);
    return {id, className: classNames[index], meter, number, row};
  });
  confidence.append(element('div', copy.scores, '', 'manju-pose-score-title'), scores);
  const feedback = element('div', '', '', 'manju-pose-feedback');
  feedback.append(promptLine, charge, confidence);

  const time = element('div', '', '', 'manju-pose-timeout');
  const timeRing = element('div');
  timeRing.dataset.manjuPoseTimeRing = 'true';
  const timeLeft = element('span', copy.remaining(poseTimeoutSeconds));
  timeLeft.dataset.manjuPoseTimeLeft = 'true';
  timeLeft.setAttribute('role', 'timer');
  timeLeft.id = 'manju-pose-time-left';
  const skip = element('button', copy.skip);
  skip.type = 'button';
  skip.setAttribute('aria-label', copy.skipLabel);
  skip.setAttribute('aria-describedby', timeLeft.id);
  skip.addEventListener('click', onSkip);
  timeRing.append(skip);
  time.append(timeRing, timeLeft);
  guide.replaceChildren(picture, feedback, time);
  guide.removeAttribute('data-confidence-ready');
  showPoseStatus(guide, result, 'preparing', copy.preparing);
  return {copy, guide, result, meters, actor, progressMeter, chargeReadout, finishMark, timeRing, timeLeft};
}

function showPoseStatus(guide, result, state, text) {
  if (result.dataset.state !== state) {
    guide.dataset.state = state;
    result.dataset.state = state;
  }
  if (result.textContent !== text) result.textContent = text;
}

function updatePoseFeedback(feedback, predictions, {best, matches, progress, recognized}) {
  const {copy, guide, result, meters, actor, progressMeter, chargeReadout, finishMark} = feedback;
  const leading = best?.probability >= poseScoreThreshold
    ? meters.find(({className}) => className === best.className) : null;
  for (const entry of meters) {
    const probability = predictions.find(({className}) => className === entry.className)?.probability ?? 0;
    const percent = fillMeter(entry.meter, probability);
    if (entry.number.textContent !== percent) entry.number.textContent = percent;
    entry.row.toggleAttribute('data-leading', entry === leading && entry.id !== actor);
  }
  guide.toggleAttribute('data-confidence-ready', matches);
  const progressLabel = copy.progress + ' ' + fillMeter(progressMeter, progress);
  if (chargeReadout.textContent !== progressLabel) chargeReadout.textContent = progressLabel;
  if (recognized) {
    finishMark.textContent = '✓';
    showPoseStatus(guide, result, 'recognized', copy.recognized);
  } else if (matches) {
    showPoseStatus(guide, result, 'holding', copy.holding);
  } else {
    showPoseStatus(guide, result, leading ? 'mismatch' : 'matching', copy.matching);
  }
}

function startCountdown({copy, timeRing, timeLeft}, deadline) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame;
  function update() {
    const remaining = Math.max(0, deadline - performance.now());
    const seconds = Math.ceil(remaining / 1000);
    const arcRemaining = reducedMotion.matches ? seconds * 1000 : remaining;
    timeRing.style.setProperty('--elapsed', (1 - arcRemaining / poseTimeoutMs) * 100 + '%');
    const text = copy.remaining(seconds);
    if (timeLeft.textContent !== text) timeLeft.textContent = text;
    if (remaining > 0) frame = requestAnimationFrame(update);
  }
  update();
  return () => cancelAnimationFrame(frame);
}

const previewFit = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;';
// Only the video is mirrored for the performer. The bone overlay is not, because
// its coordinates already come from the mirrored frame PoseNet reads.
const previewSurface = previewFit + 'transform:scaleX(-1);';
const poseBones = [
  ['leftEar', 'leftEye'], ['leftEye', 'nose'], ['nose', 'rightEye'], ['rightEye', 'rightEar'],
  ['leftShoulder', 'rightShoulder'], ['leftHip', 'rightHip'],
  ...['left', 'right'].flatMap(side => [
    ['Shoulder', 'Elbow'], ['Elbow', 'Wrist'], ['Shoulder', 'Hip'], ['Hip', 'Knee'], ['Knee', 'Ankle'],
  ].map(parts => parts.map(part => side + part))),
];

function drawPoseBones(canvas, video, pose) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const {videoWidth, videoHeight} = video;
  if (videoWidth && videoHeight && (canvas.width !== videoWidth || canvas.height !== videoHeight)) {
    // The canvas and the video share the same fit and intrinsic size, so the
    // mirrored-frame coordinates estimatePose returns land on the mirrored
    // video without mirroring this canvas as well.
    canvas.width = videoWidth;
    canvas.height = videoHeight;
  }
  context.clearRect(0, 0, canvas.width, canvas.height);
  const points = new Map((pose?.keypoints ?? [])
    .filter(({score, position}) => score >= poseKeypointConfidence &&
      Number.isFinite(position.x) && Number.isFinite(position.y))
    .map(({part, position}) => [part, position]));
  if (!points.size) return;

  const weight = Math.max(3, canvas.height / 100);
  context.lineWidth = weight;
  context.lineCap = 'round';
  context.strokeStyle = '#72ffe3';
  context.fillStyle = '#fff8dc';
  context.shadowColor = '#15261f';
  context.shadowBlur = weight * 1.5;
  context.beginPath();
  for (const [start, end] of poseBones) {
    const a = points.get(start);
    const b = points.get(end);
    if (!a || !b) continue;
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
  }
  context.stroke();
  for (const {x, y} of points.values()) {
    context.beginPath();
    context.arc(x, y, weight * 1.35, 0, 2 * Math.PI);
    context.fill();
  }
}

// The classifier was trained on the mirrored view the performer sees, so the
// frame PoseNet reads has to be mirrored too. estimatePose's flipHorizontal only
// flips the keypoints it returns: posenetOutput, the classifier's own input, is
// always computed from the sample as given. Mirroring the sample fixes both.
function mirrorPoseFrame(canvas, video) {
  const {videoWidth, videoHeight} = video;
  if (!videoWidth || !videoHeight) return null;
  const context = canvas.getContext('2d');
  if (!context) return null;
  if (canvas.width !== videoWidth || canvas.height !== videoHeight) {
    canvas.width = videoWidth;
    canvas.height = videoHeight;
  }
  // Resizing a canvas resets its transform, so set it on every frame.
  context.setTransform(-1, 0, 0, 1, videoWidth, 0);
  context.drawImage(video, 0, 0, videoWidth, videoHeight);
  return canvas;
}

function waitForCameraFrames(video, signal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    let callback;
    let poll;
    let frames = 0;
    const initialTime = video.currentTime;
    const finish = ready => {
      if (callback !== undefined) video.cancelVideoFrameCallback?.(callback);
      clearTimeout(poll);
      signal.removeEventListener('abort', cancel);
      resolve(ready);
    };
    const cancel = () => finish(false);
    const onFrame = () => {
      if (++frames === 2) finish(true);
      else callback = video.requestVideoFrameCallback(onFrame);
    };
    const checkPlayback = () => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime - initialTime >= 0.07) {
        finish(true);
      } else {
        poll = setTimeout(checkPlayback, 40);
      }
    };
    signal.addEventListener('abort', cancel, {once: true});
    if (typeof video.requestVideoFrameCallback === 'function') {
      callback = video.requestVideoFrameCallback(onFrame);
    }
    // An invisible video may advance without compositor frame callbacks.
    checkPlayback();
  });
}

class ManjuPose {
  constructor(Scratch) {
    this.Scratch = Scratch;
    this.runtime = Scratch.vm.runtime;
    this.runtime.on('PROJECT_STOP_ALL', () => this.resetPlayback());
    window.addEventListener('pagehide', () => this.resetPlayback());
    this.requestId = 0;
  }

  getInfo() {
    const {BlockType, ArgumentType, translate} = this.Scratch;
    const copy = messages[translate?.language?.split('-')[0]] ?? messages.ja;
    return {
      id: 'manjupose',
      name: copy.extension,
      blocks: [
        {opcode: 'offer', blockType: BlockType.COMMAND, text: copy.offer,
          arguments: {MODEL_URL: {type: ArgumentType.STRING}, MODEL_FILES: {type: ArgumentType.STRING},
            CLASSES: {type: ArgumentType.STRING}}},
        {opcode: 'hideOffer', blockType: BlockType.COMMAND, text: copy.hideOffer},
        {opcode: 'stop', blockType: BlockType.COMMAND, text: copy.stop},
        {opcode: 'gate', blockType: BlockType.COMMAND, text: copy.gate,
          arguments: {ACTOR: {type: ArgumentType.STRING, defaultValue: 'Hachi'}}},
      ],
    };
  }

  mount() {
    const canvas = this.runtime.renderer?.canvas ?? document.querySelector('canvas');
    const parent = canvas?.parentElement;
    if (!parent) return null;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    return parent;
  }

  createPreview(parent) {
    const panel = element('div', '', 'position:absolute;inset:0;z-index:6;display:grid;justify-items:center;align-items:start;container:manju-pose / size;overflow:hidden;pointer-events:none;');
    panel.dataset.manjuPosePanel = 'true';
    const camera = element('div', '', 'position:absolute;inset:0;z-index:0;overflow:hidden;');
    const video = document.createElement('video');
    video.dataset.manjuPosePreview = 'true';
    video.setAttribute('aria-hidden', 'true');
    video.muted = true;
    video.playsInline = true;
    video.style.cssText = previewSurface;
    const bones = document.createElement('canvas');
    bones.dataset.manjuPoseBones = 'true';
    bones.setAttribute('aria-hidden', 'true');
    bones.style.cssText = previewFit + 'z-index:1;';
    camera.append(video, bones);
    // Reused for every estimate: the mirrored copy of the video PoseNet reads.
    const frame = document.createElement('canvas');

    const guide = element('div');
    guide.dataset.manjuPoseGuide = 'true';
    panel.append(element('style', guideStyles), camera, guide);
    this.preview = {panel, video, bones, guide, frame};
    this.showPreviewPanel(false);
    parent.append(panel);
    return video;
  }

  showPreviewPanel(visible) {
    if (!this.preview) return;
    const {panel, video, bones} = this.preview;
    // Keep the muted video attached and playing while the prompt is hidden.
    panel.style.opacity = visible ? '1' : '0';
    panel.inert = !visible;
    if (!visible) {
      this.setDimmer();
      video.style.opacity = '0';
      drawPoseBones(bones, video);
      delete panel.dataset.manjuPoseGate;
      delete panel.dataset.manjuPoseRecognized;
    }
  }

  setDimmer(actor) {
    for (const [target, brightness] of this.previousBrightness ?? []) {
      target.setEffect('brightness', brightness);
    }
    this.previousBrightness = new Map();
    if (!actor) return;
    for (const target of this.runtime.targets) {
      const name = target.getName();
      if (!target.isStage && target.isOriginal && name !== actor && Object.hasOwn(prompts, name)) {
        const brightness = target.effects.brightness;
        this.previousBrightness.set(target, brightness);
        target.setEffect('brightness', Math.max(-100, brightness - poseDimmer));
      }
    }
  }

  releaseCamera() {
    this.waiting?.abort();
    this.waiting = null;
    this.setDimmer();
    this.requestId++;
    if (this.modelRequest) {
      this.modelRequest.abort();
      this.modelRequest = null;
      this.model = null;
    }
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    if (this.preview) {
      const {panel, video} = this.preview;
      video.pause();
      video.srcObject = null;
      panel.remove();
      this.preview = null;
    }
    this.ready = null;
  }

  stop() {
    this.removeOffer();
    this.releaseCamera();
  }

  resetPlayback() {
    this.stopMarginNavigation?.();
    this.stopMarginNavigation = null;
    this.dialogueFill?.remove();
    this.dialogueFill = null;
    this.stop();
  }

  async requestCamera() {
    const parent = this.mount();
    if (!parent) throw new Error('The pose preview cannot be mounted.');
    const id = ++this.requestId;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {width: {ideal: 640}, height: {ideal: 480}, aspectRatio: {ideal: 4 / 3}, facingMode: 'user'},
    });
    if (id !== this.requestId) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    this.stream = stream;
    const video = this.createPreview(parent);
    video.srcObject = stream;
    await video.play();
    return id === this.requestId;
  }

  poseModel() {
    if (this.model) return this.model;
    const request = new AbortController();
    this.modelRequest = request;
    this.model = loadClassifier(this.classifier, request.signal).catch(error => {
      request.abort();
      if (this.modelRequest === request) this.model = null;
      throw error;
    }).finally(() => {
      if (this.modelRequest === request) this.modelRequest = null;
    });
    return this.model;
  }

  offer({MODEL_FILES, CLASSES}) {
    this.resetPlayback();
    this.classifier = {assets: JSON.parse(MODEL_FILES), classes: JSON.parse(CLASSES)};
    const parent = this.mount();
    if (!parent) return;
    // Keep dialogue text and outlines opaque, even when the camera is off.
    const dialogueFill = element('style', dialogueFillStyle);
    dialogueFill.dataset.manjuDialogueFill = 'true';
    this.dialogueFill = dialogueFill;
    parent.append(dialogueFill);
    const wrapper = element('div', '', 'position:absolute;left:5%;bottom:5%;z-index:5;max-width:42%;font:600 clamp(11px,2.35vw,21px) system-ui,sans-serif;color:#fff1dd;');
    wrapper.dataset.manjuPoseOffer = 'true';
    wrapper.lang = subtitleLanguage(parent, navigator.languages);
    const copy = messages[wrapper.lang];
    const {control, update} = createCameraToggle(copy);
    const status = element('div', '', 'margin-top:.4em;');
    status.setAttribute('role', 'status');
    wrapper.append(control, status);
    parent.append(wrapper);
    this.offerPanel = wrapper;
    this.stopSubtitleHover = trackSubtitleHover(this.runtime.renderer, this.runtime);
    control.addEventListener('click', () => {
      // Give the existing stage number shortcuts the keyboard again.
      control.blur();
      if (this.ready) {
        this.releaseCamera();
        update('off');
        status.textContent = '';
        return;
      }
      update('starting');
      status.textContent = '';
      const operation = this.requestCamera();
      this.ready = operation;
      operation.then(accepted => {
        if (this.ready !== operation || !accepted) return;
        update('on');
        void this.poseModel().catch(() => {});
      }).catch(() => {
        if (this.ready !== operation) return;
        this.releaseCamera();
        update('off');
        status.textContent = copy.noCamera;
      });
    });
  }

  hideOffer() {
    if (this.offerPanel) {
      this.stopMarginNavigation ??= watchStageMarginNavigation(this.runtime.renderer?.canvas);
    }
    this.removeOffer();
  }

  removeOffer() {
    this.stopSubtitleHover?.();
    this.stopSubtitleHover = null;
    this.offerPanel?.remove();
    this.offerPanel = null;
  }

  async gate({ACTOR: actor}) {
    if (!this.ready || !Object.hasOwn(prompts, actor)) return;
    const expectedClass = this.classifier.classes[poseClassIds.indexOf(actor)];
    if (this.waiting) {
      this.waiting.abort();
      this.showPreviewPanel(false);
    }
    const abort = new AbortController();
    this.waiting = abort;
    const {signal} = abort;
    let feedback;
    const stopped = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once: true}));
    let timer;
    let stopCountdown;
    const startupDeadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Pose camera startup timed out.')), 4200);
    });
    const duringStartup = pending => Promise.race([pending, stopped, startupDeadline]);
    const chargePose = createPoseCharge(expectedClass);
    const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    try {
      if (!await duringStartup(this.ready) || signal.aborted) return;
      if (!this.preview) return;
      const {panel, video, bones, guide, frame} = this.preview;
      panel.dataset.manjuPoseGate = actor;
      guide.lang = subtitleLanguage(panel.parentElement, navigator.languages);
      feedback = createPoseGuide(guide, actor, this.classifier.classes, () => abort.abort());
      this.showPreviewPanel(true);
      this.setDimmer(actor);
      if (!this.stream?.getVideoTracks().some(track => track.readyState === 'live')) {
        throw new Error('The pose camera stream ended.');
      }
      if (!await duringStartup(waitForCameraFrames(video, signal))) return;
      video.style.opacity = String(previewOpacity);

      const model = await duringStartup(this.poseModel());
      if (!model || signal.aborted) return;
      showPoseStatus(guide, feedback.result, 'matching', feedback.copy.matching);
      clearTimeout(timer);
      const deadline = performance.now() + poseTimeoutMs;
      timer = setTimeout(() => abort.abort(), poseTimeoutMs);
      stopCountdown = startCountdown(feedback, deadline);
      while (!signal.aborted) {
        // PoseNet scales keypoints with the sample's own width and height, which
        // the mirrored canvas carries in pixels.
        const sample = mirrorPoseFrame(frame, video);
        if (!sample) throw new Error('The pose camera frame is unavailable.');
        const capturedAt = performance.now();
        const estimate = await Promise.race([model.estimatePose(sample, false), stopped]);
        if (!estimate || signal.aborted) break;
        drawPoseBones(bones, video, estimate.pose);
        const predictions = await Promise.race([model.predict(estimate.posenetOutput), stopped]);
        if (!predictions || signal.aborted || performance.now() >= deadline) break;
        const attempt = chargePose(predictions, capturedAt);
        updatePoseFeedback(feedback, predictions, attempt);
        if (attempt.recognized) {
          clearTimeout(timer);
          stopCountdown();
          panel.dataset.manjuPoseRecognized = 'true';
          await Promise.race([wait(450), stopped]);
          break;
        }
        await Promise.race([wait(65), stopped]);
      }
    } catch {
      if (!signal.aborted && feedback) {
        showPoseStatus(feedback.guide, feedback.result, 'unavailable', feedback.copy.unavailable);
        await Promise.race([wait(650), stopped]);
      }
    } finally {
      clearTimeout(timer);
      stopCountdown?.();
      abort.abort();
      if (this.waiting === abort) {
        this.waiting = null;
        this.showPreviewPanel(false);
      }
    }
  }
}

if (!Scratch.extensions.unsandboxed) throw new Error('Manju pose requires TurboWarp stage access.');
Scratch.extensions.register(new ManjuPose(Scratch));
