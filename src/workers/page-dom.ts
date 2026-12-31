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
export function renderedContent(allowScroll = false, candidates = allowScroll) {
  const cache = new WeakMap<Element, string>();
  const possibleText = new WeakMap<Element, string>();
  // CSS overflow clips at the padding box. Intersect axes independently,
  // including text ranges, which can extend outside their own element.
  type Area = { left: number; top: number; right: number; bottom: number; unknown?: boolean };
  const clips = new WeakMap<Element, Area>();
  const boxes = new WeakMap<Element, Area>();
  function clip(el: Element | null): Area {
    if (!el)
      return allowScroll
        ? { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
        : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const cached = clips.get(el);
    if (cached) return cached;
    const area = { ...clip(el.parentElement) };
    const style = getComputedStyle(el);
    // clip-path also clips the element itself. Its default reference is
    // the border box, unlike overflow which clips descendants at padding.
    if (style.maskImage && style.maskImage !== 'none') area.unknown = true;
    if (style.clipPath && style.clipPath !== 'none') {
      const match = /^inset\(([^()]+)\)$/.exec(style.clipPath);
      const parts = match?.[1].trim().split(/\s+/) ?? [];
      const box = el.getBoundingClientRect();
      const [top, right = top, bottom = top, left = right] = parts;
      const px = (v: string, size: number, layout: number) =>
        parseFloat(v) * (v.endsWith('%') ? size / 100 : size / (layout || size || 1));
      if (
        !parts.length ||
        parts.length > 4 ||
        el.getClientRects().length !== 1 ||
        !parts.every((v) => /^-?(?:\d+\.?\d*|\.\d+)(px|%)$/.test(v))
      ) {
        area.unknown = true;
      } else {
        const html = el as HTMLElement;
        area.top = Math.max(area.top, box.top + px(top, box.height, html.offsetHeight));
        area.bottom = Math.min(area.bottom, box.bottom - px(bottom, box.height, html.offsetHeight));
        area.left = Math.max(area.left, box.left + px(left, box.width, html.offsetWidth));
        area.right = Math.min(area.right, box.right - px(right, box.width, html.offsetWidth));
      }
    }
    boxes.set(el, { ...area });
    const clipsAxis = (overflow: string) =>
      overflow !== 'visible' && !(allowScroll && (overflow === 'auto' || overflow === 'scroll'));
    if (
      style.display !== 'contents' &&
      style.display !== 'inline' &&
      (clipsAxis(style.overflowX) || clipsAxis(style.overflowY))
    ) {
      const box = el.getBoundingClientRect();
      const sx = box.width / ((el as HTMLElement).offsetWidth || box.width || 1);
      const sy = box.height / ((el as HTMLElement).offsetHeight || box.height || 1);
      const x = box.left + el.clientLeft * sx,
        y = box.top + el.clientTop * sy;
      if (clipsAxis(style.overflowX)) {
        area.left = Math.max(area.left, x);
        area.right = Math.min(area.right, x + el.clientWidth * sx);
      }
      if (clipsAxis(style.overflowY)) {
        area.top = Math.max(area.top, y);
        area.bottom = Math.min(area.bottom, y + el.clientHeight * sy);
      }
    }
    clips.set(el, area);
    return area;
  }
  // A browser hit can nominate a clipped control for inspection or a tap.
  // It cannot establish that all its text is painted for an assertion.
  function intersects(r: DOMRect, area: ReturnType<typeof clip>, el: Element, scrollableBox = false) {
    return (
      (!area.unknown ||
        (candidates &&
          ((allowScroll && scrollableBox) ||
            el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))))) &&
      Math.min(r.right, area.right) > Math.max(r.left, area.left) &&
      Math.min(r.bottom, area.bottom) > Math.max(r.top, area.top)
    );
  }
  function visible(el: Element) {
    clip(el);
    return (
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      Array.from(el.getClientRects()).some((r) => intersects(r, boxes.get(el)!, el, true))
    );
  }
  function textRange(node: Text, area: ReturnType<typeof clip>) {
    const range = document.createRange();
    // Split only partially clipped runs so a visible prefix cannot expose
    // the remaining lines or suffix of a long text node.
    function part(start: number, end: number): string {
      range.setStart(node, start);
      range.setEnd(node, end);
      const rects = Array.from(range.getClientRects());
      if (!rects.some((r) => intersects(r, area, node.parentElement!))) return '';
      if (
        end - start <= 1 ||
        rects.every(
          (r) => r.left >= area.left && r.top >= area.top && r.right <= area.right && r.bottom <= area.bottom,
        )
      )
        return node.data.slice(start, end);
      const mid = (start + end) >>> 1;
      return part(start, mid) + part(mid, end);
    }
    return part(0, node.length);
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
    let possible = '';
    let unresolved = false;
    for (const child of el.childNodes) {
      if (child instanceof Text) {
        if (style.visibility !== 'visible' || !child.data) continue;
        const area = clip(el);
        const text = textRange(child, area);
        // A possible match may veto absence. Still apply known rectangular
        // clips so a masked sibling cannot resurrect fully clipped text.
        if (area.unknown) {
          unresolved = true;
          possible += textRange(child, { ...area, unknown: false });
        } else possible += text;
        result += style.whiteSpace.startsWith('pre') ? text : text.replace(/[\t\n\r ]+/g, ' ');
      } else if (child instanceof Element) {
        if (child.localName === 'br') {
          result += '\n';
          continue;
        }
        const text = collect(child);
        const alternative = possibleText.get(child);
        possible += alternative ?? text;
        if (alternative !== undefined) {
          unresolved = true;
          if (!text && alternative.trim()) result += '\n';
        }
        if (!text) continue;
        const display = getComputedStyle(child).display;
        result += display.startsWith('inline') || display === 'contents' ? text : '\n' + text + '\n';
      }
    }
    if (unresolved) possibleText.set(el, possible.toLowerCase().replace(/\s+/g, ''));
    cache.set(el, result);
    return result;
  }
  return {
    visible,
    uncertain(el: Element) {
      return clip(el).unknown === true;
    },
    uncertainText(el: Element, key?: string) {
      collect(el);
      return key ? possibleText.get(el)?.includes(key) === true : possibleText.has(el);
    },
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
  opts: SimulatorInteractOptions & { style?: { property: string; equals: string } },
  checkOnly: boolean,
  { visible, text: rendered, uncertain, uncertainText }: ReturnType<typeof renderedContent>,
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
  const candidates = nodes;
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
    // A definite match settles existence. Only consult possible clipped
    // text on misses or when a unique value/style is required. The same
    // traversal that collects text records uncertainty for each subtree.
    if (!nodes.length || opts.value !== undefined || opts.style) {
      const key = needle?.replace(/\s+/g, '');
      if (key && !opts.selector && uncertainText(root, key)) return { uncertainClip: true } as const;
      for (const el of candidates) {
        if (key) {
          if (opts.selector && uncertainText(el, key)) return { uncertainClip: true } as const;
          if (!el.getAttribute('placeholder')?.toLowerCase().includes(needle!)) continue;
        }
        if (uncertain(el) || (opts.value !== undefined && uncertainText(el)))
          return { uncertainClip: true } as const;
      }
    }
    const node = nodes.length === 1 ? nodes[0] : undefined;
    const field = node?.matches('input,textarea')
      ? node
      : Array.from(node?.querySelectorAll('input,textarea') ?? []).find(visible);
    const actual = field ? (field as HTMLInputElement).value : node ? rendered(node) : undefined;
    return {
      found: nodes.length > 0,
      count: nodes.length,
      styleMatches:
        node && opts.style
          ? getComputedStyle(node).getPropertyValue(opts.style.property).trim() === opts.style.equals
          : undefined,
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
