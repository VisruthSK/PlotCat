const unsafeUrl = /^\s*(?:https?:|data:|javascript:|\/\/)/i;
const unsafeUrlFunction = /url\(\s*['"]?(?:https?:|data:|javascript:|\/\/)/i;
const numberPattern = /-?\d*\.\d+(?:e[-+]?\d+)?/gi;
const whitespaceRun = /\s+/g;
const round = value => String(Math.round(Number(value) * 1000) / 1000);
const pointMarks = new Set(['circle', 'ellipse', 'use']);
const paintProperties = ['fill', 'stroke', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dasharray'];
const markSelector = 'path,circle,ellipse,rect,line,polygon,polyline,use,image,text';
const hiddenContainers = 'defs,clipPath,marker,pattern,mask,symbol,[data-plotcat-text]';
const numericText = /^[\s\d.,+\-\u2212%$()eE]+$/;
const markNames = {
  circle: 'Points', ellipse: 'Ellipses', use: 'Markers', rect: 'Rectangles', path: 'Paths',
  line: 'Line segments', polyline: 'Lines', polygon: 'Polygons', image: 'Images'
};
const MAX_LISTED_TEXTS = 5;
const fragmentUrl = /url\(\s*(['"]?)#([^)'"]+)\1\s*\)/g;
const genericFontFamily = /^sans$|^sans-serif$|^serif$|^monospace$/i;

function parseSvgDoc(source) {
  return new DOMParser().parseFromString(source, 'image/svg+xml');
}

function serializeSvgElement(element) {
  return new XMLSerializer().serializeToString(element);
}

export function rewriteSvgIdReferences(value, ids) {
  return value
    .replace(fragmentUrl, (_, _quote, id) => `url(#${ids.get(id) || id})`)
    .replace(/^#(.+)$/, (_, id) => `#${ids.get(id) || id}`);
}

function sanitizeDoc(doc) {
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg')
    throw new Error('The runtime did not return valid SVG.');
  doc.querySelectorAll('script, foreignObject, metadata').forEach(node => node.remove());
  const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach(node => {
    if (node.parentElement?.id.startsWith('text_')) node.parentElement.setAttribute('data-plotcat-text', node.textContent.trim());
    node.remove();
  });
}

function unsafeAttribute({ name, value }) {
  const isLink = name === 'href' || name.endsWith(':href');
  return /^on/i.test(name) || (isLink && unsafeUrl.test(value)) || unsafeUrlFunction.test(value);
}

function scopeIds(doc, prefix) {
  const ids = new Map();
  let index = 0;
  doc.querySelectorAll('[id]').forEach(node => {
    const scoped = `${prefix}-id${index++}`;
    ids.set(node.id, scoped);
    node.id = scoped;
  });
  return ids;
}

function normalizeValue(value, name, ids) {
  if (value.includes('#')) value = rewriteSvgIdReferences(value, ids);
  if (value.includes('.')) value = value.replace(numberPattern, round);
  if (/\s/.test(value)) value = value.replace(whitespaceRun, ' ').trim();
  if (name === 'style') value = value.split(';').filter(Boolean).map(x => x.trim()).sort().join(';');
  return value;
}

function normalizeDoc(doc, ids) {
  doc.querySelectorAll('*').forEach(node => {
    for (let i = node.attributes.length - 1; i >= 0; i--) {
      const attr = node.attributes[i];
      if (unsafeAttribute(attr)) {
        node.removeAttribute(attr.name);
        continue;
      }
      const value = normalizeValue(attr.value, attr.name, ids);
      if (value !== attr.value) attr.value = value;
    }
  });
  doc.querySelectorAll('text').forEach(node => {
    const family = node.getAttribute('font-family');
    if (!family || genericFontFamily.test(family.trim())) {
      node.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
    }
  });
}

function referencedElement(svg, element) {
  const href = element.getAttribute('href') || element.getAttribute('xlink:href') || '';
  return href.startsWith('#') ? svg.querySelector(`#${CSS.escape(href.slice(1))}`) : null;
}

function cumulativeOpacity(element, svg) {
  let opacity = 1;
  for (let node = element; node && node !== svg.parentNode; node = node.parentElement) {
    opacity *= Number(getComputedStyle(node).opacity);
  }
  return Math.round(opacity * 100) / 100;
}

function paintOf(element, reference) {
  const computed = getComputedStyle(element);
  return Object.fromEntries(paintProperties.map(name => [
    name,
    reference?.style.getPropertyValue(name) || reference?.getAttribute(name) || computed.getPropertyValue(name)
  ]));
}

function isInvisible(paint, opacity) {
  const absent = (color, alpha) => color === 'none' || color === 'transparent' || Number(alpha) === 0;
  return opacity === 0 || (absent(paint.fill, paint['fill-opacity']) && absent(paint.stroke, paint['stroke-opacity']));
}

function boundsInViewBox(svg, element) {
  const matrix = svg.getScreenCTM().inverse().multiply(element.getScreenCTM());
  const box = element.getBBox();
  const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]]
    .map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix));
  const xs = corners.map(point => point.x), ys = corners.map(point => point.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

function round3(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function panelOf(svg, element, frame) {
  const clipped = element.closest('[clip-path]');
  const id = clipped?.getAttribute('clip-path').match(/#([^)'"]+)/)?.[1];
  const box = id && svg.querySelector(`#${CSS.escape(id)} rect`);
  if (!box) return { x: 0, y: 0, width: frame.width, height: frame.height };
  return Object.fromEntries(['x', 'y', 'width', 'height'].map(name => [name, box[name].baseVal.value]));
}

function outlineOf(element) {
  if (element.localName === 'line') return ['x1', 'y1', 'x2', 'y2'].map(name => element.getAttribute(name)).join(' ');
  return element.getAttribute('d') || element.getAttribute('points') || '';
}

function shapeOf(svg, element, frame) {
  const panel = panelOf(svg, element, frame);
  const bounds = boundsInViewBox(svg, element);
  const across = x => round3((x - panel.x) / panel.width);
  const down = y => round3((y - panel.y) / panel.height);
  if (pointMarks.has(element.localName)) {
    return [
      across((bounds.left + bounds.right) / 2), down((bounds.top + bounds.bottom) / 2),
      round3((bounds.right - bounds.left) / frame.scale), round3((bounds.bottom - bounds.top) / frame.scale)
    ].join(' ');
  }
  let index = 0;
  const outline = outlineOf(element).replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, number => (index++ % 2 ? down : across)(Number(number)));
  return `${across(bounds.left)} ${down(bounds.top)} ${across(bounds.right)} ${down(bounds.bottom)}|${outline}`;
}

function describeMark(svg, element, frame) {
  const reference = element.localName === 'use' ? referencedElement(svg, element) : null;
  const paint = paintOf(element, reference);
  const opacity = cumulativeOpacity(element, svg);
  if (isInvisible(paint, opacity)) return null;
  if (paint.stroke === 'none') paint['stroke-width'] = paint['stroke-dasharray'] = '';
  const bounds = boundsInViewBox(svg, element);
  return {
    tag: element.localName,
    kind: reference ? `use ${reference.getAttribute('d')}` : element.localName,
    shape: shapeOf(svg, element, frame),
    paint: `${Object.values(paint).join('|')}|${opacity}`,
    background: bounds.right - bounds.left >= frame.width * 0.99 && bounds.bottom - bounds.top >= frame.height * 0.99
  };
}

function cleanText(value) {
  return value.replace(whitespaceRun, ' ').trim();
}

function measureFeatures(source) {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-100000px;top:0;width:1000px';
  const svg = document.importNode(source, true);
  host.append(svg);
  document.body.append(host);
  try {
    const viewBox = svg.viewBox.baseVal;
    const width = viewBox?.width || svg.getBoundingClientRect().width || 100;
    const height = viewBox?.height || svg.getBoundingClientRect().height || 100;
    const frame = { width, height, scale: Math.max(width, height) };
    const marks = [];
    const text = [...svg.querySelectorAll('[data-plotcat-text]')].map(node => node.getAttribute('data-plotcat-text'));
    for (const element of svg.querySelectorAll(markSelector)) {
      if (element.closest(hiddenContainers)) continue;
      if (element.localName === 'text') text.push(element.textContent);
      else {
        const mark = describeMark(svg, element, frame);
        if (mark) marks.push(mark);
      }
    }
    return {
      marks,
      text: text.map(cleanText).filter(Boolean),
      aspect: width / height
    };
  } finally {
    host.remove();
  }
}

export function prepareSvg(source, prefix) {
  const doc = parseSvgDoc(source);
  sanitizeDoc(doc);
  const ids = scopeIds(doc, prefix);
  normalizeDoc(doc, ids);
  const element = doc.documentElement;
  return {
    element,
    get svg() { return serializeSvgElement(element); },
    get features() { return measureFeatures(element); }
  };
}

export function displaySvg(container, source, prefix) {
  const prepared = prepareSvg(source, prefix);
  const features = prepared.features;
  container.replaceChildren(document.adoptNode(prepared.element));
  return features;
}

function countValues(values) {
  return values.reduce((map, value) => map.set(value, (map.get(value) || 0) + 1), new Map());
}

function sharedCount(a, b) {
  const right = countValues(b);
  return [...countValues(a)].reduce((sum, [value, count]) => sum + Math.min(count, right.get(value) || 0), 0);
}

function bagOverlap(a, b) {
  const shared = sharedCount(a, b);
  const total = a.length + b.length - shared;
  return total ? shared / total : 1;
}

function meanWithWorst(scores) {
  if (!scores.length) return 1;
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return (mean + Math.min(...scores)) / 2;
}

function groupPairs(target, student, keyOf) {
  const keys = [...new Set([...target, ...student].map(keyOf))];
  return keys.map(key => [key, target.filter(item => keyOf(item) === key), student.filter(item => keyOf(item) === key)]);
}

function compareGeometry(target, student) {
  const foreground = marks => marks.filter(mark => !mark.background);
  return groupPairs(foreground(target), foreground(student), mark => mark.kind).map(([, wanted, drawn]) => {
    const { tag } = wanted[0] ?? drawn[0];
    const wantedShapes = wanted.map(mark => mark.shape), drawnShapes = drawn.map(mark => mark.shape);
    return { tag, score: bagOverlap(wantedShapes, drawnShapes), shared: sharedCount(wantedShapes, drawnShapes), wanted: wanted.length, drawn: drawn.length };
  });
}

function compareStyle(target, student) {
  const groups = groupPairs(target, student, mark => mark.background ? 'background' : mark.kind);
  return groups.map(([, wanted, drawn]) => {
    const { tag, background } = wanted[0] ?? drawn[0];
    const name = background ? 'background' : tag;
    if (!wanted.length || !drawn.length) return { tag: name, score: 0, comparable: false };
    const painted = mark => `${mark.shape}|${mark.paint}`;
    const placed = bagOverlap(wanted.map(mark => mark.shape), drawn.map(mark => mark.shape));
    const score = placed
      ? bagOverlap(wanted.map(painted), drawn.map(painted)) / placed
      : bagOverlap(wanted.map(mark => mark.paint), drawn.map(mark => mark.paint));
    return { tag: name, score, comparable: true };
  });
}

function compareText(target, student) {
  return meanWithWorst(groupPairs(target, student, value => numericText.test(value)).map(([, wanted, drawn]) => bagOverlap(wanted, drawn)));
}

function missingFrom(values, available) {
  const remaining = countValues(available);
  return values.filter(value => {
    const count = remaining.get(value) || 0;
    remaining.set(value, count - 1);
    return count <= 0;
  });
}

function listTexts(label, values) {
  if (!values.length) return [];
  const listed = values.slice(0, MAX_LISTED_TEXTS).map(value => `"${value}"`).join(', ');
  const rest = values.length - MAX_LISTED_TEXTS;
  return [`${label}: ${listed}${rest > 0 ? ` and ${rest} more` : ''}`];
}

function describeDifferences(target, student, geometry, style, framed) {
  return [...new Set([
    ...geometry.filter(group => group.score < 1).map(({ tag, shared, wanted, drawn }) => {
      const extra = drawn - shared;
      if (!wanted) return `${markNames[tag]}: ${extra} unexpected`;
      return `${markNames[tag]}: ${shared} of ${wanted} match in position and size${extra ? `, ${extra} unexpected` : ''}`;
    }),
    ...style.filter(group => group.comparable && group.score < 1).map(({ tag }) =>
      tag === 'background' ? 'Background color differs' : `${markNames[tag]}: colors or line styles differ`),
    ...listTexts('Missing text', missingFrom(target.text, student.text)),
    ...listTexts('Unexpected text', missingFrom(student.text, target.text)),
    ...(framed ? [] : ['Aspect ratio differs'])
  ])];
}

export function compareSvgFeatures(target, student, weights) {
  const geometry = compareGeometry(target.marks, student.marks);
  const style = compareStyle(target.marks, student.marks);
  const framed = Math.abs(target.aspect - student.aspect) / Math.max(target.aspect, student.aspect) <= 0.01;
  const rawScore = meanWithWorst(geometry.map(group => group.score)) * weights.geometry
    + compareText(target.text, student.text) * weights.text
    + meanWithWorst(style.map(group => group.score)) * weights.style
    + Number(framed) * weights.frame;
  return {
    score: Math.round(rawScore * 1e6) / 1e6,
    differences: describeDifferences(target, student, geometry, style, framed || !weights.frame)
  };
}
