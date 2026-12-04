import registry from './classifier-releases.json' with {type: 'json'};

const repository = 'kubohiroya/turbowarp-kamishibai-samples-manju-kowai';
const pages = 'https://kubohiroya.github.io/turbowarp-kamishibai-samples-manju-kowai/';

export const classifierReleases = registry.releases.map(release => ({
  ...release,
  releaseUrl: `https://github.com/${repository}/releases/download/${release.tag}/`,
  browserUrl: new URL(`models/${release.tag}/`, pages).href,
}));
export const currentClassifier = classifierReleases.find(({tag}) => tag === registry.current);

export function classifierBrowserFiles(classifier) {
  return classifier.files.map(file => ({...file, url: new URL(file.path, classifier.browserUrl).href}));
}
