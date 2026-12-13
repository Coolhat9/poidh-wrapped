# poidh Wrapped 2026

A free, read-only year in review for any wallet or ENS name on poidh, built for the "Build poidh Wrapped 2026" bounty.

Static files, no build step, no backend, no wallet code.

## Data
- **Records and links:** `poidh.xyz/account/[address]/data` (and `/[chain]/bounty/[id]/data` as a payout fallback).
- **Dates and amounts:** events from the poidh v3 contracts on Ethereum, Arbitrum and Base, via Blockscout's public `getLogs` API.
- **ENS:** api.ensideas.com, with api.ensdata.net as fallback.

## Counting rules (UTC year 2026)
| Stat | Rule |
|---|---|
| Created | Bounties the wallet issued, created in 2026 (cancelled ones are counted and labelled) |
| Funded | Bounties with net ETH from the wallet in 2026, own included, cancelled excluded |
| ETH contributed | Creation + join amounts, minus withdrawals, in 2026 |
| Claims submitted | Claims created in 2026 |
| Claims won | Accepted claims whose acceptance happened in 2026 |
| ETH earned | `payout` from `ClaimAccepted` (after the 2.5% fee) |

Where there is no v3 event (older v2 records, or an explorer outage) the app estimates from poidh's JSON and says so on screen.

"All of poidh" is counted from v3 contract events only.

## Run
`python3 -m http.server` then open http://localhost:8000. Tests: `npm test`.

## Deploy (GitHub Pages)
Push these files to the root of a repo, then Settings > Pages > Deploy from a branch > `main` / root.
If your URL differs from `coolhat9.github.io/poidh-wrapped`, update the `og:` tags and source link in `index.html`.
Set `BOUNTY_URL` in `app.js` to the bounty's page.

MIT licensed. Inter (`inter.woff2`) is by the Inter project authors under the SIL Open Font License 1.1.
