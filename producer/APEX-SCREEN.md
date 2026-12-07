# Diagnose lost Apex opportunities

Run this private check on the original live scan, including weeks with zero picks.
It reads local JSON, writes a private report to stdout and has no broker, network,
publication or strategy authority. Never send the input or report to public logs.
The existing external scanner must supply the evidence. This command cannot
recover unpublished names or verify a claim of completeness.

```sh
node producer/apex-screen.mjs < data/apex-targets.json
node producer/apex-screen.mjs < "$PRIVATE_INPUT" > "$PRIVATE_REPORT"
node --test producer/apex-screen*.test.mjs
```

The first command describes the saved export. Verify its date independently.
A review-only receipt is also accepted and remains partial. Missing fields return
null. For richer diagnostics wrap the export in a JSON object under `scan`.
The following optional fields sit beside it.

- `wide` takes a private `source` reference and counts `returned`, `newNames`,
  `checked` and `selected`. Set `checkedFromNew` true only if the checked names
  are a distinct subset of those new names. Preserve eligibility exclusions
  separately. An unchecked name is an unknown opportunity.
- `deployment` takes a private `source`, `now` and `ifAllFill` leverage from
  the same account and instant. Use the reconciled outstanding quantities,
  including partials. Results use the current reload and cruise references.
  Negative remaining amounts indicate excess. These scenarios omit subsequent
  market moves and do not establish borrowing capacity.
- `pool` follows the [private alternatives input](APEX-ALTERNATIVES.md).
  Keep the entire remaining manifest, including unreviewed names. A partial
  audit accepts `complete:false`, an unknown or larger `expectedCount` and
  rows with no rank or checks yet. Mark never-reviewed names `reviewed:false`.
  Give each check a boolean `pass` and dated private `evidence` reference.
  Missing evidence leaves that check unknown. Never pass the report back as
  a scan, a shortlist or an alternatives export.

## Read the results

1. Keep coverage, selections, proposals, submitted orders and fills separate.
   Archive the original rules and time, membership, shortlist ordering and
   exclusions. Compare consecutive symbol sets. Never infer turnover from an
   incomplete change log. The tool reports explicit counts only. Gate counts
   overlap and a name can be both data-limited and independently blocked.
2. For each remaining name record optional `growthStatus` as `observed`,
   `missing` or `notRequested`. A documented research veto alongside missing
   growth needs an `independentResearchFailure` reference or it is flagged.
   Verify gap treatment and any supported score cap against the original rule.
   Check [SEC evidence](APEX-SCREEN-SEC.md) when the metric matches. Preserve
   corrections separately. Do not substitute a different metric.
3. For every R/R rejection preserve `reasonCode:"rr"`, symbol, executable
   limit, stop, tp1 or target, ATR, setup, trigger, basis for both exit levels,
   input timestamps and full-precision calculation privately. The tool also
   recognizes the legacy wording beginning “R/R at entry” and the partial
   receipt's named list. Other legacy wording can undercount. It checks
   cent-priced geometry against today's floor without rounding ratios.
   Verify any discrepancy using original unrounded inputs. A near miss is
   within 0.10 below the floor. Missing or finer-than-cent prices stay ungraded.
   Symmetry means the two distances differ by at most one cent. The ATR flag
   allows two cents for rounded inputs. Neither establishes the actual formula.
   If target and stop both move two ATR with the entry, the ratio remains one.
   Record this separately from a small price miss. Never inflate the target
   or tighten a stop just to clear the floor.
4. Review unclassified names under the current map. Preserve the conservative
   cap treatment until verified. Check simultaneous size, theme, cluster,
   name, wash, earnings, margin and open-order constraints independently.
   Document the binding limit, headroom before and after, and the effect of
   rounding to whole shares. Never add the room of mutually exclusive scenarios.
5. `byStatus` partitions only supplied remaining rows. A documented veto wins
   over incomplete checks. `overlappingBlocks` counts each evidenced failure.
   `validatedProjectionCount` checks the structure of an independently
   attested complete alternatives input. Null includes invalid or unavailable
   inputs. Zero means a valid empty projection. No value proves eligibility
   today. Review the source and rerun the dedicated validator before publication.

## Test broader screening privately

Freeze one universe before outcomes. Preserve the incumbent shortlist. On a
separate copy compute cheap technical feasibility across the available universe
where sourced levels permit. Keep missing inputs visible. Compare equal review
budgets, including names farther from their highs and independently classified
non-tech names. Preserve ranks, all reasons and no-pick weeks. Do not reuse paper
candidates as live inputs. Compare matched dates on identical capacity, costs,
idle reserves, adverse gaps and downside. Count actual executions separately
using [the execution ledger](APEX-EXECUTION.md). Higher coverage alone cannot
justify changing live selection. Any different breakout exit requires its own
frozen test and owner decision.
