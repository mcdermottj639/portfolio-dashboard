// Private, research-only replay. This module is never an input to live decisions or eval-1.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import Apex from '../ui/apex.js';
import { etDate } from './market.mjs';

const check = ok => { if (!ok) throw new Error('Invalid private research evidence'); };
const label = v => typeof v === 'string' && v.trim().length > 0;
const positive = v => Number.isFinite(v) && v > 0;
const fraction = v => Number.isFinite(v) && v >= 0 && v <= 1;
function time(v) {
  const t = Date.parse(v);
  check(Number.isFinite(t) && new Date(t).toISOString() === v);
  return t;
}
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
export const seal = decision => createHash('sha256').update(JSON.stringify(canonical(decision))).digest('hex');
const floorCent = x => Math.floor(x * 100 + 1e-8) / 100;
const ceiling = p => floorCent(Math.min(p.maxPx, (p.target + Apex.C.RR_MIN * p.stop) / (1 + Apex.C.RR_MIN)));
function validatePick(p) {
  check(label(p.sym) && /^[A-Z][A-Z0-9.-]{0,11}$/.test(p.sym) && !['IREN','SPY'].includes(p.sym) &&
    p.orderType === 'limit' && p.eligible === true && label(p.evidence));
  check([p.limit,p.stop,p.target,p.maxPx,p.priorClose].every(positive) &&
    p.stop < p.limit && p.limit <= ceiling(p) && p.limit === floorCent(p.limit));
  check(fraction(p.capacity) && p.capacity > 0);
}
function validateDecision(d) {
  check(d.protocol === 'apex-forward-1' && d.book === 'Apex' && label(d.rules) &&
    label(d.source) && label(d.calendarSource) && label(d.costSource));
  check(fraction(d.roundTrip) && fraction(d.annualCarry) && d.rrFloor === Apex.C.RR_MIN);
  check(Array.isArray(d.sessions) && d.sessions.length === 30 &&
    Number.isInteger(d.expirySession) && d.expirySession >= 1 && d.expirySession <= 30);
  let last = time(d.priorCloseAt);
  check(last <= time(d.frozenAt) && time(d.frozenAt) < time(d.sessions[0].open));
  for (const day of d.sessions) {
    const o = time(day.open), c = time(day.close);
    check(last < o && o < c && etDate(new Date(o)) === day.date && etDate(new Date(c)) === day.date &&
      ![0,6].includes(new Date(day.date).getUTCDay()) && etDate(new Date(last)) < day.date);
    last = c;
  }
  validatePick(d.original);
  check(d.original.capacity === 1 && d.original.limit * 100 <= d.original.priorClose * 90 + 1e-8);
  if (d.alternatives === null) return undefined; // no verified screen
  check(Array.isArray(d.alternatives));
  const seen = new Set([d.original.sym]);
  for (const p of d.alternatives) {
    validatePick(p);
    check(!seen.has(p.sym) && Number.isSafeInteger(p.rank) && p.rank > 0);
    check(p.limit * 100 <= p.priorClose * 95 + 1e-8 && p.limit * 100 > p.priorClose * 90 + 1e-8);
    seen.add(p.sym);
  }
  return [...d.alternatives].sort((a,b) => a.rank - b.rank || (a.sym < b.sym ? -1 : 1))[0] ?? null;
}
function barFor(data, day, sym, cutoff) {
  const obs = data[day.date], b = obs?.bars?.[sym];
  if (!b) return null;
  check(label(obs.source) && time(day.close) <= time(obs.knownAt) && time(obs.knownAt) <= cutoff);
  check([b.o,b.h,b.l,b.c].every(positive) && b.l <= Math.min(b.o,b.c) && b.h >= Math.max(b.o,b.c));
  return b;
}
function simulate(d, data, p, reprice, cutoff) {
  const mature = cutoff >= time(d.sessions[29].close);
  const result = { state:'pending', entered:null, net:null, reviewAfter:d.sessions[4].close,
    fiveSessionReview:'pending', targetBeforeEntry:null };
  const unknown = () => ({...result,state:'unknown',fiveSessionReview:
    result.fiveSessionReview === 'pending' && cutoff >= time(d.sessions[4].close) ? 'unknown' : result.fiveSessionReview});
  if (p === undefined) return unknown();
  if (p === null) return {...result,state:'cash',net:mature ? 0 : null,fiveSessionReview:'none'};
  let entry, size = p.capacity;
  for (const [i,day] of d.sessions.entries()) {
    if (!entry && i >= d.expirySession) break;
    if (time(day.close) > cutoff) return result;
    const b = barFor(data,day,p.sym,cutoff);
    if (!b) return unknown();
    let intraday = false;
    if (!entry) {
      let bid = p.limit;
      if (reprice && i > 0) {
        // Only indicators from the preceding completed session may affect today's bid.
        const v = data[day.date].preOpen, prev = d.sessions[i-1].close;
        if (!v || v.eligible === null) return unknown();
        check(label(v.source) && v.through === prev && time(prev) <= time(v.knownAt) &&
          time(v.knownAt) < time(day.open) && typeof v.eligible === 'boolean');
        bid = 0;
        if (v.eligible) {
          check(positive(v.ma20) && positive(v.atr14) && fraction(v.capacity) && positive(v.maxPx));
          bid = floorCent(Math.min(v.ma20 + 2*v.atr14,ceiling(p),v.maxPx));
          if (bid > p.stop && v.capacity > 0)
            size = Math.min(v.capacity,(1-p.stop/p.limit)/(1-p.stop/bid));
          else bid = 0;
        }
      }
      if (!result.targetBeforeEntry && b.h >= p.target) {
        result.targetBeforeEntry = b.o >= p.target || b.l > bid ? {day:i+1,order:'before'}
          : b.o > bid ? {day:i+1,order:'ambiguous'} : null;
      }
      if (b.l <= bid) {
        entry = Math.min(b.o,bid);
        intraday = b.o > bid;
        result.state = 'entered';
        result.entered = i+1;
        if (i<5) result.fiveSessionReview = 'none';
        result.investedFraction = size;
      }
      if (i===4 && !entry && d.expirySession>5) result.fiveSessionReview = 'review';
      if (!entry) continue;
    }
    let exit;
    if (b.o <= p.stop || (!intraday && b.o >= p.target)) exit = b.o;
    else if (b.l <= p.stop) exit = p.stop;
    else if (b.h >= p.target && (!intraday || b.c >= p.target)) exit = p.target;
    else if (i===29) exit = b.c;
    if (exit !== undefined) {
      const carry = d.annualCarry * (i+2-result.entered)/252;
      if (mature) result.net = size * (exit/entry - 1 - d.roundTrip - carry);
      result.exitSession = i+1;
      break;
    }
  }
  if (result.fiveSessionReview === 'pending') result.fiveSessionReview = 'none';
  if (!entry) {
    result.state = 'unfilled';
    if (mature) result.net = 0;
  }
  return result;
}
function pairs(rows, arm, matchedOnly=false) {
  const valid = rows.filter(r => (!matchedOnly || r.alternativeStatus==='matched') &&
    Number.isFinite(r.original.net) && Number.isFinite(r[arm].net));
  const mean = fn => valid.length ? valid.reduce((a,r)=>a+fn(r),0)/valid.length : null;
  return {n:valid.length,original:mean(r=>r.original.net),challenger:mean(r=>r[arm].net),
    difference:mean(r=>r[arm].net-r.original.net)};
}
export function compare(input) {
  const cutoff = time(input.asOf), ends = new Map(), seen = new Set();
  check(Array.isArray(input.cases));
  const rows = input.cases.map(({decision:d,digest,receipt,observations:data})=>{
    check(digest===seal(d) && label(receipt) && !seen.has(digest) && time(d.frozenAt)<=cutoff);
    seen.add(digest);
    const alt = validateDecision(d);
    const end = d.sessions[29], first = d.sessions[0];
    check((ends.get(d.original.sym) ?? -Infinity) < time(first.open));
    ends.set(d.original.sym,time(end.close));
    check(data && typeof data==='object' && !Array.isArray(data));
    const mature = time(end.close)<=cutoff;
    const startSpy = mature && barFor(data,first,'SPY',cutoff), endSpy = mature && barFor(data,end,'SPY',cutoff);
    return {digest,mature,alternativeStatus:alt===undefined?'unknown':alt===null?'none':'matched',
      original:simulate(d,data,d.original,false,cutoff),repriced:simulate(d,data,d.original,true,cutoff),
      alternative:simulate(d,data,alt,false,cutoff),
      spy:startSpy && endSpy ? endSpy.c/startSpy.o-1-d.roundTrip : null};
  });
  return {protocol:'apex-forward-1',mode:'simulation',cases:rows.length,mature:rows.filter(r=>r.mature).length,
    repriced:pairs(rows,'repriced'),alternativeAll:pairs(rows,'alternative'),
    alternativeMatched:pairs(rows,'alternative',true),rows};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const input=JSON.parse(readFileSync(0,'utf8'));
    if (process.argv[2]==='--seal') {validateDecision(input);console.log(seal(input));}
    else console.log(JSON.stringify(compare(input),null,2));
  } catch {
    console.error('Invalid private forward evidence. Check producer/APEX-FORWARD.md.');
    process.exitCode=1;
  }
}
