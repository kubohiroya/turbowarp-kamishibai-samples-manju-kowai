// The four poses the audience can copy. Keys are the class names of the trained model.
export const poseGuideArtwork = {
  Kichi: '02-frights/kichi.png',
  Hachi: '02-frights/hachi.png',
  Kuma: '02-frights/kuma.png',
  Matsu: '03-confession/matsu.png',
};

export const poseGuides = {
  ja: {
    Kichi: {label: '吉', title: '吉のポーズをとろう', hint: '片手を横に振って、蛇を追い払う。', imageAlt: '蛇をこわがる吉のポーズの見本'},
    Hachi: {label: '八', title: '八のポーズをとろう', hint: '片手で首元を押さえ、反対の手で頭上を払う。', imageAlt: '蜘蛛をこわがる八のポーズの見本'},
    Kuma: {label: '熊', title: '熊のポーズをとろう', hint: '首をすくめ、両手でへそを押さえる。', imageAlt: '雷をこわがる熊のポーズの見本'},
    Matsu: {label: '松', title: '松つぁんのポーズをとろう', hint: '片袖で口元を隠し、身をすくめる。', imageAlt: 'まんじゅうをこわがる松つぁんのポーズの見本'},
    Other: {label: '？'},
  },
  en: {
    Kichi: {label: 'Kichi', title: 'Copy Kichi’s pose', hint: 'Wave one hand to shoo the snake away.', imageAlt: 'Example pose: Kichi shooing away a snake'},
    Hachi: {label: 'Hachi', title: 'Copy Hachi’s pose', hint: 'Touch your neck with one hand. Sweep the other over your head.', imageAlt: 'Example pose: Hachi brushing away a spider'},
    Kuma: {label: 'Kuma', title: 'Copy Kuma’s pose', hint: 'Hunch your shoulders and cover your belly button with both hands.', imageAlt: 'Example pose: Kuma hiding his belly button from the thunder god'},
    Matsu: {label: 'Matsu', title: 'Copy Matsu’s pose', hint: 'Crouch down and hide your mouth behind your sleeve.', imageAlt: 'Example pose: Matsu cowering at the sight of manju'},
    Other: {label: '?'},
  },
};

export const poseRecognition = {
  camera: 'optional',
  sequence: {confidenceThreshold: 0.6, fullConfidenceHoldSeconds: 1, requireTopMatch: true, timeoutSeconds: 45},
  navigation: {allowSkip: true},
  preview: {
    mirroring: 'mirrored', position: 'full-stage', opacity: 0.2,
    overlay: {visible: true, minimumConfidence: 0.3, boneStyle: {color: '#72ffe3'}},
  },
  feedback: {
    mode: 'presenter', style: 'stage-overlay',
    // Whoever is awaited stays bright, so the audience sees at once whom to copy.
    dimOthers: {actors: Object.keys(poseGuideArtwork), brightness: -50},
    theme: {
      background: '#271b15f5', text: '#fff4e4', secondaryText: '#ead7bf', border: '#b39778',
      waiting: '#ffd582', matching: '#a8efbe', inactive: '#b99e82', button: '#7a4a2b',
    },
    classes: Object.entries(poseGuides.ja).map(([pose, {label}]) => ({pose, label})),
    guides: Object.fromEntries(Object.keys(poseGuideArtwork).map(pose => [pose, {image: `PoseGuide${pose}`}])),
  },
};
