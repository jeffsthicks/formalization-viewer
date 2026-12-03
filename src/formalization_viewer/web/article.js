"use strict";
// TeX prose is deliberately a small, text-only presentation layer. Unknown
// commands remain visible; source HTML is never interpreted.
// Keep whole environments together, including their internal math delimiters.
// The same boundary protects them from being split by passage annotations.
const articleBlockPattern = String.raw`\\begin\{(tikzpicture|tikzcd|figure\*?|equation\*?|align\*?|gather\*?|multline\*?|displaymath)\}[\s\S]*?\\end\{\1\}`;
const enumeratePattern = String.raw`\\begin\{enumerate\}(?:\[label=\(\\(?:alph|roman)\*\)\])?(?!\[)[\s\S]*?\\end\{enumerate\}`;
const citationCommand = String.raw`\\(?:cite[pt]?|textcite|parencite|autocite)\*?\s*`;
const citationNotes = String.raw`(?:\[[^\]]*\]\s*){0,2}`;
const citationPattern = citationCommand + citationNotes + String.raw`\{[^{}]*\}(?:\s*\*\{[^{}]*\})?`;
const citationParts = new RegExp('^' + citationCommand + '(' + citationNotes + ')' + String.raw`\{([^{}]*)\}(?:\s*\*\{([^{}]*)\})?$`);
const referencePattern = String.raw`\\(?:zcref(?:\s*\[[^\]]*\])?|cref|ref|eqref)\s*\{([^{}]*)\}`;
const namedEnvironments = 'proof|theorem|thm|mainthm|lemma|lem|mainlemma|definition|df|remark|rem|corollary|cor|proposition|prop|example'
  + '|exercise|solution|claim|conjecture|convention|application';
const environmentPattern = String.raw`\\begin\{proof\}(?:\[[^\]]*\])?\s*|`
  + '\\\\(?:begin|end)\\{(?:' + namedEnvironments + ')\\*?\\}(?:\\[[^\\]]*\\])?';
const startsNamedEnvironment = new RegExp('^\\s*(?:\\\\label\\s*\\{[^{}]*\\}\\s*)*\\\\begin\\{(?:' + namedEnvironments + ')\\*?\\}');
const environmentAliases = {df: 'definition', rem: 'remark', lem: 'lemma', mainlemma: 'lemma',
  thm: 'theorem', mainthm: 'theorem', cor: 'corollary', prop: 'proposition'};
const numberedEnvironments = new Set([
  'definition', 'theorem', 'lemma', 'proposition', 'corollary', 'remark', 'example',
  'claim', 'conjecture', 'exercise', 'convention', 'application',
]);
const sectionCommand = /^\\((?:sub){0,2}section|paragraph)(\*)?\s*(?:\[[^\]]*\]\s*)?/;
const documentCommands = String.raw`\\snip\b|\\texorpdfstring\b|\\(?:(?:sub){0,2}section|paragraph)\*?(?![A-Za-z])\s*(?:\[[^\]]*\]\s*)?|\\appendix\b|\\tikz\b\s*(?:\[[^\]]*\]\s*)?|`;
const articleProsePattern = articleBlockPattern + '|' + enumeratePattern + '|' + citationPattern + '|' + environmentPattern + '|' + referencePattern
  + String.raw`|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$])*?\$|\\(?:begin|end)\{description\}|\\item\s*\[[^\]]*\]|\\(?:noindent|smallskip)\b|\\par\b|\\footnote\{[^{}]*\}|\\(?:textbf|emph|textit)\{(?:[^{}]|\{[^{}]*\})*\}|\\(?:uses|label)\s*\{[^{}]*\}|\n\s*\n`;
function texArgument(text, start) {
  while (/\s/.test(text[start] || '') && start < text.length) start++;
  if (text[start] !== '{') return null;
  let depth = 1, end = start + 1;
  for (; end < text.length; end++) {
    if (text[end] === '\\') { end++; continue; }
    if (text[end] === '{') depth++;
    if (text[end] === '}' && !--depth) break;
  }
  return depth === 0 ? {text: text.slice(start + 1, end), start: start + 1, end: end + 1} : null;
}
function* proseTokens(text, pattern) {
  const tokens = new RegExp(documentCommands + pattern, 'g');
  let match;
  while ((match = tokens.exec(text))) {
    let snippet, section, displayTitle;
    if (match[0] === '\\snip' || match[0] === '\\texorpdfstring') {
      const caption = texArgument(text, tokens.lastIndex);
      const label = caption && texArgument(text, caption.end);
      if (label) {
        if (match[0] === '\\snip') snippet = {caption, label: label.text.trim()};
        else displayTitle = caption.text;
        tokens.lastIndex = label.end;
      }
    } else if (sectionCommand.test(match[0])) {
      const [, kind, starred] = sectionCommand.exec(match[0]);
      const title = texArgument(text, tokens.lastIndex);
      if (title) {
        section = {kind, starred, title: title.text};
        tokens.lastIndex = title.end;
      }
    } else if (/^\\tikz\b/.test(match[0])) {
      const code = texArgument(text, tokens.lastIndex);
      if (code) tokens.lastIndex = code.end;
      else if (/^\\(?:draw|path|node|fill|filldraw)\b/.test(text.slice(tokens.lastIndex))) {
        const end = text.indexOf(';', tokens.lastIndex);
        if (end !== -1) tokens.lastIndex = end + 1;
      }
    }
    yield {token: text.slice(match.index, tokens.lastIndex), index: match.index, block: match[1], snippet, section, displayTitle};
  }
}
function referenceControl(label, options, mode = 'title') {
  const target = options.references?.get(label);
  let caption = target?.title || label;
  if (target?.number && mode === 'number') caption = target.number;
  if (target?.number && mode === 'equation') caption = '(' + target.number + ')';
  const node = element(target ? 'button' : 'span', 'source-reference', caption);
  if (target) {
    node.type = 'button';
    node.title = label;
    node.addEventListener('click', () => {
      target.reveal?.();
      document.getElementById(target.id)?.scrollIntoView({block: 'center'});
    });
  }
  return node;
}
function namedEnvironment(token) {
  const match = /^\\(begin|end)\{([A-Za-z]+)(\*)?\}(?:\[([^\]]*)\])?$/.exec(token.trimEnd());
  if (!match) return null;
  const [, action, name, starred, subtitle] = match;
  return {action, kind: environmentAliases[name] || name, starred, subtitle};
}
function itemTitle(kind, number) {
  return kind.charAt(0).toUpperCase() + kind.slice(1) + (number ? ' ' + number : '');
}
function texLabels(text) {
  return [...text.matchAll(/\\label\s*\{([^{}]+)\}/g)].map(match => match[1].trim());
}
function figureBlock(block, token) {
  return /^(?:figure\*?|tikzpicture|tikzcd)$/.test(block || '') || /^\\tikz\b/.test(token);
}
function figureDescription(token, source) {
  function caption(text) {
    const marker = /\\caption\*?(?:\s*\[[^\]]*\])?/.exec(text);
    return marker ? texArgument(text, marker.index + marker[0].length)?.text : '';
  }
  const panels = [];
  const body = token.replace(/\\begin\{subfigure\}[\s\S]*?\\end\{subfigure\}/g, panel => {
    panels.push({caption: caption(panel), labels: texLabels(panel)});
    return '';
  });
  return {caption: caption(body) || source?.text.match(/^%caption:\s*"([^"]*)"/m)?.[1] || '',
    labels: texLabels(body), panels};
}
function addRowItem(items, token, item) {
  if (!items.has(token)) items.set(token, []);
  items.get(token).push(item);
}
function articleLayout(rows, sources, targetId, numberSections) {
  const references = new Map(), headings = [], items = [], nativeItems = [], explicitItems = new Set();
  const openEnvironments = [], seen = new Set();
  const tokens = rows.map(row => [...proseTokens(row.text, articleProsePattern)]);
  for (const [index, row] of rows.entries()) {
    const type = sourceType(sources.get(row.source_id));
    if (numberedEnvironments.has(type) && tokens[index].some(({token, block}) => {
      const environment = !block && namedEnvironment(token);
      return environment?.action === 'begin' && environment.kind === type;
    })) explicitItems.add(row.source_id);
  }
  let sectionNumber = 0, subsection = 0, subsubsection = 0, itemNumber = 0, figureNumber = 0, appendix = false;
  const sectionPrefix = () => appendix && sectionNumber ? String.fromCharCode(64 + sectionNumber) : sectionNumber;
  function newItem(kind, rowId) {
    const number = numberSections ? [sectionPrefix(), subsection, ++itemNumber].join('.') : String(++figureNumber);
    return {id: rowId + '-item-' + number, number, title: itemTitle(kind, number)};
  }
  for (const [index, row] of rows.entries()) {
    const source = sources.get(row.source_id), id = targetId(row, index);
    const type = sourceType(source);
    const target = {id, title: sourceTitle(source) || row.source_id};
    for (const label of [row.source_id, ...texLabels(row.text)]) {
      if (!references.has(label)) references.set(label, target);
    }
    const numberedHeadings = [], rowItems = new Map();
    const native = numberSections && !row.warning && !seen.has(row.source_id)
      && numberedEnvironments.has(type) && !explicitItems.has(row.source_id) ? newItem(type, id) : null;
    if (native) references.set(row.source_id, native);
    seen.add(row.source_id);
    for (const {token, index: offset, block, section} of tokens[index]) {
      if (token === '\\appendix') {
        appendix = true;
        sectionNumber = subsection = subsubsection = itemNumber = 0;
      } else if (section) {
        let number;
        if (numberSections && !section.starred && section.kind !== 'paragraph') {
          if (section.kind === 'section') {
            sectionNumber++;
            subsection = subsubsection = itemNumber = 0;
          } else if (section.kind === 'subsection') {
            subsection++;
            subsubsection = itemNumber = 0;
          } else subsubsection++;
          number = [sectionPrefix(), ...(section.kind !== 'section' ? [subsection] : []),
            ...(section.kind === 'subsubsection' ? [subsubsection] : [])].join('.');
        }
        const heading = {number, id: id + '-heading-' + index + '-' + numberedHeadings.length};
        numberedHeadings.push(heading);
        if (number) {
          const label = /^\s*\\label\s*\{([^{}]+)\}/.exec(row.text.slice(offset + token.length));
          if (label) references.set(label[1].trim(), {...heading, title: 'Section ' + number});
        }
      } else if (figureBlock(block, token)) {
        const figureTarget = newItem('figure', id);
        const {number} = figureTarget;
        const info = {...figureDescription(token, source), ...figureTarget, alt: sourceTitle(source) || figureTarget.title};
        if (row.source_id.startsWith('fig:') || row.source_id.startsWith('dig:')) references.set(row.source_id, figureTarget);
        for (const label of info.labels) references.set(label, figureTarget);
        for (const [panelIndex, panel] of info.panels.entries()) {
          panel.letter = String.fromCharCode(97 + panelIndex);
          panel.id = info.id + '-' + panel.letter;
          const panelNumber = number + '(' + panel.letter + ')';
          for (const label of panel.labels) references.set(label, {id: panel.id, number: panelNumber, title: 'Figure ' + panelNumber});
        }
        addRowItem(rowItems, token, info);
      } else if (numberSections && (block === 'equation' || block === 'multline') && !/\\(?:tag|notag|nonumber)\b/.test(token)) {
        const equation = newItem('equation', id);
        addRowItem(rowItems, token, equation);
        for (const label of texLabels(token)) references.set(label, equation);
        if (type === 'equation') references.set(row.source_id, equation);
      } else if (numberSections && !block) {
        const environment = namedEnvironment(token);
        if (environment?.action === 'begin') {
          const {kind, starred} = environment;
          const item = !starred && numberedEnvironments.has(kind) ? newItem(kind, id) : null;
          openEnvironments.push({kind, item});
          if (item) {
            addRowItem(rowItems, token, item);
            if (type === kind && !references.get(row.source_id)?.number) references.set(row.source_id, item);
          }
        } else if (environment?.action === 'end') {
          if (openEnvironments.at(-1)?.kind === environment.kind) openEnvironments.pop();
        } else if (token.startsWith('\\label')) {
          const item = openEnvironments.length ? openEnvironments.at(-1).item : native;
          const label = texLabels(token)[0];
          if (item && label && !references.get(label)?.number) references.set(label, item);
        }
      }
    }
    headings.push(numberedHeadings);
    items.push(rowItems);
    nativeItems.push(native);
  }
  return {references, headings, items, nativeItems, explicitItems};
}
function figureProse(token, options) {
  const info = options.rowItems?.get(token)?.shift() || figureDescription(token);
  const figure = element('figure', 'source-figure');
  if (info.id) figure.id = info.id;
  const fallback = element('p', 'figure-unavailable tex-fallback', 'Figure preview unavailable');
  if (options.figureUrl && info.id) {
    const image = element('img', 'source-figure-preview');
    image.alt = info.alt;
    image.hidden = true;
    image.addEventListener('load', () => {
      image.hidden = false;
      fallback.hidden = true;
    });
    image.src = options.figureUrl;
    figure.append(image);
  }
  figure.append(fallback);
  if (info.number || info.caption || info.panels.length) {
    const caption = element('figcaption');
    if (info.number || info.caption) {
      const text = element('div', 'figure-caption');
      if (info.number) text.append(element('strong', '', 'Figure ' + info.number + '. '));
      text.append(articleProse(info.caption, options, element('span', 'article-prose')));
      caption.append(text);
    }
    info.panels.forEach((panel, index) => {
      const text = element('div', 'figure-panel-caption');
      if (panel.id) text.id = panel.id;
      text.append(element('strong', '', '(' + (panel.letter || String.fromCharCode(97 + index)) + ') '));
      text.append(articleProse(panel.caption || '', options, element('span', 'article-prose')));
      caption.append(text);
    });
    figure.append(caption);
  }
  return figure;
}
function bibliographyEntry(bibliography, key) {
  return bibliography && Object.hasOwn(bibliography, key) ? bibliography[key] : null;
}
function articleBibliography(bibliography) {
  const entries = new Map();
  return {
    options: {
      bibliography,
      cite(keys) {
        for (const key of keys) {
          if (entries.has(key)) continue;
          const entry = bibliographyEntry(bibliography, key);
          const item = element('li', 'reference-entry');
          item.tabIndex = -1;
          const text = entry ? [entry.title, entry.venue, entry.doi && 'DOI ' + entry.doi].filter(Boolean).join('. ')
            : 'Bibliography entry unavailable.';
          item.append(element('strong', '', (entry?.label || key) + '.'), document.createTextNode(' ' + (text || key)));
          entries.set(key, item);
        }
      },
      openCitation(keys) {
        const entry = entries.get(keys[0]);
        entry?.scrollIntoView({block: 'center'});
        entry?.focus({preventScroll: true});
      },
    },
    appendTo(parent) {
      if (!entries.size) return;
      const section = element('section', 'reader-bibliography');
      const list = element('ul');
      list.append(...entries.values());
      section.append(element('h4', '', 'References'), list);
      parent.append(section);
    },
  };
}
function articleProse(text, options = {}, root = element('div', 'article-prose')) {
  let cursor = 0;
  for (const {token, index, block, snippet, section, displayTitle} of proseTokens(text, articleProsePattern)) {
    const citation = citationParts.exec(token);
    const before = text.slice(cursor, index);
    root.append(document.createTextNode(citation ? before.replace(/~$/, '\u00a0') : before));
    const argument = token.slice(token.indexOf('{') + 1, -1);
    if (snippet) {
      const target = options.references?.get(snippet.label);
      const href = target?.id ? '#' + encodeURIComponent(target.id) : options.snippetHref?.(snippet.label);
      const node = element(href ? 'a' : 'span', href ? 'snippet-reference' : '');
      if (href) {
        node.href = href;
        node.title = target?.title || snippet.label;
      }
      root.append(articleProse(snippet.caption.text, options, node));
    }
    else if (section) {
      const info = options.rowHeadings?.shift();
      const tag = {section: 'h2', subsection: 'h3', subsubsection: 'h4', paragraph: 'h4'}[section.kind];
      const node = element(tag, 'section-heading');
      if (info?.id) node.id = info.id;
      if (info?.number) node.append(document.createTextNode(info.number + ' '));
      root.append(articleProse(section.title, options, node));
    }
    else if (displayTitle !== undefined) root.append(articleProse(displayTitle, options, element('span')));
    else if (figureBlock(block, token)) root.append(figureProse(token, options));
    else if (token.startsWith('\\begin{enumerate}')) {
      const list = element('ol');
      const alpha = token.startsWith('\\begin{enumerate}[label=(\\alph*)]');
      if (alpha) list.className = 'article-alpha-list';
      else if (token.startsWith('\\begin{enumerate}[label=(\\roman*)]')) list.className = 'article-roman-list';
      const contents = token.replace(/^\\begin\{enumerate\}(?:\[label=\(\\(?:alph|roman)\*\)\])?/, '').replace(/\\end\{enumerate\}$/, '');
      const [intro, ...items] = contents.split(/\\item\b/);
      if (intro.trim()) root.append(articleProse(intro, options));
      for (const item of items) list.append(articleProse(item.trim(), options, element('li')));
      root.append(list);
    }
    else if (block) {
      let formula = block === 'displaymath' ? token.slice('\\begin{displaymath}'.length, -'\\end{displaymath}'.length) : token;
      const item = options.rowItems?.get(token)?.shift();
      if (item) {
        formula = formula.replace(/\\end\{(?:equation|multline)\}$/, end => '\\tag{' + item.number + '}' + end);
        const display = element('div', 'numbered-equation', '\\[' + formula + '\\]');
        display.id = item.id;
        root.append(display);
      } else root.append(document.createTextNode('\\[' + formula + '\\]'));
    }
    else if (/^\\(?:begin|end)\{description\}$/.test(token) || token === '\\noindent' || token === '\\appendix') {
      // Layout only. The source viewer retains these commands.
    }
    else if (token.startsWith('\\item')) {
      root.append(element('div', 'paragraph-break'), articleProse(token.slice(token.indexOf('[') + 1, -1), options, element('strong')));
    }
    else if (token === '\\smallskip' || token === '\\par') root.append(element('div', 'paragraph-break'));
    else if (/^\\(?:begin|end)\{/.test(token)) {
      const {action, kind, subtitle} = namedEnvironment(token);
      if (kind === 'proof' && action === 'begin') {
        const heading = articleProse(subtitle || 'Proof', options, element('strong', 'environment-title proof-title'));
        heading.append(document.createTextNode('. '));
        root.append(heading);
      } else if (action === 'begin') {
        const item = options.rowItems?.get(token)?.shift();
        const heading = element('strong', 'environment-title', (item?.title || itemTitle(kind))
          + (subtitle ? ' (' + subtitle + ')' : '') + '. ');
        if (item) heading.id = item.id;
        root.append(heading);
      } else root.append(element('span', 'environment-end', kind === 'proof' ? ' ∎' : ''));
    }
    else if (token.startsWith('\\footnote')) root.append(document.createTextNode(' (' + argument + ')'));
    else if (/^\\(?:textbf|emph|textit)/.test(token)) root.append(articleProse(argument, options, element(token.startsWith('\\textbf') ? 'strong' : 'em')));
    else if (citation) {
      const [, optional, keyList, locator] = citation;
      const keys = keyList.split(',').map(k => k.trim()).filter(Boolean);
      const notes = Array.from(optional.matchAll(/\[([^\]]*)\]/g), m => m[1]);
      if (locator) notes.push(locator);
      const locations = notes.filter(Boolean).map(note => note.replace(/\\S\b/g, '§').replaceAll('~', ' '));
      const labels = keys.map(k => bibliographyEntry(options.bibliography, k)?.label || k);
      const caption = keys.length ? '[' + [...labels, ...locations].join('; ') + ']' : token;
      if (keys.length && options.openCitation) {
        options.cite?.(keys);
        const node = element('button', 'source-citation', caption);
        node.type = 'button'; node.title = keys.map(k => bibliographyEntry(options.bibliography, k)?.title || k).join('; ');
        node.addEventListener('click', () => options.openCitation(keys)); root.append(node);
      } else root.append(document.createTextNode(caption));
    }
    else if (token.startsWith('\\label')) { /* Identity is displayed beside exact source. */ }
    else if (/^\\(?:uses|zcref|cref|ref|eqref)/.test(token)) {
      if (token.startsWith('\\uses')) root.append(document.createTextNode('Uses '));
      const labels = token.slice(token.lastIndexOf('{') + 1, -1);
      const mode = token.startsWith('\\eqref') ? 'equation' : /^\\ref\s*\{/.test(token) ? 'number' : 'title';
      labels.split(',').forEach((label, i) => { if (i) root.append(document.createTextNode(', ')); root.append(referenceControl(label.trim(), options, mode)); });
    }
    else if (token.startsWith('\n')) root.append(element('div', 'paragraph-break'));
    else root.append(document.createTextNode(token));
    cursor = index + token.length;
  }
  root.append(document.createTextNode(text.slice(cursor)));
  return root;
}
// Passage links only use exact matcher-provided text. If an excerpt splits a
// TeX token, keep its control beside the passage rather than breaking the math.
function linkedProse(text, matches, activate, options = {}) {
  const pattern = articleBlockPattern + '|' + enumeratePattern + '|' + citationPattern + '|' + environmentPattern + '|' + referencePattern + String.raw`|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$])*?\$|\\[a-zA-Z]+(?:\{[^{}]*\})?`;
  const protectedRanges = [...proseTokens(text, pattern)].map(({token, index, snippet}) => ({
    start: index, end: index + token.length, caption: snippet?.caption,
    math: /^(?:\$|\\\[|\\\(|\\begin\{(?:equation|align|gather|multline|displaymath)\*?\})/.test(token),
  }));
  const links = matches.map((match, index) => ({match, index, start: match.source_excerpt ? text.indexOf(match.source_excerpt) : -1}))
    .filter(link => link.start >= 0 && text.indexOf(link.match.source_excerpt, link.start + 1) < 0)
    .map(link => ({...link, end: link.start + link.match.source_excerpt.length}))
    .map(link => {
      // An excerpt inside typeset math can link from its whole formula. Its
      // exact quotation stays attached to the declaration for inspection.
      const formula = (options.passageHref || options.highlight) && protectedRanges.find(r => r.math && r.start <= link.start && link.end <= r.end);
      if (formula) return {...link, start: formula.start, end: formula.end, formula: true};
      for (const range of protectedRanges) {
        if (!range.caption) continue;
        const {start, end} = range.caption;
        if (start <= link.start && link.start < end - 1) link.start = range.start;
        if (start < link.end && link.end <= end - 1) link.end = range.end;
      }
      return link;
    })
    .filter(link => !protectedRanges.some(r => (r.start < link.start && link.start < r.end) || (r.start < link.end && link.end < r.end)))
    .sort((a, b) => a.start - b.start);
  const root = element('div', 'article-passage');
  let cursor = 0;
  for (const link of links) {
    if (link.start < cursor) continue;
    root.append(articleProse(text.slice(cursor, link.start), options));
    const passage = element('span', 'linked-passage');
    const prose = articleProse(text.slice(link.start, link.end), options);
    if (options.highlight) {
      const mark = element('mark', 'matched-words');
      mark.append(prose);
      root.append(mark);
      cursor = link.end;
      continue;
    }
    const group = links.filter(candidate => candidate.start === link.start && candidate.end === link.end);
    const linkText = options.passageHref && (group.length === 1 || options.inspect) && !prose.querySelector('button, a, details');
    if (!linkText) passage.append(prose);
    for (const candidate of options.inspect ? group.slice(0, 1) : group) {
      const label = group.length > 1 ? '↗ ' + candidate.match.declaration.split('.').at(-1) : '↗ Lean';
      const button = element(options.passageHref ? 'a' : 'button', linkText ? 'passage-anchor' : 'passage-link', linkText ? '' : options.inspect ? '↗' : label);
      if (options.passageHref) button.href = options.passageHref(candidate.index);
      if (linkText) button.append(prose);
      button.title = (candidate.formula ? 'Lean for this formula: ' : 'Lean for this passage: ') + candidate.match.declaration;
      if (options.inspect) {
        button.dataset.matches = group.map(m => options.passageHref(m.index)).join(' ');
        if (group.length > 1) button.title = 'Inspect ' + group.length + ' Lean correspondences';
        button.setAttribute('aria-controls', 'reader-panel');
      }
      if (!linkText) button.setAttribute('aria-label', button.title);
      button.addEventListener('click', event => {
        if (options.passageHref && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
        if (options.inspect) {
          event.preventDefault();
          options.inspect(candidate.index, button);
        } else activate(candidate.index, true);
      });
      if (!options.inspect) {
        button.addEventListener('mouseenter', () => activate(candidate.index, false));
        button.addEventListener('focus', () => activate(candidate.index, false));
      }
      passage.append(button);
    }
    root.append(passage);
    cursor = link.end;
  }
  root.append(articleProse(text.slice(cursor), options));
  return root;
}

function correspondenceKey(match) {
  return JSON.stringify([match.source_id, match.module, match.declaration]);
}

function declarationGroups(matches, originalMatches) {
  const groups = new Map();
  matches.forEach((match, index) => {
    const key = correspondenceKey(match);
    if (!groups.has(key)) groups.set(key, {match, index, annotations: [], originals: []});
    groups.get(key).annotations.push(match);
  });
  for (const original of originalMatches) {
    const group = groups.get(correspondenceKey(original));
    if (group) group.originals.push(original);
  }
  return [...groups.values()];
}

// These are source-text candidates, not the result of Lean elaboration.
function leanReferenceIndex(declarations) {
  const index = new Map();
  for (const item of declarations) {
    for (const key of new Set([item.name, item.name.split('.').at(-1)])) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(item);
    }
  }
  return index;
}

function linkLeanCode(node, text, index, openReference) {
  const token = /"(?:\\.|[^"\\])*"|[\p{L}_][\p{L}\p{N}_'’]*(?:\.[\p{L}_][\p{L}\p{N}_'’]*)*/gu;
  node.replaceChildren();
  let position = 0;
  for (const part of text.matchAll(token)) {
    node.append(document.createTextNode(text.slice(position, part.index)));
    const candidates = index.get(part[0]);
    if (candidates?.length && !part[0].startsWith('"')) {
      const button = element('button', 'lean-reference', part[0]);
      button.title = 'Find possible definitions in this project';
      button.setAttribute('aria-label', `Find possible definitions of ${part[0]}`);
      button.addEventListener('click', () => openReference(part[0], candidates));
      node.append(button);
    } else node.append(document.createTextNode(part[0]));
    position = part.index + part[0].length;
  }
  node.append(document.createTextNode(text.slice(position)));
}

function createLeanLoader(data, matches) {
  const prefix = `api/runs/${encodeURIComponent(data.id)}`;
  const controller = new AbortController();
  const queue = [], previews = new Map(), modules = new Map();
  let active = 0, declarationIndex = null;
  const names = new Map();
  for (const match of matches) {
    const file = match.module.replaceAll('.', '/') + '.lean';
    if (!names.has(file)) names.set(file, new Set());
    names.get(file).add(match.declaration);
  }
  function pump() {
    while (!controller.signal.aborted && active < 3 && queue.length) {
      const job = queue.shift();
      active++;
      get(job.url, {signal: controller.signal}).then(job.resolve, job.reject).finally(() => { active--; pump(); });
    }
  }
  function request(url) {
    if (controller.signal.aborted) return Promise.reject(new Error('Article closed'));
    return new Promise((resolve, reject) => { queue.push({url, resolve, reject}); pump(); });
  }
  return {
    preview(file, name) {
      if (!previews.has(file)) previews.set(file, new Map());
      const cached = previews.get(file);
      if (!cached.has(name)) {
        const pending = [...new Set([...(names.get(file) || []), name])].filter(item => !cached.has(item));
        for (let start = 0; start < pending.length; start += 32) {
          const batch = pending.slice(start, start + 32);
          const query = new URLSearchParams({file});
          batch.forEach(declaration => query.append('declaration', declaration));
          const result = request(`${prefix}/previews?${query}`);
          for (const declaration of batch) cached.set(declaration, result.then(value => ({
            origin: value.origin, package: value.package, revision: value.revision, preview: value.previews[declaration],
          })));
          // Offscreen declarations share the module batch but may never be opened.
          for (const declaration of batch) cached.get(declaration).catch(() => cached.delete(declaration));
        }
      }
      return cached.get(name);
    },
    index() {
      declarationIndex ||= request(`${prefix}/declarations`)
        .then(result => leanReferenceIndex(result.declarations)).catch(() => new Map());
      return declarationIndex;
    },
    module(file) {
      if (!modules.has(file)) modules.set(file, request(`${prefix}/code?file=${encodeURIComponent(file)}`)
        .catch(error => { modules.delete(file); throw error; }));
      return modules.get(file);
    },
    dispose() {
      controller.abort();
      queue.splice(0).forEach(job => job.reject(new Error('Article closed')));
    },
  };
}

function makeLeanExplorer(entry, preview, index, loader, origin) {
  const explorer = element('div', 'lean-explorer');
  explorer.hidden = true;
  preview.after(explorer);
  const history = [];
  function show(name, candidates) {
    history.push({name, candidates});
    render();
  }
  function render() {
    explorer.hidden = false;
    explorer.replaceChildren();
    const current = history.at(-1);
    const heading = element('div', 'explorer-heading');
    const back = element('button', 'explorer-button', history.length > 1 ? '← Back' : 'Close');
    back.addEventListener('click', () => { history.pop(); if (history.length) render(); else explorer.hidden = true; });
    heading.append(element('strong', '', `Definition lookup: ${current.name}`), back);
    explorer.append(heading, element('p', 'muted', (origin === 'artifact' ? 'Text matches in the stored artifact' : 'Text matches in the working copy') + '; Lean has not resolved this reference.'));
    if (current.candidates.length > 1) {
      explorer.append(element('p', 'muted', 'Several declarations have this name. Choose one:'));
      for (const candidate of current.candidates) {
        const choice = element('button', 'explorer-choice', `${candidate.name} · ${candidate.file}:${candidate.line}`);
        choice.addEventListener('click', () => show(candidate.name, [candidate]));
        explorer.append(choice);
      }
      return;
    }
    const candidate = current.candidates[0];
    explorer.append(element('p', 'explorer-location', `${candidate.name} · ${candidate.file}:${candidate.line}`));
    const source = element('pre', 'lean-preview', 'Loading definition…');
    source.tabIndex = 0;
    explorer.append(source);
    const note = element('p', 'muted');
    explorer.append(note);
    const open = element('button', 'explorer-button', 'Open full Lean file');
    open.addEventListener('click', () => { $('file').value = candidate.file; showTab('code'); });
    explorer.append(open);
    loader.preview(candidate.file, candidate.name).then(result => {
      if (!explorer.contains(note)) return;
      if (!result.preview?.available) {
        source.textContent = 'Compact definition unavailable; open the full Lean file.';
        note.textContent = result.preview?.reason || '';
      } else {
        linkLeanCode(source, result.preview.text, index, show);
        if (result.preview.context.length) {
          const context = element('details', 'lean-context');
          context.append(element('summary', '', 'Enclosing variables'), element('pre', 'lean-variables', result.preview.context.join('\n')));
          explorer.insertBefore(context, note);
        }
        note.textContent = result.preview.note;
      }
    }).catch(error => { source.textContent = 'Could not load definition: ' + error.message; });
  }
  return show;
}

let mathQueue = Promise.resolve();
let sharedMathMacros = null;
let articleVersion = 0;
let articleMathResize = null;
let articleCleanup = null;
function disposeArticle() {
  ++articleVersion;
  articleMathResize?.disconnect();
  articleCleanup?.();
  articleCleanup = null;
}
function fitArticleMath(container) {
  for (const node of container.querySelectorAll('mjx-container:not([display="true"])')) {
    const boundary = node.closest('.article-passage') || node.closest('.article-prose, .source-title');
    const width = boundary?.clientWidth;
    const svg = node.querySelector('svg');
    if (!width || !svg) continue;
    const wide = svg.getBoundingClientRect().width > width + 1;
    const wasWide = node.classList.contains('wide-inline-math');
    node.classList.toggle('wide-inline-math', wide);
    if (wide) {
      node.tabIndex = 0;
      node.title = 'Scroll horizontally to read the whole formula';
    } else if (wasWide) {
      node.removeAttribute('tabindex'); node.removeAttribute('title');
    }
  }
}
function configureArticleMath(presentation) {
  sharedMathMacros ||= {...MathJax.config.tex.macros};
  const local = Object.fromEntries(Object.entries(presentation.macros || {})
    .map(([name, macro]) => [name, macro.args ? [macro.body, macro.args] : macro.body]));
  MathJax.config.tex.macros = {...sharedMathMacros, ...local};
  // A fresh TeX input jax prevents document definitions from leaking to another
  // run. TeX grouping alone does not scope MathJax's command definitions.
  MathJax.startup.getComponents();
}
function readerText(text, title) {
  const heading = /^\s*\\(?:sub)*section\*?\{([^{}]*)\}/.exec(text);
  if (heading && heading[1] === title) text = text.slice(heading[0].length);
  // Container identities and environment wrappers are retained in exact source.
  if (/^\s*\\begin\{(?:example|definition|df|remark|rem)\}(?:\[[^\]]*\])?(?:\s*\\label\{[^{}]*\})?\s*$/.test(text)) return '';
  return text;
}
function sourceTitle(source) {
  return source?.text.match(/^%name:\s*"([^"]*)"/m)?.[1] || source?.id || '';
}
function sourceType(source) {
  return source?.text.match(/^%type:\s*"([^"]+)"/m)?.[1] || '';
}
const snippetEnvironments = new Set([...numberedEnvironments, 'proof', 'solution']);
function snippetEnvironmentHeading(source, text, options) {
  const type = sourceType(source);
  // An explicit environment supplies its own heading in articleProse.
  const {nativeItem, hasExplicitItem} = options;
  if (!snippetEnvironments.has(type) || hasExplicitItem || (!nativeItem && startsNamedEnvironment.test(text))) return null;
  const kind = nativeItem?.title || itemTitle(type);
  const name = sourceTitle(source);
  const title = type === 'proof' && /^proof\b/i.test(name) ? name : name === source.id ? kind : kind + ' (' + name + ')';
  if (type === 'proof') {
    const heading = articleProse(title, options, element('strong', 'environment-title proof-title'));
    heading.append(document.createTextNode('. '));
    return heading;
  }
  const heading = articleProse(title, options, element('h3', 'source-title snippet-environment-title'));
  if (nativeItem) heading.id = nativeItem.id;
  return heading;
}
function readerPassages(rows, sources, separateSources = new Set()) {
  const result = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], index = i, parts = [{row, index}];
    // An extracted equation still belongs between its introducing sentence and
    // continuation. Keep its identity, but avoid three separate column heights.
    while (!row.warning && !separateSources.has(row.source_id) && i + 1 < rows.length) {
      const equation = rows[i + 1], continuation = rows[i + 2];
      if (equation.warning || separateSources.has(equation.source_id) ||
          (continuation?.source_id === row.source_id && continuation.warning) ||
          equation.ancestors?.at(-1) !== row.source_id ||
          sourceType(sources.get(equation.source_id)) !== 'equation') break;
      parts.push({row: equation, index: ++i});
      if (continuation?.source_id === row.source_id) parts.push({row: continuation, index: ++i});
    }
    result.push({row, index, parts});
  }
  return result;
}
function contextEquations(context, requested) {
  const candidates = new Map();
  for (const doc of context?.documents || []) {
    if (doc.role !== 'notation') continue;
    const section = /section-(\d+(?:\.\d+)*)(?:-context)?\.tex$/.exec(doc.name)?.[1];
    const blocks = doc.text.matchAll(/\\begin\{(equation\*?|align\*?|gather\*?)\}[\s\S]*?\\end\{\1\}/g);
    for (const block of blocks) for (const label of block[0].matchAll(/\\label\{([^{}]+)\}/g)) {
      if (!requested.has(label[1])) continue;
      const values = candidates.get(label[1]) || [];
      values.push({label: label[1], title: section ? `Equation (Section ${section})` : 'Equation (background)', text: block[0]});
      candidates.set(label[1], values);
    }
  }
  return [...candidates.values()].filter(values => values.every(value => value.text === values[0].text)).map(values => values[0]);
}
function readerContextPanel(container, context, options) {
  if (!context) return;
  const panel = element('section', 'reader-context');
  panel.append(element('h2', '', 'Notation guide'), element('p', 'muted', 'Reader summary based on the frozen paper context.'));
  for (const note of context.notes || []) panel.append(articleProse(note, options));
  for (const [i, equation] of (options.contextEquations || []).entries()) {
    const target = options.references.get(equation.label);
    const detail = element('details', 'context-equation');
    detail.id = 'reader-equation-' + i;
    detail.append(element('summary', '', equation.title), articleProse(equation.text, options));
    target.id = detail.id; target.reveal = () => { detail.open = true; };
    panel.append(detail);
  }
  const exact = element('details', 'exact-source');
  exact.append(element('summary', '', 'Exact surrounding context'));
  for (const doc of context.documents.filter(d => d.role === 'notation')) {
    exact.append(element('code', '', doc.name), element('pre', '', doc.text));
  }
  panel.append(exact);
  container.append(panel);
}
function watchPassageSelection(container) {
  const panel = element('section', 'passage-search tex2jax_ignore');
  panel.setAttribute('aria-label', 'Search for Lean statements');
  const quote = element('blockquote', 'passage-selection');
  const button = element('button', 'secondary', 'Find Lean for selection');
  button.type = 'button';
  const dismiss = element('button', 'source-link', 'Dismiss');
  dismiss.type = 'button';
  const status = element('p', 'muted');
  status.setAttribute('role', 'status');
  const results = element('div', 'passage-results');
  panel.append(quote, button, dismiss, status, results);
  let chosen = null;

  const clear = () => {
    chosen = null;
    panel.remove();
    button.disabled = false;
    results.replaceChildren();
  };
  dismiss.addEventListener('click', clear);
  const select = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
    const range = selection.getRangeAt(0);
    const sourceAt = node => (node.nodeType === 1 ? node : node.parentElement)?.closest('[data-search-source]');
    const source = sourceAt(range.startContainer);
    if (!source || !container.contains(source) || source !== sourceAt(range.endContainer) || !current?.catalog) return;
    const content = range.cloneContents();
    content.querySelectorAll('.passage-link, mjx-assistive-mml').forEach(node => node.remove());
    const selectionText = content.textContent.replace(/\s+/g, ' ').trim();
    if (!selectionText || (chosen?.source === source && chosen.selection === selectionText)) return;
    clear();
    chosen = {source, selection:selectionText, sourceId:source.dataset.searchSource,
      run:current.id, artifact:current.artifact};
    quote.textContent = selectionText.length > 2000 ? selectionText.slice(0, 2000) + '…' : selectionText;
    button.disabled = selectionText.length > 2000;
    status.textContent = button.disabled ? 'Select a shorter passage (up to 2,000 characters).' : '';
    source.after(panel);
  };
  button.addEventListener('click', async () => {
    const request = chosen;
    if (!request || button.disabled) return;
    const {run, artifact, sourceId, selection} = request;
    const isCurrent = () => chosen === request && panel.isConnected &&
      current?.id === run && current?.artifact === artifact && selectedRun() === run;
    if (!isCurrent()) return;
    button.disabled = true;
    results.replaceChildren();
    status.textContent = 'Searching retained Lean statements…';
    try {
      const response = await fetch('api/runs/' + encodeURIComponent(run) + '/search-passage', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({artifact, source_id:sourceId, selection}),
        signal:AbortSignal.timeout(120000),
      });
      const answer = await response.json();
      if (!isCurrent()) return;
      if (!response.ok) throw new Error(answer.error);
      if (answer.artifact !== artifact || answer.source_id !== sourceId) throw new Error('The source changed during search.');
      status.textContent = 'Model suggestions · ' + answer.searched + ' Lean statements searched';
      results.append(element('p', '', answer.summary));
      for (const match of answer.matches) {
        const result = element('article', 'passage-result');
        result.append(element('div', 'declaration-name', match.name),
          element('p', 'muted', match.origin + ' · ' + match.module),
          element('p', '', match.explanation), element('pre', 'lean-preview', match.statement));
        const pair = current.catalog.correspondence.matches.find(m => m.source_id === sourceId &&
          m.declaration === match.name && m.module === match.module);
        if (pair) result.append(textButton('Explore matched statement', () => openExplorerPair(pair)));
        const file = match.module.replaceAll('.', '/') + '.lean';
        if (current.files.includes(file)) {
          result.append(textButton('Open Lean module', () => {
            $('file').value = file;
            showTab('code', true);
          }));
        }
        results.append(result);
      }
    } catch (error) {
      if (isCurrent()) status.textContent = error.message;
    } finally {
      if (isCurrent()) button.disabled = false;
    }
  });
  document.addEventListener('selectionchange', select);
  return {
    clear,
    dispose() {
      clear();
      document.removeEventListener('selectionchange', select);
    },
  };
}

function renderArticle(data, report, passage = null) {
  disposeArticle();
  const version = articleVersion;
  const annotation = data.fine_correspondence;
  const presentationMatches = annotation?.status === 'available' ? annotation.matches : (report?.matches || []);
  const container = $('statements');
  articleMathResize?.disconnect();
  if (window.MathJax?.typesetClear) MathJax.typesetClear([container]);
  container.replaceChildren();
  if (data.catalog) container.append(element('p', 'muted passage-search-hint',
    'Highlight part of a statement to find the corresponding Lean.'));
  const presentation = data.presentation || {};
  if (presentation.setup?.length) {
    const setup = element('details', 'exact-source document-setup tex2jax_ignore');
    setup.append(element('summary', '', 'Document setup & exact source'));
    for (const source of presentation.setup) {
      setup.append(element('code', '', source.source_id), element('pre', '', source.text));
    }
    container.append(setup);
  }
  for (const warning of presentation.warnings || []) container.append(element('p', 'notice', warning));
  if (annotation?.status === 'available') {
    const provenance = element('details', 'exact-source');
    provenance.append(element('summary', '', 'Secondary passage annotation provenance'),
      element('pre', '', JSON.stringify(annotation.provenance, null, 2)));
    container.append(provenance);
  }
  const sourceMap = new Map(data.sources.map(s => [s.id, s]));
  const firstRows = new Map();
  const loader = createLeanLoader(data, presentationMatches);
  const previewObserver = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      previewObserver.unobserve(entry.target);
      entry.target.loadPreview();
    }
  }, {rootMargin: '300px'});
  const search = data.catalog ? watchPassageSelection(container) : null;
  articleCleanup = () => { previewObserver?.disconnect(); loader.dispose(); search?.dispose(); };
  const rows = [...(data.article || data.sources.map(s => ({source_id: s.id, text: s.text}))),
    ...(data.obligations || []).map(s => ({source_id: s.id, text: s.text}))];
  const numberSections = data.sources.some(source => sourceType(source) === 'article' || source.id.startsWith('art:'));
  const layout = articleLayout(rows, sourceMap, (_, index) => 'article-row-' + index, numberSections);
  const {references} = layout;
  const requested = new Set(data.sources.flatMap(source => [...source.text.matchAll(new RegExp(referencePattern, 'g'))]
    .flatMap(match => match[1].split(',').map(label => label.trim()))).filter(label => !references.has(label)));
  const backgroundEquations = contextEquations(data.reader_context, requested);
  for (const equation of backgroundEquations) references.set(equation.label, {title: equation.title});
  const citations = articleBibliography(data.reader_context?.bibliography);
  const options = {references, contextEquations: backgroundEquations, ...citations.options};
  readerContextPanel(container, data.reader_context, options);
  let groupStack = [];
  const separateSources = new Set([...(report?.context_only || []), ...(report?.unmatched || [])].map(item => item.source_id));
  for (const {row, index: rowIndex, parts} of readerPassages(rows, sourceMap, separateSources)) {
    const source = sourceMap.get(row.source_id);
    const sourceIds = new Set(parts.map(part => part.row.source_id));
    if (firstRows.has(row.source_id) && /^\s*\\end\{(?:example|definition|df|remark|rem)\}\s*$/.test(row.text) && !row.warning) continue;
    const path = [...(row.ancestors || []), row.source_id];
    let common = 0;
    while (common < path.length && groupStack[common]?.id === path[common]) common++;
    groupStack = groupStack.slice(0, common);
    for (let depth = common; depth < path.length; depth++) {
      const group = element('div', 'article-group' + (depth ? ' nested-group' : ''));
      group.setAttribute('data-source', path[depth]);
      (groupStack.at(-1)?.node || container).append(group);
      groupStack.push({id: path[depth], node: group});
    }
    const section = element('section', 'article-row');
    const equation = sourceType(source) === 'equation';
    if (equation) section.className += ' equation-row';
    if (firstRows.has(row.source_id)) section.className += ' continuation-row';
    section.id = 'article-row-' + rowIndex;
    const prose = element('div', 'article-written');
    const heading = element('div', 'article-label');
    const proofOnly = ['black_box', 'bridge'].includes(source?.kind);
    if (proofOnly) heading.append(element('strong', '', source.kind === 'black_box' ? 'Black-box proof contract' : 'Definition bridge contract'));
    heading.append(element('code', '', row.source_id));
    const exact = element('details', 'exact-source');
    exact.append(element('summary', '', proofOnly ? 'Exact proof contract' : 'Exact original source'), element('pre', '', source?.text || 'Source unavailable'));
    heading.append(exact);
    prose.append(heading);
    const parent = row.ancestors?.at(-1);
    if (parent && sourceMap.has(parent)) {
      const breadcrumb = element('div', 'snippet-parent');
      breadcrumb.append(document.createTextNode('In: '), referenceControl(parent, options));
      prose.append(breadcrumb);
    }
    if (proofOnly) prose.append(element('p', 'mapping-scope', 'Library result with no article proof. The checks above separately report Lean verification, model review, and human approval.'));
    if (source?.bridge) {
      const endpoints = element('details', 'exact-source');
      endpoints.append(element('summary', '', 'Bridge endpoints'), element('pre', '', JSON.stringify(source.bridge, null, 2)));
      prose.append(endpoints);
    }
    const title = source?.text.match(/^%name:\s*"([^"]*)"/m)?.[1];
    if (!firstRows.has(row.source_id)) {
      const nativeItem = layout.nativeItems[rowIndex];
      if (nativeItem) prose.append(snippetEnvironmentHeading(source, row.text, {...options, nativeItem}));
      else if (title && !equation && !(numberSections && (layout.headings[rowIndex].length || layout.explicitItems.has(row.source_id)))) {
        prose.append(element('h2', 'source-title', title));
      }
    }
    if (row.warning) prose.append(element('p', 'notice', row.warning));
    const mapped = element('aside', 'article-lean');
    if (!report) mapped.className += ' pending-correspondence';
    const matches = presentationMatches.filter(m => sourceIds.has(m.source_id)).map(match => {
      const excerpt = typeof match.source_excerpt === 'string' ? match.source_excerpt : '';
      const original = sourceMap.get(match.source_id)?.text || '';
      const offset = excerpt ? original.indexOf(excerpt) : -1;
      const valid = offset >= 0 && original.indexOf(excerpt, offset + 1) < 0;
      return {...match, source_excerpt: valid ? excerpt : '', excerpt_unavailable: !!excerpt && !valid};
    });
    const unmatched = (report?.unmatched || []).find(m => m.source_id === row.source_id);
    const contextOnly = !matches.length && (report?.context_only || []).find(m => m.source_id === row.source_id);
    const groups = declarationGroups(matches, report?.matches || []);
    const cards = new Map();
    const activate = (index, focus) => {
      const destination = firstRows.get(row.source_id);
      const key = correspondenceKey(matches[index]);
      const card = cards.get(key) || destination?.cards.get(key);
      if (!card) return;
      card.loadPreview?.();
      container.querySelectorAll('.match.selected').forEach(node => node.classList.remove('selected'));
      card.classList.add('selected');
      const panel = card.closest('.article-lean');
      if (panel && matchMedia('(min-width: 1051px)').matches) {
        panel.scrollTop += card.getBoundingClientRect().top - panel.getBoundingClientRect().top - 16;
      } else if (focus) card.scrollIntoView({block: 'nearest'});
      if (focus) card.focus({preventScroll: true});
    };
    for (const part of parts) {
      const partSource = sourceMap.get(part.row.source_id);
      const partMatches = matches.filter(match => match.source_id === part.row.source_id);
      const text = numberSections ? part.row.text : readerText(part.row.text, sourceTitle(partSource));
      const body = linkedProse(text, partMatches, (index, focus) => activate(matches.indexOf(partMatches[index]), focus),
        {...options, rowHeadings: layout.headings[part.index], rowItems: layout.items[part.index]});
      if (search && partSource && !part.row.warning) body.setAttribute('data-search-source', partSource.id);
      if (part.row.source_id === row.source_id) prose.append(body);
      else {
        const embedded = element('div', 'embedded-equation');
        embedded.id = 'article-row-' + part.index;
        const label = element('div', 'article-label');
        const exact = element('details', 'exact-source');
        exact.append(element('summary', '', 'Exact original source'), element('pre', '', partSource.text));
        label.append(element('code', '', part.row.source_id), exact);
        embedded.append(label, body);
        prose.append(embedded);
      }
    }
    if (matches.length) {
      const links = element('div', 'source-links');
      links.append(element('span', 'muted', sourceIds.size > 1 ? 'Lean for these snippets: ' : 'Lean for this source: '));
      groups.forEach(({match, index}) => {
        const button = element('button', 'source-link', match.declaration.split('.').at(-1));
        button.title = match.declaration + ' — ' + match.explanation;
        button.setAttribute('aria-label', 'Show ' + match.declaration + ' matched to source ' + match.source_id);
        button.addEventListener('click', () => activate(index, true));
        button.addEventListener('mouseenter', () => activate(index, false));
        button.addEventListener('focus', () => activate(index, false));
        links.append(button);
      });
      prose.append(links);
    }
    if (firstRows.has(row.source_id)) {
      const previous = firstRows.get(row.source_id);
      const returnLink = element('button', 'source-link', 'See Lean for this source above ↑');
      returnLink.addEventListener('click', () => previous.section.scrollIntoView({block: 'start'}));
      mapped.append(returnLink);
    } else {
      firstRows.set(row.source_id, {section, cards});
      for (const identity of sourceIds) if (!firstRows.has(identity)) firstRows.set(identity, {section, cards});
      mapped.append(element('div', 'eyebrow', contextOnly ? 'SOURCE CONTEXT' : 'MATCHED LEAN DECLARATIONS'));
      mapped.append(element('p', 'muted', data.file_origin === 'artifact' ? 'Stored artifact · independent model review' : 'Working copy · may differ from retained review'));
      if (annotation?.status === 'available') mapped.append(element('p', 'notice', 'Fine passage links are secondary model annotations. The original correspondence report and human approval are unchanged; approval does not review these added links.'));
      if (matches.length) mapped.append(element('p', 'mapping-scope', 'Read each model explanation and inspect the Lean statement and its definitions to check coverage. An unlinked passage may be included in a broader declaration; links alone do not establish coverage.'));
      groups.forEach(({match, index, annotations, originals}) => {
        const entry = element('div', 'match');
        entry.tabIndex = -1;
        entry.id = `lean-${rowIndex}-${index}`;
        cards.set(correspondenceKey(match), entry);
        if (sourceIds.size > 1) entry.append(element('div', 'mapping-scope', match.source_id));
        entry.append(element('div', 'declaration-name', match.declaration));
        entry.append(element('p', 'mapping-explanation', 'Model correspondence: ' + match.explanation));
        const code = element('pre', 'lean-preview', 'Declaration loads when visible.');
        code.tabIndex = 0;
        entry.append(code);
        if (data.catalog && originals.length) {
          entry.setAttribute('data-review-pair', correspondenceKey(match));
          const explore = element('button', 'source-link', data.library_explorer ? 'Explore in library' : 'Explore and review this pair');
          explore.type = 'button';
          explore.addEventListener('click', () => openExplorerPair(originals[0]));
          const decision = element('div', 'pair-decision');
          entry.append(explore, decision);
        }
        const context = element('details', 'lean-context');
        context.append(element('summary', '', 'Review & context'));
        const secondary = annotations.filter(item => item.annotation_origin === 'secondary_model');
        const evidence = secondary.length ? [...originals, ...secondary] : annotations;
        for (const item of evidence) {
          context.append(element('p', 'muted', item.annotation_origin === 'secondary_model'
            ? 'Secondary model passage annotation · not human reviewed'
            : 'Original correspondence model review'));
          context.append(element('p', '', item.explanation));
          if (item.source_excerpt) {
            context.append(element('p', '', 'Model-provided source excerpt (exact retained text):'));
            context.append(element('pre', 'source-excerpt', item.source_excerpt));
          }
          if (item.excerpt_unavailable) context.append(element('p', '', 'The reported excerpt is missing or ambiguous in the retained source. Showing only its source-level mapping.'));
        }
        const note = element('p', 'muted');
        context.append(note);
        const full = element('details', 'inline-lean');
        const file = data.module_sources?.[match.module] || match.module.replaceAll('.', '/') + '.lean';
        let sourceFile = file, loadedFile;
        const fullLabel = element('summary', '', 'Exact full module · ' + file);
        full.append(fullLabel);
        const fullCode = element('pre', 'code');
        fullCode.tabIndex = 0;
        full.append(fullCode);
        context.append(full);
        entry.append(context);
        mapped.append(entry);
        if (!data.catalog && !data.files.includes(file)) {
          code.textContent = 'Matched module unavailable.';
          note.textContent = 'This declaration could be imported or absent from the retained project. No excerpt inferred.';
          fullCode.textContent = 'Module unavailable in this project.';
          return;
        }
        async function loadFullModule() {
          if (!full.open || loadedFile === sourceFile) return;
          const requested = loadedFile = sourceFile;
          fullCode.textContent = 'Loading module…';
          try {
            const result = await loader.module(requested);
            if (version !== articleVersion || requested !== sourceFile) return;
            fullCode.textContent = result.text + (result.truncated ? '\n[Preview truncated; download the artifact for complete source.]' : '');
          } catch (error) {
            if (requested !== sourceFile) return;
            loadedFile = null;
            if (version === articleVersion) fullCode.textContent = 'Could not load module: ' + error.message;
          }
        }
        full.addEventListener('toggle', loadFullModule);
        let started = false;
        entry.loadPreview = () => {
          if (started || version !== articleVersion) return;
          started = true;
          code.textContent = 'Loading declaration…';
          loader.preview(file, match.declaration).then(result => {
            if (version !== articleVersion) return;
            const preview = result.preview;
            if (!preview?.available) {
              code.textContent = 'See the exact Lean module in Review & context.';
              note.textContent = preview?.reason || 'Inspect the exact module.';
              context.open = true;
              return;
            }
            if (preview.file) {
              sourceFile = preview.file;
              fullLabel.textContent = 'Exact full module · ' + sourceFile;
              loadFullModule();
            }
            code.textContent = preview.text;
            loader.index().then(index => {
              if (!index.size || version !== articleVersion) return;
              const explore = makeLeanExplorer(entry, code, index, loader, data.file_origin);
              linkLeanCode(code, preview.text, index, explore);
            });
            const origin = result.origin === 'dependency' ? `${result.package} @ ${result.revision.slice(0, 10)}. ` :
              preview.file ? `Declaration found in ${preview.file}. The saved match names ${match.module}. ` : '';
            note.textContent = `${origin}Line ${preview.line}${preview.namespace ? ' · namespace ' + preview.namespace : ''}. ${preview.proof_hidden ? 'Proof hidden. ' : ''}${preview.note}`;
            if (preview.context.length) context.insertBefore(element('pre', 'lean-variables', preview.context.join('\n')), note);
          }).catch(error => {
            started = false;
            if (version === articleVersion) code.textContent = 'Could not load Lean: ' + error.message;
          });
        };
        if (previewObserver) previewObserver.observe(entry);
        else entry.loadPreview();
      });
      if (contextOnly) {
        mapped.append(element('p', 'muted', 'Reviewer classified this source as context only; no separate Lean claim.'));
        mapped.append(element('p', '', contextOnly.reason));
      } else if (unmatched || !matches.length) mapped.append(element('p', 'muted', unmatched?.reason || 'No declaration has been matched yet.'));
    }
    section.append(prose, mapped);
    groupStack.at(-1).node.append(section);
  }
  citations.appendTo(container);
  if (typeof preparePaperReader === 'function') preparePaperReader(container);
  const note = $('math-status');
  note.textContent = 'Typesetting mathematics…';
  mathQueue = mathQueue.catch(() => {}).then(async () => {
    if (!window.MathJax?.startup?.promise) throw new Error('MathJax unavailable');
    await MathJax.startup.promise;
    if (version !== articleVersion) return;
    configureArticleMath(presentation);
    // Captions contain prose too; passing a parent and child twice corrupts
    // MathJax's DOM traversal. Typeset only the outermost selected roots.
    const mathRoots = [...container.querySelectorAll('.article-prose, .source-title')]
      .filter(node => !node.parentElement?.closest('.article-prose, .source-title'));
    await MathJax.typesetPromise(mathRoots);
    if (version !== articleVersion) return;
    fitArticleMath(container);
    if (typeof ResizeObserver !== 'undefined') {
      articleMathResize = new ResizeObserver(() => fitArticleMath(container));
      articleMathResize.observe(container);
    }
    const errors = container.querySelectorAll('mjx-container [data-mml-node="merror"]').length;
    const diagrams = container.querySelectorAll('.tex-fallback').length;
    const warnings = [errors ? `${errors} formula(s) could not be typeset.` : '',
      diagrams ? `${diagrams} TikZ diagram(s) have no preview; expand their source below.` : ''].filter(Boolean);
    note.textContent = warnings.length ? warnings.join(' ') + ' Exact originals remain available.'
      : 'Retained mathematics · hover or focus a Lean link to highlight its declaration; click to inspect. Exact originals remain available.';
  }).catch(() => { note.textContent = 'Math rendering unavailable. TeX remains readable below; exact source is preserved.'; });
  if (passage !== null && /^\d+$/.test(passage))
    mathQueue.then(() => {
      if (version === articleVersion) document.getElementById('article-row-' + passage)?.scrollIntoView();
    });
}
