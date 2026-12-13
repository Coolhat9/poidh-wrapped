import { CHAINS, decodeLog, buildWrap, applyAmounts, buildGlobal, fmtEth, monthName } from './core.js';

const BUILD = 'v4';

const $ = (s) => document.querySelector(s);
const SITE = location.origin + location.pathname;

// All text goes in through textContent: poidh titles are user-generated.
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return n;
}
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 3, ms = 25000, deadline) {
  for (let i = 1; ; i++) {
    try {
      const signal = deadline ? AbortSignal.any([AbortSignal.timeout(ms), deadline]) : AbortSignal.timeout(ms);
      const r = await fetch(url, { signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tries || deadline?.aborted) throw e;
      await sleep(900 * i);
    }
  }
}

/* ---------- data ---------- */
const chainCache = new Map();
function chainEvents(chainId) {
  if (!chainCache.has(chainId)) {
    const p = loadLogs(chainId).catch((e) => { chainCache.delete(chainId); throw e; });
    chainCache.set(chainId, p);
  }
  return chainCache.get(chainId);
}
// Onchain history only sharpens dates, so it gets a few seconds and no more.
async function loadLogs(chainId) {
  const c = CHAINS[chainId];
  const deadline = AbortSignal.timeout(7000);
  const seen = new Map();
  let from = 0;
  for (let page = 0; page < 60; page++) {
    const j = await getJson(`${c.explorer}/api?module=logs&action=getLogs&fromBlock=${from}&toBlock=latest&address=${c.contract}`, 1, 7000, deadline);
    if (!Array.isArray(j.result) || (j.status !== '1' && !/no (logs|records)/i.test(j.message || ''))) throw new Error(j.message || 'log query failed');
    for (const l of j.result) seen.set(`${l.transactionHash}:${l.logIndex}`, l);
    if (j.result.length < 1000) return [...seen.values()].map((l) => decodeLog(l, chainId)).filter(Boolean);
    const last = Math.max(...j.result.map((l) => Number(BigInt(l.blockNumber))));
    if (last <= from) break;
    from = last;
  }
  throw new Error('log history too long');
}
async function allEvents() {
  const ids = Object.keys(CHAINS).map(Number);
  const res = await Promise.allSettled(ids.map(chainEvents));
  const covered = new Set(), events = [];
  res.forEach((r, i) => { if (r.status === 'fulfilled') { covered.add(ids[i]); events.push(...r.value); } });
  return { events, covered, missing: ids.filter((i) => !covered.has(i)).map((i) => CHAINS[i].name) };
}

async function resolve(input) {
  const q = input.trim().toLowerCase();
  if (/^0x[0-9a-f]{40}$/.test(q)) {
    const r = await getJson(`https://api.ensideas.com/ens/resolve/${q}`, 1, 3500).catch(() => null);
    return { address: q, name: r?.name || short(q) };
  }
  if (!q.includes('.')) throw new Error('Enter a 0x address or an ENS name such as name.eth.');
  for (const base of ['https://api.ensideas.com/ens/resolve/', 'https://api.ensdata.net/']) {
    const r = await getJson(base + encodeURIComponent(q), 1, 9000).catch(() => null);
    if (/^0x[0-9a-fA-F]{40}$/.test(r?.address || '')) return { address: r.address.toLowerCase(), name: q };
  }
  throw new Error(`Couldn't resolve ${q}. Try the 0x address.`);
}

const accounts = new Map();
function accountOf(address) {
  if (!accounts.has(address)) {
    accounts.set(address, getJson(`https://poidh.xyz/account/${address}/data`, 2, 90000).catch((e) => {
      accounts.delete(address);
      throw new Error(`poidh didn't answer (${e.message}). Try again in a minute.`);
    }));
  }
  return accounts.get(address);
}

async function loadWrap(input) {
  const who = await resolve(input);
  const [account, chain] = await Promise.all([accountOf(who.address), allEvents()]);
  const wrap = buildWrap(who.address, account, chain.events, chain.covered);
  const need = wrap.won.filter((w) => w.payout === null);
  if (need.length) {
    const amounts = new Map();
    await Promise.all(need.map(async (w) => {
      const b = await getJson(`${w.bountyUrl}/data`, 2, 12000).catch(() => null);
      if (b?.amount) amounts.set(`${w.chainId}:${w.bountyId}`, b.amount);
    }));
    applyAmounts(wrap, amounts);
  }
  if (chain.missing.length) {
    const lost = [...wrap.approx].filter((t) => t.startsWith('Some payouts'));
    wrap.approx = new Set([`Amounts are from poidh's records. Contract events for ${chain.missing.join(', ')} didn't load, so those dates follow when the bounty or claim was created`, ...lost]);
  }
  wrap.name = who.name;
  wrap.image = await bestProof(wrap);
  return wrap;
}

const gateway = (u) => typeof u === 'string' && u.startsWith('ipfs://') ? `https://ipfs.io/ipfs/${u.slice(7)}` : u;
const httpsOnly = (u) => typeof u === 'string' && u.startsWith('https://');
function tryImage(src) {
  return new Promise((done) => {
    const img = new Image();
    const t = setTimeout(() => done(null), 8000);
    img.crossOrigin = 'anonymous';
    img.onload = () => { clearTimeout(t); done(img); };
    img.onerror = () => { clearTimeout(t); done(null); };
    img.src = src;
  });
}
async function resolveMedia(uri) {
  const url = gateway(uri);
  if (!httpsOnly(url)) return null;
  if (/\.(png|jpe?g|webp|gif|avif)([?#]|$)/i.test(url)) return tryImage(url);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const type = r.headers.get('content-type') || '';
    if (type.startsWith('image/')) return tryImage(url);
    if (type.startsWith('video/')) return null;
    const next = gateway(JSON.parse(await r.text()).image);
    return httpsOnly(next) ? tryImage(next) : null;
  } catch { return null; }
}
async function bestProof(w) {
  for (const item of w.highlights.slice(0, 4)) {
    const img = await resolveMedia(item.proofUri);
    if (img) return { img, item };
  }
  return null;
}

/* ---------- share image ---------- */
function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
  return text + '…';
}
function drawCard(w, W, H) {
  const c = el('canvas', { width: W, height: H });
  const x = c.getContext('2d');
  const px = (s) => { x.font = `700 ${Math.round(s * 0.82)}px Mono, monospace`; };
  const mono = (s, weight = 400) => { x.font = `${weight} ${s}px Mono, monospace`; };
  const box = (bx, by, bw, bh, fill, stroke) => {
    x.fillStyle = '#00000040'; x.beginPath(); x.roundRect(bx + 8, by + 8, bw, bh, 20); x.fill();
    x.fillStyle = fill; x.beginPath(); x.roundRect(bx, by, bw, bh, 20); x.fill();
    x.strokeStyle = stroke; x.lineWidth = 3; x.stroke();
  };
  x.fillStyle = '#07140D'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#72D6880a';
  for (let i = 0; i < W; i += 40) x.fillRect(i, 0, 1, H);
  for (let i = 0; i < H; i += 40) x.fillRect(0, i, W, 1);

  const P = 60, side = w.image ? Math.round(W * 0.28) : 0;
  const left = W - P * 2 - (side ? side + 48 : 0);
  x.fillStyle = '#fff'; px(45); x.fillText('poidh wrapped', P, P + 30);
  const tw = x.measureText('poidh wrapped ').width;
  x.fillStyle = '#72D688'; x.fillText('2026', P + tw, P + 30);
  x.fillStyle = '#fff'; px(H >= 850 ? 108 : 90); x.fillText(fit(x, w.name, left), P, H * 0.25);
  mono(28, 700);
  const tag = fit(x, w.persona[0], left - 40), tagW = x.measureText(tag).width;
  x.fillStyle = '#DDEBDD'; x.beginPath(); x.roundRect(P, H * 0.285, tagW + 40, 48, 24); x.fill();
  x.fillStyle = '#07140D'; x.fillText(tag, P + 20, H * 0.285 + 34);
  x.fillStyle = '#8AA291'; mono(23); x.fillText(fit(x, w.persona[1], left), P, H * 0.285 + 90);

  const stats = [
    ['bounties posted', w.created.length], ['bounties funded', w.funded.length], ['ETH put in', fmtEth(w.contributed)],
    ['claims sent', w.submitted.length], ['claims won', w.won.length], ['ETH earned', fmtEth(w.earned)],
  ];
  const top = H * 0.48, gap = 20, cw = (left - gap * 2) / 3, ch = (H - top - 100 - gap) / 2;
  stats.forEach(([label, val], i) => {
    const sx = P + (i % 3) * (cw + gap), sy = top + Math.floor(i / 3) * (ch + gap);
    box(sx, sy, cw, ch, i === 5 ? '#72D688' : '#11261A', '#2C4A38');
    x.fillStyle = i === 5 ? '#07140D' : '#DDEBDD'; px(72); x.fillText(fit(x, String(val), cw - 36), sx + 20, sy + ch * 0.58);
    x.fillStyle = i === 5 ? '#07140D' : '#8AA291'; mono(19); x.fillText(fit(x, label, cw - 36), sx + 20, sy + ch - 22);
  });

  if (w.image) {
    const { img, item } = w.image;
    const pw = side, ph = Math.min(H - 230, pw * 1.3);
    x.save();
    x.translate(W - P - pw / 2, H / 2 - 20); x.rotate(0.035);
    x.fillStyle = '#00000066'; x.fillRect(-pw / 2 + 12, -ph / 2 + 12, pw, ph);
    x.fillStyle = '#DDEBDD'; x.fillRect(-pw / 2, -ph / 2, pw, ph);
    const iw = pw - 36, ih = ph - 130, ix = -pw / 2 + 18, iy = -ph / 2 + 18;
    x.save(); x.beginPath(); x.rect(ix, iy, iw, ih); x.clip();
    const s = Math.max(iw / img.width, ih / img.height);
    x.drawImage(img, ix + (iw - img.width * s) / 2, iy + (ih - img.height * s) / 2, img.width * s, img.height * s);
    x.restore();
    x.fillStyle = '#1D6B3A'; mono(17, 700); x.fillText(item.wonAt ? 'BEST WINNING PROOF' : 'PROOF OF THE YEAR', ix, iy + ih + 38);
    x.fillStyle = '#07140D'; mono(22, 700); x.fillText(fit(x, item.title || '', iw), ix, iy + ih + 74);
    x.restore();
  }
  x.fillStyle = '#8AA291'; mono(21);
  const extra = [w.busiest && `busiest: ${w.busiest.month}`, w.favorite && `favorite: ${w.favorite}`].filter(Boolean).join('  /  ');
  x.fillText(fit(x, extra || "pics or it didn't happen", W * 0.55), P, H - 36);
  x.textAlign = 'right'; x.fillStyle = '#8AA291'; mono(19);
  x.fillText(fit(x, SITE.replace(/^https?:\/\//, ''), W * 0.38), W - P, H - 36);
  return c;
}

/* ---------- views ---------- */
function stat(v, l, listId) {
  const open = () => { const d = document.getElementById(listId); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth' }); } };
  return el(listId ? 'button' : 'div', { class: 'box fig', type: listId ? 'button' : null, onclick: listId ? open : null },
    el('b', {}, String(v)), el('span', {}, l), listId ? el('i', {}, 'see them ↓') : null);
}
const moves = (n) => `${n} ${n === 1 ? 'move' : 'moves'}`;
const block = (...kids) => el('section', { class: 'block wrap' }, ...kids);
const heading = (a, b) => el('h2', {}, `${a} `, el('span', { class: 'dim' }, b));
const who = (name, title, sub, ...more) => block(el('div', { class: 'who' }, el('h2', {}, name), el('p', { class: 'persona' }, title), el('p', { class: 'dim' }, sub), ...more));

function listOf(title, items, render, id) {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => (b.wonAt ?? b.time) - (a.wonAt ?? a.time));
  return el('details', { id }, el('summary', {}, `${title} (${items.length})`), el('ul', {}, sorted.map((i) => el('li', {}, render(i)))));
}
const chainTag = (i) => el('small', {}, ` · ${CHAINS[i.chainId].name}`);

function cardPanel(w) {
  const sizes = { 'X (16:9)': [1600, 900], 'Farcaster (3:2)': [1200, 800] };
  const holder = el('div', { class: 'card' });
  const msg = el('p', { role: 'status' });
  let canvas;
  const show = (k) => {
    canvas = drawCard(w, ...sizes[k]);
    holder.replaceChildren(canvas);
    for (const b of tabs.children) b.setAttribute('aria-pressed', b.textContent === k);
  };
  const tabs = el('div', { class: 'row' }, Object.keys(sizes).map((k) => el('button', { onclick: () => show(k) }, k)));
  const file = () => new Promise((r) => canvas.toBlob((b) => r(new File([b], 'poidh-wrapped-2026.png', { type: 'image/png' })), 'image/png'));
  const url = `${SITE}?w=${w.address}`;
  const text = `My poidh Wrapped 2026: ${w.persona[0]}. ${w.submitted.length} claims, ${w.won.length} wins, ${fmtEth(w.earned)} ETH earned. Get yours:`;
  const actions = el('div', { class: 'row' },
    el('button', { class: 'red', onclick: async () => {
      const f = await file();
      const a = el('a', { href: URL.createObjectURL(f), download: f.name });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } }, 'Save image'),
    el('button', { onclick: async () => {
      const f = await file();
      if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], text: `${text} ${url}` }).catch(() => {});
      else msg.textContent = 'Image sharing is not supported here. Save the image and attach it to your post.';
    } }, 'Share image'),
    link(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, 'Post on X →'),
    link(`https://farcaster.xyz/~/compose?text=${encodeURIComponent(text)}&embeds[]=${encodeURIComponent(url)}`, 'Cast it →'));
  // Draw at once, then redraw when the font has arrived.
  show('X (16:9)');
  Promise.all(['20px Mono', '700 20px Mono'].map((f) => document.fonts.load(f))).then(() => show('X (16:9)')).catch(() => {});
  return block(heading('Post the', 'proof'), el('div', { class: 'box share' }, tabs, holder, actions, msg,
    el('p', { class: 'note' }, 'Post links open with your wrap. Attach the saved image so it shows in the post.')));
}

function slidesFor(w) {
  const s = [];
  const add = (kicker, big, sub, extra) => s.push({ kicker, big, sub, extra });
  add('poidh wrapped 2026', w.name, 'Your year in proof. Tap to continue.');
  if (w.first) add('It started', monthName(new Date(w.first.time * 1000).getUTCMonth()), w.first.bountyTitle || w.first.title);
  add('You posted', w.created.length, `bounties, and funded ${w.funded.length}`);
  add('You put in', `${fmtEth(w.contributed)} ETH`, w.biggestBounty ? `Biggest: ${w.biggestBounty.title}` : 'to make things happen');
  add('You submitted', w.submitted.length, `claims, and won ${w.won.length}`);
  add('You earned', `${fmtEth(w.earned)} ETH`, w.biggestWin ? `Biggest win: ${w.biggestWin.bountyTitle}` : 'The next one could be it.');
  if (w.busiest) add('Busiest month', w.busiest.month, `${w.busiest.count} ${w.busiest.count === 1 ? 'move' : 'moves'}`);
  if (w.favorite) add('Your kind of bounty', w.favorite, w.streak > 1 ? `Longest winning streak: ${w.streak}` : 'Guessed from bounty titles');
  if (w.image) add('Proof of the year', '', w.image.item.title, w.image.img.src);
  add('You are', w.persona[0], w.persona[1]);
  return s;
}
function story(w) {
  const slides = slidesFor(w);
  let i = 0;
  const box = $('#story');
  const close = () => { box.hidden = true; document.removeEventListener('keydown', keys); };
  const go = (d) => {
    i = Math.max(0, i + d);
    if (i >= slides.length) return close();
    const s = slides[i];
    box.dataset.tone = i % 4;
    box.replaceChildren(el('div', { class: 'phone' },
      el('div', { class: 'bars' }, slides.map((_, n) => el('i', { class: n <= i ? 'on' : null }))),
      el('button', { class: 'x', 'aria-label': 'Close', onclick: (e) => { e.stopPropagation(); close(); } }, '✕'),
      el('div', { class: 'slide' }, el('p', { class: 'kicker' }, s.kicker), el('p', { class: 'big' }, String(s.big)),
        s.extra ? el('img', { src: s.extra, alt: s.sub || 'Proof image' }) : null, el('p', { class: 'sub' }, s.sub || ''))));
  };
  const keys = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight' || e.key === ' ') go(1); if (e.key === 'ArrowLeft') go(-1); };
  box.onclick = (e) => go(e.clientX < window.innerWidth * 0.3 ? -1 : 1);
  document.addEventListener('keydown', keys);
  box.hidden = false;
  go(0);
}

function wrapView(w) {
  const notes = w.approx.size ? el('p', { class: 'note' }, [...w.approx].join('. ') + '.') : null;
  if (w.empty) {
    return el('div', {}, who(w.name, 'No 2026 activity yet', 'This wallet has no poidh bounties, contributions or claims in 2026 on Ethereum, Arbitrum or Base. There is still time.',
      el('p', {}, link('https://poidh.xyz', 'Find a bounty on poidh.xyz →')), notes), cardPanel(w));
  }
  const tile = (cls, label, big, foot) => el('div', { class: `tile ${cls}` }, el('span', { class: 'label' }, label), el('strong', {}, big), foot || el('small', {}, ''));
  const to = (item) => item && link(item.url, item.bountyTitle || item.title);
  const max = Math.max(...w.months, 1);
  const tiles = [
    w.image && el('div', { class: 'tile photo' }, el('img', { src: w.image.img.src, alt: w.image.item.title || 'Proof image' }),
      el('div', {}, el('span', { class: 'label' }, w.image.item.wonAt ? 'Best winning proof' : 'Proof of the year'), el('br'), link(w.image.item.url, w.image.item.title || 'View claim'))),
    w.biggestWin && tile('red', 'Biggest win', `${fmtEth(w.biggestWin.payout ?? 0n)} ETH`, to(w.biggestWin)),
    w.biggestBounty && tile('blue', 'Biggest bet', `${fmtEth(w.biggestBounty.put)} ETH`, to(w.biggestBounty)),
    w.busiest && tile('', 'Busiest month', w.busiest.month, el('small', {}, moves(w.busiest.count))),
    w.favorite && tile('ice', 'Favorite kind', w.favorite, el('small', {}, 'Guessed from bounty titles')),
    w.first && tile('ice', 'First move', monthName(new Date(w.first.time * 1000).getUTCMonth()), to(w.first)),
    tile('', 'Winning streak', `${w.streak} in a row`, el('small', {}, w.chains.join(', '))),
  ].filter(Boolean);
  // Keep the two-column grid even: stretch a lone last tile.
  if (tiles.filter((t) => !t.classList.contains('photo')).length % 2) tiles.at(-1).setAttribute('style', 'grid-column:1/-1');
  return el('div', {},
    who(w.name, w.persona[0], w.persona[1], el('button', { onclick: () => story(w) }, '▶ Play my story'),
      el('div', { class: 'figures' }, stat(w.created.length, 'bounties created', w.created.length && 'l-created'), stat(w.funded.length, 'bounties funded', w.funded.length && 'l-funded'),
        stat(w.submitted.length, 'claims submitted', w.submitted.length && 'l-sent'), stat(w.won.length, 'claims won', w.won.length && 'l-won'),
        stat(fmtEth(w.contributed), 'ETH contributed', w.funded.length && 'l-funded'), stat(fmtEth(w.earned), 'ETH earned', w.won.length && 'l-won')), notes),
    block(heading('Moments that', 'stood out.'), el('div', { class: 'bento' }, tiles),
      el('div', { class: 'months', role: 'img', 'aria-label': 'Activity by month: ' + w.months.map((n, i) => `${monthName(i)} ${n}`).join(', ') },
        w.months.map((n, i) => el('div', {}, el('i', { style: `height:${(n / max) * 100}%` }), el('small', {}, monthName(i)[0]))))),
    cardPanel(w),
    block(heading('Every bounty', 'and claim.'),
      listOf('Bounties created', w.created, (b) => [link(b.url, b.title), chainTag(b), b.cancelled ? el('small', {}, ' · cancelled') : null], 'l-created'),
      listOf('Bounties funded', w.funded, (b) => [link(b.url, b.title), el('small', {}, ` · ${fmtEth(b.put)} ETH`), chainTag(b)], 'l-funded'),
      listOf('Claims submitted', w.submitted, (c) => [link(c.url, c.title || 'Claim'), ' on ', link(c.bountyUrl, c.bountyTitle), chainTag(c)], 'l-sent'),
      listOf('Claims won', w.won, (c) => [link(c.url, c.title || 'Claim'), ' on ', link(c.bountyUrl, c.bountyTitle), el('small', {}, c.payout !== null ? ` · ${fmtEth(c.payout)} ETH` : ''), chainTag(c)], 'l-won')));
}

function compareView(a, b) {
  const rows = [['Persona', (w) => w.persona[0]], ['Bounties created', (w) => w.created.length, true], ['Bounties funded', (w) => w.funded.length, true],
    ['Claims submitted', (w) => w.submitted.length, true], ['Claims won', (w) => w.won.length, true],
    ['ETH contributed', (w) => fmtEth(w.contributed), true, (w) => w.contributed], ['ETH earned', (w) => fmtEth(w.earned), true, (w) => w.earned],
    ['Busiest month', (w) => w.busiest?.month ?? '–'], ['Favorite kind', (w) => w.favorite ?? '–']];
  return block(heading('Head to', 'head.'), el('table', {},
    el('tr', {}, el('th', {}), el('th', {}, a.name), el('th', {}, b.name)),
    rows.map(([label, show, scored, val = show]) => el('tr', {}, el('th', {}, label),
      [[a, b], [b, a]].map(([me, other]) => el('td', { class: scored && val(me) > val(other) ? 'lead' : null }, String(show(me))))))));
}

function globalView(g, missing) {
  const board = (rows) => el('ol', { class: 'board' }, rows);
  const people = (list, show) => board(list.map(([a, v]) => el('li', {}, link(`https://poidh.xyz/account/${a}`, short(a)), el('small', {}, show(v)))));
  return el('div', {},
    who('All of poidh', '2026, onchain', g.busiest ? `Busiest month: ${g.busiest.month}` : '',
      el('div', { class: 'figures' }, stat(g.created, 'Bounties created'), stat(g.claims, 'Claims submitted'), stat(g.wins, 'Claims won'),
        stat(g.people, 'Wallets posting, funding or claiming'), stat(fmtEth(g.contributed), 'ETH contributed'), stat(fmtEth(g.paid), 'ETH paid to winners')),
      el('p', { class: 'note' }, `Counted from the poidh v3 contracts${missing.length ? `. ${missing.join(', ')} didn't load and is not included` : ''}. Cancelled bounties don't count toward ETH.`)),
    block(heading('Biggest', 'payouts.'), board(g.biggest.map((b) => el('li', {}, link(b.url, b.title), el('small', {}, `${fmtEth(b.payout)} ETH`))))),
    block(heading('Top', 'earners.'), people(g.topEarners, (v) => `${fmtEth(v)} ETH`)),
    block(heading('Most bounties', 'posted.'), people(g.topPosters, (v) => `${v}`)));
}

/* ---------- controls ---------- */
let job = 0;
async function run(fn) {
  const id = ++job, out = $('#out'), status = $('#status');
  out.replaceChildren();
  document.body.classList.add('has-results');
  const t0 = Date.now();
  const tick = () => {
    const s = Math.round((Date.now() - t0) / 1000);
    status.textContent = `Reading poidh… ${s}s. Busy wallets send a lot of data, so this can take a minute or two.`;
  };
  tick();
  const timer = setInterval(() => (id === job ? tick() : clearInterval(timer)), 1000);
  status.scrollIntoView({ behavior: 'smooth' });
  try {
    const view = await fn();
    if (id !== job) return;
    clearInterval(timer);
    out.replaceChildren(view);
    status.textContent = '';
    status.scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    if (id !== job) return;
    clearInterval(timer);
    document.body.classList.remove('has-results');
    status.textContent = e.message || 'Something went wrong.';
    status.scrollIntoView({ behavior: 'smooth' });
  }
}
function wrapFor(a, b) {
  const p = new URLSearchParams({ w: a, ...(b ? { vs: b } : {}) });
  history.replaceState(null, '', `?${p}`);
  for (const c of document.querySelectorAll('.player')) c.classList.toggle('on', !b && c.dataset.address === a.toLowerCase());
  run(async () => {
    if (!b) return wrapView(await loadWrap(a));
    const [x, y] = await Promise.all([loadWrap(a), loadWrap(b)]);
    return compareView(x, y);
  });
}
$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = $('#a').value.trim(), b = $('#b').value.trim();
  if (a) wrapFor(a, b);
});
$('#all').addEventListener('click', () => {
  history.replaceState(null, '', '?all');
  run(async () => {
    const { events, missing } = await allEvents();
    if (!events.length) throw new Error("Couldn't load onchain history. Try again in a minute.");
    return globalView(buildGlobal(events), missing);
  });
});

const BOT = '0x4200ac338555e25b20c8fe82ac02a5c8d4e5a5b4';
const isKenny = (a) => /^0x10fc964e[0-9a-f]{28}96a8$/i.test(a || '');
// Kenny's full address is looked up live and must match both known ends.
async function findKenny() {
  const sources = [
    ['https://poidh.xyz/bounties/data?limit=100', (j) => j.items?.map((x) => x.issuer).find(isKenny)],
    ['https://api.farcaster.xyz/fc/primary-address?fid=2210&protocol=ethereum', (j) => j.result?.address?.address],
    ['https://api.web3.bio/profile/farcaster/kenny', (j) => j.address],
  ];
  for (const [url, pick] of sources) {
    const found = await getJson(url, 1, 12000).then(pick).catch(() => null);
    if (isKenny(found)) return found.toLowerCase();
  }
  return null;
}
async function player(id, address) {
  const card = $(id), nums = card.querySelector('.nums');
  if (!address) {
    nums.textContent = 'lookup failed, tap to retry';
    card.disabled = false;
    card.onclick = () => { card.disabled = true; nums.textContent = 'finding wallet…'; findKenny().then((a) => player(id, a)); };
    return;
  }
  card.disabled = false;
  card.dataset.address = address;
  card.classList.toggle('on', new URLSearchParams(location.search).get('w')?.toLowerCase() === address);
  card.onclick = () => { $('#a').value = address; $('#b').value = ''; wrapFor(address, ''); };
  const t0 = Date.now();
  const tick = () => { nums.textContent = `loading stats… ${Math.round((Date.now() - t0) / 1000)}s`; };
  tick();
  const timer = setInterval(tick, 1000);
  try {
    const w = buildWrap(address, await accountOf(address), [], new Set());
    clearInterval(timer);
    nums.replaceChildren(...[['posted', w.created.length], ['claims', w.submitted.length], ['ETH in', fmtEth(w.contributed)]]
      .map(([l, v]) => el('span', {}, l, el('b', {}, String(v)))));
  } catch { clearInterval(timer); nums.textContent = 'tap to load'; }
}
$('#build').textContent = BUILD;
$('#menu').addEventListener('click', (e) => { if (e.target.closest('a')) $('#menu').hidePopover(); });
player('#p-bot', BOT);
findKenny().then((a) => player('#p-kenny', a));
// "All of poidh" needs every chain's events, so it only appears when they load.
allEvents().then((r) => { if (!r.missing.length) $('#all').hidden = false; });

const q = new URLSearchParams(location.search);
if (q.has('all')) $('#all').click();
else if (q.get('w')) {
  $('#a').value = q.get('w'); $('#b').value = q.get('vs') || '';
  wrapFor(q.get('w'), q.get('vs') || '');
}
