// ==UserScript==
// @name         Kingsreach - Vision Learning
// @namespace    xIIApex.vision
// @version      1.5.3
// @description  Local training and opt-in gathering/combat diagnostics.
// @match        https://kingsreach.jqnorman.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_deleteValue
// ==/UserScript==
(() => {
  'use strict';
  const K = 'vision_learning_v1', L = 'vision_learning_log_v1';
  const cap = 600;
  let enabled = !!GM_getValue(K, false);
  let log = GM_getValue(L, []);
  if (!Array.isArray(log)) log = [];
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]');
  const allowed = /\b(train(?:ing)?|vitality|strength|agility|dexterity|intelligence|wisdom|defen[cs]e|endurance|energy|stamina|experience|xp|level|all|max|morale|meal|tavern|inn|food|rest|refill|eat|drink|wages|ration|attack|strike|basic|ability|abilities|combat|battle|fight|victory|defeat|mana|health|damage|enemy|monster|loot|reward|gather(?:ing)?|woodcutting|mining|foraging|hunting|chop|mine|forage|hunt|again|dismiss|flee|cooldown|block|dodge|critical)\b/i;
  const excluded = /\b(log[ -]?in|sign[ -]?in|register|password|account settings|logout|sign out|token|secret|email|chat|message)\b/i;
  const authPage = () => !!document.querySelector('input[type=password]') || /login|register|auth|account|settings|profile|chat|messages/i.test(location.pathname);
  const textOf = e => clean(e?.innerText || e?.textContent || e?.getAttribute('aria-label') || '');
  const safePath = () => location.pathname.split('/').map(v => /^[A-Za-z_-]{1,35}$/.test(v) ? v : v ? '[id]' : '').join('/');
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const labelOf = e => textOf(e) || clean(e.getAttribute('aria-label')) || clean(e.getAttribute('title'));
  const combatPage = () => /^\/(?:explore|professions)(?:\/|$)/.test(location.pathname);
  const combatText = /\b(attack|strike|combat|battle|fight|enemy|monster|damage|health|mana|ability|abilities|cooldown|turn|victory|defeat|loot|reward|dodge|block|critical|miss|heal|gathering|woodcutting|mining|foraging|hunting|stamina|weapon|xp)\b/i;
  const controlSelector = 'button,a,[role=button],[role=link],[role=tab],input[type=button],input[type=submit]';
  function details(e) {
    return {tag:e.tagName.toLowerCase(),label:labelOf(e)||clean(e.getAttribute('value')),context:context(e),
      card:trainingCard(e),ariaSelected:clean(e.getAttribute('aria-selected')),
      disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true',
      role:clean(e.getAttribute('role')),testId:clean(e.getAttribute('data-testid')),
      title:clean(e.getAttribute('title')),ariaLabel:clean(e.getAttribute('aria-label'))};
  }
  function eventControl(e) {
    for (const node of e.composedPath?.()||[e.target]) {
      if (!(node instanceof Element))continue;
      if (panel.contains(node))return null;
      const el=node.closest(controlSelector);
      if(el&&!panel.contains(el)&&!el.closest('form,[contenteditable=true],[role=textbox]'))return el;
    }
    return null;
  }
  const recordControl = (label, ctx) => !excluded.test(label+' '+ctx) && (combatPage() || allowed.test(label+' '+ctx));
  let last = '';
  let pending = null;
  function add(type, data) {
    if (!enabled || authPage()) return;
    log.push({at:new Date().toISOString(), path:safePath(), type, ...data});
    log = log.slice(-cap);
    GM_setValue(L, log);
    render();
  }
  function trainingCard(e) {
    if (location.pathname !== '/training' || !/^(Train|×5|All)$/.test(labelOf(e))) return null;
    let n = e.parentElement;
    for (let i=0; n && i<9; i++, n=n.parentElement) {
      const buttons=[...n.querySelectorAll('button')].filter(visible);
      const names=buttons.map(labelOf);
      if (names.filter(v=>v==='All').length!==1 || names.filter(v=>v==='Train').length!==1) continue;
      const raw=String(n.innerText||'').replace(/\s+/g,' ').trim();
      const attrs=[...n.querySelectorAll('h1,h2,h3,h4,h5,span,p,strong,div')].filter(x=>x.children.length===0&&visible(x)).map(textOf).filter(Boolean).slice(0,35);
      if (!/\b(vitality|strength|agility|dexterity|intelligence|wisdom|defen[cs]e|endurance|spirit|luck)\b/i.test(raw) && attrs.length<=3) continue;
      if(raw.length>900 || excluded.test(raw)) continue;
      return {text:clean(raw), labels:attrs.filter(x=>!excluded.test(x)).slice(0,30), depth:i+1, tag:n.tagName.toLowerCase()};
    }
    return null;
  }
  function context(e) {
    let n = e;
    for (let i=0; n && i<6; i++,n=n.parentElement) {
      const t = textOf(n);
      if ((combatPage() || allowed.test(t)) && !excluded.test(t) && t.length<240 && (i>0 || !/^(?:meal|rest|refill|eat|drink|morale)\b/i.test(t))) return t;
    }
    return '';
  }
  // Numeric combat bars are often plain text beside icons, not buttons.
  // Keep exact numeric pairs, including unlabelled bars, without dumping page HTML.
  function combatVitals(){
    if(!combatPage())return null;
    const els=[...document.querySelectorAll('main *,section *,article *,div,span,p,strong,b,small,[role=progressbar]')].filter(e=>!panel.contains(e)&&visible(e)&&!e.closest('form,[contenteditable=true],[role=textbox],nav,footer'));
    const fraction=/^(?:(Health|HP|Mana|Stamina|Energy|Vigor|Morale|Experience|XP)\s*:?\s*)?([\d,]+)\s*\/\s*([\d,]+)$/i;
    function parse(raw){
      const m=fraction.exec(String(raw||'').replace(/\s+/g,' ').trim());
      if(!m)return null;
      const current=Number(m[2].replace(/,/g,'')),max=Number(m[3].replace(/,/g,''));
      return Number.isSafeInteger(current)&&Number.isSafeInteger(max)&&max>0&&current>=0&&current<=max?{label:m[1]||'',current,max}:null;
    }
    const matches=[];
    for(const e of els){
      const text=String(e.innerText||'').replace(/\s+/g,' ').trim();
      if(text.length>90)continue;
      let v=parse(text)||parse(e.getAttribute('aria-label'))||parse(e.getAttribute('aria-valuetext'));
      if(!v&&e.getAttribute('role')==='progressbar'){
        const a=e.getAttribute('aria-valuenow'),b=e.getAttribute('aria-valuemax');
        if(a!==null&&b!==null)v=parse(a+'/'+b);
      }
      if(v)matches.push({e,...v});
    }
    // Remove duplicate ancestors that expose the very same numeric bar.
    const bars=matches.filter(a=>!matches.some(b=>a.e!==b.e&&a.e.contains(b.e)&&a.current===b.current&&a.max===b.max));
    const turns=els.filter(e=>/^Turn\s+\d+$/i.test(String(e.innerText||'').trim()));
    let frame=null,turn=null;
    for(const t of turns){
      const n=Number(t.innerText.match(/\d+/)[0]);
      for(let p=t.parentElement;p&&p!==document.body;p=p.parentElement){
        const tx=String(p.innerText||'');
        const bs=bars.filter(b=>p.contains(b.e));
        if(/\bApex\b/i.test(tx)&&/\bPaladin\b/i.test(tx)&&bs.length===3){
          frame=p;turn=n;break;
        }
      }
      if(frame)break;
    }
    const scoped=frame?bars.filter(b=>frame.contains(b.e)):bars;
    function describe(b){
      let ownerContext='';
      for(let p=b.e.parentElement,i=0;p&&p!==document.body&&i<6;p=p.parentElement,i++){
        const t=String(p.innerText||'').replace(/\s+/g,' ').trim();
        if(t.length>220||excluded.test(t))break;
        ownerContext=clean(t);
        if(/\bApex\b|\bLevel\s+\d+\b/i.test(t))break;
      }
      const hints=[b.e.getAttribute('aria-label'),b.e.getAttribute('title'),b.e.parentElement?.getAttribute('title'),b.e.parentElement?.getAttribute('aria-label')].map(clean).filter(t=>t&&!excluded.test(t));
      return {label:b.label,current:b.current,max:b.max,tag:b.e.tagName.toLowerCase(),hints,context:ownerContext};
    }
    let playerHealth=null,playerMana=null,enemyHealth=null,confidence='unassigned';
    if(frame){
      // On the recorded combat screen Apex's two bars share a player card;
      // health is above mana. The opposing card contains exactly one bar.
      for(let p=scoped[0]?.e;p&&p!==frame;p=p.parentElement){
        const tx=String(p.innerText||'');
        const owned=scoped.filter(b=>p.contains(b.e));
        if(owned.length!==2||!/\bApex\b/i.test(tx)||!/\bPaladin\b/i.test(tx))continue;
        const sorted=owned.slice().sort((a,b)=>a.e.getBoundingClientRect().top-b.e.getBoundingClientRect().top);
        if(sorted[0].e.getBoundingClientRect().top>=sorted[1].e.getBoundingClientRect().top)continue;
        const enemy=scoped.filter(b=>!p.contains(b.e));
        if(enemy.length!==1)continue;
        playerHealth=describe(sorted[0]);playerMana=describe(sorted[1]);enemyHealth=describe(enemy[0]);
        confidence='player-card-order';break;
      }
      // Try the other player bar if DOM order differs from visual order.
      if(!playerHealth){
        for(const candidate of scoped){
          for(let p=candidate.e.parentElement;p&&p!==frame;p=p.parentElement){
            const tx=String(p.innerText||'');
            const owned=scoped.filter(b=>p.contains(b.e));
            if(owned.length!==2||!/\bApex\b/i.test(tx)||!/\bPaladin\b/i.test(tx))continue;
            owned.sort((a,b)=>a.e.getBoundingClientRect().top-b.e.getBoundingClientRect().top);
            if(owned[0].e.getBoundingClientRect().top>=owned[1].e.getBoundingClientRect().top)continue;
            playerHealth=describe(owned[0]);playerMana=describe(owned[1]);enemyHealth=describe(scoped.find(b=>!p.contains(b.e)));
            confidence='player-card-order';break;
          }
          if(playerHealth)break;
        }
      }
    }
    return {turn,confidence,playerHealth,playerMana,enemyHealth,bars:scoped.slice(0,24).map(describe)};
  }
  function snapshot(reason, force=false) {
    if (!enabled || authPage()) return;
    const controls = [...document.querySelectorAll(controlSelector)]
      .filter(e=>!panel.contains(e)&&visible(e)&&!e.closest('form,[contenteditable=true],[role=textbox]'))
      .map(details).filter(e=>recordControl(e.label,e.context))
      .slice(0,combatPage()?180:100);
    const stats = [...document.querySelectorAll('h1,h2,h3,h4,span,p,dt,dd,label')]
      .filter(e=>!panel.contains(e)&&visible(e)&&e.children.length===0)
      .map(textOf).filter(t=>t&&allowed.test(t)&&!excluded.test(t)&&t.length<100).slice(0,100);
    const battleText=combatPage()?[...new Set([...document.querySelectorAll('h1,h2,h3,h4,p,span,li,div,[role=status],[role=log]')]
      .filter(e=>!panel.contains(e)&&visible(e)&&e.children.length===0&&!e.closest('form,[contenteditable=true]'))
      .map(textOf).filter(t=>t&&combatText.test(t)&&!excluded.test(t)))].slice(0,100):[];
    const data = {controls,stats,battleText,combatVitals:combatVitals()};
    const sig=JSON.stringify([safePath(),data]);
    if (!force && last===sig) return;
    last=sig; add('snapshot',{reason,...data});
  }
  const panel=document.createElement('div');
  panel.style.cssText='position:fixed;right:10px;bottom:84px;z-index:2147483647;background:#111b24;color:#f5e3ad;border:1px solid #ae9459;border-radius:12px;padding:10px;max-width:230px;font:13px system-ui;box-shadow:0 4px 20px #0008';
  const cloud=document.createElement('button');
  const cloudStatus=document.createElement('div');
  cloud.style.cssText='display:block;width:100%;margin:6px 0;padding:8px;border:1px solid #657580;border-radius:6px;background:#263645;color:white;cursor:pointer';
  cloudStatus.style.cssText='font-size:11px;color:#c6cbd1';
  const title=document.createElement('strong'); title.textContent='VISION · v1.5.3';
  const toggle=document.createElement('button'), snap=document.createElement('button'), exp=document.createElement('button'), clear=document.createElement('button'), status=document.createElement('div');
  for(const b of [toggle,snap,exp,clear]) b.style.cssText='display:block;width:100%;margin:6px 0;padding:8px;border:1px solid #657580;border-radius:6px;background:#263645;color:white;cursor:pointer';
  snap.textContent='Capture snapshot';exp.textContent='Export learning log';clear.textContent='Clear log';
  status.style.cssText='font-size:11px;color:#c6cbd1';
  const UI='vision_learning_panel_v2';
  let savedUI=GM_getValue(UI,{});
  if(!savedUI||typeof savedUI!=='object')savedUI={};
  let minimized=savedUI.minimized===true;
  let position=Number.isFinite(savedUI.x)&&Number.isFinite(savedUI.y)?{x:savedUI.x,y:savedUI.y}:null;
  let inBattle=false, autoCollapsed=false, drag=null;
  const header=document.createElement('div'), body=document.createElement('div');
  const handle=document.createElement('div'), collapse=document.createElement('button');
  const dot=document.createElement('span');
  header.style.cssText='display:flex;align-items:center;gap:7px;min-height:32px';
  handle.style.cssText='display:flex;align-items:center;gap:6px;flex:1;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;min-height:32px';
  title.style.cssText='white-space:nowrap;font-size:12px';
  dot.style.cssText='display:inline-block;width:8px;height:8px;border-radius:50%;flex:none';
  dot.title='Learning recording status';
  collapse.type='button';
  collapse.style.cssText='flex:none;width:34px;height:34px;padding:0;margin:0;border:1px solid #657580;border-radius:7px;background:#263645;color:white;font-size:21px;line-height:1;cursor:pointer;touch-action:manipulation';
  panel.style.boxSizing='border-box';
  panel.style.maxWidth='calc(100vw - 16px)';
  panel.style.width='230px';
  panel.style.maxHeight='calc(100dvh - 16px)';
  body.style.cssText='overflow:auto;max-height:calc(100dvh - 76px)';
  handle.append(dot,title);header.append(handle,collapse);
  body.append(cloud,cloudStatus,toggle,snap,exp,clear,status);
  panel.append(header,body);document.body.append(panel);
  function saveUI(){
    GM_setValue(UI,{minimized: autoCollapsed?false:minimized, ...(position||{})});
  }
  function place(){
    const w=document.documentElement.clientWidth||innerWidth;
    const h=document.documentElement.clientHeight||innerHeight;
    if(position){
      const x=Math.max(4,Math.min(position.x,w-panel.offsetWidth-4));
      const y=Math.max(4,Math.min(position.y,h-panel.offsetHeight-4));
      panel.style.left=x+'px';panel.style.top=y+'px';
      panel.style.right='auto';panel.style.bottom='auto';
    }else{
      panel.style.left='auto';panel.style.right='10px';
      panel.style.top=minimized?'80px':'auto';
      panel.style.bottom=minimized?'auto':'84px';
      const rect=panel.getBoundingClientRect();
      if(rect.top<4){panel.style.top='4px';panel.style.bottom='auto';}
    }
  }
  function renderPanel(){
    body.style.display=minimized?'none':'block';
    panel.style.width=minimized?'auto':'230px';
    panel.style.padding=minimized?'5px 7px':'10px';
    title.textContent=minimized?'VISION':'VISION · v1.5.3';
    collapse.textContent=minimized?'+':'−';
    collapse.title=minimized?'Expand Vision':'Minimise Vision';
    collapse.setAttribute('aria-label',collapse.title);
    collapse.setAttribute('aria-expanded',String(!minimized));
    dot.style.background=enabled?'#47e0a4':'#82909e';
    handle.title=enabled?'Learning ON — drag to move':'Learning OFF — drag to move';
    place();
  }
  function togglePanel(){
    autoCollapsed=false;
    minimized=!minimized;
    renderPanel();saveUI();
  }
  collapse.addEventListener('click',togglePanel);
  handle.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    const rect=panel.getBoundingClientRect();
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:rect.left,top:rect.top,moved:false};
    handle.setPointerCapture(e.pointerId);
    handle.style.cursor='grabbing';
    e.preventDefault();
  });
  handle.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<4)return;
    drag.moved=true;
    position={x:drag.left+dx,y:drag.top+dy};
    place();
  });
  function endDrag(e){
    if(!drag||drag.id!==e.pointerId)return;
    if(drag.moved){
      const rect=panel.getBoundingClientRect();
      position={x:rect.left,y:rect.top};
      saveUI();
    }
    drag=null;handle.style.cursor='grab';
  }
  handle.addEventListener('pointerup',endDrag);
  handle.addEventListener('pointercancel',endDrag);
  handle.addEventListener('lostpointercapture',endDrag);
  window.addEventListener('resize',place);
  function checkBattlePanel(){
    if(drag)return;
    let fighting=false;
    if(combatPage()){
      const labels=[...document.querySelectorAll('button,[role=button]')]
        .filter(e=>!panel.contains(e)&&visible(e)).map(labelOf);
      fighting=labels.some(t=>/^Strike(?:\s+Free)?$/i.test(t))&&labels.some(t=>/^Flee$/i.test(t));
    }
    if(fighting===inBattle)return;
    inBattle=fighting;
    if(fighting&&!minimized){
      minimized=true;autoCollapsed=true;renderPanel();
    }else if(!fighting&&autoCollapsed){
      autoCollapsed=false;minimized=false;renderPanel();
    }
  }
  GM_registerMenuCommand('Vision: minimise / expand panel',togglePanel);
  GM_registerMenuCommand('Vision: reset panel position',()=>{
    position=null;minimized=false;autoCollapsed=false;renderPanel();saveUI();
  });
  renderPanel();
  // Local automation is independent of Learning and uses only visible game controls.
  const AK='vision_local_auto_v1', SK='vision_local_run_v1', HK='vision_local_history_v1';
  const HOUR=3600000, STAT='Vitality', MAX_PRICE=100, MAX_MEALS=10;
  const nap=ms=>new Promise(r=>setTimeout(r,ms));
  const isOn=()=>GM_getValue(AK,false)===true;
  const getRun=()=>GM_getValue(SK,null);
  const putRun=r=>GM_setValue(SK,r);
  const isEnabled=e=>e&&!e.disabled&&e.getAttribute('aria-disabled')!=='true';
  const all=(selector,root=document)=>[...root.querySelectorAll(selector)].filter(e=>!panel.contains(e)&&visible(e));
  const exact=(selector,name,root=document)=>all(selector,root).filter(e=>labelOf(e)===name);
  const only=(xs,description)=>{
    if(xs.length!==1)throw Error(description+' not uniquely identified ('+xs.length+')');
    return xs[0];
  };
  const report=(message)=>{
    let h=GM_getValue(HK,[]); if(!Array.isArray(h))h=[];
    h.push({at:new Date().toISOString(),message:clean(message),path:safePath()});
    GM_setValue(HK,h.slice(-150)); cloudStatus.textContent=message;
  };
  const guard=()=>{
    if(!isOn())throw Error('Auto Train switched OFF');
    if(document.visibilityState!=='visible')throw Error('Game not in foreground');
    if(authPage())throw Error('Login or private page detected');
    const apex=all('h1,h2,h3,h4,span,strong,a,div').filter(e=>e.children.length===0&&textOf(e)==='Apex');
    if(!apex.length)throw Error('Cannot verify Apex character');
  };
  function resource(name){
    const rx=new RegExp('^'+name+':\\s*([\\d,]+)\\s*/\\s*([\\d,]+)$','i');
    const matches=all('button,[role=button]').map(e=>{
      for(const t of [e.getAttribute('aria-label'),labelOf(e)]){
        const m=rx.exec(String(t||'').trim());
        if(m)return {now:Number(m[1].replace(/,/g,'')),max:Number(m[2].replace(/,/g,''))};
      }return null;
    }).filter(Boolean);
    return only(matches,name+' resource');
  }
  function value(name){return resource(name).now;}
  async function waitFor(fn,timeout=10000){
    const end=Date.now()+timeout;
    let error;
    while(Date.now()<end){
      if(!isOn())throw Error('Auto Train switched OFF');
      try{const result=fn();if(result)return result;}catch(e){error=e;}
      await nap(250);
    }
    throw Error(error?.message||'Expected page change not observed');
  }
  function safeLink(link){
    const u=new URL(link.getAttribute('href')||'',location.origin);
    if(u.origin!==location.origin)throw Error('Unexpected navigation destination');
    return u.pathname;
  }
  function openKingdom(r){
    guard();
    const links=all('a').filter(e=>/^Valinor(?:\s+Wages)?$/.test(labelOf(e)));
    const link=only(links,'Valinor navigation');
    const path=safeLink(link);
    if(!path.startsWith('/kingdom/'))throw Error('Unexpected Valinor route');
    if(r.nav>=12)throw Error('Navigation limit reached');
    r.nav++;putRun(r);location.assign(path);
  }
  function openTraining(r){
    guard();
    if(r.nav>=12)throw Error('Navigation limit reached');
    r.nav++;putRun(r);location.assign('/training');
  }
  function kingdomConfirmed(){
    const t=String(document.body.innerText||'');
    return location.pathname.startsWith('/kingdom/')&&/\bValinor\b/.test(t)&&/\bYou live here\b/i.test(t);
  }
  function selectedYard(){
    const tab=only(exact('button,[role=tab]','Valinor Training Yard'),'Valinor training tab');
    const selected=tab.getAttribute('aria-selected');
    if(selected==='true')return true;
    if(selected==='false')return false;
    return /Your kingdom.s own drill yard/i.test(String(document.body.innerText||''));
  }
  function statCard(){
    const cards=all('article').filter(e=>new RegExp('^\\s*'+STAT+'\\b','i').test(String(e.innerText||''))&&exact('button','Train',e).length===1&&exact('button','All',e).length===1);
    return only(cards,STAT+' training card');
  }
  // An interrupted or ambiguous purchase/train never gets retried automatically.
  async function action(r,button,kind,before,expected){
    guard();
    if(!isEnabled(button))throw Error(kind+' button unavailable');
    r.pending={kind,before,expected,at:Date.now()};putRun(r);
    button.click();
    const observed=await waitFor(()=>{
      const n=value(kind==='meal'?'Morale':'Energy');
      return n===expected?{n}:null;
    },12000);
    r.pending=null;putRun(r);
    return observed.n;
  }
  function finish(r,reason){
    r.phase='idle';r.pending=null;r.next=Date.now()+HOUR;putRun(r);
    report(reason+' | Energy used '+r.energy+' | Meals '+r.meals+' | Gold '+r.gold);
  }
  function stop(reason){
    GM_setValue(AK,false);
    const r=getRun();if(r){r.phase='stopped';putRun(r);}
    report('Stopped: '+reason);renderLocal();
  }
  let running=false;
  async function step(){
    if(running||!isOn()||document.visibilityState!=='visible')return;
    // Web Locks serializes all tabs; only one active game tab is supported.
    if(!navigator.locks){stop('Browser does not support safe tab locking');return;}
    running=true;
    try{
      await navigator.locks.request('vision-apex-local',{ifAvailable:true},async lock=>{
        if(!lock||!isOn())return;
        let r=getRun();
        if(r?.pending)throw Error('Previous action interrupted; inspect resources before restarting');
        if(r?.phase==='idle'&&Date.now()<r.next)return;
        if(!r||r.phase==='idle'||r.phase==='stopped'){
          r={phase:'work',started:Date.now(),next:0,nav:0,meals:0,gold:0,energy:0,batches:0,pending:null};
          putRun(r);
        }
        if(Date.now()-r.started>10*60000)throw Error('Run exceeded ten minutes');
        await waitFor(()=>{guard();resource('Energy');resource('Morale');return true;});
        const energy=resource('Energy'), morale=resource('Morale');
        if(morale.now<morale.max){
          if(!kingdomConfirmed()){openKingdom(r);return;}
          const meals=all('button').filter(e=>/^Meal\s*·\s*[\d,]+$/i.test(labelOf(e)));
          const meal=only(meals,'Valinor meal');
          let contextText='';let el=meal.parentElement;
          for(let i=0;el&&i<6;i++,el=el.parentElement){
            const t=String(el.innerText||'');
            if(/\bTavern\b/i.test(t)&&t.length<1200){contextText=t;break;}
          }
          if(!contextText)throw Error('Tavern meal context not verified');
          const price=Number(labelOf(meal).match(/[\d,]+$/)[0].replace(/,/g,''));
          if(price<1||price>MAX_PRICE||r.meals>=MAX_MEALS)throw Error('Meal budget limit reached');
          const expected=Math.min(morale.now+50,morale.max);
          r.meals++;r.gold+=price;putRun(r);
          await action(r,meal,'meal',morale.now,expected);
          report('Morale '+morale.now+' → '+expected+' | '+price+' gold');return;
        }
        if(energy.now<5){
          finish(r,r.energy?'Training complete; morale full':'No trainable energy; morale full');return;
        }
        if(location.pathname!=='/training'){openTraining(r);return;}
        if(!selectedYard()){
          guard();const tab=only(exact('button,[role=tab]','Valinor Training Yard'),'Valinor tab');
          if(!isEnabled(tab))throw Error('Valinor yard unavailable');
          tab.click();await waitFor(selectedYard);return;
        }
        if(r.batches>=25)throw Error('Training batch limit reached');
        const card=statCard();
        const sessions=Math.min(5,Math.floor(energy.now/5),Math.floor(morale.now/10));
        if(sessions<1)throw Error('Insufficient morale capacity');
        const count= sessions===5 ? 5 : (sessions===Math.floor(energy.now/5)?sessions:1);
        const label=count===5?'×5':count===1?'Train':'All';
        const button=only(exact('button',label,card),STAT+' '+label);
        if(!isEnabled(button))throw Error('Expected training button disabled');
        const expected=energy.now-count*5;
        r.batches++;r.energy+=count*5;putRun(r);
        await action(r,button,'train',energy.now,expected);
        await waitFor(()=>value('Morale')===morale.now-count*10);
        report(STAT+' | '+count+' sessions | Energy '+energy.now+' → '+expected);
      });
    }catch(e){if(isOn())stop(e.message||'Unknown error');}
    finally{running=false;renderLocal();}
  }
  function renderLocal(){
    const r=getRun();
    cloud.textContent='Auto Train: '+(isOn()?'ON':'OFF');
    cloud.style.background=isOn()?'#245b43':'#59363a';
    const history=GM_getValue(HK,[]);
    const msg=history.length?history[history.length-1].message:'Local · Vitality · every 60 min';
    cloudStatus.textContent=isOn()&&r?.phase==='idle'?'Next: '+new Date(r.next).toLocaleTimeString()+' | '+msg:msg;
  }
  cloud.onclick=()=>{
    if(isOn()){GM_setValue(AK,false);report('Auto Train OFF');renderLocal();return;}
    if(running)return;
    if(!confirm('Enable local Vitality training and Valinor meals? Keep cloud automation OFF and only one Kingsreach tab open. Up to 10 meals at 100 gold each per run.'))return;
    putRun(null);GM_setValue(AK,true);report('Local Auto Train ON');renderLocal();step();
  };
  GM_registerMenuCommand('Vision: export local run history',()=>{
    const payload={tool:'Vision Local',version:'1.5.3',run:getRun(),history:GM_getValue(HK,[])};
    const u=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=u;a.download='Vision-Local-'+Date.now()+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);
  });
  renderLocal();
  setInterval(step,2000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')step();});
  setTimeout(step,1500);
  function render(){
    toggle.textContent='Learning: '+(enabled?'ON':'OFF');
    toggle.style.background=enabled?'#245b43':'#59363a';
    status.textContent=log.length+' events saved locally';
    snap.disabled=!enabled;
    dot.style.background=enabled?'#47e0a4':'#82909e';
    handle.title=enabled?'Learning ON — drag to move':'Learning OFF — drag to move';
  }
  function change(){
    enabled=!enabled;GM_setValue(K,enabled);render();
    if(enabled){last='';snapshot('learning_enabled',true);}
    else if(pending){clearTimeout(pending);pending=null;}
  }
  function exportLog(){
    const payload={tool:'Vision Learning',version:'1.5.3',exportedAt:new Date().toISOString(),eventCount:log.length,events:log};
    const u=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=u;a.download='Vision-Learning-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);
  }
  toggle.onclick=change;snap.onclick=()=>snapshot('manual',true);exp.onclick=exportLog;
  clear.onclick=()=>{if(confirm('Clear Vision learning log?')){log=[];last='';GM_setValue(L,log);render();}};
  window.addEventListener('click',e=>{
    if(!enabled||authPage())return;
    const el=eventControl(e);if(!el)return;
    const info=details(el);
    if(!recordControl(info.label,info.context))return;
    add('click',info);
    snapshot('before_action',true);
    clearTimeout(pending);
    if(combatPage())for(const ms of [100,350,800])setTimeout(()=>snapshot('combat_update'),ms);
    pending=setTimeout(()=>snapshot('after_action',true),1200);
  },true);
  window.addEventListener('pointerdown',e=>{
    if(!enabled||authPage()||!combatPage()||e.button!==0)return;
    const el=eventControl(e);if(!el)return;
    const info=details(el);
    if(!recordControl(info.label,info.context))return;
    add('pointerdown',{...info,pointerType:clean(e.pointerType)});
    snapshot('before_pointer',true);
  },{capture:true,passive:true});
  // Record rapid combat state transitions even between ordinary snapshots.
  let combatTimer=null;
  const combatObserver=new MutationObserver(changes=>{
    if(changes.every(c=>panel.contains(c.target)))return;
    if(!enabled||authPage()||!combatPage())return;
    if(combatTimer!==null)return;
    combatTimer=setTimeout(()=>{combatTimer=null;checkBattlePanel();snapshot('combat_interface_change');},150);
  });
  combatObserver.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled','aria-disabled','aria-label','aria-selected','title']});
  setInterval(()=>{checkBattlePanel();if(enabled)snapshot('interface_change');},1000);
  checkBattlePanel();
  GM_registerMenuCommand('Toggle Vision Learning',change);
  GM_registerMenuCommand('Export Vision learning log',exportLog);
  render();if(enabled)snapshot('page_loaded',true);
})();
