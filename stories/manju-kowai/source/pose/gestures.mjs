export const prompts = {
  Kichi: {name: '吉', title: '蛇をこわがる吉', hint: '片手を横に振って、蛇を追い払う。'},
  Hachi: {name: '八', title: '蜘蛛をこわがる八', hint: '片手で首元を押さえ、反対の手で頭上を払う。'},
  Kuma: {name: '熊', title: '雷をこわがる熊', hint: '首をすくめ、両手でへそを押さえる。'},
  Matsu: {name: '松つぁん', shortName: '松', title: 'まんじゅうをこわがる松つぁん', hint: '片袖で口元を隠し、身をすくめる。'},
};

export const poseKeypointConfidence = 0.30;

function frameFrom(pose) {
  const joints = new Map((pose?.keypoints ?? []).filter(point => point.score >= poseKeypointConfidence)
    .map(({part, position}) => [part, position]));
  const left = joints.get('leftShoulder');
  const right = joints.get('rightShoulder');
  if (!left || !right) return null;
  const width = Math.hypot(left.x - right.x, left.y - right.y);
  if (width < 24) return null;
  const middleX = (left.x + right.x) / 2;
  const middleY = (left.y + right.y) / 2;
  const local = name => {
    const point = joints.get(name);
    return point ? {x: (point.x - middleX) / width, y: (point.y - middleY) / width} : null;
  };
  const leftHip = local('leftHip');
  const rightHip = local('rightHip');
  return {
    hands: [local('leftWrist'), local('rightWrist')],
    elbows: [local('leftElbow'), local('rightElbow')],
    eyes: [local('leftEye'), local('rightEye')],
    nose: local('nose'),
    hips: leftHip && rightHip ? (leftHip.y + rightHip.y) / 2 : null,
  };
}

const between = (value, first, last) => value >= first && value <= last;
const nearNeck = hand => hand && Math.abs(hand.x) < 0.55 && between(hand.y, -0.48, 0.20);
const visibleEyes = eyes => eyes.filter(Boolean);

function mouthPosition(nose, [leftEye, rightEye]) {
  if (nose) return {x: nose.x, y: nose.y + 0.13};
  // A sleeve can hide the nose. Visible eyes provide a reference before falling back to the shoulders.
  const eyes = visibleEyes([leftEye, rightEye]);
  if (eyes.length) {
    return {
      x: eyes.length === 2 ? (eyes[0].x + eyes[1].x) / 2 : eyes[0].x * 0.5,
      y: eyes.reduce((total, eye) => total + eye.y, 0) / eyes.length + 0.24,
    };
  }
  return {x: 0, y: -0.38};
}

function coversMouth(wrist, elbow, mouth) {
  if (!wrist || wrist.y > -0.12 || Math.abs(wrist.x - mouth.x) > 0.52) return false;
  const verticalOffset = Math.abs(wrist.y - mouth.y);
  // Both a level forearm across the mouth and a raised sleeve are valid. When
  // the elbow is missing, require a tighter match at the face.
  return verticalOffset <= (elbow ? 0.26 : 0.18);
}

export function createGestureRecognizer(actor) {
  if (!Object.hasOwn(prompts, actor)) throw new TypeError('Unknown gesture actor: ' + actor);
  const samples = [[], []];
  let heldSince = null;
  let neutral = null;
  const held = (active, time) => {
    heldSince = active ? (heldSince ?? time) : null;
    return heldSince !== null && time - heldSince >= 300;
  };
  const sweep = (index, point, time, width) => {
    if (!point) {
      samples[index] = [];
      return false;
    }
    const recent = samples[index].filter(sample => time - sample.time <= 1050);
    recent.push({x: point.x, time});
    samples[index] = recent;
    if (recent.length < 3 || time - recent[0].time < 175) return false;
    const x = recent.map(sample => sample.x);
    return Math.max(...x) - Math.min(...x) >= width;
  };

  return function recognize(pose, time) {
    const frame = frameFrom(pose);
    if (!frame) {
      samples[0] = [];
      samples[1] = [];
      heldSince = null;
      return false;
    }
    const {hands, elbows, eyes, nose, hips} = frame;
    if (actor === 'Kichi') {
      return hands.map((hand, index) => sweep(index,
        hand && Math.abs(hand.x) < 1.25 && between(hand.y, -0.45, 0.80) ? hand : null, time, 0.24,
      )).some(Boolean);
    }
    if (actor === 'Hachi') {
      const headY = nose?.y ?? visibleEyes(eyes)[0]?.y;
      return hands.map((hand, index) => {
        const other = hands[1 - index];
        // The sweep already requires a continuous neck-hand position for at
        // least 175 ms. Capture the start of the sweep as soon as that hand lands.
        const raised = nearNeck(hand) && headY !== undefined && other &&
          Math.abs(other.x) < 1.10 && other.y < headY - 0.20;
        return sweep(index, raised ? other : null, time, 0.18);
      }).some(Boolean);
    }
    if (actor === 'Kuma') {
      const navel = hips === null ? 1.06 : hips * 0.68;
      const hasHands = hands.every(hand => hand && Math.abs(hand.x) < 0.48 && Math.abs(hand.y - navel) < 0.34);
      const distance = nose ? -nose.y : null;
      if (!hasHands && distance !== null && between(distance, 0.35, 1.0)) {
        neutral = neutral === null ? distance : Math.max(neutral * 0.997, distance);
      }
      const shoulderRaised = distance !== null && distance <= (neutral === null ? 0.47 : neutral - 0.11);
      return held(hasHands && shoulderRaised, time);
    }
    const mouth = mouthPosition(nose, eyes);
    const overhead = hands.some(wrist => wrist && wrist.y < mouth.y - 0.55);
    return held(!overhead && hands.some((wrist, index) => coversMouth(wrist, elbows[index], mouth)), time);
  };
}

export const poseScoreThreshold = 0.60;
export const fullConfidenceHoldSeconds = 1;
export const poseTimeoutSeconds = 45;
const maxSampleGapMs = 500;

export function bestPosePrediction(predictions) {
  return predictions.reduce((top, prediction) =>
    !top || prediction.probability > top.probability ? prediction : top, null);
}

export function createPoseCharge(expected) {
  let previousMatch = null;
  let chargedMilliseconds = 0;
  const requiredMilliseconds = fullConfidenceHoldSeconds * 1000;
  return (predictions, now) => {
    const best = bestPosePrediction(predictions);
    const matches = best?.className === expected && best.probability >= poseScoreThreshold;
    if (matches && previousMatch !== null) {
      // Limit what an unobserved interval can contribute if the renderer or camera stalls.
      const elapsed = Math.min(maxSampleGapMs, Math.max(0, now - previousMatch));
      chargedMilliseconds = Math.min(requiredMilliseconds, chargedMilliseconds + elapsed * best.probability);
    }
    previousMatch = matches ? now : null;
    return {
      best,
      matches,
      progress: chargedMilliseconds / requiredMilliseconds,
      recognized: matches && chargedMilliseconds >= requiredMilliseconds,
    };
  };
}

// Keep brief motions visible in the guide independently of classifier acceptance.
export function createPoseAttempt(expected) {
  const chargePose = createPoseCharge(expected);
  const motionGraceMs = 1200;
  let lastMotionAt = null;
  return (predictions, motion, now) => {
    if (motion) lastMotionAt = now;
    return {
      recognized: chargePose(predictions, now).recognized,
      motionDetected: lastMotionAt !== null && now - lastMotionAt <= motionGraceMs,
    };
  };
}
