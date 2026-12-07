// Dated notes are a one-way display. Match on this device after the real
// ticket renders. Never pass imports to positions, rules, prompts or feeds.
(() => {
  'use strict';
  const storage = window.ApexReference;
  if (!storage) return;
  const date = d => new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(d));
  const price = n => n.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:4});
  const node = (tag,text) => {
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    return el;
  };
  // Serialize imports, removal and retirement, including across ticket redraws.
  let work=Promise.resolve(), temporary=null, retired=null;
  function enqueue(fn){
    const job=work.then(fn);
    work=job.catch(()=>{});
    return job;
  }
  window.showApexReference = (root,status) => {
    const day=status.dueDate;
    const pause=root?.querySelector('#apex-ticket [data-apex-pause]');
    if(status.ready){
      temporary=null;
      if(retired!==day){
        retired=day;
        enqueue(()=>storage.read(day,{retire:true}))
          .catch(()=>{retired=null;});
      }
      return;
    }
    if(!pause || retired===day || !/^\d{4}-\d\d-\d\d$/.test(day) ||
       !['missing','stale'].includes(status.state))return;
    const ticket=pause.closest('#apex-ticket');
    const symbols=new Set(Array.from(ticket.querySelectorAll('[data-apex-ticket-row][data-side="stop"],[data-apex-ticket-row][data-side="sell"]'),r=>r.dataset.apexTicketRow));
    if(!symbols.size)return;
    const panel=node('section');
    panel.dataset.apexReference='';
    pause.after(panel);
    const current=()=>panel.isConnected && retired!==day && window.Apex.researchStatus(null).dueDate===day;
    function draw(doc,message='',open=false){
      if(!current())return;
      panel.replaceChildren();
      const rows=doc?.rows.filter(r=>symbols.has(r.sym))||[];
      if(doc){
        const card=node('div');
        card.className='ar-card';
        card.append(node('strong',date(day)+' · Reported only'));
        if(rows.length){
          const table=node('table');
          const head=table.createTHead().insertRow();
          for(const label of ['Stock','Stop','Take-profit'])head.append(node('th',label));
          const body=table.createTBody();
          for(const r of rows){
            const tr=body.insertRow();
            tr.dataset.refSymbol=r.sym;
            tr.append(node('th',r.sym),node('td',price(r.stop)),node('td',price(r.target)));
          }
          card.append(table);
        } else card.append(node('p','No matching Apex positions.'));
        card.append(node('div','Unverified. Check Robinhood. Alerts still use the plan below.'));
        panel.append(card);
      }
      const more=node('details');
      more.open=open;
      more.append(node('summary',doc?'Manage reported levels':'Add reported levels'));
      more.append(node('div','Choose a '+date(day)+' CSV. Only matching positions appear. Saved on this device when available. Hidden when the scan returns or the week changes.'));
      more.append(node('code','date,symbol,stop,take_profit'));
      const input=node('input');
      input.type='file';input.accept='.csv,text/csv';input.setAttribute('aria-label','Choose reported levels CSV');
      more.append(input);
      const feedback=node('div',message);
      feedback.setAttribute('role','status');
      function busy(value){for(const control of more.querySelectorAll('input,button'))control.disabled=value;}
      input.onchange=()=>{
        const file=input.files?.[0]; if(!file)return;
        busy(true);
        enqueue(async()=>{
          if(file.size>16384)throw Error();
          const parsed=storage.parse(await file.text(),day);
          if(!current())return;
          let notice='';
          try{await storage.save(parsed);temporary=null;}
          catch(_){
            // Do not silently resurrect a previous device copy on reload.
            temporary=parsed;
            try{await storage.clear();notice='This tab only. Import again after reload.';}
            catch(_){notice='This tab only. After reload check for an older copy.';}
          }
          draw(parsed,notice);
        }).catch(()=>{
          feedback.textContent='Check the file. Use this week’s date, symbol, stop and take_profit columns.';
          input.value='';busy(false);
        });
      };
      if(doc){
        const remove=node('button','Remove levels');
        remove.type='button';
        remove.onclick=()=>{
          busy(true);
          enqueue(async()=>{
            temporary=null;
            await storage.clear();
            draw(null,'Removed from this device.');
          }).catch(()=>{feedback.textContent='Could not clear device storage. Check browser settings.';busy(false);});
        };
        more.append(remove);
      }
      panel.append(more,feedback);
      window.__privScan?.();
    }
    enqueue(async()=>{
      if(temporary?.day===day)draw(temporary,'This tab only. Check the saved copy after reload.');
      else draw(await storage.read(day));
    }).catch(()=>draw(null,'Device copy unavailable. You can still open a file.'));
  };
})();
