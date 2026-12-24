// Display-only source clocks. All inputs already belong to the loaded dashboard.
(function (root) {
  'use strict';
  const zone = 'America/New_York';
  const Live = typeof module === 'object' && module.exports ? require('./apex-live.js') : root.ApexLive;
  const clock = new Intl.DateTimeFormat('en-US', {timeZone:zone, hour:'numeric', minute:'2-digit'});
  const calendar = new Intl.DateTimeFormat('en-CA', {timeZone:zone, year:'numeric', month:'2-digit',
    day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
  function local(ms) {
    const p = Object.fromEntries(calendar.formatToParts(ms).map(x => [x.type, x.value]));
    return {day:p.year+'-'+p.month+'-'+p.day, minute:Number(p.hour)*60+Number(p.minute)};
  }
  // Hourly snapshots start at 8:35 ET, ending one run after the session.
  // Use calendar days, not elapsed hours, across weekends and DST changes.
  const graceMinutes=15, firstRun=8*60+35;
  // The first build of the day reads every input and lands later than the rest:
  // 8:41 to 9:15 on the nine sessions of Dec 7-23 2026, six of them after 8:50.
  // Fifteen minutes would call it stale on most mornings.
  const firstGrace=45;
  const monthDay = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
  function hourlyWindow(today, sessionClose) {
    const cursor=new Date(today.day+'T12:00:00Z');
    let previous=null, current=null, next=null;
    for (let offset=-7; offset<=7; offset++) {
      const day=new Date(cursor.getTime()+offset*86400000).toISOString().slice(0,10);
      const close=sessionClose(day);
      if (close===undefined && offset>=0) break;
      if (close==null) continue;
      for (let minute=firstRun; minute<=close+35; minute+=60) {
        if (offset>0 || (offset===0 && minute>today.minute)) {
          next={day,minute};
          return {previous,current,next};
        }
        previous=current;
        current={day,minute};
      }
    }
    return {previous,current,next};
  }
  function timeOf(minute) {
    const hour=Math.floor(minute/60);
    return (hour%12||12)+':'+String(minute%60).padStart(2,'0')+(hour<12?' AM':' PM');
  }
  function dayOf(day, today) {
    const year=day.slice(0,4);
    return monthDay.format(Date.parse(day+'T12:00Z'))+(year===today.day.slice(0,4)?'':' '+year);
  }
  function when(slot, today) {
    if (!slot || slot.minute===null) return 'unknown';
    return timeOf(slot.minute)+' ET '+dayOf(slot.day,today);
  }
  function hourlyLabel(stamp, window) {
    const {previous,current,next,today}=window;
    const seen=stamp?.seen;
    const missed=slot=>!!(slot && seen && (seen.day<slot.day ||
      (seen.day===slot.day && seen.minute!==null && seen.minute<slot.minute)));
    // A later slot must never give an already overdue source another grace period.
    const late=missed(current);
    const waiting=late && !missed(previous) && current.day===today.day &&
      today.minute-current.minute<(current.minute===firstRun?firstGrace:graceMinutes);
    const stale=late && !waiting;
    const prefix=stale?'Stale · ':waiting?timeOf(current.minute)+' due · ':'';
    // Wrap between timestamps first so the Next label stays with its time.
    const group=text=>text.replaceAll(' ','\u00a0');
    const short=prefix+group('Refreshed '+when(seen,today));
    return {text:short+' · '+group('Next '+when(next,today)),short,stale};
  }
  // Compare ET calendar slots. A Friday close stays current until a scheduled run.
  function due(now, cadence, sessionClose) {
    if (cadence === 'event' || cadence === 'fortnight') return null;
    const today = local(now);
    if (cadence==='hourly') return {today,...hourlyWindow(today,sessionClose)};
    const cursor = new Date(today.day+'T12:00:00Z');
    for (let i=0; i<8; i++, cursor.setUTCDate(cursor.getUTCDate()-1)) {
      const day = cursor.toISOString().slice(0,10), weekday = cursor.getUTCDay();
      const available = i ? 1440 : today.minute;
      if (cadence === 'business' || cadence === 'weekly') {
        // The pick list follows the Apex week. The business check still runs on Mondays.
        const minute = cadence === 'business' ? 525 : 472;
        if ((cadence === 'weekly' ? Live.week(day) === day : weekday === 1) && available >= minute) return {day,minute};
      } else if (cadence === 'paper' || cadence === 'held') {
        // Neither job runs on a market holiday, so nothing is overdue on one.
        if (weekday && weekday < 6 && sessionClose(day) !== null && available >= 472) return {day,minute:472};
      } else {
        const close = sessionClose(day);
        if (close == null) continue;
        // Daily inputs arrive with the first build, so they are due when it is overdue.
        if (available >= firstRun+firstGrace) return {day,minute:0};
      }
    }
    return null;
  }
  function sourceStamp(value, now) {
    const dateOnly = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
    const zoned = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value);
    const ms = dateOnly || zoned ? Date.parse(value) : NaN;
    if (!Number.isFinite(ms) || (zoned ? ms>now : value>local(now).day) || new Date(value.slice(0,10)+'T12:00Z').toISOString().slice(0,10)!==value.slice(0,10))
      return null;
    return {ms, dateOnly, seen:dateOnly ? {day:value, minute:null} : local(ms)};
  }
  function label(value, cadence, now, deadline) {
    const stamp = sourceStamp(value,now);
    if (cadence==='hourly') return hourlyLabel(stamp,deadline);
    if (!stamp) return {text:'Updated: unknown', stale:false};
    const {ms,dateOnly,seen} = stamp, today = local(now);
    const stale = cadence === 'fortnight' ? Date.parse(today.day)-Date.parse(seen.day)>14*86400000 :
      !!deadline && (seen.day<deadline.day || (seen.day===deadline.day && seen.minute!==null && seen.minute<deadline.minute));
    // Many feeds record only the day. Show that day, and never invent a time for it.
    const text = dateOnly ? dayOf(seen.day,today) : cadence === 'held' ?
      dayOf(seen.day,today)+' · '+clock.format(ms)+' ET' : when(seen,today);
    return {text:'Updated '+text+(stale?' · stale':''), stale};
  }
  function newestHeldReview(rows, now) {
    let best = null, value = null;
    const today = local(now).day;
    for (const row of Array.isArray(rows) ? rows : []) {
      const stamp = sourceStamp(row?.asOf,now);
      if (!stamp || stamp.seen.day > today) continue;
      if (!best || stamp.seen.day > best.seen.day || (stamp.seen.day === best.seen.day &&
          !stamp.dateOnly && (best.dateOnly || stamp.ms > best.ms))) {
        best = stamp;
        value = row.asOf;
      }
    }
    return value;
  }
  if (typeof module === 'object' && module.exports) { module.exports={due,label,newestHeldReview}; return; }

  // More specific sources precede the cards derived from the published account snapshot.
  const groups = [
    ['explicit','[data-refresh-feed]'],
    ['executor','[data-agx-off]'],
    ['business','[data-apex-business], .card:has(> #b-agp-biz)'],
    ['orders','[data-apex-done],[data-apex-other-open]'],
    ['selection','[data-apex-watchlist],[data-ll="research"],#pj-apex-evidence [data-evidence-symbol]'],
    ['held','[data-ll="tracks"]'],
    ['paper','[data-apx-sec],.apx-head,.apx-card,[data-apex-paper-link]'],
    ['score','.td-score'],
    ['target','#plan-agentic-app .picks-hero,.card:has(> #b-agp-target),#page-ex-decisions .ex-card'],
    ['flow','[data-sec="flow"],#smartmoney-app .card,.card:has(> .card-title[data-help="flow read"])'],
    ['buzz','#markets-app .card:has(#mkt-social)'],
    ['scan','#screens-app .picks-hero,#screens-app .card:not([data-sd-screens-note]),[data-opt-pick-income],.card[id^="pickcard-"]'],
    ['options','#options-app .card:not([data-sec="opt-knowledge"]),[data-td-details="options"] > summary'],
    ['macro','#markets-app .card:has(#mkt-macro)'],
    ['breadth','#markets-app .card:has(#mkt-breadth)'],
    ['index','#markets-app .card:has(#mkt-index)'],
    ['riskQuotes','#markets-app .card:has(#mkt-risk)'],
    ['sectors','#markets-app .card:has(#mkt-sectors)'],
    ['backdrop','.td-market'],
    ['technical','[data-sec="technicals"]'],
    ['fund','[data-sec="fundamentals"]'],
    ['quote','[data-ws-sym]'],
    ['account','[data-brief-account],#app > .header,#agentic-app > .header,[data-sec="holdings"],[data-sec="snapshot"],.bk-sec:has(.bk-holds,.bk-perf,.bk-rows):not(:has([data-bk-jump],[data-bk-chip]))'],
    ['snapshot','#az-result .lab-az-head,.td-panel,[data-ll],.bk-queue,#ws-actions,#ws-strip,.at-todo,#apex-card,#az-result .card,#page-ex-activity .ex-card:not(:has(.ex-telemetry)),#markets-app .card,#app > .card[data-sec],#agentic-app > .card[data-sec],#plan-agentic-app .card[data-ws]:not([data-sec="agp-loop"]),#picks-app .card[data-ws="actions"],.pc-totals,.pc-review,.cr-card,[data-td-details="history"] > summary,[data-td-details="calendar"] > summary']
  ];
  const symbols = {index:['SPY','QQQ','DIA','IWM'],riskQuotes:['GLD','TLT','HYG','IBIT'],
    sectors:['XLK','XLC','XLY','XLF','XLV','XLI','XLP','XLE','XLU','XLB','XLRE'],backdrop:['SPY','QQQ','IWM']};
  // The leaders and laggards are ranked from the prices on the three cards above.
  symbols.breadth=[...symbols.index,...symbols.riskQuotes,...symbols.sectors];
  function refresh() {
    if (document.hidden) return;
    const d=root.__DATA||{}, t=root.__APEX_TGT, p=root.__APEX_PAPER, now=Date.now();
    const sample=!!root.__pfSample?.(d); // the made-up preview file: its dates only say when it was built
    const seen=new Set(), deadlines=new Map(), labels=new Map();
    function read(value, cadence='hourly') {
      if (!root.ApexEntry) return {text:'Updated: unknown',stale:false};
      if (!deadlines.has(cadence)) deadlines.set(cadence,due(now,cadence,root.ApexEntry.sessionClose));
      const key=cadence+'|'+value;
      if (!labels.has(key)) {
        const v=label(value,cadence,now,deadlines.get(cadence));
        labels.set(key,sample && v.stale ? {text:v.text.replace(' · stale',''), stale:false} : v);
      }
      return labels.get(key);
    }
    function oldest(values) {
      if (!values.length || values.some(v=>!v || !Number.isFinite(Date.parse(v)))) return null;
      return values.reduce((a,b)=>Date.parse(a)<Date.parse(b)?a:b);
    }
    function source(key, el) {
      if (key==='explicit') key=el.dataset.refreshFeed;
      if (symbols[key]) return read(oldest(symbols[key].map(s=>d.quotes?.[s]?._fetchedAt)));
      switch(key) {
        case 'executor': return read(root.__AGX?.updated,'event');
        case 'technical': {
          // Bar dates describe prices. Only a recorded full capture dates a refresh.
          return read(d.refreshInputs?.full ? d.refreshInputs.checkedAt : null,'daily');
        }
        case 'paper': return read(p?.asOf,'paper');
        case 'business': return read(root.__BIZ?.updated,'business');
        case 'held': return read(newestHeldReview(root.publishedApexHeldLevels?.(),now),'held');
        case 'selection': {
          const sym = el.dataset.evidenceSymbol;
          if (!sym || t?.top5?.some(r=>r.sym===sym)) return read(t?.asOf,'weekly');
          // A held name has its own weekday review, newer than the file it is stored in.
          const review = newestHeldReview(t?.heldLevels?.filter(r=>r.sym===sym),now);
          return review ? read(review,'held') : read(t?.heldAsOf,'weekly');
        }
        case 'orders': return read(d.main?.openOrders?.asOf);
        case 'target':
          // The self-directed decisions card holds only links. The target's date belongs to the other account.
          if (el.closest('#page-ex-decisions') && root.PFExperience?.account!=='agentic') return null;
          return read(d.agentic?.target?.asOf,'fortnight');
        case 'flow': return read(d.flow?.asOf,'daily');
        case 'social': return read(d.social?.asOf,'daily');
        case 'buzz': return read(d.social?.trending?.length ? d.social.asOf : null,'daily'); // the ranking, not the popularity list
        case 'scan': return read(d.picks?.ts,'daily');
        case 'fund': return read(oldest([d.fetchDays?.av,d.fetchDays?.extfund]),'daily');
        case 'macro': return read(d.fetchDays?.av,'daily');
        case 'options': return read(d.options?.asOf);
        case 'quote': return read(d.quotes?.[el.dataset.wsSym]?._fetchedAt);
        case 'account': {
          const account=el.dataset.briefAccount || (el.closest('#agentic-app')?'agentic':
            el.closest('#app')?'main':root.PFExperience?.account);
          return read(d[account]?.positionsCarried ? null : d[account]?.asOf);
        }
        case 'score': {
          const paper=read(p?.asOf,'paper'), snapshot=read(d.generatedAt);
          if (paper.stale) return paper;
          if (snapshot.stale) return snapshot;
          const paperStamp=sourceStamp(p?.asOf,now), capture=sourceStamp(d.generatedAt,now);
          if (!paperStamp || paperStamp.dateOnly) return paper;
          if (!capture || capture.dateOnly) return snapshot;
          return paperStamp.ms<capture.ms?paper:snapshot;
        }
        default: return read(d.generatedAt);
      }
    }
    for (const [key,selector] of groups) for (const el of document.querySelectorAll(selector)) {
      if (seen.has(el)) continue;
      seen.add(el);
      const v=source(key,el);
      if (!v) { el.removeAttribute('data-card-updated'); el.removeAttribute('data-card-stale'); continue; }
      // A clock inside a card (its header, or one account row) shares the space with
      // a picker or a total. The card's own stamp already carries the next run.
      const text=(key==='explicit' || el.dataset.briefAccount) && v.short || v.text;
      if (el.dataset.cardUpdated!==text) el.dataset.cardUpdated=text;
      if (el.hasAttribute('data-card-stale')!==v.stale) el.toggleAttribute('data-card-stale',v.stale);
    }
  }
  let frame=0;
  function schedule(){if (!frame) frame=requestAnimationFrame(()=>{frame=0;refresh();});}
  new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});
  document.addEventListener('visibilitychange',schedule);
  root.addEventListener('pageshow',schedule);
  setInterval(schedule,60000);
  schedule();
})(globalThis);
