import * as tf from '@tensorflow/tfjs';
import {MobileNet, PoseNet} from '@tensorflow-models/posenet';
import {CustomPoseNet} from '@teachablemachine/pose';
import {bestPosePrediction, createPoseHold, poseKeypointConfidence, poseScoreThreshold, prompts} from './gestures.mjs';
import {watchStageMarginNavigation} from './stage-margins.mjs';

const modelAssets = __MANJU_POSENET_ASSETS__;
const guideImages = __MANJU_POSE_GUIDE_IMAGES__;
const size = 257;
const previewOpacity = 0.2;
const poseTimeoutMs = 45_000;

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

const subtitleButtons = new Set(['ModeBottom', 'ModeBubble', 'ModeLeft', 'ModeIntertitle', 'ModeHidden']);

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

function createCameraToggle() {
  const control = button('');
  control.style.cssText += 'display:flex;align-items:center;gap:.48em;max-width:100%;min-height:44px;padding:.38em .58em;text-align:left;line-height:1.15;';
  control.setAttribute('aria-label', 'カメラでポーズ参加');
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.style.cssText = 'width:1.72em;height:1.72em;flex:none;';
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
  icon.append(outline, slash);
  const labels = element('span', '', 'display:grid;gap:.18em;min-width:0;');
  const title = element('span', 'カメラでポーズ参加', 'overflow-wrap:anywhere;');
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
    label.textContent = on ? 'オン' : state === 'starting' ? '準備中…' : 'オフ';
  };
  update('off');
  return {control, update};
}

const poseClasses = {...prompts, Other: {name: 'その他', shortName: '他'}};

const guideStyles = `
  [data-manju-pose-guide] {
    width: 94%;
    height: max(55px, 23cqh);
    margin-top: 1.7cqh;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: clamp(43px, 16cqw, 98px) minmax(0, 1fr) auto;
    gap: clamp(5px, 1.75cqw, 14px);
    align-items: center;
    padding: clamp(3px, 1cqh, 6px) clamp(5px, 1.75cqw, 12px);
    border: 1px solid #b39778;
    border-radius: 8px;
    background: #271b15f5;
    color: #fff4e4;
    font: 600 16px system-ui, sans-serif;
  }
  [data-manju-pose-example] {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
    object-fit: contain;
    border-radius: 5px;
    background: #ecc89b;
  }
  .manju-pose-feedback {
    min-width: 0;
    display: grid;
    gap: clamp(1px, .45cqw, 3px);
  }
  [data-manju-pose-instruction] {
    font: 800 clamp(13px, 3.8cqw, 24px)/1.13 system-ui, sans-serif;
    white-space: nowrap;
  }
  .manju-pose-diagnosis {
    display: grid;
    grid-template-columns: 7.5em minmax(0, 1fr);
    align-items: center;
    gap: clamp(5px, 2cqw, 13px);
    font-size: clamp(11px, 2.8cqw, 17px);
  }
  [data-manju-pose-result] {
    color: #ecd3b4;
    font-weight: 750;
    line-height: 1.1;
    white-space: nowrap;
  }
  [data-manju-pose-guide][data-state="mismatch"] [data-manju-pose-result] { color: #ffa3a5; }
  [data-manju-pose-guide][data-state="recognized"] [data-manju-pose-result] { color: #a8f1bc; }
  .manju-pose-track {
    position: relative;
    overflow: hidden;
    height: clamp(3px, .75cqw, 5px);
    border-radius: 999px;
    background: #ffffff29;
  }
  [data-manju-pose-target] {
    height: clamp(6px, 1.45cqw, 10px);
    background: #ffffff3d;
  }
  [data-manju-pose-target]::after {
    position: absolute;
    inset-block: 0;
    left: ${poseScoreThreshold * 100}%;
    width: 2px;
    background: #fff7e4;
    opacity: .9;
    content: "";
  }
  .manju-pose-fill {
    display: block;
    width: var(--manju-pose-score, 0%);
    height: 100%;
    border-radius: inherit;
    background: #b99e82;
  }
  [data-manju-pose-target] .manju-pose-fill { background: #ffde8e; }
  [data-manju-pose-guide][data-state="recognized"] [data-manju-pose-target] .manju-pose-fill { background: #a8f1bc; }
  .manju-pose-classes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: clamp(3px, 1.06cqw, 8px);
    text-align: center;
  }
  [data-manju-pose-score] {
    display: grid;
    gap: 2px;
    color: #ead7bf;
    font-size: clamp(11px, 2.65cqw, 16px);
    line-height: 1.04;
    white-space: nowrap;
  }
  [data-manju-pose-score][data-leading] { color: #ffa3a5; font-weight: 800; }
  [data-manju-pose-score][data-leading] .manju-pose-fill { background: #ff8f92; }
  .manju-pose-full-name { display: none; }
  @container manju-pose (min-width: 500px) {
    .manju-pose-classes {
      grid-template-columns: none;
      grid-auto-flow: column;
      grid-auto-columns: minmax(max-content, 1fr);
    }
    .manju-pose-full-name { display: inline; }
    .manju-pose-short-name { display: none; }
  }
  @container manju-pose (width < 288px) {
    [data-manju-pose-guide] {
      grid-template-columns: 15cqw minmax(0, 1fr) auto;
      column-gap: 1.5cqw;
    }
    [data-manju-pose-instruction] { font-size: 4.3cqw; }
    .manju-pose-diagnosis, [data-manju-pose-score] { font-size: clamp(9px, 3.75cqw, 11px); }
  }
  [data-manju-pose-guide][data-state="unavailable"] [data-manju-pose-result] {
    grid-column: 1 / -1;
    grid-row: 1;
  }
  [data-manju-pose-guide][data-state="unavailable"] .manju-pose-classes {
    grid-column: 2;
    grid-row: 1;
    visibility: hidden;
  }
  [data-manju-pose-guide] button {
    pointer-events: auto;
    min-width: 44px;
    min-height: 44px;
    padding: 3px .38em;
    border: 1px solid #d7b08a;
    border-radius: 7px;
    background: #f3d4a6;
    color: #2b1b14;
    cursor: pointer;
    font: 750 clamp(15px, 4cqw, 24px)/1.1 system-ui, sans-serif;
    white-space: nowrap;
  }
  [data-manju-pose-guide] button:focus-visible { outline: 2px solid #e6a23c; outline-offset: 2px; }
`;

function createScoreMeter(label) {
  const track = element('div', '', '', 'manju-pose-track');
  track.setAttribute('role', 'meter');
  track.setAttribute('aria-label', label);
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  track.setAttribute('aria-valuenow', '0');
  track.append(element('span', '', '', 'manju-pose-fill'));
  return track;
}

function createPoseGuide(guide, actor, classNames, onSkip) {
  const prompt = prompts[actor];
  const picture = document.createElement('img');
  picture.dataset.manjuPoseExample = 'true';
  picture.src = guideImages[actor];
  picture.alt = prompt.title + 'のポーズの見本';

  const instruction = element('strong', prompt.name + 'のポーズをとろう');
  instruction.dataset.manjuPoseInstruction = 'true';
  const result = element('div');
  result.setAttribute('role', 'status');
  result.dataset.manjuPoseResult = 'true';
  const target = createScoreMeter(prompt.name + 'のポーズ');
  target.dataset.manjuPoseTarget = actor;
  const competitors = element('div', '', '', 'manju-pose-classes');
  const meters = Object.entries(poseClasses).map(([id, {name, shortName}], index) => {
    const className = classNames[index];
    if (id === actor) return {id, className, name, meter: target};

    const row = element('div');
    row.dataset.manjuPoseScore = id;
    if (shortName) {
      row.append(element('span', shortName, '', 'manju-pose-short-name'),
        element('span', name, '', 'manju-pose-full-name'));
    } else {
      row.append(element('span', name));
    }
    const meter = createScoreMeter(name);
    row.append(meter);
    competitors.append(row);
    return {id, className, name, meter, row};
  });

  const diagnosis = element('div', '', '', 'manju-pose-diagnosis');
  diagnosis.append(result, competitors);
  const feedback = element('div', '', '', 'manju-pose-feedback');
  feedback.append(instruction, target, diagnosis);

  const skip = element('button', '次へ');
  skip.type = 'button';
  skip.setAttribute('aria-label', '次へ（ポーズをとばす）');
  skip.addEventListener('click', onSkip);
  guide.replaceChildren(picture, feedback, skip);
  showPoseStatus(guide, result, 'preparing', '準備中…');
  return {guide, result, meters, actor, name: prompt.name};
}

function showPoseStatus(guide, result, state, text) {
  if (result.dataset.state !== state) {
    guide.dataset.state = state;
    result.dataset.state = state;
  }
  if (result.textContent !== text) result.textContent = text;
}

function updatePoseFeedback({guide, result, meters, actor, name}, predictions, recognized) {
  const best = bestPosePrediction(predictions);
  const leading = best?.probability >= poseScoreThreshold
    ? meters.find(({className}) => className === best.className) : null;
  const mismatch = leading && leading.id !== actor ? leading : null;
  for (const entry of meters) {
    const probability = predictions.find(({className}) => className === entry.className)?.probability ?? 0;
    const score = probability * 100;
    entry.meter.style.setProperty('--manju-pose-score', `${score}%`);
    const accessibleScore = String(Math.floor(score));
    if (entry.meter.getAttribute('aria-valuenow') !== accessibleScore) {
      entry.meter.setAttribute('aria-valuenow', accessibleScore);
    }
    entry.row?.toggleAttribute('data-leading', entry === mismatch);
  }

  if (recognized) showPoseStatus(guide, result, 'recognized', `認識中:${name}`);
  else if (mismatch) showPoseStatus(guide, result, 'mismatch', `誤認識:${mismatch.name}`);
  else if (leading?.id === actor) showPoseStatus(guide, result, 'holding', 'そのまま！');
  else showPoseStatus(guide, result, 'matching', '判定中…');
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
    const {BlockType, ArgumentType} = this.Scratch;
    return {
      id: 'manjupose',
      name: 'まんじゅうこわい ポーズ',
      blocks: [
        {opcode: 'offer', blockType: BlockType.COMMAND, text: 'ポーズ参加の設定を表示 モデル [MODEL_URL] ファイル [MODEL_FILES] クラス [CLASSES]',
          arguments: {MODEL_URL: {type: ArgumentType.STRING}, MODEL_FILES: {type: ArgumentType.STRING},
            CLASSES: {type: ArgumentType.STRING}}},
        {opcode: 'hideOffer', blockType: BlockType.COMMAND, text: 'ポーズ参加の設定を閉じる'},
        {opcode: 'stop', blockType: BlockType.COMMAND, text: 'ポーズ参加を終了する'},
        {opcode: 'gate', blockType: BlockType.COMMAND, text: '[ACTOR] のポーズを待つ',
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
    const panel = element('div', '', 'position:absolute;inset:0;z-index:6;display:grid;grid-template-rows:auto minmax(0,1fr);justify-items:center;container:manju-pose / size;overflow:hidden;pointer-events:none;');
    panel.dataset.manjuPosePanel = 'true';
    const camera = element('div', '', 'position:relative;width:100%;min-height:0;overflow:hidden;');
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
    panel.append(element('style', guideStyles), guide, camera);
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
      video.style.opacity = '0';
      drawPoseBones(bones, video);
      delete panel.dataset.manjuPoseGate;
      delete panel.dataset.manjuPoseRecognized;
    }
  }

  releaseCamera() {
    this.waiting?.abort();
    this.waiting = null;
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
    this.stop();
  }

  async requestCamera() {
    const parent = this.mount();
    if (!parent) throw new Error('The pose preview cannot be mounted.');
    const id = ++this.requestId;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {width: {ideal: 480}, height: {ideal: 480}, facingMode: 'user'},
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
    const wrapper = element('div', '', 'position:absolute;left:5%;bottom:5%;z-index:5;max-width:42%;font:600 clamp(11px,2.35vw,21px) system-ui,sans-serif;color:#fff1dd;');
    wrapper.dataset.manjuPoseOffer = 'true';
    const {control, update} = createCameraToggle();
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
        status.textContent = 'カメラなしで上演できます。';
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
    const prompt = prompts[actor];
    if (!this.ready || !prompt) return;
    const expectedClass = this.classifier.classes[Object.keys(prompts).indexOf(actor)];
    this.waiting?.abort();
    const abort = new AbortController();
    this.waiting = abort;
    const {signal} = abort;
    let feedback;
    const stopped = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once: true}));
    let timer;
    const startupDeadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Pose camera startup timed out.')), 4200);
    });
    const duringStartup = pending => Promise.race([pending, stopped, startupDeadline]);
    const holdPose = createPoseHold(expectedClass);
    const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    try {
      if (!await duringStartup(this.ready) || signal.aborted) return;
      if (!this.preview) return;
      const {panel, video, bones, guide, frame} = this.preview;
      panel.dataset.manjuPoseGate = actor;
      feedback = createPoseGuide(guide, actor, this.classifier.classes, () => abort.abort());
      this.showPreviewPanel(true);
      if (!this.stream?.getVideoTracks().some(track => track.readyState === 'live')) {
        throw new Error('The pose camera stream ended.');
      }
      if (!await duringStartup(waitForCameraFrames(video, signal))) return;
      video.style.opacity = String(previewOpacity);

      const model = await duringStartup(this.poseModel());
      if (!model || signal.aborted) return;
      showPoseStatus(guide, feedback.result, 'matching', '判定中…');
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), poseTimeoutMs);
      while (!signal.aborted) {
        // PoseNet scales keypoints with the sample's own width and height, which
        // the mirrored canvas carries in pixels.
        const sample = mirrorPoseFrame(frame, video);
        if (!sample) throw new Error('The pose camera frame is unavailable.');
        const estimate = await Promise.race([model.estimatePose(sample, false), stopped]);
        if (!estimate || signal.aborted) break;
        drawPoseBones(bones, video, estimate.pose);
        const now = performance.now();
        const predictions = await Promise.race([model.predict(estimate.posenetOutput), stopped]);
        if (!predictions || signal.aborted) break;
        const recognized = holdPose(predictions, now);
        updatePoseFeedback(feedback, predictions, recognized);
        if (recognized) {
          panel.dataset.manjuPoseRecognized = 'true';
          await Promise.race([wait(450), stopped]);
          break;
        }
        await Promise.race([wait(65), stopped]);
      }
    } catch {
      if (!signal.aborted && feedback) {
        showPoseStatus(feedback.guide, feedback.result, 'unavailable', 'カメラなしで続けます');
        await Promise.race([wait(650), stopped]);
      }
    } finally {
      clearTimeout(timer);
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
