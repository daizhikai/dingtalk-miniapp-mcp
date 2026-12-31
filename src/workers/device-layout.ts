import type { Device } from '../core/device.js';

// Runs inside the active page. Lyra normally applies an independent scale to a fixed phone.
export async function layoutPage(device: Device) {
  const { width, height, safeArea } = device;
  const shell = parent.document;
  const panel = parent.frameElement as HTMLElement;
  const page = window.frameElement as HTMLElement;
  const content = page.closest('.simulator-content') as HTMLElement;
  if (!panel || !content) throw Error('Unsupported Lyra frame');
  let changed = false;
  const css = (doc: Document, rules: string) => {
    let style = doc.querySelector<HTMLStyleElement>('style[data-ding-layout]');
    if (!style) {
      style = doc.createElement('style');
      style.dataset.dingLayout = '';
      doc.head.append(style);
    }
    if (style.textContent !== rules) {
      style.textContent = rules;
      changed = true;
    }
  };
  const size = 'width:' + width + 'px!important;height:' + height + 'px!important;';
  const vars = Object.entries(safeArea)
    .map(([side, n]) => '--safe-area-inset-' + side + ':' + n + 'px!important;')
    .join('');
  if (!panel.hasAttribute('data-ding-panel')) panel.dataset.dingPanel = '';
  css(
    panel.ownerDocument,
    'iframe[data-ding-panel]{position:fixed!important;inset:0!important;z-index:1000!important;max-width:none!important;' +
      size +
      '}',
  );
  const bar = safeArea.top + 44;
  css(
    shell,
    `
 .__lyra-simulator-wrapper div:has(>.simulator-content){position:fixed!important;inset:0!important;margin:0!important;${size}}
 .simulator-content>:not(:has(.tr-page)),.simulator-topbar,.simulator-toolbar{display:none!important}
 .simulator-content,.simulator-content>div:has(.tr-page){position:absolute!important;inset:0!important;transform:none!important;margin:0!important;padding:0!important;border:none!important;border-radius:0!important;${size}}
 .simulator-content:has(.tr-page){overflow:hidden!important}
 .simulator-content:before,.simulator-content:after{display:none!important}
 .simulator-content *,.simulator-content,html{--status-bar-height:${safeArea.top}px!important;--status-bar-notch-height:${safeArea.top}px!important;--scroll-container-padding-top:${bar}px!important;${vars}}
 .tr-page{ ${size} }
 .tr-page-scroll-container:not([style*="padding-top: 0px"]){padding-top:${bar}px!important}
 .tr-page-iframe{width:100%!important}
 `,
  );
  css(document, 'html{width:100%!important;font-size:calc(100vw / 7.5)!important;' + vars + '}');
  if (changed) await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  // minidev shadows Chrome's native accessors with writable constants.
  const actual = document.documentElement.clientWidth;
  for (const [key, value] of Object.entries({
    innerWidth: actual,
    devicePixelRatio: parent.devicePixelRatio,
  })) {
    if (Object.getOwnPropertyDescriptor(window, key)?.writable) Reflect.set(window, key, value);
  }
  const rect = page.getBoundingClientRect();
  return {
    width: actual,
    height: innerHeight,
    dpr: devicePixelRatio,
    x: rect.x,
    y: rect.y,
    renderWidth: rect.width,
    renderHeight: rect.height,
  };
}
