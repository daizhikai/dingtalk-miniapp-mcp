import type { CdpClient } from '../core/cdp-client.js';
import type { SimulatorInteractOptions } from '../adapters/types.js';
import type { SimulatorRect } from '../types.js';

export function inside(box: SimulatorRect, x: number, y: number) {
  return x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;
}
export async function gesture(
  cdp: CdpClient,
  opts: SimulatorInteractOptions,
  box: SimulatorRect,
  x: number,
  y: number,
) {
  const { action } = opts;
  const direction = action === 'pull_refresh' ? 'down' : action === 'load_more' ? 'up' : opts.direction;
  let endX = x,
    endY = y;
  if (action === 'drag') {
    endX = opts.toX!;
    endY = opts.toY!;
  }
  if (['swipe', 'pull_refresh', 'load_more'].includes(action)) {
    const horizontal = direction === 'left' || direction === 'right';
    const distance = opts.distance ?? Math.min(180, (horizontal ? box.width : box.height) * 0.35);
    const delta = direction === 'left' || direction === 'up' ? -distance : distance;
    if (horizontal) endX += delta;
    else endY += delta;
  }
  if (!inside(box, endX, endY)) return false;
  const duration = opts.durationMs ?? (action === 'long_press' ? 750 : action === 'tap' ? 0 : 350);
  const steps = endX === x && endY === y ? 1 : Math.ceil(duration / 16);
  const emit = (type: string, touchPoints: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await emit('touchStart', [{ x, y }]);
  try {
    const start = Date.now();
    for (let i = 1; i <= steps; i++) {
      const fraction = i / steps;
      const delay = start + duration * fraction - Date.now();
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      if (steps > 1)
        await emit('touchMove', [{ x: x + (endX - x) * fraction, y: y + (endY - y) * fraction }]);
    }
    await emit('touchEnd', []);
  } catch (e) {
    await emit('touchCancel', []).catch(() => {});
    throw e;
  }
  return true;
}
