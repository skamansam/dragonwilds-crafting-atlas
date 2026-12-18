/* ═══════════════════════════════════════════════════════════════
   POSSESSIONS — mark what you have, walk the atlas as unlocked
   (Phase 2c).

   The `owned` ledger and everything derived from it, extracted from app.js:
   the per-item marks, the forward reachability walk over recipe + skill edges,
   the gold-ring emphasis that is always on, and the dim/lock pass that
   Possessions mode adds on top.

   `owned` is a single mutable Set and is exported as-is, so the panel, the
   search ticks, the plan builder and the path query all read and mark the same
   object without a wrapper. Quests (done) and regions (visited) live in the
   same ledger, but a visited place is not a possession: it seeds no reach. The rest of the cluster is private; app.js hands
   the module the graph, the two app-owned flags it reads (Possessions focus and
   the current isolation root) and the four repaint callbacks it triggers.
   ═══════════════════════════════════════════════════════════════ */

const D = window.DW_DATA;
const kindOf = new Map(D.nodes.map(n => [n.id, n.kind]));

// the ledger itself — restored per character by a page reload (dw.owned is one
// of characters.js's per-character STATE_KEYS)
export const owned = new Set(JSON.parse(localStorage.getItem('dw.owned') || '[]'));

let cy = null;
let isFocusOwned = () => false;
let getIsolatedRoot = () => null;
let afterVisibility = () => {};  // applyCategoryVisibility
let refreshReadout = () => {};   // updateReadout
let reflow = () => {};           // scheduleReflow
let fitView = () => {};          // fitSoon
let shownKey = () => '';         // the visible node + edge set
let ownedCountEl = null;

export function initPossessions({
  cy: graph, focusOwned, isolatedRoot,
  applyCategoryVisibility, updateReadout, scheduleReflow, fitSoon, shownGraphKey,
} = {}) {
  cy = graph;
  if (focusOwned) isFocusOwned = focusOwned;
  if (isolatedRoot) getIsolatedRoot = isolatedRoot;
  if (applyCategoryVisibility) afterVisibility = applyCategoryVisibility;
  if (updateReadout) refreshReadout = updateReadout;
  if (scheduleReflow) reflow = scheduleReflow;
  if (fitSoon) fitView = fitSoon;
  if (shownGraphKey) shownKey = shownGraphKey;
  ownedCountEl = document.getElementById('ownedCount');
}

export function persistOwned() {
  localStorage.setItem('dw.owned', JSON.stringify([...owned]));
  ownedCountEl.textContent = owned.size;
  ownedCountEl.classList.toggle('has', owned.size > 0);
}

// Toggle one node's mark and repaint — shared by the node panel and the search
// box's right-aligned ticks. Returns the new marked state.
export function toggleOwned(id) {
  if (owned.has(id)) owned.delete(id); else owned.add(id);
  persistOwned();
  applyPossessions();
  return owned.has(id);
}

function propagateReach() {
  // walk forward from owned nodes through recipe + skill edges; a visited place
  // seeds nothing — its quests and rewards are not reachable just because you
  // have been there
  const reach = new Set();
  const stack = [...owned].filter(id => kindOf.get(id) !== 'region');
  while (stack.length) {
    const cur = stack.pop();
    if (reach.has(cur)) continue;
    reach.add(cur);
    for (const e of D.edges) {
      if (e.from === cur && !reach.has(e.to)) stack.push(e.to);
    }
  }
  return reach;
}

// Owned emphasis that does NOT depend on Possessions mode (owned-items TODO):
// every owned node wears a gold ring, an edge with two owned endpoints is gold,
// and the next thing an owned item enables is teal. Possessions mode still adds
// the reach/dim treatment on top.
function applyOwnedMarks() {
  cy.nodes().forEach(n => { n.toggleClass('ownedMark', owned.has(n.id())); });
  cy.edges().forEach(e => {
    const s = owned.has(e.source().id()) && kindOf.get(e.source().id()) !== 'region';
    const t = owned.has(e.target().id());
    e.toggleClass('ownedEdge', s && t);
    e.toggleClass('ownedEnable', s && !t);
  });
}

export function applyPossessions() {
  const shownBefore = shownKey();
  applyOwnedMarks();
  if (!isFocusOwned()) {
    cy.batch(() => {
      cy.nodes().removeClass('locked reachable');
      cy.edges().removeClass('locked reachable');
      afterVisibility();
    });
    refreshReadout();
    // only a change to the shown node/link set warrants a reflow or refit —
    // ticking an owned item or editing a field is a repaint, not a graph move
    if (shownKey() !== shownBefore) {
      reflow();
      if (!getIsolatedRoot()) fitView();
    }
    return;
  }
  const reach = propagateReach();
  cy.batch(() => {
    cy.nodes().forEach(n => {
      const id = n.id();
      n.removeClass('locked reachable');
      if (owned.has(id)) n.addClass('reachable');
      else if (reach.has(id)) n.addClass('reachable');
      else if (!n.hasClass('hidden')) n.addClass('locked');
    });
    cy.edges().forEach(e => {
      e.removeClass('locked reachable');
      const s = e.source().id(), t = e.target().id();
      if (reach.has(t) && (owned.has(s) || reach.has(s))) e.addClass('reachable');
      else if (!e.source().hasClass('hidden') && !e.target().hasClass('hidden')) e.addClass('locked');
    });
    afterVisibility();
  });
  refreshReadout();
  if (shownKey() !== shownBefore) reflow();
}
