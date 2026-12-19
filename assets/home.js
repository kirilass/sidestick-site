(() => {
'use strict';
window.cockpit = true;
const root = document.documentElement;
const $ = (s, e = document) => e && e.querySelector(s), $$ = (s, e = document) => (e ? [...e.querySelectorAll(s)] : []);
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const reduce = matchMedia('(prefers-reduced-motion: reduce)'), hover = matchMedia('(hover: hover)');
const phoneMQ = matchMedia('(max-width: 700px), (max-width: 900px) and (orientation: portrait)');
let tel = false;
const nav = $('#nav'), mb = $('.menu-btn', nav);
const menu = (open) => { nav.classList.toggle('open', open); mb.setAttribute('aria-expanded', String(open)); mb.setAttribute('aria-label', open ? 'Close menu' : 'Menu'); };
if (mb) {
mb.addEventListener('click', () => menu(!nav.classList.contains('open')));
$$('#menu a', nav).forEach((a) => a.addEventListener('click', () => menu(false)));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { menu(false); mb.focus(); } });
}
const chain = $('#chain'), hint = $('#hint');
$$('.opt', chain).forEach((o) => o.addEventListener('click', () => {
if (chain.classList.contains('done')) return;
if (o.dataset.ok !== '1') o.classList.add('wrong');
$('.opt[data-ok="1"]', chain).classList.add('right');
chain.classList.add('done');
hint.textContent = !tel ? 'The explanation is below.' : o.dataset.ok === '1' ? 'That is correct. The explanation is below.' : 'Not this time. The explanation is below.';
$$('.opt', chain).forEach((x) => x.setAttribute('aria-disabled', 'true'));
}));
const P = $$('#pl button'), go = $('#go'), note = go && go.nextElementSibling, offer = go ? go.getAttribute('href') : '';
const pick = (b) => {
P.forEach((x) => { x.setAttribute('aria-checked', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
if (!go) return;
go.textContent = `Continue with ${b.dataset.n}`;
go.href = offer.replace(/12m$/, `${b.dataset.m}m`);
note.textContent = `You pay ${b.dataset.p} now, then every ${b.dataset.m === '1' ? 'month' : b.dataset.n}. You can cancel at any time.`;
};
P.forEach((b, i) => {
b.addEventListener('click', () => pick(b));
b.addEventListener('keydown', (e) => {
const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
if (!d) return;
e.preventDefault();
const n = P[(i + d + P.length) % P.length];
pick(n); n.focus();
});
});
if (P.length) pick(P.find((b) => b.getAttribute('aria-checked') === 'true') || P[P.length - 1]);
const live = new Set();
let last = 0, raf = 0;
const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
const tick = (n) => { const dt = Math.min(.05, (n - last) / 1000); last = n; for (const s of [...live]) s.step(dt); raf = live.size ? requestAnimationFrame(tick) : 0; };
const spring = (resp, draw) => {
const w = 2 * Math.PI / resp;
const s = { x: null, v: 0, to: 0, draw,
go(n) { if (s.x === null) { s.x = s.to = n; draw(n); return; } if (n === s.to) return; s.to = n; live.add(s); wake(); },
set(n) { live.delete(s); s.x = s.to = n; s.v = 0; draw(n); },
step(dt) {
while (dt > 0) { const h = Math.min(dt, .008); s.v += (w * w * (s.to - s.x) - 2 * w * s.v) * h; s.x += s.v * h; dt -= h; }
if (Math.abs(s.to - s.x) < .0008 && Math.abs(s.v) < .008) { s.x = s.to; s.v = 0; live.delete(s); }
draw(s.x);
} };
return s;
};
const cam = $('#cam'), soft = $('#soft'), dim = $('#dim'), shade = $('#world .shade');
const W = { v: 1, z: 1.01, s: 0, d: 0 };
let px = 0, py = 0, intro = false;
const paint = () => {
if (!on) return;
const h = cam.offsetHeight, H = innerHeight;
cam.style.transform = `translate3d(${(px * -10).toFixed(1)}px,${(-(h - H) * W.v - py * 8).toFixed(1)}px,0) scale(${W.z.toFixed(4)})`;
soft.style.opacity = W.s.toFixed(3);
dim.style.opacity = W.d.toFixed(3);
};
const cs = { v: spring(1.15, (x) => { W.v = x; paint(); }), z: spring(1.1, (x) => { W.z = x; paint(); }), s: spring(.7, (x) => { W.s = x; paint(); }), d: spring(.7, (x) => { W.d = x; paint(); }) };
const mx = spring(1.1, (x) => { px = x; paint(); }), my = spring(1.1, (x) => { py = x; paint(); });
const words = $$('#words li'), dots = $$('#dots i'), film = $('#how .film');
const sHow = spring(.6, (t) => {
film.style.transform = `translate3d(${-t * 100}%,0,0)`;
words.forEach((w, i) => { const d = i - t; w.style.opacity = cl(1 - Math.abs(d) * 2); w.style.transform = `translate3d(0,${d * 46}px,0)`; });
const k = Math.round(t); dots.forEach((x, i) => x.classList.toggle('on', i === k));
});
const BX = [[11.5, 82, 15, 12], [30.6, 82, 18, 12], [51.5, 82, 18, 12], [74, 82, 15, 12]];
const bx = $('#sch .bx'), bq = $$('#panel .bt polygon');
const sPan = spring(.6, (t) => {
t = cl(t, 0, 3); const k = Math.min(2, Math.floor(t)), f = t - k, on = Math.round(t);
bq.forEach((e, i) => e.classList.toggle('on', i % 4 === on));
const r = BX[k].map((v, i) => mix(v, BX[k + 1][i], f));
if (bx) bx.style.cssText = `left:${r[0]}%;top:${r[1]}%;width:${r[2]}%;height:${r[3]}%`;
});
let boxTimer = 0, box = 0;
const boxes = (run) => { clearInterval(boxTimer); if (run) { box = 0; sPan.go(0); boxTimer = setInterval(() => { box = (box + 1) % 4; sPan.go(box); }, 1900); } else if (reduce.matches) sPan.set(0); };
const drum = $('#drum'), rows = $$('li', drum), nm = $('#sec .nm'), ct = $('#sec .ct');
const STOPS = (drum ? drum.dataset.stops : '0,0,0').split(',').map(Number);
let rowH = 0, row = -1;
const sTape = spring(1.15, (t) => {
rowH = rowH || rows[0].offsetHeight;
drum.style.transform = `translate3d(0,${(-t * rowH).toFixed(1)}px,0)`;
const k = cl(Math.round(t), 0, rows.length - 1);
if (k === row) return;
if (rows[row]) rows[row].classList.remove('on');
rows[k].classList.add('on'); row = k;
const r = rows[k].dataset, n = +r.k;
nm.textContent = r.sec;
ct.textContent = `${n} topic${n > 1 ? 's' : ''}, ${(+r.sq).toLocaleString('en-GB').replace(',', '\u00a0')} questions`;
});
const proof = $$('#proof li'), pdots = $$('#trust .dots i');
const sProof = spring(.6, (t) => {
proof.forEach((e, i) => { const d = i - t; e.style.opacity = cl(1 - Math.abs(d) * 2.2); e.style.transform = `translate3d(0,${d * 34}px,0)`; });
pdots.forEach((e, i) => e.classList.toggle('on', i === Math.round(t)));
});
const foot = $('body > footer');
const hz = $('#hz'), hzImg = $('img', hz), endTx = $('#end .tx'), endCta = $('#end .cta'), endFree = $('#end .free');
const MARGIN = 22;
const lift = () => {
const want = Math.max(0, foot.offsetHeight - 90);
if (!hzImg || !endTx || !endCta) return [0, -want, 0];
const bw = hzImg.offsetWidth, bh = hzImg.offsetHeight, nw = hzImg.naturalWidth || +hzImg.getAttribute('width'), nh = hzImg.naturalHeight || +hzImg.getAttribute('height');
const k = Math.max(bw / nw, bh / nh), iw = nw * k, ih = nh * k;
const [ox, oy] = getComputedStyle(hzImg).objectPosition.split(' ').map((v, i) => (/%$/.test(v) ? parseFloat(v) / 100 : i ? 1 : .5));
const left = hz.offsetLeft + hzImg.offsetLeft + (bw - iw) * ox, top = hz.offsetTop + hzImg.offsetTop + (bh - ih) * oy;
const shown = endFree && endFree.offsetHeight ? endFree : endCta;
const x = endTx.offsetLeft + Math.min(endCta.offsetLeft, shown.offsetLeft);
const edge = top + ih * (.6034 + .0975 * cl((x - left) / iw));
const low = (e) => endTx.offsetTop + e.offsetTop + e.offsetHeight;
const room = edge - low(endCta) - MARGIN;
const head = ($('.bar', nav) || nav).getBoundingClientRect().bottom;
const rise = cl(want - room, 0, Math.max(0, endTx.offsetParent.getBoundingClientRect().top + endTx.offsetTop - head - 12));
return [Math.max(0, low(shown) + MARGIN - edge), -Math.min(want, room + rise), rise];
};
const sFoot = spring(.6, (t) => {
foot.style.transform = `translateY(${((1 - t) * 101).toFixed(2)}%)`;
const [y0, y1, r] = lift(), y = mix(y0, y1, t);
if (hz) { hz.style.translate = `0 ${y.toFixed(1)}px`; hz.style.setProperty('--sh', `${Math.max(0, y).toFixed(1)}px`); }
if (endTx) endTx.style.transform = r && t > 0 ? `translate3d(0,${(-t * r).toFixed(1)}px,0)` : '';
if (endFree) endFree.style.opacity = t > 0 ? cl(1 - t * 1.4).toFixed(3) : '';
});
const SC = [
{ id: 'top', w: () => [1, 1.01, 0, 0] },
{ id: 'how', n: 5, go: (k) => sHow.go(k), w: (k) => [1, 1.08 + k * .02, 1, .28] },
{ id: 'panel', w: () => [0, 1.05, 1, .3] },
{ id: 'try', w: () => [.02, 1.05, 1, .28] },
{ id: 'topics', n: 3, go: (k) => sTape.go(STOPS[k]), w: () => [.4, 1.05, 1, .2] },
{ id: 'trust', n: 3, go: (k) => sProof.go(k), w: () => [.4, 1.05, 1, .5] },
{ id: 'ins', w: () => [.12, 1.08, 1, .42] },
{ id: 'plans', w: () => [.02, 1.08, 1, .45] },
{ id: 'faq', w: () => [1, 1.1, 1, .5] },
{ id: 'end', n: 2, go: (k) => { sFoot.go(k); if (sFoot.x === sFoot.to) sFoot.draw(sFoot.x); }, w: () => [1, 1.05, 1, .4] }, // drawn again at rest: the sizes may have changed
].map((s) => ({ ...s, n: s.n || 1, el: document.getElementById(s.id) })).filter((s) => s.el);
const STOP = SC.flatMap((s, i) => Array.from({ length: s.n }, (_, k) => [i, k]));
const main = $('#main');
let on = false, at = -1, now = 0, H = innerHeight;
const layout = () => {
H = innerHeight;
let y = 0;
for (const s of SC) { s.h = Math.round(H * .6); s.y = y; s.len = s.h * s.n; y += s.len; }
main.style.height = `${y + H}px`;
faqPlace();
};
const faqIn = $('#faq .in');
const faqPlace = () => {
if (!faqIn) return;
faqIn.classList.remove('placed');
if (!on) return;
const kids = [...faqIn.children], cs = getComputedStyle(faqIn);
if (!kids.length) return;
const pt = parseFloat(cs.paddingTop), pb = parseFloat(cs.paddingBottom);
const tall = Math.max(...kids.map((k) => k.getBoundingClientRect().bottom)) - Math.min(...kids.map((k) => k.getBoundingClientRect().top));
const open = $$('details[open]', faqIn).reduce((a, d) => { const ds = getComputedStyle(d); return a + d.getBoundingClientRect().height - $('summary', d).getBoundingClientRect().height - parseFloat(ds.borderTopWidth) - parseFloat(ds.borderBottomWidth); }, 0);
faqIn.style.setProperty('--faq-top', `${Math.round(pt + Math.max(0, (innerHeight - pt - pb - (tall - open)) / 2))}px`);
faqIn.classList.add('placed');
};
const pos = (i, k) => SC[i].y + SC[i].h * (k + .5);
const inner = (s) => s && s.el.hasAttribute('data-inner') && s.el.scrollHeight - s.el.clientHeight >= 48;
const room = (d) => { const s = SC[at]; if (!inner(s)) return false; const b = s.el; return d > 0 ? b.scrollTop + b.clientHeight < b.scrollHeight - 40 : b.scrollTop > 40; };
const show = (i, from) => {
const prev = at; at = i;
SC.forEach((s, j) => { s.el.classList.toggle('on', j === i); s.el.classList.toggle('past', j < i); s.el.classList.toggle('next', j > i); });
boxes(SC[i].id === 'panel' && !reduce.matches);
if (inner(SC[i])) SC[i].el.scrollTop = prev > i && from !== 'link' ? SC[i].el.scrollHeight : 0;
shade.style.opacity = i < 2 ? 1 : i === SC.length - 1 ? 0 : .3;
};
let fr = 0, via = '';
const frame = () => {
fr = 0;
if (!on) return;
const y = Math.max(0, scrollY);
let i = at < 0 ? 0 : at;
while (i < SC.length - 1 && y >= SC[i + 1].y) i++;
while (i > 0 && y < SC[i].y - 14) i--;
if (i !== at) show(i, via);
via = '';
const s = SC[i];
let k = 0;
if (s.n > 1) { const r = (y - s.y) / s.h; k = cl(Math.floor(r), 0, s.n - 1); if (s.k !== undefined && k === s.k - 1 && r > s.k - 10 / s.h) k = s.k; s.k = k; }
SC.forEach((q, j) => { if (q.go) q.go(j === i ? k : j < i ? q.n - 1 : 0); if (j !== i) q.k = undefined; });
now = STOP.findIndex((p) => p[0] === i && p[1] === k);
root.dataset.scene = s.id;
root.dataset.step = String(now);
const w = s.w(k);
if (!intro) cs.v.go(w[0]);
cs.z.go(w[1]); cs.s.go(w[2]); cs.d.go(w[3]);
};
const ask = () => { if (!fr) fr = requestAnimationFrame(frame); };
addEventListener('scroll', ask, { passive: true });
const LOCK = 820;
let busy = 0, queued = 0, qt = 0;
const jump = (i, k, from = '') => { via = from; scrollTo({ top: pos(i, k), behavior: 'instant' }); frame(); };
const step = (d, wait = false) => {
const t = performance.now();
if (t < busy) { if (wait) { queued = d; clearTimeout(qt); qt = setTimeout(() => { const q = queued; queued = 0; if (q) step(q); }, busy - t + 10); } return false; }
const n = cl(now + d, 0, STOP.length - 1);
if (n === now) return false;
busy = t + LOCK;
jump(...STOP[n]);
return true;
};
let wt = 0, hist = [], g0 = 0, rise = 0, dip = 0, ups = 0, sum = 0, mode = '', used = 0, ld = 0, la = 0;
const rate = (T, from, to) => {
const lo = T - from, hi = T - to;
let s = 0;
for (const h of hist) { const o = Math.min(hi, h.t) - Math.max(lo, h.t - h.g); if (o > 0) s += h.a * o / h.g; }
return s / (from - to);
};
addEventListener('wheel', (e) => {
if (!on || e.ctrlKey) return;
const u = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1, dy = e.deltaY * u, dx = e.deltaX * u;
if (Math.abs(dx) > Math.abs(dy)) return;
e.preventDefault();
const a = Math.abs(dy), d = Math.sign(dy);
if (!d) return;
const t = performance.now(), T = e.timeStamp, gap = T - wt;
wt = T;
let fresh = gap > 700 || d !== ld || (t > busy && gap > 170 && a >= Math.max(40, la * .98));
const pa = la;
ld = d; la = a;
if (pa >= 8 && a < pa * .3) { dip = T; ups = 0; } else ups = a > pa ? ups + 1 : 0;
hist.push({ t: T, a, g: cl(gap, 4, 700) });
while (hist[0].t - hist[0].g < T - 1000 && hist.length > 1) hist.shift();
if (!fresh && t > busy && T - g0 > 320) {
const nw = rate(T, 80, 0), old = rate(T, 320, 80), top = (from, to) => Math.max(0, ...hist.filter((h) => h.t > T - from && h.t - h.g < T - to).map((h) => h.a));
rise = a > pa && nw > .5 && nw > old * 1.2 + .25 && a > top(320, 80) * 1.2 + 1 ? rise + 1 : 0;
if (rise >= 2 || (T - dip < 400 && ups >= 3 && a >= 20) || (t - used > 1500 && nw > 2.5 && nw > old * .98)) fresh = true;
} else rise = 0;
if (fresh) { g0 = T; hist = [{ t: T, a, g: cl(gap, 4, 700) }]; rise = 0; dip = 0; ups = 0; sum = 0; mode = room(d) ? 'in' : 'step'; used = 0; }
if (mode === 'in') { if (room(d)) SC[at].el.scrollBy({ top: dy, behavior: a > 40 ? 'smooth' : 'instant' }); return; }
sum += dy;
if (!used && Math.abs(sum) > 14 && step(d)) used = t;
}, { passive: false });
addEventListener('keydown', (e) => {
if (!on || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
const tg = e.target, edit = tg.closest && tg.closest('input, textarea, select, [contenteditable]');
if (edit) return;
const press = tg.closest && tg.closest('button, a, summary, [role="radio"]');
if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); busy = 0; const n = e.key === 'Home' ? 0 : STOP.length - 1; if (n !== now) { busy = performance.now() + LOCK; jump(...STOP[n]); } return; }
const d = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[e.key] || (e.key === ' ' && !press ? (e.shiftKey ? -1 : 1) : 0);
if (!d) return;
e.preventDefault();
if (room(d)) SC[at].el.scrollBy({ top: d * innerHeight * .5, behavior: 'smooth' });
else step(d, true);
});
const ALIAS = { '#features': '#ins' };
const sceneOf = (hash) => SC.findIndex((s) => `#${s.id}` === (ALIAS[hash] || hash));
addEventListener('click', (e) => {
if (!on || e.defaultPrevented || e.button) return;
const a = e.target.closest && e.target.closest('a[href^="#"]');
if (!a) return;
const h = a.getAttribute('href'), i = sceneOf(h);
if (i < 0) return;
e.preventDefault();
history.replaceState({ y: scrollY }, '');
busy = performance.now() + LOCK;
jump(i, 0, 'link');
history.pushState({ y: scrollY }, '', h);
});
addEventListener('popstate', (e) => {
if (!on) return;
const y = e.state && typeof e.state.y === 'number' ? e.state.y : null;
if (y !== null) { scrollTo({ top: y, behavior: 'instant' }); frame(); return; }
const i = sceneOf(location.hash);
jump(Math.max(0, i), 0, 'link');
});
addEventListener('hashchange', () => { const i = sceneOf(location.hash); if (on && i >= 0 && SC[i] !== SC[at]) jump(i, 0, 'link'); });
addEventListener('focusin', (e) => {
if (!on) return;
const t = e.target;
if (foot && foot.contains(t)) { const n = STOP.length - 1; if (now !== n) jump(...STOP[n]); return; }
const el = t.closest && t.closest('.scene'), i = SC.findIndex((s) => s.el === el);
if (i >= 0 && i !== at) jump(i, 0, 'link');
});
const hero = $('#top .tx');
let run = 0;
const open = () => {
const id = ++run;
intro = true;
root.classList.add('opening');
cs.v.set(0);
const kids = [...hero.children];
kids.forEach((k) => { k.style.opacity = 0; });
const t0 = performance.now() + 500, D = 2500;
const fly = (n) => {
if (id !== run) return;
const p = cl((n - t0) / D);
W.v = p < .5 ? 16 * p ** 5 : 1 - ((-2 * p + 2) ** 5) / 2;
paint();
if (p < 1 && at === 0 && on) { requestAnimationFrame(fly); return; }
cs.v.set(W.v); intro = false; root.classList.remove('opening');
kids.forEach((k, i) => { k.style.opacity = ''; k.animate([{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }], { duration: 1000, delay: i * 110, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }); });
frame();
};
requestAnimationFrame(fly);
};
const want = () => !reduce.matches && !phoneMQ.matches && innerHeight >= 500 && innerWidth >= 300 && !(hover.matches && outerWidth / innerWidth >= 1.8);
const setMode = (cine, first = false) => {
const keep = at >= 0 ? SC[at] : SC.find((s) => s.el.getBoundingClientRect().bottom > innerHeight * .3) || SC[0];
on = cine;
root.classList.toggle('cine', cine);
if (cine) {
history.scrollRestoration = 'manual';
layout();
at = -1;
const i = first ? Math.max(0, sceneOf(location.hash)) : SC.indexOf(keep);
scrollTo({ top: pos(i, 0), behavior: 'instant' });
frame();
if (first && i === 0) open();
if (first && i > 0) {
const again = () => requestAnimationFrame(() => { if (on && sceneOf(location.hash) === i && at !== i) jump(i, 0, 'link'); });
if (document.readyState === 'complete') again(); else addEventListener('load', again, { once: true });
}
return;
}
run++; intro = false; boxes(false); root.classList.remove('opening'); faqPlace();
for (const s of [...live]) live.delete(s);
main.style.height = '';
for (const e of [cam, foot, drum, film, endTx, endFree, ...words, ...proof, ...$$('#top .tx > *')]) if (e) { e.style.transform = ''; e.style.opacity = ''; }
if (hz) { hz.style.translate = ''; hz.style.removeProperty('--sh'); }
SC.forEach((s) => s.el.classList.remove('on', 'past', 'next'));
delete root.dataset.scene; delete root.dataset.step;
at = -1;
if (!first && keep) keep.el.scrollIntoView({ block: 'start' });
};
if (hover.matches && !reduce.matches) addEventListener('pointermove', (e) => { if (!on) return; mx.go(e.clientX / innerWidth * 2 - 1); my.go(e.clientY / innerHeight * 2 - 1); }, { passive: true });
const sm = (x) => { x = cl(x); return x * x * (3 - 2 * x); };
const how = $('#how'), insEl = $('#ins'), topicsEl = $('#topics'), tape = $('#tape'), tdots = $$('#dots i');
const walks = [
how && { el: how, words: words.map((w) => [w]), bars: tdots, screens: (p) => { film.style.transform = `translate3d(0,${(-p * 100).toFixed(2)}%,0)`; } },
insEl && { el: insEl, words: $$('li', insEl).map((li) => [$('h3', li), $('p', li)]), bars: $$('.vd i', insEl), shots: $$('.sc > img', insEl) },
].filter(Boolean).map((w) => ({ ...w, n: w.words.length, screens: w.screens || ((p) => w.shots.forEach((e, j) => { e.style.transform = `translate3d(0,${((j - p) * 100).toFixed(2)}%,0)`; })) }));
const top = (e) => e.getBoundingClientRect().top + scrollY;
let tv = 1, tf = 0, cur = -1, svh = 0, howY = 0, lt = 0, rh = 50, pt = 0, tw = 0;
const tsize = () => {
const m = $('.marks i'); svh = m ? m.offsetHeight : innerHeight;
for (const w of walks) { w.y = top(w.el); w.s = w.el.offsetHeight / w.n; }
howY = how ? top(how) : svh;
if (tape && rows.length) {
rh = rows[0].offsetHeight; lt = top(tape);
const off = lt - top(topicsEl), k0 = Math.max(2, Math.floor((svh * .56 - off) / rh));
pt = off + k0 * rh;
topicsEl.style.setProperty('--pt', `${pt}px`);
rows.forEach((e, i) => e.classList.toggle('sn', i > k0));
lt = top(tape);
}
tw = innerWidth;
};
const tdraw = () => {
tf = 0;
if (!tel) return;
const y = Math.max(0, scrollY);
const t = sm((y + svh - howY) / svh);
cam.style.transform = `translate3d(0,${(-(cam.offsetHeight - $('#world').offsetHeight) * tv).toFixed(1)}px,0)`;
soft.style.opacity = t.toFixed(3);
dim.style.opacity = (t * .68).toFixed(3);
for (const w of walks) {
if (y > w.y + w.s * w.n || y + svh < w.y) continue;
const r = cl((y - w.y) / w.s, 0, w.n - 1), k = Math.floor(r), p = Math.min(w.n - 1, k + sm((r - k - .06) / .88));
w.screens(p);
w.words.forEach((e, j) => { const d = j - p, o = cl(1 - Math.abs(d) * 1.9).toFixed(3), tr = `translate3d(0,${(d * 64).toFixed(1)}px,0)`; for (const x of e) { x.style.opacity = o; x.style.transform = tr; } });
const on2 = Math.round(p); w.bars.forEach((e, j) => e.classList.toggle('on', j === on2));
}
if (tape && rows.length) {
const n = cl(Math.floor((y + pt - lt + rh / 2) / rh), 0, rows.length - 1);
if (n !== cur) {
if (rows[cur]) rows[cur].classList.remove('on');
rows[n].classList.add('on'); cur = n;
const r = rows[n].dataset, c = +r.k;
nm.textContent = r.sec;
ct.textContent = `${c} topic${c > 1 ? 's' : ''}, ${(+r.sq).toLocaleString('en-GB').replace(',', '\u00a0')} questions`;
}
}
};
const task = () => { if (!tf) tf = requestAnimationFrame(tdraw); };
addEventListener('scroll', task, { passive: true });
const seenPanel = 'IntersectionObserver' in window && new IntersectionObserver((es) => { if (tel) boxes(es[es.length - 1].isIntersecting && !reduce.matches); });
let trun = 0;
const topen = () => {
const id = ++trun, kids = [...$$('#top .tx > *')];
kids.forEach((k) => { k.style.opacity = 0; });
const t0 = performance.now() + 450, D = 2300;
const fly = (n) => {
if (id !== trun) return;
const p = scrollY > 60 ? 1 : cl((n - t0) / D);
tv = p < .5 ? 16 * p ** 5 : 1 - ((-2 * p + 2) ** 5) / 2;
tdraw();
if (p < 1) { requestAnimationFrame(fly); return; }
root.classList.remove('opening');
kids.forEach((k, i) => { k.style.opacity = ''; k.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: i * 100, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }); });
};
tv = 0; tdraw(); root.classList.add('opening');
requestAnimationFrame(fly);
};
const setTel = (v, first = false) => {
tel = v;
root.classList.toggle('tel', v);
if (v) {
tsize(); cur = -1; tdraw();
if (seenPanel) seenPanel.observe($('#panel')); else boxes(!reduce.matches);
if (first && scrollY < 60) topen();
return;
}
trun++; tv = 1; root.classList.remove('opening');
if (seenPanel) seenPanel.disconnect();
boxes(false);
for (const e of [cam, soft, dim, film, ...words, ...walks.flatMap((w) => [...w.words.flat(), ...(w.shots || [])]), ...$$('#top .tx > *')]) if (e) { e.style.transform = ''; e.style.opacity = ''; }
walks.forEach((w) => w.bars.forEach((e) => e.classList.remove('on')));
rows.forEach((e) => e.classList.remove('sn', 'on'));
if (topicsEl) topicsEl.style.removeProperty('--pt');
};
const wantTel = () => !reduce.matches && phoneMQ.matches && innerHeight >= 500 && innerWidth >= 300;
const choose = () => {
const t = wantTel();
if (t !== tel) { if (t) { if (on) setMode(false); setTel(true); } else { setTel(false); if (want()) setMode(true); } return true; }
if (want() !== on && !tel) { setMode(!on); return true; }
return false;
};
addEventListener('resize', () => {
if (choose()) return;
if (tel) { if (innerWidth !== tw || $('.marks i').offsetHeight !== svh) { tsize(); cur = -1; } task(); return; }
if (!on) return;
const s = SC[at], f = s ? (scrollY - s.y) / s.len : 0;
rowH = 0; layout();
if (s) scrollTo({ top: s.y + f * s.len, behavior: 'instant' });
paint(); if (sTape.x !== null) sTape.draw(sTape.x); if (sFoot.x !== null) sFoot.draw(sFoot.x); ask();
});
reduce.addEventListener('change', choose);
phoneMQ.addEventListener('change', choose);
addEventListener('pageshow', () => { if (on) frame(); if (tel) task(); });
const grew = () => { if (tel) { tsize(); task(); } else ask(); };
document.querySelectorAll('details').forEach((d) => d.addEventListener('toggle', grew));
const FAQ_OPEN = 280, FAQ_SHUT = 220, FAQ_EASE = 'cubic-bezier(.25, .75, .3, 1)';
$$('details').forEach((d) => {
const sum = $('summary', d), body = $('p', d), x = $('svg', d);
if (!sum || !body || !d.animate) return;
const turn = () => { const t = x ? getComputedStyle(x).transform : 'none'; if (t === 'none') return 0; const m = t.match(/-?[\d.]+(?:e-?\d+)?/g); return Math.atan2(+m[1], +m[0]) * 180 / Math.PI || 0; };
let run = null;
const play = (open) => {
const from = d.getBoundingClientRect().height, o0 = run ? +getComputedStyle(body).opacity : open ? 0 : 1; // a closed answer's words are not drawn: they start from 0
const r0 = turn();
if (run) run.all.forEach((a) => a.cancel());
d.dataset.x = open ? 'open' : 'shut';
if (open) d.open = true;
const cs = getComputedStyle(d);
const full = d.getBoundingClientRect().height;
const shut = sum.getBoundingClientRect().height + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
const to = open ? full : shut;
const ms = (open ? FAQ_OPEN : FAQ_SHUT) * cl(Math.abs(to - from) / Math.max(1, full - shut), .35, 1);
d.style.overflow = 'hidden';
const o = { duration: ms, easing: FAQ_EASE, fill: 'both' };
const h = d.animate({ height: [`${from}px`, `${to}px`] }, o);
const me = run = { h, all: [h, body.animate({ opacity: [o0, open ? 1 : 0] }, o), ...(x ? [x.animate({ transform: [`rotate(${r0}deg)`, `rotate(${open ? 45 : 0}deg)`] }, o)] : [])] };
me.h.onfinish = () => {
if (run !== me) return;
run = null;
if (!open) d.open = false;
me.all.forEach((a) => a.cancel());
d.style.overflow = ''; delete d.dataset.x;
grew();
};
grew();
};
sum.addEventListener('click', (e) => {
if (reduce.matches) return;
e.preventDefault();
play(run ? d.dataset.x !== 'open' : !d.open);
});
});
if (chain) chain.addEventListener('click', () => requestAnimationFrame(grew));
if (document.fonts) document.fonts.ready.then(() => { if (tel) { tsize(); task(); } if (on) faqPlace(); });
addEventListener('load', () => { if (tel) { tsize(); task(); } });
if (root.classList.contains('tel') && wantTel()) setTel(true, true);
else { root.classList.remove('tel'); setMode(root.classList.contains('cine') && want(), true); }
})();
