// Permanent Playwright UI suite for the Crafting Atlas. Self-contained: it
// boots the app through Vite's own dev server against the src/ SOURCES — the
// same transform pipeline, public/ mapping and HMR a developer gets from
// `npm run dev` — runs every check, prints a pass/fail summary, and exits
// non-zero on any failure.
//
//   node scripts/test-ui.mjs              # full suite
//   node scripts/test-ui.mjs smoke        # one section (smoke|panel|edits|undo|layouts|tours|route|options|quests|characters)
//   node scripts/test-ui.mjs --url=...    # run against a deployed site instead
//   node scripts/test-ui.mjs --serve-only # just serve the atlas on :8491 and stay up
//                                         # (playwright.config.ts uses this as its webServer)
//
// Sections:
//   smoke    boot, search, panel content, highlight, isolate, legend filter toggle
//   panel    owned marks, possessions mode, path-to, facility links
//   panelcodex  the codex panel's own TODO fixes, one check each: per-kind
//            button vocabulary, a tick on every listed item (region rows and the
//            "what you need" chips too), found-in column alignment, no button
//            row wider than the panel, and Isolate/highlight re-arranging AND
//            refitting the map to what they show
//   edits    in-app node data editing + the browser↔dataset diff window
//   undo     ⚙ panel opens/persists; re-layout-off toast gains an Undo button
//   layouts  algorithm select (in ⚙) switches layout; density buttons behave
//   route    #/<item> selects an item; #/<item>/<item> draws the path between them
//   options  ?layout=/?cats=/?iso=… set the graph view from the URL without
//            persisting anything, and the URL tracks every change made by hand
//   quests   the wiki's Quests/Mount pages as a graph layer: region → quest →
//            reward spokes, quest → mount unlocks, the codex and the legend rows
//   characters  per-character graph state: the first-run prompt (incl. the
//            attach-existing-data path), skill levels + total, switching, delete
//   mobile   the ◈ layers door: 720px and below the pinned legend is hidden, so
//            this button is how a phone reaches the Region/Quest link rows
//   maplinks the live-map hand-off: the generated public/map-links.js artifact,
//            the codex's "Live map ↗" row (its exact hash, tooltip and the
//            nodes that must render no row), and the atlas_map_link tool
//   webmcp   the agent tools (src/webmcp.js): registered through
//            document.modelContext.registerTool exactly as Chrome's WebMCP API
//            documents it, then executed one by one against the live app
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
// the canonical Ashenfall list the app builds hubs from — imported, not copied,
// so the boot check below cannot drift from src/regions.js
import { CANON_REGIONS } from '../src/regions.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8491;
const urlArg = process.argv.find(a => a.startsWith('--url='));
// --serve-only: serve the atlas and stay up (used by playwright.config.ts webServer)
const serveOnly = process.argv.includes('--serve-only');
const BASE = urlArg ? urlArg.slice(6).replace(/\/$/, '') : `http://localhost:${PORT}`;
// The shipped dataset, read from disk rather than from the page: the panel sweep
// below checks the wiki link a codex renders against the URL the node itself
// carries, and asking the page for that URL would test the page against itself.
const DATASET = JSON.parse(fs.readFileSync(path.join(REPO, 'public', 'data.json'), 'utf8'));
// The generated live-map artifact, read from disk for the same reason: the
// maplinks section compares what the codex renders against what the generator
// committed, not the page against itself.
const MAP_ARTIFACT = JSON.parse(
  /window\.DW_MAP_LINKS\s*=\s*(\{[\s\S]*\});/.exec(
    fs.readFileSync(path.join(REPO, 'public', 'map-links.js'), 'utf8'),
  )[1],
);

let srv = null;
if (!urlArg) {
  // Serve the SOURCES through Vite's own dev server rather than a hand-rolled
  // static server over one folder: src/ modules get transformed, public/ is
  // mounted at the root, and the harness therefore exercises exactly what
  // `npm run dev` serves. The config file and root are pinned to this repo so
  // the run does not depend on the caller's cwd (Vite's dev base is "/").
  const { createServer } = await import('vite');
  srv = await createServer({
    configFile: path.join(REPO, 'vite.config.js'),
    root: REPO,
    logLevel: 'warn',
    server: { port: PORT, strictPort: true, open: false },
  });
  await srv.listen();
  if (serveOnly) {
    console.log(`serving the atlas at http://localhost:${PORT}/ (serve-only — Ctrl+C to stop)`);
    await new Promise(() => {}); // stay alive for an external runner (playwright test)
  }
}

const only = process.argv.slice(2).filter(a => !a.startsWith('--'))[0] || null;
const sections = ['smoke', 'starter', 'panel', 'panelcodex', 'edits', 'undo', 'layouts', 'tours', 'route', 'options', 'quests', 'characters', 'mobile', 'maplinks', 'webmcp'].filter(s => !only || s === only);

const results = [];
let page, browser;
let currentSection = null; // which section was running when a page error landed
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const errors = [];

// The suite's baseline is the WHOLE map: every section below is about the atlas,
// and the starting view (the first-load default, ?starter) has its own section,
// so it is pinned off here unless the caller asks for it — by naming the option
// in `search` itself, or with firstLoad, which boots the page exactly as a
// first-time visitor sees it (no ?starter at all, nothing pinned).
async function boot(hash = '', search = '', firstLoad = false, hard = false) {
  const q = firstLoad || search.includes('starter=') ? search
    : search ? `${search}&starter=0` : '?starter=0';
  await page.goto(`${BASE}/${q}${hash}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  // a hash-only difference is a SAME-DOCUMENT navigation: the app keeps its
  // in-memory view and just applies the route. A check that wants the link
  // loaded the way a visitor's click loads it asks for `hard`, which reloads
  // the very same URL.
  if (hard) await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__cy && window.__cy.nodes().length > 0, null, { timeout: 120000, polling: 500 });
  await page.waitForFunction(() => document.getElementById('veil').classList.contains('hidden'), null, { timeout: 60000, polling: 250 });
  await page.waitForTimeout(800); // settle boot layout
}
// localStorage is only reachable on the site origin — navigate first, then clear
async function clearStorage(keys) {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(ks => ks.forEach(k => localStorage.removeItem(k)), keys);
}
const openSettings = () => page.evaluate(() => { document.getElementById('settingsBtn').click(); });
// Watch every SVG <path> the page writes. driver.js's tour overlay is the only
// <path> the atlas draws (a hole in the dim layer, built from the highlighted
// element's rect), and a delayed animation frame once made it overshoot into a
// negative width — an invalid `d` that Chrome rejects with "<path> attribute d:
// Expected number" and that the page-error gate below would then fail on. See
// the tours section.
async function watchSvgPaths() {
  await page.evaluate(() => {
    window.__paths = { writes: 0, bad: [] };
    const orig = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (name === 'd' && this.namespaceURI === 'http://www.w3.org/2000/svg') {
        const s = String(value);
        window.__paths.writes++;
        if (/--|NaN|Infinity/.test(s)) window.__paths.bad.push(s.slice(0, 160));
      }
      return orig.call(this, name, value);
    };
  });
}
const pathWrites = () => page.evaluate(() => window.__paths || { writes: 0, bad: [] });
const closeSettings = () => page.evaluate(() => { document.getElementById('settingsBtn').click(); });

// Click a genuinely empty spot on the canvas so the tap reaches the background
// (target === cy), not a node or an edge — otherwise the check would pass
// without exercising the background-tap handler at all. The graph can be zoomed
// past the viewport, so we sample points inside #cy and keep clear of every
// visible node and of every edge (haystack edges are straight, so a point far
// from the center-to-center segment is far from the drawn edge).
async function tapEmptyCanvas() {
  const pt = await page.evaluate(() => {
    const cy = window.__cy;
    const W = cy.width(), H = cy.height();
    const nodes = cy.nodes(':visible').map(n => n.renderedPosition());
    const segs = cy.edges(':visible').map(e => [e.source().renderedPosition(), e.target().renderedPosition()]);
    const segDist = (px, py, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
    };
    const host = document.getElementById('cy');
    const r = host.getBoundingClientRect();
    const NODE_CLEAR = 26, EDGE_CLEAR = 6;
    for (let i = 0; i < 6000; i++) {
      const x = 20 + Math.random() * (W - 40);
      const y = 20 + Math.random() * (H - 40);
      let ok = true;
      for (const p of nodes) {
        if (Math.abs(p.x - x) < NODE_CLEAR && Math.abs(p.y - y) < NODE_CLEAR &&
            Math.hypot(p.x - x, p.y - y) < NODE_CLEAR) { ok = false; break; }
      }
      if (!ok) continue;
      for (const s of segs) { if (segDist(x, y, s[0], s[1]) < EDGE_CLEAR) { ok = false; break; } }
      if (!ok) continue;
      const el = document.elementFromPoint(r.x + x, r.y + y);
      if (el && host.contains(el)) return { x: r.x + x, y: r.y + y };
    }
    return null;
  });
  if (!pt) throw new Error('no empty canvas point found');
  await page.mouse.click(pt.x, pt.y);
}

/* ── smoke ─────────────────────────────────────────────────────────────── */
async function secSmoke() {
  console.log('smoke:');
  await boot();
  // the boot graph = the dataset + the synthesized overlay: one hub per canonical
  // region (members, quests or neither — every one the Ashenfall page names) plus
  // one node per quest. Nothing else may be invented, so every extra id must be
  // explainable.
  const bootCnt = await page.evaluate((canon) => {
    const dataset = new Set(window.DW_DATA.nodes.map(n => n.id));
    const synth = window.__cy.nodes().map(n => n.id()).filter(id => !dataset.has(id));
    const quests = new Set((window.DW_QUESTS && window.DW_QUESTS.order) || []);
    const regions = new Set(Object.keys((window.DW_QUESTS && window.DW_QUESTS.regionQuests) || {}));
    for (const list of Object.values(window.DW_FOUND_IN || {})) {
      for (const f of list) if (f.region) regions.add(f.region);
    }
    for (const region of Object.keys(window.DW_REGION_RESOURCES?.regions || {})) regions.add(region);
    for (const region of canon) regions.add(region);
    return {
      nodes: window.__cy.nodes().length, data: window.DW_DATA.nodes.length,
      synth: synth.length,
      questNodes: synth.filter(id => quests.has(id)).length,
      hubNodes: synth.filter(id => regions.has(id)).length,
      stray: synth.filter(id => !quests.has(id) && !regions.has(id)),
    };
  }, CANON_REGIONS);
  ok('boot: cy nodes == dataset + region hubs + quests',
    bootCnt.nodes === bootCnt.data + bootCnt.synth && bootCnt.questNodes === 37 && bootCnt.stray.length === 0,
    `${bootCnt.nodes} vs ${bootCnt.data} + ${bootCnt.synth} overlay (${bootCnt.questNodes} quests, stray: ${bootCnt.stray.join(', ') || 'none'})`);
  // every region the Ashenfall page names is clickable, whether or not the wiki
  // has anything to list for it — an invisible region is one nobody can find
  ok('every canonical region has a hub', bootCnt.hubNodes === CANON_REGIONS.length,
    `${bootCnt.hubNodes} hubs for ${CANON_REGIONS.length} canonical regions`);

  // the "necessarily complicated" note lives in the welcome card and in the
  // help window, and the welcome card's button opens that help
  ok('welcome card is on screen at boot', await page.$eval('#welcome', el => !el.classList.contains('hidden')));
  ok('welcome card carries the complexity note', await page.$eval('#welcome .w-note', el =>
    /necessarily complicated/i.test(el.textContent) && /online help/i.test(el.textContent)));
  await page.click('#welcomeHelp');
  await page.waitForTimeout(250);
  ok('welcome note opens the online help', await page.$eval('#helpModal', el => !el.hidden));
  ok('help window carries the same complexity note', await page.$eval('#helpModal .h-note', el =>
    /necessarily complicated/i.test(el.textContent) && /guided tours/i.test(el.textContent)));

  // the help's "Fixing the data" walkthrough: the four steps that take a
  // correction from the edit form to a file someone can merge
  const fixSteps = await page.$eval('#helpModal .h-col:last-child', el => el.textContent);
  ok('help walks the export-and-submit steps',
    ['1 · Fix it', '2 · Check the diff', '3 · Export it', '4 · Send it in'].every(step => fixSteps.includes(step))
    && /dragonwilds-edits\.json/.test(fixSteps) && /Export edits/.test(fixSteps),
    fixSteps.replace(/\s+/g, ' ').slice(-200));

  // ...and the help opens the in-app walkthrough rather than the raw markdown:
  // CONTRIBUTOR-DATA.md is written for someone who is already in a clone, so a
  // visitor who fixed a stat on the live site gets the same loop in plain
  // language, with the data-fix form (and its file upload) one click away
  ok('help opens the in-app walkthrough', await page.$eval('#helpModal #guideBtn', el =>
    /how to send a fix in/i.test(el.textContent)) && await page.$eval('#dataGuideModal', el => el.hidden));
  await page.click('#guideBtn');
  await page.waitForTimeout(250);
  ok('the walkthrough window opens in place of the help', await page.evaluate(() =>
    !document.getElementById('dataGuideModal').hidden && document.getElementById('helpModal').hidden));
  const guide = await page.$eval('#dataGuideModal .guide-card', el => el.textContent);
  ok('the walkthrough carries the four steps and the export filename',
    ['1 · Fix it', '2 · Check what you changed', '3 · Save it as a file', '4 · Send it in'].every(step => guide.includes(step))
    && /Export edits/.test(guide) && /dragonwilds-edits\.json/.test(guide),
    guide.replace(/\s+/g, ' ').slice(-200));
  ok('the walkthrough offers the upload form', await page.$eval(
    '#dataGuideModal a[href="https://github.com/skamansam/dragonwilds-crafting-atlas/issues/new?template=data-fix.yml"]',
    el => el.target === '_blank' && /data-fix form/i.test(el.textContent)));
  // the prefilled URL names the template by FILENAME — GitHub resolves
  // ?template=… against .github/ISSUE_TEMPLATE/ — so the link and the file have
  // to agree. A rename would dump visitors on the template picker with no error
  // anywhere, which is exactly the kind of break a link check cannot see.
  const formTemplate = new URL(await page.$eval(
    '#dataGuideModal a[href*="issues/new?template="]', el => el.href)).searchParams.get('template');
  const formPath = path.join(REPO, '.github', 'ISSUE_TEMPLATE', formTemplate || '');
  const formSource = fs.existsSync(formPath) ? fs.readFileSync(formPath, 'utf8') : '';
  ok('the issue form the app links to exists and takes the JSON',
    formSource.length > 0 && /name: Data fix/.test(formSource) && /type:\s*upload/.test(formSource)
    && /accept:\s*"?\.json"?/.test(formSource) && /labels:\s*\[\s*"?data-fix"?\s*\]/.test(formSource),
    formSource ? `.github/ISSUE_TEMPLATE/${formTemplate} present` : `no .github/ISSUE_TEMPLATE/${formTemplate}`);
  ok('the walkthrough keeps the developer route + the guide file',
    /open-edits-pr\.mjs/.test(guide) && await page.$eval('#dataGuideModal a[href="CONTRIBUTOR-DATA.md"]',
      el => el.target === '_blank' && /CONTRIBUTOR-DATA\.md/.test(el.textContent)));
  const guideFile = await page.evaluate(async () => {
    const r = await fetch('CONTRIBUTOR-DATA.md');
    return { ok: r.ok, head: (await r.text()).slice(0, 24) };
  });
  ok('the guide file is still served beside the page', guideFile.ok && guideFile.head.startsWith('# CONTRIBUTOR-DATA.md'),
    guideFile.ok ? guideFile.head : 'fetch failed');

  // Esc closes the top surface, and step 4's button hands the errand back to
  // the window it started in
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  ok('Esc closes the walkthrough', await page.$eval('#dataGuideModal', el => el.hidden));
  await page.click('#welcomeHelp');
  await page.waitForTimeout(250);
  await page.click('#helpClose');
  await page.waitForTimeout(250);
  ok('help closes and leaves the welcome card standing', await page.evaluate(() =>
    document.getElementById('helpModal').hidden && !document.getElementById('welcome').classList.contains('hidden')));

  await page.fill('#search', 'Iron Bar');
  await page.waitForTimeout(350);
  ok('search suggestions appear', await page.$$('.sug-item').then(a => a.length > 0));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
  ok('panel opens for Iron Bar', await page.$eval('#panel', el => el.classList.contains('open')));
  ok('panel title is Iron Bar', (await page.$eval('#panelTitle', el => el.textContent)) === 'Iron Bar');
  const body = await page.$eval('#panelBody', el => el.innerText);
  ok('panel shows a facility (Furnace)', /furnace/i.test(body));
  ok('panel shows Iron Ore', /iron ore/i.test(body));

  await page.click('#btnRequires');
  await page.waitForTimeout(500);
  ok('requires highlights', await page.evaluate(() => window.__cy.elements('.highlighted').length > 0));

  // ⏱ P24: a blank-space click must NOT alter the graph — the requires highlight
  // survives it (it used to call clearHighlight and restore the full map)
  const tapState = () => page.evaluate(() => ({
    highlighted: window.__cy.elements('.highlighted').length,
    faded: window.__cy.elements('.faded').length,
    visible: window.__cy.nodes(':visible').length,
    anchorSelected: window.__cy.getElementById('Iron Bar').hasClass('sel'),
    panelOpen: document.getElementById('panel').classList.contains('open'),
  }));
  const beforeTap = await tapState();
  await tapEmptyCanvas();
  await page.waitForTimeout(400);
  const afterTap = await tapState();
  ok('background tap keeps the requires highlight',
    beforeTap.highlighted > 0 && afterTap.highlighted === beforeTap.highlighted,
    `${beforeTap.highlighted} -> ${afterTap.highlighted} highlighted`);
  ok('background tap keeps the faded rest of the map',
    beforeTap.faded > 0 && afterTap.faded === beforeTap.faded,
    `${beforeTap.faded} -> ${afterTap.faded} faded`);
  ok('background tap keeps the same nodes visible',
    afterTap.visible === beforeTap.visible, `${beforeTap.visible} -> ${afterTap.visible} visible`);
  ok('background tap leaves the highlighted anchor selected', afterTap.anchorSelected,
    `anchor .sel ${beforeTap.anchorSelected} -> ${afterTap.anchorSelected}`);
  ok('background tap leaves the panel open', afterTap.panelOpen);

  // ⏱ P23: step-back button shrinks the highlight one level; reset clears it
  await page.click('#btnEnables'); // grow a second level (downward)
  await page.waitForTimeout(500);
  const depth2 = await page.evaluate(() => window.__cy.elements('.highlighted').length);
  ok('enables grows the frontier', depth2 > 0);
  await page.click('#btnStepBack');
  await page.waitForTimeout(500);
  const depth1 = await page.evaluate(() => window.__cy.elements('.highlighted').length);
  ok('step back shrinks the highlight by one level', depth1 < depth2,
    `depth ${depth2} -> ${depth1} highlighted elements`);
  await page.click('#btnResetHighlight');
  await page.waitForTimeout(500);
  ok('reset removes all highlights', await page.evaluate(() => window.__cy.elements('.highlighted').length === 0));

  await page.keyboard.press('Escape'); // close panel
  await page.waitForTimeout(300);
  // shift-tap on the canvas is hard to synthesize reliably; drive the same
  // entry point the tap handler calls (probe-live precedent)
  await page.evaluate(() => window.isolateTree('Iron Bar', null));
  await page.waitForTimeout(1500); // isolate triggers a debounced re-layout
  ok('isolate shows breadcrumb', await page.$eval('#breadcrumb', el => !el.classList.contains('hidden')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // the DEFAULT isolate walk (P6-follow-up): everything the item requires at any
  // depth + exactly ONE level of what it enables — not outputs-only (which left
  // freshly-crafted items looking like nothing happened)
  await page.evaluate(() => localStorage.removeItem('dw.isoDir'));
  await page.evaluate(() => window.selectNode('Iron Sword'));
  await page.waitForTimeout(400);
  ok('isolate direction defaults to requires + 1 enable', await page.$eval('#isoDir', el => el.value === 'needs'),
    await page.$eval('#isoDir', el => el.value).catch(() => '(no select)'));
  await page.evaluate(() => window.isolateTree('Iron Sword', null));
  await page.waitForTimeout(1500);
  const isoNeeds = await page.evaluate(() => {
    const D = window.DW_DATA, c = window.__cy;
    const root = 'Iron Sword';
    // expected: full upstream closure + direct outputs of the root only
    const want = new Set([root]);
    const stack = [root];
    while (stack.length) {
      const cur = stack.pop();
      for (const e of D.edges) if (e.to === cur && !want.has(e.from)) { want.add(e.from); stack.push(e.from); }
    }
    for (const e of D.edges) if (e.from === root) want.add(e.to);
    const visible = c.nodes(':visible').map(n => n.id());
    const secondLevelOut = [];
    for (const e of D.edges) if (e.from !== root && want.has(e.from) && !want.has(e.to)) secondLevelOut.push(e.to);
    const deepUp = [...want].filter(id => id !== root);
    return {
      want: want.size, visible: visible.length,
      missing: [...want].filter(id => !visible.includes(id)).slice(0, 5),
      extra: visible.filter(id => !want.has(id)).slice(0, 5),
      deepUpMissing: deepUp.length > 0,
      hiddenDownstream: secondLevelOut.filter(id => visible.includes(id)).length,
    };
  });
  ok('isolate default shows the whole requires closure + 1 enable level',
    isoNeeds.want === isoNeeds.visible && isoNeeds.missing.length === 0 && isoNeeds.extra.length === 0,
    JSON.stringify(isoNeeds));
  ok('isolate default stops after one level of enables', isoNeeds.hiddenDownstream === 0, JSON.stringify(isoNeeds));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  const before = await page.evaluate(() => window.__cy.nodes(':visible').length);
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food').click();
  });
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => window.__cy.nodes(':visible').length);
  ok('legend Food toggle hides nodes', after < before, `${before}→${after}`);
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food').click();
  });
  await page.waitForTimeout(300);

  // "only" solo-filter: the clicked kind must stay visible (regression — it
  // deleted every kind including its own, blanking the whole map)
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food')
      .querySelector('.lg-only').click();
  });
  await page.waitForTimeout(700);
  const solo = await page.evaluate(() => {
    let food = 0, others = 0;
    window.__cy.nodes(':visible').forEach(n => { n.data('meta').kind === 'food' ? food++ : others++; });
    return { food, others };
  });
  ok('"only" keeps the clicked kind visible', solo.food > 0, `${solo.food} food node(s) visible`);
  ok('"only" hides every other kind', solo.others === 0, `${solo.others} non-food node(s) visible`);
  // sticky: a second click must NOT bring the rest back — "only" always means
  // show just this kind, and ↺ All is the only way out
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food')
      .querySelector('.lg-only').click();
  });
  await page.waitForTimeout(700);
  const stillSolo = await page.evaluate(() => {
    let food = 0, others = 0;
    window.__cy.nodes(':visible').forEach(n => { n.data('meta').kind === 'food' ? food++ : others++; });
    return { food, others };
  });
  ok('a second "only" click stays soloed', stillSolo.food > 0 && stillSolo.others === 0,
    `${stillSolo.food} food / ${stillSolo.others} other node(s) visible`);

  // "only" on a row that is currently OFF must still solo that kind (regression:
  // the loop never re-added the clicked kind, so every kind was deleted and the
  // map blanked permanently)
  const rowFor = label => page.evaluate(lbl => {
    const r = [...document.querySelectorAll('#legend .lg-row')]
      .find(x => x.querySelector('span:last-child')?.textContent === lbl);
    r.click(); // toggle it off
    return r.classList.contains('off');
  }, label);
  ok('Food row reads OFF after toggling it off', await rowFor('Food'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food')
      .querySelector('.lg-only').click();
  });
  await page.waitForTimeout(700);
  const soloFromOff = await page.evaluate(() => {
    let food = 0, others = 0;
    window.__cy.nodes(':visible').forEach(n => { n.data('meta').kind === 'food' ? food++ : others++; });
    return { food, others };
  });
  ok('"only" on an OFF row still shows that kind', soloFromOff.food > 0, `${soloFromOff.food} food node(s) visible`);
  ok('"only" on an OFF row hides every other kind', soloFromOff.others === 0, `${soloFromOff.others} non-food node(s) visible`);
  // sticky solo leaves the map on that one kind, so the smoke section restores
  // the first-load view here with ↺ All — which is the starting area, not the
  // whole map (that is what a solo view has to be able to recover from)
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === '↺ All — reset view').click();
  });
  await page.waitForTimeout(900);
  const afterSoloReset = await page.evaluate(() => {
    const shown = window.__cy.nodes(':visible').map(n => n.data('meta').kind);
    const row = [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area'));
    return { total: shown.length, others: shown.filter(k => k !== 'food').length, starter: !!row && !row.classList.contains('off') };
  });
  ok('↺ All leaves the solo view', afterSoloReset.others > 0 && afterSoloReset.starter,
    `${afterSoloReset.total} node(s) visible, ${afterSoloReset.others} non-food, starting area on=${afterSoloReset.starter}`);

  // ── newer-build notice ──────────────────────────────────────
  // the build stamps an id into the page and emits the same id as version.json;
  // the banner only appears when the deployed file reports a DIFFERENT id
  const stamped = await page.$eval('meta[name="dw-build"]', el => el.content).catch(() => null);
  ok('page carries a build stamp', !!stamped, stamped || 'no <meta name="dw-build">');
  ok('update banner starts hidden', await page.$eval('#updateBanner', el => el.hidden));
  const served = await page.evaluate(async () => {
    const r = await fetch(new URL('version.json', document.baseURI).href, { cache: 'no-store' });
    return { ok: r.ok, id: (await r.json()).id };
  });
  ok('version.json is served and matches this build', served.ok && served.id === stamped, `${served.id} vs ${stamped}`);

  // fake a deploy: answer the poll with a different id, then force a check
  await page.route('**/version.json', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'deployed-elsewhere' }),
  }));
  await page.evaluate(() => window.__checkForUpdate());
  await page.waitForTimeout(300);
  ok('banner appears when a newer version is deployed',
    await page.$eval('#updateBanner', el => !el.hidden && el.classList.contains('show')));
  ok('banner offers a Reload action', await page.$eval('#updateBanner .ub-reload', el => /reload/i.test(el.textContent)));
  await page.click('#updateBanner .ub-dismiss');
  await page.waitForTimeout(400);
  ok('banner can be dismissed', await page.$eval('#updateBanner', el => el.hidden));
  await page.unroute('**/version.json');
}

/* ── starter (the first-load view) ─────────────────────────────────────── */
// A fresh browser opens on the beginning of the game rather than on all 2,123
// nodes: the tutorial quest, the region it is set in and that region's division,
// everything found in the region, and every skill node (the skills panel is the
// other thing a new character already has). This section drives that view end to
// end — what it holds, what leaves it, what brings it back, and the two URL
// options that describe it (?starter=, ?orphans=). It is the suite's only
// firstLoad boot, so it is the only place the real default is exercised.
async function secStarter() {
  console.log('starter:');
  await clearStorage(['dw.starterView', 'dw.showOrphans', 'dw.legendKinds']);
  await boot('', '', true);

  const first = await page.evaluate(() => {
    const all = window.__cy.nodes();
    const shown = all.filter(n => !n.hasClass('hidden')).map(n => ({ id: n.id(), kind: n.data('meta').kind }));
    const rowOf = label => [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes(label));
    const checkOf = label => { const r = rowOf(label); return r && !r.classList.contains('off') ? r.querySelector('.lg-check').textContent : null; };
    // the set the view is computed from: everything the wiki lists in the
    // tutorial's region, that region and the division above it, the quest
    // itself, and every skill node
    // the app's own membership rule: the item pages' "found in" (found-in.js)
    // unioned with the region page's ==Resources== list (region-resources.js)
    const members = new Set([
      ...Object.entries(window.DW_FOUND_IN || {})
        .filter(([, list]) => list.some(f => f.region === 'Temple Woods')).map(([id]) => id),
      ...Object.keys(window.DW_REGION_RESOURCES?.regions?.['Temple Woods'] || {}),
    ]);
    const skills = all.filter(n => n.data('meta').kind === 'skill').map(n => n.id());
    return {
      ids: shown.map(s => s.id),
      skillsShown: shown.filter(s => s.kind === 'skill').length,
      skillsTotal: skills.length,
      skillsHidden: all.filter(n => n.data('meta').kind === 'skill' && n.hasClass('hidden')).length,
      expected: [...members, 'Temple Woods', 'Brynmoor', 'First Steps', ...skills].filter(id => window.__cy.getElementById(id).length),
      starter: checkOf('Starting area'), dead: checkOf('Dead ends'),
      stored: localStorage.getItem('dw.starterView'),
    };
  });
  const shownSet = new Set(first.ids);
  const missing = first.expected.filter(id => !shownSet.has(id));
  const extra = first.ids.filter(id => !new Set(first.expected).has(id));
  ok('a fresh browser opens on the starting view', first.starter === '◆' && first.ids.length > 30 && first.ids.length < 60,
    `${first.ids.length} node(s) visible, Starting area=${first.starter}`);
  ok('the starting view holds the tutorial neighbourhood', missing.length === 0,
    missing.length ? `missing: ${missing.slice(0, 6).join(', ')}` : `${first.expected.length} expected nodes, all shown`);
  ok('…and nothing outside it', extra.length === 0, extra.slice(0, 6).join(', ') || 'no strays');
  ok('every skill node is in it', first.skillsShown === first.skillsTotal && first.skillsHidden === 0,
    `${first.skillsShown}/${first.skillsTotal} skills shown`);
  ok('the tutorial quest and both of its regions are in it',
    ['First Steps', 'Temple Woods', 'Brynmoor'].every(id => shownSet.has(id)));
  // the region is mostly things you pick up, and those have no recipe — a
  // dead-end filter would hide the very items this view is about
  ok('its dead ends come with it', first.dead === '◆', `Dead ends=${first.dead}`);

  // the dead-end row still governs them, and putting them back restores the
  // exact first view (a filter, not a one-way door)
  const count = () => page.evaluate(() => window.__cy.nodes(':visible').length);
  await page.evaluate(() => [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Dead ends')).click());
  await page.waitForTimeout(600);
  const noDead = await count();
  ok('the dead-end row turns the gatherables off inside it', noDead > 0 && noDead < first.ids.length,
    `${noDead} of ${first.ids.length} node(s)`);
  await page.evaluate(() => [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Dead ends')).click());
  await page.waitForTimeout(600);
  ok('…and back on', await count() === first.ids.length, `${await count()} node(s)`);

  // leaving: any kind row is a request to see the whole map, and it is remembered
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#legend .lg-row')];
    rows.find(r => r.querySelector('.lg-only')).click();
  });
  await page.waitForTimeout(900);
  const left = await page.evaluate(() => ({
    shown: window.__cy.nodes(':visible').length,
    starter: [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area')).classList.contains('off'),
    stored: localStorage.getItem('dw.starterView'),
  }));
  ok('a kind row leaves the starting view', left.starter && left.shown > first.ids.length * 10,
    `${left.shown} node(s) visible, Starting area off=${left.starter}`);
  ok('leaving it is remembered for the next visit', left.stored === '0', `dw.starterView=${left.stored}`);

  // …and ↺ All comes back to it, node for node
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('↺ All — reset view')).click();
  });
  await page.waitForTimeout(1200);
  const back = await page.evaluate(() => ({
    ids: window.__cy.nodes(':visible').map(n => n.id()).sort(),
    dead: [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Dead ends')).classList.contains('off') === false,
  }));
  ok('↺ All returns to the starting view, node for node',
    JSON.stringify(back.ids) === JSON.stringify([...first.ids].sort()) && back.dead,
    `${back.ids.length} node(s), dead ends on=${back.dead}`);

  // a search is the other way out (the visitor is looking for something the
  // view may not hold)
  await page.fill('#search', 'Iron Bar');
  await page.waitForTimeout(500);
  ok('typing in the search box leaves the starting view', await page.evaluate(() =>
    [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area')).classList.contains('off')));
  await page.fill('#search', '');
  await page.waitForTimeout(300);

  // a node it hides is REVEALED when asked for by name (a deep link, a recipe
  // chip, an agent tool call) — the view itself stays on
  await clearStorage(['dw.starterView']);
  await boot('#/iron_bar', '', true, true);
  const deep = await page.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    shown: !window.__cy.getElementById('Iron Bar').hasClass('hidden'),
    starter: ![...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area')).classList.contains('off'),
    extra: window.__cy.nodes(':visible').length,
  }));
  ok('a deep link to a hidden node reveals it and keeps the view',
    deep.shown && deep.starter && deep.title === 'Iron Bar',
    `${deep.title}, visible=${deep.shown}, starting view on=${deep.starter}, ${deep.extra} node(s) shown`);

  // an isolation is an explicit request too, and it is the shown set: a filter
  // pass (this one, the kind rows, the dead-end row) must not undo it, and the
  // starting view must not clip it. Both are measured, on the same tree.
  await clearStorage(['dw.starterView', 'dw.showOrphans']);
  await boot('', '', true);
  await page.evaluate(() => window.isolateTree('Iron Bar', 2, 'down'));
  await page.waitForTimeout(900);
  const isoStarter = await page.evaluate(() => ({
    shown: window.__cy.nodes(':visible').length,
    starter: ![...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area')).classList.contains('off'),
  }));
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Dead ends')).click();
  });
  await page.waitForTimeout(700);
  const isoAfterFilter = await page.evaluate(() => window.__cy.nodes(':visible').length);
  await clearStorage(['dw.starterView']);
  await boot('', '?starter=0', true);
  await page.evaluate(() => window.isolateTree('Iron Bar', 2, 'down'));
  await page.waitForTimeout(900);
  const isoPlain = await page.evaluate(() => window.__cy.nodes(':visible').length);
  ok('an isolation is not clipped by the starting view',
    isoStarter.shown === isoPlain && isoStarter.starter && isoStarter.shown > 1,
    `${isoStarter.shown} node(s) isolated with the view on, ${isoPlain} with it off`);
  ok('a filter flip does not undo the isolation',
    isoAfterFilter === isoStarter.shown && isoAfterFilter < 200,
    `${isoAfterFilter} node(s) after toggling the dead ends`);

  // the two URL options: a shared link says which view it wants, and ?orphans=
  // overrides the dead ends the starting view would otherwise carry
  await boot('', '?starter=0', true);
  const linkOff = await page.evaluate(() => ({
    shown: window.__cy.nodes(':visible').length,
    starter: [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area')).classList.contains('off'),
  }));
  ok('?starter=0 opens the whole map instead', linkOff.starter && linkOff.shown > 500,
    `${linkOff.shown} node(s) visible`);
  await boot('', '?starter=1&orphans=0', true);
  const linkOrphans = await page.evaluate(() => ({
    shown: window.__cy.nodes(':visible').length,
    starter: ![...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Starting area')).classList.contains('off'),
    dead: [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Dead ends')).classList.contains('off'),
  }));
  ok('?starter=1&orphans=0 keeps the view but drops the gatherables',
    linkOrphans.starter && linkOrphans.dead && linkOrphans.shown > 0 && linkOrphans.shown < first.ids.length,
    `${linkOrphans.shown} of ${first.ids.length} node(s)`);
}

/* ── panel ─────────────────────────────────────────────────────────────── */
async function secPanel() {
  console.log('panel:');
  await clearStorage(['dw.owned']);
  await boot();

  // search results carry a right-aligned tick that marks the node in place
  // (like the panel's tick) without picking the result
  await page.fill('#search', 'Iron Bar');
  await page.waitForTimeout(400);
  ok('search result has a mark tick', (await page.$$('.sug-item .sug-own')).length > 0);
  ok('tick starts empty', (await page.$eval('.sug-item .sug-own', el => el.textContent.trim())) === '☐');
  await page.click('.sug-item .sug-own');
  await page.waitForTimeout(400);
  ok('tick marks the item owned', await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('dw.owned') || '[]')).includes('Iron Bar')));
  ok('tick fills when owned', (await page.$eval('.sug-item .sug-own', el => el.textContent.trim())) === '☑');
  ok('tick does not open the panel', await page.$eval('#panel', el => !el.classList.contains('open')));
  await page.click('.sug-item .sug-own');
  await page.waitForTimeout(400);
  ok('tick unmarks on a second click', await page.evaluate(() =>
    !(JSON.parse(localStorage.getItem('dw.owned') || '[]')).includes('Iron Bar')));

  for (const item of ['Furnace', 'Campfire']) {
    await page.fill('#search', item);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await page.click('#btnOwn');
    await page.waitForTimeout(150);
  }
  ok('owned count badge shows 2', (await page.$eval('#ownedCount', el => el.textContent)) === '2');
  ok('owned persisted', await page.evaluate(() => (JSON.parse(localStorage.getItem('dw.owned') || '[]')).length === 2));

  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('.lg-check') && r.textContent.includes('Possessions')).click();
  });
  await page.waitForTimeout(700);
  const poss = await page.evaluate(() => {
    const c = window.__cy;
    return { locked: c.nodes('.locked:visible').length, reach: c.nodes('.reachable:visible').length };
  });
  ok('possessions: reachable + locked nodes', poss.locked > 0 && poss.reach > 0, JSON.stringify(poss));
  ok('possessions toast visible', await page.$eval('#toast', el => el.classList.contains('show')));
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('.lg-check') && r.textContent.includes('Possessions')).click();
  });
  await page.waitForTimeout(400);

  // owned items stand out at all times, not only in Possessions mode (owned-items TODO)
  const marks = await page.evaluate(() => {
    const c = window.__cy;
    return {
      furnace: c.getElementById('Furnace').hasClass('ownedMark'),
      campfire: c.getElementById('Campfire').hasClass('ownedMark'),
      marked: c.nodes('.ownedMark').length,
    };
  });
  ok('owned items wear a gold mark', marks.furnace && marks.campfire, JSON.stringify(marks));
  ok('only owned items are marked', marks.marked === 2, `marked=${marks.marked}`);

  // owned→owned edges are gold; the next thing an owned item enables is teal
  for (const item of ['Iron Bar', 'Iron Ore']) {
    await page.fill('#search', item);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await page.click('#btnOwn');
    await page.waitForTimeout(400);
  }
  const ownedEdges = await page.evaluate(() => {
    const c = window.__cy;
    let gold = 0, teal = 0;
    c.edges().forEach(e => { if (e.hasClass('ownedEdge')) gold++; else if (e.hasClass('ownedEnable')) teal++; });
    return { gold, teal };
  });
  ok('owned→owned edges are gold', ownedEdges.gold > 0, JSON.stringify(ownedEdges));
  ok('owned→enabled edges are teal', ownedEdges.teal > 0, JSON.stringify(ownedEdges));
  ok('an owned item marks its codex', await page.$eval('#panel', el => el.classList.contains('owned')));

  // a skill hub offers the next level's unlock
  await page.fill('#search', 'Artisan');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  ok('skill hub shows the next unlock', await page.$eval('#panelBody', el =>
    !!el.querySelector('.p-section.next-unlock .nu-lv')));

  // restore the ledger — later sections assume only the panel section's
  // original Furnace + Campfire are owned (the edits section opens Iron Bar
  // and expects its tick to start empty)
  for (const item of ['Iron Ore', 'Iron Bar']) {
    await page.fill('#search', item);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await page.click('#btnOwn');
    await page.waitForTimeout(300);
  }
  ok('ledger restored after the owned checks', await page.evaluate(() =>
    JSON.parse(localStorage.getItem('dw.owned') || '[]').length === 2));

  await page.fill('#search', 'Iron Bar');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const fac = await page.$('.recipe-facility.fac-link');
  if (fac) {
    await fac.click();
    await page.waitForTimeout(600);
    ok('facility link navigates', (await page.$eval('#panelTitle', el => el.textContent)) !== 'Iron Bar');
  } else ok('facility link present', false);

  // recipe-unlock ledger (P3-6): blueprint items teach their recipes when obtained
  await page.fill('#search', 'PLAN: Wooden Barrel');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const unlockTxt = await page.$eval('#panelBody', el => {
    const sec = [...el.querySelectorAll('.p-section')]
      .find(s => s.querySelector('.p-label')?.textContent.includes('Unlocks when obtained'));
    return sec ? sec.innerText : '';
  });
  ok('blueprint item shows what it unlocks', unlockTxt.includes('Wooden Barrel'), unlockTxt.split('\n').slice(0, 3).join(' | '));
  ok('unlock section explains the mechanic', unlockTxt.includes('automatically'));
  await page.fill('#search', 'Commemorative Coin');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  ok('vestige-like item unlocks its recipe', await page.$eval('#panelBody', el =>
    [...el.querySelectorAll('.used-row')].some(r => r.textContent.includes('Amulet of Glory'))));
  await page.fill('#search', 'Wooden Barrel');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  ok('recipe card names the unlock item', await page.$eval('#panelBody', el =>
    [...el.querySelectorAll('.recipe-unlock')].some(c => c.textContent.includes('PLAN: Wooden Barrel'))));
}

/* ── edits (in-app data editing, P6-1) ─────────────────────────────────── */
async function secEdits() {
  console.log('edits:');
  await clearStorage(['dw.edits']);
  await boot();

  // open a node and flip the codex into its edit form
  await page.fill('#search', 'Iron Bar');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);

  // the ✎ sits beside the title (not in the actions block) with the edit tooltip
  ok('edit ✎ sits beside the panel title', await page.$eval('#panelTitle', el =>
    !!el.parentElement.querySelector('#btnEditData')));
  ok('edit ✎ is icon-only with the edit tooltip', await page.$eval('#btnEditData', el =>
    el.textContent.trim() === '✎' && /saved in this browser/.test(el.title)));
  ok('owned tick sits beside the title, grouped with ✎', await page.$eval('#btnEditData', el =>
    el.nextElementSibling && el.nextElementSibling.id === 'btnOwn'));
  ok('owned tick is icon-only', await page.$eval('#btnOwn', el => el.textContent.trim() === '☐'));
  // an owned tick is a property change, not a graph change: no layout, no move
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 30000 }).catch(() => {});
  const positionsBeforeOwn = await page.evaluate(() => window.__cy.nodes().map(n => {
    const p = n.position(); return n.id() + ':' + Math.round(p.x) + ',' + Math.round(p.y);
  }).join('|'));
  await page.click('#btnOwn');
  await page.waitForTimeout(600);
  ok('marking owned does not recompute the layout', await page.evaluate((before) => {
    const now = window.__cy.nodes().map(n => {
      const p = n.position(); return n.id() + ':' + Math.round(p.x) + ',' + Math.round(p.y);
    }).join('|');
    return now === before && !document.getElementById('layoutInd').classList.contains('on');
  }, positionsBeforeOwn));
  ok('owned tick flips to ☑ in the header', await page.$eval('#btnOwn', el => el.textContent.trim() === '☑'));
  ok('owned tick writes the ledger', await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('dw.owned') || '[]')).includes('Iron Bar')));
  await page.click('#btnOwn'); // unmark again — later sections expect a clean ledger
  await page.waitForTimeout(300);
  ok('owned tick unmarks', await page.$eval('#btnOwn', el => el.textContent.trim() === '☐'));

  // the read view lists custom links but does not edit them (P6-3)
  ok('read view shows a Links section', await page.$eval('#panelBody', el =>
    [...el.querySelectorAll('.p-label')].some(l => l.textContent.startsWith('Links'))));
  ok('read view has no link add form', (await page.$('#linkAdd')) === null);

  ok('codex has an Edit data button', (await page.$('#btnEditData')) !== null);
  await page.click('#btnEditData');
  await page.waitForTimeout(200);
  ok('edit form opens', (await page.$('#peName')) !== null);
  ok('edit form carries the Links add form', (await page.$('#linkAdd')) !== null);
  ok('edit form starts with no remove buttons', (await page.$$('[data-unlink]')).length === 0);

  // custom relationships (P6-3): add a link from the edit form, see it on the map
  await page.selectOption('#linkRel', 'makes');
  await page.fill('#linkTarget', 'Ash Logs');
  await page.click('#linkAdd');
  await page.waitForTimeout(500);
  ok('link adds a custom edge', await page.evaluate(() =>
    window.__cy.getElementById('usr:Iron Bar→Ash Logs:makes').nonempty()));
  ok('link persisted in the browser', await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('dw.edits') || '{}').links || []).some(l => l.from === 'Iron Bar' && l.to === 'Ash Logs' && l.rel === 'makes')));
  ok('edit form survives the link add', (await page.$('#peName')) !== null);
  await page.click('[data-unlink]');
  await page.waitForTimeout(500);
  ok('link removal drops the edge', await page.evaluate(() =>
    window.__cy.getElementById('usr:Iron Bar→Ash Logs:makes').empty()));

  // change the name + description and save — a property edit, not a graph change:
  // the shown nodes and links are the same, so the layout must not rerun
  const original = await page.$eval('#peName', el => el.value);
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 30000 }).catch(() => {});
  const positionsBeforeEdit = await page.evaluate(() => window.__cy.nodes().map(n => {
    const p = n.position(); return n.id() + ':' + Math.round(p.x) + ',' + Math.round(p.y);
  }).join('|'));
  await page.fill('#peName', 'Iron Bar ✎');
  await page.fill('#peDesc', 'Edited by the test suite.');
  await page.click('#peSave');
  await page.waitForTimeout(600);
  ok('saving a property edit does not recompute the layout', await page.evaluate((before) => {
    const now = window.__cy.nodes().map(n => {
      const p = n.position(); return n.id() + ':' + Math.round(p.x) + ',' + Math.round(p.y);
    }).join('|');
    return now === before && !document.getElementById('layoutInd').classList.contains('on');
  }, positionsBeforeEdit));
  ok('panel title shows the edited name', (await page.$eval('#panelTitle', el => el.textContent)) === 'Iron Bar ✎');
  ok('graph label follows the edit', await page.evaluate(() =>
    window.__cy.getElementById('Iron Bar').data('label') === 'Iron Bar ✎'));
  ok('edit persisted in the browser', await page.evaluate(() =>
    JSON.parse(localStorage.getItem('dw.edits') || '{}').nodes?.['Iron Bar']?.name === 'Iron Bar ✎'));

  // the edits window lists the difference between this browser and the bundle
  await page.click('#settingsBtn');
  await page.waitForTimeout(250);
  ok('settings entry shows the edit count', (await page.$eval('#editsCount', el => el.textContent)).trim() === '1');
  await page.click('#editsBtn');
  await page.waitForTimeout(250);
  ok('edits window opens', await page.$eval('#editsModal', el => !el.hidden));
  ok('edits window offers the upload form + the filename', await page.$eval('#editsModal .edits-guide', el =>
    /Export edits/.test(el.textContent) && /dragonwilds-edits\.json/.test(el.textContent)) &&
    await page.$eval('#editsModal .edits-guide a[href*="issues/new?template=data-fix.yml"]', el =>
      el.target === '_blank' && /Upload your file/.test(el.textContent)));
  ok('edits window lists the changed node', await page.$eval('#editsList', el => el.innerText.includes('Iron Bar ✎')));
  ok('edits window shows a field diff', await page.$eval('#editsList', (el, orig) =>
    [...el.querySelectorAll('.edit-diff')].some(d => d.textContent.includes(orig) && d.textContent.includes('Iron Bar ✎')), original));
  ok('edits window offers a per-row revert', await page.$eval('.edits-node .ed-revert', el => !el.disabled));

  // export the edits overlay as a file (P6-4) — the input to scripts/apply-edits.mjs
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#editsExport'),
  ]);
  ok('export downloads the edits file', download.suggestedFilename() === 'dragonwilds-edits.json');
  const dlJson = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  ok('export file carries the edit + format', dlJson.format === 'dragonwilds-edits' && dlJson.nodes['Iron Bar']?.name === 'Iron Bar ✎');

  // the walkthrough is reachable from the window the export happens in, and its
  // step 4 hands the errand straight back to the export buttons
  await page.click('#editsGuideBtn');
  await page.waitForTimeout(250);
  ok('the edits window opens the walkthrough', await page.evaluate(() =>
    !document.getElementById('dataGuideModal').hidden && document.getElementById('editsModal').hidden));
  await page.click('#guideOpenEdits');
  await page.waitForTimeout(250);
  ok('the walkthrough hands you back to the edits window', await page.evaluate(() =>
    document.getElementById('dataGuideModal').hidden && !document.getElementById('editsModal').hidden));

  await page.click('#editsClose');
  await page.waitForTimeout(200);

  // an edit the shipped dataset has caught up with is flagged + announced
  await clearStorage(['dw.edits']); // navigates, so the origin is available
  await page.evaluate(() => localStorage.setItem('dw.edits', JSON.stringify({ nodes: { 'Iron Bar': { name: 'Iron Bar' } } })));
  await boot();
  ok('merged edit is announced', (await page.$eval('#toast', el => el.textContent)).includes('added to the dataset'),
    await page.evaluate(() => `local edits: ${Object.keys(JSON.parse(localStorage.getItem('dw.edits') || '{}').nodes || {}).join(', ') || 'none'}`));

  // the same boot offers to drop the now-duplicate edit (P6-7) — answer it so
  // the rest of this section has a free window
  await page.waitForFunction(() => !document.getElementById('cleanupModal').hidden, null, { timeout: 5000 }).catch(() => {});
  ok('the merged edit is offered for cleanup', await page.$eval('#cleanupModal', el => !el.hidden));
  ok('cleanup offers remove or keep', await page.$eval('#cleanupYes', el => /Remove 1 edit/.test(el.textContent)) &&
    await page.$eval('#cleanupNo', el => /Keep/.test(el.textContent)));
  await page.click('#cleanupNo');
  await page.waitForTimeout(250);
  ok('keeping the edit closes the dialog', await page.$eval('#cleanupModal', el => el.hidden));

  await page.click('#settingsBtn');
  await page.waitForTimeout(250);
  await page.click('#editsBtn');
  await page.waitForTimeout(250);
  ok('merged edit is marked in the window', await page.$eval('#editsList', el => el.textContent.includes('in dataset')));
  ok('merged edit shows no field diff', (await page.$$('.edits-node .edit-diff')).length === 0);

  // Clear all removes the overlay and reloads from the bundle
  await page.click('#editsClear');
  await page.waitForFunction(() => !localStorage.getItem('dw.edits'), null, { timeout: 20000 });
  await boot();
  ok('clear-all wipes the overlay', await page.evaluate(() => localStorage.getItem('dw.edits') === null));
  ok('clear-all restores the bundled name', await page.evaluate(() =>
    window.__cy.getElementById('Iron Bar').data('label') === 'Iron Bar'));

  // Reset to bundled from the edit form also drops the entry
  await page.fill('#search', 'Iron Bar');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  await page.click('#btnEditData');
  await page.waitForTimeout(200);
  await page.fill('#peName', 'Iron Bar ✎✎');
  await page.click('#peSave');
  await page.waitForTimeout(400);
  await page.click('#btnEditData');
  await page.waitForTimeout(200);
  await page.click('#peReset');
  await page.waitForFunction(() => !localStorage.getItem('dw.edits'), null, { timeout: 20000 });
  await boot();
  ok('reset-to-bundled drops the edit', await page.evaluate(() => localStorage.getItem('dw.edits') === null));

  // whole-node edits (P6-2): add an item from the edits window
  await page.click('#settingsBtn');
  await page.waitForTimeout(250);
  await page.click('#editsBtn');
  await page.waitForTimeout(250);
  await page.fill('#newNodeName', 'Test Widget');
  await page.selectOption('#newNodeKind', 'material');
  const addNav = page.waitForEvent('load', { timeout: 20000 });
  await page.click('#newNodeAdd');
  await addNav;
  await boot();
  ok('added node appears on the map', await page.evaluate(() => window.__cy.getElementById('Test Widget').nonempty()));
  ok('added node persisted', await page.evaluate(() => !!JSON.parse(localStorage.getItem('dw.edits') || '{}').added?.['Test Widget']));

  // hide a bundled node from its edit form
  await page.fill('#search', 'Ash Logs');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  await page.click('#btnEditData');
  await page.waitForTimeout(250);
  const hideNav = page.waitForEvent('load', { timeout: 20000 });
  await page.click('#peHide');
  await hideNav;
  await boot();
  ok('hidden node leaves the map', await page.evaluate(() => window.__cy.getElementById('Ash Logs').empty()));
  ok('hidden node persisted', await page.evaluate(() => (JSON.parse(localStorage.getItem('dw.edits') || '{}').removed || []).includes('Ash Logs')));

  /* ── post-update cleanup (P6-7) ─────────────────────────────────────
     A saved edit can go stale once the dataset moves: it may now ship the same
     value (a duplicate), or it may have changed that row underneath the edit
     (a stale override). Both are offered on boot, duplicates first. */
  // NB: boot after clearing and before seeding — the app adopts a baseline for
  // any edit saved without one, so a still-booting page would write over the seed
  await clearStorage(['dw.edits', 'dw.cleanup']);
  await boot();
  await page.evaluate(() => localStorage.setItem('dw.edits', JSON.stringify({
    nodes: { 'Iron Bar': { name: 'Iron Bar', itemType: 'Processed Material' } },
  })));
  await boot();
  await page.waitForFunction(() => !document.getElementById('cleanupModal').hidden, null, { timeout: 5000 }).catch(() => {});
  ok('cleanup asks about an edit the dataset now ships', await page.$eval('#cleanupModal', el => !el.hidden));
  ok('cleanup names the duplicate and the item', await page.$eval('#cleanupModal', el =>
    /in the dataset now/i.test(el.textContent) && /Iron Bar/.test(el.textContent) && /duplicate/i.test(el.textContent)));
  await page.keyboard.press('Escape'); // Esc dismisses it, like the help + edits windows
  await page.waitForTimeout(250);
  ok('Escape closes the cleanup dialog', await page.$eval('#cleanupModal', el => el.hidden));
  ok('dismissing leaves the overlay alone', await page.evaluate(() =>
    !!JSON.parse(localStorage.getItem('dw.edits') || '{}').nodes?.['Iron Bar']));
  ok('the cleanup answer is recorded', await page.evaluate(() =>
    typeof JSON.parse(localStorage.getItem('dw.cleanup') || '{}').at === 'string'));
  await boot();
  ok('the cleanup question is not asked twice for one dataset', await page.$eval('#cleanupModal', el => el.hidden));

  // removing a duplicate writes the overlay away entirely
  await clearStorage(['dw.edits', 'dw.cleanup']);
  await boot();
  await page.evaluate(() => localStorage.setItem('dw.edits', JSON.stringify({
    nodes: { 'Iron Bar': { itemType: 'Processed Material' } },
  })));
  await boot();
  await page.waitForFunction(() => !document.getElementById('cleanupModal').hidden, null, { timeout: 5000 }).catch(() => {});
  await page.click('#cleanupYes');
  await page.waitForFunction(() => !localStorage.getItem('dw.edits'), null, { timeout: 20000 });
  await boot();
  ok('removing a duplicate drops the local edit', await page.evaluate(() => localStorage.getItem('dw.edits') === null));

  // an edit overriding a row the dataset has changed is the second question,
  // and removing it puts the shipped value back
  await clearStorage(['dw.edits', 'dw.cleanup']);
  await boot();
  await page.evaluate(() => localStorage.setItem('dw.edits', JSON.stringify({
    nodes: { 'Iron Bar': { itemType: 'Bar' } },
    base: { 'Iron Bar': { itemType: 'Old Type' } },
  })));
  await boot();
  await page.waitForFunction(() => !document.getElementById('cleanupModal').hidden, null, { timeout: 5000 }).catch(() => {});
  ok('cleanup asks about an edit overriding an update', await page.$eval('#cleanupModal', el =>
    /override updated data/i.test(el.textContent) && /only edits what your browser has saved/.test(el.textContent)),
    await page.$eval('#cleanupModal', el => el.textContent.replace(/\s+/g, ' ').slice(0, 90)));
  await page.click('#cleanupYes');
  await page.waitForFunction(() => !localStorage.getItem('dw.edits'), null, { timeout: 20000 });
  await boot();
  ok('removing the override drops the local edit', await page.evaluate(() => localStorage.getItem('dw.edits') === null));
  await page.fill('#search', 'Iron Bar');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  ok('the shipped value shows after the cleanup', /Processed Material/.test(await page.$eval('#panelType', el => el.textContent)));
  await page.click('#panelClose');

  // both at once: the duplicate is question 1, the override question 2, and
  // only what the visitor agrees to is removed
  await clearStorage(['dw.edits', 'dw.cleanup']);
  await boot();
  await page.evaluate(() => localStorage.setItem('dw.edits', JSON.stringify({
    nodes: { 'Iron Bar': { name: 'Iron Bar' }, 'Ash Logs': { itemType: 'Logs' } },
    base: { 'Ash Logs': { itemType: 'Old Logs' } },
  })));
  await boot();
  await page.waitForFunction(() => !document.getElementById('cleanupModal').hidden, null, { timeout: 5000 }).catch(() => {});
  ok('the duplicate edit is question 1 of 2', await page.$eval('#cleanupModal', el =>
    /in the dataset now/i.test(el.textContent) && /Question 1 of 2/.test(el.textContent)));
  await page.click('#cleanupNo');
  await page.waitForTimeout(250);
  ok('the override is question 2 of 2', await page.$eval('#cleanupModal', el =>
    /override .*updated data/i.test(el.textContent) && /Question 2 of 2/.test(el.textContent) && /Ash Logs/.test(el.textContent)));
  await page.click('#cleanupYes');
  await page.waitForFunction(() => {
    const e = JSON.parse(localStorage.getItem('dw.edits') || '{}');
    return e.nodes && !e.nodes['Ash Logs'] && !!e.nodes['Iron Bar'];
  }, null, { timeout: 20000 });
  await boot();
  ok('only the edit the visitor agreed to drop was removed', await page.evaluate(() => {
    const e = JSON.parse(localStorage.getItem('dw.edits') || '{}');
    return !!e.nodes?.['Iron Bar'] && !e.nodes?.['Ash Logs'];
  }));

  // leave the section clean for the sections that follow
  await clearStorage(['dw.edits', 'dw.cleanup']);
  await boot();
  ok('node edits cleared at the end', await page.evaluate(() => localStorage.getItem('dw.edits') === null));
}

/* ── undo ──────────────────────────────────────────────────────────────── */
async function secUndo() {
  console.log('undo:');
  await clearStorage(['dw.autoRelayout']);
  await boot();

  await openSettings();
  await page.waitForTimeout(200);
  // native popover (top layer) or legacy hidden-attr fallback — both must read "open"
  ok('⚙ opens the settings panel', await page.$eval('#settingsPanel',
    el => el.matches(':popover-open') || !el.hidden));
  ok('algorithm select lives in the panel', await page.$eval('#settingsPanel', el => !!el.querySelector('#layoutSelect')));
  ok('density row lives in the panel', await page.$eval('#settingsPanel', el => !!el.querySelector('#densWrap')));
  await page.mouse.click(400, 500); // real pointer click outside — light dismiss closes it
  await page.waitForTimeout(200);
  ok('outside click closes it', await page.$eval('#settingsPanel',
    el => !el.matches(':popover-open'))); // UA hides popovers via display:none, not [hidden]

  // re-layout OFF → toast with Undo → Undo restores ON
  await openSettings();
  await page.evaluate(() => { document.getElementById('autoRelayout').click(); });
  await page.waitForTimeout(250);
  ok('re-layout-off toast shown', await page.$eval('#toast', el => el.classList.contains('show')));
  ok('toast has an Undo button', await page.$eval('#toast', el => !!el.querySelector('.toast-undo')));
  await page.evaluate(() => document.querySelector('#toast .toast-undo').click());
  await page.waitForTimeout(250);
  ok('Undo restores re-layout on', await page.$eval('#autoRelayout', el => el.checked));
  ok('persisted back to on', await page.evaluate(() => localStorage.getItem('dw.autoRelayout') !== '0'));
  await closeSettings();

  // possessions ON → toast with Undo → Undo drops the focus
  await page.evaluate(() => localStorage.removeItem('dw.owned'));
  await boot();
  await page.fill('#search', 'Furnace');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await page.click('#btnOwn');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('.lg-check') && r.textContent.includes('Possessions')).click();
  });
  await page.waitForTimeout(500);
  ok('possessions toast gains Undo', await page.$eval('#toast', el => !!el.querySelector('.toast-undo')));
  await page.evaluate(() => document.querySelector('#toast .toast-undo').click());
  await page.waitForTimeout(500);
  const undone = await page.evaluate(() => {
    const c = window.__cy;
    return { locked: c.nodes('.locked:visible').length, on: document.getElementById('possessionsChip').classList.contains('on') };
  });
  ok('Undo drops possessions focus', undone.locked === 0 && !undone.on, JSON.stringify(undone));
}

/* ── layouts ───────────────────────────────────────────────────────────── */
async function secLayouts() {
  console.log('layouts:');
  await clearStorage(['dw.customLayouts']);
  await boot();

  // ⏱ last-layout readout: header shows duration + node count of the last layout
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 60000, polling: 250 });
  await page.waitForTimeout(300);
  ok('last-layout readout appears after boot layout', await page.evaluate(() => {
    const el = document.getElementById('lastLayout');
    return !!el && /last layout: [\d.]+s · [\d,]+ nodes/.test(el.textContent);
  }), await page.$eval('#lastLayout', el => el.textContent).catch(() => '(absent)'));
  const lastLayoutText1 = await page.$eval('#lastLayout', el => el.textContent).catch(() => '');

  await openSettings();
  ok('arrangement status line shows', /arrangement:/.test(await page.$eval('#snapshotNote', el => el.textContent)),
    await page.$eval('#snapshotNote', el => el.textContent));

  // 💾 Save view → reload (instant boot from it) → ✕ Clear
  await page.evaluate(() => document.getElementById('densSave').click());
  await page.waitForTimeout(700);
  ok('💾 Save stores a custom snapshot', await page.evaluate(() =>
    !!JSON.parse(localStorage.getItem('dw.customLayouts') || '{}')['elk-layered-wide@100']));
  ok('status line shows your saved view', /your saved view/.test(await page.$eval('#snapshotNote', el => el.textContent)));
  await boot();
  ok('saved view survives reload', /your saved view/.test(await page.$eval('#snapshotNote', el => el.textContent)));
  await page.evaluate(() => document.getElementById('densClear').click());
  await page.waitForTimeout(1800);
  ok('✕ Clear removes it', await page.evaluate(() =>
    !JSON.parse(localStorage.getItem('dw.customLayouts') || '{}')['elk-layered-wide@100']));
  ok('status back to bundled snapshot', /bundled snapshot/.test(await page.$eval('#snapshotNote', el => el.textContent)));

  // graph-change reflow must RECOMPUTE — the old bug re-applied the static
  // snapshot on every legend toggle, so nothing ever moved
  const furnBefore = await page.evaluate(() => {
    const p = window.__cy.getElementById('Furnace').position(); return { x: p.x, y: p.y };
  });
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food').click();
  });
  let reflowed = true;
  await page.waitForFunction(prev => {
    const p = window.__cy.getElementById('Furnace').position();
    return Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y) > 5;
  }, furnBefore, { timeout: 25000, polling: 400 }).catch(() => { reflowed = false; });
  ok('legend toggle recomputes layout', reflowed,
    reflowed ? 'Furnace moved' : `Furnace stayed at ${JSON.stringify(furnBefore)}`);
  await page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')]
      .find(r => r.querySelector('span:last-child')?.textContent === 'Food').click();
  });
  await page.waitForTimeout(4000); // settle the restore recompute
  ok('last-layout readout refreshes after a recompute', await page.evaluate(t1 => {
    const el = document.getElementById('lastLayout');
    return !!el && el.textContent !== t1;
  }, lastLayoutText1), await page.$eval('#lastLayout', el => el.textContent).catch(() => '(absent)'));

  // ⏱ P21/P22: highlight buttons GROW the visible tree — after an isolation (only
  // the subtree visible), Requires must REVEAL the hidden ingredients (the
  // old code only highlighted, so hidden nodes changed nothing on screen)
  // pin the walk to outputs-only here: the default 'needs' walk already ships
  // the complete upstream closure, so Requires would have nothing left to grow.
  await page.evaluate(() => { localStorage.setItem('dw.isoDir', 'down'); window.selectNode('Bread'); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.isolateTree('Bread', 1); });
  await page.waitForTimeout(2500); // isolation reflow settles
  const isoShown = await page.evaluate(() => window.__cy.nodes(':visible').length);
  await page.evaluate(() => { window.selectNode('Bread'); document.getElementById('btnRequires').click(); });
  await page.waitForTimeout(600);
  const afterRequires = await page.evaluate(() => window.__cy.nodes(':visible').length);
  ok('requires reveals hidden nodes (grows the isolated tree)', afterRequires > isoShown,
    `isolation ${isoShown} -> requires ${afterRequires} nodes`);
  await page.evaluate(() => { document.getElementById('btnRequires').click(); });
  await page.waitForTimeout(600);
  const afterRequires2 = await page.evaluate(() => window.__cy.nodes(':visible').length);
  ok('second requires click expands one more level (cumulative)', afterRequires2 > afterRequires,
    `${afterRequires} -> ${afterRequires2} nodes`);
  // ⏱ P23: step back after growth should shrink the visible highlight by one level
  await page.evaluate(() => { document.getElementById('btnStepBack').click(); });
  await page.waitForTimeout(600);
  const afterStepBack = await page.evaluate(() => window.__cy.nodes(':visible').length);
  ok('step back shrinks the isolated+highlighted tree by one level', afterStepBack < afterRequires2,
    `depth ${afterRequires2} -> ${afterStepBack} visible nodes`);
  // cleanup: Esc clears highlight + isolation; re-show everything for the dagre section
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.showEverything());
  await page.waitForTimeout(6500); // settle the restore reflow
  // dagre bounds are asserted on the FULL map: the bundled/curated dagre
  // snapshot and a fresh live dagre agree there (h > w, deterministic), while
  // an isolated subtree fans out wide and low — h > w simply doesn't hold for
  // 89 nodes in few layers, and racing reflows made the old assertion flaky
  await closeSettings(); // Esc must not hit the open panel
  await page.keyboard.press('Escape'); // clear isolation
  await page.waitForTimeout(6500); // let the isolation-exit reflow settle

  await openSettings();
  // animate OFF: jump straight to final positions — animated layouts can
  // still be mid-flight when we measure on a loaded machine
  await page.evaluate(() => { document.getElementById('animToggle').checked = false; document.getElementById('animToggle').onchange(); });

  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    const sel = document.getElementById('layoutSelect');
    sel.value = 'dagre';
    sel.dispatchEvent(new Event('change'));
  });
  // wait for the Arranging pill to turn OFF — a fixed 3s raced the worker on
  // slower hosts and measured the previous arrangement's bounds
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 45000, polling: 250 }).catch(() => {});
  await page.waitForTimeout(400);
  const dagre = await page.evaluate(() => {
    const bb = window.__cy.nodes(':visible').boundingBox({});
    return { w: Math.round(bb.w), h: Math.round(bb.h), n: window.__cy.nodes(':visible').length, algo: document.getElementById('layoutMeta').textContent };
  });
  ok('dagre TB applied (layered bounds)', dagre.h > dagre.w && dagre.w > 0, `w=${dagre.w} h=${dagre.h} n=${dagre.n}`);
  ok('readout shows dagre', /dagre/.test(dagre.algo));
  await page.screenshot({ path: 'cache/shots-ui/layout-dagre.png' });

  await page.evaluate(() => { document.getElementById('animToggle').checked = true; document.getElementById('animToggle').onchange(); }); // restore

  // saved positions toggle re-runs without a full physics pass
  await page.evaluate(() => { document.getElementById('savedToggle').checked = false; document.getElementById('savedToggle').onchange(); });
  await page.waitForTimeout(2500);
  ok('savedToggle off recomputes live', await page.evaluate(() => window.__cy.nodes(':visible').length > 0));
  await page.evaluate(() => { document.getElementById('savedToggle').checked = true; document.getElementById('savedToggle').onchange(); });
  await page.waitForTimeout(2500);

  // density ✕ clears a (non-existent) snapshot harmlessly and re-runs
  await page.evaluate(() => { document.getElementById('densClear').click(); });
  await page.waitForTimeout(2500);
  ok('density ✕ re-runs layout', await page.evaluate(() => window.__cy.nodes(':visible').length > 0));
  await closeSettings();

  // explicit layout selection on an ISOLATED view must arrange only the visible
  // nodes AND bypass saved snapshots: a bundled/curated full-map snapshot holds
  // every node where the whole map put it (the subtree never re-tightens) and
  // drags the hidden majority along too. Selecting a preset that ships a bundled
  // snapshot (elk-layered) while isolated must therefore recompute live on the
  // visible subtree. A clean boot keeps the long runs above from racing this
  // one, and saved positions stays ON — that is the whole point of the bypass.
  await clearStorage(['dw.customLayouts']);
  // boot from the instant (snapshot) default — a slow preset left over from the
  // checks above would block the single-threaded worker and stall this block
  await page.evaluate(() => localStorage.setItem('dw.layout', 'elk-layered-wide'));
  await boot();
  await page.evaluate(() => window.isolateTree('Bread', 1));
  await page.waitForTimeout(1500);
  const isoVisible = await page.evaluate(() => window.__cy.nodes(':visible').length);
  // settle the isolation reflow (already live on the visible subtree — graph-
  // change reflows pass skipSaved)
  await page.waitForFunction(v => {
    const m = /last layout: [\d.]+s · ([\d,]+) nodes/.exec(document.getElementById('lastLayout')?.textContent || '');
    return m && Number(m[1].replace(/,/g, '')) === v;
  }, isoVisible, { timeout: 45000, polling: 250 }).catch(() => {});
  const hiddenBefore = await page.evaluate(() => {
    const hidden = window.__cy.nodes('.hidden');
    const n = hidden.filter(x => Math.abs(x.position('x')) + Math.abs(x.position('y')) > 2)[0] || hidden[0];
    return n ? { id: n.id(), x: n.position('x'), y: n.position('y') } : null;
  });
  await openSettings();
  ok('isolated view keeps saved positions ON', await page.$eval('#savedToggle', el => el.checked));
  await closeSettings();
  // clear any prior toast so we can prove this selection emits none: a valid
  // small isolated arrangement used to be rejected by the flat >400px snapshot
  // sanity floor, so its worker result was discarded and the fallback main run
  // fired "Worker layout returned a degenerate result" then "made no changes".
  await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('show'); t.dataset.msg = ''; });
  await page.evaluate(() => {
    const sel = document.getElementById('layoutSelect');
    sel.value = 'elk-layered'; // ships a bundled snapshot in layouts/manifest.js
    sel.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 45000, polling: 250 }).catch(() => {});
  await page.waitForTimeout(400);
  const isoToast = await page.evaluate(() => document.getElementById('toast')?.dataset.msg || '');
  ok('isolated explicit selection arranges without spurious toasts',
    !/degenerate|made no changes/.test(isoToast), `toast="${isoToast}"`);
  const isoRaw = await page.evaluate(() => document.getElementById('lastLayout')?.textContent || '(absent)');
  const isoArranged = await page.evaluate(() => {
    const m = /last layout: [\d.]+s · ([\d,]+) nodes/.exec(document.getElementById('lastLayout')?.textContent || '');
    return m ? Number(m[1].replace(/,/g, '')) : -1;
  });
  ok('isolated explicit selection arranges only the visible nodes', isoArranged === isoVisible && isoVisible > 1 && isoVisible < 200,
    `arranged=${isoArranged} visible=${isoVisible} raw="${isoRaw}"`);
  await openSettings();
  const isoNote = await page.$eval('#snapshotNote', el => el.textContent);
  await closeSettings();
  ok('isolated explicit selection bypasses the saved snapshot', /isolated view/.test(isoNote), isoNote);
  const hiddenAfter = hiddenBefore && await page.evaluate(id => {
    const p = window.__cy.getElementById(id).position();
    return { x: p.x, y: p.y };
  }, hiddenBefore.id);
  ok('isolated explicit selection leaves hidden nodes in place',
    !!hiddenBefore && hiddenAfter.x === hiddenBefore.x && hiddenAfter.y === hiddenBefore.y,
    hiddenBefore ? `${hiddenBefore.id}: (${hiddenBefore.x},${hiddenBefore.y}) -> (${hiddenAfter.x},${hiddenAfter.y})` : 'no hidden node');
  await page.keyboard.press('Escape'); // clear isolation (panel is closed)
  await page.evaluate(() => window.showEverything());
  await page.waitForTimeout(3000);

  // explicit selection must RUN even with "re-layout on graph change" OFF — an
  // inverted runLayout gate once silently dropped every request when it was off.
  // Boot the instant default again, turn the option OFF, then ISOLATE (no reflow
  // fires), so the recorded arrangement is still the full-map one; selecting a
  // layout must then re-record with the isolated subtree's node count.
  await clearStorage(['dw.customLayouts']);
  await page.evaluate(() => localStorage.setItem('dw.layout', 'elk-layered-wide'));
  await boot();
  await openSettings();
  await page.evaluate(() => { const t = document.getElementById('autoRelayout'); t.checked = false; t.onchange(); });
  await closeSettings();
  await page.waitForTimeout(300);
  const countFromReadout = () => {
    const m = /last layout: [\d.]+s · ([\d,]+) nodes/.exec(document.getElementById('lastLayout')?.textContent || '');
    return m ? Number(m[1].replace(/,/g, '')) : -1;
  };
  const beforeOff = await page.evaluate(countFromReadout);
  // automatic reflows are what the option governs: toggling a kind off with it
  // OFF must leave the arrangement exactly where it was
  await page.evaluate(() => document.querySelector('.chip[data-cat="material"]').click());
  await page.waitForTimeout(1200);
  const afterFilter = await page.evaluate(countFromReadout);
  ok('a filter change does not reflow with auto-relayout OFF', afterFilter === beforeOff,
    `before=${beforeOff} after-filter=${afterFilter}`);
  await page.evaluate(() => document.querySelector('.chip[data-cat="material"]').click()); // back on
  await page.waitForTimeout(600);
  // …but the panel's own Isolate button is an explicit request, so it recomputes
  // either way — that is the TODO's "the graph does not recalculate" when using
  // the panel's buttons
  await page.evaluate(() => window.isolateTree('Bread', 1));
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 45000, polling: 250 }).catch(() => {});
  await page.waitForTimeout(600);
  const isoOffVisible = await page.evaluate(() => window.__cy.nodes(':visible').length);
  const afterIsolate = await page.evaluate(countFromReadout);
  ok('the panel\'s Isolate button re-arranges even with auto-relayout OFF',
    afterIsolate === isoOffVisible && afterIsolate !== beforeOff,
    `before=${beforeOff} after-isolation=${afterIsolate} visible=${isoOffVisible}`);
  await page.evaluate(() => {
    const sel = document.getElementById('layoutSelect');
    sel.value = 'grid'; // deterministic and instant
    sel.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => !document.getElementById('layoutInd')?.classList.contains('on'), null, { timeout: 45000, polling: 250 }).catch(() => {});
  await page.waitForTimeout(400);
  const afterSelect = await page.evaluate(countFromReadout);
  ok('selecting a layout with auto-relayout OFF still records a completion',
    afterSelect === isoOffVisible && isoOffVisible > 1 && afterSelect !== beforeOff,
    `selected=${afterSelect} visible=${isoOffVisible} before=${beforeOff}`);

  // back to a clean state: default preset, auto-relayout ON
  await page.keyboard.press('Escape'); // clear isolation
  await page.evaluate(() => window.showEverything());
  await page.waitForTimeout(2000);
  await openSettings();
  await page.evaluate(() => {
    const sel = document.getElementById('layoutSelect');
    sel.value = 'elk-layered-wide';
    sel.dispatchEvent(new Event('change'));
    const t = document.getElementById('autoRelayout');
    t.checked = true; t.onchange();
  });
  await page.waitForTimeout(3000);
  await closeSettings();
}

/* ── tours ─────────────────────────────────────────────────────────────── */
async function secTours() {
  console.log('tours:');
  await boot();

  await page.click('#helpBtn');
  await page.waitForTimeout(200);
  ok('help window lists the guided tours', (await page.$$('.h-tour')).length === 4);

  await page.click('.h-tour.gold');
  await page.waitForSelector('.driver-popover', { timeout: 10000 });
  ok('main tour starts from the help window',
    (await page.$eval('.driver-popover-title', el => el.textContent)).includes('Welcome'));

  const next = async () => { await page.click('.driver-popover-next-btn'); await page.waitForTimeout(450); };
  await next(); await next(); // → the map step, whose action opens Iron Bar
  await page.waitForTimeout(500);
  ok('tour actions drive the app (codex opens)',
    (await page.$eval('#panelTitle', el => el.textContent)) === 'Iron Bar');

  await next(); await next(); // → isolate step
  await page.waitForTimeout(900);
  const iso = await page.evaluate(() => ({ shown: window.__cy.nodes(':visible').length, total: window.__cy.nodes().length }));
  ok('isolate step collapses to the subtree', iso.shown < 200 && iso.shown > 10, `${iso.shown}/${iso.total}`);

  let guard = 0;
  while (await page.$('.driver-popover') && guard++ < 14) await next();
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => ({
    shown: window.__cy.nodes(':visible').length,
    total: window.__cy.nodes().length,
    search: document.getElementById('search').value,
    gone: !document.querySelector('.driver-popover'),
  }));
  ok('closing the tour restores the full view', after.shown === after.total && after.search === '' && after.gone);

  await page.evaluate(() => window.DW_TOURS.start('robes'));
  await page.waitForSelector('.driver-popover', { timeout: 10000 });
  await next(); // types "mage robes"
  ok('robes tour types the search',
    (await page.$eval('#search', el => el.value)) === 'mage robes'
    && await page.$eval('#suggestions', el => el.classList.contains('open')));
  await next(); // opens the codex
  await page.waitForTimeout(500);
  ok('robes tour opens the codex',
    (await page.$eval('#panelTitle', el => el.textContent)) === 'Dark Mage Robes');
  await page.click('.driver-popover-close-btn');
  await page.waitForTimeout(700);
  ok('mini-tour close cleans up', await page.evaluate(() =>
    document.getElementById('search').value === '' && window.__cy.nodes(':visible').length === window.__cy.nodes().length));

  await page.goto(`${BASE}/?tour=outputs`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__cy && document.getElementById('veil').classList.contains('hidden'), null, { timeout: 120000, polling: 500 });
  await page.waitForSelector('.driver-popover', { timeout: 15000 });
  ok('?tour= deep link auto-starts',
    (await page.$eval('.driver-popover-title', el => el.textContent)).includes('Ash Logs'));

  // Overlay-path guard: the dim-layer hole is the only SVG path the app draws, and
  // its rect is eased between two real element rects. Every mini-tour ends on a
  // popover-only step (driver's 0×0 dummy element), i.e. the transition that
  // shrinks the rect — exactly where an overshooting ease would go negative. Watch
  // every write while the remaining tours run.
  await watchSvgPaths();
  const drive = async () => {
    let n = 0;
    while (await page.$('.driver-popover-next-btn') && n++ < 14) await next();
    await page.waitForTimeout(600);
  };
  await drive(); // finish the deep-linked outputs tour
  for (const name of ['inputs', 'robes']) {
    await page.evaluate(n => window.DW_TOURS.start(n), name);
    await page.waitForSelector('.driver-popover', { timeout: 10000 });
    await drive();
  }
  const pw = await pathWrites();
  ok('tour overlay never writes an invalid SVG path',
    pw.bad.length === 0 && pw.writes > 20,
    `${pw.writes} path writes${pw.bad.length ? ` — invalid: ${pw.bad[0]}` : ''}`);
}

/* ── route (hash deep links) ───────────────────────────────────────────── */
async function secRoute() {
  console.log('route:');

  // #/<item> — a one-segment route selects that item
  await boot('#/ash_logs');
  const one = await page.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    hash: location.hash,
  }));
  ok('#/ash_logs selects the item', one.title === 'Ash Logs', one.title);
  ok('#/ash_logs keeps the fragment in the URL', one.hash === '#/ash_logs', one.hash);

  // #/<from>/<to> — a two-segment route draws the path between them
  await boot('#/ash_logs/iron_sword');
  const path = await page.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    highlighted: window.__cy.edges('.highlighted').length,
    bar: !document.getElementById('pathbar').classList.contains('hidden'),
  }));
  ok('#/ash_logs/iron_sword opens the target panel', path.title === 'Iron Sword', path.title);
  ok('#/ash_logs/iron_sword draws the gold trail', path.highlighted >= 2, `${path.highlighted} highlighted edges`);
  ok('#/ash_logs/iron_sword shows the path bar', path.bar);

  // selecting an item writes its slug back into the address bar
  await boot();
  await page.evaluate(() => window.selectNode('Iron Bar'));
  await page.waitForTimeout(400);
  ok('selecting an item writes its slug to the URL',
    (await page.evaluate(() => location.hash)) === '#/iron_bar');

  // editing the fragment navigates in place (no reload) — the hashchange path
  await boot();
  await page.evaluate(() => { location.hash = '#/ash_logs'; });
  await page.waitForFunction(
    () => document.getElementById('panelTitle').textContent === 'Ash Logs',
    null, { timeout: 10000, polling: 100 }).catch(() => {});
  ok('editing the URL fragment navigates in place',
    (await page.$eval('#panelTitle', el => el.textContent)) === 'Ash Logs');

  // a bogus slug is reported, not fatal
  await boot('#/not_a_real_item');
  const bogus = await page.waitForFunction(() => {
    const t = document.getElementById('toast');
    return /nothing matches/i.test(t.textContent) && t.classList.contains('show');
  }, null, { timeout: 10000, polling: 100 }).then(() => true).catch(() => false);
  ok('an unknown slug is reported, not fatal', bogus);

  // a route that arrives WHILE the graph is still booting must not be dropped:
  // the document is already loaded, so setting the fragment is a same-document
  // navigation whose hashchange fires before populate().
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => { window.location.hash = '#/iron_sword'; });
  const midBoot = await page.waitForFunction(
    () => document.getElementById('panelTitle').textContent === 'Iron Sword',
    null, { timeout: 60000, polling: 100 }).then(() => true).catch(() => false);
  ok('a route arriving mid-boot still selects its item', midBoot,
    await page.$eval('#panelTitle', el => el.textContent || '(none)'));
}

/* ── characters (per-character state, TODO #24) ─────────────────────────── */
async function secCharacters() {
  console.log('characters:');
  // every key a character owns, so a fresh run starts genuinely clean
  const CLEAR = ['dw.characters', 'dw.charPrompted', 'dw.layout', 'dw.owned',
    'dw.legendKinds', 'dw.showOrphans', 'dw.dens', 'dw.animate', 'dw.savedLayouts',
    'dw.worker', 'dw.autoRelayout', 'dw.showMatEdges', 'dw.showSkillEdges',
    'dw.showRegionEdges', 'dw.isoDepth', 'dw.isoDir', 'dw.highlight', 'dw.planMode',
    'dw.planUseOwned', 'dw.wpProgress', 'dw.force'];
  const waitBoot = async () => {
    await page.waitForFunction(() => window.__cy && window.__cy.nodes().length > 0, null, { timeout: 120000, polling: 500 });
    await page.waitForFunction(() => document.getElementById('veil').classList.contains('hidden'), null, { timeout: 60000, polling: 250 });
    await page.waitForTimeout(700);
  };
  // create/switch/delete reload the page — wait for the navigation itself,
  // not just the boot conditions (which the old document already satisfies)
  const reloadClick = async (sel) => {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }),
      page.click(sel),
    ]);
    await waitBoot();
  };
  // blur first: a real click on the header button right after editing the
  // focused skill input can be swallowed by the harness; a user's mousedown
  // would blur it, so mimic that rather than losing the click
  const openCharPanel = async () => {
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    await page.click('#charBtn');
    await page.waitForTimeout(250);
  };
  const activeName = () => page.evaluate(() => (window.DW_CHARACTERS.activeCharacter() || {}).name || null);

  // 1. existing saved data with no character → the migration prompt offers to attach it
  await clearStorage(CLEAR);
  await page.evaluate(() => {
    localStorage.setItem('dw.layout', 'grid');
    localStorage.setItem('dw.owned', JSON.stringify(['Iron Sword']));
  });
  await boot();
  const mig = await page.evaluate(() => ({
    open: !document.getElementById('charModal').hidden,
    adopt: !document.getElementById('charModalAdoptWrap').hidden,
  }));
  ok('existing data with no character asks to attach it', mig.open && mig.adopt, `open=${mig.open} adopt=${mig.adopt}`);
  await page.fill('#charModalName', 'Legacy');
  await reloadClick('#charModalCreate');
  const legacy = await page.evaluate(() => ({
    modal: !document.getElementById('charModal').hidden,
    active: (window.DW_CHARACTERS.activeCharacter() || {}).name,
    layoutValue: document.getElementById('layoutSelect').value,
    stored: localStorage.getItem('dw.layout'),
  }));
  ok('attaching keeps the saved data with the character',
    legacy.active === 'Legacy' && legacy.stored === 'grid' && legacy.layoutValue === 'grid',
    `${legacy.active} stored=${legacy.stored} layout=${legacy.layoutValue}`);
  ok('the prompt does not reappear once answered', legacy.modal === false);

  // 2. skipping is remembered, and the atlas still works without a character
  await clearStorage(CLEAR);
  await boot();
  ok('a fresh visitor is asked to name a character', await page.$eval('#charModal', el => !el.hidden));
  await page.evaluate(() => document.getElementById('charModalSkip').click());
  await page.waitForTimeout(200);
  const skipped = await page.evaluate(() => ({
    hidden: document.getElementById('charModal').hidden,
    prompted: localStorage.getItem('dw.charPrompted'),
    active: !!window.DW_CHARACTERS.activeCharacter(),
  }));
  ok('skipping hides the prompt and is remembered', skipped.hidden && skipped.prompted === '1' && !skipped.active);
  await boot();
  ok('the prompt is not asked twice', await page.$eval('#charModal', el => el.hidden));

  // 3. create a character; the header shows the name and the total level
  await clearStorage(CLEAR);
  await boot();
  await page.fill('#charModalName', 'Alice');
  await reloadClick('#charModalCreate');
  const alice = await page.evaluate(() => ({
    active: (window.DW_CHARACTERS.activeCharacter() || {}).name,
    total: window.DW_CHARACTERS.totalLevel(window.DW_CHARACTERS.activeCharacter().skills),
    btn: document.getElementById('charBtn').textContent,
  }));
  ok('creating a character makes it active', alice.active === 'Alice');
  ok('the header shows the name and the total level', /Alice/.test(alice.btn) && alice.total === 12, `${alice.btn} / total ${alice.total}`);
  // the character control is labelled for screen readers
  ok('the character control is labelled', (await page.$eval('#charBtn', el => el.getAttribute('aria-label'))) === 'Character');

  // 4. a skill hub tracks its own level; editing it updates the total
  await page.evaluate(() => window.selectNode('Artisan'));
  await page.waitForTimeout(500);
  ok('a skill hub panel offers a level input', (await page.$('#skillLevelInput')) !== null);
  await page.fill('#skillLevelInput', '20');
  await page.dispatchEvent('#skillLevelInput', 'change');
  await page.waitForTimeout(300);
  const lvl = await page.evaluate(() => ({
    total: window.DW_CHARACTERS.totalLevel(window.DW_CHARACTERS.activeCharacter().skills),
    btn: document.getElementById('charBtn').textContent,
    label: window.__cy.getElementById('Artisan').data('label'),
  }));
  ok('editing a level updates the total', lvl.total === 31, `total ${lvl.total}`);
  ok('the header total follows the edit', /31/.test(lvl.btn), lvl.btn);
  ok('the skill hub label shows the tracked level', lvl.label === 'Artisan · 20', lvl.label);

  // 5. per-character state: Alice keeps her grid + owned item; a new character is clean
  await page.evaluate(() => {
    localStorage.setItem('dw.layout', 'grid');
    localStorage.setItem('dw.owned', JSON.stringify(['Iron Sword']));
    localStorage.setItem('dw.force', '0'); // a per-character pref (P3-2)
  });
  await openCharPanel();
  await page.fill('#charNewName', 'Bob');
  await reloadClick('#charCreate');
  const bob = await page.evaluate(() => ({
    active: (window.DW_CHARACTERS.activeCharacter() || {}).name,
    layout: document.getElementById('layoutSelect').value,
    owned: JSON.parse(localStorage.getItem('dw.owned') || '[]'),
    force: localStorage.getItem('dw.force'),
  }));
  ok('a new character starts from a clean slate',
    bob.active === 'Bob' && bob.layout === 'elk-layered-wide' && bob.owned.length === 0 && bob.force === null,
    `${bob.active} layout=${bob.layout} owned=${bob.owned.length} force=${bob.force}`);

  // 6. switching back restores that character's own graph state
  await openCharPanel();
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }),
    page.click('.char-row:has-text("Alice")'),
  ]);
  await waitBoot();
  const back = await page.evaluate(() => ({
    active: (window.DW_CHARACTERS.activeCharacter() || {}).name,
    layoutValue: document.getElementById('layoutSelect').value,
    owned: JSON.parse(localStorage.getItem('dw.owned') || '[]'),
    force: localStorage.getItem('dw.force'),
    total: window.DW_CHARACTERS.totalLevel(window.DW_CHARACTERS.activeCharacter().skills),
  }));
  ok('switching restores the character\'s layout', back.active === 'Alice' && back.layoutValue === 'grid', `${back.active} layout=${back.layoutValue}`);
  ok('switching restores the character\'s owned items', back.owned.includes('Iron Sword'));
  ok('switching restores the character\'s force preference', back.force === '0', `force=${back.force}`);
  ok('switching restores the character\'s skill levels', back.total === 31, `total ${back.total}`);

  // 7. deleting the active character falls back to another
  await openCharPanel();
  await reloadClick('#charDelete');
  const afterDel = await page.evaluate(() => ({
    active: (window.DW_CHARACTERS.activeCharacter() || {}).name,
    count: window.DW_CHARACTERS.read().chars.length,
  }));
  ok('deleting the active character falls back', afterDel.active === 'Bob' && afterDel.count === 1, `${afterDel.active} (${afterDel.count} left)`);
  ok('the fallback character is the active one', (await activeName()) === 'Bob');
}

/* ── options (the graph view via query params) ──────────────────────────── */
async function secOptions() {
  console.log('options:');
  const KEYS = ['dw.layout', 'dw.force', 'dw.animate', 'dw.savedLayouts', 'dw.worker', 'dw.dens',
    'dw.autoRelayout', 'dw.legendKinds', 'dw.showOrphans', 'dw.showMatEdges',
    'dw.showSkillEdges', 'dw.showRegionEdges', 'dw.showUnlockEdges', 'dw.showQuestEdges',
    'dw.starterView', 'dw.isoDepth', 'dw.isoDir'];
  await boot();
  await clearStorage(KEYS);

  // every option can be set from the URL…
  await boot('', '?layout=grid&force=0&anim=0&saved=0&worker=0&dens=150&auto=0&orphans=1&links=0&skilllinks=1&regions=1&possessions=1&cats=food');
  const o = await page.evaluate(() => ({
    layout: document.getElementById('layoutSelect').value,
    force: document.getElementById('forceToggle').checked,
    anim: document.getElementById('animToggle').checked,
    saved: document.getElementById('savedToggle').checked,
    worker: document.getElementById('workerToggle').checked,
    auto: document.getElementById('autoRelayout').checked,
    dens: document.getElementById('densSlider').value,
    densLabel: document.getElementById('densVal').textContent,
    skillLinks: document.getElementById('edgeSkillChip').classList.contains('on'),
    weaponHidden: window.__cy.getElementById('Iron Sword').hasClass('hidden'),
    foodHidden: window.__cy.getElementById('Meat Stew').hasClass('hidden'),
  }));
  ok('?layout= picks the algorithm', o.layout === 'grid', o.layout);
  ok('?force/?anim/?saved/?worker set their toggles',
    o.force === false && o.anim === false && o.saved === false && o.worker === false);
  ok('?auto=0 turns re-layout-on-change off', o.auto === false);
  ok('?dens= moves the slider and its label', o.dens === '150' && o.densLabel === '150%', `${o.dens} / ${o.densLabel}`);
  ok('?cats=food shows food only', o.weaponHidden === true && o.foodHidden === false,
    `iron sword hidden=${o.weaponHidden}, meat stew hidden=${o.foodHidden}`);
  ok('?skilllinks=1 reveals the gold skill gates', o.skillLinks === true);

  // …and NONE of it is written to storage (that is the difference from the ⚙ panel)
  const stored = await page.evaluate(keys => {
    const out = {};
    for (const k of keys) out[k] = localStorage.getItem(k);
    return out;
  }, KEYS);
  const leaked = Object.entries(stored).filter(([, v]) => v !== null).map(([k]) => k);
  ok('URL options are never persisted', leaked.length === 0, leaked.join(', ') || 'nothing stored');

  // …and the URL is rewritten as a complete, shareable description of the view
  const q = await page.evaluate(() => [...new URLSearchParams(location.search).keys()]);
  ok('the URL carries every option', q.length >= 15 && q.includes('layout') && q.includes('cats') && q.includes('isodepth'),
    `${q.length} params`);

  // a change made by hand updates the URL live AND persists, as it always did
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.includes('Weapons'));
    row.click();
  });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({
    cats: new URLSearchParams(location.search).get('cats'),
    stored: localStorage.getItem('dw.legendKinds'),
  }));
  ok('a manual change updates the URL live', !!after.cats && after.cats.includes('weapon'), after.cats);
  ok('a manual change still persists as before', !!after.stored && after.stored.includes('weapon'), after.stored);

  // the force-directed toggle persists too (P3-2) — it was memory-only before,
  // so this is the check that would have caught the missing dw.force key
  await clearStorage(['dw.force', 'dw.layout']);
  await page.evaluate(() => {
    localStorage.setItem('dw.layout', 'cose-bilkent'); // a force layout ⇒ the toggle is live
    localStorage.setItem('dw.settingsOpen', '1');       // …and it lives in the ⚙ panel
  });
  await boot();
  ok('the force toggle is live on a force layout', await page.$eval('#forceToggle', el => el.disabled === false));
  await page.click('#forceToggle');
  await page.waitForTimeout(300);
  const fPref = await page.evaluate(() => ({
    stored: localStorage.getItem('dw.force'),
    url: new URLSearchParams(location.search).get('force'),
  }));
  ok('toggling force persists it', fPref.stored === '0', `stored=${fPref.stored}`);
  ok('toggling force keeps the URL current', fPref.url === '0', `force=${fPref.url}`);
  await boot();
  ok('force off survives a reload', await page.$eval('#forceToggle', el => el.checked === false));
  await clearStorage(['dw.force', 'dw.layout']);

  // ?iso= isolates an item on load, with ?isodir=/?isodepth= as its defaults
  await boot('', '?iso=iron_sword&isodepth=1&isodir=up');
  const iso = await page.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    shown: window.__cy.nodes(':visible').length,
    total: window.__cy.nodes().length,
    bc: !document.getElementById('breadcrumb').classList.contains('hidden'),
    iso: new URLSearchParams(location.search).get('iso'),
    dir: new URLSearchParams(location.search).get('isodir'),
    depth: new URLSearchParams(location.search).get('isodepth'),
  }));
  ok('?iso= isolates that item on load', iso.title === 'Iron Sword' && iso.shown > 1 && iso.shown < iso.total,
    `${iso.title}: ${iso.shown}/${iso.total} shown`);
  ok('the isolated view shows its breadcrumb', iso.bc === true);
  ok('an isolated view stays linkable', iso.iso === 'iron_sword' && iso.dir === 'up' && iso.depth === '1',
    `iso=${iso.iso} dir=${iso.dir} depth=${iso.depth}`);

  // a foreign param (?tour=) survives the rewrite
  await boot('', '?tour=outputs&layout=grid');
  const merged = await page.evaluate(() => location.search);
  const mergedQ = new URLSearchParams(merged);
  ok('foreign params such as ?tour= are preserved',
    mergedQ.get('tour') === 'outputs' && mergedQ.get('layout') === 'grid', merged.slice(0, 60));

  // a typo in a shared link is reported rather than silently ignored
  await boot('', '?layout=nonsense');
  const warned = await page.waitForFunction(
    () => /ignoring unknown url option/i.test(document.getElementById('toast').textContent),
    null, { timeout: 10000, polling: 100 }).then(() => true).catch(() => false);
  ok('an unusable option value is reported', warned);
}

/* ── quests & mounts (the wiki's Quests/Mount pages as a graph layer, P7) ── */
async function secQuests() {
  console.log('quests:');
  await boot();
  await clearStorage(['dw.legendKinds', 'dw.showQuestEdges', 'dw.showOrphans',
    'dw.showMatEdges', 'dw.showSkillEdges', 'dw.showRegionEdges']);
  await boot();
  // marking a story node re-runs the possessions pass, which can reflow the map
  const settle = async () => {
    await page.waitForTimeout(400);
    await page.waitForFunction(() => {
      const ind = document.getElementById('layoutInd');
      return !ind || !ind.classList.contains('on');
    }, null, { timeout: 60000, polling: 250 });
  };

  const layer = await page.evaluate(() => {
    const cy = window.__cy;
    const Q = window.DW_QUESTS;
    const quests = cy.nodes().filter(n => n.data('meta').kind === 'quest');
    const mounts = cy.nodes().filter(n => n.data('meta').kind === 'mount');
    const q = cy.getElementById('Dragon Slayer');
    const edge = id => cy.getElementById(id);
    const shown = id => edge(id).nonempty() && !edge(id).hasClass('hidden');
    return {
      total: Q.order.length,
      questNodes: quests.length,
      questVisible: q.nonempty() && !q.hasClass('hidden') && !q.hasClass('orphan'),
      mountNodes: mounts.length,
      mountVisible: mounts.filter(n => !n.hasClass('hidden') && !n.hasClass('orphan')).length,
      regionHub: edge('Brynmoor').nonempty() && !edge('Brynmoor').hasClass('hidden'),
      regionToQuest: shown('Brynmoor ✧ Dragon Slayer'),
      questToReward: shown("Dragon Slayer ✧ Anti-Dragon Shield"),
      questToMount: shown('The Wild Hunt ✧ Terrorbird'),
      openQuestEdges: cy.edges('.questEdge').filter(e => !e.hasClass('hidden')).length,
      stored: localStorage.getItem('dw.showQuestEdges'),
      legend: [...document.querySelectorAll('#legend .lg-row')].map(r => r.textContent),
    };
  });
  ok('every quest on the wiki page is a node', layer.questNodes === layer.total && layer.questNodes >= 35,
    `${layer.questNodes} of ${layer.total}`);
  ok('quest nodes are shown by default and are never dead ends', layer.questVisible === true);
  ok('the mount nodes added to the dataset are all in the graph', layer.mountNodes >= 20 && layer.mountVisible === layer.mountNodes,
    `${layer.mountVisible}/${layer.mountNodes} visible`);
  ok('a region → quest spoke comes off the region hub', layer.regionHub && layer.regionToQuest,
    `hub=${layer.regionHub} edge=${layer.regionToQuest}`);
  ok('a quest → reward spoke reaches the item', layer.questToReward);
  ok('a quest → mount spoke reaches the unlock', layer.questToMount);
  ok('the legend carries the Quests and Mounts kinds, both on',
    layer.legend.includes('onlyQuests') && layer.legend.includes('onlyMounts'));
  ok('the legend carries a Quest links row, on by default',
    layer.legend.includes('Quest links') && layer.openQuestEdges > 0);
  ok('a bare boot does not persist the quest-link pref', layer.stored === null, String(layer.stored));

  // the codex — "Where to start" is the quest's description, rewards jump
  await page.evaluate(() => window.selectNode('Dragon Slayer'));
  await page.waitForTimeout(300);
  const qPanel = await page.evaluate(() => ({
    type: document.getElementById('panelType').textContent,
    body: document.getElementById('panelBody').textContent,
    rewards: [...document.querySelectorAll('#panelBody .fi-jump')].map(e => e.dataset.goto),
    regionJump: [...document.querySelectorAll('#panelBody [data-goto]')].map(e => e.dataset.goto),
    ownHidden: document.getElementById('btnOwn').hidden,
    ownGlyph: document.getElementById('btnOwn').textContent.trim(),
    ownTitle: document.getElementById('btnOwn').title,
    ownLabel: document.getElementById('btnOwn').getAttribute('aria-label'),
  }));
  ok('the quest panel is typed as a quest, with its regions',
    /^Quest · Primary · Brynmoor \/ Ghornfell$/.test(qPanel.type), qPanel.type);
  ok('the quest panel shows the wiki\'s "Where to start" text',
    /Speak to the Wise Old Man in Bramblemead Village\./.test(qPanel.body));
  ok('every reward is a jumpable row',
    qPanel.rewards.includes('Anti-Dragon Shield') && qPanel.rewards.includes('Noxious Draconic Visage'),
    qPanel.rewards.join(', '));
  ok('the quest jumps back to its region', qPanel.regionJump.includes('Brynmoor') && qPanel.regionJump.includes('Ghornfell'));
  ok('a quest carries a tick that says done, not owned',
    qPanel.ownHidden === false && qPanel.ownGlyph === '☐' &&
    qPanel.ownTitle === 'Mark this quest as done' && qPanel.ownLabel === 'Mark done',
    `${qPanel.ownGlyph} ${qPanel.ownLabel} — ${qPanel.ownTitle}`);
  await page.click('#btnOwn');
  await settle();
  const questDone = await page.evaluate(() => ({
    stored: JSON.parse(localStorage.getItem('dw.owned') || '[]').includes('Dragon Slayer'),
    glyph: document.getElementById('btnOwn').textContent.trim(),
    label: document.getElementById('btnOwn').getAttribute('aria-label'),
    title: document.getElementById('btnOwn').title,
  }));
  ok('clicking the quest tick marks it done',
    questDone.stored && questDone.glyph === '☑' && questDone.label === 'Done' &&
    questDone.title === 'You have done this quest — click to unmark',
    `${questDone.glyph} ${questDone.label}`);
  await page.click('#btnOwn');
  await settle();
  ok('clicking again unmarks the quest', await page.evaluate(() =>
    !JSON.parse(localStorage.getItem('dw.owned') || '[]').includes('Dragon Slayer')));

  // a region hub carries the same tick, in the words of a place
  await page.evaluate(() => window.selectNode('Bleakfields Valley'));
  await page.waitForTimeout(300);
  const regionMark = await page.evaluate(() => ({
    hidden: document.getElementById('btnOwn').hidden,
    glyph: document.getElementById('btnOwn').textContent.trim(),
    title: document.getElementById('btnOwn').title,
    label: document.getElementById('btnOwn').getAttribute('aria-label'),
  }));
  ok('a region carries a tick that says visited',
    regionMark.hidden === false && regionMark.glyph === '☐' &&
    regionMark.title === 'Mark this place as visited' && regionMark.label === 'Mark visited',
    `${regionMark.glyph} ${regionMark.label} — ${regionMark.title}`);
  await page.click('#btnOwn');
  await settle();
  const regionVisited = await page.evaluate(() => ({
    stored: JSON.parse(localStorage.getItem('dw.owned') || '[]').includes('Bleakfields Valley'),
    glyph: document.getElementById('btnOwn').textContent.trim(),
    label: document.getElementById('btnOwn').getAttribute('aria-label'),
  }));
  ok('clicking the region tick marks it visited',
    regionVisited.stored && regionVisited.glyph === '☑' && regionVisited.label === 'Visited',
    `${regionVisited.glyph} ${regionVisited.label}`);
  await page.click('#btnOwn');
  await settle();
  ok('clicking again unmarks the region', await page.evaluate(() =>
    !JSON.parse(localStorage.getItem('dw.owned') || '[]').includes('Bleakfields Valley')));

  // a quest that unlocks a mount says so
  await page.evaluate(() => window.selectNode('The Wild Hunt'));
  await page.waitForTimeout(250);
  const mountUnlock = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('#panelBody [data-goto]')].map(e => e.dataset.goto),
    body: document.getElementById('panelBody').textContent,
  }));
  ok('a quest lists the mounts it unlocks',
    mountUnlock.rows.includes('Terrorbird') && /Unlocks mounts/.test(mountUnlock.body), mountUnlock.rows.join(', '));

  // the mount's own codex — how to get it, and from which quest
  await page.evaluate(() => window.selectNode('Terrorbird'));
  await page.waitForTimeout(250);
  const mPanel = await page.evaluate(() => ({
    type: document.getElementById('panelType').textContent,
    body: document.getElementById('panelBody').textContent,
    rows: [...document.querySelectorAll('#panelBody [data-goto]')].map(e => e.dataset.goto),
  }));
  ok('the mount panel is typed as a mount', /^Mount · terrorbird · unlocked by The Wild Hunt$/.test(mPanel.type), mPanel.type);
  ok('the mount panel says where and how to get it',
    /How to get it:/.test(mPanel.body) && /automatically unlocked when completing The Wild Hunt/.test(mPanel.body));
  ok('the mount panel requires its quest', mPanel.rows.includes('The Wild Hunt'), mPanel.rows.join(', '));

  // the region hub lists the quests set in it
  await page.evaluate(() => window.selectNode('Brynmoor'));
  await page.waitForTimeout(250);
  const rPanel = await page.evaluate(() => ({
    body: document.getElementById('panelBody').textContent,
    rows: [...document.querySelectorAll('#panelBody [data-goto]')].map(e => e.dataset.goto),
    // read the count off the overlay, not a literal: new quests move it
    expectedQuests: window.DW_QUESTS?.regionQuests?.Brynmoor?.length ?? 0,
  }));
  ok('the region hub lists the quests set in it',
    new RegExp(`Quests here \\(${rPanel.expectedQuests}\\)`).test(rPanel.body) && rPanel.rows.includes('Goblin Diplomacy'), rPanel.rows.slice(0, 4).join(', '));

  // ── region resources (scripts/build-region-resources.mjs) ────────
  // The region pages' own ==Resources== sections, folded into the same hubs.
  // They read the opposite way round from found-in prose, so they fill the
  // territories no item page ever names — Bleakfields Valley had no hub at all
  // before this source, and its members are the wiki's own list for it. The
  // count is read off the overlay, not pinned: the wiki renames its plant pages
  // ("Pumpkin (plant)" → "Pumpkin"), so a hard number goes stale on its own.
  const rr = await page.evaluate(() => {
    const R = window.DW_REGION_RESOURCES || {};
    const regions = Object.keys(R.regions || {});
    const hub = window.__cy.getElementById('Bleakfields Valley');
    const spokes = window.__cy.edges('.regionEdge').filter(e => e.data('source') === 'Bleakfields Valley');
    return {
      regions: regions.length,
      links: regions.reduce((n, r) => n + Object.keys(R.regions[r]).length, 0),
      members: Object.keys((R.regions || {})['Bleakfields Valley'] || {}).length,
      source: R.source || '', generated: !!R.generatedAt,
      hub: hub.nonempty(), hidden: hub.nonempty() && hub.hasClass('hidden'),
      orphan: hub.nonempty() && hub.hasClass('orphan'),
      spokes: spokes.length, shownSpokes: spokes.filter(e => !e.hasClass('hidden')).length,
      rowOn: ![...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.trim() === 'Region links').classList.contains('off'),
    };
  });
  ok('the region pages\' own resource lists are loaded',
    rr.regions >= 20 && rr.links >= 290 && /\/w\/Ashenfall$/.test(rr.source) && rr.generated,
    `${rr.regions} regions, ${rr.links} links, source=${rr.source}`);
  ok('a territory only the region pages name now has a hub',
    rr.hub && !rr.hidden && !rr.orphan && rr.members >= 10 && rr.spokes === rr.members && rr.rowOn && rr.shownSpokes > 0,
    `Bleakfields Valley: hub=${rr.hub} spokes=${rr.spokes}/${rr.members}, row on=${rr.rowOn} (${rr.shownSpokes} shown — its gatherables are dead ends)`);

  // the panel reads like the wiki page it came from: the item and its verb
  await page.evaluate(() => window.selectNode('Bleakfields Valley'));
  await page.waitForTimeout(300);
  const rrPanel = await page.evaluate(() => ({
    body: document.getElementById('panelBody').textContent,
    rows: [...document.querySelectorAll('#panelBody .found-row')].map(r => ({
      item: r.querySelector('.fr')?.textContent, how: r.querySelector('.fw')?.textContent,
      jumpable: !!r.dataset.goto,
    })),
  }));
  ok('the hub lists what its page lists, with the page\'s own gather verbs',
    new RegExp(`What you find here \\(${rr.members}\\)`).test(rrPanel.body)
    && rrPanel.rows.some(r => r.item === 'Cadavaberries' && r.how === 'picked')
    && rrPanel.rows.some(r => r.item === 'Willow Tree' && r.how === 'chopped')
    && rrPanel.rows.every(r => r.jumpable),
    rrPanel.rows.slice(0, 4).map(r => `${r.item}·${r.how}`).join(', '));

  // where both sources know the same item the methods union — and it is still
  // ONE row and ONE spoke, not a duplicate
  await page.evaluate(() => window.selectNode('Bramblemead Valley'));
  await page.waitForTimeout(300);
  const union = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#panelBody .found-row')];
    const berry = rows.find(r => r.querySelector('.fr')?.textContent === 'Redberry Bush');
    const items = rows.map(r => r.querySelector('.fr')?.textContent);
    return {
      how: berry ? berry.querySelector('.fw').textContent : null,
      rows: rows.length, duplicates: items.length - new Set(items).size,
      spokes: window.__cy.edges('.regionEdge').filter(e => e.data('source') === 'Bramblemead Valley').length,
    };
  });
  ok('an item both sources know carries both verbs, once',
    (union.how || '').split(' · ').sort().join() === 'found,picked'
    && union.duplicates === 0 && union.rows === union.spokes,
    `Redberry Bush: ${union.how} · ${union.rows} rows / ${union.spokes} spokes, ${union.duplicates} duplicates`);

  // the spokes are real edges and the legend row is what governs them. The
  // layer starts ON — a layer that is off looks like a relation the data does
  // not have — so the row's job here is to be able to switch it off and back.
  await page.evaluate(() => window.selectNode(''));
  const clickRegionRow = () => page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.trim() === 'Region links').click();
  });
  const readRegionSpokes = () => page.evaluate(() => {
    const cy = window.__cy;
    const shownNodes = new Set(cy.nodes(':visible').map(n => n.id()));
    const region = cy.edges('.regionEdge');
    const open = region.filter(e => !e.hasClass('hidden'));
    const row = [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.trim() === 'Region links');
    return {
      total: region.length,
      shown: open.length,
      // a spoke shows exactly when the pref is on AND both its ends are on screen
      expected: region.filter(e => shownNodes.has(e.data('source')) && shownNodes.has(e.data('target'))).length,
      fromBleakfields: open.filter(e => e.data('source') === 'Bleakfields Valley').length,
      on: !row.classList.contains('off'),
      stored: localStorage.getItem('dw.showRegionEdges'),
    };
  });
  const spokesOn = await readRegionSpokes();
  ok('the Region links row starts on, showing the mined spokes',
    spokesOn.on && spokesOn.total >= 1100 && spokesOn.shown === spokesOn.expected && spokesOn.fromBleakfields > 0,
    `${spokesOn.shown}/${spokesOn.total} region spokes shown (all with both ends visible), ${spokesOn.fromBleakfields} from the new hub`);
  await clickRegionRow();
  await page.waitForTimeout(300);
  const spokesOff = await readRegionSpokes();
  ok('turning the Region links row off hides every mined spoke',
    !spokesOff.on && spokesOff.shown === 0 && spokesOff.stored === '0',
    `${spokesOff.shown}/${spokesOff.total} shown, dw.showRegionEdges=${spokesOff.stored}`);
  await clickRegionRow();
  await page.waitForTimeout(300);
  const spokesBack = await readRegionSpokes();
  ok('…and back on', spokesBack.on && spokesBack.shown === spokesBack.expected && spokesBack.stored === '1',
    `${spokesBack.shown}/${spokesBack.total} shown, dw.showRegionEdges=${spokesBack.stored}`);
  await clearStorage(['dw.showRegionEdges']);

  // clearStorage above left the app on a freshly loaded, not-yet-populated page,
  // so boot it again before asking the graph anything
  await boot();

  // …and a region the wiki has written nothing for is still a hub, and says so.
  // Two different empty hubs on purpose: The Burning Spire's page has no
  // ==Resources== heading at all (so the overlay names it among `stubs`), while
  // The Nexus has one whose only link the atlas cannot match — only the first
  // may claim the wiki has not written the page yet.
  const emptyHubs = await page.evaluate(() => ({
    stubs: (window.DW_REGION_RESOURCES && window.DW_REGION_RESOURCES.stubs) || [],
    spire: { hub: window.__cy.getElementById('The Burning Spire').nonempty(),
      spokes: window.__cy.edges('.regionEdge').filter(e => e.data('source') === 'The Burning Spire').length },
    nexus: { hub: window.__cy.getElementById('The Nexus').nonempty(),
      spokes: window.__cy.edges('.regionEdge').filter(e => e.data('source') === 'The Nexus').length },
  }));
  ok('a region with no ==Resources== page is a hub with no spokes, named as a stub',
    emptyHubs.spire.hub && emptyHubs.spire.spokes === 0
    && emptyHubs.stubs.includes('The Burning Spire') && !emptyHubs.stubs.includes('The Nexus'),
    `The Burning Spire hub=${emptyHubs.spire.hub} spokes=${emptyHubs.spire.spokes}; ${emptyHubs.stubs.length} stubs`);
  await page.evaluate(() => window.selectNode('The Burning Spire'));
  await page.waitForTimeout(250);
  const spirePanel = await page.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    body: document.getElementById('panelBody').textContent,
    rows: document.querySelectorAll('#panelBody .found-row').length,
  }));
  ok('an empty hub\'s codex says the wiki has not written its page yet',
    spirePanel.title === 'The Burning Spire' && spirePanel.rows === 0
    && /no Resources section yet/.test(spirePanel.body) && /map aids/.test(spirePanel.body),
    spirePanel.body.replace(/\s+/g, ' ').slice(0, 120));
  await page.evaluate(() => window.selectNode('The Nexus'));
  await page.waitForTimeout(250);
  const nexusPanel = await page.evaluate(() => ({
    body: document.getElementById('panelBody').textContent,
    rows: document.querySelectorAll('#panelBody .found-row').length,
  }));
  ok('an empty hub whose page does exist does not claim it does not',
    nexusPanel.rows === 0 && /Nothing is listed for The Nexus yet/.test(nexusPanel.body)
    && !/no Resources section/.test(nexusPanel.body),
    nexusPanel.body.replace(/\s+/g, ' ').slice(0, 120));

  // the legend row toggles the whole layer (and persists the choice)
  await page.evaluate(() => window.selectNode(''));
  const clickQuestRow = () => page.evaluate(() => {
    [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.trim() === 'Quest links').click();
  });
  await clickQuestRow();
  await page.waitForTimeout(250);
  const off = await page.evaluate(() => ({
    open: window.__cy.edges('.questEdge').filter(e => !e.hasClass('hidden')).length,
    stored: localStorage.getItem('dw.showQuestEdges'),
  }));
  ok('the Quest links row hides the layer', off.open === 0 && off.stored === '0', `${off.open} left`);
  await boot();
  const offReload = await page.evaluate(() => ({
    open: window.__cy.edges('.questEdge').filter(e => !e.hasClass('hidden')).length,
    rowOff: [...document.querySelectorAll('#legend .lg-row')].find(r => r.textContent.trim() === 'Quest links').classList.contains('off'),
  }));
  ok('the choice survives a reload', offReload.open === 0 && offReload.rowOff === true);
  await clickQuestRow();
  await page.waitForTimeout(250);
  ok('clicking again brings the quest layer back',
    await page.evaluate(() => window.__cy.edges('.questEdge').filter(e => !e.hasClass('hidden')).length) > 0);
  await clearStorage(['dw.showQuestEdges']);

  // a quest has its own URL identity, like any other node
  // (cleared storage means the fragment is the ONLY thing describing the view)
  await clearStorage(['dw.characters', 'dw.layout', 'dw.legendKinds', 'dw.showQuestEdges']);
  await boot('#/dragon_slayer');
  const deepQuest = await page.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    open: document.getElementById('panel').classList.contains('open'),
    hash: location.hash,
    nodePresent: window.__cy.getElementById('Dragon Slayer').nonempty(),
  }));
  ok('a quest is addressable by its own slug', deepQuest.title === 'Dragon Slayer' && deepQuest.open,
    `${deepQuest.title || '(none)'}${deepQuest.open ? '' : ' (panel closed)'} @ ${deepQuest.hash} · node=${deepQuest.nodePresent}`);
  await boot('#/brynmoor');
  ok('a quest-only region hub is addressable too',
    await page.evaluate(() => document.getElementById('panelTitle').textContent) === 'Brynmoor');
  await boot('#/bleakfields_valley');
  ok('a hub only the region resource lists name is addressable too',
    await page.evaluate(() => document.getElementById('panelTitle').textContent) === 'Bleakfields Valley');
}

// The ◈ layers door. minimap.css hides the pinned legend at 720px and below, and
// the link rows live in it — so on a phone the ◈ button is the only way to reach
// Region links at all. Its own context, because tap() needs touch enabled.
async function secMobile() {
  console.log('mobile:');
  const phoneCtx = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
  });
  const phone = await phoneCtx.newPage();
  phone.on('pageerror', e => errors.push('[mobile] PAGEERROR: ' + e.message.split('\n')[0]));
  phone.on('console', m => { if (m.type() === 'error') errors.push('[mobile] CONSOLE: ' + m.text().split('\n')[0]); });
  const phoneBoot = async () => {
    await phone.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await phone.evaluate(() => localStorage.setItem('dw.charPrompted', '1'));
    await phone.evaluate(() => localStorage.removeItem('dw.showRegionEdges'));
    await phone.reload({ waitUntil: 'domcontentloaded' });
    await phone.waitForFunction(() => window.__cy && window.__cy.nodes().length, null, { timeout: 120000 });
    await phone.waitForTimeout(900);
  };
  await phoneBoot();

  const shut = await phone.evaluate(() => {
    const btn = document.getElementById('legendBtn');
    const r = btn.getBoundingClientRect();
    return {
      btn: r.width > 0 && r.height > 0 && r.right <= innerWidth + 0.5,
      pinned: document.getElementById('legend').getBoundingClientRect().width > 0,
      aria: btn.getAttribute('aria-expanded'),
    };
  });
  ok('a phone gets the ◈ layers button and no pinned legend',
    shut.btn && !shut.pinned && shut.aria === 'false',
    `button=${shut.btn} pinnedLegend=${shut.pinned} aria=${shut.aria}`);

  await phone.locator('#legendBtn').tap();
  await phone.waitForTimeout(400);
  const sheet = await phone.evaluate(() => {
    const lg = document.getElementById('legend');
    const r = lg.getBoundingClientRect();
    const row = [...lg.querySelectorAll('.lg-row')].find(x => x.textContent.trim() === 'Region links');
    const rr = row.getBoundingClientRect();
    return {
      open: lg.classList.contains('open') && r.width > 0,
      fits: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5,
      scrolls: lg.scrollHeight > lg.clientHeight + 1,
      rows: lg.querySelectorAll('.lg-row').length,
      rowOnScreen: rr.width > 0 && rr.top >= r.top - 1.5 && rr.bottom <= r.bottom + 1.5,
      aria: document.getElementById('legendBtn').getAttribute('aria-expanded'),
    };
  });
  ok('◈ opens the legend as a sheet that fits, scrolls and holds every row',
    sheet.open && sheet.fits && sheet.scrolls && sheet.rows >= 20 && sheet.rowOnScreen && sheet.aria === 'true',
    `${sheet.rows} rows · fits=${sheet.fits} scrolls=${sheet.scrolls} rowOnScreen=${sheet.rowOnScreen}`);

  // the layer starts ON, so the tap that proves a phone can reach the row is
  // the one that turns it off — and a second tap puts it back
  const readLayer = () => phone.evaluate(() => ({
    stored: localStorage.getItem('dw.showRegionEdges'),
    shown: window.__cy.edges('.regionEdge').filter(e => !e.hasClass('hidden')).length,
    total: window.__cy.edges('.regionEdge').length,
  }));
  await phone.locator('#legend .lg-row', { hasText: 'Region links' }).first().tap();
  await phone.waitForTimeout(500);
  const layerOff = await readLayer();
  ok('the Region links row is reachable on a phone and turns the spokes off',
    layerOff.stored === '0' && layerOff.shown === 0, `${layerOff.shown}/${layerOff.total} spokes shown, stored=${layerOff.stored}`);
  await phone.locator('#legend .lg-row', { hasText: 'Region links' }).first().tap();
  await phone.waitForTimeout(500);
  const layerOn = await readLayer();
  ok('…and a second tap turns them back on',
    layerOn.stored === '1' && layerOn.shown > 0, `${layerOn.shown}/${layerOn.total} spokes shown, stored=${layerOn.stored}`);

  await phone.locator('#legendBtn').tap();
  await phone.waitForTimeout(400);
  const closed = await phone.evaluate(() => ({
    open: document.getElementById('legend').classList.contains('open'),
    aria: document.getElementById('legendBtn').getAttribute('aria-expanded'),
  }));
  ok('◈ closes the sheet again', !closed.open && closed.aria === 'false', `${closed.open} / ${closed.aria}`);

  // …and a region hub's codex still reads on the smallest screen there is,
  // empty or full (The Burning Spire has no ==Resources== section to list)
  await phone.goto(`${BASE}/#/the_burning_spire`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await phone.waitForFunction(() => document.getElementById('panel')?.classList.contains('open'), null, { timeout: 60000 });
  await phone.waitForTimeout(600);
  const codex = await phone.evaluate(() => {
    const r = document.getElementById('panel').getBoundingClientRect();
    return {
      title: document.getElementById('panelTitle').textContent,
      fits: r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
      note: /no Resources section yet/.test(document.getElementById('panelBody').textContent),
      rows: document.querySelectorAll('#panelBody .found-row').length,
    };
  });
  ok('an empty region hub still reads on a phone, and says why',
    codex.title === 'The Burning Spire' && codex.fits && codex.note && codex.rows === 0,
    `${codex.title}: fits=${codex.fits} note=${codex.note} rows=${codex.rows}`);

  // the desktop shape must be exactly what it was: pinned legend, no button
  await phone.setViewportSize({ width: 1600, height: 950 });
  await phoneBoot();
  const wide = await phone.evaluate(() => ({
    btn: document.getElementById('legendBtn').getBoundingClientRect().width > 0,
    pinned: document.getElementById('legend').getBoundingClientRect().width > 0,
  }));
  ok('a wide viewport keeps the pinned legend and hides the button', wide.pinned && !wide.btn,
    `pinned=${wide.pinned} button=${wide.btn}`);
  await phoneCtx.close();
}

/* ── panelcodex ────────────────────────────────────────────────────────── */
// The codex panel bugs the TODO listed, each one pinned by a check: the button
// vocabulary per node kind, a tick on every listed item, the found-in column
// alignment, button rows that stay inside the panel, and the two things that
// make Isolate/highlight usable — the map recomputes on what is shown, and the
// view refits to it (the old code fitted the whole model, zooming a 44-node
// tree out to 0.018).
async function secPanelCodex() {
  console.log('panelcodex:');
  await clearStorage(['dw.owned', 'dw.highlight', 'dw.isoDir', 'dw.isoDepth']);
  await boot();

  // "the graph stopped moving": the header's Arranging indicator off, then three
  // equal position reads in a row. A reflow is debounced, may run in the layout
  // worker, and moves nodes every frame it writes — this is how every measurement
  // below waits for it to settle instead of guessing a duration.
  const positionSignature = () => page.evaluate(() => {
    const out = [];
    window.__cy.nodes(':visible').forEach(n => { const p = n.position(); out.push(`${n.id()}@${Math.round(p.x)},${Math.round(p.y)}`); });
    return out.sort().join('|');
  });
  const waitSettled = async () => {
    await page.waitForTimeout(400);
    await page.waitForFunction(() => {
      const ind = document.getElementById('layoutInd');
      return !ind || !ind.classList.contains('on');
    }, null, { timeout: 60000, polling: 250 });
    let last = null, stable = 0;
    for (let i = 0; i < 60 && stable < 3; i++) {
      await page.waitForTimeout(300);
      const signature = await positionSignature();
      stable = signature === last ? stable + 1 : 0;
      last = signature;
    }
  };
  // where the shown tree sits in the viewport: how much of it the visible nodes
  // span (in model units), plus the positions themselves
  const frame = () => page.evaluate(() => {
    const cy = window.__cy;
    const vis = cy.nodes(':visible');
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    vis.forEach(n => {
      const p = n.position();
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    });
    const ext = cy.extent();
    return {
      count: vis.length, zoom: cy.zoom(),
      coverX: (maxX - minX) / (ext.x2 - ext.x1),
      coverY: (maxY - minY) / (ext.y2 - ext.y1),
      positions: Object.fromEntries(vis.map(n => { const p = n.position(); return [n.id(), `${Math.round(p.x)},${Math.round(p.y)}`]; })),
    };
  });

  // one vocabulary per node kind — a region contains, a quest rewards, a mount
  // needs. The walk is identical; the words are the node's own.
  const words = await page.evaluate(() => {
    const buttons = id => {
      window.selectNode(id);
      return [...document.querySelectorAll('#panelBody .p-actions .btn')].map(b => b.textContent.trim());
    };
    const mountName = Object.keys((window.DW_MOUNTS && window.DW_MOUNTS.mounts) || {})[0];
    return {
      item: buttons('Iron Bar'),
      region: buttons('Bleakfields Valley'),
      quest: buttons(window.DW_QUESTS.order[3]),
      mount: mountName ? buttons(mountName) : [],
    };
  });
  const has = (list, label) => list.includes(label);
  // the direction buttons only (Step back carries a ⤵ of its own)
  const dirs = list => list.filter(l => /⤴|⤵/.test(l) && !l.startsWith('Step back'));
  ok('every node kind gets its own exploration vocabulary',
    has(words.item, 'Made from ⤵') && has(words.item, 'Makes ⤴') && has(words.item, 'Isolate tree') &&
    has(words.region, 'Contains ⤴') && has(words.region, 'Isolate what it holds') && dirs(words.region).length === 1 &&
    has(words.quest, 'Set in ⤵') && has(words.quest, 'Rewards ⤴') && has(words.quest, 'Isolate its region and rewards') && dirs(words.quest).length === 2 &&
    has(words.mount, 'Needs ⤵') && has(words.mount, 'Isolate its quests') && dirs(words.mount).length === 1,
    `item=${words.item.join('/')} | region=${words.region.join('/')} | quest=${words.quest.join('/')} | mount=${words.mount.join('/')}`);

  // mark-as-owned, wherever an item is listed — the region hub's found rows first
  const rows = await page.evaluate(() => {
    window.selectNode('Bleakfields Valley');
    const all = [...document.querySelectorAll('#panelBody .found-row')];
    return {
      rows: all.length,
      ticks: all.filter(r => r.querySelector('.own-tick')).length,
      first: all[0].dataset.goto,
      title: document.getElementById('panelTitle').textContent,
    };
  });
  ok('every item a region hub lists carries its own tick',
    rows.rows > 5 && rows.ticks === rows.rows, `${rows.ticks}/${rows.rows} rows have a tick`);

  await page.click('#panelBody .found-row .own-tick');
  await page.waitForTimeout(500);
  const ticked = await page.evaluate(() => ({
    ledger: JSON.parse(localStorage.getItem('dw.owned') || '[]'),
    badge: document.getElementById('ownedCount').textContent,
    on: document.querySelectorAll('#panelBody .found-row .own-tick.on').length,
    glyph: document.querySelector('#panelBody .found-row .own-tick.on')?.textContent.trim(),
    title: document.getElementById('panelTitle').textContent,
    selected: window.__cy.$('.sel').map(n => n.id())[0],
  }));
  ok('a tick inside a row marks that item owned without opening it',
    ticked.ledger.includes(rows.first) && ticked.on === 1 && ticked.glyph === '☑' && ticked.badge === '1' &&
    ticked.title === rows.title && ticked.selected === 'Bleakfields Valley',
    `ledger=${ticked.ledger.join(',')} glyph=${ticked.glyph} panel stayed on ${ticked.title}`);

  const jumped = await page.evaluate(() => {
    document.querySelector('#panelBody .found-row .fr').click();
    return document.getElementById('panelTitle').textContent;
  });
  ok('the rest of the row still jumps to the item it names', jumped === rows.first, `jumped to ${jumped}`);

  // …and the tick is on the plan's chips too ("what you need"), not only on rows
  const chips = await page.evaluate(() => {
    window.selectNode('Iron Sword');
    const mats = [...document.querySelectorAll('#panelBody .mat')];
    return {
      chips: mats.length,
      ticks: mats.filter(m => m.querySelector('.own-tick')).length,
      skillChips: mats.filter(m => m.classList.contains('sk')).length,
    };
  });
  ok('the tick reaches the "what you need" chips (and leaves skill chips alone)',
    chips.chips > 5 && chips.ticks === chips.chips - chips.skillChips && chips.skillChips > 0,
    `${chips.ticks} of ${chips.chips} chips ticked, ${chips.skillChips} skill chips skipped`);

  await page.click('#panelBody .mat .own-tick');
  // marking owned re-runs the possessions pass, which can reflow the map — let it
  // land before the viewport resizes below (a resize mid-layout is a race)
  await waitSettled();
  const chipOwned = await page.evaluate(() => ({
    badge: document.getElementById('ownedCount').textContent,
    on: document.querySelectorAll('#panelBody .mat .own-tick.on').length,
  }));
  ok('a tick on a chip marks it owned too', chipOwned.on === 1 && chipOwned.badge === '2',
    `${chipOwned.on} on, badge ${chipOwned.badge}`);

  // found-in alignment: one icon column, one name column, no hole between them
  const align = await page.evaluate(() => {
    window.selectNode('Bleakfields Valley');
    return [...document.querySelectorAll('#panelBody .found-row')].map(row => {
      const r = row.getBoundingClientRect();
      const icon = row.firstElementChild.getBoundingClientRect();
      const name = row.querySelector('.fr').getBoundingClientRect();
      return { iconWidth: Math.round(icon.width), gap: Math.round(name.left - icon.right), nameLeft: Math.round(name.left - r.left) };
    });
  });
  const iconWidths = [...new Set(align.map(a => a.iconWidth))];
  const gaps = [...new Set(align.map(a => a.gap))];
  const nameLefts = [...new Set(align.map(a => a.nameLeft))];
  ok('found-in rows line up: one icon column tight to one name column',
    align.length > 5 && iconWidths.length === 1 && iconWidths[0] <= 20 &&
    gaps.length === 1 && gaps[0] <= 8 && nameLefts.length === 1,
    `icon ${iconWidths.join('/')}px, gap ${gaps.join('/')}px, name column at ${nameLefts.join('/')}px`);

  // no button row may be wider than the panel it lives in — the original bug
  const overflows = [];
  for (const vp of [{ width: 1600, height: 950 }, { width: 420, height: 900 }, { width: 360, height: 800 }]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(300);
    for (const id of ['Iron Bar', 'Iron Sword', 'Bleakfields Valley']) {
      const bad = await page.evaluate(nodeId => {
        window.selectNode(nodeId);
        return [...document.querySelectorAll('#panelBody .p-actions')]
          .filter(row => row.scrollWidth > row.clientWidth + 1)
          .map(row => `${nodeId}: ${row.scrollWidth}>${row.clientWidth}`);
      }, id);
      overflows.push(...bad);
    }
  }
  ok('the codex action rows never overflow the panel (360/420/1600px wide)',
    overflows.length === 0, overflows.join(', ') || 'every row fits');
  await page.setViewportSize({ width: 1600, height: 950 });

  // Isolate: the shown graph is RECOMPUTED (nodes move), then framed so it fills
  // the viewport — never framed together with the thousands of hidden nodes
  await page.evaluate(() => window.selectNode('Iron Bar'));
  await page.waitForTimeout(400);
  const beforeIso = await frame();
  await page.click('#btnIsolate');
  await waitSettled();
  const afterIso = await frame();
  const movedNodes = Object.entries(afterIso.positions)
    .filter(([id, pos]) => beforeIso.positions[id] && beforeIso.positions[id] !== pos).length;
  ok('Isolate re-arranges the shown tree instead of leaving it in map coordinates',
    afterIso.count > 3 && afterIso.count < beforeIso.count && movedNodes > afterIso.count * 0.5,
    `${beforeIso.count} → ${afterIso.count} nodes drawn, ${movedNodes} of them moved`);
  ok('…and the view zooms to what is shown, so the tree fills the canvas',
    afterIso.coverX > 0.6 && afterIso.coverX < 1.1 && afterIso.coverY > 0.4 && afterIso.zoom > 0.4,
    `cover ${afterIso.coverX.toFixed(2)}×${afterIso.coverY.toFixed(2)} of the viewport at zoom ${afterIso.zoom.toFixed(2)}`);

  // the same for the highlight buttons: fitted to the highlighted set, not to the model
  await page.click('#btnRequires');
  await waitSettled();
  const afterHl = await frame();
  // The regression this pins: the old code fitted the whole MODEL here, so a
  // highlight over an isolated tree was framed together with the other 2,078
  // nodes (zoom 0.018 — the tree became a speck). What it must frame instead is
  // the shown set, and nothing outside it: the zoom is nowhere near the model's,
  // and the tree's own bounds stay inside the viewport. 'cover' is allowed to be
  // small — the fit's padding is a fixed number of pixels, so a compact tree gets
  // framed with room to spare rather than the model's scale.
  ok('a highlight click refits the map to the nodes it shows',
    afterHl.zoom > 0.4 && afterHl.coverX <= 1.15 && afterHl.coverY <= 1.15,
    `zoom ${afterHl.zoom.toFixed(2)} — cover ${afterHl.coverX.toFixed(2)}×${afterHl.coverY.toFixed(2)}`);
  await page.evaluate(() => { document.getElementById('panelClose').click(); });

  // ── one codex per kind, swept in a single pass ─────────────────────────
  // The panel is where a bug per kind hides: a row rendered one way for items
  // and another for story nodes, a tick on something nobody can mark, a node
  // whose own page is named but not linked. So every kind the app can open is
  // opened here — the sixteen in the dataset plus the three overlay kinds it
  // synthesizes — and each is asked the same three things: does the panel
  // render, do its own rows carry the tick exactly where the row's target is
  // markable, and does it end with the wiki page the node is described on.
  const firstOfKind = await page.evaluate(() => {
    const first = {};
    for (const n of window.DW_DATA.nodes) if (!first[n.kind]) first[n.kind] = n.id;
    first.region = 'Bleakfields Valley'; // a hub with rows, and a page of its own
    first.quest = (window.DW_QUESTS.order || [])[0]; // mounts are in the dataset, so their kind is already set
    return first;
  });
  const storedWiki = new Map(DATASET.nodes.map(n => [n.id, n.wiki || null]));
  // the three synthesized kinds are mined from the wiki's own pages and carry no
  // URL, so their link is derived from the node's name (see wikiPageUrl in src/app.js)
  const STORY_KINDS = new Set(['region', 'quest', 'mount']);
  const derivedWiki = id => `https://dragonwilds.runescape.wiki/w/${encodeURI(String(id).replace(/ /g, '_'))}`;
  let sweptRows = 0, sweptMarkable = 0;
  for (const [kind, id] of Object.entries(firstOfKind)) {
    await page.evaluate(nodeId => window.selectNode(nodeId), id);
    await page.waitForTimeout(250);
    const res = await page.evaluate(() => {
      const body = document.getElementById('panelBody');
      const sections = [...body.children];
      const link = sections.length ? sections[sections.length - 1].querySelector('a[href*="dragonwilds.runescape.wiki/w/"]') : null;
      const unmarkable = new Set(['skill', 'spell']);
      const rows = [...body.querySelectorAll('[data-goto]')]
        .filter(el => window.__cy.getElementById(el.dataset.goto).nonempty())
        .map(el => ({
          // the kind rides on the node's meta, not on its data (see the eles in src/app.js)
          markable: !unmarkable.has((window.__cy.getElementById(el.dataset.goto).data('meta') || {}).kind),
          tick: !!el.querySelector('.own-tick'),
        }));
      return {
        title: document.getElementById('panelTitle').textContent,
        sections: sections.length,
        href: link ? link.getAttribute('href') : null,
        rows: rows.length,
        markable: rows.filter(r => r.markable).length,
        ticked: rows.filter(r => r.markable && r.tick).length,
        contextTicks: rows.filter(r => !r.markable && r.tick).length,
        wider: [...body.querySelectorAll('.p-actions')].filter(el => el.scrollWidth > el.clientWidth + 1).length,
      };
    });
    const wantWiki = storedWiki.get(id) || (STORY_KINDS.has(kind) ? derivedWiki(id) : null);
    sweptRows += res.rows;
    sweptMarkable += res.markable;
    ok(`the ${kind} codex opens with its own rows, ticks and wiki link`,
      res.title === id && res.sections > 0 && res.wider === 0 &&
      res.ticked === res.markable && res.contextTicks === 0 &&
      (wantWiki ? res.href === wantWiki : res.href === null),
      `${res.rows} rows (${res.markable} markable, ${res.ticked} ticked) · wiki ${res.href ? res.href.replace('https://dragonwilds.runescape.wiki', '…') : '— none —'}`);
  }
  // …and the sweep is not vacuous: those kinds really do list things to tick
  ok('the panel sweep covers rows with something to tick',
    sweptRows > 20 && sweptMarkable > 10,
    `${sweptRows} rows across ${Object.keys(firstOfKind).length} kinds, ${sweptMarkable} of them markable`);
}

/* ── maplinks ──────────────────────────────────────────────────────────── */
// The atlas has no coordinates, so "where exactly do I find this" leaves the
// site: the codex hands the reader to the Wyrmwatch map pre-filtered to the
// markers of that node's type. This section drives the whole hand-off — the
// committed artifact, the row's exact hash and tooltip, the nodes that must get
// no row, and the agent tool that returns the same URL — because a link that
// opens the wrong view costs a reader a click and looks like the atlas lied.
async function secMaplinks() {
  console.log('maplinks:');
  await boot();

  const source = MAP_ARTIFACT.source.map;
  const hashOf = entry => `#view=${entry.view.x},${entry.view.y},${entry.view.zoom}`
    + (entry.plane ? '&level=1' : '') + `&filters=${entry.keys.join(',')}`;
  const linked = Object.keys(MAP_ARTIFACT.nodes).filter(id => DATASET.nodes.some(n => n.id === id));
  const expected = Object.fromEntries(linked.map(id => [id, source + hashOf(MAP_ARTIFACT.nodes[id])]));

  // one node, read the way a reader reads it: the row that says where to go
  const panelLink = id => page.evaluate(id => {
    window.selectNode(id, { fly: false, syncHash: false });
    const a = document.querySelector('#panelBody a[href*="survivalservers.com"]');
    return a ? {
      href: a.getAttribute('href'), text: a.textContent.trim(),
      target: a.getAttribute('target'), rel: a.getAttribute('rel'),
      title: a.getAttribute('title'),
    } : null;
  }, id);

  const iron = await panelLink('Iron Ore Node');
  ok('the codex offers the live map for a gatherable the map draws',
    iron && iron.href === expected['Iron Ore Node'] && iron.text === 'Live map ↗' &&
    iron.target === '_blank' && /noopener/.test(iron.rel || ''),
    iron ? iron.href : 'no live-map row');
  ok('…and its tooltip names the marker count and the plane',
    !!iron && /Iron on the live Wyrmwatch map/.test(iron.title) &&
    /\d+(,\d+)* markers on the surface, pre-filtered/.test(iron.title),
    iron ? iron.title : '');

  // the format itself: a HASH, with a view before the filters because the map
  // reads filters inside readView() and ignores a filter-only hash
  const vent = await panelLink('Anima Vent');
  const ventHash = vent ? vent.href.slice(source.length) : '';
  ok('the link is a view+filters hash, never a query string, and a multi-type label keeps every key',
    ventHash.startsWith('#view=') && !ventHash.includes('?') &&
    ventHash.includes('&filters=anima_vent_air') && ventHash.split('&filters=')[1].split(',').length === 7,
    ventHash.replace(/#view=[^&]*/, '#view=…'));
  ok('…and the view is a real place on that map: finite metres, zoom in range',
    !!vent && MAP_ARTIFACT.nodes['Anima Vent'].view.zoom <= 7 &&
    /#view=-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?/.test(ventHash),
    vent ? ventHash.split('&')[0] : '');

  // every linked node, through the real panel — not the formatter alone
  const wrong = await page.evaluate(({ ids, expected }) => {
    const bad = [];
    for (const id of ids) {
      window.selectNode(id, { fly: false, syncHash: false });
      const a = document.querySelector('#panelBody a[href*="survivalservers.com"]');
      const href = a ? a.getAttribute('href') : null;
      if (href !== expected[id]) bad.push(`${id}: ${href || 'no row'}`);
    }
    document.getElementById('panelClose').click();
    return bad;
  }, { ids: linked, expected });
  ok('every linked atlas node opens its own pre-filtered view',
    wrong.length === 0, `${linked.length} checked${wrong.length ? ` — ${wrong.slice(0, 3).join(' · ')}` : ''}`);

  // …and the other half of the promise: no counterpart, no link. A guessed
  // link ("Soul Stone" → the `stone` type) is worse than no link at all.
  const unlinked = DATASET.nodes.map(n => n.id).filter(id => !MAP_ARTIFACT.nodes[id]).slice(0, 20);
  const stray = await page.evaluate(ids => ids.filter(id => {
    window.selectNode(id, { fly: false, syncHash: false });
    return !!document.querySelector('#panelBody a[href*="survivalservers.com"]');
  }), unlinked);
  ok('a node the map draws nothing for renders no live-map row',
    stray.length === 0, `${unlinked.length} checked${stray.length ? ` — ${stray.join(', ')}` : ''}`);
  const soul = await page.evaluate(() => {
    window.selectNode('Soul Stone', { fly: false, syncHash: false });
    return {
      row: !!document.querySelector('#panelBody a[href*="survivalservers.com"]'),
      wiki: !!document.querySelector('#panelBody a[href*="dragonwilds.runescape.wiki/w/"]'),
    };
  });
  ok('…while its own page row stays, so the panel is not left empty',
    !soul.row && soul.wiki, `live map=${soul.row}, wiki=${soul.wiki}`);

  // the agent gets the same URL by name — the tool and the button cannot disagree
  const tool = await page.evaluate(async ([id, expected]) => {
    const answer = await window.DW_WEBMCP.execute('atlas_map_link', { item: id });
    return { answer, ok: answer.includes(expected) };
  }, ['Iron Ore Node', expected['Iron Ore Node']]);
  ok('WebMCP atlas_map_link returns the codex\'s own URL',
    tool.ok, tool.answer.split('\n')[0]);
  const soulTool = await page.evaluate(() => window.DW_WEBMCP.execute('atlas_map_link', { item: 'Soul Stone' }));
  ok('WebMCP atlas_map_link explains a node with no markers instead of inventing a link',
    /has no markers on the live map/.test(soulTool) && !/survivalservers\.com/.test(soulTool),
    soulTool.slice(0, 80));
}

/* ── webmcp ────────────────────────────────────────────────────────────── */
// The atlas' agent tools. Real Chrome only exposes document.modelContext behind
// an origin trial or chrome://flags/#enable-webmcp-testing, so this section
// implements the documented surface itself — registerTool()/getTools()/execute —
// and checks what the page does with it: every tool registered by name with a
// JSON Schema and safety annotations, and every tool's answer verified against
// the live app. Its own context, so the stub cannot leak into other sections.
async function secWebmcp() {
  console.log('webmcp:');
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 } });
  const vp = await ctx.newPage();
  vp.on('pageerror', e => errors.push('[webmcp] PAGEERROR: ' + e.message.split('\n')[0]));
  vp.on('console', m => { if (m.type() === 'error') errors.push('[webmcp] CONSOLE: ' + m.text().split('\n')[0]); });
  // the stub the page's WebMCP support will register into (Chrome's own API is
  // feature-gated, and this suite runs on plain headless Chromium)
  await vp.addInitScript(() => {
    window.__webmcpRegistered = [];
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        registerTool: (tool) => { window.__webmcpRegistered.push(tool); return Promise.resolve(); },
        getTools: async () => window.__webmcpRegistered.slice(),
        executeTool: async (tool, args) => tool.execute(args),
        addEventListener: () => {},
      },
    });
  });
  await vp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await vp.evaluate(() => { localStorage.setItem('dw.charPrompted', '1'); localStorage.removeItem('dw.owned'); });
  await vp.reload({ waitUntil: 'domcontentloaded' });
  await vp.waitForFunction(() => window.__cy && window.__cy.nodes().length, null, { timeout: 120000 });
  await vp.waitForFunction(() => window.DW_WEBMCP, null, { timeout: 60000 });
  await vp.waitForTimeout(900);
  // run a tool the way an agent would: by name, through the page's own tool set
  const tool = (name, args = {}) => vp.evaluate(async ([n, a]) => {
    try { return await window.DW_WEBMCP.execute(n, a); } catch (e) { return 'THREW: ' + e.message; }
  }, [name, args]);

  const reg = await vp.evaluate(() => ({
    supported: window.DW_WEBMCP.supported,
    names: window.DW_WEBMCP.names,
    registered: window.__webmcpRegistered.map(t => ({
      name: t.name, description: t.description, schemaType: t.inputSchema && t.inputSchema.type,
      execute: typeof t.execute, readOnly: t.annotations && t.annotations.readOnlyHint,
    })),
  }));
  const mutating = ['atlas_focus_item', 'atlas_isolate_tree', 'atlas_highlight_links', 'atlas_set_owned', 'atlas_set_filters'];
  ok('WebMCP: every atlas tool registers through registerTool with a schema and safety hints',
    reg.supported && reg.registered.length === reg.names.length && reg.registered.length >= 12 &&
    reg.registered.every(t => t.name && t.description && t.schemaType === 'object' && t.execute === 'function' && typeof t.readOnly === 'boolean') &&
    reg.registered.filter(t => t.readOnly === false).map(t => t.name).join(',') === mutating.join(','),
    `${reg.registered.length} tools registered, read-only except ${mutating.length}`);

  const search = await tool('atlas_search_items', { query: 'iron sw', limit: 5 });
  ok('WebMCP atlas_search_items finds a node by partial name', /Iron Sword/.test(search), search.split('\n')[1] || '');

  const item = await tool('atlas_get_item', { item: 'Iron Sword' });
  ok('WebMCP atlas_get_item returns the recipe, station and inputs',
    /Iron Sword/.test(item) && /Blacksmith's Bench/.test(item) && /8× Iron Bar/.test(item),
    item.split('\n')[2] || '');

  const plan = await tool('atlas_get_plan', { item: 'Iron Sword' });
  ok('WebMCP atlas_get_plan lists what to gather, build and train',
    /Gather:/.test(plan) && /Build:/.test(plan) && /Train:/.test(plan), plan.split('\n')[0] || '');

  const route = await tool('atlas_find_path', { from: 'Ash Logs', to: 'Iron Sword' });
  ok('WebMCP atlas_find_path returns ordered steps', /^Route Ash Logs → Iron Sword \(\d+ steps?\)/.test(route), route.split('\n')[0] || '');

  const region = await tool('atlas_get_region', { region: 'Bleakfields Valley' });
  ok('WebMCP atlas_get_region lists what the wiki places there',
    /things found here/.test(region) && /Ash Tree \(chopped\)/.test(region), region.split('\n')[1] || '');

  const miss = await tool('atlas_get_item', { item: 'Zzz Not A Real Thing' });
  ok('WebMCP: an unknown name answers with a hint instead of throwing',
    /No atlas node named/.test(miss) && !/THREW/.test(miss), miss.slice(0, 60));

  // state-changing tools — each one must reach the app, not a copy of it
  const owned = await tool('atlas_set_owned', { item: 'Iron Bar', owned: true });
  const ownedState = await vp.evaluate(() => ({
    badge: document.getElementById('ownedCount').textContent,
    stored: JSON.parse(localStorage.getItem('dw.owned') || '[]'),
    markOnMap: window.__cy.getElementById('Iron Bar').hasClass('ownedMark'),
  }));
  ok('WebMCP atlas_set_owned writes the ledger and marks the node owned',
    /marked owned/.test(owned) && ownedState.stored.includes('Iron Bar') && ownedState.markOnMap && ownedState.badge === '1',
    `badge=${ownedState.badge} mark=${ownedState.markOnMap}`);

  const focus = await tool('atlas_focus_item', { item: 'Iron Bar' });
  const focused = await vp.evaluate(() => ({
    title: document.getElementById('panelTitle').textContent,
    open: document.getElementById('panel').classList.contains('open'),
  }));
  ok('WebMCP atlas_focus_item opens that node\'s codex on the map',
    /Focused Iron Bar/.test(focus) && focused.open && focused.title === 'Iron Bar', focused.title);

  const drawnBefore = await vp.evaluate(() => window.__cy.nodes().length - window.__cy.nodes('.hidden').length);
  const isolated = await tool('atlas_isolate_tree', { item: 'Iron Bar', direction: 'down', depth: 2 });
  // ':visible' lags the style pass by a beat, so count the .hidden class — the
  // same number atlas_get_state has to report
  const isoState = await vp.evaluate(() => ({
    drawn: window.__cy.nodes().length - window.__cy.nodes('.hidden').length,
    total: window.__cy.nodes().length,
  }));
  const isoReport = await tool('atlas_get_state');
  // this page boots the real first-load view (no ?starter pin), so the check is
  // about the tree being a real subset of the map and the number the tool
  // reports being the number on screen — not about it shrinking this page
  ok('WebMCP atlas_isolate_tree draws only the tree it says it drew',
    /Isolated the crafting tree of Iron Bar/.test(isolated) && isoState.drawn > 0 && isoState.drawn < isoState.total &&
    new RegExp(`Nodes drawn: ${isoState.drawn} of `).test(isoReport) && /Isolated tree: Iron Bar \(Materials\) \(down, depth 2\)/.test(isoReport),
    `${drawnBefore} → ${isoState.drawn} of ${isoState.total} nodes, tool said: ${isolated.split('— ')[1] || ''}`);

  const hl = await tool('atlas_highlight_links', { item: 'Iron Bar', direction: 'enables' });
  const hlCount = await vp.evaluate(() => window.__cy.nodes('.highlighted').length);
  const hlState = await tool('atlas_get_state');
  const hlReset = await tool('atlas_highlight_links', { item: 'Iron Bar', reset: true });
  const hlAfter = await vp.evaluate(() => window.__cy.nodes('.highlighted').length);
  ok('WebMCP atlas_highlight_links grows and clears the highlight',
    /Highlighted the enables links/.test(hl) && hlCount > 0 && /Highlight: Iron Bar/.test(hlState) &&
    /Highlight cleared/.test(hlReset) && hlAfter === 0,
    `${hlCount} highlighted → ${hlAfter} after reset`);

  const filters = await tool('atlas_set_filters', { kinds: ['material'], links: { quests: false }, dead_ends: true });
  const filterState = await vp.evaluate(() => ({
    questEdgesShown: window.__cy.edges('.questEdge').filter(e => !e.hasClass('hidden')).length,
    deadEndsOn: document.getElementById('orphansChip').classList.contains('on'),
  }));
  const filterReport = await tool('atlas_get_state');
  ok('WebMCP atlas_set_filters drives the real legend controls',
    /showing kinds: material/.test(filters) && /quests links off/.test(filters) && /dead ends shown/.test(filters) &&
    filterState.questEdgesShown === 0 && filterState.deadEndsOn && /hidden kinds: /.test(filterReport) && /Dead ends: shown/.test(filterReport),
    `${filterState.questEdgesShown} quest edges left, dead ends on=${filterState.deadEndsOn}`);

  await ctx.close();
}

try {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  // errors are tagged with the section that was running, so a failure in the
  // summary names where to look instead of just what the browser said
  // the frame that threw is worth keeping: a bare message from inside cytoscape
  // or a layout extension says nothing about which of our calls caused it
  page.on('pageerror', e => errors.push(`[${currentSection || 'boot'}] PAGEERROR: ` + e.message.split('\n')[0] +
    (e.stack ? ' @ ' + (e.stack.split('\n')[1] || '').trim() : '')));
  page.on('console', m => { if (m.type() === 'error') errors.push(`[${currentSection || 'boot'}] CONSOLE: ` + m.text().split('\n')[0]); });
  if (!urlArg) console.log(`serving the atlas (vite dev server) on :${PORT}`);
  console.log(`target: ${BASE}\n`);

  // The first-run character prompt (TODO #24) overlays the viewport, so it would
  // block every other section. Answer it once here — the `characters` section
  // clears the flag itself to exercise the prompt.
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => localStorage.setItem('dw.charPrompted', '1'));

  fs.mkdirSync('cache/shots-ui', { recursive: true });

  for (const s of sections) {
    currentSection = s;
    if (s === 'smoke') await secSmoke();
    else if (s === 'starter') await secStarter();
    else if (s === 'panel') await secPanel();
    else if (s === 'panelcodex') await secPanelCodex();
    else if (s === 'edits') await secEdits();
    else if (s === 'undo') await secUndo();
    else if (s === 'layouts') await secLayouts();
    else if (s === 'tours') await secTours();
    else if (s === 'route') await secRoute();
    else if (s === 'options') await secOptions();
    else if (s === 'quests') await secQuests();
    else if (s === 'characters') await secCharacters();
    else if (s === 'mobile') await secMobile();
    else if (s === 'maplinks') await secMaplinks();
    else if (s === 'webmcp') await secWebmcp();
  }
} catch (e) {
  console.error('SUITE ERROR:', e.message);
  if (page) await page.screenshot({ path: 'cache/shots-ui/error.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
}

console.log('\n──────────────────────────────');
const failed = results.filter(r => !r.pass);
for (const r of results) if (!r.pass) console.log(`FAIL ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
console.log(`${results.length - failed.length}/${results.length} checks passed` + (failed.length ? ` — ${failed.length} FAILED` : ''));
if (errors.length) {
  console.log('\npage errors:');
  for (const e of [...new Set(errors)]) console.log('  ' + e);
  process.exitCode = 1;
}
if (failed.length) process.exitCode = 1;
