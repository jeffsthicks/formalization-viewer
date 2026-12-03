"use strict";

let boardView, boardEpoch = 0, navigation = 0;

function textButton(label, action, cls = "source-link") {
  const button = element("button", cls, label);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

// An occurrence has its own branch. Repeated constants reuse the fetched node.
function treeBranch(name, parentPath) {
  const path = [...parentPath, name];
  const branch = element("details", "definition-branch");
  const header = element("summary", "", boardView.label(name));
  branch.append(header);
  if (parentPath.includes(name)) {
    return textButton(boardView.label(name) + " ↩", () => openBoardPath(path));
  }
  branch.nodeNameKey = name;
  branch.branchPath = path;
  const children = element("div", "definition-children");
  branch.append(children);
  branch.addEventListener("toggle", () => {
    if (branch.open && branch.isConnected) loadBranch(branch);
  });
  header.addEventListener("click", () => openBoardPath(path));
  return branch;
}

async function loadBranch(branch) {
  const name = branch.nodeNameKey, path = branch.branchPath;
  const children = branch.lastElementChild;
  const epoch = boardEpoch;
  if (!branch.open) return;
  if (branch.loaded) return;
  try {
    const {node, indexed} = await boardView.nodeData(name);
    if (epoch !== boardEpoch || !branch.isConnected || branch.loaded) return;
    children.replaceChildren(...(node?.components || []).map(n => treeBranch(n, path)));
    for (const name of new Set((node?.specializations || []).map(r => r.target))) {
      if (node.components.includes(name)) continue;
      const child = treeBranch(name, path);
      if (child.nodeNameKey) child.firstElementChild.prepend("Specializes · ");
      children.append(child);
    }
    if (!children.childElementCount) children.append(element("small", "muted",
      !indexed ? "Index unavailable" : !node ? "Index boundary" : "No further components"));
    branch.loaded = true;
  } catch (error) { children.textContent = error.message; }
}

const boardCards = new Map();
let activeCard = null, boardResize;
const wireNamespace = "http://www.w3.org/2000/svg";

function layoutBoard() {
  const viewport = $("board-viewport");
  if (!viewport.clientWidth) return;
  const offsets = [];
  let width = viewport.clientWidth, height = viewport.clientHeight;
  for (const card of [...boardCards.values()].sort((a, b) => a.depth - b.depth)) {
    const depth = card.depth;
    const w = card.node.offsetWidth, h = card.node.offsetHeight;
    card.x = card.placed?.x ?? (card.parent ? card.parent.x + card.parent.node.offsetWidth + 44 : 20);
    card.y = card.placed?.y ?? Math.max(card.parent?.y ?? 20, offsets[depth] || 20);
    offsets[depth] = Math.max(offsets[depth] || 0, card.y + h + 22);
    card.node.style.left = card.x + "px";
    card.node.style.top = card.y + "px";
    width = Math.max(width, card.x + w + 20);
    height = Math.max(height, card.y + h + 20);
  }
  // Shared declarations may precede their other parents in layout order.
  for (const parent of boardCards.values()) {
    for (const [name, wire] of parent.links) {
      const child = boardCards.get(name);
      const w = child.node.offsetWidth, pw = parent.node.offsetWidth;
      let curve;
      if (child.x < parent.x + pw && parent.x < child.x + w) {
        const below = child.y >= parent.y;
        const x1 = parent.x + pw / 2, x2 = child.x + w / 2;
        const y1 = parent.y + (below ? parent.node.offsetHeight : 0);
        const y2 = child.y + (below ? 0 : child.node.offsetHeight);
        const middle = (y1 + y2) / 2;
        curve = `M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`;
      } else {
        const right = child.x > parent.x;
        const x1 = parent.x + (right ? pw : 0), x2 = child.x + (right ? 0 : w);
        const y1 = parent.y + 30, y2 = child.y + 30, middle = (x1 + x2) / 2;
        curve = `M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${x2} ${y2}`;
      }
      wire.setAttribute("d", curve);
    }
  }
  $("board-stage").style.width = width + "px";
  $("board-stage").style.height = height + "px";
}

function scrollToCard(card) {
  const view = $("board-viewport");
  // Only scroll the board. Keep the surrounding snippet and review controls in place.
  const left = Math.min(card.x - 12, Math.max(view.scrollLeft, card.x + card.node.offsetWidth + 12 - view.clientWidth));
  const top = Math.min(card.y - 12, Math.max(view.scrollTop, card.y + card.node.offsetHeight + 12 - view.clientHeight));
  view.scrollTo(left, top);
}

async function syncOutline(path) {
  const request = ++navigation, epoch = boardEpoch;
  let container = $("explorer-tree");
  for (const branch of container.querySelectorAll("summary[aria-current]")) branch.removeAttribute("aria-current");
  for (const name of path) {
    const branch = [...container.children].find(b => b.nodeNameKey === name);
    if (!branch || epoch !== boardEpoch || request !== navigation) return;
    if (name === path.at(-1)) { branch.firstElementChild.setAttribute("aria-current","true"); return; }
    branch.open = true;
    await loadBranch(branch);
    container = branch.lastElementChild;
  }
}

function focusCard(card, move) {
  if (activeCard) {
    activeCard.node.classList.remove("selected");
  }
  activeCard = card;
  card.node.classList.add("selected");
  boardView.onSelect?.(card.name);
  for (const parent of boardCards.values()) {
    for (const [name, wire] of parent.links) wire.classList.toggle("selected", name === card.name);
  }
  $("node-path").replaceChildren(...card.path.map((name, i) => textButton(boardView.label(name).split(".").at(-1),
    () => openBoardPath(card.path.slice(0, i + 1)))));
  if ($("board-outline").open) syncOutline(card.path);
  if (move) {
    layoutBoard();
    scrollToCard(card);
    card.heading.focus({preventScroll:true});
    if (card.loading) {
      const view = $("board-viewport");
      card.revealAt = {left:view.scrollLeft, top:view.scrollTop};
    }
  }
}

function closeBranch(card) {
  const root = boardCards.get(card.path[0]);
  const returnTo = boardCards.get(card.path.at(-2));
  // Keep every declaration still reachable from the statement without this card.
  const routes = new Map([[root.name, [root.name]]]);
  for (const [name, path] of routes) {
    for (const next of boardCards.get(name).links.keys()) {
      if (next !== card.name && !routes.has(next)) routes.set(next, [...path, next]);
    }
  }
  for (const [name, item] of boardCards) {
    for (const [target, wire] of item.links) {
      if (!routes.has(name) || !routes.has(target)) {
        wire.remove(); item.links.delete(target); markComponent(item, target, false);
      }
    }
    const route = routes.get(name);
    if (!route) {
      boardResize.unobserve(item.node); item.node.remove(); boardCards.delete(name);
      continue;
    }
    item.parent = boardCards.get(route.at(-2));
    item.depth = route.length - 1;
    if (item.path.includes(card.name)) item.path = route;
  }
  focusCard(returnTo, true);
}

function openBoardPath(path, move = true) {
  let parent = null, card;
  for (const [i, name] of path.entries()) {
    card = boardCards.get(name);
    if (!card) {
      card = createCard(path.slice(0, i + 1), parent);
      boardCards.set(name, card);
      loadCard(card);
    }
    if (parent && !parent.links.has(name)) {
      const wire = document.createElementNS(wireNamespace, "path");
      wire.dataset.from = parent.name; wire.dataset.to = name;
      $("board-wires").append(wire);
      parent.links.set(name, wire);
      markComponent(parent, name, true);
    }
    parent = card;
  }
  card.path = path.slice(0, path.indexOf(card.name) + 1);
  if (!move) layoutBoard();
  focusCard(card, move);
}

function followComponent(card, name) {
  openBoardPath([...card.path, name]);
}

function createCard(path, parent) {
  const name = path.at(-1), node = element("article", "board-card");
  node.dataset.name = boardView.label(name);
  const label = boardView.label(name);
  node.setAttribute("aria-label", label);
  const header = element("header", "card-header");
  const heading = element("h4", "card-heading", label);
  heading.tabIndex = 0;
  heading.title = "Drag to move, or use the arrow keys while focused";
  const origin = element("p", "card-origin muted");
  const content = element("div", "card-content");
  content.setAttribute("aria-live", "polite");
  content.textContent = "Loading declaration…";
  const card = {name, path, parent, depth:path.length - 1, links:new Map(), node, heading, origin, content, loading:true};
  header.append(heading);
  if (parent) {
    const close = textButton("×", () => closeBranch(card), "card-close");
    close.setAttribute("aria-label", "Close branch " + label);
    close.title = "Close this branch";
    header.append(close);
  }
  node.append(header, origin, content);
  boardView.onCreate?.(card);
  $("board-stage").append(node);
  node.addEventListener("focusin", () => { if (activeCard !== card) focusCard(card, false); });
  node.addEventListener("click", event => {
    if (activeCard !== card && !event.target.closest("button, a, input, label, summary")) focusCard(card, false);
  });
  heading.addEventListener("keydown", event => {
    const step = event.shiftKey ? 60 : 16;
    const delta = {ArrowLeft:[-step,0], ArrowRight:[step,0], ArrowUp:[0,-step], ArrowDown:[0,step]}[event.key];
    if (!delta) return;
    event.preventDefault();
    card.placed = {x:Math.max(8, card.x + delta[0]), y:Math.max(8, card.y + delta[1])};
    layoutBoard(); scrollToCard(card);
  });
  boardResize.observe(node);
  return card;
}

function markComponent(card, name, open) {
  for (const button of card.content.querySelectorAll("[data-component]")) {
    if (button.dataset.component === name) button.classList.toggle("board-linked", open);
  }
}

function componentButton(label, name, card, cls = "source-link") {
  const button = textButton(label, () => followComponent(card, name), cls);
  button.title = "Open " + boardView.label(name);
  button.dataset.component = name;
  button.classList.toggle("board-linked", card.links.has(name));
  return button;
}

function renderTerm(parts, card, resolve, info) {
  const pre = element("pre", "explorer-term");
  for (const [text, ref] of parts) {
    const key = ref?.name && resolve(ref.name);
    if (key && text.trim()) {
      pre.append(componentButton(text, key, card, "lean-term-link"));
    } else if (ref?.binder && text.trim()) {
      const btn = textButton(text, () => { info.textContent = ref.binder + " : " + ref.type; }, "lean-binder");
      btn.title = ref.binder + " : " + ref.type;
      pre.append(btn);
    } else pre.append(document.createTextNode(text));
  }
  return pre;
}

async function loadCard(card) {
  card.loading = true;
  try {
    await boardView.render(card);
  } catch (error) {
    if (card.node.isConnected) card.content.replaceChildren(element("p", "muted", error.message), textButton("Retry", () => loadCard(card)));
  } finally {
    card.loading = false;
    if (card.node.isConnected) boardView.afterLoad?.(card);
    // Preserve intentional panning while an indexed declaration is in flight.
    const view = $("board-viewport");
    if (activeCard === card && card.revealAt?.left === view.scrollLeft && card.revealAt.top === view.scrollTop) {
      layoutBoard();
      scrollToCard(card);
    }
    card.revealAt = null;
  }
}

function setupBoard(viewOptions) {
  boardView = {label: name => name, ...viewOptions};
  document.getElementById("definition-board").innerHTML = `<header class="board-toolbar"><div><h3 id="board-title">Definition board</h3>
<p class="muted" id="board-help">Click a Lean term to open a connected card. Drag a card by its heading.</p></div>
<button id="board-home" type="button" class="secondary">Back to statement</button></header>
<div id="board-viewport" tabindex="0" role="region" aria-label="Scrollable definition board" aria-describedby="board-help">
<div id="board-stage"><svg id="board-wires" aria-hidden="true"></svg></div>
</div>
<nav class="board-trail" id="node-path" aria-label="Selected definition path"></nav>
<details id="board-outline"><summary>Definition tree</summary><nav id="explorer-tree" aria-label="Declaration components"></nav></details>`;
  const view = $("board-viewport");
  boardResize = new ResizeObserver(layoutBoard);
  boardResize.observe(view);
  $("board-home").addEventListener("click", () => openBoardPath(activeCard.path.slice(0, 1)));
  $("board-outline").addEventListener("toggle", () => { if ($("board-outline").open && activeCard) syncOutline(activeCard.path); });
  let drag;
  view.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || event.target.closest("button")) return;
    const header = event.target.closest(".card-header");
    if (!header && (event.pointerType !== "mouse" || !["board-stage","board-viewport"].includes(event.target.id))) return;
    const card = header && [...boardCards.values()].find(c => c.node === header.parentElement);
    drag = {id:event.pointerId, px:event.clientX, py:event.clientY, sx:view.scrollLeft, sy:view.scrollTop,
      card, x:card?.x, y:card?.y};
    if (card) { focusCard(card, false); card.heading.focus({preventScroll:true}); }
    view.setPointerCapture(event.pointerId);
    view.classList.add("dragging");
    event.preventDefault();
  });
  view.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.px, dy = event.clientY - drag.py;
    if (drag.card) {
      drag.card.placed = {x:Math.max(8, drag.x + dx + view.scrollLeft - drag.sx),
                          y:Math.max(8, drag.y + dy + view.scrollTop - drag.sy)};
      layoutBoard();
    } else view.scrollTo(drag.sx - dx, drag.sy - dy);
  });
  view.addEventListener("lostpointercapture", () => { drag = null; view.classList.remove("dragging"); });
}

function resetBoard(root) {
  ++boardEpoch; ++navigation;
  $("explorer-tree").replaceChildren();
  for (const card of boardCards.values()) { boardResize.unobserve(card.node); card.node.remove(); }
  boardCards.clear();
  activeCard = null;
  $("board-wires").replaceChildren();
  $("board-viewport").scrollTo(0, 0);
  if (!root) return;
  const branch = treeBranch(root, []);
  $("explorer-tree").append(branch);
  branch.open = $("board-outline").open;
  openBoardPath([root], false);
}
