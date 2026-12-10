# Capture times for a new private review

> HISTORICAL path since December 10 2026. The build now measures every time itself
> ([code-run review](APEX-PROACTIVE.md)). Use this helper only for reviewer rows.

Use an isolated clean checkout. Plan and stage slow work first. Never use this
helper on a previous review. It does not inspect a broker or certify any check.

1. Immediately before requesting every fresh account and order input, run
   `node producer/apex-clock.mjs begin`. That measured start bounds both reads.
2. Obtain all fresh evidence, including complete orders, independent account
   checks, and a timestamped ask after the start. Keep any earlier source
   account and order timestamps in the corresponding fields. Missing required
   source evidence still blocks eligibility. Never substitute a download for
   the broker's trade or ask timestamp.
3. Complete the independent review at exact whole-book quantities. Write the
   normal proof object to ignored `producer/raw/apex-draft-private.json`, omitting
   checkedAt. Omit accountAt and ordersAt only when the measured pre-request
   boundary is conservative for the actual fresh reads. Never include a row
   with missing evidence. For no eligible rows use the normal instruments-only
   path and explain every gap.
4. Run `node producer/apex-clock.mjs finish-reviewed` immediately. It records
   the actual completion clock and writes the original apex-checks.json once.
   Publish and verify through the normal guarded path. A refusal never permits
   replacing timestamps. Only a separate new review with new reads can qualify.
