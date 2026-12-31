// Serialized into the selected page's default CDP context. Keep these functions self-contained.
import type { SimulatorInteractOptions } from '../adapters/types.js';
declare global {
  interface Window {
    __dingRefs?: Map<string, { el: HTMLElement; signature: string }>;
  }
}
export function pageVisible() {
  let w: Window = window;
  while (w !== w.top) {
    const frame = w.frameElement;
    if (!frame) return false;
    const r = frame.getBoundingClientRect();
    if (
      !r.width ||
      !r.height ||
      w.parent.document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== frame
    )
      return false;
    w = w.parent;
  }
  return true;
}
// Serialized for both snapshots and locators. Never read an ancestor's innerText:
// Chrome includes opacity-zero descendants there and in accessibility names.
export function renderedContent() {
  const cache = new WeakMap<Element, string>();
  function visible(el: Element) {
    const rect = el.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    );
  }
  function collect(el: Element): string {
    const cached = cache.get(el);
    if (cached !== undefined) return cached;
    const style = getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.opacity === '0' ||
      style.contentVisibility === 'hidden' ||
      el.matches('script,style,template,noscript')
    )
      return '';
    let result = '';
    for (const child of el.childNodes) {
      if (child instanceof Text) {
        if (style.visibility !== 'visible' || !child.data) continue;
        const range = document.createRange();
        range.selectNodeContents(child);
        if (Array.from(range.getClientRects()).some((r) => r.width > 0 && r.height > 0)) {
          result += style.whiteSpace.startsWith('pre') ? child.data : child.data.replace(/[\t\n\r ]+/g, ' ');
        }
      } else if (child instanceof Element) {
        if (child.localName === 'br') {
          result += '\n';
          continue;
        }
        const text = collect(child);
        if (!text) continue;
        const display = getComputedStyle(child).display;
        result += display.startsWith('inline') || display === 'contents' ? text : '\n' + text + '\n';
      }
    }
    cache.set(el, result);
    return result;
  }
  return {
    visible,
    text(el: Element) {
      // The snapshot root itself can have an invisible ancestor outside the app subtree.
      let box: Element | null = el;
      while (box && getComputedStyle(box).display === 'contents') box = box.parentElement;
      if (!box?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return '';
      return collect(el)
        .replace(/ *\n[ \n]*/g, '\n')
        .trim();
    },
  };
}
export async function locate(
  opts: SimulatorInteractOptions,
  checkOnly: boolean,
  { visible, text: rendered }: ReturnType<typeof renderedContent>,
) {
  const saved = opts.ref ? window.__dingRefs?.get(opts.ref) : undefined;
  const stale = () => saved && (!saved.el.isConnected || saved.el.outerHTML !== saved.signature);
  if (opts.ref && (!saved || stale())) return { error: 'STALE_REF' } as const;
  const root = document.getElementById('__react-content') || document.body;
  // During reload Chrome can announce the frame before the document has a body.
  if (!root) return checkOnly ? { found: false } : ({ error: 'ELEMENT_NOT_FOUND' } as const);
  const needle = opts.text?.trim().toLowerCase();
  const label = (el: HTMLElement) =>
    (rendered(el) || el.getAttribute('placeholder') || '').trim().toLowerCase();
  let nodes = saved ? [saved.el] : Array.from(root.querySelectorAll<HTMLElement>(opts.selector || '*'));
  nodes = nodes.filter(
    (el) =>
      visible(el) &&
      (!opts.parent || el.parentElement?.closest(opts.parent)) &&
      Object.entries(opts.attributes ?? {}).every(([k, v]) => el.getAttribute(k) === v),
  );
  if (needle && !saved) {
    nodes = nodes.filter((el) => label(el).includes(needle));
    const exact = nodes.filter((el) => label(el) === needle);
    if (exact.length) nodes = exact;
    if (!opts.selector)
      nodes = nodes.filter((el) => !nodes.some((other) => el !== other && el.contains(other)));
  }
  if (checkOnly) {
    const node = nodes.length === 1 ? nodes[0] : undefined;
    const field = node?.matches('input,textarea')
      ? node
      : Array.from(node?.querySelectorAll('input,textarea') ?? []).find(visible);
    const actual = field ? (field as HTMLInputElement).value : node ? rendered(node) : undefined;
    return {
      found: nodes.length > 0,
      count: nodes.length,
      valueMatches: actual !== undefined && actual === opts.value,
    };
  }
  if (!nodes.length) return { error: saved ? 'NOT_ACTIONABLE' : 'ELEMENT_NOT_FOUND' } as const;
  if (nodes.length > 1)
    return {
      error: 'AMBIGUOUS_ELEMENT',
      candidates: nodes.slice(0, 10).map((el) => ({
        id: el.id,
        className: el.className,
        text: label(el).slice(0, 80),
        parent: el.parentElement?.id,
      })),
    } as const;
  let el = nodes[0];
  if (opts.action === 'input' || opts.action === 'clear') {
    const field = el.matches('input,textarea,[contenteditable=true]')
      ? el
      : el.querySelector<HTMLElement>('input,textarea,[contenteditable=true]');
    if (!field || field.matches(':read-only')) return { error: 'NOT_ACTIONABLE' } as const;
    el = field;
  }
  const before = el.outerHTML;
  const first = el.getBoundingClientRect();
  if (
    first.top < 0 ||
    first.left < 0 ||
    first.bottom > innerHeight ||
    first.right > innerWidth ||
    !el.contains(document.elementFromPoint(first.left + first.width / 2, first.top + first.height / 2))
  )
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  if (stale() || !el.isConnected || before !== el.outerHTML) return { error: 'STALE_REF' } as const;
  const box = el.getBoundingClientRect();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const r = el.getBoundingClientRect();
  if (
    stale() ||
    before !== el.outerHTML ||
    Math.abs(box.x - r.x) +
      Math.abs(box.y - r.y) +
      Math.abs(box.width - r.width) +
      Math.abs(box.height - r.height) >
      1
  )
    return { error: 'NOT_ACTIONABLE' } as const;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!visible(el) || !hit || !el.contains(hit) || hit.closest(':disabled,[aria-disabled=true],[inert]'))
    return { error: 'NOT_ACTIONABLE' } as const;
  return {
    node: {
      tag: el.localName,
      text: label(el).slice(0, 120),
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
    },
  };
}
