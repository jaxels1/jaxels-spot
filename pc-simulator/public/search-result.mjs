const widgetTags = new Set(['div', 'span', 'a', 'svg', 'g', 'path', 'title', 'circle']);
const widgetAttributes = new Set(['class', 'role', 'aria-label', 'aria-hidden', 'viewBox', 'width', 'height', 'd', 'fill',
  'stroke', 'stroke-width', 'fill-rule', 'clip-rule', 'cx', 'cy', 'r', 'transform']);
const svgNamespace = 'http://www.w3.org/2000/svg';

function secureLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function setLink(node, url) {
  node.href = url.href;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
}

function searchWidget(html, queries) {
  const host = document.createElement('div');
  host.className = 'search-suggestions';
  const template = document.createElement('template');
  template.innerHTML = typeof html === 'string' ? html.slice(0, 50000) : '';
  const links = Array.from(template.content.querySelectorAll('a')).filter((anchor) => {
    const url = secureLink(anchor.getAttribute('href'));
    return url && /^(www\.)?google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(url.hostname) && url.pathname === '/search';
  });
  const original = new Set(links.slice(0, 5));
  if (original.size && typeof globalThis.CSSStyleSheet?.prototype.replaceSync === 'function') {
    const shadow = host.attachShadow({ mode: 'open' }), sheet = new CSSStyleSheet();
    const css = Array.from(template.content.querySelectorAll('style'), (node) => node.textContent).join('\n');
    // Keep provider CSS within this widget and forbid resource loads from it.
    if (!/url\s*\(|@import/i.test(css)) {
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet];
    }
    function copy(node) {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent);
      if (node.nodeType !== Node.ELEMENT_NODE || !widgetTags.has(node.localName) || (node.localName === 'a' && !original.has(node))) return null;
      const safe = node.namespaceURI === svgNamespace ? document.createElementNS(svgNamespace, node.localName) : document.createElement(node.localName);
      for (const { name, value } of node.attributes) if (widgetAttributes.has(name)) safe.setAttribute(name, value);
      if (node.localName === 'a') setLink(safe, secureLink(node.getAttribute('href')));
      for (const child of node.childNodes) { const allowed = copy(child); if (allowed) safe.append(allowed); }
      return safe;
    }
    for (const node of template.content.childNodes) { const allowed = copy(node); if (allowed) shadow.append(allowed); }
    if (shadow.querySelector('a')) return host;
  }
  const fallback = document.createElement('div');
  fallback.className = 'search-suggestions';
  for (const query of (queries || []).slice(0, 5)) {
    const link = document.createElement('a'), url = new URL('https://www.google.com/search');
    url.searchParams.set('q', query); setLink(link, url);
    link.textContent = query;
    fallback.append(link);
  }
  return fallback.childElementCount ? fallback : null;
}

export function showSearchResult(text, { provider, sources, suggestions, queries }) {
  text.previousElementSibling.textContent = provider;
  const list = document.createElement('div');
  list.className = 'search-sources';
  for (const { url, title } of (sources || []).slice(0, 8)) {
    const destination = secureLink(url);
    if (!destination) continue;
    const link = document.createElement('a');
    setLink(link, destination);
    link.textContent = title || destination.hostname;
    list.append(link);
  }
  if (list.childElementCount) text.after(list);
  const widget = searchWidget(suggestions, queries);
  if (widget) text.parentElement.append(widget);
}
