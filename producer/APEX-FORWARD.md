# Prospective Apex entry study

This local simulator compares decisions frozen before the first eligible open.
It cannot submit an order, authorize a new limit, publish research, grade the
locked eval-1 study or establish a broker fill. Use the [execution ledger](APEX-EXECUTION.md)
for documented broker activity. Keep all inputs, hashes, outputs and evidence
private and outside the repository. Never send raw data to Actions or public logs.

## Run a synthetic example

From the repository root with Node 22 or later, run

```sh
node producer/apex-forward.test.mjs
node producer/apex-forward.test.mjs --example | node producer/apex-forward.mjs
node producer/apex-forward.test.mjs --example
```

The example prints the exact input structure. Its fictional prices and calendar
are test fixtures. The example's resting bid misses. The simulated capped bid
enters in session two at reduced size. Supplying observations only through
session five lets the operator inspect interim reviews without grading a return.

## Freeze before outcomes

1. Start with the first eligible new scan. Preserve its exact rules version,
   timestamps, original export, full ranked screen (including exclusions),
   eligibility and capacity checks, and approved input sources. Record no-pick
   weeks, incomplete evidence and unavailable signals separately in the private
   coverage log. Never backfill from later winners. Use one deep decision per
   original symbol per 30 sessions. Feed cases in chronological order.
2. Freeze the example's `decision` object. Use canonical UTC instants with
   milliseconds. Supply the sourced, consecutive 30 regular US sessions,
   including early closes and excluding closures. The original decision must
   be frozen no later than the instant before session one's open. Supply the
   preceding session's actual close time, prior close prices on a consistent
   share basis, original expiry expressed as the final eligible session number,
   actual maximum prices, the applicable reward/risk floor and cost assumptions.
   If a hard expiry falls intraday or eligibility starts intraday, record the
   exclusion in coverage. This daily model cannot resolve those cases.
3. Use only fully eligible plain limits with all live gates independently
   verified against the frozen account. Check theme and concentration room,
   risk, wash, earnings, current orders and other restrictions. Preserve source
   references for each decision. The simulator reads the current Apex floor
   and rejects a different frozen floor. Reproduce older studies with their
   original code revision. The original limit must be at least 10% below prior
   close. Set original capacity to 1, meaning its verified reserved dollars.
4. Record all independently eligible alternatives with limits 5% to under 10%
   below prior close. Use original ranks, lower first, then ticker alphabetically.
   Capacity is the fraction of those same reserved dollars independently
   feasible for that alternative. Include eligible non-tech names. An empty
   list affirms no eligible alternative and leaves the reserve in cash. Use
   null if that screen was incomplete. Keep blocked names and reasons in the
   private evidence, outside this eligible list.
5. Compute a SHA-256 digest of the validated decision. Store the decision
   and digest in independently timestamped, immutable private storage before
   the first open. Record that evidence reference in `receipt`. A hash alone
   cannot prove when the decision existed. Never regenerate it to hide an edit.
   Preserve subsequent corrections and revisions separately.

```sh
node producer/apex-forward.mjs --seal < "$PRIVATE_DECISION"
node producer/apex-forward.mjs < "$PRIVATE_STUDY"
```

## Append evidence and review

Supply each completed session under its Eastern date in `observations`. Include
daily regular-session open, high, low and close for the original, chosen alternate
and SPY, with evidence and first availability after the close. Use comparable
share units throughout. Reconcile splits, distributions and extraordinary events
before grading. Mark unresolvable paths unknown. Do not use future observations
for an interim export.

For each still-pending repriced arm after day one, preserve the pre-open
eligibility check with evidence and availability before that open. Use only
indicators through the preceding close. Supply the 20-session average and
14-session Wilder ATR, remaining capacity fraction and current maximum when
eligible. A verified ineligible session skips that day. Missing evidence leaves
the repriced path unknown. A broker action, including cancellation or a changed
exit, remains separate from all three frozen simulations.

- Original and alternative keep their frozen limits, stops and targets.
- Repricing starts at the original limit. Each later bid is the lower of the
  refreshed average plus twice ATR, both price maxima and the frozen reward/risk
  ceiling. Round down to cents. Never bid at or below the stop. Shrink simulated
  exposure to preserve the original planned dollar loss at the bid, the original
  reserve and verified capacity. Gap losses may exceed planned risk.
- A day-five review means a simulated limit remained pending through that
  close. A target reached first prompts earlier review. If intraday sequence
  is uncertain, the output flags ambiguity. Neither cue changes the simulation.
  Log the thesis, eligible status, adverse move, outstanding broker orders and
  evidence actually available at review time. Mark missing evidence unknown.
  A null target flag means no trigger observed in the covered path.
- No automatic collection, scheduling, eligibility validation, evidence custody
  or review notification is installed. Verify session completeness, receipt time,
  actual inputs and source eligibility independently. The command checks format,
  ordered dates, known times, digest consistency, original overlap and basic
  price constraints. It cannot authenticate those claims.

## Interpret the output

Grade only at the common session-30 close, including earlier exits. A touched
bid enters fully at the better of the opening price and limit. Model adverse
stop gaps, favorable target gaps and immediate flattening on a gap through
the stop. Prefer the stop on ambiguous bars. After an intraday entry credit a
same-day target only if the close confirms it. Hold remaining entries through
the final close. Missed and idle dollars earn zero. Charge the documented
round-trip fraction on invested dollars and effective annual carrying fraction
times invested sessions divided by 252. SPY is an unlevered next-open to final-close
reference with the same round-trip fraction. Missing benchmark evidence stays null.

Each arm reports its simulated entry session, exit session and invested fraction
when observed. Net values are returns per reserved dollar in decimal units.
A missing entry date can indicate pending, unknown, cash or unfilled. Inspect
state. Pairwise means use only mature pairs with known returns. Report the count,
missing cases, all-signal alternatives including verified cash, and the matched
subset separately. Review fill rates, worst losses, SPY, costs, dependence by
date and concentration in winners from the private rows. Do not compound these
overlapping single-slot simulations. They omit queues, partials, integer share
rounding, portfolio interactions, taxes and exact financing. The first 30 mature
pairs are an interim review only. Any production change needs separate evidence
and owner approval.
