import {existsSync, readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {prompts} from './gestures.mjs';
import {classifierBrowserFiles, currentClassifier} from './classifier-release.mjs';

const id = 'manjupose';
const actors = Object.keys(prompts);
const textInput = value => [1, [10, value]];

function poseOfferInputs() {
  const story = parse(readFileSync(new URL('../manju-kowai.k4.yml', import.meta.url), 'utf8'));
  const {assets: models} = parse(readFileSync(new URL('../assets-recognition-models.k4.yml', import.meta.url), 'utf8'));
  const modelUrl = new URL(models.PoseClassifier.source.url);
  if (modelUrl.protocol !== 'https:' || modelUrl.username || modelUrl.password ||
      modelUrl.search || modelUrl.hash || !modelUrl.pathname.endsWith('/')) {
    throw new Error('PoseClassifier needs a public HTTPS model directory URL ending in a slash.');
  }
  const classes = [...actors, 'Other'].map(actor => story.variables['poseClass' + actor]);
  if (new Set(classes).size !== 5 || classes.some(label => typeof label !== 'string' || !label.trim())) {
    throw new Error('Expected four distinct pose classes and a fifth fallback class.');
  }
  if (modelUrl.href !== currentClassifier.releaseUrl) {
    throw new Error('PoseClassifier must match the current release in classifier-releases.json.');
  }
  return {
    MODEL_URL: textInput(modelUrl.href),
    MODEL_FILES: textInput(JSON.stringify(classifierBrowserFiles(currentClassifier))),
    CLASSES: textInput(JSON.stringify(classes)),
  };
}

export function refreshPoseOfferInputs(project) {
  installPoseExtension(project);
  const stage = project.targets.find(target => target.isStage);
  const offer = stage?.blocks.manjuPoseOfferAction;
  if (offer?.opcode !== id + '_offer') {
    throw new Error('Use a work SB3 with the pose participation controls installed.');
  }
  Object.assign(offer.inputs, poseOfferInputs());
}

function installPoseExtension(project) {
  project.extensionURLs ??= {};
  project.extensions ??= [];
  const bundledCode = new URL('./extension.bundle.js', import.meta.url);
  if (existsSync(bundledCode)) {
    const bundle = readFileSync(bundledCode);
    project.extensionURLs[id] = 'data:text/javascript;base64,' + bundle.toString('base64');
  }
  const url = project.extensionURLs[id];
  const prefix = 'data:text/javascript;base64,';
  const code = url?.startsWith(prefix) && Buffer.from(url.slice(prefix.length), 'base64');
  if (!code || !code.includes('// Kamishibai capability: verified-pose-classifier-v1')) {
    throw new Error('Use a work SB3 with verified pose support or run node pose/build.mjs first.');
  }
  if (!code.includes('// Kamishibai capability: localized-pose-ui-v1')) {
    throw new Error('Run node pose/build.mjs to include the localized camera controls.');
  }
  if (!project.extensions.includes(id)) project.extensions.push(id);
}

export function installPoseSupport(project) {
  installPoseExtension(project);
  const stage = project.targets.find(target => target.isStage);
  const actions = [
    ['Offer', 'offer', poseOfferInputs()],
    ['CloseOffer', 'hideOffer', {}],
    ...actors.map(actor => [actor, 'gate', {ACTOR: textInput(actor)}]),
    ['Finish', 'stop', {}],
  ];
  for (const [index, [key, opcode, inputs]] of actions.entries()) {
    const broadcast = 'manjuPose' + key;
    const broadcastId = broadcast + 'Broadcast';
    const hat = broadcast + 'Hat';
    const action = broadcast + 'Action';
    stage.broadcasts[broadcastId] = broadcast;
    stage.blocks[hat] = {
      opcode: 'event_whenbroadcastreceived', parent: null, next: action,
      inputs: {}, fields: {BROADCAST_OPTION: [broadcast, broadcastId]},
      shadow: false, topLevel: true, x: 1050, y: 150 * index,
    };
    stage.blocks[action] = {
      opcode: id + '_' + opcode, parent: hat, next: null,
      inputs, fields: {},
      shadow: false, topLevel: false,
    };
  }
}
