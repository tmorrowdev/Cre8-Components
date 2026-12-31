/**
 * Things connected to things, drawn with D3: `web` is a force-directed network,
 * `flow` a Sankey diagram whose loops run back underneath. public/site.js loads
 * the built file (npm run build) the first time a page needs it.
 *
 * What a person points at is a CSS class; what the data changes is a named D3
 * transition. Kept apart, one never cuts the other off.
 */

import { drag, easeBackOut, easeCubicInOut, easeCubicOut, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, max, scaleSqrt, select, timer } from 'd3';
import { sankey, sankeyJustify } from 'd3-sankey';
// Adds .transition() to selections. Named here because the bundler drops it from d3 as unused.
import 'd3-transition';

const HEIGHTS = [0, 300, 460, 620];
const MOVE = 700;
const COLORS = 6;
const BAR = 14;
/** Narrower than this, a flow runs down the page. */
const NARROW = 560;
const PULSES = 70;
const SPEED = 70;
/** The furthest a node is pushed in one step, in pixels. */
const CALM = 9;

const CSS = `
:host{display:block;padding:12px;color:var(--links-ink,var(--cre8-color-content-default));font-family:inherit;background:var(--links-ground,var(--cre8-color-bg-default));border-radius:var(--links-round,var(--cre8-border-radius-container))}
.frame{position:relative}
svg{display:block;width:100%;overflow:visible;touch-action:pan-y}
.link{fill:none;stroke:var(--links-line,var(--cre8-color-content-subtle));transition:stroke-opacity .2s}
.web .link{stroke-linecap:round;stroke-opacity:var(--strength,.4)}
.flow .link{stroke:none;opacity:.32;transition:opacity .2s}.flow .link.back{fill:none!important}.spine{fill:none;stroke:none;pointer-events:none}
.node{cursor:pointer;outline:none;transition:opacity .2s}
.web .node{cursor:grab}.web .node:active{cursor:grabbing}
.shape{stroke:var(--links-ground,var(--cre8-color-bg-default));stroke-width:1.5}
.node:focus-visible .shape,.node.pinned .shape{stroke:var(--links-ink,var(--cre8-color-content-default));stroke-width:2.5}
text{font-size:12px;font-weight:500;fill:currentColor;paint-order:stroke;stroke:var(--links-ground,var(--cre8-color-bg-default));stroke-width:3.5px;stroke-linejoin:round;pointer-events:none}
.amount{font-weight:400;font-variant-numeric:tabular-nums}
.pulse{pointer-events:none;transition:opacity .2s}
.dim.node{opacity:.15}.web .dim.link{stroke-opacity:.05}.flow .dim.link{opacity:.07}.dim.pulse{opacity:.08}
.lit.link{stroke-opacity:.8!important}.flow .lit.link{opacity:.6}
.tip{position:absolute;top:0;left:0;z-index:2;max-width:260px;padding:8px 12px;font-size:13px;line-height:1.45;pointer-events:none;color:inherit;background:var(--links-ground,var(--cre8-color-bg-default));border:1px solid var(--links-edge,var(--cre8-color-border-default));border-radius:var(--links-round,var(--cre8-border-radius-small));opacity:0;transition:opacity .15s}
.tip.on{opacity:1}.tip b{display:block;font-weight:600}.tip div{font-variant-numeric:tabular-nums}
.none{position:absolute;inset:0;display:grid;place-items:center;margin:0;font-size:14px;opacity:0;pointer-events:none;transition:opacity .3s}.none.on{opacity:1}
.foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;min-height:32px;margin-top:8px;font-size:13px}
.key{display:inline-flex;align-items:center;gap:6px}.key i{width:10px;height:10px;border-radius:50%}
button{margin-left:auto;padding:4px 10px;font:inherit;color:inherit;cursor:pointer;background:none;border:1px solid var(--links-edge,var(--cre8-color-border-strong));border-radius:var(--links-round,var(--cre8-border-radius-small))}
button:focus-visible{outline:2px solid var(--cre8-focus-ring-color,var(--cre8-color-border-active-outline));outline-offset:2px}
`;

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const count = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const nameOf = (thing) => String(thing?.name ?? thing?.id ?? thing?.title ?? thing?.label ?? (typeof thing === 'object' ? '' : (thing ?? '')));

/** Rows to a graph: repeated pairs are added up, and rows missing an end or an amount are left out. */
export function tidy(form, rows = [], things = []) {
  const nodes = new Map();
  const links = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { id, in: 0, out: 0, near: new Set() });
    return nodes.get(id);
  };
  for (const thing of things ?? []) {
    const id = nameOf(thing);
    if (id) Object.assign(node(id), { kind: thing.kind ?? thing.type ?? thing.group, about: thing.about ?? thing.description });
  }
  for (const row of rows ?? []) {
    const [from, to] = [row?.from, row?.to].map((end) => (end === null || end === undefined ? '' : nameOf(end)));
    const amount = row?.amount === undefined || row.amount === null ? 1 : Number(row.amount);
    if (!from || !to || !(amount > 0) || !Number.isFinite(amount)) continue;
    if (form === 'web' && from === to) {
      node(from);
      continue;
    }
    // In a web, a to b and b to a are the same tie.
    const [a, b] = form === 'web' && from > to ? [to, from] : [from, to];
    const key = JSON.stringify([a, b]);
    const link = links.get(key) ?? { key, from: a, to: b, amount: 0 };
    link.amount += amount;
    links.set(key, link);
    node(a).out += amount;
    node(b).in += amount;
    node(a).near.add(b);
    node(b).near.add(a);
  }
  return { nodes: [...nodes.values()], links: [...links.values()].sort((a, b) => b.amount - a.amount) };
}

/** Links that would close a loop. The heaviest ones are placed first, so loops run along the lightest. */
export function loops(links) {
  const next = new Map();
  const reaches = (from, to, seen = new Set()) => from === to || (!seen.has(from) && (seen.add(from), [...(next.get(from) ?? [])].some((n) => reaches(n, to, seen))));
  const back = new Set();
  for (const link of links) {
    if (reaches(link.to, link.from)) back.add(link.key);
    else next.set(link.from, (next.get(link.from) ?? new Set()).add(link.to));
  }
  return back;
}

/** Where everything in a flow goes: left to right, or top to bottom when there is no width for that. */
export function layFlow({ nodes, links }, wide, high, down = false) {
  if (!nodes.length) return { nodes: [], links: [] };
  // Worked out as if it ran left to right; `at` turns each point when it runs down.
  const [width, height] = down ? [high, wide] : [wide, high];
  const at = (x, y) => (down ? `${y},${x}` : `${x},${y}`);
  const back = loops(links);
  const forward = links.filter((l) => !back.has(l.key));
  const returning = links.filter((l) => back.has(l.key));
  const lane = returning.length ? Math.min(22, (height * 0.3) / returning.length) : 0;
  const side = returning.length ? 34 : 2;
  const ends = down ? [Math.max(side, 6), Math.max(side, 6)] : [side, side];
  const floor = height - (returning.length ? returning.length * lane + 14 : 4);
  const most = max(nodes, (n) => Math.max(n.in, n.out)) || 0;
  const graph = sankey()
    .nodeId((d) => d.id)
    .nodeAlign(sankeyJustify)
    .nodeWidth(BAR)
    .nodePadding(26)
    .extent([[ends[0], down ? 4 : 8], [Math.max(ends[0] + 40, width - ends[1]), floor]])({
    // Loops count towards a node's size, so nothing it holds is left out.
    nodes: nodes.map((n) => ({ ...n, fixedValue: Math.max(n.in, n.out) || most / 50 || 1 })),
    links: forward.map((l) => ({ ...l, source: l.from, target: l.to, value: l.amount })),
  });
  // A single column has no width to share out, which d3-sankey divides by.
  for (const n of graph.nodes) if (!Number.isFinite(n.x0)) [n.x0, n.x1] = [ends[0], ends[0] + BAR];
  // With nothing flowing there is no scale, so things are just markers.
  if (!most) for (const n of graph.nodes) n.y1 = Math.min(n.y1, n.y0 + 40);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const tallest = max(graph.nodes, (n) => n.fixedValue) || 1;
  const scale = (max(graph.nodes, (n) => (n.fixedValue === tallest ? n.y1 - n.y0 : 0)) || 0) / tallest;
  const placed = graph.links.map((l) => {
    const [x0, x1] = [l.source.x1, l.target.x0];
    const mid = (x0 + x1) / 2;
    const thick = Math.max(1.5, l.width);
    const [a, b, c, d] = [l.y0 - thick / 2, l.y1 - thick / 2, l.y1 + thick / 2, l.y0 + thick / 2];
    return {
      key: l.key, from: l.from, to: l.to, amount: l.amount, thick, layer: l.source.layer, ends: [x0, x1],
      // A filled shape: a stroke this wide would fold over itself on a tight curve.
      d: `M${at(x0, a)}C${at(mid, a)} ${at(mid, b)} ${at(x1, b)}L${at(x1, c)}C${at(mid, c)} ${at(mid, d)} ${at(x0, d)}Z`,
      spine: `M${at(x0, l.y0)}C${at(mid, l.y0)} ${at(mid, l.y1)} ${at(x1, l.y1)}`,
    };
  });
  const used = { out: new Map(), in: new Map() };
  returning.forEach((l, i) => {
    const [a, b] = [byId.get(l.from), byId.get(l.to)];
    const thick = clamp(l.amount * scale, 1.5, lane - 5);
    // Loops leave and arrive at the lower edge, nearest the way round.
    const end = (n, taken) => {
      const below = taken.get(n.id) ?? 0;
      taken.set(n.id, below + thick);
      return Math.max(n.y1 - below - thick / 2, n.y0 + Math.min(thick, n.y1 - n.y0) / 2);
    };
    const [y0, y1] = [end(a, used.out), end(b, used.in)];
    const low = floor + 14 + i * lane + thick / 2;
    // A hair of slope: a perfectly level line has no height, and some browsers then drop its gradient.
    const d = `M${at(a.x1, y0)}C${at(a.x1 + 32, y0)} ${at(a.x1 + 32, low)} ${at(a.x1, low)}L${at(b.x0, low + 0.01)}C${at(b.x0 - 32, low)} ${at(b.x0 - 32, y1)} ${at(b.x0, y1)}`;
    placed.push({ key: `back ${l.key}`, from: l.from, to: l.to, amount: l.amount, back: true, thick, layer: a.layer, ends: [a.x1, b.x0], d, spine: d });
  });
  if (down) for (const n of graph.nodes) [n.x0, n.y0, n.x1, n.y1] = [n.y0, n.x0, n.y1, n.x1];
  return { nodes: graph.nodes, links: placed, last: max(graph.nodes, (n) => n.layer) };
}

/** @param {ShadowRoot} root @param {{ still?: boolean }} [options]  still: the person asked for less motion */
export function drawLinks(root, { still = false } = {}) {
  root.innerHTML = `<style>${CSS}</style><div class="frame"><svg><defs></defs><g class="links"></g><g class="spines"></g><g class="pulses"></g><g class="nodes"></g></svg><p class="none">Nothing connects here</p><div class="tip"></div></div><div class="foot"></div>`;
  const $ = (selector) => root.querySelector(selector);
  const [frame, svg, foot, tip] = [$('.frame'), select($('svg')), $('.foot'), $('.tip')];
  const layers = { defs: svg.select('defs'), links: svg.select('.links'), spines: svg.select('.spines'), pulses: svg.select('.pulses'), nodes: svg.select('.nodes') };
  const time = (ms) => (still ? 0 : ms);

  let now = { form: '', nodes: [], links: [], unit: '' };
  let data;
  let width = 0;
  let pointed;
  let pinned;
  let dragging = false;
  let playing = !still;
  let settled = 0;
  let clock;
  let pulses = [];
  const colors = new Map();
  const colorOf = (key) => {
    if (!colors.has(key)) colors.set(key, `var(--links-${(colors.size % COLORS) + 1},var(--cre8-chart-${(colors.size % COLORS) + 1}))`);
    return colors.get(key);
  };
  const fill = (n) => (now.kinds.length ? colorOf(n.kind ?? 'Other') : now.form === 'flow' ? colorOf(n.id) : 'var(--links-1,var(--cre8-chart-1))');
  const amount = (n) => `${count(n)}${now.unit ? ` ${now.unit}` : ''}`;

  // ── pointing ─────────────────────────────────────────────────────────

  function light() {
    const on = pointed ?? (pinned ? { node: pinned } : undefined);
    const node = on?.node && now.nodes.find((n) => n.id === on.node);
    const near = on?.link ? new Set([on.link.from, on.link.to]) : new Set(node ? [node.id, ...node.near] : []);
    const lit = (l) => (on?.link ? l.key === on.link.key : l.from === node?.id || l.to === node?.id);
    const any = Boolean(on?.link || node);
    layers.nodes.selectAll('.node').classed('dim', (n) => any && !near.has(n.id)).classed('pinned', (n) => n.id === pinned).attr('aria-pressed', (n) => String(n.id === pinned));
    layers.links.selectAll('.link').classed('dim', (l) => any && !lit(l)).classed('lit', (l) => any && lit(l));
    layers.pulses.selectAll('.pulse').classed('dim', (p) => any && !lit(p.link));
  }

  function point(on, event) {
    if (dragging) return;
    pointed = on;
    light();
    if (!on) return tip.classList.remove('on');
    const line = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
    if (on.link) tip.replaceChildren(line('b', `${on.link.from} ${now.form === 'web' ? 'and' : 'to'} ${on.link.to}`), line('div', amount(on.link.amount)), ...(on.link.back ? [line('div', 'Goes back')] : []));
    else tip.replaceChildren(...describe(now.nodes.find((n) => n.id === on.node)).map((text, i) => line(i ? 'div' : 'b', text)));
    tip.classList.add('on');
    follow(event, on.node);
  }

  function follow(event, id) {
    const box = frame.getBoundingClientRect();
    const n = id && now.nodes.find((x) => x.id === id);
    const at = event?.clientX !== undefined && event.type !== 'focus' ? [event.clientX - box.left, event.clientY - box.top] : now.form === 'web' ? [n.x, n.y] : [n.x1, n.y0];
    const { offsetWidth: w, offsetHeight: h } = tip;
    const x = at[0] + 16 + w > width ? at[0] - w - 16 : at[0] + 16;
    tip.style.transform = `translate(${Math.max(0, x)}px,${clamp(at[1] - h / 2, 0, Math.max(0, now.height - h))}px)`;
  }

  /** A node in words, for the tooltip and for screen readers. */
  function describe(n) {
    const own = now.links.filter((l) => l.from === n.id || l.to === n.id);
    const other = (l) => (l.from === n.id ? l.to : l.from);
    const most = own.slice().sort((a, b) => b.amount - a.amount).slice(0, 3);
    const sums = now.form === 'web' ? [`${own.length} ${own.length === 1 ? 'connection' : 'connections'}`] : [n.in ? `${amount(n.in)} in` : '', n.out ? `${amount(n.out)} out` : ''];
    return [n.id, n.kind && String(n.kind), n.about && String(n.about), ...sums, ...most.map((l) => `${now.form === 'web' ? '' : l.from === n.id ? 'to ' : 'from '}${other(l)}: ${amount(l.amount)}`)].filter(Boolean);
  }

  function listen(nodes) {
    nodes
      .attr('role', 'button')
      .on('pointerenter', (event, n) => event.pointerType !== 'touch' && point({ node: n.id }, event))
      .on('pointermove', (event, n) => pointed && !dragging && follow(event, n.id))
      .on('pointerleave', () => point())
      .on('focus', (event, n) => event.currentTarget.matches(':focus-visible') && point({ node: n.id }, event))
      .on('blur', () => point())
      .on('click', (event, n) => {
        event.stopPropagation();
        pinned = pinned === n.id ? undefined : n.id;
        light();
      })
      .on('keydown', (event, n) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (event.key === 'Enter' || event.key === ' ') pinned = pinned === n.id ? undefined : n.id;
        else if (event.key === 'Escape') pinned = undefined;
        else if (!step) return;
        event.preventDefault();
        if (step) {
          const all = layers.nodes.selectAll('.node:not(.leaving)').nodes();
          reach(all[(all.indexOf(event.currentTarget) + step + all.length) % all.length]).focus();
        }
        light();
      });
  }
  /** One node is in the tab order; the arrow keys move between them. */
  const reach = (el) => {
    layers.nodes.selectAll('.node').attr('tabindex', -1);
    el?.setAttribute('tabindex', '0');
    return el;
  };
  svg.on('click', () => {
    pinned = undefined;
    light();
  });

  const hoverLink = (links) => links.on('pointerenter', (event, l) => event.pointerType !== 'touch' && point({ link: l }, event)).on('pointermove', (event) => pointed && follow(event)).on('pointerleave', () => point());

  /** Leaves on its own transition, so something that comes back in time is simply kept. */
  const leave = (gone) => {
    gone.classed('leaving', true).attr('tabindex', null).transition('presence').duration(time(300)).style('opacity', 0).remove();
  };
  const stay = (kept) => {
    // Inline opacity would outrank the dimming, so it goes once something is fully back.
    const back = kept.filter(function () {
      return this.classList.contains('leaving') || this.style.opacity !== '';
    });
    back.classed('leaving', false).transition('presence').duration(time(300)).style('opacity', 1).on('end', function () {
      select(this).style('opacity', null);
    });
  };

  // ── web ──────────────────────────────────────────────────────────────

  const places = new Map();
  /** True while the first layout is worked out, before anyone sees it. */
  let settling = false;
  const simulation = forceSimulation().stop();
  const hold = drag()
    .container(() => svg.node())
    .on('start', (event, n) => {
      dragging = true;
      tip.classList.remove('on');
      pointed = { node: n.id };
      light();
      [n.fx, n.fy] = [n.x, n.y];
    })
    .on('drag', (event, n) => {
      if (!still) simulation.alphaTarget(0.3).restart();
      [n.fx, n.fy] = [clamp(event.x, n.r, width - n.r), clamp(event.y, n.r, now.height - n.r - 16)];
      if (still) {
        [n.x, n.y] = [n.fx, n.fy];
        tick();
      }
    })
    .on('end', (event, n) => {
      dragging = false;
      simulation.alphaTarget(0);
      n.fx = n.fy = null;
      if (event.sourceEvent?.pointerType === 'touch') point();
    });

  function tick() {
    for (const n of now.nodes) {
      const side = Math.min(Math.max(n.r + 4, n.id.length * 3.4), width / 2);
      n.x = clamp(n.x, side, width - side);
      n.y = clamp(n.y, n.r + 4, Math.max(n.r + 4, now.height - n.r - 20));
    }
    layers.links.selectAll('.link').attr('d', (l) => `M${l.source.x},${l.source.y}L${l.target.x},${l.target.y}`);
    layers.nodes.selectAll('.node').attr('transform', (n) => `translate(${n.x},${n.y})`);
  }
  simulation.on('tick', tick);

  function web(graph, fresh) {
    const { height } = now;
    const heaviest = max(graph.links, (l) => l.amount) || 1;
    const size = scaleSqrt([0, max(graph.nodes, (n) => n.in + n.out) || 1], [5, clamp(width / 26, 12, 30)]);
    // The same objects carry on, so everything moves from where it is.
    now.nodes = graph.nodes.map((n) => {
      const kept = places.get(n.id);
      const next = Object.assign(kept ?? {}, n, { r: size(n.in + n.out) });
      places.set(n.id, next);
      return next;
    });
    now.nodes.forEach((n, i) => {
      if (n.x !== undefined) return;
      const beside = [...n.near].map((id) => places.get(id)).find((p) => p?.x !== undefined);
      const angle = i * 2.4;
      [n.x, n.y] = beside && !fresh ? [beside.x + Math.cos(angle) * 30, beside.y + Math.sin(angle) * 30] : [width / 2 + Math.cos(angle) * 12 * Math.sqrt(i + 1), height / 2 + Math.sin(angle) * 8 * Math.sqrt(i + 1)];
    });
    for (const id of places.keys()) if (!graph.nodes.some((n) => n.id === id)) places.delete(id);
    now.links = graph.links.map((l) => ({ ...l, source: places.get(l.from), target: places.get(l.to) }));

    const room = Math.sqrt((width * height) / Math.max(now.nodes.length, 1));
    simulation
      .nodes(now.nodes)
      .force('links', forceLink(now.links).distance(room * 0.9).strength((l) => (0.06 + 0.4 * (l.amount / heaviest)) / Math.sqrt(Math.min(l.source.near.size, l.target.near.size) || 1)))
      .force('apart', forceManyBody().strength(-room * 9))
      .force('collide', forceCollide((n) => n.r + clamp(n.id.length * 2.6, 12, 38)).strength(0.8))
      .force('x', forceX(width / 2).strength(0.07 * Math.min(1, height / width) ** 1.5))
      .force('y', forceY(height / 2 - 8).strength(0.09))
      // Last, so nothing is ever thrown: a new arrival pushes its neighbours aside gently.
      .force('calm', () => {
        if (!settling) for (const n of now.nodes) [n.vx, n.vy] = [clamp(n.vx, -CALM, CALM), clamp(n.vy, -CALM, CALM)];
      })
      .alphaDecay(0.035);

    const wait = (i) => (fresh ? Math.min(i * 45, 900) : 0);
    const wide = (l) => 1 + 7 * Math.sqrt(l.amount / heaviest);
    const place = new Map(now.nodes.slice().sort((a, b) => b.r - a.r).map((n, i) => [n.id, i]));
    layers.links
      .selectAll('.link')
      .data(now.links, (l) => l.key)
      .join(
        (enter) => {
          const line = enter.append('path').attr('class', 'link').attr('stroke-width', wide).call(hoverLink);
          trace(line, (l) => wait(Math.max(place.get(l.from), place.get(l.to))) + (fresh ? 250 : 150), 550);
          return line;
        },
        (update) => {
          stay(update);
          update.transition('size').duration(time(MOVE)).attr('stroke-width', wide);
          return update;
        },
        (exit) => leave(exit)
      )
      .style('--strength', (l) => (0.18 + 0.5 * (l.amount / heaviest)).toFixed(2));

    layers.nodes
      .selectAll('.node')
      .data(now.nodes, (n) => n.id)
      .join(
        (enter) => {
          const g = enter.append('g').attr('class', 'node').attr('tabindex', -1).call(listen).call(hold);
          g.append('circle').attr('class', 'shape').attr('r', 0);
          g.append('text').attr('text-anchor', 'middle').attr('y', (n) => n.r + 15).style('opacity', 0).text((n) => n.id);
          g.select('circle').transition('size').delay((n) => time(wait(place.get(n.id)))).duration(time(600)).ease(easeBackOut.overshoot(1.4)).attr('r', (n) => n.r);
          g.select('text').transition('size').delay((n) => time(wait(place.get(n.id)) + 200)).duration(time(400)).style('opacity', 1);
          return g;
        },
        (update) => {
          stay(update);
          update.select('circle').transition('size').duration(time(MOVE)).ease(easeCubicOut).attr('r', (n) => n.r);
          update.select('text').transition('size').duration(time(MOVE)).attr('y', (n) => n.r + 15).style('opacity', 1);
          return update;
        },
        (exit) => {
          exit.select('circle').transition('size').duration(time(300)).attr('r', 0);
          leave(exit);
        }
      )
      .select('circle')
      .style('fill', fill);

    if (fresh || still) {
      settling = true;
      simulation.stop().alpha(1).tick(320);
      settling = false;
      tick();
    } else {
      tick();
      simulation.alpha(0.45).restart();
    }
  }

  /** A line draws itself from its start. */
  function trace(lines, delay, duration) {
    if (still) return;
    lines
      .attr('pathLength', 1)
      .attr('stroke-dasharray', '1 1')
      .attr('stroke-dashoffset', 1)
      .style('opacity', 0)
      .transition('draw')
      .delay(delay)
      .duration(duration)
      .ease(easeCubicInOut)
      .attr('stroke-dashoffset', 0)
      .on('start', function () {
        select(this).style('opacity', null);
      })
      .on('end', function () {
        select(this).attr('stroke-dasharray', null).attr('stroke-dashoffset', null).attr('pathLength', null);
      });
  }

  /** A band is uncovered from its start. */
  function reveal(bands, delay, duration, down) {
    if (still) return;
    const hidden = down ? 'inset(0% 0% 100% 0%)' : 'inset(0% 100% 0% 0%)';
    bands
      .style('clip-path', hidden)
      .transition('draw')
      .delay(delay)
      .duration(duration)
      .ease(easeCubicInOut)
      .styleTween('clip-path', () => (t) => hidden.replace('100%', `${(1 - t) * 100}%`))
      .on('end', function () {
        select(this).style('clip-path', null);
      });
  }

  // ── flow ─────────────────────────────────────────────────────────────

  function flow(graph, fresh) {
    const down = width < NARROW;
    const laid = layFlow(graph, width, now.height, down);
    now.nodes = laid.nodes;
    now.links = laid.links;
    const after = (layer) => (fresh ? layer * 320 : 0);
    // Along the flow a bar is always as thick; across it, its length is its amount.
    const [long, thickness] = down ? ['width', 'height'] : ['height', 'width'];
    const start = down ? 'x' : 'y';
    const length = (n) => Math.max(3, down ? n.x1 - n.x0 : n.y1 - n.y0);
    const byId = new Map(now.nodes.map((n) => [n.id, n]));
    settled = performance.now() + time(MOVE + 100);

    // A link runs from its start's colour to its end's.
    const blend = layers.defs.selectAll('linearGradient').data(now.links, (l) => l.key).join((enter) => {
      const g = enter.append('linearGradient').attr('gradientUnits', 'userSpaceOnUse');
      g.append('stop').attr('offset', '10%');
      g.append('stop').attr('offset', '90%');
      return g;
    });
    blend.attr('id', (l) => `blend-${btoa(encodeURIComponent(l.key)).replace(/\W/g, '_')}`);
    for (const [name, value] of [['1', (l) => l.ends[0]], ['2', (l) => l.ends[1]]]) blend.attr(`x${name}`, down ? 0 : value).attr(`y${name}`, down ? value : 0);
    blend.select('stop:first-child').style('stop-color', (l) => fill(byId.get(l.from)));
    blend.select('stop:last-child').style('stop-color', (l) => fill(byId.get(l.to)));
    const paint = new Map(blend.nodes().map((g) => [select(g).datum().key, `url(#${g.id})`]));

    const follows = (lines, to) => lines.transition('move').duration(time(MOVE)).ease(easeCubicInOut).attr('d', to);
    layers.links
      .selectAll('.link')
      .data(now.links, (l) => l.key)
      .join(
        (enter) => {
          const line = enter.append('path').attr('class', (l) => `link${l.back ? ' back' : ''}`).attr('d', (l) => l.d).attr('stroke-width', (l) => (l.back ? l.thick : null)).call(hoverLink);
          const delay = (l) => after(l.layer) + (l.back ? 500 : 200);
          trace(line.filter((l) => l.back), delay, 750);
          reveal(line.filter((l) => !l.back), delay, 750, down);
          return line;
        },
        (update) => {
          stay(update);
          follows(update, (l) => l.d).attr('stroke-width', (l) => (l.back ? l.thick : null));
          return update;
        },
        (exit) => leave(exit)
      )
      .style('fill', (l) => (l.back ? null : paint.get(l.key)))
      .style('stroke', (l) => (l.back ? paint.get(l.key) : null));
    layers.spines
      .selectAll('.spine')
      .data(now.links, (l) => l.key)
      .join(
        (enter) => enter.append('path').attr('class', 'spine').attr('d', (l) => l.spine),
        (update) => {
          follows(update, (l) => l.spine);
          return update;
        }
      );

    // Words sit beside a bar on the side with room: inward from both ends.
    const inward = (n) => (down ? n.layer < laid.last || !laid.last : n.x0 < width / 2);
    const words = (text) => {
      if (down) text.attr('x', (n) => length(n) / 2).attr('y', (n) => (inward(n) ? BAR + 14 : -20));
      else text.attr('x', (n) => (inward(n) ? BAR + 8 : -8)).attr('y', (n) => length(n) / 2 + 4);
    };
    const nodes = layers.nodes
      .selectAll('.node')
      .data(now.nodes, (n) => n.id)
      .join(
        (enter) => {
          const g = enter.append('g').attr('class', 'node').attr('tabindex', -1).attr('transform', (n) => `translate(${n.x0},${n.y0})`).style('opacity', 0).call(listen);
          g.append('rect').attr('class', 'shape').attr('rx', 3).attr(start, (n) => length(n) / 2).attr(long, 0);
          const text = g.append('text').call(words);
          text.append('tspan').attr('class', 'name').text((n) => n.id);
          text.append('tspan').attr('class', 'amount');
          g.transition('presence').delay((n) => time(after(n.layer))).duration(time(400)).style('opacity', 1).on('end', function () {
            select(this).style('opacity', null);
          });
          g.select('rect').transition('size').delay((n) => time(after(n.layer))).duration(time(600)).ease(easeCubicOut).attr(start, 0).attr(long, length);
          return g;
        },
        (update) => {
          stay(update);
          const move = (s, name) => s.transition(name).duration(time(MOVE)).ease(easeCubicInOut);
          move(update, 'move').attr('transform', (n) => `translate(${n.x0},${n.y0})`);
          move(update.select('rect'), 'size').attr(start, 0).attr(long, length);
          move(update.select('text'), 'size').call(words);
          return update;
        },
        (exit) => leave(exit)
      );
    nodes.select('rect').attr(thickness, BAR).style('fill', fill);
    nodes.select('text').attr('text-anchor', (n) => (down ? 'middle' : inward(n) ? 'start' : 'end'));
    const amounts = nodes.select('.amount').text((n) => count(Math.max(n.in, n.out)));
    if (down) amounts.attr('x', (n) => length(n) / 2).attr('dx', null).attr('dy', 13);
    else amounts.attr('x', null).attr('dx', 6).attr('dy', null);

    const total = now.links.reduce((sum, l) => sum + l.amount, 0) || 1;
    pulses = now.links.flatMap((link) => Array.from({ length: clamp(Math.round((PULSES * link.amount) / total), 1, 14) }, (_, i, all = clamp(Math.round((PULSES * link.amount) / total), 1, 14)) => ({ key: `${link.key} ${i}`, link, start: (i + ((i * 0.618) % 1) * 0.5) / all, across: ((i * 0.618 + 0.3) % 1) - 0.5 })));
    layers.pulses
      .selectAll('.pulse')
      .data(pulses, (p) => p.key)
      .join((enter) => enter.append('circle').attr('class', 'pulse').attr('r', 0).call((dots) => dots.transition('presence').delay((p) => time(after(p.link.layer) + 900)).duration(400).attr('r', (p) => clamp(p.link.thick / 5, 1.6, 3.5))))
      .style('fill', (p) => fill(byId.get(p.link.from)));
  }

  /** Pulses run along the lines as they are drawn right now, so they stay on them while the lines move. */
  let elapsed = 0;
  let last;
  function run(t) {
    const step = Math.min(t - (last ?? t), 100);
    last = t;
    elapsed += step;
    const moving = performance.now() < settled;
    const lines = new Map();
    layers.spines.selectAll('.spine').each(function (l) {
      if (!this.getTotalLength) return;
      if (moving || this.along === undefined || this.of !== l) [this.along, this.of] = [this.getTotalLength(), l];
      lines.set(l.key, this);
    });
    layers.pulses.selectAll('.pulse').each(function (p) {
      const line = lines.get(p.link.key);
      if (!line?.along) return;
      const at = line.getPointAtLength((((elapsed / 1000) * SPEED) / line.along + p.start) % 1 * line.along);
      const across = p.across * Math.max(0, p.link.thick - 5);
      this.setAttribute('cx', at.x + (width < NARROW ? across : 0));
      this.setAttribute('cy', at.y + (width < NARROW ? 0 : across));
    });
  }
  function play() {
    clock?.stop();
    last = clock = undefined;
    if (playing && now.form === 'flow' && now.links.length) clock = timer(run);
    layers.pulses.style('display', playing || elapsed ? null : 'none');
  }

  // ── both ─────────────────────────────────────────────────────────────

  function below() {
    const keys = now.kinds.map((kind) => {
      const key = Object.assign(document.createElement('span'), { className: 'key' });
      const dot = document.createElement('i');
      dot.style.background = colorOf(kind);
      key.append(dot, String(kind));
      return key;
    });
    let button = foot.querySelector('button');
    if (now.form !== 'flow') button = null;
    else if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.addEventListener('click', () => {
        playing = !playing;
        button.textContent = playing ? 'Pause motion' : 'Play motion';
        play();
      });
    }
    if (button) button.textContent = playing ? 'Pause motion' : 'Play motion';
    // The button keeps its place in the page, so it keeps the focus.
    for (const old of foot.querySelectorAll('.key')) old.remove();
    foot.prepend(...keys);
    if (!button) foot.querySelector('button')?.remove();
    else if (!button.isConnected) foot.append(button);
    foot.hidden = !foot.childElementCount;
  }

  function update(next = data) {
    if (!next) return;
    data = next;
    width = frame.clientWidth || width || 640;
    const height = HEIGHTS[clamp(next.size ?? 2, 1, 3)];
    const fresh = now.form !== next.form || !now.nodes.length;
    if (now.form !== next.form) {
      simulation.stop();
      places.clear();
      for (const layer of Object.values(layers)) layer.selectAll('*').interrupt().remove();
      frame.className = `frame ${next.form}`;
    }
    const graph = tidy(next.form, next.links, next.things);
    // Colours are given out over everything the page has shown, so a filter never changes them.
    now = { form: next.form, unit: next.unit ?? '', height, kinds: [...new Set(graph.nodes.filter((n) => n.kind).map((n) => n.kind))], nodes: graph.nodes, links: graph.links };
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('height', height).attr('role', 'group');
    if (pinned && !graph.nodes.some((n) => n.id === pinned)) pinned = undefined;
    if (pointed) point();
    (next.form === 'flow' ? flow : web)(graph, fresh);
    if (next.form !== 'flow') pulses = [];
    $('.none').classList.toggle('on', !graph.nodes.length);
    const top = graph.links[0];
    svg.attr('aria-label', `${next.label ? `${next.label}. ` : ''}${graph.nodes.length} ${graph.nodes.length === 1 ? 'thing' : 'things'}, ${graph.links.length} ${graph.links.length === 1 ? 'connection' : 'connections'}.${top ? ` Strongest: ${top.from} and ${top.to}, ${amount(top.amount)}.` : ''}`);
    const all = layers.nodes.selectAll('.node:not(.leaving)').attr('aria-label', (n) => describe(n).join('. ')).nodes();
    if (!all.some((el) => el.getAttribute('tabindex') === '0')) reach(all[0]);
    light();
    below();
    play();
  }

  let resizing;
  const watch = new ResizeObserver(() => {
    if (!data || Math.abs(frame.clientWidth - width) < 2) return;
    clearTimeout(resizing);
    resizing = setTimeout(() => update(), 80);
  });
  watch.observe(frame);

  return {
    update,
    close() {
      clearTimeout(resizing);
      watch.disconnect();
      simulation.stop();
      clock?.stop();
      for (const layer of Object.values(layers)) layer.selectAll('*').interrupt();
    },
  };
}
