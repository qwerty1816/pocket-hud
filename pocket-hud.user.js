// ==UserScript==
// @name         🎛️ Pocket HUD (포켓 HUD)
// @namespace    crack-standalone-meter
// @version      0.1.35
// @changelog    모바일 복귀 및 소비량 저장 재시도 개선
// @changelog    누적 소비량 합산 및 누락 기록 확인 개선
// @changelog    기존 방별 기록 유지 및 중복 집계 방지
// @description  내 채팅 정보, 한눈에. 방별 턴·크래커 소비량·잔여량, 모델 선택 및 입력창 확대
// @match        https://crack.wrtn.ai/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// @updateURL    https://raw.githubusercontent.com/qwerty1816/pocket-hud/main/pocket-hud.user.js
// @downloadURL  https://raw.githubusercontent.com/qwerty1816/pocket-hud/main/pocket-hud.user.js
// ==/UserScript==
(() => {
'use strict';
const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
if (W.__standaloneMeter010) return;
W.__standaloneMeter010 = true;
const earlyCosts=[];
let consumeSocket=null;
function parseSocketCost(raw){
 if(typeof raw!=='string'||!raw.startsWith('42/v3/chats,'))return null;
 try{const a=JSON.parse(raw.slice('42/v3/chats,'.length));const d=a[1]?.data;
 if(a[0]!=='characterMessageGenerated'||a[1]?.result!=='success'||d?.role!=='assistant'||d.status!=='end'||typeof d.chatId!=='string'||!d.chatId||typeof d._id!=='string'||!d._id)return null;
 const c=d.cashUsage;const rawTotal=c?.total;if(typeof rawTotal!=='number'&&(typeof rawTotal!=='string'||!/^\d+$/.test(rawTotal)))return null;const total=Number(rawTotal);if(!Number.isSafeInteger(total)||total<0)return null;
 return {chatId:d.chatId,_id:d._id,role:'assistant',status:'end',turnId:typeof d.turnId==='string'?d.turnId:null,cashUsage:{total}};
 }catch{return null;}
}
const watchedSockets=new WeakSet();
function watchSocket(ws){if(watchedSockets.has(ws))return;try{const u=new URL(ws.url);if(!["crack-api.wrtn.ai","crack.wrtn.ai"].includes(u.hostname)&&!u.hostname.endsWith(".wrtn.ai"))return;if(!u.pathname.includes("socket.io"))return;}catch{return;}ws.addEventListener('message',e=>{const d=parseSocketCost(e.data);if(!d)return;if(consumeSocket)consumeSocket(d);else if(earlyCosts.length<512)earlyCosts.push(d);});watchedSockets.add(ws);}
// Observe newly created sockets and existing sockets on their next outgoing frame.
try{
 const Native=W.WebSocket;
 if(typeof Native==='function'){
  const originalSend=Native.prototype.send;
  if(typeof originalSend==='function'){
   try{Native.prototype.send=new Proxy(originalSend,{apply(target,self,args){
    try{watchSocket(self);}catch{}
    return Reflect.apply(target,self,args);
   }});}catch{}
  }
  try{W.WebSocket=new Proxy(Native,{construct(target,args,newTarget){
   const ws=Reflect.construct(target,args,newTarget);try{watchSocket(ws);}catch{}return ws;
  }});}catch{}
 }
}catch{}
function start(){
const D = document, prefix = 'crack-standalone-meter:v1:', fmt = n => Number(n).toLocaleString('ko-KR');
const room = () => location.pathname.match(/^\/(?:stories|characters)\/[^/]+\/episodes\/([^/]+)/)?.[1] || null;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const cookie = k => { try { return decodeURIComponent(D.cookie.split('; ').find(s=>s.startsWith(k+'='))?.slice(k.length+1)||''); } catch { return ''; } };
let id=null, editor=null, shell=null, bar=null, model=null, session=null, offs=[], turns=null, balance=null, timer=0, refreshTimer=0, controller=null, busy=false, pending=false, storageError=false, modelSignature='', lastBalance=0;
const style=D.createElement('style'); style.textContent=`
#csm-bar{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:5px 10px 2px;min-height:25px;box-sizing:border-box;font:inherit;font-size:12px;line-height:1.35;color:var(--text_secondary,inherit);font-variant-numeric:tabular-nums;flex-shrink:0;max-width:100%;}
#csm-bar .csm-part{white-space:nowrap;display:inline-flex;align-items:center;gap:3px}#csm-bar .csm-sep{opacity:.35}#csm-model{display:inline-flex;align-items:center;gap:3px;border:0;background:transparent;color:inherit;padding:0 2px;min-height:24px;cursor:pointer;font:inherit}#csm-model img,#csm-model svg{width:17px;height:17px;object-fit:contain}#csm-model[hidden]{display:none}#csm-bar svg{width:14px;height:14px;flex:none} [data-csm-native]{position:absolute!important;width:1px!important;height:1px!important;min-width:0!important;min-height:0!important;padding:0!important;overflow:hidden!important;clip-path:inset(50%)!important;opacity:0!important;pointer-events:none!important} [data-csm-editor]{min-height:90px!important;max-height: min(40vh,300px)!important;overflow-y:auto!important;box-sizing:border-box!important;}
@media(max-width:380px){#csm-bar{font-size:11px;gap:3px;padding-left:7px;padding-right:7px}}
`; (D.head||D.documentElement).append(style);
const icon = type => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${type==='clock'?'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>':'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 8h.1M16 8h.1M12 12h.1M8 16h.1M16 16h.1" stroke-width="3"/>'}</svg>`;


const pendingCosts=new Map(), failedRooms=new Set();
const journalPrefix=prefix+'pending:';
function journal(r,q){try{sessionStorage.setItem(journalPrefix+r,JSON.stringify([...q]));}catch{failedRooms.add(r);}}
function recover(r){try{const raw=sessionStorage.getItem(journalPrefix+r);if(!raw)return;const entries=JSON.parse(raw);if(!Array.isArray(entries))return;let q=pendingCosts.get(r)||new Map();for(const e of entries){if(Array.isArray(e)&&typeof e[0]==='string'&&typeof e[1]==='number'&&Number.isFinite(e[1])&&e[1]>=0&&!q.has(e[0]))q.set(...e);}if(q.size){pendingCosts.set(r,q);flushCosts(r);}}catch{failedRooms.add(r);}}

const legacyPrefix=prefix+'legacy:';
const eventPrefix=prefix+'event:';
const eventRoom=r=>eventPrefix+encodeURIComponent(r)+':';
const eventKey=(r,k)=>eventRoom(r)+encodeURIComponent(k);
function storedCost(r,k){const raw=localStorage.getItem(eventKey(r,k));if(raw!==null){const v=JSON.parse(raw);if(typeof v!=='number'||!Number.isFinite(v)||v<0)throw Error('Invalid event');return v;}return ledger(r,false).events[k];}
const ledgerCache=new Map();
function invalidateLedger(r){ledgerCache.delete(r);}
function ledger(r,includeEvents=true){
 const raw=localStorage.getItem(prefix+r);const x=raw===null?{events:{}}:JSON.parse(raw);
 if(!x||!x.events||typeof x.events!=='object'||Array.isArray(x.events)||Object.values(x.events).some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0))throw Error('Invalid ledger');
 const l={...x,events:Object.assign(Object.create(null),x.events)};
 if(!includeEvents)return l;
 // Read current event keys even when a storage notification was missed.
 const base=eventRoom(r);let damaged=false;
 for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(!key?.startsWith(base))continue;try{const value=JSON.parse(localStorage.getItem(key));if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('Invalid event');l.events[decodeURIComponent(key.slice(base.length))]=value;}catch{damaged=true;}}
 l.damaged=damaged;ledgerCache.delete(r);ledgerCache.set(r,{raw,value:l});while(ledgerCache.size>8)ledgerCache.delete(ledgerCache.keys().next().value);return l;
}
function legacyBase(r){const key=legacyPrefix+r;const saved=localStorage.getItem(key);if(saved!==null){const n=Number(saved);return Number.isFinite(n)&&n>=0?n:null;}const old=read('chud_cum_v3_'+r);const n=typeof old?.sum==='number'&&old.sum>0?old.sum:0;localStorage.setItem(key,String(n));return n;}
const flushing=new Set();
function flushCosts(r){if(flushing.has(r)||!pendingCosts.get(r)?.size)return;flushing.add(r);const write=()=>{const q=pendingCosts.get(r);if(!q?.size)return;try{ledger(r,false);let conflict=false;for(const [k,v] of q){invalidateLedger(r);const tx=parseCharge(k);const all=ledger(r).events;if(tx){const matches=Object.entries(all).filter(([old])=>parseCharge(old)?.[2]===tx[2]);if(matches.length){if(matches.some(([,n])=>n!==v))diagnostic.chargeAmbiguous++;continue;}if(Object.prototype.hasOwnProperty.call(all,tx[1])){diagnostic.chargeAmbiguous++;continue;}}else if(Object.keys(all).some(old=>parseCharge(old)?.[1]===k)){diagnostic.chargeAmbiguous++;continue;}let previous;try{previous=storedCost(r,k);}catch{}if(previous!==undefined&&previous!==v){diagnostic.chargeAmbiguous++;conflict=true;continue;}if(previous!==v){localStorage.setItem(eventKey(r,k),JSON.stringify(v));invalidateLedger(r);}}pendingCosts.delete(r);for(const k of q.keys())clearMissing(r,k);sessionStorage.removeItem(journalPrefix+r);if(conflict)failedRooms.add(r);else failedRooms.delete(r);}catch{failedRooms.add(r);}};const finish=()=>{flushing.delete(r);if(id===r)paint();};try{if(W.navigator?.locks?.request){const c=new AbortController();let settled=false;const done=()=>{if(settled)return;settled=true;clearTimeout(t);finish();};const t=setTimeout(()=>{failedRooms.add(r);c.abort();done();},3000);Promise.resolve(W.navigator.locks.request(prefix+r,{signal:c.signal},()=>{if(!settled&&!c.signal.aborted)write();})).catch(()=>{if(!settled)failedRooms.add(r);}).finally(done);}else{write();finish();}}catch{failedRooms.add(r);finish();}}
function paint(){if(!bar||!id)return;let l,legacy=null;try{l=ledger(id);legacy=legacyBase(id)||null;}catch{failedRooms.add(id);l={events:{}};}const vals=Object.values(l.events);const total=vals.reduce((a,b)=>a+b,0); const cost=l.damaged&&legacy===null&&vals.length?'약 '+fmt(total):legacy!==null?`약 ${fmt(legacy+total)}`:vals.length?fmt(total):'—'; const values=[turns===null?'—턴':fmt(turns)+'턴',cost+(cost==='—'?'':'개')+(missingFor(id).size?' ⚠':''),balance===null?'잔여 —':'잔여 '+fmt(balance)+'개'];bar.querySelectorAll('[data-value]').forEach((e,i)=>{if(e.textContent!==values[i])e.textContent=values[i];});bar.querySelector('[data-cost]').title=missingFor(id).size?'일부 생성의 소비량 미수신: 정확한 방별 금액 확인 대기 (최근 이용 내역 후보 '+(historyHints.get(id)||0)+'건, 미합산)' + (historyCandidates.get(id)||[]).map(x=>x.amounts.length===1?' · 미확정 후보 '+fmt(x.amounts[0])+'개':'').join(''):l.damaged?'일부 소비 기록 손상: 정상 기록만 표시':failedRooms.has(id)?'저장 실패: 기록이 누락될 수 있음':legacy!==null?'기존 모바일 유틸 기록의 최초 스냅샷 + 새 확프 관측 소비량(과거 중복 가능). 전체 과거 소비량은 아님.':'새 확프에서 관측한 생성 완료 소비량만 표시. 전체 과거 소비량은 아님.';}
async function get(path,signal){const token=cookie('access_token');if(!token)throw Error('로그인 정보 없음');const headers={authorization:'Bearer '+token,platform:'web','wrtn-locale':'ko-KR'};const wid=cookie('__w_id');if(wid)headers['x-wrtn-id']=wid;const res=await W.fetch('https://crack-api.wrtn.ai'+path,{headers,signal,credentials:'include'});if(!res.ok)throw Error('HTTP '+res.status);return (await res.json()).data;}
async function refresh(){if(!id||D.hidden)return;if(busy){pending=true;return;}busy=true;const r=id,c=new AbortController();controller=c;const timeout=setTimeout(()=>c.abort(),30000);try{const tasks=[];if(Date.now()-lastBalance>3000)tasks.push(get('/crack-cash/crackers',c.signal).then(d=>{if(id===r&&room()===r&&typeof d?.quantity==='number'){balance=d.quantity;lastBalance=Date.now();}}).catch(()=>{if(id===r)balance=null;}));tasks.push((async()=>{let cursor='',n=0;const seen=new Set(), messages=[];for(let i=0;i<300;i++){const d=await get('/crack-gen/v3/chats/'+encodeURIComponent(r)+'/messages?limit=500'+(cursor?'&cursor='+encodeURIComponent(cursor):''),c.signal);if(!Array.isArray(d?.messages))throw Error('메시지 형식');for(const m of d.messages){if(!m._id||seen.has(m._id))continue;seen.add(m._id);messages.push(m);if(m.role==='user')n++;}if(!d.hasNext){if(id===r&&room()===r){turns=n;const prior=observedIds.get(r)||loadObserved(r);for(const m of messages){if((m.chatId==null||m.chatId===r)&&validCost(r,m)!==null){let known=false;try{known=storedCost(r,m._id)===validCost(r,m);}catch{}if(known||recordCost(r,m)){clearMissing(r,m._id);if(activeBinding?.room===r)noteReceived(activeBinding,m);}}else if(((prior&&!prior.has(m._id))||missingFor(r).has(m._id))&&m.role==='assistant'&&m.status==='end'){noteAssistant(r,m._id,m.createdAt);}}observedIds.delete(r);observedIds.set(r,seen);saveObserved(r,seen);while(observedIds.size>8)observedIds.delete(observedIds.keys().next().value);}return;}if(!d.nextCursor||d.nextCursor===cursor)throw Error('페이지 누락');cursor=d.nextCursor;}throw Error('페이지 한도');})().catch(()=>{if(id===r&&room()===r)turns=null;}));await Promise.all(tasks);if(id===r&&room()===r)void auditHistory(r);}finally{clearTimeout(timeout);busy=false;paint();if(pending){pending=false;queueRefresh(500);}}}
function queueRefresh(ms=1200){if(refreshTimer&&ms>0)return;clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{refreshTimer=0;refresh();},ms);}
const subscriptions=new WeakMap();
let activeBinding=null;
const missingRooms=new Map();
const missingPrefix=prefix+'missing:';
function missingFor(r){if(!missingRooms.has(r)){const a=read(missingPrefix+r);missingRooms.set(r,new Map(Array.isArray(a)?a.filter(x=>Array.isArray(x)&&typeof x[0]==='string'&&Number.isFinite(x[1])):[]));}return missingRooms.get(r);}
function saveMissing(r){try{localStorage.setItem(missingPrefix+r,JSON.stringify([...missingFor(r)]));}catch{failedRooms.add(r);}}
const historyChecks=new Map(), historyHints=new Map(), historyCandidates=new Map();
function loadObserved(r){try{const a=read(prefix+'observed:'+r);return Array.isArray(a)&&a.every(x=>typeof x==='string')?new Set(a):null;}catch{return null;}}
function saveObserved(r,ids){try{localStorage.setItem(prefix+'observed:'+r,JSON.stringify([...ids]));}catch{failedRooms.add(r);}}
function candidateEvidence(at,rows){return rows.filter(x=>x?.isConsumed===true&&x.kind==='chat'&&x.product==='cracker'&&Number.isSafeInteger(x.balance?.total)&&x.balance.total>0&&Number.isFinite(Date.parse(x.date))&&Math.abs(Date.parse(x.date)-at)<=120000).map(x=>x.balance.total);}

function historyEvidence(r,k,rows){
 const exact=rows.filter(x=>x?.isConsumed===true&&x.kind==='chat'&&x.product==='cracker'&&x.chatId===r&&x.messageId===k&&Number.isSafeInteger(x.balance?.total)&&x.balance.total>=0);
 return exact.length===1?exact[0].balance.total:null;
}
async function auditHistory(r){
 if(D.hidden||!missingFor(r).size)return;
 const now=Date.now();if(historyChecks.has(r)&&now-historyChecks.get(r)<30000)return;historyChecks.set(r,now);
 const c=new AbortController(),t=setTimeout(()=>c.abort(),10000);
 try{const rows=await get('/crack-cash/crackers/history?limit=20&type=all&page=1',c.signal);if(!Array.isArray(rows))return;
 for(const [k,at] of [...missingFor(r)]){const n=historyEvidence(r,k,rows);if(n!==null&&recordCost(r,{_id:k,chatId:r,role:'assistant',status:'end',cashUsage:{total:n}}))clearMissing(r,k);}
 historyCandidates.set(r,[...missingFor(r)].map(([k,at])=>({k,amounts:candidateEvidence(at,rows)})));
 historyHints.set(r,rows.filter(x=>x?.isConsumed===true&&x.kind==='chat'&&x.product==='cracker'&&Number.isSafeInteger(x.balance?.total)&&[...missingFor(r).values()].some(at=>Math.abs(Date.parse(x.date)-at)<=120000)).length);
 }catch{}finally{clearTimeout(t);paint();}
}
function clearMissing(r,k){try{if(storedCost(r,k)===undefined)return;}catch{return;}if(missingFor(r).delete(k))saveMissing(r);}

function detachSession(){if(activeBinding)activeBinding.active=false;activeBinding=null;session=null;}
function validCost(r,d){
 if(!d||d.role!=='assistant'||(d.status!=null&&d.status!=='end')||typeof d._id!=='string'||!d._id.trim()||(d.chatId!=null&&d.chatId!==r))return null;
 const raw=d.cashUsage?.total;
 if(typeof raw!=='number'&&(typeof raw!=='string'||!/^\d+(?:\.\d+)?$/.test(raw.trim())))return null;
 const amount=Number(raw);return Number.isSafeInteger(amount)&&amount>=0?amount:null;
}
// A message ID is not necessarily a billing ID. Never overwrite a recorded charge.
function chargeKey(d){return null;}
function parseCharge(k){try{const a=JSON.parse(k);return Array.isArray(a)&&a.length===3&&a[0]==='charge'?a:null;}catch{return null;}}
function recordCost(r,d){
 const amount=validCost(r,d);if(amount===null)return false;
 let q=pendingCosts.get(r);const key=chargeKey(d), tx=key?parseCharge(key)[2]:null;
 let records;try{invalidateLedger(r);records=ledger(r).events;}catch{failedRooms.add(r);return false;}
 const entries=new Map(Object.entries(records));if(q)for(const [k,v] of q)entries.set(k,v);
 // Transaction identity is independent of message identity, within the room.
 if(tx){const matches=[...entries].filter(([k])=>parseCharge(k)?.[2]===tx);if(matches.length){if(matches.some(([,v])=>v!==amount)){diagnostic.chargeAmbiguous++;failedRooms.add(r);return false;}return true;}}
 const related=[...entries.keys()].filter(k=>parseCharge(k)?.[1]===d._id);
 const existing=entries.get(d._id);
 // An older unlabelled charge cannot be distinguished from a replay with a new ID.
 if(existing!==undefined){if(key||existing!==amount){diagnostic.chargeAmbiguous++;failedRooms.add(r);return false;}if(q?.has(d._id))flushCosts(r);return true;}
 if(!key&&related.length){if(!related.some(k=>entries.get(k)===amount))diagnostic.chargeAmbiguous++;return related.some(k=>entries.get(k)===amount);}
 const k=key||d._id;
 if(!q){q=new Map();pendingCosts.set(r,q);}q.set(k,amount);journal(r,q);flushCosts(r);return true;
}
consumeSocket=d=>{try{if(recordCost(d.chatId,d)){clearMissing(d.chatId,d._id);if(activeBinding?.room===d.chatId)noteReceived(activeBinding,d);}lastBalance=0;if(room()===d.chatId)queueRefresh();}catch{diagnostic.errors++;}};
function noteAssistant(r,key,createdAt){
 const b=activeBinding;if(typeof key!=='string')return;const missing=missingFor(r);
 if(b?.room===r&&b.seen.has(key))return;
 try{if(pendingCosts.get(r)?.has(key)||storedCost(r,key)!==undefined||Object.keys(ledger(r).events).some(k=>{try{const a=JSON.parse(k);return Array.isArray(a)&&a[0]==='charge'&&a[1]===key;}catch{return false;}}))return;}catch{return;}
 if(!missing.has(key)){const at=Date.parse(createdAt);missing.set(key,Number.isFinite(at)?at:Date.now());}
 while(missing.size>128)missing.delete(missing.keys().next().value);saveMissing(r);
}
function noteReceived(b,d){
 if(validCost(b.room,d)===null)return;
 b.received=true;b.seen.add(d._id);b.missing.delete(d._id);
 while(b.seen.size>256)b.seen.delete(b.seen.values().next().value);
}
const diagnostic={attempts:0,errors:0,events:0,ambiguous:0,missingCost:0,chargeAmbiguous:0};
function shouldRetry(b,now){return !b.connected&&now-b.lastAttempt>=Math.min(120000,1000*2**Math.min(b.retryCount||0,7));}
function repairBinding(binding,now,changed=false){
 if(!binding.connected)return false;
 if(!changed&&binding.lastRepair&&now-binding.lastRepair<120000)return false;
 if(typeof binding.off==='function'){
  try{binding.off();binding.off=null;}catch{diagnostic.errors++;return false;}
 }else{if(!changed){if((binding.noOffRepairs||0)>=3)return false;binding.noOffRepairs=(binding.noOffRepairs||0)+1;}else if(binding.methods?.has(binding.source.onCharacterMessageGenerated))return false;}
 binding.lastRepair=now;binding.connected=false;binding.lastAttempt=0;binding.retryCount=0;return true;
}
function subscribeCost(binding){
 if(binding.connected)return;
 binding.attempts++;binding.retryCount=(binding.retryCount||0)+1;binding.lastAttempt=Date.now();diagnostic.attempts++;
 const generation=binding.attempts;
 try{const off=binding.source.onCharacterMessageGenerated(e=>{try{
  const d=e?.data??e;
  if(generation!==binding.attempts&&!d?.chatId)return;
  diagnostic.events++;
  const explicit=typeof d?.chatId==='string'&&d.chatId.trim();
  if(explicit){if(recordCost(d.chatId,d)){clearMissing(d.chatId,d._id);if(d.chatId===binding.room)noteReceived(binding,d);}}
  else diagnostic.missingCost++;
  lastBalance=0;queueRefresh();
 }catch{diagnostic.errors++;}});(binding.methods??=new WeakSet()).add(binding.source.onCharacterMessageGenerated);binding.off=typeof off==='function'?off:null;binding.connected=true;binding.retryCount=0;}catch{diagnostic.errors++;}
}
function currentFiber(f){let root=f;while(root?.return)root=root.return;return root?.stateNode?.current===root?.alternate&&f?.alternate?f.alternate:f;}
let lastHook=0;
function hook(){if(D.hidden||Date.now()-lastHook<1000)return;lastHook=Date.now();
 const main=D.querySelector('main');if(!main||!id)return;
 const groups=main.querySelectorAll('[data-message-group-id]');
 const nodes=[groups[0],groups[groups.length-1],editor,editor?.parentElement,main,...main.querySelectorAll('form,textarea,[contenteditable=true]')].filter(Boolean);
 const visited=new Set();let found=null;
 function inspect(f){for(let i=0;f&&i<150&&!visited.has(f);i++,f=f.return){visited.add(f);for(const v of [f.memoizedProps?.value]){if(typeof v?.onCharacterMessageGenerated==='function')return v;}}return null;}
 for(const node of nodes){try{const k=Object.keys(node).find(k=>k.startsWith('__reactFiber$'));const f=node[k];found=inspect(currentFiber(f));if(found)break;}catch{}}
 if(!found){const walker=D.createTreeWalker(main,1);for(let i=0;i<350;i++){const n=walker.nextNode();if(!n)break;try{const k=Object.keys(n).find(k=>k.startsWith('__reactFiber$'));const f=n[k];found=inspect(currentFiber(f));if(found)break;}catch{}}}
 if(!found)return;
 let binding=subscriptions.get(found);
 if(binding){
  if(activeBinding!==binding){detachSession();binding.active=true;if(binding.room!==id){binding.reused=true;binding.received=false;binding.seen.clear();binding.missing=missingFor(id);}binding.room=id;activeBinding=binding;session=found;}
  // Retry failed registration with capped backoff; do not duplicate successful registration.
  if(binding.method!==found.onCharacterMessageGenerated){if(!binding.connected||repairBinding(binding,Date.now(),true))binding.method=found.onCharacterMessageGenerated;}
  const overdue=[...binding.missing.values()].some(t=>Date.now()-t>=15000);
  if(overdue)repairBinding(binding,Date.now());
  if(shouldRetry(binding,Date.now())){subscribeCost(binding);}
  
  return;
 }
 detachSession();
 binding={connected:false,method:found.onCharacterMessageGenerated,source:found,room:id,active:true,reused:false,received:false,attempts:0,lastAttempt:0,seen:new Set(),missing:missingFor(id)};
 subscriptions.set(found,binding);activeBinding=binding;session=found;
 subscribeCost(binding);
 for(const name of ['onUserMessageCreated','onGenerationError']){try{if(typeof found[name]==='function')found[name](()=>{if(binding.active){lastBalance=0;queueRefresh();}});}catch{}}
 activeBinding=binding;session=found;
}

let lastWake=0,hiddenAt=0;
function retryOnActivity(){if(activeBinding&&!activeBinding.connected&&Date.now()-activeBinding.lastAttempt>=1000)activeBinding.lastAttempt=0;}
function wake(){if(D.hidden){if(!hiddenAt)hiddenAt=Date.now();return;}if(!room())return;const now=Date.now();if(now-lastWake<750)return;lastWake=now;if((!hiddenAt||now-hiddenAt>=60000)&&activeBinding){repairBinding(activeBinding,now);}hiddenAt=0;for(const r of pendingCosts.keys())flushCosts(r);retryOnActivity();lastHook=0;ledgerCache.clear();lastBalance=0;try{scan();}catch{}queueRefresh(300);}
let lastInputCheck=0;
function beforeInteraction(e){if(D.hidden||!room()||!editor)return;const target=e.target;if(!target?.closest||!shell?.contains(target))return;if(e.type==='keydown'&&(e.key!=='Enter'||e.isComposing))return;if(Date.now()-lastInputCheck<1000)return;lastInputCheck=Date.now();retryOnActivity();lastHook=0;try{scan();}catch{}}
function restoreModel(){if(model){model.removeAttribute('data-csm-native');model=null;}modelSignature='';}
function modelSync(){const candidates=[...D.querySelectorAll('main button[aria-haspopup="dialog"],main button[aria-haspopup="menu"]')];const b=candidates.find(x=>x.getClientRects().length&&!x.closest('[data-message-group-id], [role="dialog"],#csm-bar')&&x.querySelector('img[src*="/model-icon/"],img[srcset*="/model-icon/"]'));const proxy=bar.querySelector('#csm-model');if(!b){restoreModel();proxy.hidden=true;return;}if(model!==b){restoreModel();model=b;}const img=b.querySelector('img[src*="/model-icon/"],img[srcset*="/model-icon/"]');const score=[...b.querySelectorAll('span,div,p')].filter(x=>!x.children.length&&/^\d{1,3}$/.test(x.textContent.trim())).pop();const sig=img.getAttribute('src')+'|'+img.getAttribute('srcset')+'|'+(score?.textContent||'')+'|'+(score?getComputedStyle(score).color:'');if(sig!==modelSignature){modelSignature=sig;proxy.replaceChildren();const copy=img.cloneNode(false);copy.removeAttribute('class');copy.removeAttribute('style');proxy.append(copy);if(score){const s=D.createElement('span');s.textContent=score.textContent.trim();s.style.color=getComputedStyle(score).color;s.style.fontWeight='600';proxy.append(s);}}proxy.hidden=false;if(!b.hasAttribute('data-csm-native'))b.setAttribute('data-csm-native','');}
let lastOwnHeight=null;function resize(){if(!editor||editor.tagName!=='TEXTAREA')return;if(lastOwnHeight!==null&&editor.style.height!==lastOwnHeight)return;editor.style.height='auto';editor.style.height=Math.min(Math.max(editor.scrollHeight,90),Math.min(innerHeight*.4,300))+'px';lastOwnHeight=editor.style.height;}
let originalHeight='';function cleanup(){restoreModel();if(editor){editor.removeEventListener('input',resize);editor.removeAttribute('data-csm-editor');if(editor.tagName==='TEXTAREA'&&editor.style.height===lastOwnHeight)editor.style.height=originalHeight;lastOwnHeight=null;}bar?.remove();bar=null;editor=null;shell=null;}
function scan(){const r=room();if(r!==id){controller?.abort();lastHook=0;detachSession();cleanup();id=r;turns=null;balance=null;lastBalance=0;if(r){recover(r);queueRefresh(300);}}if(!id)return;for(const r of pendingCosts.keys())flushCosts(r);try{hook();}catch(e){console.warn('[Pocket HUD] event',e);}const e=[...D.querySelectorAll('main .__chat_input_textarea,main textarea[placeholder*="메시지"],main [contenteditable="true"].ProseMirror,main [contenteditable="true"].tiptap')].filter(x=>!x.closest('[role="dialog"],[data-message-group-id]')&&x.getClientRects().length).pop();if(!e){if(editor&&!editor.isConnected)cleanup();return;}const s=e.closest('form')||e.closest('div.flex.flex-col.rounded-lg.border,div.rounded-lg.border.bg-background')||e.parentElement;if(e!==editor||s!==shell||!bar?.isConnected){cleanup();editor=e;shell=s;originalHeight=e.style.height;e.setAttribute('data-csm-editor','');e.addEventListener('input',resize);resize();bar=D.createElement('div');bar.id='csm-bar';bar.innerHTML=`<button type="button" id="csm-model" aria-label="채팅 모델 선택" hidden></button><span class="csm-part">${icon('clock')}<span data-value></span></span><span class="csm-sep">|</span><span class="csm-part" data-cost>${icon('cookie')}<span data-value></span></span><span class="csm-sep">|</span><span class="csm-part">${icon('cookie')}<span data-value></span></span>`;shell.prepend(bar);bar.querySelector('#csm-model').addEventListener('click',()=>model?.click());bar.addEventListener('click',ev=>{if(!ev.target.closest('button')){lastBalance=0;queueRefresh(0);}});paint();}try{modelSync();}catch{restoreModel();const proxy=bar?.querySelector('#csm-model');if(proxy)proxy.hidden=true;}const groups=D.querySelectorAll("main [data-message-group-id]");const sig=id+":"+groups.length+":"+(groups[groups.length-1]?.getAttribute("data-message-group-id")||"");if(sig!==lastGroupSignature){lastGroupSignature=sig;lastBalance=0;queueRefresh();}}
let lastGroupSignature=null;const observedIds=new Map();
function schedule(){if(D.hidden||timer)return;timer=setTimeout(()=>{timer=0;try{scan();}catch(e){console.warn('[Pocket HUD]',e);}},180);}
const observer=new MutationObserver(records=>{if(records.some(m=>!m.target.closest?.('#csm-bar')&&!m.target.closest?.('[data-message-group-id] .wrtn-markdown')))schedule();});observer.observe(D.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['src','srcset']});
setInterval(()=>{if(!D.hidden)schedule();},1500);setInterval(()=>{if(!D.hidden&&id&&!busy){invalidateLedger(id);queueRefresh(0);}for(const r of pendingCosts.keys())flushCosts(r);},60000);D.addEventListener('visibilitychange',wake);for(const event of ['pageshow','focus','online'])W.addEventListener(event,wake);for(const event of ['pointerdown','keydown','submit'])D.addEventListener(event,beforeInteraction,true);W.addEventListener('popstate',schedule);W.addEventListener('storage',e=>{if(e.key===null){ledgerCache.clear();paint();return;}for(const r of ledgerCache.keys())if(e.key===prefix+r||e.key.startsWith(eventRoom(r)))invalidateLedger(r);if(id&&(e.key===prefix+id||e.key.startsWith(eventRoom(id))))paint();});try{const keys=Array.from({length:sessionStorage.length},(_,i)=>sessionStorage.key(i));for(const k of keys)if(k?.startsWith(journalPrefix))recover(k.slice(journalPrefix.length));}catch{}for(const d of earlyCosts.splice(0))consumeSocket(d);schedule();

const hudVersion='0.1.35';
const hudRaw='https://raw.githubusercontent.com/qwerty1816/pocket-hud/main/';
const hudInstall=hudRaw+'pocket-hud.user.js';
let hudChecking=false,hudLast=0,hudLatest=null,hudPopup=null,hudDismissed='';
const hudKey='pocket-hud:update-preference';
function hudNewer(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i];}return false;}
function hudSave(v){try{localStorage.setItem(hudKey,JSON.stringify(v));}catch{}}
function hudClose(){hudPopup?.remove();hudPopup=null;}
function hudShow(){if(!room()||D.hidden||!hudLatest){hudClose();return;}const v=hudLatest.version,p=read(hudKey);if(hudPopup?.isConnected||hudDismissed===v||p?.version===v&&(p.skip||p.until>Date.now()))return;
const host=D.createElement('div');host.id='pocket-hud-update';host.style.cssText='position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:16px;box-sizing:border-box;background:rgba(0,0,0,.45)';const root=host.attachShadow({mode:'open'});root.innerHTML=`<style>:host{font-family:system-ui,sans-serif;color-scheme:light dark}.panel{box-sizing:border-box;width:min(360px,calc(100vw - 32px));max-height:85vh;overflow:auto;background:#fff;color:#272033;border:1px solid #e5dcef;border-radius:20px;padding:20px;box-shadow:0 12px 50px #0004;font-size:14px;line-height:1.5}h2{font-size:20px;margin:0}p{margin:8px 0}.sub{color:#8054b5}.versions{display:flex;justify-content:space-between;align-items:center;padding:12px 0}.notes{background:#f5effb;border-radius:12px;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:35vh;overflow:auto}button,a{box-sizing:border-box;font:inherit;border-radius:10px;padding:10px;text-align:center;cursor:pointer}a{display:block;background:#bba0e8;color:#241735;text-decoration:none;font-weight:700;margin:14px 0 8px}.actions{display:flex;gap:8px}.actions button{flex:1;border:1px solid #d9cce8;background:transparent;color:inherit}.close{float:right;background:none;border:0;color:inherit;padding:0 6px;font-size:22px}@media(prefers-color-scheme:dark){.panel{background:#201b29;color:#f2eafa;border-color:#493b59}.sub{color:#c8a5ff}.notes{background:#30263d}.actions button{border-color:#51415f}}:host([data-theme=dark]) .panel{background:#201b29;color:#f2eafa;border-color:#493b59}:host([data-theme=dark]) .sub{color:#c8a5ff}:host([data-theme=dark]) .notes{background:#30263d}:host([data-theme=light]) .panel{background:#fff;color:#272033;border-color:#e5dcef}:host([data-theme=light]) .sub{color:#8054b5}:host([data-theme=light]) .notes{background:#f5effb}</style><section class="panel" role="dialog" aria-label="Pocket HUD 업데이트"><button class="close" aria-label="닫기">×</button><h2>🎛️ Pocket HUD</h2><p class="sub">새로운 업데이트가 있어요!</p><div class="versions"><span>현재 버전<br><b class="current"></b></span><span>→</span><span>최신 버전<br><b class="latest"></b></span></div><div class="notes"></div><a target="_blank" rel="noopener noreferrer">지금 업데이트</a><div class="actions"><button class="later">나중에</button><button class="skip">이번 버전 건너뛰기</button></div></section>`;
const theme=D.documentElement.getAttribute('data-theme')||D.documentElement.classList.contains('dark')&&'dark'||D.documentElement.classList.contains('light')&&'light';if(theme==='dark'||theme==='light')host.dataset.theme=theme;
root.querySelector('.current').textContent='v'+hudVersion;root.querySelector('.latest').textContent='v'+v;root.querySelector('.notes').textContent='✦ 업데이트 내용\n'+hudLatest.notes;root.querySelector('a').href=hudInstall;
const dismiss=skip=>{hudSave({version:v,skip,until:Date.now()+86400000});hudClose();};root.querySelector('.close').onclick=()=>dismiss(false);root.querySelector('.later').onclick=()=>dismiss(false);root.querySelector('.skip').onclick=()=>dismiss(true);root.querySelector('a').onclick=()=>{hudDismissed=v;hudClose();};hudPopup=host;D.body.append(host);}
function hudParse(source){const header=source.match(/^\s*\/\/\s*==UserScript==\s*\r?\n([\s\S]*?)^\/\/\s*==\/UserScript==/m)?.[1];if(!header)throw Error('metadata');const version=header.match(/^\/\/\s*@version\s+([^\r\n]+)$/m)?.[1]?.trim();const notes=[...header.matchAll(/^\/\/\s*@changelog\s+([^\r\n]+)$/gm)].map(m=>m[1].trim());return {version,notes:notes.length?notes:['새 버전이 출시되었습니다.']};}
async function hudCheck(){if(!room()||D.hidden){hudClose();return;}hudShow();if(hudChecking||Date.now()-hudLast<300000)return;hudChecking=true;hudLast=Date.now();try{const url=hudInstall+'?t='+Date.now();let data;if(typeof GM_xmlhttpRequest==='function'){data=await new Promise((resolve,reject)=>GM_xmlhttpRequest({method:'GET',url,anonymous:true,timeout:10000,onload:r=>{try{if(r.status!==200)throw Error('HTTP');resolve(hudParse(r.responseText));}catch(e){reject(e);}},onerror:reject,ontimeout:reject}));}else{const c=new AbortController(),t=setTimeout(()=>c.abort(),10000);try{const r=await fetch(url,{credentials:'omit',cache:'no-store',signal:c.signal,referrerPolicy:'no-referrer'});if(!r.ok)throw Error('HTTP');data=hudParse(await r.text());}finally{clearTimeout(t);}}if(typeof data.version!=='string'||!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(data.version))return;hudLatest=hudNewer(data.version,hudVersion)?{version:data.version,notes:Array.isArray(data.notes)?data.notes.map(String).join('\n').slice(0,3000):String(data.notes||'').slice(0,3000)}:null;hudShow();}catch{}finally{hudChecking=false;}}
setInterval(hudCheck,5000);D.addEventListener('visibilitychange',hudCheck);hudCheck();

}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
