const doubleTapInterval = 320;
const tapMotionLimit = 16;
const doubleTapMotionLimit = 32;

function distance(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export function watchStageMarginNavigation(canvas) {
  const player = canvas?.closest('.sc-root');
  const view = canvas?.ownerDocument.defaultView;
  if (!player || !view) return;

  let down;
  let previous;
  function reset() {
    down = undefined;
    previous = undefined;
  }

  function marginPoint(event) {
    // The Packager leaves the bare player element in the letterbox margins.
    if (!event.isPrimary || event.target !== player) return;
    const {clientX: x, clientY: y, pointerId: id, timeStamp: time} = event;
    const {left, right, top, bottom} = canvas.getBoundingClientRect();
    if (bottom <= top || right <= left || y < top || y >= bottom) return;
    if (x < left) return {x, y, id, time, code: 'ArrowLeft'};
    if (x >= right) return {x, y, id, time, code: 'ArrowRight'};
  }

  function onDown(event) {
    if (event.pointerType !== 'touch') return;
    down = marginPoint(event);
    if (!down) previous = undefined;
  }

  function onMove(event) {
    if (event.pointerType === 'touch' && down?.id === event.pointerId &&
      distance(down, {x: event.clientX, y: event.clientY}) > tapMotionLimit) reset();
  }

  function onUp(event) {
    if (event.pointerType !== 'touch') return;
    const up = marginPoint(event);
    const start = down;
    down = undefined;
    if (!start || !up || up.id !== start.id || up.code !== start.code ||
      up.time - start.time > doubleTapInterval || distance(start, up) > tapMotionLimit) {
      previous = undefined;
      return;
    }
    if (previous?.code === up.code && up.time - previous.time <= doubleTapInterval &&
      distance(previous, up) <= doubleTapMotionLimit) {
      previous = undefined;
      const key = {key: up.code, code: up.code, bubbles: true, cancelable: true, composed: true};
      canvas.ownerDocument.dispatchEvent(new view.KeyboardEvent('keydown', key));
      canvas.ownerDocument.dispatchEvent(new view.KeyboardEvent('keyup', key));
    } else {
      previous = up;
    }
  }

  function onCancel(event) {
    if (event.pointerType === 'touch') reset();
  }

  const originalTouchAction = player.style.touchAction;
  const setTouchAction = view.getComputedStyle(player).touchAction === 'auto';
  if (setTouchAction) player.style.touchAction = 'manipulation';
  player.addEventListener('pointerdown', onDown, true);
  player.addEventListener('pointermove', onMove, true);
  player.addEventListener('pointerup', onUp, true);
  player.addEventListener('pointercancel', onCancel, true);

  return () => {
    reset();
    player.removeEventListener('pointerdown', onDown, true);
    player.removeEventListener('pointermove', onMove, true);
    player.removeEventListener('pointerup', onUp, true);
    player.removeEventListener('pointercancel', onCancel, true);
    if (setTouchAction && player.style.touchAction === 'manipulation') {
      player.style.touchAction = originalTouchAction;
    }
  };
}
