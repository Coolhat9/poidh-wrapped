// Pure data logic: no DOM, no network. Tested by test.mjs.
export const YEAR = 2026;
export const START = Date.UTC(YEAR, 0, 1) / 1000;
export const END = Date.UTC(YEAR + 1, 0, 1) / 1000;

export const CHAINS = {
  1: { slug: 'mainnet', name: 'Ethereum', offset: 0, explorer: 'https://eth.blockscout.com', contract: '0xE731dFadBFf20542E10D09D26Fc71445C70d4232' },
  42161: { slug: 'arbitrum', name: 'Arbitrum', offset: 180, explorer: 'https://arbitrum.blockscout.com', contract: '0x5555Fa783936C260f77385b4E153B9725feF1719' },
  8453: { slug: 'base', name: 'Base', offset: 986, explorer: 'https://base.blockscout.com', contract: '0x5555Fa783936C260f77385b4E153B9725feF1719' },
};

export const TOPICS = {
  '0xd265c5d6a9224c4853317e9e3262b0605b45f0e87c8bfd17d020e54a87c439af': 'created',
  '0x8e899c06f3271c67860e48d8347164d6a78655c6be9fcfaa86f714cc7d074c78': 'claimed',
  '0x46fffb589554d79a52571e78a5a713b327069bbc5afd8b997c7ca512ab38070a': 'accepted',
  '0x2a5905603c641050a04ad495a61f74082ab7a6362d6ae794d11d45a1ce758279': 'joined',
  '0x3f6601636736aadd1abec1cc8b31c674cf6e219856cb653eb7242f6a1fed3c4d': 'cancelled',
  '0x0f599f23e6d9699a1c09ca4acaed14780c6c2b27b37e500c95f09a3367f4ff62': 'withdrew',
  '0x8faa8f78dba131fcf5a374c153d58b8f646053b7c2789321a5449f127258e1cd': 'refunded',
};

const word = (data, i) => BigInt('0x' + (data.slice(2 + i * 64, 66 + i * 64) || '0'));
const addr = (topic) => ('0x' + topic.slice(-40)).toLowerCase();
function str(data, i) {
  const off = Number(word(data, i)) * 2 + 2;
  const len = Number(BigInt('0x' + (data.slice(off, off + 64) || '0')));
  const hex = data.slice(off + 64, off + 64 + len * 2);
  const bytes = new Uint8Array(hex.length / 2);
  for (let j = 0; j < bytes.length; j++) bytes[j] = parseInt(hex.substr(j * 2, 2), 16);
  return new TextDecoder().decode(bytes);
}

export function decodeLog(log, chainId) {
  const type = TOPICS[log.topics?.[0]?.toLowerCase()];
  if (!type) return null;
  const t = log.topics, d = log.data;
  const e = { type, chainId, time: Number(BigInt(log.timeStamp)) };
  const id = () => Number(BigInt(t[1]));
  if (type === 'created') Object.assign(e, { bounty: id(), who: addr(t[2]), title: str(d, 0), amount: word(d, 2) });
  else if (type === 'claimed') Object.assign(e, { claim: id(), who: addr(t[2]), bounty: Number(BigInt(t[3])), title: str(d, 1) });
  else if (type === 'accepted') Object.assign(e, { bounty: id(), claim: Number(BigInt(t[2])), who: addr(t[3]), amount: word(d, 1), payout: word(d, 2) });
  else Object.assign(e, { bounty: id(), who: addr(t[2]), amount: word(d, 0) });
  return e;
}

export const inYear = (t) => t >= START && t < END;
export const toSec = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : n;
};
export const toEth = (wei) => Number(BigInt(wei)) / 1e18;
export function fmtEth(wei) {
  const n = toEth(wei);
  if (n === 0) return '0';
  if (n < 0.0001) return '<0.0001';
  return n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 4 : 3 });
}
const safeBig = (v) => { try { return BigInt(v ?? 0); } catch { return 0n; } };

export const bountyUrl = (chainId, id) => `https://poidh.xyz/${CHAINS[chainId].slug}/bounty/${id}`;
const key = (chainId, id) => `${chainId}:${id}`;
const isV3 = (chainId, frontendId) => frontendId > CHAINS[chainId].offset;

const KINDS = [
  ['Code & apps', /\b(app|web ?app|site|website|build|code|tool|bot|github|api|contract|dashboard|game)\b/i],
  ['Video', /\b(video|film|clip|tiktok|youtube|animation)\b/i],
  ['Art & design', /\b(art|draw|design|logo|poster|meme|comic|paint)\b/i],
  ['Fitness', /\b(run|gym|push ?ups?|workout|walk|miles?|km|swim|skate|fitness)\b/i],
  ['Food', /\b(food|eat|cook|meal|drink|coffee|recipe)\b/i],
  ['IRL photos', /\b(photo|pic|picture|selfie|snap|outside|show)\b/i],
  ['Writing', /\b(write|essay|thread|article|poem|story|tweet|cast|post)\b/i],
];
export const kindOf = (title) => (KINDS.find(([, re]) => re.test(title || '')) || ['Wildcard'])[0];

export const monthName = (i) => ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][i];

/**
 * account: JSON from poidh.xyz/account/[address]/data  (which records exist)
 * events:  decoded contract logs                        (exact dates and amounts, v3)
 * covered: Set of chainIds whose logs loaded completely
 */
export function buildWrap(address, account, events, covered) {
  const me = address.toLowerCase();
  const mine = events.filter((e) => e.who === me);
  const approx = new Set();
  const cancelledOnchain = new Set(events.filter((e) => e.type === 'cancelled').map((e) => key(e.chainId, e.bounty)));

  const bounties = (account.bounties || []).filter((b) => CHAINS[b.chainId]);
  const claims = (account.claims || []).filter((c) => CHAINS[c.chainId] && c.bounty);

  const created = [], funded = [];
  let contributed = 0n;
  for (const b of bounties) {
    const rel = b.relationship || {};
    const at = toSec(b.createdAt);
    const cancelled = !!b.isCanceled || (isV3(b.chainId, b.bountyId) && cancelledOnchain.has(key(b.chainId, b.onChainId)));
    const item = { chainId: b.chainId, id: b.bountyId, title: b.title, url: bountyUrl(b.chainId, b.bountyId), time: at, cancelled, mine: !!rel.createdByProfile, amount: safeBig(b.amount) };
    if (rel.createdByProfile && at && inYear(at)) created.push(item);

    let put = 0n, when = null;
    if (isV3(b.chainId, b.bountyId) && covered.has(b.chainId)) {
      const moves = mine.filter((e) => e.chainId === b.chainId && e.bounty === b.onChainId).sort((x, y) => x.time - y.time);
      for (const e of moves) {
        if (!inYear(e.time)) continue;
        if (e.type === 'created' || e.type === 'joined') { put += e.amount; when ??= e.time; }
        else if (e.type === 'withdrew') put -= e.amount;
      }
      if (put < 0n) put = 0n;
    } else if (at && inYear(at)) {
      put = safeBig(rel.contributionAmount ?? (rel.createdByProfile ? b.amount : 0));
      when = at;
      if (put > 0n) approx.add(`${CHAINS[b.chainId].name}: some contributions are dated by bounty creation`);
    }
    if (put > 0n && !cancelled) {
      funded.push({ ...item, put, time: when });
      contributed += put;
    }
  }

  const submitted = [], won = [];
  let earned = 0n;
  for (const c of claims) {
    const v3 = isV3(c.chainId, c.bounty.bountyId);
    const find = (type) => v3 ? events.find((e) => e.type === type && e.chainId === c.chainId && e.claim === c.onChainId) : undefined;
    const at = toSec(c.createdAt) ?? find('claimed')?.time ?? null;
    const item = {
      chainId: c.chainId, id: c.claimId, title: c.title, bountyTitle: c.bounty.title, bountyId: c.bounty.bountyId,
      url: `${bountyUrl(c.chainId, c.bounty.bountyId)}?claim=${c.claimId}`, bountyUrl: bountyUrl(c.chainId, c.bounty.bountyId),
      proofUri: c.proofUri, time: at, status: c.claimStatus,
    };
    if (at && inYear(at)) submitted.push(item);
    if (!c.isAccepted) continue;
    const win = find('accepted');
    const winTime = win?.time ?? toSec(c.bounty.voteResolution?.timestamp) ?? at;
    if (!winTime || !inYear(winTime)) continue;
    let payout = null;
    if (win) payout = win.payout;
    else approx.add(`${CHAINS[c.chainId].name}: some win dates or payouts are estimated`);
    won.push({ ...item, wonAt: winTime, payout });
    if (payout !== null) earned += payout;
  }

  return finish({ address: me, created, funded, submitted, won, contributed, earned, approx });
}

/** Fill payouts that had no onchain event from the bounty's amount (minus the 2.5% fee). */
export function applyAmounts(wrap, amounts) {
  for (const w of wrap.won) {
    if (w.payout !== null) continue;
    const amt = amounts.get(key(w.chainId, w.bountyId));
    if (amt === undefined) { wrap.approx.add('Some payouts could not be loaded and are not in the earned total'); continue; }
    w.payout = (safeBig(amt) * 975n) / 1000n;
    wrap.earned += w.payout;
  }
  return finish(wrap);
}

function finish(w) {
  const months = Array(12).fill(0);
  for (const list of [w.created, w.submitted, w.won, w.funded.filter((f) => !f.mine)]) {
    for (const x of list) {
      const t = x.wonAt ?? x.time;
      if (t && inYear(t)) months[new Date(t * 1000).getUTCMonth()]++;
    }
  }
  const max = Math.max(...months);
  w.months = months;
  w.busiest = max ? { month: monthName(months.indexOf(max)), count: max } : null;

  const kinds = {};
  for (const t of [...w.created.map((x) => x.title), ...w.submitted.map((x) => x.bountyTitle)]) {
    const k = kindOf(t);
    kinds[k] = (kinds[k] || 0) + 1;
  }
  const ranked = Object.entries(kinds).sort((a, b) => (a[0] === 'Wildcard') - (b[0] === 'Wildcard') || b[1] - a[1]);
  w.favorite = ranked[0]?.[0] ?? null;

  let run = 0;
  w.streak = 0;
  const wonKeys = new Set(w.won.map((x) => key(x.chainId, x.id)));
  for (const c of [...w.submitted].sort((a, b) => a.time - b.time)) {
    if (wonKeys.has(key(c.chainId, c.id))) w.streak = Math.max(w.streak, ++run);
    else if (c.status === 'not_selected') run = 0;
  }

  const byPay = [...w.won].sort((a, b) => Number((b.payout ?? 0n) - (a.payout ?? 0n)));
  w.biggestWin = byPay[0] ?? null;
  w.biggestBounty = [...w.funded].sort((a, b) => Number(b.put - a.put))[0] ?? null;
  const all = [...w.created, ...w.submitted, ...w.funded].filter((x) => x.time).sort((a, b) => a.time - b.time);
  w.first = all[0] ?? null;
  w.highlights = [...byPay, ...[...w.submitted].sort((a, b) => b.time - a.time)].filter((x) => x.proofUri);
  w.chains = [...new Set([...w.created, ...w.funded, ...w.submitted, ...w.won].map((x) => CHAINS[x.chainId].name))];
  w.empty = !w.created.length && !w.funded.length && !w.submitted.length && !w.won.length;
  w.persona = persona(w);
  return w;
}

export function persona(w) {
  const c = w.created.length, s = w.submitted.length, n = w.won.length;
  if (w.empty) return ['The Lurker', 'No proof yet. 2027 is wide open.'];
  if (n >= 3 && n / Math.max(s, 1) >= 0.4) return ['The Closer', 'You do not just submit. You win.'];
  if (s >= 10) return ['The Proof Machine', 'Pics? You had plenty. It happened.'];
  if (w.contributed > w.earned && c >= s && c > 0) return ['The Patron', 'You paid for things to happen.'];
  if (w.funded.some((f) => !f.mine) && !c && !s) return ['The Backer', 'You put ETH behind other people\'s ideas.'];
  if (n > 0) return ['The Earner', 'Did it, proved it, got paid.'];
  if (s > 0) return ['The Contender', 'You showed up with proof.'];
  return ['The Instigator', 'You started something.'];
}

/** Everyone's 2026, from v3 contract events only. */
export function buildGlobal(events) {
  const ev = events.filter((e) => inYear(e.time));
  const of = (t) => ev.filter((e) => e.type === t);
  const cancelled = new Set(events.filter((e) => e.type === 'cancelled').map((e) => key(e.chainId, e.bounty)));
  const created = of('created'), claims = of('claimed'), wins = of('accepted');
  let contributed = 0n;
  for (const e of ev) {
    if (cancelled.has(key(e.chainId, e.bounty))) continue;
    if (e.type === 'created' || e.type === 'joined') contributed += e.amount;
    else if (e.type === 'withdrew') contributed -= e.amount;
  }
  const paid = wins.reduce((s, e) => s + e.payout, 0n);
  const titles = new Map(events.filter((e) => e.type === 'created').map((e) => [key(e.chainId, e.bounty), e.title]));
  const rank = (list, val) => {
    const m = new Map();
    for (const e of list) m.set(e.who, (m.get(e.who) ?? 0n) + val(e));
    return [...m].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0)).slice(0, 5);
  };
  const months = Array(12).fill(0);
  for (const e of [...created, ...claims]) months[new Date(e.time * 1000).getUTCMonth()]++;
  const max = Math.max(...months);
  return {
    created: created.length, claims: claims.length, wins: wins.length, contributed, paid,
    people: new Set([...created, ...claims, ...of('joined')].map((e) => e.who)).size,
    busiest: max ? { month: monthName(months.indexOf(max)), count: max } : null,
    topEarners: rank(wins, (e) => e.payout),
    topPosters: rank(created, () => 1n),
    biggest: [...wins].sort((a, b) => (b.payout > a.payout ? 1 : -1)).slice(0, 5).map((e) => ({
      title: titles.get(key(e.chainId, e.bounty)) || 'Bounty',
      payout: e.payout,
      url: bountyUrl(e.chainId, e.bounty + CHAINS[e.chainId].offset),
    })),
  };
}
