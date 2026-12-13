// Synthetic fixtures for unit tests only. The app never uses them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeLog, buildWrap, applyAmounts, buildGlobal, TOPICS } from './core.js';

const ME = '0x' + 'ab'.repeat(20), OTHER = '0x' + 'cd'.repeat(20);
const T = Object.fromEntries(Object.entries(TOPICS).map(([h, n]) => [n, h]));
const w = (n) => BigInt(n).toString(16).padStart(64, '0');
const E = 10n ** 18n;
const at = (m, d = 1) => Date.UTC(2026, m, d) / 1000;
const log = (type, time, topics, words) => ({ topics: [T[type], ...topics.map((x) => '0x' + w(x))], data: '0x' + words.join(''), timeStamp: '0x' + time.toString(16) });
const str = (s) => w(Buffer.byteLength(s)) + Buffer.from(s).toString('hex').padEnd(64, '0');
const created = (id, who, title, amount, time) => log('created', time, [id, who], [w(192), w(256), w(amount), w(time), w(0), w(0), str(title), str('d')]);
const ev = (...logs) => logs.map((l) => decodeLog(l, 8453));

const events = ev(
  created(5, ME, 'Build an app', E, at(1)),
  log('joined', at(2), [6, ME], [w(E / 2n), w(E), w(0)]),
  log('accepted', at(3), [6, 9, ME], [w(OTHER), w(E), w(E * 975n / 1000n), w(E / 40n), w(0)]),
  log('joined', at(4), [7, ME], [w(E), w(E), w(0)]),
  log('withdrew', at(5), [7, ME], [w(E), w(0), w(0)]),
);
const rec = (bountyId, onChainId, o = {}) => ({ chainId: 8453, bountyId, onChainId, title: 'Bounty ' + bountyId, createdAt: String(at(1)), amount: String(E), relationship: {}, ...o });
const account = {
  bounties: [
    rec(991, 5, { relationship: { createdByProfile: true } }),
    rec(992, 6, { relationship: { fundedByProfile: true } }),
    rec(993, 7, { relationship: { fundedByProfile: true } }),
    rec(994, 8, { createdAt: String(at(0) - 10), relationship: { createdByProfile: true } }),
  ],
  claims: [{ chainId: 8453, claimId: 995, onChainId: 9, title: 'proof', createdAt: String(at(2, 5)), isAccepted: true, claimStatus: 'won', proofUri: 'ipfs://x', bounty: { bountyId: 992, onChainId: 6, title: 'Show a photo' } }],
};

test('decodes titles and amounts', () => {
  assert.equal(events[0].title, 'Build an app');
  assert.equal(events[0].amount, E);
  assert.equal(events[0].who, ME);
});
test('counts only 2026, nets withdrawals, uses onchain payout', () => {
  const r = buildWrap(ME, account, events, new Set([1, 42161, 8453]));
  assert.equal(r.created.length, 1);
  assert.equal(r.funded.length, 2);
  assert.equal(r.contributed, E + E / 2n);
  assert.equal(r.submitted.length, 1);
  assert.equal(r.won.length, 1);
  assert.equal(r.earned, E * 975n / 1000n);
  assert.equal(r.streak, 1);
  assert.equal(r.approx.size, 0);
  assert.equal(r.won[0].url, 'https://poidh.xyz/base/bounty/992?claim=995');
});
test('estimates and says so when a chain has no logs', () => {
  const r = buildWrap(ME, account, [], new Set());
  assert.ok(r.approx.size > 0);
  applyAmounts(r, new Map([['8453:992', String(E)]]));
  assert.equal(r.earned, E * 975n / 1000n);
});
test('empty wallet', () => {
  const r = buildWrap(OTHER, {}, [], new Set([8453]));
  assert.ok(r.empty);
  assert.equal(r.persona[0], 'The Lurker');
});
test('global totals', () => {
  const g = buildGlobal(events);
  assert.equal(g.created, 1);
  assert.equal(g.wins, 1);
  assert.equal(g.contributed, E + E / 2n);
});
export { account, events, ME, created, log, w };
