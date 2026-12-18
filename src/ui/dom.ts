// Ajudantes para montar a tela. Texto sempre entra como texto, nunca como código.

type Child = Node | string | number | null | undefined | false;
type Nested = Child | Nested[];
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: Nested[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (key === 'class') node.className = String(value);
      else if (key === 'style') node.setAttribute('style', String(value));
      else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

function append(node: Node, children: Nested[]): void {
  for (const child of children) {
    if (Array.isArray(child)) append(node, child);
    else if (child === null || child === undefined || child === false) continue;
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag: string, attrs: Record<string, string | number> = {}, ...children: (SVGElement | string)[]): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const c of children) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return node;
}

// Ícones de linha (desenhados aqui, não emojis), feitos de caminhos fixos.
const ICONS: Record<string, string[]> = {
  home: ['M3 11l9-7 9 7', 'M5 10v10h14V10'],
  month: ['M3 5h18v16H3z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
  plan: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  goals: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10', 'M12 11.5v1'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  left: ['M15 6l-6 6 6 6'],
  right: ['M9 6l6 6-6 6'],
  plus: ['M12 5v14', 'M5 12h14'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  copy: ['M8 8h12v12H8z', 'M4 16V4h12'],
  check: ['M5 12l5 5 9-10'],
  history: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5', 'M12 8v4l3 2'],
  home2: ['M4 10l8-6 8 6v10H4z'],
  card: ['M3 6h18v12H3z', 'M3 10h18'],
  bolt: ['M13 3L5 14h6l-1 7 8-11h-6z'],
  flame: ['M12 3c3 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-7 1 2 2 3 3 3 0-3 0-5 0-7z'],
  wifi: ['M2 9a15 15 0 0 1 20 0', 'M5 13a10 10 0 0 1 14 0', 'M8.5 16.5a5 5 0 0 1 7 0', 'M12 20h.01'],
  receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6'],
  lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4'],
  download: ['M12 4v12', 'M6 10l6 6 6-6', 'M4 20h16'],
};

export function icon(name: keyof typeof ICONS | string, size = 22): SVGElement {
  const paths = ICONS[name] ?? ICONS.receipt!;
  return svg(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    ...paths.map((d) => svg('path', { d })),
  );
}

/** Ícone para cada conta, pelo nome. */
export function billIcon(name: string): SVGElement {
  const n = name.toLowerCase();
  if (n.includes('aluguel')) return icon('home2');
  if (n.includes('cart')) return icon('card');
  if (n.includes('luz') || n.includes('energia')) return icon('bolt');
  if (n.includes('gás') || n.includes('gas')) return icon('flame');
  if (n.includes('internet')) return icon('wifi');
  return icon('receipt');
}
