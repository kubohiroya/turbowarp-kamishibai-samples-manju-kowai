import {prompts, poseScoreThreshold} from './gestures.mjs';

const threshold = poseScoreThreshold * 100 + '%';

// App 4.0.88 keeps the subtitle selector mounted after the settings dialog closes.
// Before the viewer opens it, match the story's browser-language order and default.
export function subtitleLanguage(mount, languages) {
  const select = mount.querySelector('[data-dsl4-settings-language="subtitle"]');
  if (select?.options.length) return select.value === 'en' ? 'en' : 'ja';
  for (const tag of languages) {
    const language = tag.split('-')[0].toLowerCase();
    if (language === 'en' || language === 'ja') return language;
  }
  return 'ja';
}

export const messages = {
  ja: {
    camera: 'カメラでポーズ参加',
    on: 'オン', off: 'オフ', starting: '準備中…',
    noCamera: 'カメラなしで上演できます。',
    prompts,
    other: {name: 'どれにも当てはまらないポーズ', shortName: '？'},
    example: title => title + 'のポーズの見本',
    instruction: name => name + 'のポーズをとろう',
    progress: '成立まで',
    scores: 'いまのポーズ信頼度',
    scoreGroup: '舞台の左から、吉、八、熊、松つぁん。最後に、どれにも当てはまらないポーズの信頼度',
    score: (name, target) => name + 'の信頼度' + (target ? '（対象、しきい値' + threshold + '）' : ''),
    remaining: seconds => '残り' + seconds + '秒',
    skip: '次へ', skipLabel: '次へ（ポーズをとばす）',
    preparing: '準備中…', matching: '正しいポーズを取ろう', holding: 'そのまま！', recognized: '✓ 成立！',
    unavailable: 'カメラなしで続けます',
    extension: 'まんじゅうこわい ポーズ',
    offer: 'ポーズ参加の設定を表示 モデル [MODEL_URL] ファイル [MODEL_FILES] クラス [CLASSES]',
    hideOffer: 'ポーズ参加の設定を閉じる',
    stop: 'ポーズ参加を終了する',
    gate: '[ACTOR] のポーズを待つ',
  },
  en: {
    camera: 'Pose on camera',
    on: 'On', off: 'Off', starting: 'Starting…',
    noCamera: 'Watch without a camera.',
    prompts: {
      Kichi: {name: 'Kichi', title: 'Kichi shooing away a snake', hint: 'Wave one hand to shoo the snake away.'},
      Hachi: {name: 'Hachi', title: 'Hachi brushing away a spider', hint: 'Touch your neck with one hand. Sweep the other over your head.'},
      Kuma: {name: 'Kuma', title: 'Kuma hiding his belly button from the thunder god', hint: 'Hunch your shoulders and cover your belly button with both hands.'},
      Matsu: {name: 'Matsu', title: 'Matsu cowering at the sight of manju', hint: 'Crouch down and hide your mouth behind your sleeve.'},
    },
    other: {name: 'None of these poses', shortName: '?'},
    example: title => 'Example pose: ' + title,
    instruction: name => 'Copy ' + name + '’s pose',
    progress: 'Progress',
    scores: 'Pose confidence',
    scoreGroup: 'Pose confidence from left to right: Kichi, Hachi, Kuma, Matsu, and none of these poses',
    score: (name, target) => 'Confidence: ' + name + (target ? ' (target, ' + threshold + ' required)' : ''),
    remaining: seconds => seconds + 's left',
    skip: 'Skip', skipLabel: 'Skip this pose',
    preparing: 'Getting ready…', matching: 'Match the pose', holding: 'Hold it!', recognized: '✓ Got it!',
    unavailable: 'Continuing without a camera',
    extension: 'Manju Kowai Poses',
    offer: 'show pose settings with model [MODEL_URL] files [MODEL_FILES] classes [CLASSES]',
    hideOffer: 'hide pose settings',
    stop: 'stop pose recognition',
    gate: 'wait for the [ACTOR] pose',
  },
};
