# poidh Wrapped 2026

A free, read-only year in review for any wallet or ENS name on poidh, built for the "Build poidh Wrapped 2026" bounty.

Static files, no build step, no backend, no wallet code.

## Data
- **Records, links and amounts:** `poidh.xyz/account/[address]/data`, and `/[chain]/bounty/[id]/data` for payout amounts.
- **Exact dates (when available):** poidh v3 contract events via Blockscout, given 7 seconds. Blockscout is retiring keyless access, so without them contributions and wins are dated by when the bounty or claim was created, and the page says so.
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

"All of poidh" is counted from v3 contract events and is shown only when they load.

## Run
`python3 -m http.server` then open http://localhost:8000. Tests: `npm test`.

## Deploy (GitHub Pages)
Push these files to the root of a repo, then Settings > Pages > Deploy from a branch > `main` / root.
If your URL differs from `coolhat9.github.io/poidh-wrapped`, update the `og:` tags and source link in `index.html`.
Set `BOUNTY_URL` in `app.js` to the bounty's page.

MIT licensed. Fonts: Pixeloid Sans by GGBotNet and Geist Mono by Vercel, both under the SIL Open Font License 1.1.
