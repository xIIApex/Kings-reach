// ==UserScript==
// @name         Kingsreach - Vision Learning
// @namespace    xIIApex.vision
// @version      1.3.0
// @description  Opt-in local training interface diagnostics for Vision.
// @match        https://kingsreach.jqnorman.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      api.github.com
// ==/UserScript==
(() => {
  'use strict';
  const K = 'vision_learning_v1', L = 'vision_learning_log_v1';
  const cap = 360;
  let enabled = !!GM_getValue(K, false);
  let log = GM_getValue(L, []);
  if (!Array.isArray(log)) log = [];
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]');
  const allowed = /\b(train(?:ing)?|vitality|strength|agility|dexterity|intelligence|wisdom|defen[cs]e|endurance|energy|stamina|experience|xp|level|all|max|morale|meal|tavern|inn|food|rest|refill|eat|drink|wages|ration)\b/i;
  const excluded = /\b(log[ -]?in|sign[ -]?in|register|password|account settings|logout|sign out|token|secret|email|chat|message)\b/i;
  const authPage = () => !!document.querySelector('input[type=password]') || /login|register|auth|account|settings|profile|chat|messages/i.test(location.pathname);
  const textOf = e => clean(e?.innerText || e?.textContent || e?.getAttribute('aria-label') || '');
  const safePath = () => location.pathname.split('/').map(v => /^[A-Za-z_-]{1,35}$/.test(v) ? v : v ? '[id]' : '').join('/');
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const labelOf = e => textOf(e) || clean(e.getAttribute('aria-label'));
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
      if (allowed.test(t) && !excluded.test(t) && t.length<240 && (i>0 || !/^(?:meal|rest|refill|eat|drink|morale)\b/i.test(t))) return t;
    }
    return '';
  }
  function snapshot(reason, force=false) {
    if (!enabled || authPage()) return;
    const controls = [...document.querySelectorAll('button, a, [role=button], [role=link]')]
      .filter(e=>!panel.contains(e)&&visible(e))
      .map(e=>({tag:e.tagName.toLowerCase(), label:labelOf(e), context:context(e),
        card:trainingCard(e), ariaSelected:clean(e.getAttribute('aria-selected')), disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true',
        role:clean(e.getAttribute('role')), testId:clean(e.getAttribute('data-testid'))}))
      .filter(e=>allowed.test(e.label+' '+e.context)&&!excluded.test(e.label+' '+e.context))
      .slice(0,100);
    const stats = [...document.querySelectorAll('h1,h2,h3,h4,span,p,dt,dd,label')]
      .filter(e=>!panel.contains(e)&&visible(e)&&e.children.length===0)
      .map(textOf).filter(t=>t&&allowed.test(t)&&!excluded.test(t)&&t.length<100).slice(0,60);
    const data = {controls,stats};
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
  const title=document.createElement('strong'); title.textContent='VISION · v1.3';
  const toggle=document.createElement('button'), snap=document.createElement('button'), exp=document.createElement('button'), clear=document.createElement('button'), status=document.createElement('div');
  for(const b of [toggle,snap,exp,clear]) b.style.cssText='display:block;width:100%;margin:6px 0;padding:8px;border:1px solid #657580;border-radius:6px;background:#263645;color:white;cursor:pointer';
  snap.textContent='Capture snapshot';exp.textContent='Export learning log';clear.textContent='Clear log';
  status.style.cssText='font-size:11px;color:#c6cbd1';
  panel.append(title,cloud,cloudStatus,toggle,snap,exp,clear,status);document.body.append(panel);
  const TOKEN_KEY='vision_cloud_token_v1';
  const ROOT='https://api.github.com/repos/xIIApex/Kings-reach/actions/variables';
  const NAME='VISION_MODE';
  let remote=null, busy=false;
  function request(token, method, suffix='', body){
    return new Promise((resolve,reject)=>{
      GM_xmlhttpRequest({
        method,url:ROOT+suffix,anonymous:true,timeout:12000,
        headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,
          'Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},
        data:body===undefined?undefined:JSON.stringify(body),
        onload:r=>resolve(r),onerror:()=>reject(new Error('GitHub connection failed')),
        ontimeout:()=>reject(new Error('GitHub request timed out'))
      });
    });
  }
  async function getMode(token, create=false){
    let r=await request(token,'GET','/'+NAME);
    if(r.status===404&&create){
      const made=await request(token,'POST','',{name:NAME,value:'OFF'});
      if(made.status!==201&&made.status!==409&&made.status!==422)throw new Error('Pairing failed: HTTP '+made.status);
      r=await request(token,'GET','/'+NAME);
    }
    if(r.status!==200)throw new Error('GitHub HTTP '+r.status);
    const value=JSON.parse(r.responseText).value;
    if(value!=='ON'&&value!=='OFF')throw new Error('Unexpected cloud setting');
    return value;
  }
  function cloudRender(message=''){
    const paired=!!GM_getValue(TOKEN_KEY,'');
    cloud.disabled=busy;
    cloud.textContent=busy?'Checking cloud…':!paired?'Pair cloud control':remote===null?'Auto Train: UNKNOWN':'Auto Train: '+remote;
    cloud.style.background=remote==='ON'?'#245b43':remote==='OFF'?'#59363a':'#263645';
    cloudStatus.textContent=message||(remote===null?'Cloud status not verified':'GitHub confirmed · applies to future runs');
  }
  async function refreshCloud(){
    const token=GM_getValue(TOKEN_KEY,'');
    if(!token){remote=null;cloudRender();return;}
    if(busy)return;
    busy=true;cloudRender();
    let message='';
    try{remote=await getMode(token);}catch(e){remote=null;message=e.message;}
    finally{busy=false;cloudRender(message);}
  }
  async function pairCloud(){
    if(busy)return;
    const token=(prompt('Paste a fine-grained GitHub token scoped only to Kings-reach, with Variables read/write. Do not paste your game password.')||'').trim();
    if(!token)return;
    busy=true;cloudRender();
    let message='';
    try{remote=await getMode(token,true);GM_setValue(TOKEN_KEY,token);message='Cloud paired; GitHub status verified';}
    catch(e){remote=null;message=e.message;}
    finally{busy=false;cloudRender(message);}
  }
  cloud.onclick=async()=>{
    if(busy)return;
    const token=GM_getValue(TOKEN_KEY,'');
    if(!token){await pairCloud();return;}
    busy=true;cloudRender();
    let message='';
    try{
      const current=await getMode(token);
      const next=current==='ON'?'OFF':'ON';
      if(next==='ON'&&!confirm('Enable hourly live training? First confirm the manual GitHub dry run succeeded. This permits bounded meal purchases and training.')){remote=current;return;}
      const r=await request(token,'PATCH','/'+NAME,{name:NAME,value:next});
      if(r.status!==204)throw new Error('Update failed: HTTP '+r.status);
      remote=await getMode(token);
      if(remote!==next)throw new Error('Cloud update not verified');
      message='GitHub confirmed '+remote+' · future runs only';
    }catch(e){remote=null;message=e.message;}
    finally{busy=false;cloudRender(message);}
  };
  GM_registerMenuCommand('Vision: refresh cloud status',refreshCloud);
  GM_registerMenuCommand('Vision: pair/replace cloud token',pairCloud);
  GM_registerMenuCommand('Vision: forget local cloud token',()=>{GM_deleteValue(TOKEN_KEY);remote=null;cloudRender('Local token removed; cloud state unchanged');});
  cloudRender();refreshCloud();
  function render(){
    toggle.textContent='Learning: '+(enabled?'ON':'OFF');
    toggle.style.background=enabled?'#245b43':'#59363a';
    status.textContent=log.length+' events saved locally';
    snap.disabled=!enabled;
  }
  function change(){
    enabled=!enabled;GM_setValue(K,enabled);render();
    if(enabled){last='';snapshot('learning_enabled',true);}
    else if(pending){clearTimeout(pending);pending=null;}
  }
  function exportLog(){
    const payload={tool:'Vision Learning',version:'1.3.0',exportedAt:new Date().toISOString(),eventCount:log.length,events:log};
    const u=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=u;a.download='Vision-Learning-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);
  }
  toggle.onclick=change;snap.onclick=()=>snapshot('manual',true);exp.onclick=exportLog;
  clear.onclick=()=>{if(confirm('Clear Vision learning log?')){log=[];last='';GM_setValue(L,log);render();}};
  document.addEventListener('click',e=>{
    if(!enabled||authPage()||panel.contains(e.target))return;
    const el=e.target.closest?.('button,a,[role=button],[role=link],[role=tab]');
    if(!el)return;
    const label=labelOf(el), ctx=context(el);
    if(!allowed.test(label+' '+ctx)||excluded.test(label+' '+ctx))return;
    add('click',{label,context:ctx,card:trainingCard(el), ariaSelected:clean(el.getAttribute('aria-selected')),tag:el.tagName.toLowerCase(),role:clean(el.getAttribute('role')),testId:clean(el.getAttribute('data-testid'))});
    snapshot('before_action',true);
    clearTimeout(pending);pending=setTimeout(()=>snapshot('after_action',true),1200);
  },true);
  setInterval(()=>{if(enabled)snapshot('interface_change');},2000);
  GM_registerMenuCommand('Toggle Vision Learning',change);
  GM_registerMenuCommand('Export Vision learning log',exportLog);
  render();if(enabled)snapshot('page_loaded',true);
})();
