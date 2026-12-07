# Wider Apex research pool

The existing Monday scan owner supplies the optional `alternatives` field on
the original weekly research export. Installing the dashboard does not connect
that external writer. Until it publishes evidence, alternatives remain unknown.

## What the owner checks

Continue through the wider ranked list after selecting targets, including
eligible names outside technology. Preserve the original rank and rules.
Evaluate each alternative independently, in place of the candidate it could
replace. Keep the full comparison, blocked candidates, data gaps and assumptions
privately. Do not assume that several alternatives fit together.

Each affirmative check needs a reference to dated evidence from the same run.

| Check | Evidence retained privately |
|---|---|
| research | Passed the applicable strategy and price rules, including any additional vetoes. Verified research levels, maximum price, ranking and approved sources |
| tradable | Instrument eligible for the proposed order type |
| earnings | Earnings window checked under this scan's rules |
| wash | Applicable wash checks and any approved waiver verified |
| exit | No opposing exit or unresolved holding review |
| name | Proposed allocation fits the position limit |
| theme | Current theme mapping and post-substitution exposure pass |
| cluster | Separate cluster exposure passes |
| leverage | Leverage and maintenance pass after substitution |
| room | A valid quantity fits the proposed replacement scenario after outstanding commitments |

Account separation, owner-managed exclusions, live confirmation and the
distinction between research and available funding still apply. Missing room
evidence leaves the alternative unverified. Preserve its research result.
Market conditions and holdings can change. Recheck everything before any
decision. Alternatives never feed sizing, confirmations or brokerage actions.

## Prepare the export

From the repository root, supply private JSON on stdin. Keep inputs outside
the repository. The following example creates a synthetic input in memory.

```sh
node --input-type=module <<'JS' | node producer/apex-alternatives.mjs
import Alt from './ui/apex-alternatives.js'
const asOf = '2026-12-07T07:13:00-05:00'
const rulesVersion = 'v2.8.5'
const scan = {asOf, rulesVersion, targets:{FIRST:8}}
const checks = Object.fromEntries(Alt.gates.map(g=>[g,{pass:true,evidence:'synthetic/'+g}]))
const candidates = [
  {sym:'SECOND',rank:2,limit:100,stop:90,target:120,maxPx:103,orderType:'limit',checks},
  {sym:'THIRD',rank:3,checks:{theme:{pass:false,evidence:'synthetic/theme-veto'}}}
]
const pool = {asOf,rulesVersion,source:'synthetic/run',complete:true,expectedCount:2,candidates}
console.log(JSON.stringify({scan,pool}))
JS
```

1. Use the original scan object for `scan`, including exclusions. In `pool`,
   provide the original timestamp, rules version, immutable private source
   reference and the count from the full remaining candidate manifest. Include
   every non-selected candidate in that manifest, even documented failures.
   Use unique positive integer ranks and one row per symbol. A documented
   failure can end review early. If any case remains unresolved, omit the
   entire optional block and report incomplete coverage privately.
2. For each pass, provide the numeric levels above. Stop-limit entries also
   need `trigger`. Optional setup labels are normal, pullback, overextended,
   overextended pullback and breakout. Omit other labels. Omit prior closes
   from public output unless redistribution is authorized. Where authorized,
   supply `priorClose`, a private `priorCloseEvidence` reference verifying the
   original prior regular-session close and explicit `publishPriorClose: true`.
3. Run `node producer/apex-alternatives.mjs < "$PRIVATE_INPUT"`. On success,
   insert only stdout as `scan.alternatives`. Check the allowlisted fields for
   public distribution. Do not publish private references, underlying account
   records or restricted provider data. A complete scan with zero eligible
   alternatives publishes an empty rows array. Never reuse a prior block.
4. Run `node producer/apex-alternatives.test.mjs` and the usual publication
   checks. Verify the served export and dashboard. A validation failure
   leaves alternatives unavailable. Preserve valid primary research and
   record the failed step for recovery.

The helper checks consistency, coverage counts, gate attestations, conflicting
exclusions and the unrounded reward-to-risk floor. Only the scanner can verify
the underlying sources, candidate manifest and account calculations. The
dashboard separately checks weekly freshness before showing the ranked list.
