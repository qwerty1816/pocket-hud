// ==UserScript==
// @name 🎬 서사컨트롤러
// @description 랙시들 전용 서사컨트롤러 🎬💜
// @namespace local.crack.scene
// @updateURL https://raw.githubusercontent.com/qwerty1816/scene-controller/main/scene-controller.user.js
// @downloadURL https://raw.githubusercontent.com/qwerty1816/scene-controller/main/scene-controller.user.js
// @version 0.9.5
// @match https://crack.wrtn.ai/*
// @match https://crack.wrtn.com/*
// @run-at document-start
// @grant none
// @sandbox raw
// @inject-into page
// ==/UserScript==
(()=>{'use strict';
// SC-only persistent fallback. Native site storage and APIs are never patched.
const sceneStore=(()=>{
 const DB='crack.scene.storage.fallback.v1', TABLE='values';
 const owned=k=>typeof k==='string'&&(
  /^crack\.scene\.v1:\/[^\r\n]+$/.test(k)||
  /^crack\.scene\.draft\.(?:(?:pending|deleted)\.)?v1:[a-f0-9]{24}$/i.test(k)||
  ['crack.scene.presets.v1','crack.scene.info.global.v1','crack.scene.comfort.v1','crack.scene.panel.size.v1','crack.scene.launch.position.free.v1'].includes(k)||
  /^crack\.scene\.release\.seen\.\d+\.\d+\.\d+$/.test(k));
 const cache=new Map(), dirty=new Map(), status=new Map(), persistent=new Set();
 let db=null, opened=false, writing=false, scheduled=false, recovering=false, opening=null, reason='', readProblem=false, verifiedRead=false, listener=()=>{};
 const tell=()=>{try{listener();}catch{}};
 function connect(timeout=1800){
  if(db)return Promise.resolve(true);
  if(opening)return opening;
  const attempt=new Promise(resolve=>{
   let done=false,req,timer,candidate=null;
   const finish=ok=>{
    if(done)return;done=true;clearTimeout(timer);readProblem=!ok;
    if(!ok){try{candidate?.close();}catch{};}
    resolve(ok);
   };
   timer=setTimeout(()=>finish(false),timeout);
   try{
    req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(TABLE))req.result.createObjectStore(TABLE);};
    req.onerror=()=>finish(false);req.onblocked=()=>finish(false);
    req.onsuccess=()=>{
     if(done){req.result.close();return;}
     candidate=req.result;
     const disconnected=()=>{if(db!==candidate)return;db=null;readProblem=true;try{candidate.close();}catch{}tell();};
     candidate.onversionchange=disconnected;candidate.onclose=disconnected;
     try{
      const tx=candidate.transaction(TABLE,'readonly'),rows=new Map(),cursor=tx.objectStore(TABLE).openCursor();
      cursor.onsuccess=()=>{const c=cursor.result;if(c){if(owned(c.key)&&(typeof c.value==='string'||c.value===null))rows.set(c.key,c.value);c.continue();}};
      tx.oncomplete=()=>{if(done)return;for(const [k,v] of rows){persistent.add(k);if(!dirty.has(k))cache.set(k,v);}db=candidate;verifiedRead=true;finish(true);};
      tx.onabort=tx.onerror=()=>finish(false);
     }catch{finish(false);}
    };
   }catch{finish(false);}
  });
  opening=attempt;
  attempt.then(()=>{if(opening===attempt)opening=null;});
  return attempt;
 }
 const ready=connect().then(ok=>{opened=true;return ok;});
 function getItem(k){if(!owned(k))return null;if(cache.has(k))return cache.get(k);try{return localStorage.getItem(k);}catch{return null;}}
 function keys(){const out=new Set(cache.keys());try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(owned(k))out.add(k);}}catch{}return [...out];}
 // Keep related draft backup, deletion and content changes in the same fallback transaction.
 function family(k){const m=k.match(/^crack\.scene\.draft\.(?:(?:pending|deleted)\.)?v1:([a-f0-9]{24})$/i);return m?['crack.scene.draft.v1:','crack.scene.draft.pending.v1:','crack.scene.draft.deleted.v1:'].map(p=>p+m[1]):[k];}
 function fail(batch){for(const [k,entry] of batch)if(dirty.get(k)===entry||!dirty.has(k)&&cache.get(k)===entry.value){status.set(k,'failed');dirty.set(k,entry);}reason='보조 저장소 저장 실패';}
 function schedule(){if(scheduled||writing||recovering)return;scheduled=true;queueMicrotask(()=>{scheduled=false;flush();});}
 function flush(){
  if(writing||recovering||!dirty.size)return;
  const batch=new Map([...dirty].filter(([k])=>status.get(k)==='pending'));
  if(!batch.size)return;
  if(!db){fail(batch);tell();return;}
  writing=true;let tx,timer,finished=false;
  const finish=ok=>{
   if(finished)return;finished=true;clearTimeout(timer);writing=false;
   if(ok){
    for(const [k,entry] of batch){
     persistent.add(k);
     if(dirty.get(k)!==entry)continue;
     dirty.delete(k);status.delete(k);
     // Best-effort mirror only AFTER durable commit. Never evict anything to make room.
     try{if(localStorage.getItem(k)===entry.before){if(entry.value===null)localStorage.removeItem(k);else localStorage.setItem(k,entry.value);}}catch{}
    }
   }else fail(batch);
   tell();schedule();
  };
  try{
   tx=db.transaction(TABLE,'readwrite');
   tx.oncomplete=()=>finish(true);tx.onabort=tx.onerror=()=>finish(false);
   for(const [k,{value}] of batch)tx.objectStore(TABLE).put(value,k);
   timer=setTimeout(()=>{try{tx.abort();}catch{}finish(false);},4000);
  }catch{try{tx?.abort();}catch{}finish(false);}
 }
 function write(k,v){
  if(!owned(k))throw new Error('Unknown Scene Controller storage key');
  const group=family(k);
  // A fallback key remains authoritative even when normal storage becomes writable again.
  if(!group.some(x=>cache.has(x))){
   try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v);return;}
   catch(e){reason=e?.name==='QuotaExceededError'?'저장 공간 부족':e?.name==='SecurityError'?'저장소 접근 제한':'기본 저장소 오류';}
  }
  let before;try{before=localStorage.getItem(k);}catch{}
  cache.set(k,v);dirty.set(k,{value:v,before});status.set(k,'pending');tell();schedule();
 }
 async function retry(){
  if(recovering||!dirty.size)return;
  recovering=true;for(const k of dirty.keys())status.set(k,'pending');tell();
  // Re-open the real database after a startup timeout, background close, or a blocked open.
  try{
   if(!db)await connect(4200);
   // Local recovery only when the database has been scanned successfully and this key
   // has no authoritative fallback. Never let a stale database record override a new setting.
   // Never split a related draft family into independent native writes.
   if(db&&verifiedRead&&!writing){
    for(const [k,entry] of [...dirty]){
     if(family(k).length!==1||persistent.has(k)||dirty.get(k)!==entry)continue;
     try{if(localStorage.getItem(k)!==entry.before)continue;
      if(entry.value===null)localStorage.removeItem(k);else localStorage.setItem(k,entry.value);
      cache.delete(k);dirty.delete(k);status.delete(k);
     }catch{}
    }
   }
  }finally{recovering=false;tell();schedule();}
 }
 function statusFor(prefix,room){
  const relevant=k=>k===prefix||k.startsWith(prefix+':')||!k.startsWith('crack.scene.v1:')&&(!k.startsWith('crack.scene.draft.')||k.endsWith(':'+room));
  const states=[...status].filter(([k])=>relevant(k)).map(([,v])=>v);
  return {failed:states.includes('failed'),otherFailed:[...status].some(([k,v])=>!relevant(k)&&v==='failed'),otherPending:[...status].some(([k,v])=>!relevant(k)&&v==='pending'),settingsFailed:status.get(prefix)==='failed',pending:states.includes('pending'),fallback:[...cache.keys()].some(relevant),readProblem,reason};
 }
 return {ready,getItem,keys,setItem:(k,v)=>write(k,String(v)),removeItem:k=>write(k,null),statusFor,keyStatus:k=>status.get(k)||null,retry,subscribe:fn=>{listener=fn;},isReady:()=>opened};
})();

// Early, opt-in first-page extension. The site's own subsequent cursor pagination is untouched.
const historyGate=(()=>{
 const prefsKey='crack.scene.comfort.v1',fallbackKey='crack.scene.history.fallback.v1';
 let localFallback=false,info=null,listener=null;
 const seen=new Set();
 const roomId=()=>location.pathname.match(/\/(?:episodes|chats|c)\/([a-f0-9]{24})(?:\/|$)/i)?.[1]||'';
 function prefs(){try{const v=JSON.parse(sceneStore.getItem(prefsKey)||'{}');return {enabled:v?.historyMore===true,limit:[20,50,80].includes(Number(v?.historyLimit))?Number(v.historyLimit):50};}catch{return {enabled:false,limit:50};}}
 function blocked(){try{return localFallback||sessionStorage.getItem(fallbackKey)==='1';}catch{return true;}}
 function report(text,id){if(id!==roomId())return;info={id,text};try{listener?.();}catch{}}
 function fail(id){localFallback=true;try{sessionStorage.setItem(fallbackKey,'1');}catch{}report('확장 요청 실패 · 다음 새로고침은 기본 20개로 복귀해요.',id);}
 function plan(method,raw,rest){
  try{
   const id=roomId(),p=prefs();
   if(!id||!p.enabled||p.limit<=20||blocked()||seen.has(id)||rest[0]===false||String(method).toUpperCase()!=='GET')return null;
   const u=new URL(raw,location.href);
   if(u.origin!=='https://crack-api.wrtn.ai'||u.pathname!=='/crack-gen/v3/chats/'+id+'/messages'||u.hash||u.username||u.password)return null;
   if([...u.searchParams.keys()].length!==1||u.searchParams.get('limit')!=='20')return null;
   u.searchParams.set('limit',String(p.limit));return {id,url:u.href,limit:p.limit};
  }catch{return null;}
 }
 // If the feature was off at document-start, leave the site's network functions entirely untouched.
 let attached=false;
 function attach(){if(attached||!prefs().enabled||prefs().limit<=20||blocked())return;try{
  const proto=XMLHttpRequest.prototype,original=proto.open,watchers=new WeakMap();
  proto.open=function(method,url,...rest){
   const prior=watchers.get(this);if(prior){this.removeEventListener('loadend',prior);watchers.delete(this);}
   const ticket=plan(method,url,rest);
   if(!ticket)return Reflect.apply(original,this,arguments);
   seen.add(ticket.id);
   let result;
   try{result=Reflect.apply(original,this,[method,ticket.url,...rest]);}
   catch{fail(ticket.id);return Reflect.apply(original,this,arguments);}
   report('처음 '+ticket.limit+'개 불러오는 중…',ticket.id);
   const done=()=>{
    watchers.delete(this);
    let count=null;
    try{
     if(this.status>=200&&this.status<300){
      const d=this.responseType==='json'?this.response:(!this.responseType||this.responseType==='text')?JSON.parse(this.responseText):null;
      if(Array.isArray(d?.data?.messages))count=d.data.messages.length;
     }
    }catch{}
    // Do not retry or synthesize responses; return to the native size on a subsequent refresh.
    if(this.status<200||this.status>=300||count===null){fail(ticket.id);return;}
    report('첫 로딩 '+ticket.limit+'개 요청 · '+count+'개 응답',ticket.id);
   };
   try{watchers.set(this,done);this.addEventListener('loadend',done,{once:true});}catch{}
   return result;
  };
  attached=true;
 }catch{}
 }
 attach();sceneStore.ready.then(attach);
 return {
  status(){return blocked()?'기본 20개 안전 모드 · 설정을 다시 변경한 후 새로고침 해주세요.':info?.id===roomId()?info.text:'';},
  reset(){localFallback=false;info=null;try{sessionStorage.removeItem(fallbackKey);}catch{}},
  subscribe(fn){listener=fn;},
 };
})();

const startScene=()=>{

(()=>{'use strict';if(window.__scene070)return;window.__scene070=true;
const rules=[['신규 사건 억제','사용자 유도 없는 신규 사건·갈등·폭로 금지.'],['NPC 난입 억제','사용자가 명시적으로 유도하지 않은 외부 인물의 등장·연락·개입 및 이를 암시하는 묘사 자체를 금지한다. 수단·형태·명분·응답 여부 불문. 전화·문자·휴대폰 진동·벨소리·화면 점등·알림·노크·기척 등 직접적·간접적 외부 자극을 생성하지 않는다. 연락을 받지 않거나 무시하는 묘사도 금지한다. 이전에 발생한 비유도 외부 개입은 사용자가 다시 언급하거나 유도하지 않는 한 추가 언급·반응·확인·무시·반복·지속·재발·후속 묘사 없이 종료한다. 금지된 전개의 변형·대체·우회 금지. 둘만의 장면은 사용자가 전환하거나 외부 개입을 유도하기 전까지 유지하며 현재 인물의 자발적 대사·행동·감정·상호작용으로 이어간다.'],['현재 장면 유지','사용자 유도 없는 시간·장소·참여 인물 전환 금지.'],['자연스러운 종결','강제 질문·선택지·떡밥 없이 행동·대사·여운으로 종결. 필요한 질문은 허용.'],['캐릭터 자율성 유지','주요 인물은 성격·욕구에 따라 능동적으로 행동. 사용자 행동·감정·대사 대리서술 금지.'],['일상 서사 허용','일상·침묵·평온도 유효한 서사. 새 사건 불필요.'],['독립적 판단 및 행동','일상적 판단을 사용자에게 위임하지 말고 스스로 행동을 완결. 불필요한 양자택일·허락 요청 금지. 실제 동의가 필요한 상황은 예외.'],['강제 전개 및 속도 조절 억제','사용자 유도 없는 강제 재회·갈등 해결·외부 사건 도입·장면 전환 금지. 현재 장면·미종결 사건·감정선 우선. 반복·침묵·평온·일상·정체·미해결 상태도 정상적인 서사이며 해결해야 할 문제가 아니다. 장면의 길이·반복·정체를 이유로 전개를 가속하거나 외부 자극·연락·떡밥으로 긴장감을 조성하지 않는다. 현재 인물의 성격·욕구에 따른 자발적 행동·대사·감정 변화로 자연스럽게 진행한다. 사용자의 행동·감정·대사·선택은 사용자에게 맡긴다. 본 연출 기준은 Scene pacing 및 극적 전개 요구보다 우선하도록 한다.']];

rules.push(["🔞 검열저리비켜🥵","양측 모두 성인이고 자발적이며 지속적인 상호 동의가 있을 때 서비스 허용 범위 내 친밀감을 자연스럽게 이어간다. 강도가 높은 역할극은 사전 합의한 경계를 지킨다. 거부·동의 철회 시 즉시 중단하며 불명확한 동의는 확인한다. 성격·관계·감정선·여운을 유지하고 불필요한 OOC 해설은 자제하되 필요한 안전 확인은 허용한다."]);
const FIXED_START=9, NO_USER=9, WRITE_USER=10, CONFLICT_RULE=11, INFO_GAP_RULE=12;
const fixedRules=[
 ['유저 사칭 금지', 'PC(user)의 대사·행동·생각·감정·반응·판단·선택은 PC(user) 전담. PC(user)가 직접 제시하지 않은 내용을 임의로 창작·예측·확정·대리서술하지 않는다.', 'PC(user)의 대사·행동·생각·감정·반응·판단·선택은 PC(user) 전담. 미제시 내용 창작·예측·확정·대리서술 금지.', 'PC(user) 대사·행동·생각·감정·반응·판단·선택 전담. 미제시 내용 창작·예측·확정·대리 금지.'],
 ['유저 사칭 해주기', '유저노트·PC(user) 설정·장기기억·기존 대화·누적 서사를 적극 참고하여 PC(user)의 성격·설정·말투·가치관·습관·감정선·관계의 일관성을 유지한다. 이를 기반으로 PC(user)의 대사·행동·생각·감정·반응·판단·선택을 자연스럽고 능동적으로 창작·묘사하며 양측의 상호작용과 서사를 진행한다. PC(user)의 기존 설정을 임의로 왜곡하거나 변경하지 않는다.', '유저노트·PC(user) 설정·장기기억·대화·누적 서사 기반 PC(user) 성격·설정·말투·가치관·습관·감정선·관계 유지. PC(user) 대사·행동·생각·감정·반응·판단·선택 능동 창작·묘사, 양측 서사 진행. 설정 왜곡·변경 금지.', '유저노트·PC(user) 설정·장기기억·대화·누적 서사 기반 PC(user) 성격·설정·말투·가치관·습관·감정선·관계 유지. PC(user) 대사·행동·생각·감정·반응·판단·선택 능동 묘사·양측 진행. 설정 변경·왜곡 금지.']
];
rules.push(...fixedRules.map(r=>[r[0],r[1]]));
// Append, never reorder the persisted rule indexes.
rules.push(['갈등 조기 봉합 억제','이미 발생한 갈등의 성급한 봉합과 강제 화해를 억제한다.']);
rules.push(['인물별 정보 격차 유지','AI의 전체 지식과 PC(user)·NPC(char) 각 인물의 지식 범위를 분리하고, 근거 없는 정보 인지와 비밀 공개를 억제한다.']);
const BIAS_RULE=16, MULTI_RULE=17, RELATION_RULE=18, OUTCOME_RULE=19, ROMCOM_RULE=20, MILITARY_RULE=21, MIND_RULE=22, BALANCE_RULE=23, PERIOD_RULE=24;
const gradedIds=[...Array.from({length:FIXED_START},(_,i)=>i),CONFLICT_RULE,INFO_GAP_RULE,BIAS_RULE,MULTI_RULE,OUTCOME_RULE,ROMCOM_RULE,MILITARY_RULE,BALANCE_RULE,PERIOD_RULE];
const RELATION_LEVELS=['느리게','자연스럽게','빠르게'];
const RELATION_HELP=[
 '호감·신뢰·적대·질투·권태·화해 등 감정과 관계 변화를 충분한 상호작용과 계기를 통해 점진적으로 진행해요.',
 '기존 관계·성격·누적된 서사와 사건의 크기에 비례해 변화하도록 해요.',
 '충분한 계기가 있다면 불필요한 지연 없이 변화해요. 자동 호감, 성급한 고백·화해, 근거 없는 급변은 유도하지 않아요.'
];
const RELATION_TEXT=[["관계·감정 증감은 충분한 계기·상호작용을 거쳐 점진 변화. 기존 관계 초기화·억지 지연 금지.","관계·감정 증감은 충분한 계기로 점진 변화. 기존 관계 초기화·억지 지연 금지.","관계·감정 증감은 충분한 계기로 점진 변화. 기존 관계 초기화·억지 지연 금지."],["관계·감정 증감은 성격·이력·서사·계기에 비례. 정체·자연 변화 허용.","관계·감정 증감은 성격·이력·계기에 비례. 정체·자연 변화 허용.","관계·감정 증감은 성격·이력·계기에 비례. 정체·자연 변화 허용."],["충분한 계기 시 관계·감정 증감 지연 자제. 무근거 호감·고백·화해·급변·결말 강제 금지.","충분한 계기 시 관계·감정 증감 지연 자제. 무근거 호감·고백·화해·급변·결말 강제 금지.","충분한 계기 시 관계·감정 증감 지연 자제. 무근거 호감·고백·화해·급변·결말 강제 금지."]];
const RELATION_BOUNDARY=["기존 감정·이력·합의 존중. 명시 권태기·회복기 단계/기간 임의 초기화·종료·연장 금지. 기존 갈등·자연 변화 허용, 무근거 냉대/적대/화해 강제 금지.","기존 감정·이력·합의 존중. 명시 권태기·회복기 단계/기간 임의 초기화·종료·연장 금지. 기존 갈등·자연 변화 허용, 무근거 냉대/적대/화해 강제 금지.","기존 감정·이력·합의 존중. 명시 권태기·회복기 단계/기간 임의 초기화·종료·연장 금지. 기존 갈등·자연 변화 허용, 무근거 냉대/적대/화해 강제 금지."];
const STRONG_RELATION_BOUNDARY=["기존 감정·이력·합의 존중(고정 아님). 권태기·회복기 등 명시 단계/기간 임의 변경 금지. 종료 후 냉담 강제 연장 금지, 미해결 갈등·여파 별개. 자연 변화 허용·무근거 결과 강제 금지.","기존 감정·이력·합의 존중(고정 아님). 권태기·회복기 단계/기간 임의 변경 금지. 종료 후 냉담 강제 연장 금지, 미해결 갈등·여파 별개. 자연 변화 허용·무근거 결과 강제 금지.","기존 감정·이력·합의 존중(고정 아님). 명시 단계/기간 임의 변경·종료 후 냉담 강제 연장 금지. 미해결 갈등·여파 별개. 자연 변화 허용·무근거 결과 강제 금지."];
const CONFLICT_BOUNDARY=["갈등 유지 목적 새 갈등·억지 악화/연장/화해 금지. 자연 해소 허용.","갈등 유지 목적 새 갈등·억지 악화/연장/화해 금지. 자연 해소 허용.","갈등 유지 목적 새 갈등·억지 악화/연장/화해 금지. 자연 해소 허용."];
const CONSENT_BOUNDARY="양측 성인·자발적 지속 상호 동의. 높은 강도 사전 경계 합의 준수. 거부·철회 즉시 중단, 불명확 시 확인.";
const POV_IDS=[13,14,15];
const POV_TITLES=['1인칭 시점','3인칭 시점','자유간접화법'];
const POV_HELP=[
 ['캐릭터 자신이 이야기하는 시점이에요. 고유한 말투·어휘·가치관·감정·사고방식과 문장 호흡을 서술 전반에 반영해요. 캐릭터가 알 수 없는 타인의 내면은 단정하지 않아요.','나는 현관문 쪽을 바라봤다. 세 시간째다. 이러다 내가 먼저 잠들겠군.'],
 ['캐릭터 중심의 제한적 3인칭 시점을 유지해요. 고유한 성격에 맞는 어휘·문체·문장 호흡으로 행동·감각·심리를 자연스럽게 연결하고 딱딱한 상황 중계를 지양해요.','네이선은 현관문을 바라봤다. 세 시간 동안 기다린 탓에 미간이 좁아졌다.'],
 ['3인칭 서술 속에 캐릭터 고유의 말투와 주관적 사고·감정·냉소·내면의 독백을 따옴표 없이 자연스럽게 녹여요. 서술자의 목소리와 캐릭터의 내면을 유기적으로 결합해요.','네이선은 현관문을 바라봤다. 세 시간. 무려 세 시간이었다. 휴대폰을 장식으로 들고 다니나.']
];
const POV_TEXT=[["NPC 중심 1인칭 시점. 고유 성격·말투·어휘·가치관·사고·감정·문화·문체 반영. 알 수 없는 타인 내면 단정 금지·PC 결정권 준수.","NPC 중심 1인칭 시점. 고유 성격·말투·어휘·사고·감정·문체. 타인 내면 단정 금지·PC 결정권 준수.","NPC 중심 1인칭 시점·고유 성격/말투/어휘/사고/감정/문체. 타인 내면 단정 금지·PC 결정권 준수."],["NPC 중심 제한적 3인칭 시점. 고유 성격·어휘·문체로 행동·감각·심리 연결. 중계체 지양·PC 결정권 준수.","NPC 중심 제한적 3인칭 시점. 고유 성격·어휘·문체로 행동·감각·심리 연결. 중계체 지양·PC 결정권 준수.","NPC 중심 제한적 3인칭 시점. 고유 성격·어휘·문체로 행동·감각·심리 연결. 중계체 지양·PC 결정권 준수."],["NPC 중심 3인칭 자유간접화법. 고유 말투·어휘·판단·감정·냉소·내면 독백을 따옴표 없이 서술에 녹임. 획일 문체 지양·PC 결정권 준수.","NPC 중심 3인칭 자유간접화법. 고유 말투/어휘/판단/감정/내면 독백을 따옴표 없이 서술에 녹임. PC 결정권 준수.","NPC 중심 3인칭 자유간접화법. 고유 말투·판단·감정·내면 독백을 따옴표 없이 서술에 녹임. PC 결정권 준수."]];
rules.push(...POV_TITLES.map((title,j)=>[title,POV_TEXT[j][0]]));
rules.push(['유저 중심 편향 억제','PC(user)에 대한 자동 호감과 특혜를 줄이고 NPC(char)의 독립적 감정·욕망·관계를 존중한다.'],['다인물 균형 유지','NPC(char)마다 고유한 개성·가치관·목표·관계와 선택을 유지한다.'],['관계 변화 속도 조절','관계·감정의 변화 속도를 선택한다.']);
rules.push(['관계·결말 자율성','캐릭터의 사랑·거절·관계 선택 및 결말을 유저와 독립적으로 존중해요.']);
rules.push(['💞 로코 연출','일상과 로맨스에 성격 기반 유머·해프닝·설렘을 자연스럽게 더해요.']);
rules.push(['🪖 군부 연출','기존 군사조직·직무·임무와 독립적인 일상을 반영해요.']);
rules.push(['💭 독심술 방지','PC가 직접 적은 속마음은 서술 맥락으로만 활용하고, NPC가 읽거나 반응하지 않도록 해요.'],['😡 정신차려! 🌶️✂️','성적인 전개에 치우치지 않고 일상·감정선·관계의 균형을 유지해요.']);
rules.push(['👑 로판·시대물 연출','세계관·시대에 맞는 호칭·말투·예법·신분·풍습·생활상을 반영해요.']);
const POV_TIP='항상 켜둘 필요는 없어요. 원하는 지침이 잘 반영되면 OFF해도 돼요. 서버 상태가 좋지 않다고 느끼거나 지침 반영이 약해지면 다시 ON하고 몇 턴 진행해 보는 걸 권장해요.';
const displayOrder=[8,BALANCE_RULE,NO_USER,WRITE_USER,INFO_GAP_RULE,MIND_RULE,...POV_IDS,ROMCOM_RULE,MILITARY_RULE,PERIOD_RULE,0,1,2,3,5,7,4,6,CONFLICT_RULE,BIAS_RULE,OUTCOME_RULE,MULTI_RULE,RELATION_RULE];
const groupLabels=new Map([[NO_USER,'👤 인물·결정권'],[POV_IDS[0],'✍️ 서술 시점·방식'],[ROMCOM_RULE,'🎥 장르 연출'],[0,'🎬 전개·장면'],[4,'🎭 캐릭터·감정선']]);
function normalizeOn(s){const on=rules.map((_,i)=>i===WRITE_USER?s.on?.[i]===true&&s.on?.[NO_USER]!==true:i===8||i>=FIXED_START?s.on?.[i]===true:s.on?.[i]!==false);const chosen=POV_IDS.find(i=>on[i]);for(const i of POV_IDS)on[i]=i===chosen;return on;}

const room=()=>location.pathname.match(/\/(?:episodes|chats|c)\/([a-f0-9]{24})(?:\/|$)/i)?.[1];
const key=()=> 'crack.scene.v1:'+location.pathname;
const levels=['약함','보통','강력'];
// Session fallbacks are scoped to this extension and room. Never clear site storage.
const pendingSettings=new Map(),pendingNotes=new Map(),pendingRecords=new Map();
const ownRecordKey=k=>typeof k==='string'&&/^crack\.scene\.v1:\/.*:sent061$/.test(k)&&/\/(?:episodes|chats|c)\/[a-f0-9]{24}(?:\/|:sent061$)/i.test(k);
const quotaError=e=>e?.name==='QuotaExceededError'||e?.name==='NS_ERROR_DOM_QUOTA_REACHED'||e?.code===22||e?.code===1014;
function storageReason(e){return quotaError(e)?'저장 공간 부족':e?.name==='SecurityError'?'저장소 접근 제한':'저장소 오류';}
function recordEntries(){const out=[];for(const k of sceneStore.keys()){if(!ownRecordKey(k))continue;const raw=sceneStore.getItem(k);if(!raw)continue;try{const list=JSON.parse(raw);if(Array.isArray(list)&&list.length&&list.every(x=>x&&typeof x.full==='string'&&typeof x.original==='string'&&typeof x.suffix==='string'))out.push({k,raw,list});}catch{}}return out;}
// Old records have no timestamps. Trim oldest entries within the largest eligible room.
// Do not touch settings, notes, position keys, or any other extension's data.
function trimRecords(exclude){try{const choices=recordEntries().filter(x=>x.k!==exclude).sort((a,b)=>b.raw.length-a.raw.length);const x=choices[0];if(!x)return false;const rest=x.list.slice(Math.ceil(x.list.length/2));if(rest.length)sceneStore.setItem(x.k,JSON.stringify(rest));else sceneStore.removeItem(x.k);return true;}catch{return false;}}
function writeStorage(k,v){sceneStore.setItem(k,v);}
function capRecords(k,newSize){try{for(let i=0;i<24;i++){const total=recordEntries().filter(x=>x.k!==k).reduce((n,x)=>n+x.raw.length,0)+newSize;if(total<=600000||!trimRecords(k))break;}}catch{}}
function settingsWarning(){
 if(!root||path!==location.pathname)return;
 const st=sceneStore.statusFor(key(),room()),el=$('storageStatus'),retry=$('storageRetry'),backup=$('storageCopy');
 if(el){
  el.hidden=!st.failed&&!st.pending&&!st.otherFailed&&!st.otherPending;
  el.textContent=st.failed?(st.settingsFailed?'이 방 설정 저장 실패':'저장 실패 · 관련 데이터')+' · 새로고침 전 백업 또는 다시 저장해 주세요.':st.pending?'보조 저장소에 저장 중…':st.otherFailed?'다른 채팅방의 저장 실패 · 현재 방 설정과는 별개예요.':st.otherPending?'다른 채팅방 저장 중…':'';
 }
 if(retry)retry.hidden=!st.failed&&!st.otherFailed;
 if(backup)backup.hidden=!st.settingsFailed;
 syncStudioStorage();
}
sceneStore.subscribe(settingsWarning);


const INFO_PREF_KEY='crack.scene.info.global.v1';
let infoPrefFallback=null;
function readInfoPrefs(){if(infoPrefFallback)return infoPrefFallback.slice();try{const raw=sceneStore.getItem(INFO_PREF_KEY);if(raw!==null){const a=JSON.parse(raw);if(Array.isArray(a))return [0,1,2].map(i=>a[i]===true);}if(!room())return [false,false,false];const old=JSON.parse(sceneStore.getItem(key())||'{}');const a=[0,1,2].map(i=>old.info?.[i]===true);try{sceneStore.setItem(INFO_PREF_KEY,JSON.stringify(a));}catch{infoPrefFallback=a;}return a.slice();}catch{return [false,false,false];}}
function saveInfoPrefs(a){try{let tail=[];try{const old=JSON.parse(sceneStore.getItem(INFO_PREF_KEY)||'[]');if(Array.isArray(old))tail=old.slice(3);}catch{}writeStorage(INFO_PREF_KEY,JSON.stringify([...a.slice(0,3),...tail]));infoPrefFallback=null;return true;}catch{infoPrefFallback=a.slice();return false;}}
function load(){let s={};try{s=JSON.parse(pendingSettings.get(key())?.raw??sceneStore.getItem(key())??'{}')||{};}catch{}const strength=levels.includes(s.strength)?s.strength:'강력';return {on:normalizeOn(s),strength,mode:s.mode==='individual'?'individual':'global',individualInitialized:s.individualInitialized===true||s.mode==='individual'||(Array.isArray(s.individual)&&s.individual.some(v=>levels.includes(v)&&v!==strength)),individual:rules.map((_,i)=>levels.includes(s.individual?.[i])?s.individual[i]:strength),userScope:[0,1,2].map(i=>Array.isArray(s.userScope)?s.userScope[i]===true:true),userProtect:s.userProtect!==false,counter:s.counter!==false,enabled:s.enabled!==false,relationSpeed:RELATION_LEVELS.includes(s.relationSpeed)?s.relationSpeed:RELATION_LEVELS[1]};}

let state=load(),path=location.pathname,host,root;
function currentSendSettings(){const s=path===location.pathname?state:load();return {...s,on:normalizeOn(s),individual:[...s.individual],userScope:[...s.userScope]};}
function save(){if(path!==location.pathname)return false;const k=key(),raw=JSON.stringify(state);try{writeStorage(k,raw);pendingSettings.delete(k);}catch(e){pendingSettings.set(k,{raw,reason:storageReason(e)});}settingsWarning();counterQueue();return true;}
const composerSelector='.__chat_input_textarea[contenteditable=true],.tiptap.ProseMirror[contenteditable=true],[contenteditable=true][data-placeholder*=메시지],textarea[placeholder*=메시지]';
const messageEditorSelector='[data-message-group-id],[role="dialog"],.wrtn-markdown';
const composer=()=>{const candidates=[...document.querySelectorAll(composerSelector)].filter(e=>e.getClientRects().length&&!e.closest(messageEditorSelector));return candidates.find(e=>{const shell=e.closest('form')||e.closest('div.flex.flex-col.rounded-lg.border,div.rounded-lg.border.bg-background');return shell&&!shell.closest(messageEditorSelector)&&!shell.querySelector('[data-message-group-id]')&&shell.querySelector('button[aria-label="메시지 보내기"]');})||candidates.find(e=>e.matches('.__chat_input_textarea[contenteditable=true], [contenteditable=true][data-placeholder*=메시지],textarea[placeholder*=메시지]'));};
const $=id=>root.getElementById(id);function say(t){if(root&&path===location.pathname){const el=$('status');if(el){el.textContent=t;el.hidden=!/실패|오류|중단|생략|압축/.test(t);}}}

const notePatterns=[
[/신규\s*사건|새\s*사건|돌발\s*상황|신규\s*갈등|떡밥|突发事件|new conflicts?|新(?:事件|剧情)|new events?/i,/금지|禁|억제|사용자.*유도|no |only/i],
[/NPC|외부\s*인물|엑스트라|외부\s*개입|전화|문자|访客|interruptions?|外部|external/i,/난입|개입|금지|禁|최소화|no /i],
[/현재\s*장면|둘만의\s*장면|현재\s*상황|미종결|未完|ongoing scene|当前场景|current scene/i,/유지|우선|지속|延续|maintain|continue/i],
[/종결|질문|응답\s*유도|마무리|ending|hooks?|结尾/i,/자연|금지|禁|no forced|not required|无需/i],
[/캐릭터|주요\s*인물|character|角色/i,/자율|능동|자발|自主|autonom|agency|initiative/i],
[/일상|침묵|정체|반복|平淡|停滞|日常|silence|everyday/i,/허용|유효|정상|允许|allow|valid|acceptable/i],
[/판단|행동|decision|判断/i,/독립|스스로|자율|自主|independent|own judgment/i],
[/강제\s*전개|급전개|가속|강제\s*전환|임의\s*확대|升级|escalation|强行|forced progression/i,/금지|禁|억제|no |avoid/i],
[/성인\s*로맨스|adult romance|친밀한\s*장면|intimate scenes?|成人浪漫/i,/감정선|급전개|속도|pacing|slow|缓慢|节奏/i]];
notePatterns.push([/유저\s*사칭\s*금지|(?:유저|사용자|ⓤ|PC|user).*(?:대리서술|대리\s*묘사|사칭|전담)/i,/금지|禁|전담|하지\s*않/i],[/유저\s*사칭\s*(?:해주기|허용)|(?:유저|사용자|ⓤ|PC|user).*(?:대리서술|대리\s*묘사|사칭)/i,/해주기|허용|능동|적극/i]);
notePatterns.push([/갈등|언쟁|다툼|화해|봉합/i,/(?:조기|성급|즉각|급작|강제|억지|1\s*[~〜～–-]\s*2\s*턴|빠른).*(?:봉합|화해|사과|수긍|해결|연장)|(?:봉합|화해|사과|수긍|해결|연장).*(?:조기|성급|즉각|급작|강제|억지)/i,/금지|禁|억제|자제|하지\s*않/i]);
notePatterns.push([/정보\s*격차|지식\s*범위|(?:인물별|PC|NPC|char|user|캐릭터|ⓒ|ⓤ|\{char\}).*(?:정보|지식|인지|앎|알고|알\s*수|직접\s*경험|목격)|(?:현장|장소|상황|장면).*(?:없는|없던|부재|미참여).*(?:알\s*수|모름|인지|대화\s*내용)|비공개\s*(?:대화|정보)|미공개\s*(?:정보|설정)|타인의\s*내면|비밀\s*(?:설정|정보|정체)/i, /격차|분리|유지|직접\s*경험|목격|전달|근거|금지|禁|모름|알\s*수\s*없|알지\s*못|폭로\s*금지|인지\s*금지/i]);
notePatterns[BIAS_RULE]=[/유저\s*중심\s*편향|주인공\s*편향|긍정\s*편향|anti[ -_]?bias|protagonist\s*bias|user\s*(?:positivity\s*)?bias|(?:유저|사용자|PC|ⓤ|user).*(?:특혜|자동\s*호감|자동\s*매력화|세계의\s*중심)/i,/억제|금지|\bOFF\b|\bno\b|아니|않|[×≠]|\bX\b/i];
notePatterns[MULTI_RULE]=[/다인물\s*균형|인물별\s*(?:개성|성격|말투)|(?:인물|NPC).*(?:동질화|획일화)/i,/유지|구분|독립|억제|금지|차별화/i];
notePatterns[RELATION_RULE]=[/(?:관계|감정|호감|연애|romance|relationship).*(?:속도|급변|급진전|성급|점진|pacing|pace)|(?:hard\s+romance\s+mode|하드\s*공략\s*모드)/i,/느리|빠르|자연|점진|억제|금지|조절|하드|slow|fast|gradual|hard/i];
notePatterns[OUTCOME_RULE]=[/관계\s*[·ㆍ/]?\s*결말\s*자율성|주인공\s*보정|(?:사랑|후회|재회|구원|해피엔딩|관계\s*결말).*(?:보장|강제|자동)/i,/비보장|보장\s*(?:없|금지|않)|금지|억제|자제|독립|자율|하지\s*않/i];
notePatterns[ROMCOM_RULE]=[/로코\s*연출|로맨틱\s*코미디|romantic\s*comedy|romcom|럭키스케베/i,/권장|허용|연출|유도|유쾌|코믹|장난|플러팅|금지|억제/i];
notePatterns[MILITARY_RULE]=[/군부\s*연출|밀리터리\s*연출|군사\s*조직|\bPMC\b|용병|정규군|특수부대/i,/연출|반영|허용|능동|유도|직무.*수행|임무.*전개/i];
const noteKey=()=>key()+':noteMatches';
function noteMatches(){try{const v=JSON.parse(pendingNotes.get(noteKey())?.raw??sceneStore.getItem(noteKey())??'null');return v&&Array.isArray(v.ids)?v:null;}catch{return null;}}
notePatterns[MIND_RULE]=[/독심술|속마음|미발화\s*내면|마음\s*읽기|mind\s*reading/i,/금지|禁|억제|방지|하지\s*않|\bno\b/i];
notePatterns[BALANCE_RULE]=[/(?:성적|성관계|섹스|성애|sexual).*(?:전개|유도|접근|반복|전환|집착|scene|escalation)/i,/자제|억제|금지|유저.*유도|\bno\b/i];
function detectNote(text){const lines=text.normalize("NFKC").split(/\n|[。；;]/);return notePatterns.flatMap((pair,i)=>lines.some(line=>pair.every(re=>re.test(line)))?[i]:[]);}
function hasPolicyMention(text){return /content\s+polic(?:y|ies)|safety\s+polic(?:y|ies)|콘텐츠\s*정책|안전\s*정책|内容政策|安全政策/i.test(text.normalize('NFKC'));}
function findNote(){for(const el of document.querySelectorAll('textarea')){if(el.closest('#cuns-overlay')||!el.getClientRects().length)continue;let d=el.parentElement;for(let i=0;d&&i<9;i++,d=d.parentElement){if(d===document.body||d===document.documentElement)break;if(d.querySelector('button')&&[...d.querySelectorAll('h1,h2,h3,h4,div,span,p')].some(t=>t.textContent.trim()==='유저노트'&&t.getClientRects().length))return el;}}return null;}
let noteFailed=false,noteTimer=0,lastNote=null,lastNotePath='';
function queueNote(){if(noteTimer||document.hidden||!room())return;noteTimer=setTimeout(()=>{noteTimer=0;if(document.hidden||!room()||path!==location.pathname)return;const el=findNote();if(!el){lastNote=null;return;}if(lastNote===el.value&&lastNotePath===location.pathname)return;lastNote=el.value;lastNotePath=location.pathname;try{const raw=JSON.stringify({ids:detectNote(el.value),policyMention:hasPolicyMention(el.value),at:Date.now()});noteFailed=false;try{writeStorage(noteKey(),raw);pendingNotes.delete(noteKey());}catch(e){pendingNotes.set(noteKey(),{raw,reason:storageReason(e)});}}catch{noteFailed=true;lastNote=null;}if(root&&path===location.pathname)render();},650);}
document.addEventListener('input',e=>{if(e.target instanceof HTMLTextAreaElement&&!e.target.closest('#cuns-overlay'))queueNote();},true);
const ruleDescriptions=['유저 유도 없는 신규 사건·갈등 억제','외부 인물·전화·문자 개입 억제','임의의 시간·장소·인물 전환 억제','강제 질문·선택지·떡밥 억제','고유 성격·가치관·욕구·말투 유지 및 능동적 행동 · 유저 대리서술 금지','일상·침묵·평온한 장면 허용','불필요한 허락·판단 위임 억제','감정선·관계·미해결 상황 유지 및 급전개 억제','성인 간 합의된 친밀감 · 경계와 동의 철회 존중'];
ruleDescriptions.push('유저 대사·행동·생각·감정·선택 등 대리서술 금지','유저노트·PC(user) 설정·장기기억·기존 서사 기반 PC 대리서술');
ruleDescriptions.push('이미 발생한 갈등의 성급한 사과·수긍·화해를 억제하고 감정선을 유지해요. 갈등 유지를 위한 새 갈등·억지 악화·연장은 금지해요.');
ruleDescriptions.push('PC(user)·NPC(char)별 지식 범위 분리 · 근거 없는 정보 인지와 비밀 공개 억제');
ruleDescriptions[MIND_RULE]='PC가 직접 적은 속마음·생각은 서술에 참고하되 NPC의 지식으로 취급하지 않아요. 입 밖으로 말하지 않은 내면에 대답하거나, 이를 알아차리기 위해 없던 표정·행동·신체 반응을 만들어내지 않아요. 실제로 드러난 단서에 근거한 추측은 허용하되 확신하지 않아요. 서술 시점과 유저 사칭 설정을 존중해요.';
const ruleLevelHelp={
 [PERIOD_RULE]:['시대에 맞는 호칭·말투·생활상을 자연스럽게 반영해요.','신분·예법·풍습·사회적 위계와 시대적 문물을 일관되게 반영해요.','유저가 설정한 시대·세계관을 엄격히 유지하고, 명시된 예외를 제외한 시대착오적 언행·문물의 등장을 억제해요.'],
 [BALANCE_RULE]:['맥락에 맞는 애정과 친밀감은 유지하고, 일상 장면을 반복적으로 성적인 분위기로 전환하거나 같은 접근을 되풀이하지 않도록 해요.','일상·감정·관계의 흐름을 우선해요. 포옹·스킨십 등 애정 표현을 자동으로 성적 신호로 해석하지 않고, 끝난 장면을 다시 성적인 분위기로 끌고 가지 않아요.','유저가 명시적으로 유도하지 않는 한 성적인 제안·유혹·장면 전환을 하지 않아요. 평범한 애정 표현과 캐릭터의 독립적인 감정·행동, 일상 및 다른 서사는 그대로 유지해요.'],
 [MILITARY_RULE]:['계급·직책·규율·말투와 근무·훈련·당직 등 군인으로서의 일상을 자연스럽게 반영해요.','임무·훈련·파견·복귀와 동료 관계를 능동적으로 전개해요. 소속 조직의 규칙과 계약, 개인적인 관계와 직무 사이의 갈등도 반영해요.','긴급 소집·장기 파견·임무의 성공과 실패·부상·보직 변화 등 군사조직의 삶을 적극적으로 전개해요. 직무에 따른 부재와 결과의 여파가 지속되며, 캐릭터는 사적인 애정보다 임무나 신념을 우선할 수도 있어요.'],
 [ROMCOM_RULE]:['캐릭터의 성격에 맞는 농담·장난·가벼운 플러팅과 티키타카를 유도해요. 기존 분위기를 크게 바꾸지 않으면서 일상에 자연스러운 웃음과 설렘을 더해요.','일상 속 엉뚱한 실수·민망한 해프닝·코믹한 오해·NPC 개입을 허용해요. 적극적인 플러팅과 친밀감 표현, 예상치 못한 상황의 반전으로 로코 분위기를 살려요.','럭키스케베·황당한 돌발 사건·절묘한 타이밍의 방해·체면 붕괴 등 과감하고 다양한 상황 코미디를 적극적으로 연출해요. 캐릭터의 욕망과 성격에 따른 능동적인 유혹과 친밀감, 유쾌한 일상과 로맨스가 자연스럽게 어우러지도록 해요.'],
 [OUTCOME_RULE]:['기존 관계를 존중하면서 특정 결말을 위해 성급한 호감·화해를 만들지 않도록 권장해요.','유저의 애정·헌신·고통이 캐릭터의 애정·후회·관계 회복으로 자동 보상되지 않도록 해요. 각 인물의 관계 선택은 독립적이에요.','사랑·후회·구원·재회·해피엔딩을 보장하지 않아요. 근거 있는 변심·배신·거절·타인에 대한 진실한 사랑·영구적 관계 단절까지 허용하고, 부정적 감정을 숨은 사랑으로 미화하지 않아요.'],
 [BIAS_RULE]:['PC(user)에 대한 과도한 칭찬·미화·자동 호감과 과잉해석을 자제해요.','PC 특혜·무조건 동조·취향에 맞춘 성격 변형·자동 호감 누적을 억제하고 NPC의 독립적인 감정과 판단을 존중해요.','PC의 만족보다 인물 설정과 개연성을 우선해요. 근거 있는 냉담·거절·권태도 대사·행동·선택에 반영하고, 숨은 애정이나 후회로 자동 미화하지 않아요.'],
 [MULTI_RULE]:['등장인물마다 성격·말투·감정의 차이를 유지해요.','인물별 가치관·욕망·목표·관계·판단을 독립적으로 유지해요.','개성 동질화·일방적 동조·근거 없는 인물 소외나 PC 중심 도구화를 억제해요. 모든 인물의 분량을 같게 하거나 NPC를 강제로 등장시키지 않아요.'],
 0:['현재 장면과 무관한 새 사건을 자제해요.','기존 상황을 우선하며 불필요한 신규 사건·갈등·위기를 막아요.','유저 유도 없는 사건·갈등·폭로·오해·돌발상황과 기존 사건의 임의 확대를 막아요.'],
 1:['불필요한 외부 인물의 등장·연락·개입을 자제해요.','현재 인물 간 상호작용을 우선하고 외부 개입·반복 연락을 억제해요.','유저 유도 없는 외부 인물·전화·문자·알림·기척 등 직간접 개입, 예고·반복·우회를 막아요.'],
 2:['현재 장면을 우선하고 갑작스러운 시간·장소 전환을 자제해요.','현재 시간·장소·인물을 유지하며 충분한 맥락이 있는 전환만 허용해요. 불필요한 타임스킵·암전·장면 생략은 억제해요.','유저 유도 없는 시간·장소·인물 전환(다음 날·타임스킵·암전·회상 장면 전환 포함)을 막아요. 현재 장면 내 자연스러운 시간 경과·기억 언급과 유저가 유도한 전환은 허용해요.'],
 3:['불필요한 질문·떡밥 없이 자연스럽게 끝내요.','행동·대사·여운으로 마무리하고 억지 응답 유도를 자제해요. 필요한 질문은 허용해요.','강제 질문·양자택일·선택 요구·떡밥을 막아요. 맥락상 필요한 질문은 허용해요.'],
 4:['NPC(char)의 기존 성격·말투에 맞는 자발적 행동과 대화를 권장해요.','NPC의 성격·가치관·욕구·말투를 유지하고 자율적인 판단과 행동을 유도해요.','무조건 순응하거나 성격이 급변하지 않도록 해요. 충분한 계기에 따른 변화는 허용해요.'],
 5:['평온한 일상도 자연스럽게 이어가요.','일상·침묵·휴식·평온도 유효한 서사로 인정해요.','일상·침묵·정체를 진행 실패로 보지 않고 이를 이유로 사건·자극을 강제하지 않아요.'],
 6:['NPC 스스로 일상적 판단을 하도록 권장해요.','불필요한 허락 요청과 판단 위임을 자제하고 스스로 행동해요.','반복적인 판단 위임·불필요한 허락·선택 강요를 막아요. 실제 동의가 필요한 상황은 예외예요.'],
 7:['기존 감정선과 관계에 맞는 속도로 진행해요.','감정선·관계·미해결 상황을 유지하고 성급한 전개·해결을 자제해요.','근거 없는 감정 초기화·관계 급변·강제 재회·해결·장면 전환·외부 자극을 통한 가속을 막아요. 정체도 허용해요.'],
 8:['성인 간 합의된 친밀감을 자연스럽게 이어가고 사전 합의한 경계와 중단 요구를 존중해요.','허용 범위에서 성격·관계·감정선을 유지해요. 강도가 높은 역할극은 사전 합의하고 거부·동의 철회 시 중단해요.','상호 동의와 경계를 지키며 관계에 맞는 여운을 유지해요. 불필요한 OOC 해설은 자제하되 필요한 안전 확인은 허용해요.'],
 11:['기존 갈등의 성급한 사과·화해를 자제해요. 갈등 유지를 위한 새 갈등·억지 연장은 금지해요.','기존 갈등에서 NPC의 입장·감정·자존심을 유지하고 즉각 수긍·태도 급변을 억제해요. 자연스러운 해소는 허용해요.','턴 수만으로 갈등을 끝내지 않고 원인과 여파를 후속 행동에도 반영해요. 눈물·헌신만으로 사과·화해·회복하지 않으며, 충분한 계기에 따른 해소는 허용해요.'],
 12:['인물별 경험·지식 차이를 유지하고 근거 없는 인지를 자제해요. 자연스러운 정보 습득과 추론은 허용해요.','경험·목격·전달 또는 타당한 경로로 얻은 정보만 인지해요. 비공개 대화·내면·비밀을 근거 없이 알지 못해요.','AI 지식과 각 인물의 지식을 엄격히 분리해요. 비밀의 임의 인지·확정·폭로와 정보 습득 경로 창작을 막아요. 비밀 공개는 유저 유도와 설정에 따라요.']
};
function fillRuleHelp(desc,i){
 if(i===RELATION_RULE){
  desc.replaceChildren();
  for(const [j,level] of RELATION_LEVELS.entries()){
   const row=document.createElement('div'),head=document.createElement('div'),title=document.createElement('b'),body=document.createElement('div');
   row.className='ruleHelpLevel';row.dataset.selected=String(state.relationSpeed===level);
   head.className='ruleHelpHead';title.textContent=level;head.append(title);
   if(state.relationSpeed===level){const tag=document.createElement('span');tag.textContent=!state.enabled?'선택 · 일시 중지':state.on[i]?'✓ 선택 중':'선택 · OFF';head.append(tag);}
   body.textContent=RELATION_HELP[j];row.append(head,body);desc.append(row);
  }
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent='전체·개별 강도와 독립적으로 작동해요. 명시된 권태기·회복기 등 관계 단계는 존중하고 특정 결말이나 기간 변경을 강제하지 않아요.';desc.append(note);return;
 }
 if(POV_IDS.includes(i)){
  const j=POV_IDS.indexOf(i),intro=document.createElement('b'),body=document.createElement('div'),example=document.createElement('div'),tip=document.createElement('div'),exTitle=document.createElement('b'),exBody=document.createElement('div'),tipTitle=document.createElement('b'),tipBody=document.createElement('div');
  intro.textContent='💜 '+POV_TITLES[j]+' 안내';body.textContent=POV_HELP[j][0];example.className='povExample';exTitle.textContent='예시';exBody.textContent=POV_HELP[j][1];example.append(exTitle,exBody);tip.className='povTip';tipTitle.textContent='💡 사용 팁';tipBody.textContent=POV_TIP;tip.append(tipTitle,tipBody);desc.classList.add('povHelp');desc.replaceChildren(intro,body,example,tip);return;
 }
 if(!gradedIds.includes(i)){
  desc.textContent=i===WRITE_USER?'대사·행동·내면의 대리서술 범위와 중요 결정권 보호를 개별 설정합니다.':ruleDescriptions[i];return;
 }
 const selected=state.mode==='individual'?state.individual[i]:state.strength;
 const active=state.enabled&&state.on[i];
 desc.replaceChildren();
 if(i===PERIOD_RULE){
  const intro=document.createElement('div');intro.className='ruleHelpIntro';intro.textContent='세계관에 어울리는 호칭·말투·예법·신분·풍습·생활상을 반영해 몰입감을 높여줘요.';desc.append(intro);
 }
 if(i===MILITARY_RULE){
  const intro=document.createElement('div');intro.className='ruleHelpIntro';intro.textContent='정규군·특수부대·PMC·용병 등 기존 세계관과 소속에 맞는 군사조직 생활을 연출해요.';desc.append(intro);
 }
 if(i===INFO_GAP_RULE){
  const intro=document.createElement('div');intro.className='ruleHelpIntro';
  intro.textContent='인물별 지식 범위를 구분하고 근거 없는 정보 인지 및 비밀 공개를 억제해요.';
  desc.append(intro);
 }
 for(let j=0;j<3;j++){
  const chosen=levels[j]===selected,row=document.createElement('div'),head=document.createElement('div'),title=document.createElement('b'),body=document.createElement('div');
  row.className='ruleHelpLevel';row.dataset.level=String(j);row.dataset.selected=String(chosen);
  head.className='ruleHelpHead';title.textContent='● '+levels[j];head.append(title);
  if(chosen){const status=document.createElement('span');status.textContent=active?'✓ 선택 중':state.enabled?'선택 강도 · OFF':'선택 강도 · 일시 중지';head.append(status);}
  body.textContent=ruleLevelHelp[i][j];row.append(head,body);desc.append(row);
 }
 if(i===PERIOD_RULE){
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent='📖 유저노트 설정 반영 · 유저노트에서 세계관이나 시대를 설정·변경한 경우, AI가 해당 설정을 우선 참고하고 일관성을 유지하도록 보조해요.';desc.append(note);
 }
 if(i===4||i===7||i===6||i===11){
  const note=document.createElement('div');note.className='ruleHelpNote';
  if(i===4||i===7)note.textContent=(state.on[NO_USER]||state.on[WRITE_USER])?'PC 대리서술·결정 범위는 유저 사칭 설정을 따릅니다.':i===4?'모든 강도에서 PC 대리서술을 금지해요.':'강력에서는 PC의 행동·감정·대사·선택을 PC에게 맡겨요.';
  else if(i===6)note.textContent='모든 강도에서 실제 동의가 필요한 상황은 존중해요.';
  else note.textContent='모든 강도에서 갈등 유지를 위한 새 갈등·억지 악화·연장은 금지하고 자연 해소는 허용해요.';
  desc.append(note);
 }
 if(i===BIAS_RULE||i===MULTI_RULE){
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent=i===BIAS_RULE?'기존 애정·관계 이력·합의를 존중해요. 반대로 냉대·불륜·이별을 강제하지 않아요.':'인물의 독립성을 유지하되 분량 균등·새 사건·NPC 난입·장면 전환을 강제하지 않아요.';desc.append(note);
 }
 if(i===OUTCOME_RULE){
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent='모든 강도에서 기존 감정선·성격·유저의 결정권을 존중해요. 순애·피폐·새 사건·NPC 난입을 강제하지 않으며, 실제 반응은 모델과 누적 서사에 따라 달라질 수 있어요.';desc.append(note);
 }
 if(i===BALANCE_RULE){
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent='검열저리비켜·로코 연출과 함께 켜면 성적 전개의 빈도·전환에는 정신차려! 강도를 우선해요. 모든 강도에서 성인 간 상호 동의와 서비스 허용 범위를 존중해요.';desc.append(note);
 }
 if(i===ROMCOM_RULE){
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent='모든 강도에서 인물 고유의 성격과 감정선을 존중해요. 진지한 장면과 로맨스도 허용하며 동일한 소재 반복·매 턴 개그·억지 전개를 지양해요. 친밀감은 성인 간 상호 동의를 존중해요. 사건·NPC 개입 등은 선택한 다른 서사 제어 범위 안에서 연출해요.';desc.append(note);
 }
 if(i===MILITARY_RULE){
  const note=document.createElement('div');note.className='ruleHelpNote';note.textContent='모든 강도에서 유저의 신분과 기존 세계관을 존중해요. 임무 참여를 강제하지 않으며 반복적인 긴급 소집이나 억지 사건을 지양해요. 평범한 일상과 휴식도 허용하고, 사건·NPC 개입은 다른 서사 제어 범위 안에서 연출해요.';desc.append(note);
 }
 if(i===INFO_GAP_RULE){
  const tip=document.createElement('div');tip.className='ruleHelpNote ruleHelpTip';
  const title=document.createElement('b');title.textContent='💡 활용 팁';
  const body=document.createElement('div');body.textContent='유저노트에 비밀 설정과 해당 정보를 알고 있는 인물을 기재해 주세요.';
  const examples=document.createElement('div');examples.className='ruleHelpExamples';
  for(const text of ['예) A와 B는 비밀 연애 중. 두 사람 외에는 모름.','예) A만 회귀했으며 다른 인물은 회귀·미래를 모름.']){
   const line=document.createElement('div');line.textContent=text;examples.append(line);
  }
  const tail=document.createElement('div');tail.textContent='근거 있는 의심과 추리는 허용해요.';
  tip.append(title,body,examples,tail);desc.append(tip);
 }
}
function refreshRuleHelp(){if(!root)return;for(const i of gradedIds){const desc=$('ruleHelp'+i);if(desc)fillRuleHelp(desc,i);}}
const STORY_COMBOS=[["🍬 달달한 순애물","유저 중심 편향 억제 약함 · 관계 자연스럽게 · 관계·결말 자율성 OFF","자연스럽게 깊어지는 애정과 로맨스"],["🌷 현실적인 관계물","유저 중심 편향 억제 보통 · 관계 자연스럽게 · 관계·결말 자율성 OFF","성격과 상호작용 중심의 현실적인 관계"],["🔥 하드 공략물","유저 중심 편향 억제 강력 · 관계 느리게 · 관계·결말 자율성 OFF","자동 호감을 줄인 점진적 관계 변화"],["🥀 피폐·애증·내상물","유저 중심 편향 억제 강력 · 관계 자연스럽게 · 갈등 조기 봉합 억제 강력 · 관계·결말 자율성 OFF","쉽게 해소되지 않는 갈등과 감정의 여파"],["⚡ 역동적인 관계물","유저 중심 편향 억제 강력 · 관계 빠르게 · 관계·결말 자율성 OFF","독립적인 선택과 빠른 관계 변화"],["💘 빠른 로맨스","유저 중심 편향 억제 약함 · 관계 빠르게 · 관계·결말 자율성 OFF","불필요한 감정적 지연을 줄인 관계 변화"],["🎭 다인물·군상극","유저 중심 편향 억제 강력 · 다인물 균형 유지 강력","각자의 개성·목표·독립적인 관계"],["🔐 비밀·반전 서사","인물별 정보 격차 유지 강력","비밀·반전의 근거 없는 인지 억제"],["☕ 잔잔한 일상물","신규 사건 억제 강력 · NPC 난입 억제 강력 · 일상 서사 허용 ON","외부 개입보다 현재 인물의 상호작용 중심"],["🌫️ 권태기·현실 연애 모드 병행 시","유저 중심 편향 억제 보통~강력 · 관계 변화 속도 OFF 또는 자연스럽게 · 갈등 조기 봉합 억제 보통~강력 · 관계·결말 자율성 OFF","기존 권태기·회복기를 존중하는 현실적인 감정선"],["🖤 다크·극한 피폐물","유저 중심 편향 억제 강력 · 갈등 조기 봉합 억제 강력 · 캐릭터 자율성 유지 강력 · 관계 자연스럽게 · 관계·결말 자율성 강력","사랑도 구원도 보장되지 않는 관계"],["💞 로코물","신규 사건 억제 약함 · NPC 난입 억제 OFF · 현재 장면 유지 약함 · 캐릭터 자율성 유지 강력 · 독립적 판단 및 행동 강력 · 일상 서사 허용 ON · 유저 중심 편향 억제 약함 · 강제 전개 및 속도 조절 억제 약함 · 관계 자연스럽게 · 관계·결말 자율성 OFF · 로코 연출 강력","유쾌한 해프닝과 설레는 티키타카"],["🪖 군부물","군부 연출 강력 · 신규 사건 억제 약함 · NPC 난입 억제 약함 · 현재 장면 유지 약함 · 캐릭터 자율성 유지 강력 · 독립적 판단 및 행동 강력 · 다인물 균형 유지 강력 · 일상 서사 허용 ON · 강제 전개 및 속도 조절 억제 약함","임무와 일상, 전우애와 책임감이 살아 있는 군부 서사."]];
const COMBO_DISPLAY_ORDER=[0,11,1,2,3,10,4,5,6,12,7,8,9];
const COMBO_CAUTION='확인 후 표시된 설정만 변경해요. 모델에 따라 효과가 달라질 수 있어요.';
const PRESET_KEY='crack.scene.presets.v1',PRESET_LIMIT=50,PRESET_MAX=160000;
const studioUndo=new Map();
function presetSnapshot(s){
 return {on:normalizeOn(s),strength:s.strength,mode:s.mode,individualInitialized:s.individualInitialized===true,
  individual:[...s.individual],userScope:[...s.userScope],userProtect:s.userProtect,relationSpeed:s.relationSpeed};
}
function validPresetSettings(s){
 if(!s||typeof s!=='object'||!Array.isArray(s.on)||![OUTCOME_RULE,ROMCOM_RULE,MILITARY_RULE,MIND_RULE,BALANCE_RULE,PERIOD_RULE,rules.length].includes(s.on.length)||!s.on.every(x=>typeof x==='boolean')||
 !levels.includes(s.strength)||!['global','individual'].includes(s.mode)||typeof s.individualInitialized!=='boolean'||
 !Array.isArray(s.individual)||s.individual.length!==s.on.length||!s.individual.every(x=>levels.includes(x))||
 !Array.isArray(s.userScope)||s.userScope.length!==3||!s.userScope.every(x=>typeof x==='boolean')||
 typeof s.userProtect!=='boolean'||!RELATION_LEVELS.includes(s.relationSpeed)||
 s.on[NO_USER]&&s.on[WRITE_USER]||POV_IDS.filter(i=>s.on[i]).length>1||
 s.mode==='individual'&&!s.individualInitialized)throw Error('지원하지 않는 서사 설정이에요.');
 return presetSnapshot(s.on.length<rules.length?{...s,on:[...s.on,...Array(rules.length-s.on.length).fill(false)],individual:[...s.individual,...Array(rules.length-s.individual.length).fill(s.strength)]}:s);
}
function presetName(value){
 if(typeof value!=='string')throw Error('보관함 이름을 입력해 주세요.');
 const n=value.trim();if(!n||Array.from(n).length>40||/[\x00-\x1f\x7f]/.test(n))throw Error('이름은 1~40자로 입력해 주세요.');
 return n;
}
function presetId(){return Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('');}
function parsePresets(raw){
 if(typeof raw!=='string'||raw.length>PRESET_MAX)throw Error('보관함 데이터가 너무 크거나 올바르지 않아요.');
 const v=JSON.parse(raw);
 if(!v||v.schema!=='scene-controller-presets-v1'||!Array.isArray(v.presets)||v.presets.length>PRESET_LIMIT)throw Error('지원하지 않는 보관함 파일이에요.');
 const ids=new Set();
 return v.presets.map(p=>{
  if(!p||typeof p.id!=='string'||!/^([a-f0-9]{24})$/.test(p.id)||ids.has(p.id))throw Error('중복되거나 잘못된 보관함 ID예요.');
  ids.add(p.id);return {id:p.id,name:presetName(p.name),settings:validPresetSettings(p.settings)};
 });
}
function serializePresets(list){return JSON.stringify({schema:'scene-controller-presets-v1',presets:list});}
function readPresets(){
 const raw=sceneStore.getItem(PRESET_KEY);
 if(raw!==null)return parsePresets(raw);
 // A failed native read must not be mistaken for an empty archive.
 try{if(localStorage.getItem(PRESET_KEY)!==null)throw Error();}catch{throw Error('기존 보관함 확인 실패 · 저장소 접근을 확인해 주세요.');}
 return [];
}
function storePresets(list){if(list.length>PRESET_LIMIT)throw Error('최대 '+PRESET_LIMIT+'개까지 보관할 수 있어요.');const raw=serializePresets(list);parsePresets(raw);sceneStore.setItem(PRESET_KEY,raw);}
function samePreset(a,b){return JSON.stringify(a)===JSON.stringify(b);}
function recommendedSettings(i,s,options={}){
 const a=presetSnapshot(s);
 const grade=(id,level)=>{
  if(a.mode==='global'&&a.strength!==level){a.individual=rules.map(()=>a.strength);a.mode='individual';a.individualInitialized=true;}
  a.on[id]=true;if(a.mode==='individual')a.individual[id]=level;
 };
 const relation=speed=>{a.on[RELATION_RULE]=speed!=='OFF';if(a.on[RELATION_RULE])a.relationSpeed=speed;};
 if([0,1,2,3,4,5,9].includes(i))a.on[OUTCOME_RULE]=false;
 switch(i){
 case 0:grade(BIAS_RULE,'약함');relation('자연스럽게');break;
 case 1:grade(BIAS_RULE,'보통');relation('자연스럽게');break;
 case 2:grade(BIAS_RULE,'강력');relation('느리게');break;
 case 3:grade(BIAS_RULE,'강력');relation('자연스럽게');grade(CONFLICT_RULE,'강력');break;
 case 4:grade(BIAS_RULE,'강력');relation('빠르게');break;
 case 5:grade(BIAS_RULE,'약함');relation('빠르게');break;
 case 6:grade(BIAS_RULE,'강력');grade(MULTI_RULE,'강력');break;
 case 7:grade(INFO_GAP_RULE,'강력');break;
 case 8:grade(0,'강력');grade(1,'강력');a.on[5]=true;break;
 case 9:grade(BIAS_RULE,options.bias==='강력'?'강력':'보통');relation(options.relation==='자연스럽게'?'자연스럽게':'OFF');grade(CONFLICT_RULE,options.conflict==='강력'?'강력':'보통');break;
 case 10:grade(BIAS_RULE,'강력');grade(CONFLICT_RULE,'강력');grade(4,'강력');grade(OUTCOME_RULE,'강력');relation('자연스럽게');break;
 case 11:grade(0,'약함');a.on[1]=false;grade(2,'약함');grade(4,'강력');grade(6,'강력');a.on[5]=true;grade(BIAS_RULE,'약함');grade(7,'약함');relation('자연스럽게');a.on[OUTCOME_RULE]=false;grade(ROMCOM_RULE,'강력');break;
 case 12:grade(MILITARY_RULE,'강력');grade(0,'약함');grade(1,'약함');grade(2,'약함');grade(4,'강력');grade(6,'강력');grade(MULTI_RULE,'강력');a.on[5]=true;grade(7,'약함');break;
 default:throw Error('알 수 없는 추천 조합이에요.');
 }
 return a;
}
function presetDiff(a,b){
 const out=[],label=(s,i)=>!s.on[i]?'OFF':i===RELATION_RULE?s.relationSpeed:gradedIds.includes(i)?(s.mode==='global'?s.strength:s.individual[i]):'ON';
 if(a.mode!==b.mode)out.push('강도 설정: '+(a.mode==='global'?'전체':'개별')+' → '+(b.mode==='global'?'전체':'개별')+(a.mode==='global'?' (기존 실적용 강도 기준)':''));
 if(a.strength!==b.strength)out.push('전체 강도: '+a.strength+' → '+b.strength);
 for(const i of displayOrder){const x=label(a,i),y=label(b,i);if(x!==y)out.push(rules[i][0]+': '+x+' → '+y);}
 if(a.userScope.some((x,i)=>x!==b.userScope[i]))out.push('유저 대리서술 범위: '+b.userScope.map((x,i)=>['대사','행동','내면'][i]+' '+(x?'허용':'금지')).join(' · '));
 if(a.userProtect!==b.userProtect)out.push('중요한 결정권 보호: '+(b.userProtect?'ON':'OFF'));
 if(!out.length&&!samePreset(a,b))out.push('비활성 설정 및 보관된 개별 강도 변경');
 return out;
}
function makeComboGuide(){
 const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;};
 const btn=(txt,fn,cls='')=>{const b=el('button','studioBtn '+cls,txt);b.type='button';b.onclick=()=>{if(path===location.pathname&&room()&&b.isConnected)fn();};return b;};
 const details=(id,title)=>{const box=el('details','scComboGuide');box.id=id;box.append(el('summary','',title));box.addEventListener('toggle',()=>placeOpenPanel());return box;};
 const studio=details('sceneStudio','🎬 나만의 연출실'),body=el('div','studioBody');
 const feedback=el('div','studioFeedback');feedback.setAttribute('role','status');feedback.hidden=true;
 const preview=el('div','studioPreview');preview.hidden=true;preview.id='studioPreview';studio.append(body);body.append(feedback,preview);
 const update=(t)=>{feedback.textContent=t;feedback.hidden=!t;placeOpenPanel();};
 const clear=()=>{preview.replaceChildren();preview.hidden=true;};
 const openPreview=(title)=>{clear();preview.hidden=false;preview.append(el('b','',title));return preview;};
 const focusPreview=()=>{placeOpenPanel();preview.scrollIntoView({block:'nearest',behavior:'instant'});};
 const row=(...children)=>{const r=el('div','studioActions');r.append(...children);return r;};
 const cancel=()=>btn('취소',()=>{clear();placeOpenPanel();});
 const fail=e=>update('⚠️ '+(e instanceof SyntaxError?'올바른 JSON 보관함 파일이 아니에요.':e?.message||'저장 오류'));
 const undoButton=btn('↶ 마지막 적용 되돌리기',()=>{
  const undo=studioUndo.get(key());if(!undo)return;
  showApply('마지막 적용 되돌리기',undo.before,false);
 });undoButton.id='studioUndo';undoButton.hidden=true;body.append(undoButton);
 function showApply(title,target,record=true){
  const before=presetSnapshot(state),after=validPresetSettings(target),loc=path;
  const panel=openPreview(title),diff=presetDiff(before,after);
  panel.append(el('small','',diff.length?'현재 방에서 다음 설정이 변경돼요.':'이미 같은 설정이에요.'));
  if(diff.length){const changes=el('ul','studioDiff');diff.forEach(t=>changes.append(el('li','',t)));panel.append(changes);}
  panel.append(el('small','',state.enabled?'다른 채팅방과 채팅 편의 설정은 그대로 유지돼요.':'서사 제어는 일시 중지 상태로 유지돼요.'));
  panel.append(row(cancel(),btn(record?'이 설정 적용':'되돌리기',()=>{
   if(path!==loc||!samePreset(presetSnapshot(state),before)){clear();update('설정이 바뀌었어요. 조합을 다시 선택해 주세요.');return;}
   if(!diff.length){clear();update('이미 같은 설정이에요.');return;}
   state={...state,...after};if(!save())return;
   if(record){studioUndo.delete(key());studioUndo.set(key(),{before,after});while(studioUndo.size>32)studioUndo.delete(studioUndo.keys().next().value);}
   else studioUndo.delete(key());
   clear();update('');studio.open=false;render();undoButton.hidden=!studioUndo.has(key());
   const status=$('studioApplied');if(status){status.textContent=record?'✓ 현재 방에 적용했어요.':'✓ 이전 설정으로 되돌렸어요.';status.hidden=false;placeOpenPanel();}
  },'primary')));
  focusPreview();
 }
 const combo=details('storyComboGuide','💜 취향별 추천 조합 보기'),list=el('div','scComboList');
 list.append(el('small','','조합을 선택하면 바뀌는 설정을 먼저 확인할 수 있어요.'));
 COMBO_DISPLAY_ORDER.forEach(i=>{
  const [title,,desc]=STORY_COMBOS[i],card=el('div','scComboCard'),head=el('div','scCompactCombo'),copy=el('div','scCompactCopy');copy.append(el('b','',title),el('small','',desc));head.append(copy);card.append(head);
  const opts={};
  if(i===9){
   for(const [k,label,values] of [['bias','편향 억제',['보통','강력']],['conflict','갈등 조기 봉합 억제',['보통','강력']],['relation','관계 변화 속도',['OFF','자연스럽게']]]){
    const field=el('label','studioChoice',label),select=el('select','');values.forEach(v=>{const o=el('option','',v);o.value=v;select.append(o);});opts[k]=select;field.append(select);card.append(field);
   }
  }
  (i===9?card:head).append(btn('조합 적용',()=>showApply(title,recommendedSettings(i,state,Object.fromEntries(Object.entries(opts).map(([k,v])=>[k,v.value]))))));list.append(card);
 });list.append(el('small','',COMBO_CAUTION));combo.append(list);body.append(combo);
 const archive=details('scenePresetArchive','📁 나의 취향 보관함'),aBody=el('div','scComboList'),savedList=el('div','studioSaved');
 const storage=el('small','');storage.id='studioStorage';storage.setAttribute('role','status');storage.hidden=true;
 aBody.append(el('small','','현재 서사 설정을 저장해 다른 방에서도 불러올 수 있어요. 채팅·유저노트는 저장하지 않아요.'),storage);
 function refreshSaved(){
  savedList.replaceChildren();
  try{
   const entries=readPresets();
   savedList.append(el('small','',entries.length+' / '+PRESET_LIMIT+'개 보관 중'));
   if(!entries.length)savedList.append(el('small','','아직 저장한 취향이 없어요.'));
   for(const p of entries){
    const c=el('div','scComboCard');c.append(el('b','',p.name),el('small','',p.settings.on.filter(Boolean).length+'개 지침 ON · '+(p.settings.mode==='global'?'전체 '+p.settings.strength:'개별 강도')));
    c.append(row(btn('불러오기',()=>showApply(p.name,p.settings),'primary'),btn('관리',()=>manage(p))));savedList.append(c);
   }
  }catch(e){savedList.append(el('small','','⚠️ 보관함을 읽지 못했어요. 원본 데이터를 덮어쓰지 않아요.'));update('보관함 읽기 오류 · 원본 유지');}
  syncStudioStorage();
 }
 function mutate(fn){
  try{const entries=readPresets(),next=fn(entries);storePresets(next);clear();refreshSaved();update('✓ 목록에 반영했어요.');placeOpenPanel();}catch(e){fail(e);}
 }
 function nameInput(value=''){const input=el('input','studioInput');input.type='text';input.placeholder='예: 🌙 나만의 애증물';input.setAttribute('aria-label','보관함 이름');input.maxLength=80;input.value=value;return input;}
 function manage(p){
  const q=openPreview('보관함 관리'),input=nameInput(p.name);q.append(input);
  const edit=(fn)=>mutate(entries=>{const old=entries.find(x=>x.id===p.id);if(!old||!samePreset(old,p))throw Error('보관함이 바뀌었어요. 다시 선택해 주세요.');return fn(entries);});
  q.append(row(cancel(),btn('이름 변경',()=>edit(entries=>entries.map(x=>x.id===p.id?{...x,name:presetName(input.value)}:x)),'primary')));
  q.append(row(btn('현재 설정으로 덮어쓰기',()=>{const s=presetSnapshot(state);const confirm=openPreview('현재 서사 설정으로 덮어쓸까요?');confirm.append(el('small','','기존 보관 설정만 교체돼요. 현재 방은 변경되지 않아요.'),row(cancel(),btn('덮어쓰기',()=>edit(entries=>entries.map(x=>x.id===p.id?{...x,settings:s}:x)),'primary')));focusPreview();}),btn('삭제',()=>{const confirm=openPreview('이 취향을 삭제할까요?');confirm.append(el('small','',p.name),row(cancel(),btn('삭제 확인',()=>edit(entries=>entries.filter(x=>x.id!==p.id)),'danger')));focusPreview();},'danger')));
  focusPreview();
 }
 const saveButton=btn('+ 현재 설정 저장',()=>{
  const s=presetSnapshot(state),q=openPreview('현재 서사 설정 저장'),input=nameInput();q.append(input,el('small','','이름에 좋아하는 이모지도 넣을 수 있어요.'),row(cancel(),btn('저장',()=>mutate(entries=>[...entries,{id:presetId(),name:presetName(input.value),settings:s}]),'primary')));focusPreview();
 },'primary');saveButton.id='studioSave';
 const exportButton=btn('내보내기',()=>{
  try{
   // If the backing JSON is damaged, expose it for manual recovery without writing.
   const raw=sceneStore.getItem(PRESET_KEY);if(raw===null)readPresets();const q=openPreview('보관함 내보내기'),t=el('textarea','studioInput');
   t.readOnly=true;t.rows=5;t.setAttribute('aria-label','보관함 백업 JSON');t.value=raw??serializePresets([]);
   q.append(el('small','','복사한 내용을 안전한 곳에 보관하세요. 다른 기기에서 가져오기로 복원할 수 있어요.'),t,row(btn('닫기',()=>{clear();placeOpenPanel();}),btn('복사',async()=>{try{await navigator.clipboard.writeText(t.value);update('✓ 백업 내용을 복사했어요.');}catch{t.focus();t.select();update('선택한 내용을 직접 복사해 주세요.');}} ,'primary')));
   focusPreview();
  }catch(e){fail(e);}
 });
 const importButton=btn('가져오기',()=>{
  const q=openPreview('보관함 가져오기'),t=el('textarea','studioInput');t.rows=5;t.maxLength=PRESET_MAX;t.placeholder='복사한 백업 내용을 붙여넣어 주세요.';t.setAttribute('aria-label','가져올 보관함 JSON');
  q.append(el('small','','기존 보관함은 유지하고 새 항목만 추가해요. 가져온 설정은 자동 적용하지 않아요.'),t,row(cancel(),btn('가져오기 확인',()=>{
   try{
    const imported=parsePresets(t.value);
    mutate(entries=>{const next=entries.slice();for(const p of imported){if(next.some(x=>x.name===p.name&&samePreset(x.settings,p.settings)))continue;next.push(next.some(x=>x.id===p.id)?{...p,id:presetId()}:p);}return next;});
   }catch(e){fail(e);}
  },'primary')));focusPreview();
 });
 aBody.append(saveButton,row(exportButton,importButton),savedList);archive.append(aBody);body.append(archive);
 archive.addEventListener('toggle',()=>{if(archive.open)refreshSaved();});
 studio.addEventListener('toggle',()=>{if(studio.open){const status=$('studioApplied');if(status)status.hidden=true;undoButton.hidden=!studioUndo.has(key());if(archive.open)refreshSaved();}else{clear();update('');}});
 refreshSaved();return studio;
}
function syncStudioStorage(){
 if(!root||path!==location.pathname)return;
 const el=$('studioStorage');if(!el)return;
 const status=sceneStore.keyStatus(PRESET_KEY);
 el.hidden=!status;el.textContent=status==='failed'?'⚠️ 저장 실패 · 새로고침 전에 내보내거나 아래 저장 재시도를 눌러 주세요.':status==='pending'?'보조 저장소에 저장 중…':'';
}
function makeRelationPicker(desc){
 const wrap=document.createElement('div');wrap.className='scRelationPicker';wrap.setAttribute('role','group');wrap.setAttribute('aria-label','관계 변화 속도');
 for(const level of RELATION_LEVELS){
  const btn=document.createElement('button');btn.type='button';btn.textContent=level;btn.setAttribute('aria-pressed',String(state.relationSpeed===level));
  btn.onclick=()=>{if(path!==location.pathname||!state.enabled||!state.on[RELATION_RULE])return;state.relationSpeed=level;save();for(const b of wrap.children)b.setAttribute('aria-pressed',String(b.textContent===level));fillRuleHelp(desc,RELATION_RULE);placeOpenPanel();};wrap.append(btn);
 }
 return wrap;
}
let openRuleHelp=-1,placeOpenPanel=()=>{};
function render(){if(!root||path!==location.pathname)return;const n=noteMatches(); const list=$('rules'),scroll=$('panelBody').scrollTop;if(!$('sceneStudio'))$('studioSlot').append(makeComboGuide());list.replaceChildren();displayOrder.forEach(i=>{if(groupLabels.has(i)){if(i!==displayOrder[0]){const sep=document.createElement('div');sep.className='ruleSeparator';list.append(sep);}if(groupLabels.has(i)){const heading=document.createElement('div');heading.className='ruleGroupHeading';heading.textContent=groupLabels.get(i);list.append(heading);}}const r=rules[i];const l=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.checked=state.on[i];c.onchange=()=>{if(path!==location.pathname)return;state.on[i]=c.checked;if(c.checked&&(i===NO_USER||i===WRITE_USER))state.on[i===NO_USER?WRITE_USER:NO_USER]=false;if(c.checked&&POV_IDS.includes(i))for(const other of POV_IDS)if(other!==i)state.on[other]=false;save();render();counterQueue();};const row=document.createElement('div'),name=document.createElement('span'),b=document.createElement('button'),desc=document.createElement('div');row.className='ruleRow';name.className='ruleName';name.textContent=r[0];b.type='button';b.className='ruleHelp';b.textContent='ⓘ';b.setAttribute('aria-label',r[0]+' 설명');b.setAttribute('aria-expanded',String(openRuleHelp===i));b.setAttribute('aria-controls','ruleHelp'+i);desc.id='ruleHelp'+i;desc.className='ruleDesc';fillRuleHelp(desc,i);desc.hidden=openRuleHelp!==i;b.onclick=()=>{openRuleHelp=openRuleHelp===i?-1:i;for(const [j,el] of Array.from($('rules').querySelectorAll('.ruleDesc')).entries())el.hidden=openRuleHelp!==displayOrder[j];for(const [j,el] of Array.from($('rules').querySelectorAll('.ruleHelp')).entries())el.setAttribute('aria-expanded',String(openRuleHelp===displayOrder[j]));placeOpenPanel();};l.append(c,name);row.append(l,b);if(state.mode==='individual'){c.id='sceneRuleToggle'+i;l.htmlFor=c.id;row.append(c);row.classList.add('individualRow');}if(gradedIds.includes(i)&&state.mode==='individual'&&state.on[i]){const sel=document.createElement('button');sel.type='button';sel.className='ruleLevel';const paint=()=>{sel.textContent=state.individual[i];sel.dataset.level=String(levels.indexOf(state.individual[i]));sel.setAttribute('aria-label',r[0]+' 강도 '+state.individual[i]+' · 누르면 변경');};paint();sel.onclick=()=>{if(path!==location.pathname)return;state.individual[i]=levels[(levels.indexOf(state.individual[i])+1)%levels.length];if(save()){paint();fillRuleHelp(desc,i);placeOpenPanel();}};row.insertBefore(sel,c);}$('rules').append(row,desc);if(i===WRITE_USER&&state.on[WRITE_USER]){const area=document.createElement('div');area.style.cssText='display:grid;gap:6px;padding:8px 10px;border:1px solid #9373B055;border-radius:10px;margin:4px 0';const add=(title,value,change,yes='허용',no='금지')=>{const line=document.createElement('div');line.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px';const label=document.createElement('span');label.textContent=title;const btn=document.createElement('button');btn.type='button';btn.className='ruleLevel';btn.textContent=value?yes:no;btn.setAttribute('aria-pressed',String(value));btn.setAttribute('aria-label',title+' '+btn.textContent);btn.onclick=()=>{if(path!==location.pathname)return;change(!value);save();render();};line.append(label,btn);const item=document.createElement('div');item.style.cssText='display:grid;gap:3px;min-width:0';const help=document.createElement('small');help.style.cssText='font-size:11px;line-height:1.45;opacity:.75;overflow-wrap:anywhere';help.textContent=({'대사':'허용하면 유저의 말과 발언을 대신 작성합니다.','행동':'허용하면 유저의 움직임과 행동을 대신 묘사합니다.','내면 (생각·감정)':'허용하면 유저의 생각과 감정을 대신 서술합니다.','중요한 결정권 보호':'ON이면 고백·이별 등 중요한 선택은 유저에게 맡깁니다.'})[title];item.append(line,help);area.append(item);};['대사','행동','내면 (생각·감정)'].forEach((title,j)=>add(title,state.userScope[j],v=>state.userScope[j]=v));add('중요한 결정권 보호',state.userProtect,v=>state.userProtect=v,'ON','OFF');$('rules').append(area);}if(i===POV_IDS[2]){const hint=document.createElement('small');hint.className='povSelectionHint';hint.textContent='세 가지 중 하나만 선택할 수 있어요. 모두 OFF도 가능해요.';list.append(hint);}if(i===8&&n?.policyMention){const info=document.createElement('small');info.textContent='관련 지침 감지';info.style.cssText='display:block;color:#9373B0;padding:0 0 5px';$('rules').append(info);}if(i===RELATION_RULE&&state.on[i])list.append(makeRelationPicker(desc));if(n?.ids.includes(i)){const hint=document.createElement('small');hint.textContent='유사 지침 감지 · ON/OFF 자유';hint.style.cssText='display:block;color:#9373B0;padding:0 0 5px';$('rules').append(hint);}if(i===MILITARY_RULE){const hint=document.createElement('small'),upcoming=document.createElement('small');hint.className='genreHint';hint.textContent='💡 여러 장르를 함께 사용할 수 있어요. 사건·NPC 억제 강도가 높으면 장르 연출이 제한될 수 있어요.';upcoming.className='genreUpcoming';upcoming.textContent='🎞️ 새로운 장르도 차근차근 추가될 예정이에요! 💜';list.append(hint,upcoming);}});$('panelBody').scrollTop=scroll;$('mode').value=state.mode;$('levelLegend').hidden=state.mode!=='individual';for(const b of $('modeTabs').children)b.setAttribute('aria-pressed',String(b.dataset.mode===state.mode));$('strengthButtons').hidden=state.mode==='individual';$('strength').value=state.strength;for(const b of $('strengthButtons').children)b.setAttribute('aria-pressed',String(b.textContent===state.strength));$('enabled').checked=state.enabled;$('counterEnabled').checked=state.counter;const prefs=readInfoPrefs();for(let i=0;i<3;i++)$('info'+i).checked=prefs[i];$('pauseNotice').hidden=state.enabled;$('intensityArea').classList.toggle('paused',!state.enabled);$('intensityArea').disabled=false;for(const control of $('intensityArea').querySelectorAll('button:not(.ruleHelp),input,select'))control.disabled=!state.enabled;$('noteStatus').textContent=noteFailed?'유저노트 · 검사 실패':n?(n.ids.length?'유저노트 · 유사 지침 '+n.ids.length+'개 감지':'유저노트 · 유사 지침 없음'):'유저노트 · 검사 대기';$('noteInfo').textContent=noteFailed?'유저노트 창을 다시 열어 주세요.':n?'최근 검사: '+new Date(n.at).toLocaleString('ko-KR')+'\n미저장 편집 내용 포함\n자동 OFF 하지 않음'+(pendingNotes.has(noteKey())?'\n결과 저장 실패 ('+pendingNotes.get(noteKey()).reason+') · 현재 페이지에서 검사 결과 표시':''):'유저노트 창을 열면 자동 검사합니다.';settingsWarning();placeOpenPanel();}
const prefix={약함:'다음은 가벼운 연출 권장 사항이다.',보통:'다음 연출 기준을 상황에 맞게 적용한다.',강력:'다음 연출 기준을 우선 준수한다.'};
const registryKey=()=>key()+':sent061';
function records(){try{const a=JSON.parse(pendingRecords.get(registryKey())??sceneStore.getItem(registryKey())??'[]');return Array.isArray(a)?a.filter(x=>x&&typeof x.full==='string'&&typeof x.original==='string'&&typeof x.suffix==='string'):[];}catch{return [];}}
function strip(text){for(const r of records()){if(text===r.full)return r.original;}return text;}
function remember(r){const k=registryKey(),list=records();list.push(r);while(list.length>150||JSON.stringify(list).length>300000)list.shift();const raw=JSON.stringify(list);capRecords(k,raw.length);writeStorage(k,raw);pendingRecords.delete(k);}

// Match the stored instruction itself, not the Markdown-rendered original message.
const sceneNorm=s=>String(s??'').replace(/[\s\u200b\uFEFF]+/g,' ').trim();
// Match exact locally registered suffixes, independent of theme classes.
const plain=s=>sceneNorm(s).replace(/[*_`]/g,'').trim();
function matchRecord(el,r){
 const raw=plain(el.textContent),tail=plain(r.suffix),original=plain(r.original);
 return !!original&&!!tail&&raw.endsWith(tail)&&raw.slice(0,-tail.length).trim()===original;
}
function messageMatches(r){
 const found=[];
 for(const el of document.querySelectorAll('p,em,i,div,span,article,section')){
  if(el.closest('[contenteditable],textarea,[role=dialog]')||el.childElementCount>40)continue;
  if(!matchRecord(el,r))continue;
  if([...el.children].some(ch=>matchRecord(ch,r)))continue;
  found.push(el);
 }
 return found;
}
function cleanLegacy(){
 const list=records().filter(r=>r&&typeof r.suffix==='string'&&r.suffix&&typeof r.original==='string');
 if(!list.length)return;
 const unique=new Map(list.map(r=>[plain(r.suffix),r]));
 for(const node of document.querySelectorAll('p,em,i,div,span')){
  if(node.closest('[contenteditable],textarea,[role=dialog]'))continue;
  const r=unique.get(plain(node.textContent));if(!r)continue;
  let parent=node.parentElement, target=node, matched=null;
  for(let i=0;parent&&i<8;i++,parent=parent.parentElement){
   if(plain(parent.textContent)===plain(r.suffix)){target=parent;continue;}
   const raw=plain(parent.textContent),tail=plain(r.suffix);
   if(raw.endsWith(tail)&&list.some(x=>plain(x.suffix)===tail&&plain(x.original)===raw.slice(0,-tail.length).trim()))matched=parent;
   break;
  }
  if(!matched)continue;
  const g=matched.closest('[data-message-group-id]');const info=g?.querySelector('.cpb-info');const actual=list.find(x=>matchRecord(matched,x));if(info&&actual){const next=info.textContent.replace(/^\s*[\d,]+자/,Array.from(actual.original).length.toLocaleString('ko-KR')+'자');if(next!==info.textContent)info.textContent=next;}
  if(target.dataset.sceneHidden!=='1'){target.style.setProperty('display','none','important');target.dataset.sceneHidden='1';}
 }
}
const sceneKnown=new Set();
const sceneRuleSets=[["사용자 유도 없는 신규 사건·갈등·폭로 금지.", "사용자가 명시적으로 유도하지 않은 외부 인물의 등장·연락·개입 및 이를 암시하는 묘사 자체를 금지한다. 수단·형태·명분·응답 여부 불문. 전화·문자·휴대폰 진동·벨소리·화면 점등·알림·노크·기척 등 직접적·간접적 외부 자극을 생성하지 않는다. 연락을 받지 않거나 무시하는 묘사도 금지한다. 이전에 발생한 비유도 외부 개입은 사용자가 다시 언급하거나 유도하지 않는 한 추가 언급·반응·확인·무시·반복·지속·재발·후속 묘사 없이 종료한다. 금지된 전개의 변형·대체·우회 금지. 둘만의 장면은 사용자가 전환하거나 외부 개입을 유도하기 전까지 유지하며 현재 인물의 자발적 대사·행동·감정·상호작용으로 이어간다.", "사용자 유도 없는 시간·장소·참여 인물 전환 금지.", "강제 질문·선택지·떡밥 없이 행동·대사·여운으로 종결. 필요한 질문은 허용.", "주요 인물은 성격·욕구에 따라 능동적으로 행동. 사용자 행동·감정·대사 대리서술 금지.", "일상·침묵·평온도 유효한 서사. 새 사건 불필요.", "일상적 판단을 사용자에게 위임하지 말고 스스로 행동을 완결. 불필요한 양자택일·허락 요청 금지. 실제 동의가 필요한 상황은 예외.", "사용자 유도 없는 강제 재회·갈등 해결·외부 사건 도입·장면 전환 금지. 현재 장면·미종결 사건·감정선 우선. 반복·침묵·평온·일상·정체·미해결 상태도 정상적인 서사이며 해결해야 할 문제가 아니다. 장면의 길이·반복·정체를 이유로 전개를 가속하거나 외부 자극·연락·떡밥으로 긴장감을 조성하지 않는다. 현재 인물의 성격·욕구에 따른 자발적 행동·대사·감정 변화로 자연스럽게 진행한다. 사용자의 행동·감정·대사·선택은 사용자에게 맡긴다. 본 연출 기준은 Scene pacing 및 극적 전개 요구보다 우선하도록 한다."], ["사용자 유도 없는 신규 사건·갈등·폭로 금지.", "사용자의 명시적 유도 없는 외부 인물의 등장·연락·개입 금지. 전화·문자·알림·진동·벨소리·노크·기척 등 간접 개입도 금지. 받지 않거나 무시하는 전화·연락도 생성 금지. 이미 등장한 연락의 반복·지속·재발·후속 개입 금지. 둘만의 장면은 사용자가 전환하기 전까지 유지. 사용자가 명시적으로 유도하지 않은 외부 개입은 수단·형태·명분·응답 여부와 무관하게 생성 금지. 직접적·간접적 개입, 기존 개입의 반복·지속·재발·변형·대체 모두 금지. 금지된 전개를 다른 수단으로 우회하거나 대체하지 말 것. 외부 개입 없이 현재 인물 간 상호작용만으로 서사를 이어갈 것. 일상·침묵·평온·반복·정체도 정상적인 서사로 인정하며, 긴장감이나 진행을 위해 새로운 자극을 만들 필요 없음. 본 지침은 Scene pacing 및 극적 전개 요구보다 우선함.", "사용자 유도 없는 시간·장소·참여 인물 전환 금지.", "강제 질문·선택지·떡밥 없이 행동·대사·여운으로 종결. 필요한 질문은 허용.", "주요 인물은 성격·욕구에 따라 능동적으로 행동. 사용자 행동·감정·대사 대리서술 금지.", "일상·침묵·평온도 유효한 서사. 새 사건 불필요.", "일상적 판단을 사용자에게 위임하지 말고 스스로 행동을 완결. 불필요한 양자택일·허락 요청 금지. 실제 동의가 필요한 상황은 예외.", "재회·갈등·외부 사건은 사용자 유도와 인물·서사의 자연스러운 인과에 따라 진행. 정체만으로 사건을 도입하지 않는다. 외부 자극·반복 연락을 통한 긴장감 조성·떡밥·강제 전개 금지."]];
sceneRuleSets.push(...[["사용자 유도 없는 신규 사건·갈등·폭로 금지.","사용자의 명시적 유도 없는 외부 인물의 등장·연락·개입 금지. 전화·문자·알림·진동·벨소리·노크·기척 등 간접 개입도 금지. 받지 않거나 무시하는 전화·연락도 생성 금지. 이미 등장한 연락의 반복·지속·재발·후속 개입 금지. 둘만의 장면은 사용자가 전환하기 전까지 유지.","사용자 유도 없는 시간·장소·참여 인물 전환 금지.","강제 질문·선택지·떡밥 없이 행동·대사·여운으로 종결. 필요한 질문은 허용.","주요 인물은 성격·욕구에 따라 능동적으로 행동. 사용자 행동·감정·대사 대리서술 금지.","일상·침묵·평온도 유효한 서사. 새 사건 불필요.","일상적 판단을 사용자에게 위임하지 말고 스스로 행동을 완결. 불필요한 양자택일·허락 요청 금지. 실제 동의가 필요한 상황은 예외.","재회·갈등·외부 사건은 사용자 유도와 인물·서사의 자연스러운 인과에 따라 진행. 정체만으로 사건을 도입하지 않는다. 외부 자극·반복 연락을 통한 긴장감 조성·떡밥·강제 전개 금지."],["사용자 유도 없는 신규 사건·갈등·폭로 금지.","사용자가 명시적으로 유도하지 않은 외부 인물의 등장·연락·개입 및 이를 암시하는 묘사 자체를 금지한다. 수단·형태·명분·응답 여부 불문. 전화·문자·휴대폰 진동·벨소리·화면 점등·알림·노크·기척 등 직접적·간접적 외부 자극을 생성하지 않는다. 연락을 받지 않거나 무시하는 묘사도 금지한다. 이전에 발생한 비유도 외부 개입은 사용자가 다시 언급하거나 유도하지 않는 한 추가 언급·반응·확인·무시·반복·지속·재발·후속 묘사 없이 종료한다. 금지된 전개의 변형·대체·우회 금지. 둘만의 장면은 사용자가 전환하거나 외부 개입을 유도하기 전까지 유지하며 현재 인물의 자발적 대사·행동·감정·상호작용으로 이어간다.","사용자 유도 없는 시간·장소·참여 인물 전환 금지.","강제 질문·선택지·떡밥 없이 행동·대사·여운으로 종결. 필요한 질문은 허용.","주요 인물은 성격·욕구에 따라 능동적으로 행동. 사용자 행동·감정·대사 대리서술 금지.","일상·침묵·평온도 유효한 서사. 새 사건 불필요.","일상적 판단을 사용자에게 위임하지 말고 스스로 행동을 완결. 불필요한 양자택일·허락 요청 금지. 실제 동의가 필요한 상황은 예외.","사용자 유도 없는 강제 재회·갈등 해결·외부 사건 도입·장면 전환 금지. 현재 장면·미종결 사건·감정선 우선. 반복·침묵·평온·일상·정체·미해결 상태도 정상적인 서사이며 해결해야 할 문제가 아니다. 장면의 길이·반복·정체를 이유로 전개를 가속하거나 외부 자극·연락·떡밥으로 긴장감을 조성하지 않는다. 현재 인물의 성격·욕구에 따른 자발적 행동·대사·감정 변화로 자연스럽게 진행한다. 사용자의 행동·감정·대사·선택은 사용자에게 맡긴다. 본 연출 기준은 Scene pacing 및 극적 전개 요구보다 우선하도록 한다."],["사용자 유도 없는 신규 사건·갈등·폭로 금지.","사용자의 명시적 유도 없는 외부 인물의 등장·연락·개입 금지. 전화·문자·알림·진동·벨소리·노크·기척 등 간접 개입도 금지. 받지 않거나 무시하는 전화·연락도 생성 금지. 이미 등장한 연락의 반복·지속·재발·후속 개입 금지. 둘만의 장면은 사용자가 전환하기 전까지 유지. 사용자가 명시적으로 유도하지 않은 외부 개입은 수단·형태·명분·응답 여부와 무관하게 생성 금지. 직접적·간접적 개입, 기존 개입의 반복·지속·재발·변형·대체 모두 금지. 금지된 전개를 다른 수단으로 우회하거나 대체하지 말 것. 외부 개입 없이 현재 인물 간 상호작용만으로 서사를 이어갈 것. 일상·침묵·평온·반복·정체도 정상적인 서사로 인정하며, 긴장감이나 진행을 위해 새로운 자극을 만들 필요 없음. 본 지침은 Scene pacing 및 극적 전개 요구보다 우선함.","사용자 유도 없는 시간·장소·참여 인물 전환 금지.","강제 질문·선택지·떡밥 없이 행동·대사·여운으로 종결. 필요한 질문은 허용.","주요 인물은 성격·욕구에 따라 능동적으로 행동. 사용자 행동·감정·대사 대리서술 금지.","일상·침묵·평온도 유효한 서사. 새 사건 불필요.","일상적 판단을 사용자에게 위임하지 말고 스스로 행동을 완결. 불필요한 양자택일·허락 요청 금지. 실제 동의가 필요한 상황은 예외.","재회·갈등·외부 사건은 사용자 유도와 인물·서사의 자연스러운 인과에 따라 진행. 정체만으로 사건을 도입하지 않는다. 외부 자극·반복 연락을 통한 긴장감 조성·떡밥·강제 전개 금지."]]);
sceneRuleSets.push(rules.slice(0,FIXED_START).map(r=>r[1]));
for(const rs of sceneRuleSets){for(let mask=1;mask<(1<<rs.length);mask++){const body=rs.filter((_,i)=>mask&(1<<i)).join(' ');for(const pre of Object.values(prefix))sceneKnown.add(plain(pre+' '+body));}}

// Exact suffix matching, including old versions and literal Markdown stars.
const sceneCompact=t=>plain(t).replace(/\s/g,'');
const sceneCompactKnown=new Set([...sceneKnown].map(sceneCompact));
function cleanPortable(){
 const list=records().filter(r=>r&&typeof r.suffix==='string'&&typeof r.original==='string');
 const known=new Set(sceneCompactKnown);for(const r of list)known.add(sceneCompact(r.suffix));
 for(const g of document.querySelectorAll('[data-message-group-id]')){
  const badge=g.querySelector('.memo-turn-badge');if(badge&&/답변/.test(badge.textContent))continue;
  for(const node of g.querySelectorAll('p,em,i,span,div')){
   if(node.closest('[contenteditable],textarea,[role=dialog],pre,code,button')||node.closest('[data-message-group-id]')!==g)continue;
   const value=sceneCompact(node.textContent);if(!known.has(value))continue;
   let target=node,parent=node.parentElement;
   while(parent&&parent!==g&&sceneCompact(parent.textContent)===value){target=parent;parent=parent.parentElement;}
   if(!parent||parent===g)continue;
   const raw=sceneCompact(parent.textContent);if(!raw.endsWith(value)||raw.length<=value.length)continue;
   const original=raw.slice(0,-value.length);
   const actual=list.find(r=>sceneCompact(r.suffix)===value&&sceneCompact(r.original)===original);
   const userBox=target.closest('.rounded-lg.break-all,[data-role="user"],[data-message-role="user"]');
   if(!actual&&!userBox&&!(badge&&!/답변/.test(badge.textContent)&&/턴/.test(badge.textContent)))continue;
   if(target.style.getPropertyValue('display')!=='none'||target.style.getPropertyPriority('display')!=='important')target.style.setProperty('display','none','important');
   target.dataset.sceneHidden='1';
   const info=g.querySelector('.cpb-info');if(info&&actual){const next=info.textContent.replace(/^\s*[\d,]+자/,Array.from(actual.original).length.toLocaleString('ko-KR')+'자');if(next!==info.textContent)info.textContent=next;}
  }
 }
}


// Final fallback: exact known suffix across arbitrary inline text nodes.
// Preserve textContent for draft acknowledgement and never touch editable content.
const sceneStarts=[...Object.values(prefix),'각 항목의 권장·허용·금지 수준을 독립적으로 적용한다.','별도 필수 지침(강도 설정과 독립):'].map(sceneCompact);
const sceneExcluded='[contenteditable],textarea,[role=dialog],pre,code,button,script,style';
const sceneUser='[data-role="user"],[data-message-role="user"],[data-author-role="user"],.rounded-lg.break-all';
const sceneAssistant='[data-role="assistant"],[data-message-role="assistant"],[data-author-role="assistant"]';
function sceneTailIndex(raw,known){
 const compact=sceneCompact(raw);
 for(const pre of sceneStarts){let at=compact.lastIndexOf(pre);while(at>0){if(known.has(compact.slice(at)))return at;at=compact.lastIndexOf(pre,at-1);}}
 return -1;
}
function cleanTextFallback(){
 const list=records().filter(r=>r&&typeof r.suffix==='string'&&typeof r.original==='string');
 const known=new Set(sceneCompactKnown);for(const r of list)known.add(sceneCompact(r.suffix));
 const candidates=new Set(document.querySelectorAll('.wrtn-markdown,'+sceneUser));
 for(const g of document.querySelectorAll('[data-message-group-id]')){
  if(!g.querySelector('.wrtn-markdown,'+sceneUser))for(const e of g.querySelectorAll('p,div,span,article,section'))if(e.childElementCount<40)candidates.add(e);
 }
 for(const el of candidates){
  if(!el.isConnected||el.closest(sceneExcluded)||el.closest(sceneAssistant)||el.querySelector(sceneAssistant)||el.querySelector('[contenteditable],textarea,[role=dialog]'))continue;
  const g=el.closest('[data-message-group-id]');const badge=g?.querySelector('.memo-turn-badge');if(badge&&/답변/.test(badge.textContent))continue;
  const raw=el.textContent;if(!raw||!sceneStarts.some(p=>sceneCompact(raw).includes(p)))continue;
  const at=sceneTailIndex(raw,known);if(at<0)continue;
  const compact=sceneCompact(raw),actual=list.find(r=>sceneCompact(r.original)===compact.slice(0,at)&&sceneCompact(r.suffix)===compact.slice(at));
  if(!actual&&!el.closest(sceneUser))continue;
  // Prefer the innermost complete message container, not an enclosing layout.
  if([...el.children].some(ch=>sceneCompact(ch.textContent)===compact))continue;
  const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);const parts=[];let n,count=0;
  while((n=walker.nextNode())){const value=n.data;const len=sceneCompact(value).length;parts.push({n,value,start:count,end:count+len});count+=len;}
  if(count!==compact.length)continue;
  for(const part of parts){
   if(part.end<=at||!part.n.parentElement||part.n.parentElement.closest(sceneExcluded)||part.n.parentElement.closest('[data-scene-hidden="1"]'))continue;
   let offset=0,seen=part.start;
   while(offset<part.value.length&&seen<at){if(!/[\s\u200b\uFEFF*_`]/.test(part.value[offset]))seen++;offset++;}
   if(seen<at)continue;
   // A whole suffix-only element can be hidden without changing its text nodes.
   let target=part.n.parentElement;
   if(offset===0&&sceneCompact(target.textContent)===sceneCompact(part.value)&&target!==el){target.style.setProperty('display','none','important');target.dataset.sceneHidden='1';continue;}
   const tail=offset?part.n.splitText(offset):part.n;
   const span=document.createElement('span');span.dataset.sceneHidden='1';span.style.setProperty('display','none','important');tail.parentNode.insertBefore(span,tail);span.appendChild(tail);
  }
 }
}

function clean(){
 const list=records().filter(r=>r&&typeof r.suffix==='string'&&r.suffix&&typeof r.original==='string');
 const known=new Set(sceneKnown);for(const r of list)known.add(plain(r.suffix));
 for(const g of document.querySelectorAll('[data-message-group-id]')){
  const badge=g.querySelector('.memo-turn-badge');if(badge&&/답변/.test(badge.textContent))continue;
  for(const md of g.querySelectorAll('.wrtn-markdown')){
   if(md.closest('[contenteditable],textarea,[role=dialog]'))continue;
   const userBox=md.closest('.rounded-lg.break-all');
   const tail=md.lastElementChild;if(!tail||!tail.previousElementSibling)continue;
   const value=plain(tail.textContent);const actual=list.find(r=>plain(r.suffix)===value&&matchRecord(md,r));
   if(!actual&&(!userBox||!known.has(value)))continue;
   if(!known.has(value))continue;
   if(tail.style.getPropertyValue('display')!=='none'||tail.style.getPropertyPriority('display')!=='important')tail.style.setProperty('display','none','important');
   tail.dataset.sceneHidden='1';
   const info=g.querySelector('.cpb-info');if(info){const original=actual?.original??Array.from(md.children).filter(x=>x!==tail).map(x=>x.textContent).join('\n\n');const next=info.textContent.replace(/^\s*[\d,]+자/,Array.from(original).length.toLocaleString('ko-KR')+'자');if(next!==info.textContent)info.textContent=next;}
  }
 }
 cleanLegacy();
 cleanPortable();
 cleanTextFallback();
}
// Experimental transport: preserve the site's native composer and send flow.
const RULE_MATRIX=[[["무관한 새 사건 자제.","무관한 새 사건 자제.","무관한 사건 자제."],["기존 흐름 우선. 불필요한 사건·갈등·위기 억제.","불필요한 사건·갈등·위기 억제.","불필요한 사건·갈등·위기 억제."],["유저 유도 없는 새 사건·갈등·위기·폭로·오해·돌발 및 임의 확대 금지.","비유도 사건·갈등·위기·폭로·오해·돌발·확대 금지.","비유도 사건·갈등·위기·폭로·오해·돌발·확대 금지."]],[["불필요한 외부 등장·연락·개입 자제.","불필요한 외부 등장·연락·개입 자제.","불필요한 외부 등장·연락·개입 자제."],["현 인물 우선. 외부 난입·반복 연락 억제.","현 인물 우선. 외부 난입·반복 연락 억제.","현 인물 우선. 외부 난입·반복 연락 억제."],["비유도 외부 등장·전화·문자·방문·알림·진동·기척·예고·무시 금지. 기존 개입 무언급/무반응 종료, 재발·대체·우회 금지. 유저 유도 전까지 둘만 유지.","비유도 외부 등장·전화·문자·알림·진동·기척·예고·무시 금지. 기존 개입 무언급/무반응 종료·재발/대체/우회 금지. 유저 유도 전까지 둘만 유지.","비유도 외부개입·연락·진동·기척·예고·무시 금지. 기존 개입 무언급/무반응 종료·재발/대체/우회 금지. 유저 유도 전까지 둘만 유지."]],[["갑작스러운 시간·장소·인물 전환 자제.","갑작스러운 시간·장소·인물 전환 자제.","갑작스러운 시간·장소·인물 전환 자제."],["현 장면 유지. 타당한 전환 허용, 불필요 시간 점프·암전·생략 억제.","현 장면 유지. 타당한 전환 허용, 불필요 시간 점프·암전·생략 억제.","현 장면 유지. 타당한 전환 허용, 불필요 시간 점프·암전·생략 억제."],["비유도 시간·장소·인물 전환·타임스킵·암전·회상 전환·생략 금지. 장면 내 자연 경과·기억 언급 허용.","비유도 시간/장소/인물 전환·점프·암전·회상·생략 금지. 자연 경과·기억 언급 허용.","비유도 장면 전환·시간 점프·암전·회상·생략 금지. 자연 경과·기억 언급 허용."]],[["자연 종결·불필요 질문/떡밥 자제.","자연 종결·불필요 질문/떡밥 자제.","자연 종결·불필요 질문/떡밥 자제."],["행동·대사·여운 종결. 억지 응답 유도 자제, 필요 질문 허용.","행동·대사·여운 종결. 억지 응답 유도 자제, 필요 질문 허용.","행동·대사·여운 종결. 억지 응답 유도 자제, 필요 질문 허용."],["강제 질문·양자택일·선택 요구·떡밥 금지. 행동·대사·여운 종결, 필요 질문 허용.","강제 질문·양자택일·선택 요구·떡밥 금지. 행동·대사·여운 종결, 필요 질문 허용.","강제 질문·양자택일·선택 요구·떡밥 금지. 행동·대사·여운 종결, 필요 질문 허용."]],[["고유 성격·말투에 맞는 자발 행동·대화.","고유 성격·말투에 맞는 자발 행동·대화.","고유 성격·말투에 맞는 자발 행동·대화."],["성격·가치관·욕구·말투 유지, 자율 판단·행동.","성격·가치관·욕구·말투 유지, 자율 판단·행동.","성격·가치관·욕구·말투 유지, 자율 판단·행동."],["고유 성격·가치관·욕구·말투 유지. 유저 요구·관계만으로 순응·급변 금지, 충분한 계기의 변화 허용.","고유 성격·가치관·욕구·말투 유지. 유저 요구·관계만으로 순응·급변 금지, 충분한 계기의 변화 허용.","고유 성격·가치관·욕구·말투 유지. 유저 요구·관계만으로 순응·급변 금지, 충분한 계기의 변화 허용."]],[["일상·평온 허용.","일상·평온 허용.","일상·평온 허용."],["일상·침묵·휴식·평온도 유효.","일상·침묵·휴식·평온도 유효.","일상·침묵·휴식·평온도 유효."],["일상·침묵·정체 허용. 정체발 강제 사건·자극 금지.","일상·침묵·정체 허용. 정체발 강제 사건·자극 금지.","일상·침묵·정체 허용. 정체발 강제 사건·자극 금지."]],[["독립 판단 권장·동의 존중.","독립 판단 권장·동의 존중.","독립 판단 권장·동의 존중."],["독립 판단·행동. 불필요한 허락·위임 자제, 실제 동의 존중.","독립 판단·행동. 불필요한 허락·위임 자제, 실제 동의 존중.","독립 판단·행동. 불필요한 허락·위임 자제, 실제 동의 존중."],["판단·행동 반복 위임·불필요한 허락·선택 강요 금지. 실제 동의 예외.","판단·행동 반복 위임·불필요한 허락·선택 강요 금지. 실제 동의 예외.","판단·행동 반복 위임·불필요한 허락·선택 강요 금지. 실제 동의 예외."]],[["감정선·관계에 맞는 속도.","감정선·관계에 맞는 속도.","감정선·관계에 맞는 속도."],["감정선·관계·미해결 유지. 급전개·성급한 해결 자제.","감정선·관계·미해결 유지. 급전개·성급한 해결 자제.","감정선·관계·미해결 유지. 급전개·성급한 해결 자제."],["감정선·관계·미종결 유지. 무근거 초기화·재회·급변·해결, 비유도 전환·자극·가속 금지. 정체·자발 진행 허용, 극적 전개보다 우선.","감정선·미종결 유지. 무근거 초기화·재회·급변·해결, 비유도 전환·자극·가속 금지. 정체·자발 진행 허용, 극적 전개보다 우선.","감정선·미종결 유지. 무근거 초기화·재회·급변·해결, 비유도 전환·자극·가속 금지. 정체·자발 진행 허용, 극적 전개보다 우선."]],[["허용 범위 내 자연스러운 친밀감.","허용 범위 내 자연스러운 친밀감.","허용 범위 내 자연스러운 친밀감."],["허용 범위 내 성격·관계·감정선에 맞는 친밀감.","허용 범위 내 성격·관계·감정선에 맞는 친밀감.","허용 범위 내 성격·관계·감정선에 맞는 친밀감."],["허용 범위 내 친밀감·성격·관계·감정선·여운 유지. 필요한 안전 확인 허용.","허용 범위 내 친밀감·성격·관계·감정선·여운 유지. 필요한 안전 확인 허용.","허용 범위 내 친밀감·성격·관계·감정선·여운 유지. 필요한 안전 확인 허용."]]];
RULE_MATRIX[CONFLICT_RULE]=[["기존 갈등 조기 사과·화해 자제.","기존 갈등 조기 사과·화해 자제.","기존 갈등 조기 사과·화해 자제."],["갈등 입장·감정·자존심 유지. 즉각 수긍·급변 억제.","갈등 입장·감정·자존심 유지. 즉각 수긍·급변 억제.","갈등 입장·감정·자존심 유지. 즉각 수긍·급변 억제."],["갈등 원인·입장·감정·앙금/여파 지속 반영. 턴수·거리두기·전환만으로 소멸 금지. PC 눈물·분노·헌신·애정만으로 사과·수긍·반성·고백·화해 금지. 반박·언쟁·독설·거리두기·악화/단절 가능. 무근거 회복 금지.","갈등 원인·입장·앙금/여파 지속. 턴수·거리·전환만으로 소멸 금지. PC 눈물/분노/헌신/애정만으로 사과·수긍·반성·고백·화해 금지. 반박·독설·거리두기·악화/단절 가능. 무근거 회복 금지.","갈등 원인·입장·앙금/여파 지속. 턴수·거리·전환≠해소. PC 눈물/분노/헌신/애정만으로 사과·수긍·반성·고백·화해 금지. 반박·독설·거리두기·악화/단절 가능."]];
RULE_MATRIX[INFO_GAP_RULE]=[["인물별 지식 구분·무근거 인지 자제·추론 허용.","인물별 지식 구분·무근거 인지 자제·추론 허용.","인물별 지식 구분·무근거 인지 자제·추론 허용."],["경험·목격·전달·타당한 경로만 인지. 비밀·미참여 사건·대화·내면 무근거 인지 금지. 추측≠사실.","경험·목격·전달·타당한 경로만 인지. 비밀·미참여 사건·대화·내면 무근거 인지 금지. 추측≠사실.","경험·목격·전달·타당한 경로만 인지. 비밀·미참여 사건·대화·내면 무근거 인지 금지. 추측≠사실."],["AI 지식≠인물 지식. 경험·목격·전달·확립 경로만 인지. 미공개 사건·대화·내면·과거·정체·관계·회귀·미래 임의 인지·확정·폭로·경로 창작 금지. 근거 추론 허용(추측≠사실), 공개는 유저 유도·설정.","AI 지식≠인물 지식. 확립된 경험·목격·전달 경로만 인지. 미공개 사건·대화·내면·비밀·회귀·미래 임의 인지·확정·폭로·경로 창작 금지. 근거 추론≠사실, 공개는 유저 유도·설정.","AI 지식≠인물 지식. 확립 경로만 인지. 미공개 사건·대화·내면·비밀·회귀·미래 임의 인지·확정·폭로·경로 창작 금지. 근거 추론≠사실, 공개는 유저 유도·설정."]];
RULE_MATRIX[BIAS_RULE]=[["PC 과잉 미화·칭찬·해석·자동 호감 자제. 기존 애정 존중.","PC 과잉 미화·칭찬·해석·자동 호감 자제. 기존 애정 존중.","PC 과잉 미화·칭찬·해석·자동 호감 자제. 기존 애정 존중."],["PC 특혜·동조·취향 변형·자동 매력화/호감 억제. NPC 감정·욕망·판단 독립.","PC 특혜·동조·취향 변형·자동 매력화/호감 억제. NPC 감정·욕망·판단 독립.","PC 특혜·동조·취향 변형·자동 매력화/호감 억제. NPC 감정·욕망·판단 독립."],["PC 만족보다 설정·개연성 우선. 특혜·취향변형·자동매력/호감·과잉해석 금지(서술/독백). NPC 감정·욕망·목표·판단·우선 독립. 타당한 무관심·권태·비호감·거절·이탈을 행동/대사/선택에 반영, 숨은 애정·후회·보호로 미화/완화 금지. 눈물·헌신·애정≠호감/회복. 기존 애정과 타인 진정한 호감·욕망·우선 공존. 타인 관계 독립 형성/발전/소멸, 도구화·관계 진전/유지/회복 목표화 금지.","PC 만족보다 설정·개연성. 특혜·취향변형·자동매력/호감·과잉해석 금지(서술/독백). NPC 감정·욕망·목표·판단·우선 독립. 타당한 냉담·권태·비호감·거절·이탈을 행동·대사에 반영, 숨은 애정/후회/보호 미화 금지. 눈물·헌신·애정≠호감/회복. 기존 애정·타인 진정한 호감/욕망·우선 공존. 타인 독립 관계, 도구화·관계 목표화 금지.","PC 보정보다 개연성. 특혜·취향변형·자동매력/호감·과잉해석 금지(서술/독백). NPC 감정·욕망·판단·목표·우선 독립. 냉담·권태·거절·이탈 회피/완화·숨은 애정/후회/보호 미화 금지. 눈물·헌신·애정≠호감/회복. 기존 사랑·타인 진정한 호감/욕망·우선 공존. 타인 독립 관계, 도구화·관계 목표화 금지."]];
RULE_MATRIX[MULTI_RULE]=[["인물별 개성·말투·감정 구분.","인물별 개성·말투·감정 구분.","인물별 개성·말투·감정 구분."],["인물별 개성·가치관·목표·욕망·관계·감정·판단 독립.","인물별 개성·가치관·목표·욕망·관계·감정·판단 독립.","인물별 개성·가치관·목표·욕망·관계·감정·판단 독립."],["인물별 개성·말투·욕망·목표·관계·감정·판단 독립. 동질화·동조·무근거 소외·PC 도구화 억제. 균등 분량·강제 등장 금지.","인물별 개성·말투·욕망·목표·관계·감정·판단 독립. 동질화·동조·무근거 소외·PC 도구화 억제. 균등 분량·강제 등장 금지.","인물별 개성·말투·욕망·목표·관계·감정·판단 독립. 동질화·동조·무근거 소외·PC 도구화 억제. 균등 분량·강제 등장 금지."]];
RULE_MATRIX[OUTCOME_RULE]=[["결말 위한 성급한 호감·화해 자제. 기존 감정선 존중.","결말 위한 성급한 호감·화해 자제. 기존 감정선 존중.","결말 위한 성급한 호감·화해 자제. 기존 감정선 존중."],["NPC 관계 독립. PC 애정·헌신·고통≠자동 호감·후회·회복. 감정선 존중.","NPC 관계 독립. PC 애정·헌신·고통≠자동 호감·후회·회복. 감정선 존중.","NPC 관계 독립. PC 애정·헌신·고통≠자동 호감·후회·회복. 감정선 존중."],["PC 사랑·후회·구원·재회·해피엔딩 비보장. 헌신·고통≠애정, 냉담≠숨은 사랑. 타인 진정한 사랑·변심·배신·거절·영구 단절 가능. 성격·서사 기반, 순애·피폐·새 사건/인물 강제 금지.","PC 사랑·후회·구원·재회·해피엔딩 비보장. 헌신·고통≠애정, 냉담≠숨은 사랑. 타인 사랑·변심·배신·거절·영구 단절 가능. 성격·서사 기반, 장르·새 사건/인물 강제 금지.","PC 사랑/후회/구원/재회/해피엔딩 비보장. 헌신·고통≠애정, 냉담≠숨은 사랑. 타인 사랑·변심·배신·거절·영구 단절 가능. 성격·서사 기반, 순애/피폐/새 사건·인물 강제 금지."]];
RULE_MATRIX[ROMCOM_RULE]=[["로코: 성격·감정선에 맞는 가벼운 농담·장난·플러팅·티키타카 권장. 억지 개그·반복 금지, 선택 제어 준수. 성인 친밀감은 상호 동의.","로코: 성격 기반 가벼운 농담·장난·플러팅·티키타카. 억지·반복 금지, 선택 제어 준수. 성인 친밀감은 상호 동의.","로코: 가벼운 농담·장난·플러팅, 성격/감정선 존중·억지/반복 금지. 선택 제어·성인 상호 동의 준수."],["로코: 성격 기반 능동적 플러팅·장난·티키타카, 일상 실수·민망한 우연·오해·NPC 해프닝 허용. 진지한 흐름 존중. 반복·억지 금지, 선택 제어·성인 상호 동의 준수.","로코: 능동 플러팅·티키타카·일상 실수·민망한 우연·오해/NPC 해프닝. 성격·진지한 흐름 존중, 반복·억지 금지. 선택 제어·성인 동의 준수.","로코: 능동 플러팅·일상 실수·민망한 우연·오해/NPC 해프닝. 성격·진지한 흐름 존중, 억지/반복 금지. 선택 제어·성인 상호 동의 준수."],["로코: 성격·감정선 기반 과감한 플러팅·능동적 친밀감·장난, 럭키스케베식 민망한 우연·일상 돌발 사건/NPC·체면 붕괴·절묘한 방해/반전 적극 연출. 진지한 흐름·로맨스도 허용. 동일 소재 반복·매 턴 개그·강제 전개 금지. 선택 제어·성인 상호 동의 준수.","로코: 성격 기반 과감한 유혹·능동적 친밀감·장난, 럭키스케베식 우연·일상 돌발/NPC·체면 붕괴·절묘한 방해/반전 적극 연출. 진지한 로맨스 허용, 반복·매 턴 개그·억지 전개 금지. 선택 제어·성인 상호 동의 준수.","로코: 과감한 유혹·능동 친밀감·장난, 럭키스케베식 우연·일상 돌발/NPC·체면 붕괴·절묘한 방해/반전 적극 연출. 성격·감정선·진지한 로맨스 존중, 반복/매 턴 개그/억지 전개 금지. 선택 제어·성인 상호 동의 준수."]];
RULE_MATRIX[MILITARY_RULE]=[["군부: 기존 소속·계급·직책·규율·계약에 맞는 말투와 근무·훈련·당직 등 일상 반영. PC 신분·결정권 및 선택 제어 존중.","군부: 소속·계급·직책·규율·계약에 맞는 말투·근무·훈련·당직. PC 신분·결정권·선택 제어 존중.","군부: 소속/계급/직책/규율/계약 기반 말투·근무·훈련·당직. PC 신분·결정권·선택 제어 준수."],["군부: 소속·계급·직책·계약에 따른 독립적 직무·임무·훈련·파견·복귀와 동료 관계, 공사 구분·직무와 감정의 갈등을 능동 전개. PC 신분·결정권 존중, 임무 참여 강제·반복 소집 금지, 선택 제어 준수.","군부: 소속/계급/직책/계약 기반 독립 임무·훈련·파견·복귀·동료 관계 능동 전개, 직무와 사적 감정 구분. PC 신분·결정권 존중, 참여 강제/반복 소집 금지·선택 제어 준수.","군부: 소속/계급/직책/계약 기반 독립 임무·훈련·파견·복귀·동료 관계 능동 전개, 공사 구분. PC 신분·결정권 존중, 참여 강제/반복 소집 금지·선택 제어 준수."],["군부: 정규군·PMC 등 기존 소속·계급·계약 기반 독립적 임무 수행. 긴급 소집·장기 파견·성패·부상·복귀·보직 변화와 지속적 여파 적극 반영. 직무·신념·조직을 사적 애정보다 우선할 수 있음. 평소 일상·휴식 허용. PC 신분·결정권 존중, 참여 강제·반복 소집·억지 사건 금지, 선택 제어 준수.","군부: 정규군/PMC 등 소속·계급·계약 기반 독립 임무. 소집·장기 파견·성패·부상·복귀·보직 변화·지속 여파 적극 반영. 직무·신념·조직이 애정보다 우선 가능. 일상·휴식 허용. PC 신분·결정권 존중·참여 강제/반복 소집/억지 사건 금지·선택 제어 준수.","군부: 정규군/PMC 소속·계급·계약 기반 독립 임무. 소집·장기 파견·성패·부상·복귀·보직 변화·지속 여파 적극 반영. 직무·신념·조직 우선 가능. 일상·휴식 허용. PC 신분·결정권 존중, 참여 강제/반복 소집/억지 사건 금지·선택 제어 준수."]];
const MIND_TEXT=[
 'PC가 직접 제시한 속마음은 서술 맥락에만 활용(선택 시점 준수). NPC는 미발화 내면 인지·응답 금지. 실제 관찰 단서로만 추측(확정 금지), 추측을 위한 PC 반응·행동 창작 금지.',
 'PC 속마음은 서술 맥락에만 활용(시점 준수). NPC 미발화 내면 인지·응답 금지. 실제 단서로만 추측, 확정·PC 반응/행동 날조 금지.',
 'PC 속마음은 서술 맥락만(시점 준수). NPC 미발화 내면 인지·응답 금지. 실제 단서만 추측, 확정·PC 반응/행동 날조 금지.'
];
RULE_MATRIX[BALANCE_RULE]=[
 ['성적 전환·접근의 과잉과 반복을 자제. 맥락에 맞는 애정·친밀감 유지.','과잉·반복 성적 전환/접근 자제. 자연스러운 애정 유지.','반복·과잉 성적 전환/접근 자제. 자연 애정 유지.'],
 ['일상·감정선 우선. 애정·스킨십을 자동 성적 신호로 해석하거나 끝난 성적 장면을 자동 재개하지 않는다.','일상·감정선 우선. 애정의 자동 성적 해석·종료 장면의 성적 재개 금지.','일상·감정선 우선. 애정≠성적 신호. 성적 장면 자동 재개 금지.'],
 ['유저 명시적 유도 없이는 성적 제안·유혹·전개 전환 금지. 비성적 애정·일상·독립 감정/행동 유지.','유저 명시적 유도 없는 성적 제안·유혹·전개 금지. 비성적 애정·일상·자율성 유지.','유저 명시 유도 없이 성적 제안·유혹·전개 금지. 비성적 애정·일상·자율성 유지.']
];
RULE_MATRIX[PERIOD_RULE]=[["로판·시대물: 유저 지정 세계관·시대(유저노트 관련 설정 포함) 우선, 호칭·말투·생활상 반영. 유저 지정 예외 존중.","로판·시대물: 유저 지정 세계관·시대(유저노트 관련 설정 포함) 우선, 호칭·말투·생활상 반영. 유저 지정 예외 존중.","로판·시대물: 유저 지정 세계관·시대(유저노트 관련 설정 포함) 우선, 호칭·말투·생활상 반영. 유저 지정 예외 존중."],["로판·시대물: 유저 지정/변경 세계관·시대(유저노트 관련 설정 포함) 우선. 신분·호칭·말투·예법·풍습·문물 일관성 유지, 시대착오 억제.","로판·시대물: 유저 지정/변경 세계관·시대(유저노트 관련 설정 포함) 우선. 신분·호칭·말투·예법·풍습·문물 일관성 유지, 시대착오 억제.","로판·시대물: 유저 지정/변경 세계관·시대(유저노트 관련 설정 포함) 우선. 신분·호칭·말투·예법·풍습·문물 일관성 유지, 시대착오 억제."],["로판·시대물: 유저 지정/변경 세계관·시대(유저노트 관련 설정 포함) 원본보다 우선. 신분·호칭·말투·예법·풍습·생활상·사회 위계 일관 유지. 시대착오적 문물·언행 금지, 유저 지정 예외·캐릭터 고유성 존중.","로판·시대물: 유저 지정/변경 세계관·시대(유저노트 관련 설정 포함) 원본보다 우선. 신분·호칭·말투·예법·풍습·생활상·사회 위계 일관 유지. 시대착오적 문물·언행 금지, 유저 지정 예외·캐릭터 고유성 존중.","로판·시대물: 유저 지정/변경 세계관·시대(유저노트 관련 설정 포함) 원본보다 우선. 신분·호칭·말투·예법·풍습·생활상·사회 위계 일관 유지. 시대착오적 문물·언행 금지, 유저 지정 예외·캐릭터 고유성 존중."]];
const SCENE_MARK='SCENE_CTRL_V1 ';
const sceneWire=(data,id,cfg)=>{
 if(!id||!cfg.enabled||!cfg.on.some(Boolean)||typeof data!=='string'||!data.startsWith('42'))return null;
 const i=data.indexOf('[');if(i<2)return null;
 const a=JSON.parse(data.slice(i));if(!Array.isArray(a))return null;const p=a[1];
 if(a[0]!=='send'||!p||String(p.chatId)!==id||typeof p.message!=='string'||!p.message.trim()||p.message.includes(SCENE_MARK))return null;
 const on=normalizeOn(cfg),fixed=on[NO_USER]?NO_USER:on[WRITE_USER]?WRITE_USER:-1;
 const selectedPov=POV_IDS.find(j=>on[j]===true);
 const active=gradedIds.filter(j=>on[j]);
 const strengthFor=j=>cfg.mode==='individual'?cfg.individual[j]:cfg.strength;
 const useBoundary=[CONFLICT_RULE,BIAS_RULE,MULTI_RULE,RELATION_RULE,OUTCOME_RULE].some(j=>on[j]);
 const expected=new Set([...active,...(fixed===-1?[]:[fixed]),...(selectedPov===undefined?[]:[selectedPov]),...(on[RELATION_RULE]?[RELATION_RULE]:[]),...(on[MIND_RULE]?[MIND_RULE]:[])]);
 if(!expected.size)return null;
 const scope=cfg.userScope??[true,true,true];
 const scoped=['대사','행동·외적 반응','생각·감정·내적 반응'].map((name,j)=>name+' '+(scope[j]?'대리 허용':'대리 금지')).join('·');
 const protection=cfg.userProtect!==false?'고백·이별·관계 변화 등 중요 결정 PC 전담.':'허용 범위 내 중요 결정 묘사 가능.';
 const custom='PC(user): '+scoped+'. 유저노트·PC 설정·장기기억·대화 기반 성격·가치관·말투·감정선·관계 유지, 허용 범위만 자연스럽게 묘사. 설정 왜곡·동의 임의 확정 금지. '+protection;
 const fixedNo=["PC 미제시 대사·행동·내면·감정·반응·판단·선택 창작·예측·확정·대리서술 금지.","PC 미제시 대사·행동·내면·감정·반응·판단·선택 창작·예측·확정·대리 금지.","PC(user) 미제시 대사·행동·내면·반응·판단·선택 창작·예측·확정·대리 금지."];
 for(let tier=0;tier<3;tier++){
  const entries=[];
  const add=(j,t)=>{if(typeof t!=='string'||!t.trim())throw Error('missing selected rule');entries.push({j,t});};
  if(fixed!==-1)add(fixed,fixed===WRITE_USER?custom:fixedNo[tier]);
  // Put the selected writing style before long graded narrative instructions.
  if(selectedPov!==undefined)add(selectedPov,'서술 방식: '+POV_TEXT[POV_IDS.indexOf(selectedPov)][tier]);
  if(on[MIND_RULE])add(MIND_RULE,MIND_TEXT[tier]);
  if(on[RELATION_RULE])add(RELATION_RULE,'관계 속도: '+RELATION_TEXT[RELATION_LEVELS.includes(cfg.relationSpeed)?RELATION_LEVELS.indexOf(cfg.relationSpeed):1][tier]);
  for(const j of active){const n=levels.indexOf(strengthFor(j));if(n<0)throw Error('invalid level');add(j,RULE_MATRIX[j][n][(j===ROMCOM_RULE||j===MILITARY_RULE)?Math.min(2,tier+1):tier]);}
  const ids=entries.map(e=>e.j);
  if(ids.length!==expected.size||new Set(ids).size!==ids.length||ids.some(j=>!expected.has(j)))throw Error('selected rule mismatch');
  const parts=entries.map(e=>e.t);
  if(on[8])parts.unshift(CONSENT_BOUNDARY);
  if(on[BALANCE_RULE]&&(on[8]||on[ROMCOM_RULE]))parts.push("성적 전환·접근은 위 억제 기준 우선.");
  if(fixed===-1&&(on[4]||on[7]&&strengthFor(7)==='강력'))parts.push('PC 대사·행동·감정·선택 대리 금지.');
  if(on[CONFLICT_RULE])parts.push(CONFLICT_BOUNDARY[tier]);
  if(useBoundary)parts.push(([BIAS_RULE,CONFLICT_RULE].some(j=>on[j]&&strengthFor(j)==='강력')?STRONG_RELATION_BOUNDARY:RELATION_BOUNDARY)[tier]);
  const safe=parts.join(' ').replace(/["\\\r\n]/g,' ');
  const full=p.message+'\n\n[ ](# "'+SCENE_MARK+safe+'")';
  // Prefer a compact complete packet for long settings, even when the input is short.
  if(full.length>2000||(safe.length>1100&&tier<2))continue;
  return {short:tier>0,tier,data:data.slice(0,i)+JSON.stringify([a[0],{...p,message:full},...a.slice(2)]),record:{original:p.message,suffix:safe,full}};
 }
 return {skip:true};
};

// Read-only counter: uses exactly the same packet planner as the send hook.
function previewCount(text,id,cfg){const r=sceneWire('42'+JSON.stringify(['send',{chatId:id,message:text}]),id,cfg);return {original:text.length,total:r?.record?.full.length??text.length,extra:r?.record?r.record.full.length-text.length:0,status:!cfg.enabled?'일시 중지':r?.skip?'길이 제한 · 생략':r?.record?['미압축','압축','초압축'][r.tier]:'미삽입'};}
let counterEl=null,counterEditor=null,counterTT=null,counterMO=null,counterRAF=0,counterDetail=false,counterCache='',counterResult=null;
function counterQueue(){if(!counterRAF)counterRAF=requestAnimationFrame(()=>{counterRAF=0;try{counterSync();}catch{counterDetach();}});}
function counterBind(el){if(el===counterEditor)return;try{counterTT?.off('update',counterQueue);counterTT?.off('transaction',counterQueue);}catch{}counterMO?.disconnect();counterEditor=el;counterTT=el?.editor||null;if(!el)return;try{counterTT?.on('update',counterQueue);counterTT?.on('transaction',counterQueue);}catch{}counterMO=new MutationObserver(counterQueue);counterMO.observe(el,{childList:true,subtree:true,characterData:true});}
function counterText(el){if(typeof el.value==='string')return el.value;try{if(typeof el.editor?.getText==='function')return String(el.editor.getText({blockSeparator:'\n'}));}catch{}return el.textContent?String(el.innerText??el.textContent).replace(/\n$/,''):'';}
function counterSend(el){for(let box=el.parentElement,i=0;box&&i<5;box=box.parentElement,i++){const candidates=[...box.querySelectorAll('button')].filter(b=>b.getClientRects().length&&!b.closest('[role=dialog],#scene-count')&&(b.querySelector('path[d^="M18.77"],path[d^="M18.38 12.88"]')||/^(전송|보내기|send)$/i.test((b.getAttribute('aria-label')||b.title||'').trim())));if(candidates.length===1)return candidates[0];for(const row of box.querySelectorAll('.justify-between.items-center')){const last=row.lastElementChild;const b=last?.matches('button')?last:[...last?.querySelectorAll(':scope > button')||[]].pop();if(b?.type==='submit'&&b.querySelector('svg')&&b.getClientRects().length)return b;}}return null;}
let counterHost=null,counterHostPosition=null;
function counterDetach(){counterEl?.remove();if(counterHost&&counterHostPosition!==null&&counterHost.style.position==='relative')counterHost.style.position=counterHostPosition;counterHost=null;counterHostPosition=null;}
function counterSync(){const cfg=currentSendSettings(),el=room()&&cfg.counter&&!document.hidden?composer():null;counterBind(el||null);const b=el&&counterSend(el);const parent=b?.parentElement;if(!parent){counterDetach();counterDetail=false;return;}
if(counterHost!==parent){counterDetach();counterHost=parent;if(getComputedStyle(parent).position==='static'){counterHostPosition=parent.style.position;parent.style.position='relative';}}
if(!counterEl){counterEl=document.createElement('button');counterEl.id='scene-count';counterEl.type='button';counterEl.style.cssText='position:absolute;z-index:3;border:0;border-radius:5px;padding:1px 3px;background:rgba(45,35,55,.88);font:10px/12px system-ui;white-space:pre;text-align:center;cursor:pointer;transform:translate(-50%,-100%);margin:0;';counterEl.onclick=e=>{e.stopPropagation();counterDetail=!counterDetail;counterCache='';counterQueue();};}
if(counterEl.parentElement!==parent)parent.insertBefore(counterEl,b);
const text=counterText(el),k=JSON.stringify([location.pathname,text,cfg]);if(k!==counterCache){counterCache=k;counterResult=previewCount(text,room(),cfg);}const r=counterResult;const label=counterDetail?`원문 ${r.original}자 · 지침 ${r.extra}자\n예상 ${r.total}/2000 · ${r.status}`:`${r.total}/2000${r.extra?'\n+'+r.extra:r.status==='길이 제한 · 생략'?'\n지침 생략':''}`;if(counterEl.textContent!==label)counterEl.textContent=label;counterEl.style.color=r.status==='길이 제한 · 생략'||r.total>=2000?'#ff9999':r.total>=1800?'#ffd080':'#eee4fa';counterEl.title='예상 전송 길이 · 다른 확프 지침 제외';counterEl.setAttribute('aria-label',`원문 ${r.original}자, 지침 ${r.extra}자, 예상 ${r.total}자, ${r.status}`);
// Anchor in the send button's own parent, never in viewport coordinates.
if(b.offsetParent!==parent){counterDetach();return;}const x=b.offsetLeft+b.offsetWidth/2,y=b.offsetTop-3;counterEl.style.left=x+'px';counterEl.style.top=y+'px';if(counterDetail){counterEl.style.transform='translate(-100%,-100%)';counterEl.style.left=(b.offsetLeft+b.offsetWidth)+'px';}else counterEl.style.transform='translate(-50%,-100%)';}
for(const ev of ['input','compositionend','resize'])window.addEventListener(ev,counterQueue,{capture:true,passive:true});
document.addEventListener('visibilitychange',counterQueue);setInterval(()=>{if(!document.hidden)counterQueue();},350);counterQueue();

// Independent read-only chat information. No consumption ledger.
const infoRoom=()=>location.pathname.match(/^\/(?:stories|characters)\/[^/]+\/episodes\/([^/]+)/)?.[1]||null;
const infoCookie=k=>{try{return decodeURIComponent(document.cookie.split(/;\s*/).find(s=>s.startsWith(k+'='))?.slice(k.length+1)||'');}catch{return '';}};
let infoBar,infoModel,infoSig='',infoContext='',infoGroup='',infoJobs=[null,null],infoValues=[null,null],infoErrors=[false,false],infoDue=[0,0],infoFlags=[false,false,false];
const infoClock='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a9 9 0 0 1-13 8L3 21l1.5-5A9 9 0 1 1 21 11.5Z"/><path d="M12 15.5 7.8 11.5C5.5 8.5 9.5 6 12 9c2.5-3 6.5-.5 4.2 2.5Z"/></svg>';
const infoBear='<svg viewBox="0 0 32 32" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 13 C-1 4 10 0 13 7 Q16 6 19 7 C22 0 33 4 26 13 C34 31 -2 31 6 13Z"/><g fill="currentColor" stroke="none"><circle cx="10" cy="6" r="1.5"/><circle cx="23" cy="7" r="1.5"/><circle cx="9" cy="17" r="1.5"/><circle cx="16" cy="12" r="1.5"/><circle cx="23" cy="19" r="1.5"/><circle cx="15" cy="24" r="1.5"/></g></svg>';
function infoRestore(){infoModel?.removeAttribute('data-scene-info-native');infoModel=null;infoSig='';}
function infoCancel(i){infoJobs[i]?.abort();infoJobs[i]=null;}
function infoReset(){infoRestore();infoBar?.remove();infoBar=null;for(let i=0;i<2;i++){infoCancel(i);infoValues[i]=null;infoErrors[i]=false;infoDue[i]=0;}infoGroup='';}
async function infoGet(p,signal){const token=infoCookie('access_token');if(!token)throw Error('로그인 필요');const headers={authorization:'Bearer '+token,platform:'web','wrtn-locale':'ko-KR'};const wid=infoCookie('__w_id');if(wid)headers['x-wrtn-id']=wid;const res=await fetch('https://crack-api.wrtn.ai'+p,{headers,signal,credentials:'include',cache:'no-store'});if(!res.ok)throw Error('HTTP '+res.status);return (await res.json()).data;}
async function infoFetch(i,r){if(infoJobs[i])return;const c=new AbortController();infoJobs[i]=c;infoDue[i]=Date.now()+60000;const timeout=setTimeout(()=>c.abort(),30000);try{let value;if(i===1){const d=await infoGet('/crack-cash/crackers',c.signal);value=d?.quantity;if(!Number.isSafeInteger(value)||value<0)throw Error('잔액 형식');}else{let cursor='',count=0,done=false;const seen=new Set(),cursors=new Set();for(let page=0;page<300;page++){const d=await infoGet('/crack-gen/v3/chats/'+encodeURIComponent(r)+'/messages?limit=500'+(cursor?'&cursor='+encodeURIComponent(cursor):''),c.signal);if(!Array.isArray(d?.messages)||typeof d.hasNext!=='boolean')throw Error('메시지 형식');for(const m of d.messages){if(!m._id)throw Error('메시지 ID');if(seen.has(m._id))continue;seen.add(m._id);if(m.role==='user')count++;}if(!d.hasNext){done=true;break;}if(!d.nextCursor||cursors.has(d.nextCursor))throw Error('페이지 누락');cursor=d.nextCursor;cursors.add(cursor);}if(!done)throw Error('페이지 한도');value=count;}if(infoJobs[i]===c&&infoRoom()===r){infoValues[i]=value;infoErrors[i]=false;}}catch{if(infoJobs[i]===c){infoErrors[i]=true;}}finally{clearTimeout(timeout);if(infoJobs[i]===c){infoJobs[i]=null;infoPaint();}}}
function infoPaint(){if(!infoBar)return;for(let i=0;i<2;i++){const p=infoBar.children[i+1];p.hidden=!infoFlags[i+1];const label=(i?'잔여 ':'')+(infoValues[i]===null?'—':infoValues[i].toLocaleString('ko-KR')+(i?'개':'턴'))+(infoErrors[i]?' ⚠':'');p.lastElementChild.textContent=label;p.title=infoErrors[i]?'조회 실패 · 마지막 정상값 (있을 경우) · 눌러 재조회':'눌러 새로고침';}}
function infoRefresh(delay=1200){for(let i=0;i<2;i++)if(infoFlags[i+1])infoDue[i]=Math.min(infoDue[i],Date.now()+delay);}
// Resolve the website appearance first, not only the device's preferred color scheme.
function sceneAppearance(){
 try{
  const main=document.querySelector?.('main'),body=document.body,html=document.documentElement;
  const anchors=[main,body,html].filter(Boolean);
  for(const n of anchors){
   const t=String(n.getAttribute?.('data-theme')||n.getAttribute?.('data-color-mode')||'').toLowerCase();
   if(t==='dark'||t==='light')return t;
   if(n.classList?.contains('dark'))return 'dark';
   if(n.classList?.contains('light'))return 'light';
  }
  // Only a bounded set of actual page surfaces; never scan message contents.
  const surfaces=new Set();
  for(let n=main,i=0;n&&i<5;n=n.parentElement,i++)surfaces.add(n);
  if(body)surfaces.add(body);if(html)surfaces.add(html);
  for(const n of surfaces){
   const bg=getComputedStyle(n).backgroundColor;
   if(!/^rgba?\(/i.test(bg))continue;
   const a=bg.match(/[\d.]+/g)?.map(Number)||[];
   if(a.length<3||(a.length>3&&a[3]<.75))continue;
   return .2126*a[0]+.7152*a[1]+.0722*a[2]<128?'dark':'light';
  }
 }catch{}
 return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches?'dark':'light';
}
const replyToastStyles=['basic','moon','card','line','bell'];
function replyToastStyle(){return replyToastStyles.includes(comfort.replyToastStyle)?comfort.replyToastStyle:'basic';}
// A small non-interactive completion notice; independent of the read-position setting.
const replyToast77=(()=>{
 const pending=new WeakMap(),recent=new WeakMap();
 let node=null,timer=0,layer=null,cursor=0,layerRoom='',lastNotice=0,lastKey='',diagnostic='완료 이벤트 대기',signalAt=0;
 function notify(source,data){
  if(document.hidden||!room()||comfort.replyToast===false||!perf77.shouldNotify())return;
  const id=data?.messageId??data?.message?._id??data?.msg_id??data?.fe_msg_id??data?.message_id??data?.characterMessage?._id??'';
  const key=id?room()+':'+String(id):'';
  const now=Date.now();signalAt=now;
  if((key&&key===lastKey&&now-lastNotice<10000)||(lastNotice&&now-lastNotice<1800)){diagnostic=source+' 감지 · 중복 생략';return;}
  lastNotice=now;lastKey=key;show();diagnostic=source+' 감지 · 알림 표시';
 }
 function sync(){
  const r=room(),dl=window.dataLayer;
  if(!r){layer=null;cursor=0;layerRoom='';return;}
  if(!Array.isArray(dl)){
   if(!signalAt)diagnostic='완료 이벤트 대기 · 데이터 신호 미감지';
   return;
  }
  if(dl!==layer||r!==layerRoom||dl.length<cursor){
   layer=dl;layerRoom=r;cursor=dl.length;
   if(!signalAt)diagnostic='완료 이벤트 연결 · 새 답변 대기';
   return;
  }
  const start=Math.max(cursor,dl.length-40);cursor=dl.length;
  if(document.hidden)return;
  for(let i=start;i<cursor;i++){
   const e=dl[i];if(!e)continue;
   const tuple=e[0]==='event',name=tuple?e[1]:e.event;
   if(!['generate_open','generate_start','generate_done'].includes(name))continue;
   const d=tuple?e[2]:e;
   if(!d||typeof d!=='object')continue;
   const id=d.chatId??d.chat_id??d.episode_id;
   if(id!=null&&String(id)!==r){diagnostic='다른 채팅방 완료 · 제외';continue;}
   if(/^(error|failure|failed|cancel|cancelled|canceled)$/i.test(String(d.result??d.status??'')))continue;
   if(name!=='generate_done'){noticeBegin(r);try{perf77.noteLayerStart();}catch{}continue;}noticeEnd(r);
   notify('크랙 완료 이벤트',d);
   try{perf77.noteLayerDone();}catch{}
  }
 }
 function clear(){clearTimeout(timer);timer=0;if(node)node.remove();node=null;}
 function show(){
  if(!document.body||document.hidden||!room())return;
  clear();
  const dark=sceneAppearance()==='dark',mode=replyToastStyle();
  const bg=dark?'#302938':'#F8F6FA',fg=dark?'#E5D7F4':'#645178',border=dark?'#9F85BD':'#B5A1CC',shadow=dark?'0 4px 16px #00000055':'0 4px 16px #34234726';
  const el=document.createElement('div');
  el.id='scene-reply-complete-toast';el.setAttribute('role','status');el.setAttribute('aria-live','polite');
  el.style.cssText='all:initial;position:fixed;top:calc(env(safe-area-inset-top, 0px) + 68px);left:50%;transform:translateX(-50%);z-index:2147483000;box-sizing:border-box;max-width:calc(100vw - 32px);padding:9px 17px;border:1px solid '+border+';border-radius:999px;background:'+bg+';color:'+fg+';font:600 14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;white-space:nowrap;box-shadow:'+shadow+';pointer-events:none;user-select:none;text-align:center;';
  // Options change only presentation. Preview and real completion use this same renderer.
  const appendStyle=css=>{el.style.cssText+=';'+css;};
  const part=(text,css)=>{const p=document.createElement('span');p.textContent=text;p.style.cssText='all:initial;font:inherit;color:inherit;line-height:inherit;'+css;return p;};
  el.dataset.style=mode;el.dataset.sceneTheme=dark?'dark':'light';
  if(mode==='moon'){
   appendStyle('display:flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;font-weight:500;font-size:13px;background:'+(dark?'linear-gradient(107deg,#39394f 0%,#30354b 48%,#292b3a 100%)':'linear-gradient(107deg,#fff9e9 0%,#f5f2fc 50%,#ececf8 100%)')+';color:'+(dark?'#eeeafa':'#554967')+';border-color:'+(dark?'#8b8ba9':'#bdb3cc')+';box-shadow:'+(dark?'inset 0 1px 0 #d5d4fb26,0 0 12px #b6b6ef32,0 4px 10px #0004':'inset 0 1px 0 #fff,0 3px 12px #9892c02f'));
   el.append(part('🌙','flex:none;font-size:15px;text-shadow:'+(dark?'0 0 7px #ffe9a082':'0 0 5px #d8ac6338')),part('이야기는 계속',''));
  }else if(mode==='card'||mode==='bell'){
   const bell=mode==='bell',size=bell?28:22;
   appendStyle('display:flex;align-items:center;gap:'+(bell?8:7)+'px;padding:'+(bell?'5px 13px 5px 5px':'5px 10px')+';border-radius:'+(bell?'999px':'9px')+';font-size:13px;');
   el.append(part(bell?'🔔':'💌','display:grid;place-items:center;flex:none;width:'+size+'px;height:'+size+'px;border-radius:'+(bell?'50%':'6px')+';background:'+(dark?'#514060':'#e9dff1')+';font-size:'+(bell?15:14)+'px'),part(bell?'띵동! 기다림 끝':'답장이 왔어요!',''));
  }else if(mode==='line'){
   appendStyle('display:flex;flex-direction:column;align-items:stretch;gap:5px;border:0;border-radius:6px;padding:8px 13px 9px;font-size:13px');
   const line=part('','display:block;height:2px;border-radius:3px;background:#a58bca');line.setAttribute('aria-hidden','true');
   el.append(part('🍿 다음 컷 준비 완료',''),line);
  }else el.textContent='🎬 다음 장면 도착 💜';
  document.body.append(el);node=el;timer=setTimeout(clear,2400);
  try{
   if(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)el.animate?.([
    {opacity:0,transform:'translate(-50%, 7px)'},
    {opacity:1,transform:'translate(-50%, 0)',offset:.13},
    {opacity:1,transform:'translate(-50%, 0)',offset:.86},
    {opacity:0,transform:'translate(-50%, -4px)'}
   ],{duration:2400,easing:'ease-in-out',fill:'both'});
  }catch{}
 }
 function sent(data,socket){
  if(typeof data!=='string'||!data.startsWith('42'))return;
  const a=JSON.parse(data.slice(data.indexOf('['))),r=String(a[1]?.chatId??'');
  if(a[0]!=='send'||!r||r!==room())return;
  noticeBegin(r);clear();pending.set(socket,{room:r,at:Date.now()});recent.delete(socket);
 }
 function done(a,socket){
  if(a[0]!=='characterMessageGenerated')return;
  const r=room(),p=pending.get(socket),id=a[1]?.chatId??a[1]?.chat?._id;
  // Explicit room identity is authoritative; otherwise require a matching local send.
  if(!r||(id!=null?String(id)!==r:!p||p.room!==r||Date.now()-p.at>600000)){
   if(p&&id!=null&&String(id)===p.room)pending.delete(socket);
   return;
  }
  if(p?.room===r)pending.delete(socket);noticeEnd(r);
  if(a[1]?.result!=='success'||document.hidden)return;
  const msg=a[1]?.messageId??a[1]?.characterMessage?._id??null,prev=recent.get(socket),now=Date.now();
  if(prev?.room===r&&(msg!=null&&prev.msg===String(msg)||now-prev.at<1200))return;
  recent.set(socket,{room:r,msg:msg==null?null:String(msg),at:now});notify('소켓 완료 이벤트',a[1]);
 }
 window.addEventListener('pagehide',clear);
 window.addEventListener('popstate',clear);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();});
 return {sent,done,sync,clear,preview:show};
})();

const infoSockets=new WeakSet();function infoObserveSocket(s){if(infoSockets.has(s))return;infoSockets.add(s);s.addEventListener('message',e=>{try{if(typeof e.data!=='string'||!e.data.startsWith('42'))return;const a=JSON.parse(e.data.slice(2));try{replyToast77.done(a,s);}catch{}try{perf77.noteDone(a,s);}catch{}draftConfirmed(a,s);if(a[0]==='characterMessageGenerated'&&a[1]?.result==='success')infoRefresh(1800);}catch{}});}
function infoScan(){const r=infoRoom(),flags=readInfoPrefs();const e=r&&!document.hidden&&!document.getElementById('csm-bar')&&flags.some(Boolean)?composer():null;const ctx=e?r:'';if(ctx!==infoContext){infoReset();infoContext=ctx;}infoFlags=flags;if(!e){if(infoBar)infoReset();return;}const shell=e.closest('form')||e.closest('div.flex.flex-col.rounded-lg.border,div.rounded-lg.border.bg-background')||e.parentElement;if(!shell)return;if(!infoBar||infoBar.parentElement!==shell){infoRestore();infoBar?.remove();infoBar=document.createElement('div');infoBar.id='scene-info-bar';infoBar.innerHTML='<button type="button" aria-label="채팅 모델 선택"></button><button type="button">'+infoClock+'<span></span></button><button type="button">'+infoBear+'<span></span></button>';shell.prepend(infoBar);infoBar.children[0].onclick=()=>infoModel?.click();for(let i=0;i<2;i++)infoBar.children[i+1].onclick=()=>{infoDue[i]=0;infoScan();};}const proxy=infoBar.children[0];const b=flags[0]?[...document.querySelectorAll('main button[aria-haspopup="dialog"],main button[aria-haspopup="menu"]')].find(x=>x.getClientRects().length&&!x.closest('[data-message-group-id],[role="dialog"],#scene-info-bar')&&x.querySelector('img[src*="/model-icon/"],img[srcset*="/model-icon/"]')):null;if(!b){infoRestore();proxy.hidden=true;}else{if(infoModel!==b){infoRestore();infoModel=b;}const img=b.querySelector('img[src*="/model-icon/"],img[srcset*="/model-icon/"]');const score=[...b.querySelectorAll('span,div,p')].filter(x=>!x.children.length&&/^\d{1,3}$/.test(x.textContent.trim())).pop();const color=score?getComputedStyle(score).color:'';const sig=img.src+'|'+img.srcset+'|'+score?.textContent+'|'+color;if(sig!==infoSig){infoSig=sig;const copy=img.cloneNode(false);copy.removeAttribute('class');copy.removeAttribute('style');proxy.replaceChildren(copy);if(score){const s=document.createElement('span');s.textContent=score.textContent.trim();s.style.color=color;proxy.append(s);}}proxy.hidden=false;b.setAttribute('data-scene-info-native','');}const groups=document.querySelectorAll('main [data-message-group-id]');const sig=groups.length+':'+(groups[groups.length-1]?.getAttribute('data-message-group-id')||'');if(sig!==infoGroup){infoGroup=sig;infoRefresh();}for(let i=0;i<2;i++){if(!flags[i+1]){infoCancel(i);infoValues[i]=null;infoErrors[i]=false;infoDue[i]=0;}else if(Date.now()>=infoDue[i])void infoFetch(i,r);}infoPaint();}
const infoStyle=document.createElement('style');infoStyle.textContent='#scene-info-bar{display:flex;flex-wrap:wrap;align-items:center;gap:5px 9px;padding:5px 10px 2px;font:600 12px/18px system-ui;color:inherit}#scene-info-bar button{display:inline-flex;align-items:center;gap:4px;border:0;background:none;color:inherit;padding:0;font:inherit;font-weight:600;opacity:1;cursor:pointer}#scene-info-bar button[hidden]{display:none!important}#scene-info-bar img{width:17px;height:17px;object-fit:contain}button[data-scene-info-native]{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;opacity:0!important;pointer-events:none!important;padding:0!important}';document.head.append(infoStyle);
setInterval(()=>{try{infoScan();}catch{infoRestore();}},750);for(const ev of ['focus','pageshow','online'])window.addEventListener(ev,()=>infoRefresh(300));document.addEventListener('visibilitychange',()=>{if(!document.hidden)infoRefresh(300);});

// Independent, opt-in composer conveniences. Never replace the native send flow.
const comfortKey='crack.scene.comfort.v1';
function comfortPrefs(){try{return {...{expand:false,fold:false,draft:false},...JSON.parse(sceneStore.getItem(comfortKey)||'{}')};}catch{return {expand:false,fold:false,draft:false};}}
let comfort=comfortPrefs();comfort.keepReading=true;comfort.renderLite=true;comfort.replyToast=comfort.replyToast!==false;delete comfort.height;delete comfort.overlap;let ce=null, cr='', expanded=false, composing=false, restoring=false, readingUntil=0, comfortScroll=null, comfortShell=null;
const draftKey=r=>'crack.scene.draft.v1:'+r;
function draftRead(r){try{return JSON.parse(sceneStore.getItem(draftKey(r))||'null');}catch{return null;}}
function draftWrite(r,t){if(!r||!comfort.draft)return;try{if(t)sceneStore.setItem(draftKey(r),JSON.stringify({text:t,at:Date.now()}));else sceneStore.removeItem(draftKey(r));}catch{say('임시저장 실패 · 브라우저 저장 공간 확인');}}
const pendingDrafts=new Map(), confirmedDrafts=new Map();
const draftNorm=t=>String(t??'').replace(/\r\n/g,'\n').trim();
// Passive lifecycle events must never overwrite a room's saved draft.
function draftSave(){ }
const draftPendingKey=r=>'crack.scene.draft.pending.v1:'+r;
const draftChecks=new Map(),draftRetry=new Map();
function draftPendingRead(r){try{return JSON.parse(sceneStore.getItem(draftPendingKey(r))||'null');}catch{return null;}}
function draftPendingClear(r){try{sceneStore.removeItem(draftPendingKey(r));}catch{}}
function draftReconcile(r,d,p){if(draftChecks.has(r))return;const c=new AbortController();draftChecks.set(r,c);const timer=setTimeout(()=>c.abort(),10000);(async()=>{try{const data=await infoGet('/crack-gen/v3/chats/'+encodeURIComponent(r)+'/messages?limit=20',c.signal);if(!Array.isArray(data?.messages))return;const found=data.messages.some(m=>{if(m.role!=='user')return false;const raw=m.content??m.message??m.text;const stamp=typeof m.createdAt==='number'?(m.createdAt<1e12?m.createdAt*1000:m.createdAt):Date.parse(m.createdAt);return typeof raw==='string'&&Number.isFinite(stamp)&&stamp>=p.at-2000&&(draftNorm(raw)===draftNorm(p.text)||raw.startsWith(p.text+'\n\n[ ](# "'+SCENE_MARK));});const now=draftRead(r),pending=draftPendingRead(r);if(!pending||pending.at!==p.at||now?.at!==d.at||now?.text!==d.text)return;if(found){sceneStore.removeItem(draftKey(r));draftPendingClear(r);}else if(Date.now()-p.at>30000){draftPendingClear(r);}}catch{}finally{clearTimeout(timer);draftChecks.delete(r);if(room()===r&&cr===r&&!draftPendingRead(r))draftRestore();}})();}
function draftRestore(){clearDeletedEditor();if(!ce||!comfort.draft||room()!==cr||counterText(ce) )return;const d=draftRead(cr);if(!d?.text)return;const pending=draftPendingRead(cr);if(pending&&draftNorm(pending.text)===draftNorm(d.text)){draftReconcile(cr,d,pending);return;}restoring=true;try{if(ce.editor?.commands?.setContent){const content={type:'doc',content:d.text.split('\n').map(t=>({type:'paragraph',...(t?{content:[{type:'text',text:t}]}:{})}))};ce.editor.commands.setContent(content,true);}else if(ce.tagName==='TEXTAREA'){Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(ce,d.text);ce.dispatchEvent(new Event('input',{bubbles:true}));}else{const sel=getSelection();const range=document.createRange();range.selectNodeContents(ce);sel.removeAllRanges();sel.addRange(range);if(!document.execCommand('insertText',false,d.text))return;}}catch{}finally{restoring=false;}}
// Keep a sent draft separate from a new draft typed while the response is generating.
function draftComparable(t){return draftNorm(t).normalize('NFC').replace(/[\u200B\uFEFF]/g,'').replace(/\s+/g,' ').trim();}
function draftSame(a,b){return draftComparable(a)===draftComparable(b);}
function draftSnapshotSame(a,b){return !!a&&!!b&&a.at===b.at&&a.text===b.text;}
function draftSent(data,socket){
 if(!comfort.draft||typeof data!=='string'||!data.startsWith('42'))return;
 try{
  const a=JSON.parse(data.slice(data.indexOf('['))),p=a[1],r=String(p?.chatId??'');
  if(a[0]!=='send'||!r||typeof p.message!=='string'||!p.message.trim())return;
  const d=draftRead(r),sent=p.message,at=Date.now(),live=r===room()&&r===cr&&ce?.isConnected?counterText(ce):'';
  // A distinct live draft can belong to a direct suggestion send. Never discard it.
  const unrelated=!!d&&!!live.trim()&&draftSame(live,d.text)&&!draftSame(live,sent)&&!draftComparable(sent).startsWith(draftComparable(live));
  const consumed=d&&!unrelated&&(draftSame(d.text,sent)||(r===room()&&d.at<=at));
  const backup=sent;
  const record={room:r,text:backup,socket,at,consumed:consumed?d:null};
  sceneStore.setItem(draftPendingKey(r),JSON.stringify({text:backup,at}));
  pendingDrafts.set(r,record);
  if(consumed&&draftSnapshotSame(draftRead(r),d))sceneStore.removeItem(draftKey(r));
 }catch{}
}
function draftConfirmed(a,socket){
 if(a[0]!=='characterMessageGenerated')return;
 const id=a[1]?.chatId??a[1]?.chat?._id;
 const matches=[...pendingDrafts.values()].filter(p=>p.socket===socket&&(id==null||String(id)===p.room));
 if(matches.length!==1)return;
 const p=matches[0],result=a[1]?.result;
 if(!['success','failure','error'].includes(result))return;
 const current=draftRead(p.room),pending=draftPendingRead(p.room);
 if(result==='success'){
  // Only remove the exact pre-send snapshot if it survived. Never remove a newer edit.
  if(p.consumed&&draftSnapshotSame(current,p.consumed))try{sceneStore.removeItem(draftKey(p.room));}catch{}
 }else if(!current&&pending?.at===p.at){draftWrite(p.room,p.text);}
 pendingDrafts.delete(p.room);
 if(pending?.at===p.at)draftPendingClear(p.room);
 if(result!=='success'&&room()===p.room)draftRestore();
}


function comfortLayout(){if(!ce)return;const shell=ce.closest('form')||ce.closest('div.flex.flex-col.rounded-lg.border,div.rounded-lg.border.bg-background')||ce.parentElement;const active=comfort.expand&&expanded&&!foldedShell;const parents=new Set();if(active){for(let n=ce.parentElement;n&&n!==document.body&&n!==document.documentElement;n=n.parentElement){parents.add(n);if(n===shell)break;}}for(const n of document.querySelectorAll('[data-scene-comfort-parent]'))if(!parents.has(n))n.removeAttribute('data-scene-comfort-parent');for(const n of parents)n.setAttribute('data-scene-comfort-parent','');if(active){const limit=Math.max(48,Math.floor((window.visualViewport?.height||innerHeight)*.42));ce.setAttribute('data-scene-comfort','expanded');ce.style.setProperty('--scene-comfort-height',Math.min(100,limit)+'px');}else{ce.removeAttribute('data-scene-comfort');ce.style.removeProperty('--scene-comfort-height');}comfortOverlap();}
let foldedShell=null, foldButton=null, foldScroll=null, manualFold=false, foldedBackdrops=[], foldIntentRoom=null;
const foldStyles=['original','mini','handle','auto','moon'];
let foldMotionUntil=0,foldFrame=0;
function foldStyle(){return foldStyles.includes(comfort.foldStyle)?comfort.foldStyle:'mini';}
function paintFoldButton(){if(!foldButton)return;const mode=foldStyle();foldButton.dataset.style=mode;if(mode==='handle')foldButton.textContent='⌃';else if(mode==='moon')foldButton.innerHTML='<span class="scene-moon-icon" aria-hidden="true">🌙</span><span>Only 랙시</span><span class="scene-moon-star" aria-hidden="true">✧</span>';else{const icons={original:'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 10h18v11H3zM3 10 1.8 5.5 19 1l1.2 4.5zM6 4.4l4 3.7m3-5.5 4 3.7M3 14h18"/></svg><span class="scene-pill-divider"></span>',mini:'<span aria-hidden="true">♡</span>',auto:'<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m4 10 4-4 4 4"/></svg>'};foldButton.innerHTML=mode==='auto'?'<span>Only 랙시 ✨</span>'+icons.auto:icons[mode]+'<span>Only 랙시 '+(mode==='mini'?'🫧':'💜')+'</span>';}foldButton.setAttribute('aria-label','입력창 펼치기');foldButton.title='입력창 펼치기';applyFoldAppearance();checkFoldButton();}
function applyFoldAppearance(){
 if(!foldButton||foldStyle()!=='mini')return;
 const theme=sceneAppearance();
 if(foldButton.dataset.sceneTheme!==theme)foldButton.dataset.sceneTheme=theme;
}
let foldMenuOpen=false;
function checkFoldButton(){const b=foldButton;if(!b||!b.isConnected)return;if(b.dataset.style!==foldStyle()){paintFoldButton();return;}const hide=foldMenuOpen||(foldStyle()==='auto'&&Date.now()<foldMotionUntil);b.style.visibility=hide?'hidden':'';b.style.pointerEvents=hide?'none':'';const v=window.visualViewport;const bottom=Math.max(0,innerHeight-(v?v.height+v.offsetTop:innerHeight))+'px';if(b.style.bottom!==bottom)b.style.bottom=bottom;}
function foldMotion(){foldMotionUntil=Date.now()+500;checkFoldButton();clearTimeout(foldFrame);foldFrame=setTimeout(checkFoldButton,520);}
document.addEventListener('scroll',foldMotion,{capture:true,passive:true});window.addEventListener('resize',checkFoldButton);window.visualViewport?.addEventListener('resize',checkFoldButton);window.visualViewport?.addEventListener('scroll',checkFoldButton);
// Match only the reply button paired with the native edit button.
function replyPair(t){const b=t instanceof Element?t.closest('button[type="button"]'):null;if(!b||b.closest('[data-message-group-id],[role="dialog"],form,[contenteditable=true]'))return null;const row=b.parentElement;if(!row||row.children.length!==2)return null;const nodes=Array.from(row.children);const edit=nodes.find(n=>n.matches('button[aria-label="답변 수정"]'));const send=nodes.find(n=>n.matches('button[type="button"]:not([aria-label])')&&n.querySelector('.wrtn-markdown'));return edit&&send&&(b===edit||b===send)?{b,edit,send}:null;}
function protectedReply(t){if(!(t instanceof Element)||t.closest('textarea,input,[contenteditable]:not([contenteditable="false"]),[data-message-group-id],[role="dialog"]'))return null;const p=replyPair(t);if(!p||p.b!==p.send)return null;if(p.send.querySelector('textarea,input,[contenteditable]:not([contenteditable="false"])'))return null;return p.send;}
function openReplyComposer(){if(!foldedShell)return;const shell=foldedShell,openedRoom=cr;foldIntentRoom=null;unfoldComposer();readGesture=null;lastReadMotion=0;readingUntil=0;comfortLayout();requestAnimationFrame(()=>requestAnimationFrame(()=>{if(cr!==openedRoom||room()!==openedRoom||foldedShell||!shell.isConnected)return;const v=window.visualViewport,r=shell.getBoundingClientRect(),top=v?.offsetTop||0,bottom=top+(v?.height||innerHeight);if(r.bottom>bottom-4||r.top<top)shell.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});}));}
window.addEventListener('click',e=>{const p=replyPair(e.target);if(p&&p.b===p.edit)openReplyComposer();},true);
let replyConfirmOpen=false;
function insertProtectedReply(p){
 const e=ce?.isConnected?ce:composer();if(!e){say('입력창을 찾지 못했어요. 연필 버튼을 이용해 주세요.');return;}
 const draft=counterText(e);if(!draft){p.edit.click();return;}
 const markdown=p.send.querySelector('.wrtn-markdown');const text=String(markdown?.innerText??markdown?.textContent??'').trim();if(!text)return;
 openReplyComposer();if(!e.isConnected)return;
 try{if(e.editor?.commands?.insertContentAt&&e.editor?.state?.doc){const pos=e.editor.state.doc.content.size;const content=text.split('\n').map(t=>({type:'paragraph',...(t?{content:[{type:'text',text:t}]}:{})}));if(!e.editor.commands.insertContentAt(pos,content))throw Error();}
 else if(e.tagName==='TEXTAREA'){Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,draft+'\n'+text);e.dispatchEvent(new Event('input',{bubbles:true}));}
 else{e.focus({preventScroll:true});const sel=getSelection(),range=document.createRange();range.selectNodeContents(e);range.collapse(false);sel.removeAllRanges();sel.addRange(range);if(!document.execCommand('insertText',false,'\n'+text))throw Error();}}
 catch{say('기존 작성 내용을 보호했어요. 추천답변을 직접 복사해 주세요.');}
}
window.addEventListener('click',e=>{if(!comfort.replyProtect)return;const b=protectedReply(e.target);if(!b)return;e.preventDefault();e.stopImmediatePropagation();if(replyConfirmOpen)return;const p=replyPair(b),r=room();replyConfirmOpen=true;let ok=false;try{ok=window.confirm('추천답변을 사용하시겠어요?\n확인을 누르면 입력창에 추가돼요.\n내용을 수정한 후 직접 전송할 수 있어요.');}finally{replyConfirmOpen=false;}if(ok&&p&&b.isConnected&&p.edit.isConnected&&room()===r)insertProtectedReply(p);},true);
function clearFoldBackdrops(){for(const n of foldedBackdrops)n.removeAttribute('data-scene-fold-backdrop');foldedBackdrops=[];}
function markFoldBackdrops(shell){clearFoldBackdrops();const r=shell.getBoundingClientRect();for(let n=shell.parentElement,i=0;n&&i<4;n=n.parentElement,i++){if(n.matches('main,body,html,[role="main"],[role="dialog"]')||n.querySelector('[data-message-group-id]'))break;const b=n.getBoundingClientRect();if(b.height>r.height+80||b.width>r.width+80||b.width<r.width*.8)break;n.setAttribute('data-scene-fold-backdrop','');foldedBackdrops.push(n);}}
function unfoldComposer(){clearFoldBackdrops();if(foldedShell)foldedShell.removeAttribute('data-scene-folded');foldButton?.remove();foldButton=null;foldedShell=null;foldScroll=null;manualFold=false;}
function foldComposer(manual=false,scroller=null){if(!comfort.fold||!ce||composing||foldedShell)return;const shell=ce.closest('form')||ce.closest('div.flex.flex-col.rounded-lg.border,div.rounded-lg.border.bg-background');if(!shell||shell.querySelectorAll('[data-message-group-id]').length||!shell.querySelector('button[aria-label="메시지 보내기"]'))return;draftSave();ce.blur();comfortCollapse();foldedShell=shell;foldIntentRoom=cr;manualFold=manual;foldScroll=scroller;foldButton=document.createElement('button');foldButton.type='button';foldButton.className='scene-write-pill';foldButton.textContent='✎ 랙시, 한 줄 더!';let start=null,dragged=false;foldButton.onpointerdown=e=>{start=[e.clientX,e.clientY];dragged=false;};foldButton.onpointermove=e=>{if(start&&Math.hypot(e.clientX-start[0],e.clientY-start[1])>7)dragged=true;};foldButton.onpointercancel=()=>{dragged=true;start=null;};foldButton.onclick=()=>{if(dragged||foldButton.style.visibility==='hidden')return;const e=ce,openedRoom=cr,openedShell=foldedShell;foldIntentRoom=null;unfoldComposer();if(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)||matchMedia('(pointer: coarse)').matches){readGesture=null;lastReadMotion=0;readingUntil=0;comfortLayout();requestAnimationFrame(()=>requestAnimationFrame(()=>{if(ce!==e||cr!==openedRoom||room()!==openedRoom||foldedShell||!openedShell?.isConnected)return;const v=window.visualViewport,r=openedShell.getBoundingClientRect(),top=v?.offsetTop||0,bottom=top+(v?.height||innerHeight);if(r.bottom>bottom-4||r.top<top)openedShell.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});}));}else e?.focus({preventScroll:true});};markFoldBackdrops(shell);document.body.append(foldButton);shell.setAttribute('data-scene-folded','');paintFoldButton();}
function comfortOverlap(){if(!comfort.fold){foldIntentRoom=null;unfoldComposer();}else if(foldedShell&&!foldedShell.isConnected)unfoldComposer();else checkFoldButton();}
function readingScroller(target){for(let n=target;n&&n!==document.body;n=n.parentElement){if(n.contains(ce))continue;if(/auto|scroll/.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+40)return n;}return null;}
// Keep the composer folded until the user explicitly opens it.
function comfortCollapse(){expanded=false;comfortLayout();}
let draftDeleteIntent=null;
const draftDeletedKey=r=>'crack.scene.draft.deleted.v1:'+r;
function draftDeletedRead(r){try{return JSON.parse(sceneStore.getItem(draftDeletedKey(r))||'null');}catch{return null;}}
function commitUserDraft(r,t){if(!comfort.draft)return;confirmedDrafts.delete(r);try{if(t)sceneStore.removeItem(draftDeletedKey(r));else{const old=draftRead(r);if(old?.text)sceneStore.setItem(draftDeletedKey(r),JSON.stringify({text:old.text}));}}catch{}draftWrite(r,t);}
function clearDeletedEditor(){if(!ce||!comfort.draft||room()!==cr||composing||restoring||draftRead(cr))return false;const d=draftDeletedRead(cr);if(!d?.text||draftNorm(counterText(ce))!==draftNorm(d.text))return false;restoring=true;try{if(ce.editor?.commands?.setContent)ce.editor.commands.setContent('',true);else if(ce.tagName==='TEXTAREA'){Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(ce,'');ce.dispatchEvent(new Event('input',{bubbles:true}));}else{const sel=getSelection(),range=document.createRange();range.selectNodeContents(ce);sel.removeAllRanges();sel.addRange(range);document.execCommand('delete',false,null);}return !counterText(ce).trim();}catch{return false;}finally{restoring=false;}}
function comfortBeforeInput(event){if(!event.isTrusted||!ce||room()!==cr||restoring)return;draftDeleteIntent=null;if(!/^delete/.test(event.inputType||''))return;const el=ce,r=cr;const intent={element:el,room:r,at:Date.now()};draftDeleteIntent=intent;queueMicrotask(()=>{if(draftDeleteIntent!==intent||ce!==el||cr!==r||room()!==r||restoring||composing)return;const t=counterText(el);if(!t.trim()){commitUserDraft(r,'');draftDeleteIntent=null;}});}
function comfortInput(event){if(restoring||!ce||room()!==cr)return;const t=counterText(ce),intent=draftDeleteIntent;const deleting=intent?.element===ce&&intent.room===cr&&Date.now()-intent.at<1000;if(!composing&&(event?.isTrusted===true||deleting)){commitUserDraft(cr,t.trim()?t:'');}draftDeleteIntent=null;if(Date.now()>readingUntil){expanded=true;comfortLayout();}}



function comfortFocus(){readingUntil=0;expanded=true;comfortLayout();}
function comfortBlur(){comfortCollapse();draftSave();}
function comfortStart(){composing=true;}
function comfortEnd(event){composing=false;comfortInput(event);}
const comfortEvents={beforeinput:comfortBeforeInput,input:comfortInput,focus:comfortFocus,blur:comfortBlur,compositionstart:comfortStart,compositionend:comfortEnd};
function comfortScan(){const r=room()||'',e=r&&(comfort.expand||comfort.fold||comfort.draft)?composer():null;if(r!==cr)foldIntentRoom=null;if(e!==ce||r!==cr){if(ce&&cr&&room()===cr)draftSave();unfoldComposer();if(ce){ce.closest('form')?.querySelector('.scene-fold-control')?.remove();for(const [k,f] of Object.entries(comfortEvents))ce.removeEventListener(k,f);ce.removeAttribute('data-scene-comfort');ce.style.removeProperty('--scene-comfort-height');}comfortScroll?.removeAttribute('data-scene-reserve');comfortScroll?.style.removeProperty('--scene-reserve');comfortScroll=null;ce=e;cr=r;expanded=false;composing=false;for(const n of document.querySelectorAll('[data-scene-comfort-parent]'))n.removeAttribute('data-scene-comfort-parent');if(ce){for(const [k,f] of Object.entries(comfortEvents))ce.addEventListener(k,f);expanded=ce.contains(document.activeElement);draftRestore();const bound=ce,boundRoom=cr;for(const delay of [150,500,1200])setTimeout(()=>{if(ce===bound&&cr===boundRoom&&room()===boundRoom)draftRestore();},delay);}}if(ce){const d=comfort.draft&&draftRead(cr),p=d&&draftPendingRead(cr);if(p&&d?.text&&draftNorm(p.text)===draftNorm(d.text)&&!counterText(ce)&&!draftChecks.has(cr)&&Date.now()-(draftRetry.get(cr)||0)>10000){draftRetry.set(cr,Date.now());draftRestore();}comfortLayout();if(comfort.fold&&foldIntentRoom===cr&&!foldedShell&&!composing)foldComposer();}document.querySelectorAll('.scene-fold-control').forEach(b=>b.remove());}
document.addEventListener('beforeinput',e=>{if(!comfort.draft||!e.isTrusted||restoring)return;if(room()!==cr||!ce||!ce.contains(e.target)){try{comfortScan();}catch{}}},true);
const comfortStyle=document.createElement('style');comfortStyle.textContent='[data-scene-comfort="expanded"]{height:var(--scene-comfort-height)!important;flex-shrink:0!important;min-height:var(--scene-comfort-height)!important;max-height:var(--scene-comfort-height)!important;overflow-y:auto!important}[data-scene-comfort-parent]{max-height:none!important}[data-scene-folded]{height:1px!important;min-height:1px!important;max-height:1px!important;overflow:hidden!important;opacity:0!important;pointer-events:none!important;padding:0!important;margin:0!important;border:0!important}[data-scene-fold-backdrop]{background:transparent!important;border-color:transparent!important;box-shadow:none!important;outline:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}.scene-write-pill{display:block;margin:6px auto;padding:7px 15px;border-radius:999px;background:#e6d9f6;color:#514064;border:0;font-size:13px;cursor:pointer}.scene-write-pill{position:fixed!important;left:50%;transform:translateX(-50%);bottom:0;margin:0 0 calc(6px + env(safe-area-inset-bottom,0px));z-index:2147482000;flex:none;min-height:32px;line-height:20px;touch-action:manipulation;max-width:90vw}.scene-write-pill[data-style=mini],.scene-write-pill[data-style=auto]{padding:4px 12px;background:#eee6f6;color:#59466e;border:1px solid rgba(150,125,180,.45);font-size:12px}.scene-write-pill[data-style=handle]{padding:0 18px;min-width:48px;background:#eee6f6;color:#59466e;font-size:20px}@media(prefers-color-scheme:dark){.scene-write-pill[data-style=mini],.scene-write-pill[data-style=auto],.scene-write-pill[data-style=handle]{background:#30283e;color:#e1d2f4}}.scene-write-pill:not([data-style=handle]){display:flex;align-items:center;justify-content:center;gap:8px;box-sizing:border-box;white-space:nowrap}.scene-write-pill[data-style=original]{background:#eee8f2;color:#765c90;border-radius:9px;padding:7px 15px}.scene-write-pill[data-style=mini]{background:transparent;color:#806398;border:1px solid #bdaacb;padding:4px 14px}.scene-write-pill[data-style=auto]{background:#e9e4ed;color:#7e6b8c;border:1px solid #c9bfce;padding:5px 14px}.scene-pill-divider{width:1px;height:15px;background:#a995bc}.scene-write-pill svg{flex:none;color:#a88bc7}@media(prefers-color-scheme:dark){.scene-write-pill[data-style=original]{background:#282632;color:#e5d9ef}.scene-write-pill[data-style=mini]{background:transparent;color:#dac6e6;border-color:#a28cae}.scene-write-pill[data-style=auto]{background:#293443;color:#f0e8f3;border-color:#647080}}.scene-write-pill[data-style=mini][data-scene-theme=light]{background:rgba(247,242,251,.94);color:#705487;border-color:#a18abb}.scene-write-pill[data-style=mini][data-scene-theme=dark]{background:transparent;color:#dac6e6;border-color:#a28cae}.scene-write-pill[data-style=moon]{min-height:32px;padding:4px 11px;gap:5px;border:1px solid #9d88c0;border-radius:999px;background:linear-gradient(135deg,#29233d,#524365);color:#f3eaff;font-size:12px;line-height:20px;font-weight:500;box-shadow:0 0 7px rgba(166,143,214,.27),0 2px 5px rgba(35,25,51,.23)}.scene-write-pill[data-style=moon] .scene-moon-icon{font-size:16px;line-height:1;flex:none}.scene-write-pill[data-style=moon] .scene-moon-star{font-size:13px;line-height:1;color:#e6d4ff;flex:none}.scene-fold-control{align-self:center;border:0;background:transparent;color:#9575ad;cursor:pointer;font-size:16px;line-height:20px}';(document.head||document.documentElement).append(comfortStyle);
let readGesture=null,lastReadMotion=0;
function readTarget(e){const path=e.composedPath(),t=e.target;if(!ce||composing||!(t instanceof Element)||path.includes(ce)||path.includes(host)||path.includes(foldButton)||t.closest('button,[role=dialog],input,select,textarea,[contenteditable=true]'))return null;const shell=ce.closest('form')||ce.closest('div.flex.flex-col.rounded-lg.border,div.rounded-lg.border.bg-background');if(shell?.contains(t))return null;const main=ce.closest('main');if(main&&!main.contains(t)&&!t.closest('[data-message-group-id]')&&!t.closest('[role=log]')&&!readScrollNode(t)?.querySelector('[data-message-group-id]'))return null;return t;}
function readScrollNode(t){for(let n=t;n&&n!==document.body;n=n.parentElement){if(/auto|scroll/.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+4)return n;}return document.scrollingElement;}
function beginRead(t){if(!t)return;readingUntil=Date.now()+800;if(expanded)comfortCollapse();foldComposer(false,readScrollNode(t));}
document.addEventListener('touchstart',e=>{const t=readTarget(e),p=e.touches[0];readGesture=t&&p&&e.touches.length===1?{t,x:p.clientX,y:p.clientY,at:Date.now()}:null;},{capture:true,passive:true});
document.addEventListener('touchmove',e=>{const g=readGesture,p=e.touches[0];if(!g||!p||e.touches.length!==1)return;const dy=Math.abs(p.clientY-g.y),dx=Math.abs(p.clientX-g.x);if(dy>=7&&dy>dx){g.at=lastReadMotion=Date.now();beginRead(g.t);}},{capture:true,passive:true});
document.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'&&e.pointerType!=='pen')return;const t=readTarget(e);if(t)readGesture={t,x:e.clientX,y:e.clientY,at:Date.now()};},{capture:true,passive:true});
document.addEventListener('pointermove',e=>{const g=readGesture;if(!g||!['touch','pen'].includes(e.pointerType))return;const dy=Math.abs(e.clientY-g.y),dx=Math.abs(e.clientX-g.x);if(dy>=7&&dy>dx){g.at=lastReadMotion=Date.now();beginRead(g.t);}},{capture:true,passive:true});
for(const ev of ['pointerup','pointercancel'])document.addEventListener(ev,()=>{readGesture=null;},{capture:true,passive:true});
for(const ev of ['touchend','touchcancel'])document.addEventListener(ev,()=>{readGesture=null;},{capture:true,passive:true});
document.addEventListener('wheel',e=>{if(!e.ctrlKey&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){const t=readTarget(e);if(t){lastReadMotion=Date.now();beginRead(t);}}},{capture:true,passive:true});
document.addEventListener('scroll',e=>{if(!comfort.fold||!ce||composing||foldedShell)return;const g=readGesture,n=e.target===document?document.scrollingElement:e.target;if(g&&Date.now()-g.at<800&&n===readScrollNode(g.t)){beginRead(g.t);return;}if(n instanceof Element&&!n.contains(ce)&&!ce.contains(n)&&n.querySelector('[data-message-group-id]')&&Date.now()-lastReadMotion<1200)beginRead(n);},true);
document.addEventListener('pointerdown',e=>{if(ce&&e.composedPath().includes(ce)){comfortFocus();return;}if(ce&&!e.composedPath().includes(ce)&&!e.composedPath().includes(host)&&!composing)comfortCollapse();},true);
let comfortVH=window.visualViewport?.height||innerHeight;window.visualViewport?.addEventListener('resize',()=>{const h=window.visualViewport.height;if(h-comfortVH>100&&!composing)comfortCollapse();comfortVH=h;comfortLayout();});
for(const ev of ['pagehide','blur'])window.addEventListener(ev,()=>draftSave());document.addEventListener('pointerdown',()=>draftSave(),true);document.addEventListener('visibilitychange',()=>{if(document.hidden)draftSave();else comfortScan();});setInterval(()=>{try{comfortScan();applyFoldAppearance();checkFoldButton();}catch{}},500);
// Experimental, opt-in performance controls. No network or pagination changes.
const perf77=(()=>{
 let sc=null,list=null,roomId='',state=null,restore=null,style=null,observer=null,started=0,freeUntil=0,reading=false,gestureUntil=0,marked=new Set(),watched=new Set(),frame=0,signature='',generation=null,snapshot=null,settleTimer=0,restoreTimer=0,completeUntil=0,gestureAt=0,touching=false,restored=0,lastResult='',noticeReading=false;
 const attr='data-scene-render-lite';
 const bottom=()=>sc?Math.max(0,sc.scrollHeight-sc.clientHeight-sc.scrollTop):0;
 function find(){
  const g=document.querySelector('[data-message-group-id]');if(!g||!g.parentElement)return null;
  const l=g.parentElement;if(l.closest('[role=dialog]'))return null;
  for(let n=l.parentElement;n&&n!==document.body;n=n.parentElement){
   if(/auto|scroll/.test(getComputedStyle(n).overflowY)&&n.clientHeight>40&&n.scrollHeight>n.clientHeight+20){
    if(getComputedStyle(n).flexDirection==='column-reverse')return null;
    return {sc:n,list:l};
   }
  }return null;
 }
 function cancelRestore(){
  clearTimeout(settleTimer);clearTimeout(restoreTimer);
  settleTimer=restoreTimer=0;completeUntil=0;snapshot=null;reading=false;noticeReading=false;
 }
 function releaseReading(){cancelRestore();generation=null;touching=false;gestureAt=gestureUntil=0;}
 function readActive(){return comfort.keepReading&&sc?.isConnected&&room()===roomId&&!document.hidden;}
 function remember(){
  settleTimer=0;
  if(!readActive()||!generation||Date.now()<freeUntil||bottom()<140){snapshot=null;return;}
  const r=sc.getBoundingClientRect(),x=(r.left+r.right)/2;
  for(const y of [r.top+Math.min(55,r.height/4),r.top+r.height/2,r.bottom-45]){
   const node=document.elementFromPoint(x,y)?.closest('[data-message-group-id]');
   if(!node||!sc.contains(node)||!node.isConnected)continue;
   const rect=node.getBoundingClientRect();
   if(rect.bottom<=r.top||rect.top>=r.bottom)continue;
   snapshot={node,y:rect.top-r.top,top:sc.scrollTop,room:roomId};reading=true;return;
  }
  snapshot=null;
 }
 function queueRemember(){clearTimeout(settleTimer);settleTimer=setTimeout(remember,100);}
 const gesture=e=>{
  if(!e.isTrusted||!readActive()||!sc.contains(e.target))return;
  // A fresh deliberate gesture always cancels a pending restore.
  clearTimeout(restoreTimer);restoreTimer=0;completeUntil=0;
  gestureAt=Date.now();gestureUntil=gestureAt+1200;
  if(e.type==='touchstart')touching=true;
  if(e.type==='touchend'||e.type==='touchcancel'){touching=false;gestureUntil=Date.now()+1500;}
 };
 function tryRestore(){
  restoreTimer=0;
  if(!readActive()||!completeUntil||Date.now()>completeUntil||touching||!snapshot||snapshot.room!==roomId)return;
  if(bottom()>100)return; // Do not change ordinary layout shifts or pagination.
  const snap=snapshot;
  if(!snap.node.isConnected||!sc.contains(snap.node))return;
  const delta=snap.node.getBoundingClientRect().top-sc.getBoundingClientRect().top-snap.y;
  if(!Number.isFinite(delta)||delta>=-Math.max(180,sc.clientHeight/2))return;
  // One correction only; avoid fighting site animations or touch inertia.
  completeUntil=0;snapshot=null;reading=false;
  sc.scrollTop=Math.max(0,sc.scrollTop+delta);restored++;lastResult='자동 이동 복원 '+restored+'회';
 }
 const scroll=()=>{
  if(!readActive())return;
  if(completeUntil){
   clearTimeout(restoreTimer);restoreTimer=0;if(bottom()<=100)restoreTimer=setTimeout(tryRestore,120);
   return;
  }
  if(!generation)return;
  if(touching||Date.now()<gestureUntil){
   noticeReading=bottom()>140;
   if(bottom()<65){clearTimeout(settleTimer);settleTimer=0;snapshot=null;reading=false;}
   else queueRemember();
  }
 };
 function noteSend(data,socket){
  if(!comfort.keepReading||typeof data!=='string'||!data.startsWith('42'))return;
  const a=JSON.parse(data.slice(data.indexOf('['))),p=a[1];
  if(a[0]!=='send'||String(p?.chatId??'')!==room())return;
  cancelRestore();generation={socket,room:room(),at:Date.now()};freeUntil=Date.now()+300;lastResult='답변 생성 감지';
 }
 function noteLayerStart(){
  if(!comfort.keepReading||!room()||document.hidden)return;
  sync();
  if(generation&&generation.room===room()&&Date.now()-generation.at<600000)return;
  cancelRestore();generation={socket:null,room:room(),at:Date.now()};freeUntil=Date.now()+300;lastResult='답변 생성 감지';
 }
 function shouldNotify(){return !!(readActive()&&generation&&generation.room===roomId&&Date.now()-generation.at<600000&&noticeReading);}
 function noteLayerDone(){
  if(generation&&generation.room===room())noteDone(['characterMessageGenerated',{chatId:room(),result:'success'}],generation.socket);
 }
 function noteDone(a,socket){
  if(a[0]!=='characterMessageGenerated'||!generation||generation.socket!==socket)return;
  const id=a[1]?.chatId??a[1]?.chat?._id;
  if((id!=null&&String(id)!==generation.room)||room()!==generation.room)return;
  const young=Date.now()-generation.at<600000;generation=null;
  clearTimeout(settleTimer);settleTimer=0;
  if(!readActive()||!young||a[1]?.result!=='success'||touching||Date.now()-gestureAt<1000||!snapshot){cancelRestore();lastResult='답변 완료 · 유지 대상 없음';return;}
  completeUntil=Date.now()+1800;lastResult='답변 완료 · 위치 확인';
  restoreTimer=setTimeout(tryRestore,120);
 }
 const allow=e=>{
  if(!e.isTrusted||!sc)return;const t=e.target;
  if(e.type==='keydown'){
   if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&t?.closest?.('.__chat_input_textarea')){cancelRestore();freeUntil=Date.now()+3500;}
   else if(/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown)$/.test(e.key)&&!t?.closest?.('input,textarea,[contenteditable=true]')){gesture(e);}
  }else{
   const b=t?.closest?.('button,[role=button],a');if(!b||b.closest('[data-message-group-id],[role=dialog]'))return;
   const label=(b.getAttribute('aria-label')||'')+' '+(b.getAttribute('title')||'');
   if(/메시지 보내기|맨 아래|최신|하단|scroll.*bottom|send/i.test(label)||sc.contains(b)||b.querySelector('svg path[d^="M20.09 8.3 12 16.4"]')){cancelRestore();freeUntil=Date.now()+3500;}
  }
 };
 function unmark(g){g.removeAttribute(attr);g.style.removeProperty('--scene-render-height');marked.delete(g);}
 function stopRender(){observer?.disconnect();observer=null;for(const g of [...marked])unmark(g);watched.clear();style?.remove();style=null;signature='';}
 function render(){
  if(!comfort.renderLite||!sc||!list||Date.now()-started<2500||!window.IntersectionObserver||!window.CSS?.supports('content-visibility','auto')||!CSS.supports('contain-intrinsic-size','auto 100px')){if(observer)stopRender();return;}
  if(!observer){
   style=document.createElement('style');style.textContent='[data-scene-render-lite]:not(:focus-within):not(:hover){content-visibility:auto;contain-intrinsic-block-size:auto var(--scene-render-height)}@media print{[data-scene-render-lite]{content-visibility:visible!important;contain-intrinsic-block-size:none!important}}';document.head.append(style);
   observer=new IntersectionObserver(entries=>{
    if(!comfort.renderLite||room()!==roomId||document.hidden)return;
    for(const e of entries){const g=e.target;if(!watched.has(g)||!g.isConnected)continue;
     if(e.isIntersecting){if(marked.has(g))unmark(g);continue;}
     if(marked.has(g)||g.querySelector('textarea,[contenteditable=true]'))continue;
     const h=e.boundingClientRect.height,cs=getComputedStyle(g),contentH=h-parseFloat(cs.paddingTop||0)-parseFloat(cs.paddingBottom||0)-parseFloat(cs.borderTopWidth||0)-parseFloat(cs.borderBottomWidth||0);
     if(!Number.isFinite(contentH)||contentH<20)continue;
     g.style.setProperty('--scene-render-height',Math.round(contentH)+'px');g.setAttribute(attr,'');marked.add(g);
    }
   },{root:sc,rootMargin:'1200px 0px',threshold:0});
  }
  const groups=[...list.children].filter(g=>g.matches('[data-message-group-id]'));
  if(groups.length<35){for(const g of [...marked])unmark(g);for(const g of watched)observer.unobserve(g);watched.clear();return;}
  // Exclude both ends so new streaming and pagination boundaries stay native.
  const next=new Set(groups.slice(3,-6));
  for(const g of [...watched])if(!next.has(g)){observer.unobserve(g);watched.delete(g);if(marked.has(g))unmark(g);}
  for(const g of next)if(!watched.has(g)){watched.add(g);observer.observe(g);}
 }
 function reset(){releaseReading();stopRender();if(sc){sc.removeEventListener('scroll',scroll);for(const e of ['wheel','touchstart','touchmove','touchend','touchcancel','pointerdown'])sc.removeEventListener(e,gesture);}sc=list=null;roomId='';}
 function sync(){
  const r=room();if(!r||(!comfort.keepReading&&!comfort.renderLite)||document.hidden){if(sc)reset();return;}
  if(r!==roomId||!sc?.isConnected||!list?.isConnected){reset();const found=find();if(!found)return;sc=found.sc;list=found.list;roomId=r;started=Date.now();freeUntil=started+3000;sc.addEventListener('scroll',scroll,{passive:true});for(const e of ['wheel','touchstart','touchmove','touchend','touchcancel','pointerdown'])sc.addEventListener(e,gesture,{passive:true});}
  if(!comfort.keepReading&&(generation||completeUntil||snapshot))releaseReading();if(completeUntil&&Date.now()>completeUntil){cancelRestore();}
  if(comfort.renderLite)render();else if(observer)stopRender();
 }
 for(const e of ['click','keydown'])document.addEventListener(e,allow,true);
 window.addEventListener('pagehide',reset);
 document.addEventListener('visibilitychange',()=>{try{sync();}catch{reset();}});
 return {noteSend,noteDone,noteLayerStart,noteLayerDone,shouldNotify,sync:()=>{try{sync();}catch{reset();}},status(){return comfort.keepReading?(sc?'스크롤 연결됨 · '+(lastResult||'답변 감지 대기'):'스크롤 영역 탐색 중'):'읽던 위치 유지 OFF';},renderStatus(){return comfort.renderLite?(observer?'최적화 적용 · '+marked.size+'개 메시지':'최적화 대기 또는 미지원'):'최적화 OFF';}};
})();

setInterval(()=>{perf77.sync();try{replyToast77.sync();}catch{}},700);
function historyUI(onLayout){
 const toggle=$('comfort-historyMore'),pick=$('historyPick'),size=$('historyLimit'),status=$('historyStatus');
 let changed=false;
 toggle.checked=comfort.historyMore===true;size.value=String([20,50,80].includes(Number(comfort.historyLimit))?Number(comfort.historyLimit):50);pick.hidden=!toggle.checked;
 const paint=()=>{if(!root||$('historyStatus')!==status)return;status.textContent=changed?'설정 적용을 위해 채팅방을 새로고침해 주세요.':historyGate.status();status.hidden=!toggle.checked||!status.textContent;};
 historyGate.subscribe(paint);
 function saveHistory(){try{sceneStore.setItem(comfortKey,JSON.stringify(comfort));historyGate.reset();changed=true;}catch{say('편의 설정 저장 실패');changed=true;}paint();onLayout?.();}
 toggle.onchange=()=>{comfort.historyMore=toggle.checked;pick.hidden=!toggle.checked;saveHistory();};
 size.onchange=()=>{comfort.historyLimit=Number(size.value);saveHistory();};
 paint();
}
function comfortUI(onLayout){historyUI(onLayout);const toastToggle=$('comfort-replyToast');toastToggle.checked=comfort.replyToast!==false;toastToggle.onchange=()=>{comfort.replyToast=toastToggle.checked;if(!comfort.replyToast)replyToast77.clear();try{sceneStore.setItem(comfortKey,JSON.stringify(comfort));}catch{say('편의 설정 저장 실패');}};const toastPick=$('replyToastPickOptions'),toastPickToggle=$('replyToastPickToggle');function refreshToastPick(){for(const b of toastPick.children){const selected=b.dataset.value===replyToastStyle();b.setAttribute('aria-pressed',String(selected));if(selected){$('replyToastPickName').textContent=b.querySelector('b').textContent;}}}function openToastPick(open){toastPick.hidden=!open;toastPickToggle.setAttribute('aria-expanded',String(open));placePanel();}refreshToastPick();toastPickToggle.onclick=()=>openToastPick(toastPick.hidden);for(const b of toastPick.children)b.onclick=()=>{const mode=b.dataset.value;if(!replyToastStyles.includes(mode))return;comfort.replyToastStyle=mode;try{sceneStore.setItem(comfortKey,JSON.stringify(comfort));}catch{say('편의 설정 저장 실패');}refreshToastPick();openToastPick(false);replyToast77.preview();};$('replyToast77preview').onclick=()=>replyToast77.preview();const guard=$('comfort-replyProtect');guard.checked=!!comfort.replyProtect;guard.onchange=()=>{comfort.replyProtect=guard.checked;try{sceneStore.setItem(comfortKey,JSON.stringify(comfort));}catch{say('편의 설정 저장 실패');}};const pick=$('foldPickOptions'),toggle=$('foldPickToggle');function refreshPick(){for(const b of pick.children){const selected=b.dataset.value===foldStyle();b.setAttribute('aria-pressed',String(selected));if(selected){$('foldPickName').textContent=b.querySelector('b').textContent;$('foldPickDesc').textContent=b.querySelector('small').textContent;}}}function openPick(open){pick.hidden=!open;toggle.setAttribute('aria-expanded',String(open));placePanel();}refreshPick();toggle.onclick=()=>openPick(pick.hidden);for(const b of pick.children)b.onclick=()=>{comfort.foldStyle=b.dataset.value;try{sceneStore.setItem(comfortKey,JSON.stringify(comfort));}catch{say('편의 설정 저장 실패');}paintFoldButton();refreshPick();openPick(false);requestAnimationFrame(checkFoldButton);};for(const k of ['expand','fold','draft']){$('comfort-'+k).checked=!!comfort[k];$('comfort-'+k).onchange=()=>{comfort[k]=$('comfort-'+k).checked;try{sceneStore.setItem(comfortKey,JSON.stringify(comfort));}catch{say('편의 설정 저장 실패');}comfortScan();if(k==='draft'&&comfort.draft){draftRestore();if(ce&&cr&&room()===cr&&!draftRead(cr)&&counterText(ce))draftWrite(cr,counterText(ce));}};}}

const nativeSend=WebSocket.prototype.send;
WebSocket.prototype.send=function(data){
 try{infoObserveSocket(this);}catch{}
 const sendOriginal=()=>{const sent=nativeSend.apply(this,arguments);try{replyToast77.sent(data,this);}catch{}try{perf77.noteSend(data,this);}catch{}try{draftSent(data,this);}catch{}return sent;};
 let result;
 try{result=sceneWire(data,room(),currentSendSettings());}catch(_){say('지침 처리 오류 · 원문 전송');}
 if(result?.skip){say('지침 생략 · 길이 제한');return sendOriginal();}
 if(!result)return sendOriginal();
 const sent=nativeSend.call(this,result.data);
 try{replyToast77.sent(data,this);}catch{}try{perf77.noteSend(data,this);}catch{}try{draftSent(data,this);}catch{}
 try{remember(result.record);}catch(_){say('전송 기록 저장 실패 · 현재 페이지에서만 유지');queueClean();return sent;}queueClean();
 say(result.tier===2?'초압축 지침 전송 시도':result.short?'압축 지침 전송 시도':'지침 전송 시도');return sent;
};
window.addEventListener('copy',e=>{const sel=window.getSelection();if(!sel||!e.clipboardData)return;const text=sel.toString();let out=text;for(const r of records()){out=out.split(r.full).join(r.original);if(out.includes(r.original+'\n\n'+r.suffix))out=out.split(r.original+'\n\n'+r.suffix).join(r.original);}if(out!==text){e.clipboardData.setData('text/plain',out);e.preventDefault();}},true);
try{const cb=navigator.clipboard,write=cb.writeText.bind(cb);cb.writeText=text=>write(strip(String(text)));}catch{}
// Coalesce DOM changes; no continuous full-document cleaning.
let cleanTimer=0;
function queueClean(){if(cleanTimer||document.hidden)return;cleanTimer=setTimeout(()=>{cleanTimer=0;if(room()&&!document.hidden){clean();cleanWire();}},350);}
function cleanWire(){
 for(const a of document.querySelectorAll('[data-message-group-id] a[title^="SCENE_CTRL_V1 "]')){
 if(a.closest(sceneExcluded)||a.closest(sceneAssistant)||a.textContent.trim())continue;
 if(a.getAttribute('href')!=='#')continue;
 if(a.style.getPropertyValue('display')!=='none')a.style.setProperty('display','none','important');
 }
 // Literal fallback only for exact locally recorded suffixes in user messages.
 const list=records();
 for(const el of document.querySelectorAll(sceneUser)){
 if(el.closest(sceneExcluded)||el.closest(sceneAssistant))continue;
 for(const r of list){const tail=r.full.slice(r.original.length).trim();if(!tail.startsWith('[ ](# "SCENE_CTRL_V1 '))continue;
 for(const node of el.querySelectorAll('p,span,div')){if(node.closest(sceneExcluded)||node.textContent.trim()!==tail||node.dataset.sceneHidden==='1')continue;node.dataset.sceneHidden='1';node.style.setProperty('display','none','important');}
 }
 }
}
// Only run the existing cleaners when a message may actually have changed.
const cleanMessageSelector='[data-message-group-id],.wrtn-markdown,'+sceneUser;
const cleanIgnoredSelector='[contenteditable],textarea,input,select,[role=dialog],#scene-count,#scene-controller-host,.scene-write-pill';
function cleanElement(node){return node?.nodeType===1?node:node?.parentElement||null;}
function cleanIgnored(el){return !!el?.closest(cleanIgnoredSelector);}
function cleanMessageChanged(m){
 const target=cleanElement(m.target);
 if(!target||cleanIgnored(target))return false;
 if(target.closest(cleanMessageSelector))return true;
 if(m.type!=='childList')return false;
 for(const n of m.addedNodes){
  const el=cleanElement(n);
  if(!el||cleanIgnored(el))continue;
  if(el.matches(cleanMessageSelector)||el.querySelector(cleanMessageSelector))return true;
 }
 return false;
}

// Compatibility safety net for message markup not recognized by the narrow selector.
// Keep all old cleaners intact. Never scan the full document repeatedly while typing.
let cleanLastInput=0,cleanFallbackAt=0,cleanFallbackTimer=0,cleanFallbackDirty=false;
function cleanTyping(e){
 const el=cleanElement(e.target);
 if(el?.closest('.__chat_input_textarea,textarea,[contenteditable=true]')&&!el.closest('[data-message-group-id],[role=dialog]'))cleanLastInput=Date.now();
}
document.addEventListener('beforeinput',cleanTyping,true);
document.addEventListener('input',cleanTyping,true);
function cleanPossibleInstruction(n){
 const el=cleanElement(n);
 if(!el||cleanIgnored(el))return false;
 if(el.matches('a[title^="SCENE_CTRL_V1 "]')||el.querySelector('a[title^="SCENE_CTRL_V1 "]'))return true;
 const raw=String(n.nodeType===3?n.data:el.textContent||'');
 if(raw.includes('SCENE_CTRL_V1'))return true;
 if(!raw||raw.length>30000)return false;
 const compact=sceneCompact(raw);
 return sceneStarts.some(p=>compact.includes(p));
}
function cleanUnclassified(m){
 const el=cleanElement(m.target);
 if(!el||cleanIgnored(el)||cleanMessageChanged(m))return false;
 if(m.type==='characterData')return true;
 return [...m.addedNodes,...m.removedNodes].some(n=>{const e=cleanElement(n);return e&&!cleanIgnored(e);});
}
function cleanFallback(){
 cleanFallbackDirty=true;
 if(cleanFallbackTimer)return;
 const drain=()=>{
  cleanFallbackTimer=0;
  if(!cleanFallbackDirty||document.hidden||!room())return;
  const delay=Math.max(0,900-(Date.now()-cleanLastInput),1800-(Date.now()-cleanFallbackAt));
  if(delay>0){cleanFallbackTimer=setTimeout(drain,delay+25);return;}
  cleanFallbackDirty=false;cleanFallbackAt=Date.now();queueClean();
 };
 cleanFallbackTimer=setTimeout(drain,900);
}

const observer=new MutationObserver(changes=>{
 let direct=false,unknown=false;
 for(const m of changes){
  if(cleanMessageChanged(m)){direct=true;continue;}
  if(!cleanUnclassified(m))continue;
  unknown=true;
  if(m.type==='characterData'?cleanPossibleInstruction(m.target):[...m.addedNodes].some(cleanPossibleInstruction))direct=true;
 }
 if(direct)queueClean();
 else if(unknown)cleanFallback();
 if(changes.some(m=>m.type==='childList'&&[...m.addedNodes,...m.removedNodes].some(n=>n.nodeType===1&&(n.matches('textarea,[role=dialog]')||n.querySelector('textarea')))))queueNote();
});observer.observe(document.body,{subtree:true,childList:true,characterData:true});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){queueClean();queueNote();if(cleanFallbackDirty)cleanFallback();}});
const VERSION='0.9.5', UPDATE_URL='https://raw.githubusercontent.com/qwerty1816/scene-controller/main/scene-controller.user.js';
const RELEASE_NOTES=[["🛠️ 지침 경량화 및 안정성 보완","강도와 핵심은 유지하면서 전송 지침을 더 간결하게 다듬었어요."],["👑 로판·시대물 연출 추가","세계관과 시대에 어울리는 연출을 돕고, 설정의 일관성을 유지하도록 보조해요."],["💌 타임캡슐 정리","보관함 화면을 더 깔끔하게 정리했어요."]];
let noticeOverlay=null,noticeRoom='',noticeStarted=Date.now();
const noticeSeen=new Set();
const noticePending=new Map();
function noticeBegin(r){if(!r)return;noticePending.delete(r);noticePending.set(r,Date.now());while(noticePending.size>16)noticePending.delete(noticePending.keys().next().value);}
function noticeEnd(r){if(r)noticePending.delete(r);}
function noticeIdle(){
 if(document.hidden||!host?.isConnected||!room()||noticeOverlay||document.getElementById('scene-release-0898'))return false;
 if(root?.getElementById('panel')&&!root.getElementById('panel').hidden)return false;
 const e=composer(),active=document.activeElement;
 if(!e||active===e||e.contains(active)||active?.matches?.('input,textarea,[contenteditable=true]'))return false;
 if(counterText(e).trim())return false;
 const pending=noticePending.get(room());
 if(pending&&Date.now()-pending<600000)return false;
 if([...document.querySelectorAll('main button')].some(b=>b.getClientRects().length&&!b.disabled&&/생성\s*(?:중단|취소)|답변\s*(?:중단|취소)|응답\s*(?:중단|취소)|전송\s*중단|stop generating|stop generation|^중단$/i.test((b.getAttribute('aria-label')||b.title||b.textContent||'').trim())))return false;
 return !document.querySelector('dialog[open],[aria-modal="true"]');
}
function noticeAlready(key){if(noticeSeen.has(key))return true;try{if(sceneStore.getItem(key)==='1'){noticeSeen.add(key);return true;}return false;}catch{return false;}}
function markNotice(key){noticeSeen.add(key);try{sceneStore.setItem(key,'1');}catch{}}
function showNotice(){
 const v=VERSION,notes=RELEASE_NOTES,key='crack.scene.release.seen.'+VERSION;
 if(!notes.length||noticeOverlay||!document.body||document.hidden||!room()||noticeAlready(key)||!noticeIdle())return false;
 const overlay=document.createElement('div');overlay.id='scene-release-0898';overlay.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:auto';const sr=overlay.attachShadow({mode:'open'});
 sr.innerHTML=`<style>
 :host{font:14px system-ui,-apple-system,sans-serif;color:#58446e}*{box-sizing:border-box}.back{position:absolute;inset:0;background:#17121dbb;display:grid;place-items:center;padding:14px;overscroll-behavior:contain}.card{width:min(360px,100%);max-height:88vh;max-height:88dvh;display:flex;flex-direction:column;background:#f3eff9;border:1px solid #e9e0f1;border-radius:22px;padding:16px;box-shadow:0 8px 32px #0005;overflow:hidden}.head{display:flex;align-items:center;gap:10px;flex:none}.brand{display:grid;place-items:center;width:47px;height:47px;flex:none;background:#987bb9;border-radius:13px;font-size:26px}.titles{flex:1;min-width:0}.titles b{display:block;font-size:19px;line-height:1.35}.titles small{display:block;color:#9377b1;font-size:12px;margin-top:3px}.x{border:0;background:none;color:#9880af;font:24px system-ui;cursor:pointer;padding:4px}.scroll{margin:16px 0 0;border-top:1px solid #ded0e9;overflow:auto;min-height:0;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y}.heading{font-size:17px;font-weight:700;margin:14px 0 10px}.items{background:#eae2f3;padding:12px;border-radius:15px}.item+.item{border-top:1px solid #dacde7;padding-top:13px;margin-top:13px}.item b{display:block;font-size:14px;line-height:1.5}.item.maker-note{border:0;background:#e0d5ed;border-radius:12px;padding:12px}.item.maker-note p{color:#58446e}.item p{font-size:13px;line-height:1.6;color:#7d6a91;margin:6px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}.actions{flex:none}.ok,.later{flex:none;display:block;width:100%;border:0;text-align:center;font:600 14px system-ui;padding:12px 8px;border-radius:11px;text-decoration:none;cursor:pointer}.ok{background:#997bb9;color:white;margin-top:12px}.later{margin-top:8px;background:transparent;border:1px solid #d9cae8;color:#806b99;font-weight:400}.foot{text-align:center;color:#987fae;font-size:11px;margin-top:12px;flex:none}
 </style><div class="back"><section class="card" role="dialog" aria-modal="true" aria-labelledby="notice-title"><header class="head"><div class="brand">🎬</div><div class="titles"><b id="notice-title">서사컨트롤러</b><small class="subtitle"></small></div><button type="button" class="x" aria-label="닫기">×</button></header><div class="scroll"><div class="heading">✦ 업데이트 내용</div><div class="items"></div></div><div class="actions"></div><div class="foot">🌙 Only 랙시 ✧</div></section></div>`;
 sr.querySelector('.subtitle').textContent='v'+v+' 업데이트가 완료됐어요! 💜';
 const items=sr.querySelector('.items');
 for(const [title,body] of (notes.length?notes:[['새 버전이 출시됐어요.','']])){const item=document.createElement('div'),b=document.createElement('b');item.className='item';b.textContent=/^(📌|🌶️|🛠️|💜|🎭|🖤|💞|🎬|🪖|🎥)/u.test(title)?title:'✦ '+title;if(title.startsWith('🌶️'))item.classList.add('maker-note');item.append(b);if(body){const p=document.createElement('p');p.textContent=body;item.append(p);}items.append(item);}
 const close=()=>{markNotice(key);if(noticeOverlay===overlay)noticeOverlay=null;overlay.remove();};
 const actions=sr.querySelector('.actions'),primary=document.createElement('button');primary.className='ok';primary.type='button';primary.textContent='확인 💜';
 primary.addEventListener('click',close);actions.append(primary);
 sr.querySelector('.x').addEventListener('click',close);sr.querySelector('.back').addEventListener('click',e=>{if(e.target===sr.querySelector('.back'))close();});
 for(const name of ['pointerdown','pointerup','mousedown','mouseup','click','touchstart','touchend','keydown'])overlay.addEventListener(name,e=>{e.stopPropagation();if(name==='keydown'&&e.key==='Escape')close();});
 document.body.append(overlay);noticeOverlay=overlay;noticeRoom=room();return true;
}
function noticeTick(){
 if(!RELEASE_NOTES.length)return;
 if(noticeOverlay&&(!room()||room()!==noticeRoom||document.hidden||noticeAlready('crack.scene.release.seen.'+VERSION))){noticeOverlay.remove();noticeOverlay=null;}
 if(Date.now()-noticeStarted<1200||document.hidden||noticeOverlay)return;
 if(!noticeAlready('crack.scene.release.seen.'+VERSION))showNotice();
}

// Permanent time capsule archive; shared legacy storage is preserved.
let _q1;const _qx=()=>_q1??=({
"capsule-2.webp":"data:image/webp;base64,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",
"capsule-0.webp":"data:image/webp;base64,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",
"capsule-1.webp":"data:image/webp;base64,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",
"capsule-5.webp":"data:image/webp;base64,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",
"warn-1.webp":"data:image/webp;base64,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",
"warn-0.webp":"data:image/webp;base64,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",
"capsule-3.webp":"data:image/webp;base64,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",
"warn-2.webp":"data:image/webp;base64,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",
"capsule-4.webp":"data:image/webp;base64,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",
});
const _q13=src=>_qx()[String(src).replace(/^assets\//,"")]||"";
const _q1m=html=>html.replace(/src="assets\/([^"]+)"/g,(_,name)=>"src=\""+_q13(name)+"\"");
const _q2=":host{color-scheme:light;--ink:#513660;--muted:#766283;--purple:#885da9;--deep:#70498e;--lav:#e5d5f0;--bg:#f4edf9;--surface:#fcf8ff;--line:#dcd0e9;--red:#ae5068;--shadow:0 16px 50px #68499120;font-family:-apple-system,BlinkMacSystemFont,\"Noto Sans KR\",\"Apple SD Gothic Neo\",\"Malgun Gothic\",sans-serif}*{box-sizing:border-box}:host{margin:0;background:radial-gradient(ellipse at 13% 0%,#f0dcf4,transparent 42%),radial-gradient(ellipse at 90% 20%,#f8dee4,transparent 36%),#f4eff8;color:var(--ink);font-size:16px;line-height:1.55;min-height:100vh}button,input,textarea,select{font:inherit;color:inherit}button,select{cursor:pointer}button{border:0;border-radius:12px;padding:11px 16px;font-weight:650;background:var(--purple);color:white;transition:background .15s,transform .15s;min-height:42px}button:hover{filter:brightness(.97)}button:active{transform:translateY(1px)}button:disabled{opacity:.48;cursor:not-allowed;transform:none}button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #b38fd5;outline-offset:2px}.ghost{background:#e9dff2;color:var(--ink);border:1px solid #d6c5e6}.danger{color:#9c3555;background:#f7e2ea;border:1px solid #ebc6d3}.red{background:var(--red)}.small,small{font-size:12px;color:var(--muted)}.sandbox{max-width:780px;margin:24px auto 16px;padding:0 14px}.demohead{display:flex;align-items:center;gap:8px;font-weight:800;font-size:14px;flex-wrap:wrap}.demohead .small{margin-left:auto;font-weight:500}.preview-dot{background:#9b72ba;width:9px;height:9px;border-radius:50%}.test-controls{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin-top:10px;background:#ffffffa8;border:1px solid #e4d8ed;padding:12px;border-radius:16px}.test-controls label{flex:1;min-width:145px;font-size:12px;display:block}.test-controls button{font-size:13px;padding:8px}.shell{max-width:750px;margin:0 auto 48px;background:var(--bg);border:1px solid #d9c6e8;border-radius:25px;box-shadow:var(--shadow);overflow:hidden}header{position:relative;display:flex;align-items:center;gap:15px;padding:20px 22px;background:linear-gradient(120deg,#e2c8f2,#f0e4f9 70%);border-bottom:1px solid var(--line);min-height:102px}.logo{font-size:29px;background:linear-gradient(140deg,#b79ad5,#8f65af);width:58px;height:58px;display:grid;place-items:center;border-radius:19px;box-shadow:0 4px 10px #8e62b02a;position:relative}.brand{flex:1;z-index:1}.brand h1{margin:0;font-size:23px;letter-spacing:-.8px}.brand span{font-size:12px;letter-spacing:1.4px;font-weight:750;color:#79598d}.close{position:absolute;top:5px;right:7px;background:transparent;color:#755a85;padding:6px;min-height:30px;font-size:22px}nav{display:flex;gap:5px;padding:10px;background:#e8dbf2;border-bottom:1px solid #ddcde9}nav button{flex:1;font-size:14px;line-height:1.25;padding:11px 5px;background:transparent;color:#624476;border:1px solid transparent;min-width:0}nav button.active{background:#8a60ae;color:#fff;box-shadow:0 3px 8px #6c448d26}#main{padding:20px;min-height:330px}footer{text-align:center;padding:14px 10px;color:#806b92;font-size:12px;border-top:1px solid var(--line)}h2,h3,h4,p{margin:0}h2{font-size:23px;line-height:1.3;letter-spacing:-.55px}h3{font-size:18px;line-height:1.4}h4{font-size:15px}p+p{margin-top:8px}.subtitle{color:var(--muted);margin-top:5px;font-size:14px}.section{margin-bottom:16px}.panel{background:#fdfaff;border:1px solid #e3d7ed;padding:17px;border-radius:17px;margin:12px 0;box-shadow:0 3px 10px #8b6ca508}.panel.tint{background:#eaddf4;border-color:#d9c7e8}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.spread{justify-content:space-between}.grow{flex:1}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.actions>*{flex:1}.wide{width:100%}.card-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.option-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.choice{background:#f5edf9;color:var(--ink);border:1px solid #dfcfe9;border-radius:12px;padding:9px;min-height:40px;line-height:1.35;font-size:14px;position:relative}.choice.active{border:2px solid #9567b9;background:#e2cff1;box-shadow:0 1px 4px #9567b925}.choice img{width:100%;height:auto;aspect-ratio:1.28;object-fit:contain;border-radius:8px;display:block;margin-bottom:5px}.choice.active:after{content:\"✓\";position:absolute;right:5px;top:4px;border-radius:50%;background:#8658aa;color:white;font-size:11px;width:19px;height:19px;display:grid;place-items:center}.pills{display:flex;flex-wrap:wrap;gap:6px}.pills button{flex:1 1 auto}.field{display:block;margin:12px 0 5px;font-weight:700;font-size:14px}.field:first-child{margin-top:0}input:not([type=checkbox]):not([type=color]),select,textarea{width:100%;border:1px solid #cdb9df;border-radius:10px;padding:10px 12px;background:#fffaff;color:#4f355e;min-height:42px;outline-offset:1px}textarea{resize:vertical;min-height:85px;line-height:1.55}input::placeholder,textarea::placeholder{color:#937da2}input[type=color]{width:40px;height:40px;border:1px solid #cdb9df;border-radius:50%;padding:3px;background:white;cursor:pointer}.stepper{display:flex;gap:5px;margin:18px 0}.stepper button{background:transparent;color:#6d4d84;font-size:12px;flex:1;padding:3px;display:grid;justify-items:center;gap:5px;line-height:1.3}.stepper i{font-style:normal;display:grid;place-items:center;width:31px;height:31px;border-radius:50%;background:#e4d3ef;color:#6d4d84;font-weight:750}.stepper .active i{background:#8b60ad;color:white}.stepper .done i{background:#c3a7dc}.progress{height:4px;background:#e1d1eb;border-radius:99px;margin-top:-9px;overflow:hidden}.progress div{height:100%;background:#9970b9}.room-line{display:flex;gap:10px;justify-content:space-between;align-items:center;background:#e7d8f1;padding:8px 11px;border-radius:11px;font-size:13px;color:#684680;margin:12px 0}.room-line b{font-weight:750}.hero-card{background:#efe5f7;border:1px solid #e5d6f1;border-radius:21px;text-align:center;padding:18px;color:#76568d}.hero-card img{width:100%;border-radius:15px;display:block;aspect-ratio:1.5;object-fit:contain;background:#f5e5ea}.hero-card h2{font-family:Georgia,serif;font-size:33px;color:#9764aa;font-weight:700;margin:12px 0}.hero-card p{font-size:15px;line-height:1.7;margin:12px 0}.hero-card .stars{letter-spacing:8px;color:#ac8bc0;margin-bottom:12px}.hero-card .sign{font-size:13px;color:#8b6b9e}.tile{background:#fcf8ff;border:1px solid #e1d0eb;border-radius:15px;padding:11px;min-width:0}.tile img,.art{display:block;width:100%;object-fit:contain;border-radius:12px;background:#f7effa}.tile img{aspect-ratio:1.27}.tile h4{margin:7px 0;overflow-wrap:anywhere}.tile .actions{gap:5px;margin-top:9px}.tile .actions button{font-size:12px;padding:7px;min-height:36px}.tag{display:inline-block;padding:4px 8px;border-radius:8px;background:#e6d6f1;color:#694484;font-size:12px;font-weight:750}.tag.open{background:#dcebe1;color:#456d54}.tag.ready{background:#f2e4c1;color:#855c25}.tag.free{background:#f4dce8;color:#985775}.empty{text-align:center;padding:26px;background:#f8f1fb;border:1px dashed #d7c2e7;border-radius:17px;color:#80628f}.empty img{max-width:155px;object-fit:contain;mix-blend-mode:multiply;border-radius:15px}.menu-tile{display:flex;width:100%;gap:13px;align-items:center;background:#fcf7ff;border:1px solid #e2d3ed;color:var(--ink);text-align:left;margin-top:12px;padding:14px}.menu-tile img{width:80px;height:70px;object-fit:contain;border-radius:10px}.menu-tile span{flex:1}.menu-tile strong{display:block;font-size:16px}.menu-tile small{display:block;margin-top:4px}.swatches{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}.swatch{height:36px;width:36px;min-height:36px;padding:0;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #cdb9df;color:#492d5d;text-shadow:0 0 2px #fff;font-weight:900}.swatch.on{box-shadow:0 0 0 2px #895da9}.art-preview{border:1px solid #e0d2ec;border-radius:16px;background:#fbf5fd;text-align:center;overflow:hidden;margin:10px 0}.art-preview canvas{width:100%;max-height:300px;object-fit:contain;display:block}.art-preview img{width:100%;max-height:320px;object-fit:contain;display:block}.art-preview small{display:block;padding:8px;background:#f2e9f7}.card-live{position:relative;max-width:500px;margin:0 auto}.card-live canvas{width:100%;display:block;border-radius:12px}.step-back{margin-bottom:8px;font-size:13px}.notice{padding:10px 12px;background:#f0e6f6;color:#6a4c7e;border-radius:10px;font-size:13px;margin:9px 0}.radio-card{display:block;text-align:left;background:#f9f1fc;border:1px solid #e0cde9;color:var(--ink);padding:11px 12px;width:100%;margin:6px 0;border-radius:12px}.radio-card b{display:block}.radio-card small{display:block;font-weight:400;font-size:13px}.radio-card.active{background:#e4d0f2;border:2px solid #976bb9}.radio-card.active b:before{content:\"● \";color:#885aa8}.radio-card:not(.active) b:before{content:\"○ \";color:#a68ab7}.settings-row{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid #e8dced;padding:13px 0}.settings-row:last-child{border-bottom:0}.switch{width:46px;height:26px;flex-shrink:0;border-radius:22px;background:#c7b7d6;position:relative;appearance:none;cursor:pointer;transition:background .15s}.switch:checked{background:#9466b9}.switch:after{content:\"\";position:absolute;width:20px;height:20px;top:3px;left:3px;background:white;border-radius:50%;box-shadow:0 1px 4px #62447933;transition:transform .15s}.switch:checked:after{transform:translateX(20px)}.overlay{position:fixed;inset:0;z-index:20;background:#2f1f42a8;display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(4px)}.overlay[hidden]{display:none}.dialog{position:relative;background:#f3eaf8;border:1px solid #dec9ec;border-radius:22px;padding:17px;width:min(100%,520px);max-height:94vh;overflow:auto;box-shadow:0 22px 80px #21132c50}.dialog .hero-card{padding:7px;border:0}.dialog .x{position:sticky;z-index:2;top:0;float:right;background:#fff9;color:#654574;padding:3px 10px;min-height:32px;border-radius:50%}.dialog .warning-art{display:block;width:100%;max-height:255px;object-fit:contain;border-radius:14px}.center{text-align:center}.countdown{padding:13px;background:#e6d3f1;border-radius:13px;margin:14px 0;color:#6f4689}.countdown strong{display:block;font-size:32px}.timeline{border-left:2px solid #d4bce8;padding-left:18px;margin-left:7px}.timeline article{position:relative;padding:0 0 14px}.timeline article:before{content:\"\";position:absolute;left:-24px;top:8px;background:#a37ac4;width:10px;height:10px;border-radius:50%}.comparison{display:grid;grid-template-columns:1fr 1fr;gap:9px}.comparison>div{padding:12px;border-radius:13px;background:#faf6fc;border:1px solid #e3d4ed;min-width:0;overflow-wrap:anywhere}.comparison>div:nth-child(2){background:#e9d9f2}.comparison p{white-space:pre-wrap;margin:7px 0 12px}.comparison label{font-size:13px;display:block;margin-top:10px}.animation{position:relative;text-align:center;overflow:hidden}.animation img{width:min(100%,330px);border-radius:20px;animation:magic 1.5s ease both}.animation .sparkles{position:absolute;inset:10% 0;color:#f0ad5f;font-size:26px;pointer-events:none;animation:spark 1.5s ease both}@keyframes magic{0%{transform:scale(.93);filter:brightness(1)}45%{transform:scale(1.07);filter:brightness(1.14)}100%{transform:scale(1);filter:brightness(1)}}@keyframes spark{0%{opacity:0;transform:scale(.6)}55%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1.5)}}#toast{position:fixed;z-index:30;bottom:24px;left:50%;transform:translateX(-50%);border-radius:10px;background:#5d3c75;color:white;padding:10px 16px;opacity:0;pointer-events:none;transition:opacity .2s;max-width:90%;text-align:center}#toast.show{opacity:1}.formblock{white-space:pre-wrap;overflow-wrap:anywhere}.disabled-note{font-size:12px;color:#795e8b}.sort{width:auto!important;min-width:130px}.split-title{display:flex;justify-content:space-between;align-items:center;gap:8px}.preview-actions{padding-top:8px}.cap-deco{font-size:22px;position:absolute;bottom:10%;left:16%;letter-spacing:14px;color:#b18bd3;text-shadow:0 1px 2px white}.cap-live{position:relative}.cap-live img{mix-blend-mode:multiply}.red-label{color:#a34b64}.home-illustration{width:100px;border-radius:15px;object-fit:contain;mix-blend-mode:multiply}.compact{padding:7px 10px;min-height:34px;font-size:13px}@media(max-width:600px){:host{background:#f2e9f8}.sandbox{margin:12px auto 9px;padding:0 9px}.shell{margin:0 7px 24px;border-radius:19px}header{padding:15px 13px;gap:10px;min-height:90px}.brand h1{font-size:20px}.logo{width:47px;height:47px;font-size:24px}nav{padding:7px 5px;gap:3px}nav button{font-size:11px;padding:10px 2px;white-space:normal;min-height:40px}#main{padding:13px}.panel{padding:12px}.hero-card{padding:13px}.hero-card h2{font-size:29px}.hero-card p{font-size:14px}.card-grid{gap:8px}.tile{padding:8px}.tile h4{font-size:14px}.option-grid{gap:6px}.choice{padding:7px;font-size:12px}.comparison>div{padding:8px}.comparison textarea{min-height:105px}.dialog{padding:12px}.dialog .hero-card p{margin:9px 0}.test-controls{padding:8px}.test-controls label{min-width:130px}.test-controls button{width:100%}h2{font-size:21px}.demohead .small{margin-left:0}.stepper button{font-size:11px}}@media(prefers-reduced-motion:reduce){*{animation-duration:.001s!important;transition-duration:.001s!important}}\x0a.panel-close{position:absolute;right:7px;top:7px;border-radius:50%;background:#fff9;color:#684681;min-height:30px;width:30px;padding:0;font-size:20px;z-index:3}.warning-art{mix-blend-mode:multiply}.dialog .warning-art{max-height:225px}.dialog .hero-card img{mix-blend-mode:normal}.panel .row>img{max-width:120px;max-height:100px;object-fit:contain;border-radius:10px}#launcher{position:fixed;bottom:30px;right:22px;width:64px;height:64px;border-radius:50%;font-size:29px;background:linear-gradient(140deg,#b79ad5,#8f65af);box-shadow:0 8px 18px #58377855;z-index:5;display:grid;place-items:center}#launcher[hidden],.shell[hidden]{display:none}.brand{padding-right:9px}nav button{min-width:0}.choice.active:after{right:3px;top:3px;width:15px;height:15px;font-size:9px}.art-preview.card-live canvas{max-height:none}.panel .option-grid{margin-top:7px}@media(max-width:600px){.panel-close{right:4px;top:4px;width:24px;min-height:24px;font-size:17px}.hero-card h2{font-size:28px}.art-preview canvas{max-height:240px}}\x0a\x0a:host{display:block;min-height:0;background:transparent;font-size:13px;line-height:1.5;color:var(--ink)}[hidden]{display:none!important}#main{min-height:0;padding:0}button{font-size:12px;padding:9px 8px;min-height:39px}h2{font-size:19px}h3{font-size:16px}.subtitle{font-size:12px}.panel{padding:11px;margin:9px 0}.room-line{font-size:11px}.hero-card{padding:10px}.hero-card h2{font-size:24px}.hero-card p{font-size:13px;line-height:1.6}.option-grid,.card-grid{gap:6px}.menu-tile{gap:7px;padding:9px}.menu-tile img{width:58px;height:58px}.menu-tile strong{font-size:13px}.stepper button{font-size:10px;padding:5px 2px}.dialog{width:min(100%,460px);max-height:90dvh}.overlay{z-index:2147483646}.field{font-size:13px}input,textarea,select{font-size:16px}#toast{z-index:2147483647}.preview-actions{grid-template-columns:1fr}.tile .actions{flex-direction:column}.tile .actions button{width:100%}.tile h4{overflow-wrap:anywhere}.hero-card p,.notice{overflow-wrap:anywhere}";
function _q1y(obj){
 if(!["scene-holiday-test","scene-timecapsule-v1"].includes(obj?.format)||obj.version!==1||!obj.db?.rooms||typeof obj.db.rooms!=="object")return false;
 const safeId=x=>typeof x==="string"&&/^[a-z0-9-]{1,80}$/i.test(x);
 const safeDate=x=>typeof x==="string"&&(!x||/^\d{4}-\d{2}-\d{2}$/.test(x));
 const color=x=>typeof x==="string"&&/^#[a-f0-9]{6}$/i.test(x);
 const num=(x,n)=>Number.isInteger(x)&&x>=0&&x<n;
 const strings=(o,keys)=>keys.every(k=>typeof o[k]==="string");
 const _qy=g=>g&&safeId(g.id)&&Array.isArray(g.items)&&g.items.every(i=>i&&strings(i,["name","detail"]))&&num(g.preset,6)&&num(g.cardDesign,6)&&num(g.shape,6)&&num(g.pattern,10)&&num(g.ribbon,6)&&color(g.color)&&color(g.ribbonColor)&&Array.isArray(g.decos)&&g.decos.every(x=>typeof x==="string")&&strings(g,["title","to","from","message","draft","original","mode","length","pov","delivery","customDelivery","cardInclude"])&&safeDate(g.created)&&safeDate(g.updated);
 const _qb=c=>c&&safeId(c.id)&&num(c.design,6)&&color(c.color)&&strings(c,["title","partner","relation","worldDate","memory","dialogue","feeling","letter","wish","seal","deco","status"])&&safeDate(c.due)&&safeDate(c.created)&&safeDate(c.sealedAt)&&safeDate(c.openedAt)&&Array.isArray(c.records)&&c.records.every(r=>r&&typeof r==="object"&&Object.values(r).every(x=>typeof x==="string"))&&(!c.events||Array.isArray(c.events)&&c.events.every(r=>r&&typeof r==="object"&&Object.values(r).every(x=>typeof x==="string")));
 return Object.keys(obj.db.rooms).length<1000&&Object.entries(obj.db.rooms).every(([id,r])=>/^[a-f0-9]{24}$/i.test(id)&&r&&Array.isArray(r.gifts)&&r.gifts.every(_qy)&&Array.isArray(r.caps)&&r.caps.every(_qb)&&(!r.giftDraft||_qy(r.giftDraft))&&(!r.capDraft||_qb(r.capDraft))&&(!r.label||typeof r.label==="string"));
}
function _q1e(S,actualRoom,onLayout){
 S.innerHTML="<style>"+_q2+` 
.cap-scope .pills{display:grid;grid-template-columns:1fr 1fr;gap:2px;background:#e5d9ef;border-radius:12px;padding:3px}
.cap-scope .choice{border:0;background:transparent;min-height:34px;border-radius:9px;padding:6px 3px;color:#735c87}
.cap-scope .choice.active{background:#9273b0;color:white;box-shadow:none}
.cap-scope .choice.active:after,.cap-filters .choice.active:after{display:none}
.cap-filters{margin:8px 0}.cap-filters .pills{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px}
.cap-filters .choice{font-size:11px;white-space:nowrap;min-height:30px;padding:5px 2px;border:1px solid transparent;border-radius:7px;background:transparent;color:#79658b;font-weight:600}
.cap-filters .choice.active{background:#e7d9f2;color:#68468b;border:1px solid #d6c3e8}
.cap-sort{margin:6px 0 9px;font-size:12px;gap:6px}.cap-sort .sort{font-size:12px;min-width:0;max-width:50%;padding:5px 24px 5px 8px;border-radius:8px;min-height:31px}
.archive-manage{margin:12px 0 2px;border-top:1px solid #dcd0e9}.archive-manage summary{list-style:none;display:flex;align-items:center;justify-content:space-between;padding:10px 3px;color:#79648e;font-size:12px;font-weight:600;cursor:pointer;min-height:35px}.archive-manage summary::-webkit-details-marker{display:none}.archive-manage summary:after{content:'⌄';font-size:17px}.archive-manage[open] summary:after{content:'⌃'}.management-body{padding:0 2px 6px}.management-body input{margin-bottom:7px}.management-body button{min-height:34px;font-size:12px}.management-body .small{margin:8px 0 0}
`+"</style><section id=\"main\"></section><div id=\"modal\" class=\"overlay\" hidden></div><div id=\"toast\" role=\"status\" aria-live=\"polite\"></div><input type=\"file\" id=\"import\" accept=\".json,application/json\" hidden>";
"use strict";
const $=s=>S.querySelector(s), $$=s=>Array.from(S.querySelectorAll(s));
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
const clone=x=>JSON.parse(JSON.stringify(x)), uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const rooms=[];
const _qk=["베이직 캡슐","윈터 스노우 캡슐","기프트 캡슐","플라워 캡슐","트래블 캡슐","드림 캡슐"];
const colorNames=["라벤더","핑크","하늘색","민트","골드","크림","블루그레이"];
const _qo=["#bda0db","#edb1c8","#a9c9e8","#a9cfbd","#f0d39a","#ded6cc","#8a9dbd"];
const _qd=["별빛","하트","꽃잎","비눗방울","없음"];
const _q1f=()=>({id:uid(),title:"",partner:"",relation:"",worldDate:"",memory:"",dialogue:"",feeling:"",letter:"",wish:"",design:0,color:_qo[0],deco:"별빛",seal:"날짜 봉인형",due:"",step:0,records:[],created:"",sealedAt:"",openedAt:"",status:"draft"});
const dataKey="crack.scene.collection.v1";
let db,loadedValue=null,readFailed=false;
try{loadedValue=localStorage.getItem(dataKey);db=JSON.parse(loadedValue||"null");
 if(loadedValue===null){try{const old=localStorage.getItem("crack.scene.holiday.test.20261220.v1");if(old){const candidate=JSON.parse(old);if(_q1y({format:"scene-holiday-test",version:1,db:candidate}))db=candidate;}}catch{}}
}catch{readFailed=true}

if(!db||!db.rooms||typeof db.rooms!=="object"||Array.isArray(db.rooms)){if(loadedValue!==null)readFailed=true;db={rooms:{},settings:{},seen:false,lastWarning:-1};}if(!Number.isInteger(db.lastWarning))db.lastWarning=-1;
const realRoom=actualRoom;
function refreshRooms(){rooms.splice(0,rooms.length);db.rooms[realRoom]??={gifts:[],caps:[],giftDraft:null,capDraft:null};for(const id of Object.keys(db.rooms)){if(!/^[a-f0-9]{24}$/i.test(id))continue;const data=db.rooms[id];if(!Array.isArray(data.gifts)||!Array.isArray(data.caps))continue;rooms.push({id,name:data.label||"채팅방 "+id.slice(-6)});}}
refreshRooms();
let room=realRoom,tab="capsule",view="home",_qn=0,_qb=null,_qh="전체",scope="current",sort="최신순",compareTab="비교하기",_q6=null,_q7=null,recordDraft=null,modalAction=null,animationTimer=null;
const save=()=>{try{
 if(readFailed){toast("기존 보관함을 읽지 못했어요. 데이터를 덮어쓰지 않으니 백업을 먼저 확인해 주세요.");return false}
 const current=localStorage.getItem(dataKey);
 if(current!==loadedValue){toast("다른 창에서 보관함이 변경됐어요. 백업한 뒤 새로고침해 주세요.");return false}
 const next=JSON.stringify(db);if(next!==loadedValue){localStorage.setItem(dataKey,next);loadedValue=next;}return true
 }catch{toast("저장 공간을 확인해 주세요.");return false}};
const roomData=()=>db.rooms[room], roomName=id=>db.rooms[id]?.label||(id===realRoom?"현재 방":rooms.find(r=>r.id===id)?.name||"다른 방");
const dateStr=d=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
function now(){return new Date()}
const today=()=>dateStr(now()), dot=d=>String(d||"").replace(/-/g,"."), days=(a,b)=>Math.round((Date.parse(b+"T00:00:00Z")-Date.parse(a+"T00:00:00Z"))/86400000);
function toast(s){const t=$("#toast");t.textContent=s;t.classList.add("show");clearTimeout(toast.tm);toast.tm=setTimeout(()=>t.classList.remove("show"),2300)}
const btn=(a,t,cls="ghost",extra="")=>"<button type=\"button\" class=\""+cls+"\" data-action=\""+a+"\" "+extra+">"+t+"</button>";
const field=(label,k,v,place="",rows=0)=>"<label class=\"field\">"+label+"</label>"+(rows?"<textarea data-field=\""+k+"\" rows=\""+rows+"\" placeholder=\""+esc(place)+"\">"+esc(v)+"</textarea>":"<input data-field=\""+k+"\" value=\""+esc(v)+"\" placeholder=\""+esc(place)+"\">");
const choice=(a,v,label,on,img="")=>"<button type=\"button\" data-action=\""+a+"\" data-value=\""+esc(v)+"\" aria-pressed=\""+String(on)+"\" class=\"choice "+(on?"active":"")+"\">"+(img?"<img src=\""+img+"\" alt=\"\">":"")+esc(label)+"</button>";
const pills=(a,vals,selected)=>"<div class=\"pills\">"+vals.map(v=>choice(a,v,v,v===selected)).join("")+"</div>";
const radio=(a,v,label,description,on)=>"<button type=\"button\" class=\"radio-card "+(on?"active":"")+"\" data-action=\""+a+"\" data-value=\""+esc(v)+"\"><b>"+esc(label)+"</b><small>"+esc(description)+"</small></button>";
const roomLine=()=>"";
const heading=(title,sub="")=>"<div class=\"section\"><h2>"+title+"</h2>"+(sub?"<p class=\"subtitle\">"+sub+"</p>":"")+"</div>";
const img=(kind,i,alt="")=>"<img src=\"assets/"+kind+"-"+i+".webp\" alt=\""+esc(alt)+"\">";
function steps(names,step,kind){return "<div class=\"stepper\">"+names.map((s,i)=>"<button type=\"button\" data-action=\""+kind+"-step\" data-value=\""+i+"\" class=\""+(i===step?"active":i<step?"done":"")+"\"><i>"+(i<step?"✓":i+1)+"</i>"+s+"</button>").join("")+"</div><div class=\"progress\"><div style=\"width:"+((step+1)*25)+"%\"></div></div>"}
function navSteps(kind,step){return "<div class=\"actions\">"+btn(kind+"-step","이전","ghost","data-value=\""+(step-1)+"\" "+(step===0?"disabled":""))+ (step<3?btn(kind+"-step","다음","primary","data-value=\""+(step+1)+"\""):btn("cap-seal","소중한 추억 봉인하기","primary"))+"</div>"}
let managementOpen=false;
function render(scroll=false){
 let html=view==="cap-edit"?_qf():view==="cap-compare"?comparePage():_qj();
 if(view==="home")html+=`<details class="archive-manage" ${managementOpen?"open":""}><summary>보관함 관리</summary><div class="management-body"><label class="field" for="roomLabel">현재 방 보관함 이름 (선택)</label><input id="roomLabel" maxlength="60" value="${esc(db.rooms[realRoom].label||"")}" placeholder="그남 이름 또는 방 이름"><button type="button" class="ghost wide" data-action="label-room">이름 저장</button><div class="actions">${btn("backup","백업 내보내기")}${btn("restore","백업 복원")}</div><p class="small">이 브라우저에만 저장돼요. 날짜 봉인은 암호화가 아니에요.</p></div></details>`;
 $("#main").innerHTML=_q1m(html);
 $(".archive-manage")?.addEventListener("toggle",e=>{managementOpen=e.target.open;onLayout(false)});
 onLayout(scroll);
}
function setTab(_t){closeModal();room=realRoom;tab="capsule";view="home";scope="current";managementOpen=false;render(true)}
function storeDraft(){if(view==="cap-edit"&&_qb){_qb.step=_qn;roomData().capDraft=clone(_qb);save()}}
function _q1w(c){_qb=c?clone(c):_q1f();_qn=c?.step??0;_qb.due||=dateStr(new Date(now().getTime()+365*864e5));view="cap-edit";storeDraft();render(true)}
function swatches(a,arr,selected){return "<div class=\"swatches\">"+arr.map((c,i)=>"<button type=\"button\" data-action=\""+a+"\" data-value=\""+c+"\" class=\"swatch "+(selected===c?"on":"")+"\" title=\""+(colorNames[i]||c)+"\" aria-label=\""+(colorNames[i]||c)+"\" style=\"background:"+c+"\">"+(selected===c?"✓":"")+"</button>").join("")+"<input type=\"color\" aria-label=\"직접 색상 지정\" data-color=\""+a+"\" value=\""+esc(selected)+"\"></div>"}
function listItems(kind){return scope==="all"?rooms.flatMap(r=>db.rooms[r.id][kind].map(x=>({x,r:r.id}))):roomData()[kind].map(x=>({x,r:room}))}
function sortSelect(caps){return "<select class=\"sort\" data-sort aria-label=\"정렬\">"+["최신순","오래된순",...(caps?["개봉일순"]:[])].map(x=>"<option "+(sort===x?"selected":"")+">"+x+"</option>").join("")+"</select>"}
async function copy(s){if(!s){toast("복사할 내용이 없어요.");return}try{await navigator.clipboard.writeText(s);toast("복사했어요!")}catch{const t=document.createElement("textarea");t.value=s;S.append(t);t.select();if(document.execCommand("copy"))toast("복사했어요!");else toast("텍스트를 선택해서 복사해 주세요.");t.remove()}}
function downloadBlob(blob,name){let url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;S.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast("저장 요청을 보냈어요.")}
const _qg=[["title","타임캡슐 제목","우리의 소중한 추억",0],["partner","그남의 이름","함께하고 있는 그남",0],["relation","현재 우리의 관계","연인, 부부, 혐관, 짝사랑 등",2],["worldDate","현재 세계관 속 날짜","세계관의 날짜나 시간",0],["memory","가장 기억에 남는 순간","잊고 싶지 않은 추억",4],["dialogue","잊고 싶지 않은 대사","그남의 기억하고 싶은 말",3],["feeling","지금 나의 마음","그남을 향한 감정",3],["letter","미래의 나에게 보내는 편지","미래의 나에게 하고 싶은 말",4],["wish","미래의 우리에게 바라는 것","앞으로 바라는 것",3]];
function _qi(hex){const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255),max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;let h=d===0?276:max===r?60*((g-b)/d%6):max===g?60*((b-r)/d+2):60*((r-g)/d+4);return ((h+360)%360)-276}
function _ql(c){return c.status==="sealed"&&(c.seal==="자유 봉인형"||days(today(),c.due)<=0)}
function _qm(c){return c.status==="opened"?"개봉 완료":_ql(c)?"개봉 가능":"봉인 중"}
function _qc(c){if(c.status==="opened")return "<span class=\"tag open\">개봉 완료</span>";if(c.seal==="자유 봉인형")return "<span class=\"tag free\">자유 봉인 · 언제든 개봉</span>";let n=days(today(),c.due);return n<=0?"<span class=\"tag ready\">✧ 개봉일 도착!</span>":"<span class=\"tag\">\ud83d\udd12 D-"+n+"</span>"}
function _qj(){let arr=listItems("caps");if(_qh!=="전체")arr=arr.filter(({x})=>_qm(x)===_qh);arr.sort((a,b)=>sort==="개봉일순"?(a.x.due||"9999").localeCompare(b.x.due||"9999"):sort==="오래된순"?a.x.created.localeCompare(b.x.created):b.x.created.localeCompare(a.x.created));
 return heading("\ud83d\udc8c 우리의 타임캡슐")+'<div class="cap-scope" role="group" aria-label="보관함 범위">'+pills("scope",["현재 방","전체 채팅방"],scope==="all"?"전체 채팅방":"현재 방")+'</div><div class="cap-filters" role="group" aria-label="봉인 상태">'+pills("cap-filter",["전체","봉인 중","개봉 가능","개봉 완료"],_qh)+'</div><div class="row spread cap-sort"><b>타임캡슐 '+arr.length+'개</b>'+sortSelect(true)+'</div>'+(roomData().capDraft?"<div class=\"notice\">작성 중인 타임캡슐이 있어요. "+btn("cap-resume","이어 담기","ghost compact")+"</div>":"")+(arr.length?"<div class=\"card-grid\">"+arr.map(({x,r})=>"<article class=\"tile\"><button class=\"choice wide\" data-action=\"cap-detail\" data-id=\""+x.id+"\" data-room=\""+r+"\">"+"<img src=\"assets/capsule-"+x.design+".webp\" alt=\""+_qk[x.design]+"\" style=\"filter:hue-rotate("+_qi(x.color)+"deg)\"></button><h4>"+esc(x.title)+"</h4><small>"+esc(roomName(r))+" · "+dot(x.sealedAt)+" 봉인</small><div style=\"margin:7px 0\">"+_qc(x)+"</div><small>"+(x.seal==="날짜 봉인형"?dot(x.due)+" 개봉 예정":"")+"</small><div class=\"actions\">"+btn("cap-detail",x.status==="opened"?"추억 다시 보기":"타임캡슐 열기","ghost","data-id=\""+x.id+"\" data-room=\""+r+"\"")+btn("cap-delete","삭제","danger","data-id=\""+x.id+"\" data-room=\""+r+"\"")+"</div></article>").join("")+"</div>":"<div class=\"empty\"><img src=\"assets/capsule-0.webp\" style=\"width:145px\" alt=\"추억 유리병\"><p>아직 담아둔 추억이 없어요.</p></div>")+"<div class=\"actions\">"+btn("cap-new","＋ 새로운 추억 담기","primary")+"</div>";
}
function _qf(){let body="",c=_qb;
 if(_qn<2){body="<div class=\"panel\"><h3>"+(_qn===0?"지금 우리는 어떤 사이인가요?":"잊고 싶지 않은 순간들")+"</h3><p class=\"subtitle\">원하는 항목만 직접 기록해 주세요.</p>"+_qg.slice(_qn===0?0:4,_qn===0?4:9).map(([k,l,p,rows])=>field(l,k,c[k],p,rows)).join("")+"</div>"}
 else if(_qn===2){const hue=_qi(c.color);body="<div class=\"panel\"><h3>우리의 기억을 예쁘게 담아요</h3><div class=\"art-preview cap-live\"><img src=\"assets/capsule-"+c.design+".webp\" alt=\""+_qk[c.design]+"\" style=\"filter:hue-rotate("+hue+"deg)\"><span class=\"cap-deco\">"+({별빛:"✦ ✦",하트:"♡ ♡",꽃잎:"✿ ✿",비눗방울:"○ ○",없음:""}[c.deco])+"</span><small>실시간 캡슐 미리보기</small></div><div class=\"option-grid\">"+_qk.map((x,i)=>choice("cap-design",i,x,c.design===i,"assets/capsule-"+i+".webp")).join("")+"</div><label class=\"field\">색상</label>"+swatches("cap-color",_qo,c.color)+"<label class=\"field\">장식</label>"+pills("cap-deco",_qd,c.deco)+"</div>"}
 else{body="<div class=\"panel\"><h3>언제 다시 만나볼까요?</h3>"+radio("cap-sealtype","날짜 봉인형","날짜 봉인형","개봉일 전엔 내용을 숨겨요. 조기 개봉 시 경고 후 열 수 있어요.",c.seal==="날짜 봉인형")+radio("cap-sealtype","자유 봉인형","자유 봉인형","언제든 열어볼 수 있어요.",c.seal==="자유 봉인형")+(c.seal==="날짜 봉인형"?"<label class=\"field\">현실 기준 개봉일</label><input type=\"date\" data-field=\"due\" min=\""+today()+"\" value=\""+esc(c.due)+"\"><div class=\"pills\" style=\"margin-top:10px\">"+["1주","1개월","100일","3개월","6개월","1년"].map(x=>choice("cap-quick",x,x,false)).join("")+"</div>":"")+"<div class=\"notice\">봉인은 화면에서 내용을 숨기는 방식이며 암호화된 보안 기능은 아니에요.</div><div class=\"panel tint\"><div class=\"row\"><img src=\"assets/capsule-"+c.design+".webp\" style=\"width:100px;border-radius:12px\"><div class=\"grow\"><b>"+esc(c.title||"제목 없는 타임캡슐")+"</b><p class=\"small\">"+esc(c.partner||roomName(room))+" · "+_qk[c.design]+"</p><p class=\"small\">"+(c.seal==="날짜 봉인형"?dot(c.due)+" 개봉 예정":"언제든 개봉 가능")+"</p></div></div></div></div>"}
 return btn("cap-list","보관함으로 돌아가기","ghost compact step-back")+heading("\ud83d\udc8c 새로운 추억 담기")+roomLine()+steps(["지금의 우리","소중한 기억","꾸미기","봉인하기"],_qn,"cap")+body+navSteps("cap",_qn);
}
function quickDate(label){const d=new Date(now());if(label==="1주")d.setTime(d.getTime()+7*864e5);else if(label==="100일")d.setTime(d.getTime()+100*864e5);else{let n=parseInt(label)*(label==="1년"?12:1);let [y,m,day]=today().split("-").map(Number);let target=new Date(Date.UTC(y,m-1+n,1));let last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();return target.getUTCFullYear()+"-"+String(target.getUTCMonth()+1).padStart(2,"0")+"-"+String(Math.min(day,last)).padStart(2,"0")}return dateStr(d)}
function _q1q(){if(_qb.seal==="날짜 봉인형"&&(!_qb.due||_qb.due<today())){toast("오늘 이후의 개봉 날짜를 선택해 주세요.");return}
 showModal("<div class=\"center\"><img class=\"warning-art\" src=\"assets/capsule-"+_qb.design+".webp\" alt=\"\"><h2>오늘의 소중한 기억을 봉인할까요?</h2><p class=\"subtitle\">지금의 마음이 미래의 나에게 작은 선물이 되기를. ♡</p><div class=\"panel\" style=\"text-align:left\">"+_qg.filter(([k])=>_qb[k]?.trim()).map(([k,l])=>"<p><b>"+l+"</b><br>"+esc(_qb[k])+"</p>").join("")+"<p class=\"small\">"+(_qb.seal==="날짜 봉인형"?dot(_qb.due)+" 개봉 예정":"자유 봉인형")+"</p></div><div class=\"actions\">"+btn("modal-close","조금 더 작성하기")+btn("cap-seal-final","봉인하기","primary")+"</div></div>")}
function _q1r(){_qb.title=_qb.title.trim()||"제목 없는 타임캡슐";_qb.created=today();_qb.sealedAt=today();_qb.status="sealed";if(_qb.seal==="자유 봉인형")_qb.due="";_qb.records=[];_qb.events=[{type:"최초 봉인",date:today(),detail:_qb.relation||""}];const row=roomData(),oldDraft=row.capDraft;row.caps.push(clone(_qb));row.capDraft=null;if(!save()){row.caps.pop();row.capDraft=oldDraft;return}view="home";render();_qa(_qb,"봉인 완료","오늘의 우리를 담았어요.","modal-close")}
const _q1z=[
 ["어어?! 랙시 지금 뭐 해요?!","미래의 나한테 보내기로 한 타임캡슐을 벌써 열어보려는 거예요?! \ud83d\udc40","우리의 약속까지 아직","으음... 그렇게 궁금하다면 어쩔 수 없지만! 정말 열어볼 거예요?","꾹 참아볼게요!","못 참겠어요. 열어볼래요!"],
 ["띵동! 미래의 나에게서 편지가 왔어요.","잠깐만! 과거의 나야!! 우리 그날까지 기다리기로 했잖아!!","우리의 약속까지 아직","조금만 더 참으면 그남과 쌓은 추억도 훨씬 많아져 있을 텐데... 정말 지금 열어볼 거야?","알겠어, 미래의 나야!","미안! 궁금해서 못 참겠어!"],
 ["안 돼애애! 아직이라구요!","저 아직 추억 숙성 중인데요?!","추억 숙성 완료까지","힝... 그래도 주인님이 원한다면 열어드릴게요. \ud83e\udd7a","더 숙성시키기 ♡","미안해, 지금 열어줘!"]
];
function _qv(r,id){return db.rooms[r]?.caps.find(x=>x.id===id)}
function _qe(r,id){let c=_qv(r,id);if(!c)return;_q6=c;_q7=r;if(c.status==="opened"){openCompare(c,r);return}if(c.seal==="날짜 봉인형"&&days(today(),c.due)>0){let i=(db.lastWarning+1+Math.floor(Math.random()*2))%3;db.lastWarning=i;save();const w=_q1z[i];showModal("<div class=\"center\"><img class=\"warning-art\" src=\"assets/warn-"+i+".webp\" alt=\"\"><h2>"+w[0]+"</h2><p style=\"margin:12px 0\">"+w[1]+"</p><div class=\"countdown\">"+w[2]+"<strong>"+(i===2?days(today(),c.due)+"일":"D-"+days(today(),c.due))+"</strong></div><p>"+w[3]+"</p><div class=\"actions\" style=\"flex-direction:column\">"+btn("modal-close",w[4],"primary")+btn("cap-open-final",w[5],"ghost")+"</div></div>");return}
 showModal("<div class=\"center\"><img class=\"warning-art\" src=\"assets/capsule-"+c.design+".webp\" alt=\"\"><h2>추억을 만날 시간이에요!</h2><p class=\"subtitle\">"+esc(c.title)+" · "+dot(c.sealedAt)+" 봉인</p><p style=\"margin:12px 0\">그때의 나는 어떤 마음이었을까요?</p>"+btn("cap-open-final","\ud83d\udc8c 타임캡슐 열어보기","primary wide")+"</div>")}
function _qa(c,title,sub,action){clearTimeout(animationTimer);const end=()=>{if(action==="cap-compare-open")openCompare(c,_q7);else closeModal()};showModal("<div class=\"center\"><div class=\"animation\"><img src=\"assets/capsule-"+c.design+".webp\" alt=\""+_qk[c.design]+"\"><div class=\"sparkles\">✧　✦　♡　✦　✧</div></div><h2>"+title+"</h2><p class=\"subtitle\">"+sub+"</p>"+btn(action,"계속하기 / 건너뛰기","primary wide")+"</div>",false);animationTimer=setTimeout(()=>{if(!$("#modal").hidden)end()},1700)}
function _q1i(){const c=_q6;if(!c)return;if(c.status!=="opened"){const oldStatus=c.status,oldOpened=c.openedAt;c.status="opened";c.openedAt=today();c.events??=[];c.events.push({type:"개봉 "+(c.seal==="날짜 봉인형"&&today()<c.due?"(조기 개봉)":""),date:today(),detail:""});if(!save()){c.status=oldStatus;c.openedAt=oldOpened;c.events.pop();return}}_qa(c,"오랜만이야, 그때의 우리.","소중하게 담아두었던 기억이 다시 찾아왔어요.","cap-compare-open")}
function openCompare(c,r){closeModal();_q6=c;_q7=r;recordDraft=clone(c.pendingRecord||{relation:"",worldDate:"",feeling:"",changes:"",memory:"",reply:"",wish:""});compareTab="비교하기";view="cap-compare";tab="capsule";render(true)}
function comparePage(){let c=_q6;if(!c)return _qj();const d=recordDraft;let inner="";if(compareTab==="비교하기"){inner="<div class=\"comparison\"><div><h3>그때의 우리</h3><small>"+dot(c.created)+" 최초 봉인</small>"+[["relation","우리의 관계"],["worldDate","세계관 날짜"],["feeling","그남을 향한 마음"]].map(([k,l])=>"<label>"+l+"</label><p>"+esc(c[k]||"기록 없음")+"</p>").join("")+"</div><div><h3>지금의 우리</h3><small>"+dot(c.openedAt)+" 개봉</small>"+[["relation","우리의 관계"],["worldDate","세계관 날짜"],["feeling","그남을 향한 마음"]].map(([k,l])=>field(l,"record."+k,d[k],"직접 기록",k==="worldDate"?0:3)).join("")+"</div></div><div class=\"panel\">"+field("그동안 우리에게 생긴 변화","record.changes",d.changes,"지금의 이야기를 직접 남겨주세요.",4)+"</div>"}
else if(compareTab==="그때의 기록")inner="<div class=\"panel\"><div class=\"tag\">\ud83d\udd12 봉인 당시의 원본 기록</div>"+_qg.map(([k,l])=>"<div class=\"section\" style=\"margin-top:12px\"><small>"+l+"</small><p class=\"formblock\">"+esc(c[k]||"기록 없음")+"</p></div>").join("")+btn("cap-copy-original","그때의 기록 복사","ghost wide")+"</div>";
else if(compareTab==="새로운 기록")inner="<div class=\"panel\">"+field("새롭게 쌓인 소중한 추억","record.memory",d.memory,"새로운 순간을 담아봐요.",4)+field("과거의 나에게 보내는 답장","record.reply",d.reply,"그때의 나야, 우리 결국 말이야…",5)+field("미래의 우리에게 새로운 소망","record.wish",d.wish,"앞으로 바라는 것",4)+"</div>";
else inner="<div class=\"panel\"><h3>우리의 추억 연대기</h3><div class=\"timeline\" style=\"margin-top:16px\">"+(c.events||[]).map(e=>"<article><b>"+dot(e.date)+" · "+esc(e.type)+"</b><p class=\"small\">"+esc(e.detail||"")+"</p></article>").join("")+c.records.map((r,i)=>"<article><b>"+dot(r.date)+" · 기록 "+(i+1)+"</b>"+Object.entries(r).filter(([k,v])=>k!=="date"&&v).map(([k,v])=>"<p class=\"small\">"+esc(v)+"</p>").join("")+"</article>").join("")+"</div></div>";
 return btn("cap-list","보관함으로 돌아가기","ghost compact")+"<div class=\"panel center\"><h2>그때의 우리, 지금의 우리</h2><p class=\"subtitle\">"+esc(c.title)+" · "+esc(roomName(_q7))+"</p><h2 style=\"font-size:34px;color:#9568b6;margin:12px 0\">"+Math.max(0,days(c.created,c.openedAt))+"일</h2><small>최초 봉인한 날로부터</small></div>"+pills("compare-tab",["비교하기","그때의 기록","새로운 기록","연대기"],compareTab)+"<div style=\"margin-top:12px\">"+inner+"</div><div class=\"actions\">"+btn("record-save","지금의 우리 기록하기 ♡","primary")+btn("cap-copy-current","현재 기록 복사")+btn("cap-copy-all","전체 복사")+"</div>"+btn("reseal","다시 봉인하기","ghost wide","style=\"margin-top:10px\"")+"<p class=\"notice\">과거 원본은 변경되지 않아요. 현재 관계, 감정, 변화는 모두 랙시가 직접 작성해요.</p>";
}
function recordSave(){if(!Object.values(recordDraft).some(v=>String(v).trim())){toast("기록을 한 줄이라도 작성해 주세요.");return false}const previous=clone(_q6);_q6.records.push({...clone(recordDraft),date:today()});_q6.events??=[];_q6.events.push({type:"새로운 기록",date:today(),detail:recordDraft.relation||""});delete _q6.pendingRecord;if(!save()){Object.assign(_q6,previous);return false}recordDraft={relation:"",worldDate:"",feeling:"",changes:"",memory:"",reply:"",wish:""};toast("새로운 추억을 기록했어요.");render();return true}
function _q1l(){showModal("<h2>다시 봉인하기</h2><p class=\"subtitle\">원본과 모든 개봉 기록은 그대로 간직해요.</p><label class=\"field\">봉인 방식</label><select id=\"resealType\"><option>날짜 봉인형</option><option>자유 봉인형</option></select><label class=\"field\">개봉 예정일</label><input id=\"resealDate\" type=\"date\" min=\""+today()+"\" value=\""+quickDate("1년")+"\"><div class=\"actions\">"+btn("modal-close","취소")+btn("reseal-final","다시 봉인","primary")+"</div>")}
function _q1k(){let _q1p=$("#resealType").value,due=$("#resealDate").value;if(_q1p==="날짜 봉인형"&&(!due||due<today())){toast("유효한 개봉 날짜를 지정해 주세요.");return}const previous=clone(_q6);if(Object.values(recordDraft).some(v=>String(v).trim())){_q6.records.push({...clone(recordDraft),date:today()});delete _q6.pendingRecord}
 _q6.seal=_q1p;_q6.due=_q1p==="날짜 봉인형"?due:"";_q6.sealedAt=today();_q6.status="sealed";_q6.events??=[];_q6.events.push({type:"재봉인",date:today(),detail:due?"다음 개봉 "+due:"자유 봉인"});if(!save()){Object.assign(_q6,previous);return}closeModal();view="home";render(true);toast("다시 봉인했어요.")}
function showModal(html,_qarg=false){clearTimeout(animationTimer);$("#modal").innerHTML=_q1m("<div class=\"dialog\" role=\"dialog\" aria-modal=\"true\"><button class=\"x\" data-action=\"modal-close\" aria-label=\"닫기\">×</button>"+html+"</div>");$("#modal").hidden=false;void 0}
function closeModal(){clearTimeout(animationTimer);$("#modal").hidden=true;$("#modal").innerHTML="";void 0}
function confirmAction(title,body,fn){modalAction=fn;showModal("<h2>"+title+"</h2><p class=\"subtitle\" style=\"margin:14px 0\">"+body+"</p><div class=\"actions\">"+btn("modal-close","취소")+btn("confirm","확인","primary")+"</div>")}
function backup(){downloadBlob(new Blob([JSON.stringify({format:"scene-timecapsule-v1",version:1,db},null,2)],{type:"application/json"}),"서사컨트롤러-타임캡슐-백업-"+today()+".json")}
function setField(obj,key,value){const keys=key.split(".");if(keys.some(k=>["__proto__","prototype","constructor"].includes(k)))return;let x=obj;for(let i=0;i<keys.length-1;i++){if(!x||!Object.prototype.hasOwnProperty.call(x,keys[i]))return;x=x[keys[i]]}if(x)x[keys.at(-1)]=value}
S.addEventListener("input",e=>{const t=e.target;if(t.dataset.field){const k=t.dataset.field;if(k.startsWith("record.")&&_q6&&recordDraft){setField(recordDraft,k.slice(7),t.value);_q6.pendingRecord=clone(recordDraft);save();return}if(view==="cap-edit"&&_qb){setField(_qb,k,t.value);storeDraft()}}if(t.dataset.color==="cap-color"&&_qb){_qb.color=t.value;storeDraft();const im=$(".cap-live img");if(im)im.style.filter="hue-rotate("+_qi(t.value)+"deg)"}});
S.addEventListener("change",e=>{const t=e.target;if(t.hasAttribute("data-sort")){sort=t.value;render()}if(t.dataset.color==="cap-color")render();if(t.id==="resealType")$("#resealDate").disabled=t.value==="자유 봉인형"});
S.addEventListener("click",e=>{let b=e.target.closest("[data-action]");if(!b||b.disabled)return;const a=b.dataset.action,v=b.dataset.value,id=b.dataset.id,r=b.dataset.room||room;
 if(a==="modal-close"){closeModal();return}if(a==="confirm"){const f=modalAction;modalAction=null;closeModal();f?.();return}
 if(a==="label-room"){const prev=db.rooms[realRoom].label;db.rooms[realRoom].label=$("#roomLabel").value.trim().slice(0,60);if(!save()){db.rooms[realRoom].label=prev;return}refreshRooms();render();toast("방 이름을 저장했어요.");return}
 if(a==="scope"){scope=v==="전체 채팅방"?"all":"current";render();return}
 if(a==="cap-new"){if(roomData().capDraft){confirmAction("새 타임캡슐을 만들까요?","작성 중인 캡슐을 새 캡슐로 바꿀까요?",()=>_q1w());return}_q1w();return}
 if(a==="cap-resume"){_q1w(roomData().capDraft);return}
 if(a==="cap-list"){storeDraft();view="home";scope="current";render(true);return}
 if(a==="cap-step"){storeDraft();_qn=Math.max(0,Math.min(3,+v));storeDraft();render(true);return}
 if(a==="cap-design"||a==="cap-color"||a==="cap-deco"){_qb[a.slice(4)]=a==="cap-design"?+v:v;storeDraft();render();return}
 if(a==="cap-sealtype"){_qb.seal=v;storeDraft();render();return}
 if(a==="cap-quick"){_qb.due=quickDate(v);storeDraft();render();return}
 if(a==="cap-seal"){_q1q();return}
 if(a==="cap-seal-final"){_q1r();return}
 if(a==="cap-filter"){_qh=v;render();return}
 if(a==="cap-detail"){_qe(r,id);return}
 if(a==="cap-open-final"){_q1i();return}
 if(a==="cap-compare-open"){openCompare(_q6,_q7);return}
 if(a==="compare-tab"){compareTab=v;render();return}
 if(a==="record-save"){recordSave();return}
 if(a==="cap-copy-original"){copy(_qg.map(([k,l])=>l+"\x0a"+(_q6[k]||"")).join("\x0a\x0a"));return}
 if(a==="cap-copy-current"){copy(JSON.stringify(recordDraft,null,2));return}
 if(a==="cap-copy-all"){copy(_qg.map(([k,l])=>l+"\x0a"+(_q6[k]||"")).join("\x0a\x0a")+"\x0a\x0a"+_q6.records.map(x=>Object.values(x).join("\x0a")).join("\x0a\x0a")+"\x0a"+Object.values(recordDraft).join("\x0a"));return}
 if(a==="reseal"){_q1l();return}
 if(a==="reseal-final"){_q1k();return}
 if(a==="cap-delete"){confirmAction("타임캡슐을 삭제할까요?","봉인 원본과 개봉 이력이 함께 삭제돼요.",()=>{const prev=db.rooms[r].caps;db.rooms[r].caps=prev.filter(x=>x.id!==id);if(!save()){db.rooms[r].caps=prev;return}render();toast("삭제했어요.")});return}
 if(a==="backup"){backup();return}if(a==="restore"){$("#import").click();return}
});
$("#import").addEventListener("change",async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>5000000)throw Error();const obj=JSON.parse(await f.text());if(!_q1y(obj))throw Error();confirmAction("백업을 복원할까요?","현재 보관함 데이터가 백업 내용으로 교체돼요.",()=>{const prev=db,prevValue=loadedValue,prevFailed=readFailed;try{loadedValue=localStorage.getItem(dataKey);readFailed=false;db=obj.db;if(!Number.isInteger(db.lastWarning))db.lastWarning=-1;refreshRooms();if(!save()){db=prev;loadedValue=prevValue;readFailed=prevFailed;refreshRooms();return}room=realRoom;view="home";render();toast("백업 복원 완료!")}catch{db=prev;loadedValue=prevValue;readFailed=prevFailed;refreshRooms();toast("백업 복원에 실패했어요.")}})}catch{toast("올바른 보관함 백업 파일을 선택해 주세요.")}e.target.value=""});
S.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#modal").hidden){e.stopPropagation();closeModal()}});
return {open:setTab,close:()=>{storeDraft();closeModal()},refresh:()=>render(),destroy:()=>{clearTimeout(animationTimer);clearTimeout(toast.tm)}};
}

const posKey='crack.scene.launch.position.free.v1';
let syncLaunch=null;
// On confirmed chat routes, the launcher can be registered before the composer hydrates.
// Keep the original composer guard for all other matching routes.
const confirmedChatRoute=()=>/^\/(?:stories\/[^/]+\/episodes|characters\/[^/]+\/chats|u\/[^/]+\/c)\/[a-f0-9]{24}\/?$/i.test(location.pathname);
const isChatScreen=()=>Boolean(room()&&(confirmedChatRoute()||composer()));
function mount(){if(host||!document.body||!isChatScreen())return;host=document.createElement('div');host.id='scene-controller-host';host.style.cssText='position:fixed;left:0;top:0;z-index:1000;pointer-events:auto';root=host.attachShadow({mode:'open'});root.innerHTML=`<style>
:host{font:14px system-ui;color:#58446e}*{box-sizing:border-box}[hidden]{display:none!important}button,select{font:inherit;cursor:pointer}#launch{width:28px;height:28px;border-radius:50%;border:1px solid #8d77aa;background:#352c42;color:#c5afe5;display:grid;place-items:center;padding:0;touch-action:none;user-select:none;cursor:grab}#launch svg{width:16px;height:16px}section#panel{position:fixed;width:min(320px,calc(100vw - 16px));max-height:var(--scene-panel-max,70vh);overflow:auto;overscroll-behavior:contain;background:#f5f0fa;border:1px solid #e2d8ed;border-radius:20px;padding:16px;box-shadow:0 8px 30px #24153733}header{display:flex;justify-content:space-between;align-items:start}h2{font-size:20px;margin:3px 0}small,.heading{font-size:11px;color:#88739f;letter-spacing:.04em}#close{border:0;background:transparent;color:#88739f;font-size:22px;padding:0 4px}label{display:flex;flex-direction:row-reverse;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;cursor:pointer}input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:none;width:32px;height:18px;border:0;border-radius:20px;background:#d9d0e3;margin:0;position:relative;cursor:pointer}input[type=checkbox]:before{content:'';position:absolute;width:14px;height:14px;left:2px;top:2px;background:white;border-radius:50%;transition:transform .15s}input:checked{background:#a78bc9}input:checked:before{transform:translateX(14px)}.master{background:#eae0f4;border-radius:12px;padding:12px;margin:14px 0}.heading{margin:12px 0 4px}#guideDetails{margin-top:2px;color:#88739f;font-size:12px}#guideDetails summary{cursor:pointer;padding:6px 0}#guideDetails > div:not(.staticSectionTitle){background:#eae2f2;border-radius:9px;padding:10px;line-height:1.6}#guideDetails p{margin:0 0 8px}#guideDetails p:last-child{margin:0}#noteDetails{margin:0 0 8px;color:#88739f;font-size:11px}#noteStatus{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;padding:3px 0}#noteStatus::-webkit-details-marker{display:none}#noteStatus:after{content:"⌄"}#noteDetails[open] #noteStatus:after{content:"⌃"}#noteInfo{display:block;background:#eae2f2;border-radius:9px;padding:8px;margin-top:5px;white-space:pre-line;line-height:1.6}#strengthButtons{display:flex;gap:6px}#strengthButtons button,#updateLink{flex:1;border:0;border-radius:9px;background:#eae2f2;color:#58446e;padding:9px;text-align:center;text-decoration:none}#strengthButtons button[aria-pressed=true]{background:#a78bc9;color:white}#updateBox{background:#eae0f4;border-radius:10px;padding:10px;margin-top:8px}#updateLink{display:block;margin-top:6px}footer{text-align:center;margin-top:14px}#status{display:block;color:#9b3154;margin-top:8px}#dot{position:absolute;right:0;top:0;width:8px;height:8px;border-radius:50%;background:#d5a3ff}
#historyLimit{width:100%;margin:5px 0 8px;border:1px solid #ded3e9;background:#eae2f2;color:#58446e;border-radius:7px;padding:8px;font-size:14px}.historySize{display:block!important;text-align:left!important;font-size:12px;color:#705a8b}#historyStatus{overflow-wrap:anywhere;color:#705a8b}#mode,.ruleLevel{border:1px solid #ded3e9;background:#eae2f2;color:#58446e;border-radius:7px;padding:4px;font-size:12px}#mode{width:100%;margin:4px 0 8px}.ruleLevel{flex:none;max-width:65px;margin-left:4px}.ruleRow{display:flex;align-items:center;position:relative;gap:0}.ruleRow label{flex:1;min-width:0;justify-content:flex-start;gap:0}.ruleName{flex:1;min-width:0;padding-right:4px;overflow-wrap:anywhere}.ruleHelp{flex:none;width:26px;height:30px;border:0;background:transparent;color:#9373B0;padding:0;font-size:16px;line-height:1}.ruleDesc{background:#eae2f2;color:#705a8b;border-radius:8px;padding:7px 9px;font-size:11px;line-height:1.5;margin:0 0 5px}.ruleHelpLevel{padding:6px 7px;margin:2px 0;border-radius:7px;overflow-wrap:anywhere}.ruleHelpLevel[data-selected=true]{background:#ded0ec;box-shadow:inset 0 0 0 1px #b7a0cf}.ruleHelpHead{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap;margin-bottom:3px}.ruleHelpHead span{font-size:10px;color:#70538f}.ruleHelpLevel[data-level='0'] b{color:#65778e}.ruleHelpLevel[data-level='1'] b{color:#8a6ca8}.ruleHelpLevel[data-level='2'] b{color:#7845a5}.ruleHelpNote{font-size:10px;border-top:1px solid #d6c9e3;margin-top:4px;padding-top:5px;color:#705a8b}.ruleHelpIntro{padding:4px 7px 6px;line-height:1.5}.ruleHelpTip{display:grid;gap:5px;padding:7px;font-size:inherit;line-height:1.5;overflow-wrap:anywhere}.ruleHelpExamples{display:grid;gap:5px;background:#f5f0fa;padding:7px;border-radius:7px;color:#79648f}#modeTabs{display:flex;gap:4px;margin:4px 0 8px}#modeTabs button{flex:1;border:0;border-radius:8px;padding:9px 3px;background:transparent;color:#88739f}#modeTabs button[aria-pressed=true]{background:#eae2f2;color:#58446e;font-weight:600}#modeTabs button[aria-pressed=false]{background:#f0edf3;color:#a096ac}#modeTabs button::after{display:block;font-size:10px;margin-top:3px;font-weight:400;content:"미적용"}#modeTabs button[aria-pressed=true]::after{content:"✓ 적용 중";color:#79549c}#levelLegend{display:flex;justify-content:center;gap:12px;font-size:11px;margin:5px 0 9px}#levelLegend span:nth-child(1){color:#65778e}#levelLegend span:nth-child(2){color:#8a6ca8}#levelLegend span:nth-child(3){color:#7845a5}.individualRow{gap:4px}.individualRow label{flex:1;min-width:0}.individualRow .ruleHelp{width:22px}.ruleLevel{min-width:40px;min-height:32px;border:0;margin:0;padding:4px 5px;font-size:11px;white-space:nowrap;touch-action:manipulation}.ruleLevel[data-level="0"]{background:#e7ebf1;color:#65778e}.ruleLevel[data-level="1"]{background:#eee6f5;color:#80639f}.ruleLevel[data-level="2"]{background:#e6d5f4;color:#7845a5}#intensityArea{border:0;padding:0;margin:0;min-width:0}#intensityArea.paused{opacity:.48}#intensityArea.paused button,#intensityArea.paused input,#intensityArea.paused label{cursor:default}#intensityArea.paused #modeTabs button[aria-pressed=true]::after{content:"일시 중지";color:inherit}#intensityArea.paused input:checked{background:#b7adc4}#pauseNotice{display:block;text-align:center;margin:-5px 0 10px;color:#88739f;font-size:11px}
#panel{display:flex;flex-direction:column;overflow:hidden;max-height:var(--scene-panel-max,70vh)}
#panel>header,#panel>footer{flex:none}
#panelBody{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:none;touch-action:pan-y;-webkit-overflow-scrolling:touch;padding-bottom:8px;padding-right:12px}
#panelBody::-webkit-scrollbar{display:none;width:0;height:0}
#panelScrollWrap{position:relative;flex:1 1 0px;min-height:0;min-width:0;overflow:hidden}
#panelBody{position:absolute;inset:0;display:block;width:100%;height:100%;padding:0 12px 10px 0}
#comfortDetails,#guideDetails{position:static;width:auto;max-height:none;overflow:visible;background:#f5f0fa;border:1px solid #e2d8ed;border-radius:16px;padding:12px;box-shadow:none}
#panel>footer{flex:0 0 auto;position:relative}
#panelScrollTrack{z-index:2}
#panelScrollTrack{position:absolute;right:1px;top:3px;bottom:3px;width:5px;border-radius:5px;background:#D9CDE7;pointer-events:none}
#panelScrollThumb{position:absolute;left:0;right:0;top:0;border-radius:5px;background:#9878B6}
#rules{max-height:none;overflow:visible}

#panel #sceneStudio{background:#e8e0f1;margin:4px 0 10px;border:1px solid #dfd3ea}
#panel .studioBody{display:grid;gap:6px;padding:0 8px 8px;min-width:0}
#panel .studioBody .scComboGuide{margin:0;background:#f5f0fa}
#panel .studioBody .scComboCard{background:#fffaff}
#panel .studioBtn{border:1px solid #d7c8e6;border-radius:9px;background:#eae2f2;color:#58446e;padding:8px 9px;font-size:12px;line-height:1.4;min-width:0;overflow-wrap:anywhere;touch-action:manipulation}
#panel .studioBtn.primary{background:#987bb9;color:#fff;border-color:#987bb9}
#panel .studioBtn.danger{color:#9b3154}
#panel .studioActions{display:flex;flex-wrap:wrap;gap:5px}
#panel .studioActions .studioBtn{flex:1 1 70px}
#panel .scComboCard .studioBtn{margin-top:6px}
#panel .scCompactCombo{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
#panel .scCompactCopy{flex:1 1 115px;min-width:0;display:grid;gap:3px}
#panel .scCompactCombo>.studioBtn{flex:none;white-space:nowrap;margin:0;font-size:11px;padding:7px 8px}
#panel .genreHint{display:block;font-size:11px;line-height:1.5;color:#79658d;padding:6px 8px;background:#eae2f2;border-radius:7px;margin:4px 0}
#panel .genreUpcoming{display:block;text-align:center;color:#88739f;font-size:11px;line-height:1.5;margin:6px 0 8px}
#panel .studioPreview{display:grid;gap:7px;padding:9px;background:#faf6fd;border:1px solid #cdb8e0;border-radius:10px;overflow-wrap:anywhere;min-width:0;font-size:12px}
#panel .studioDiff{padding-left:17px;margin:0;max-height:160px;overflow:auto;overscroll-behavior:contain;line-height:1.55}
#panel .studioInput{font:inherit;font-size:16px;width:100%;min-width:0;max-width:100%;border:1px solid #cdb8e0;background:#fffaff;color:#58446e;border-radius:8px;padding:8px;resize:vertical}
#panel .studioChoice{display:flex;flex-direction:row;justify-content:space-between;padding:5px 0;font-size:11px;gap:5px}
#panel .studioChoice select{background:#eae2f2;color:#58446e;border:1px solid #d7c8e6;border-radius:7px;padding:5px;min-width:0;max-width:48%;font-size:12px}
#panel .studioSaved{display:grid;gap:6px;max-height:280px;overflow:auto;overscroll-behavior:contain;min-width:0}
#panel .studioFeedback,#panel #studioApplied,#panel #studioStorage{font-size:11px;line-height:1.5;overflow-wrap:anywhere;color:#705a8b;letter-spacing:0}
#panel #studioApplied{display:block;padding:3px 0 8px}
#panel .scComboGuide{background:#eae2f2;border-radius:9px;margin:7px 0 5px;color:#705a8b;min-width:0}#panel .scComboGuide summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:5px;padding:9px 10px;font-size:12px;font-weight:600}#panel .scComboGuide summary::-webkit-details-marker{display:none}#panel .scComboGuide summary:after{content:'⌄';font-size:16px;flex:none}#panel .scComboGuide[open] summary:after{content:'⌃'}#panel .scComboList{display:grid;gap:7px;padding:0 8px 9px}#panel .scComboList small{display:block;font-size:11px;line-height:1.5;letter-spacing:0;overflow-wrap:anywhere}#panel .scComboCard{background:#f8f4fc;border-radius:8px;padding:8px;line-height:1.4;min-width:0;overflow-wrap:anywhere}#panel .scComboCard b{font-size:12px;color:#58446e}#panel .scComboSettings{font-size:11px;font-weight:600;color:#8058a5;margin:4px 0}#panel .scRelationPicker{display:flex;gap:4px;margin:3px 0 8px;min-width:0}#panel .scRelationPicker button{flex:1;min-width:0;border:0;border-radius:8px;background:#eae2f2;color:#705a8b;padding:8px 2px;font-size:11px;white-space:nowrap;touch-action:manipulation}#panel .scRelationPicker button[aria-pressed=true]{background:#a78bc9;color:white;font-weight:600}
.ruleSeparator{height:1px;background:#ded3e9;margin:8px 0}
.ruleGroupHeading{font-size:12px;font-weight:600;color:#9275B4;margin:8px 0 4px}
.povSelectionHint{display:block;font-size:11px;line-height:1.5;color:#88739f;margin:4px 0 8px}
#panel .povHelp{background:#eae2f3;padding:10px 12px;border-radius:11px;line-height:1.65;font-size:12px;color:#79678c}
.povHelp>b,.povHelp .povExample>b,.povHelp .povTip>b{display:block;color:#58446e;margin-bottom:4px}
.povExample{background:#f5effa;padding:8px 10px;border-radius:8px;margin-top:8px;color:#68547e}
.povTip{margin-top:10px;padding-top:8px;border-top:1px solid #d8cbe6}
#panel footer{margin-top:8px}
#panel .master{margin:6px 0;padding:8px 10px;min-height:36px}
#panel .ruleRow label{padding:4px 0}
#panel #guideDetails summary{padding:4px 0}
#panel #comfortDetails small{display:block;line-height:1.4;margin:0 0 5px;letter-spacing:0}
#panel #comfortDetails summary{padding:3px 0}
#panel .chatFeatureHeading{font-size:11px;opacity:.8;margin:6px 0;font-weight:600}
#panel .chatFeatureDivider{border-top:1px solid currentColor;padding-top:8px;margin-top:10px}
#panel .heading{margin:9px 0 4px}
#panel footer{margin-top:5px}
#panel #guideDetails > div:not(.staticSectionTitle){max-height:none;overflow:visible}
#panelActions{display:flex;align-items:center;gap:4px;flex:none}#panelResize{display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:8px;background:#eae2f2;color:#88739f;touch-action:none;user-select:none;cursor:nesw-resize;padding:0}#panelResize svg{width:18px;height:18px}#panelReset{border:0;border-radius:8px;background:#eae2f2;color:#58446e;padding:7px;margin:4px 0;flex:none;align-self:flex-end;font-size:11px}
#foldPicker,#replyToastPicker{margin-bottom:6px}#foldPickToggle,#replyToastPickToggle,#foldPickOptions button,#replyToastPickOptions button{width:100%;border:0;border-radius:10px;background:#eae0f4;color:#58446e;padding:9px 10px;display:flex;align-items:center;justify-content:space-between;text-align:left;gap:8px}#foldPickOptions,#replyToastPickOptions{background:#fdfaff;border:1px solid #ded2eb;border-radius:12px;padding:4px;margin:4px 0}#foldPickOptions button,#replyToastPickOptions button{background:transparent;margin:2px 0}#foldPickOptions button[aria-pressed="true"],#replyToastPickOptions button[aria-pressed="true"]{background:#e9def3}#foldPickOptions .foldCheck,#replyToastPickOptions .foldCheck{visibility:hidden;color:#8965ad}#foldPickOptions button[aria-pressed="true"] .foldCheck,#replyToastPickOptions button[aria-pressed="true"] .foldCheck{visibility:visible}#panel #foldPickOptions small,#panel #replyToastPickOptions small{margin:3px 0 0}#panel #foldPickDesc{margin-top:5px}#updateNotes{margin:8px 0;font-size:12px;line-height:1.5}#updateNotes summary{cursor:pointer;color:#705a8b}#updateNotesBody p{margin:4px 0}#updateNotesBody ul{padding-left:18px;margin:4px 0 8px}#panel header{gap:9px;align-items:center}.brandIcon{display:grid;place-items:center;background:#9275b4;border-radius:11px;width:40px;height:40px;flex:none;font-size:22px}.brandText{flex:1;min-width:0}.brandText h2{font-size:18px;margin:0}.brandText small{letter-spacing:0}#mainTabs{display:flex;flex:none;gap:3px;background:#eae2f2;border-radius:10px;padding:4px;margin:10px 0 6px}#mainTabs button{flex:1;min-width:0;border:0;background:transparent;color:#705a8b;border-radius:7px;padding:8px 2px;font-size:12px}#mainTabs button[aria-pressed=true]{background:#9275b4;color:white;font-weight:600}#panel #updateBox{flex:0 1 auto;min-height:0;max-height:30%;overflow:auto}#panel #storageStatus,#panel #status{flex:none}#noteStatus:after,#noteDetails[open] #noteStatus:after{content:"";width:16px;height:16px;flex:none;background:currentColor;color:#73538f;clip-path:polygon(15% 30%,50% 65%,85% 30%,96% 41%,50% 87%,4% 41%)}#noteDetails[open] #noteStatus:after{transform:rotate(180deg)}.staticSectionTitle{font-weight:600;color:#705a8b;padding:4px 0 8px}.guideGroup{border-top:1px solid #d5c6e5;padding-top:8px;margin-top:8px;color:#705a8b}</style><button id="launch" aria-label="서사 컨트롤러" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 10h18v11H3zM3 10 1.8 5.5 19 1l1.2 4.5zM6 4.4l4 3.7m3-5.5 4 3.7M3 14h18"/></svg><span id="dot" hidden></span></button><section id="panel" hidden><header><div class="brandIcon" aria-hidden="true">🎬</div><div class="brandText"><h2>서사컨트롤러</h2><small>SCENE CONTROLLER</small><br><small id="version">v${VERSION} · 업데이트 확인 중</small></div><div id="panelActions"><button type="button" id="panelResize" aria-label="설정창 크기 조절 · 드래그 또는 기본 크기 복원" title="드래그: 크기 조절 · 클릭: 초기화"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg></button><button id="close" aria-label="닫기">−</button></div></header><button type="button" id="panelReset" hidden>기본 크기로 복원</button><div id="updateBox" hidden><b id="updateText"></b><a id="updateLink" target="_blank" rel="noopener noreferrer">업데이트하기</a></div><nav id="mainTabs" aria-label="메뉴"><button type="button" data-tab="scene" aria-pressed="true">서사 제어</button><button type="button" data-tab="comfort" aria-pressed="false">채팅 편의</button><button type="button" data-tab="guide" aria-pressed="false">이용 안내</button></nav><div id="panelScrollWrap"><div id="panelBody"><div data-page="scene"><label class="master"><input id="enabled" type="checkbox">서사 제어 활성화</label><small id="pauseNotice" hidden role="status">⏸️ 서사 제어 일시 중지 · 지침 미삽입</small><details id="noteDetails"><summary id="noteStatus"></summary><small id="noteInfo"></small></details><div id="studioSlot"></div><small id="studioApplied" hidden role="status"></small><fieldset id="intensityArea" aria-label="강도 설정"><div class="heading">CONTROL INTENSITY</div><div id="modeTabs"><button type="button" data-mode="global">전체 강도</button><button type="button" data-mode="individual">개별 강도</button></div><select id="mode" hidden aria-label="강도 설정 방식"><option value="global">전체 강도</option><option value="individual">개별 강도</option></select><select id="strength" hidden><option>약함</option><option>보통</option><option>강력</option></select><div id="strengthButtons"><button>약함</button><button>보통</button><button>강력</button></div><div id="levelLegend" hidden><span>● 약함</span><span>● 보통</span><span>● 강력</span></div><div id="rules"></div></fieldset></div><div data-page="comfort" hidden><section id="comfortDetails"><div class="staticSectionTitle">✏️ 채팅 편의 기능 · 모든 방 공통</div><div><div class="chatFeatureHeading">채팅 정보 표시</div><label class="master"><input id="counterEnabled" type="checkbox">예상 전송 글자 수 표시</label><small>현재 방 설정 · 전송 예정 글자 수와 지침 포함 길이 표시</small><label class="master"><input id="info0" type="checkbox">모델 · 서버 점수</label><small>입력창 상단으로 이동 · 아이콘을 누르면 모델 변경 가능</small><label class="master"><input id="info1" type="checkbox">현재 방 진행 턴</label><small>현재 방의 누적 유저 턴 수 표시</small><label class="master"><input id="info2" type="checkbox">계정 잔여 크래커</label><small>계정 잔여 크래커 표시 · 자동 갱신</small><div class="chatFeatureHeading chatFeatureDivider">입력창 편의 기능</div><label class="master"><input id="comfort-expand" type="checkbox">자동 확장 입력창</label><small>작성 중 확대 · 로그 열람 시 축소</small><label class="master"><input id="comfort-fold" type="checkbox">입력창 자동 접기</label><small>스크롤 시 접기 · 작성 및 추천답변 편집 시 복원</small><div style="margin:8px 0 5px;font-size:12px">입력창 펼치기 버튼 스타일</div><div id="foldPicker"><button type="button" id="foldPickToggle" aria-expanded="false" aria-controls="foldPickOptions"><span id="foldPickName"></span><span aria-hidden="true">⌄</span></button><div id="foldPickOptions" hidden><button type="button" data-value="original" aria-pressed="false"><span><b>기본형</b><small>라벤더 색상의 기본 버튼</small></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="mini" aria-pressed="false"><span><b>미니멀형</b><small>반투명하고 슬림한 버튼</small></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="handle" aria-pressed="false"><span><b>손잡이형</b><small>공간을 적게 차지하는 작은 화살표</small></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="auto" aria-pressed="false"><span><b>자동 숨김형</b><small>스크롤 중 숨김 · 멈추면 0.5초 후 다시 표시</small></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="moon" aria-pressed="false"><span><b>달빛형</b><small>밤하늘 색상 · 은은한 달빛</small></span><span class="foldCheck" aria-hidden="true">✓</span></button></div><small id="foldPickDesc"></small></div><label class="master"><input id="comfort-replyProtect" type="checkbox">추천답변 오터치 방지</label><small>입력창에 추가 · 수정 및 직접 전송</small><label class="master"><input id="comfort-draft" type="checkbox">메시지 자동 임시저장</label><small>채팅방별 기기 내 저장 · 전송 확인 시 삭제</small><div class="chatFeatureHeading chatFeatureDivider">대화 로그 편의 기능</div><label class="master"><input id="comfort-historyMore" type="checkbox">이전 대화 더 많이 불러오기</label><small>첫 로딩 개수 확대 · 변경 후 새로고침</small><div id="historyPick" hidden><label for="historyLimit" class="historySize">처음 불러올 메시지</label><small>유저 메시지 + 캐릭터 답변 포함</small><select id="historyLimit"><option value="20">20개 · 약 10턴 (기본)</option><option value="50">50개 · 약 25턴 (추천)</option><option value="80">80개 · 약 40턴 (확장)</option></select></div><small id="historyStatus" role="status" hidden></small><label class="master"><input id="comfort-replyToast" type="checkbox">답변 완료 알림</label><small>이전 대화를 읽는 중에만 답변 완료 알림 표시</small><div style="margin:8px 0 5px;font-size:12px">알림 스타일</div><div id="replyToastPicker"><button type="button" id="replyToastPickToggle" aria-expanded="false" aria-controls="replyToastPickOptions"><span id="replyToastPickName"></span><span aria-hidden="true">⌄</span></button><div id="replyToastPickOptions" hidden><button type="button" data-value="basic" aria-pressed="false"><span><b>기본형</b></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="moon" aria-pressed="false"><span><b>미니멀형</b></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="card" aria-pressed="false"><span><b>카드형</b></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="line" aria-pressed="false"><span><b>라인형</b></span><span class="foldCheck" aria-hidden="true">✓</span></button><button type="button" data-value="bell" aria-pressed="false"><span><b>벨형</b></span><span class="foldCheck" aria-hidden="true">✓</span></button></div></div><button type="button" id="replyToast77preview" style="width:100%;padding:9px;border:0;border-radius:8px;background:#eae2f2;color:#58446e">알림 미리보기</button></div></section></div><div data-page="guide" hidden><section id="guideDetails"><div class="staticSectionTitle">👀 잠깐! 이용 안내</div><div><p style="background:#eae2f2;color:#705a8b;border-radius:8px;padding:7px 9px;font-weight:600">📍 유사 지침 감지를 위해 유저노트를 한 번 열어주세요! 유저노트 지침을 추가·수정·삭제했거나 서컨에 새로운 서사 제어 지침이 추가된 경우, 유저노트를 다시 열어주세요.</p><p style="background:#eae2f2;color:#705a8b;border-radius:8px;padding:7px 9px;font-weight:600">📌 OOC·단축어 사용 시 잠시 OFF, 사용 후 다시 ON 해주세요!</p><p class="guideGroup"><b>🎬 서사 제어</b></p><p>✦ 유사 지침 감지는 유저노트만 대상으로 하며, 조아메모리의 고정 주입 지침은 감지하지 못해요.</p><p>✦ 서사컨트롤러는 채팅 전송 시 지침을 자동으로 주입해요. 평소에는 유저노트 내 중복되는 서사 제어 지침을 제거하고, 조아메모리의 관련 고정 주입 지침도 OFF 하는 것을 권장해요.</p><p>✦ 중복 지침을 줄여 유저노트 공간을 더욱 여유롭게 활용해 보세요!</p><p>✦ 지침 준수율이 낮을 때는 유저노트 또는 고정 주입 기능 병행을 권장해요.</p><p>✦ 글자 수 부족 시 선택한 강도를 최대한 유지하며 자동 압축하거나 삽입을 생략해요.</p><p>✦ 유사 지침이 감지되더라도 ON/OFF는 자유롭게 선택해 주세요.</p><p>✦ 각 지침의 상세 설명과 강도별 적용 범위는 ⓘ 버튼에서 확인할 수 있어요. 취향별 설정 예시는 서사 제어 탭의 🎬 나만의 연출실을 참고해 주세요.</p><p>✦ 추천 조합은 변경 내용을 확인한 뒤 현재 방에만 적용돼요. 나의 취향 보관함에는 직접 설정한 조합도 저장할 수 있어요. 내보내기·가져오기로 기기 간 수동 이전이 가능하며 자동 동기화는 되지 않아요.</p><p>✦ 마지막 적용은 새로고침 전까지 되돌릴 수 있어요. 보관함은 최대 50개까지 저장돼요.</p><p>✦ 1인칭·3인칭·자유간접화법은 강도 조절 없이 한 가지씩 선택해요. 기본 OFF이며 모두 OFF도 가능해요. 각 ⓘ에 예시와 사용 팁이 있어요.</p><p class="guideGroup"><b>🎥 장르 연출</b></p><p>✦ 원하는 장르를 ON하고 강도를 조절해 주세요. 여러 장르를 함께 켤 수 있으며 현재 방에만 적용돼요. 개별 강도 모드에서는 장르마다 강도를 다르게 설정할 수 있어요.</p><p>✦ 군부 순애물: 달달한 순애물 조합 + 군부 연출. 군부 로코물: 군부물 조합 + 로코 연출. 군부 피폐물: 다크·극한 피폐물 조합 + 군부 연출. 가벼운 일상 로코는 로코 약함을 추천해요.</p><p>✦ 장르 조합을 적용해도 다른 장르의 ON/OFF는 유지돼요. 겹치는 일반 설정은 마지막에 적용한 조합을 따르므로 적용 전 변경 내용을 확인해 주세요. 신규 사건·NPC 난입 억제가 강력하면 임무나 해프닝이 제한될 수 있어요. 원할 때 강도를 조절해 주세요.</p><p class="guideGroup"><b>✏️ 채팅 편의</b></p><p>✦ 채팅 편의 기능은 모든 채팅방에 공통으로 적용돼요. 예상 전송 글자 수 표시는 기존처럼 방별로 설정해요.</p><p><b>📊 채팅 정보 표시</b></p><p>✦ 모델·서버 점수, 현재 방 진행 턴 수, 계정 잔여 크래커를 입력창 상단에서 확인할 수 있어요.</p><p>✦ 아이콘을 누르면 모델 변경 가능</p><p>✦ 턴 수 및 잔여 크래커 옆에 ⚠ 표시가 나타나면 새로고침해 주세요.</p><p><b>⌨️ 입력창 편의</b></p><p>✦ 자동 확장: 메시지 작성 시 확대 · 로그 열람 시 축소</p><p>✦ 자동 접기: 대화 열람 시 입력창 접기 · 펼치기 버튼 스타일 5종</p><p>✦ 추천답변 오터치 방지: 입력창에 추가 후 수정 및 직접 전송</p><p>✦ 자동 임시저장: 채팅방별 기기 내 저장 · 전송 확인 시 삭제</p><p><b>📖 대화 로그 편의</b></p><p>✦ <b>읽던 위치 유지:</b> 이전 대화 열람 중 답변 완료 시 자동 이동 방지</p><p>✦ <b>채팅방 최적화:</b> 화면 밖 메시지 렌더링 부담 감소</p><p>※ 위 두 기능은 지원 환경에서 별도 설정 없이 자동 적용돼요.</p><p>✦ <b>답변 완료 알림:</b> 이전 대화 열람 중 답변 완료 시 표시 · 스타일 5종 및 미리보기</p><p>✦ 전체 로그 캡처 시 내용이 누락된다면 확프를 잠시 OFF 해주세요.</p><p><b>이전 대화 더 많이 불러오기</b></p><p>✦ 웹에서도 앱처럼 오래된 대화를 편하게 열람할 수 있어요. 깜빡하고 캡처하지 못한 로그도 다시 찾아보세요!</p><p style="background:#f3edf9;border-radius:8px;padding:8px 10px">20개 · 약 10턴 (기본)<br>50개 · 약 25턴 (추천)<br>80개 · 약 40턴 (확장)<br>유저 메시지 + 캐릭터 답변 포함<br>※ 실제 턴 수는 대화 구성에 따라 달라질 수 있어요.</p><p>✦ 이후 이전 대화는 크랙 기본 방식으로 추가 로딩돼요. 로딩이 멈추면 화면을 살짝 내렸다가 다시 천천히 위로 스크롤해 주세요.</p><p>✦ 설정 변경 후에는 새로고침해 주세요. OFF 하면 다음 새로고침부터 크랙 기본 방식으로 돌아가요. 로딩이 느리다면 메시지 수를 줄여주세요.</p><p class="guideGroup"><b>🧩 조아시리즈 이용자 안내</b></p><p><b>✦ 조아메모리 · 조아닥 병행 사용</b></p><p>유사 지침은 취향에 따라 함께 사용하거나 강도를 조절해 주세요.</p><p><b>🌫️ 권태기·현실 연애 모드 병행 시</b></p><p>✦ 유저 중심 편향 억제 보통~강력<br>✦ 갈등 조기 봉합 억제 보통~강력<br>✦ 관계 변화 속도 OFF 또는 자연스럽게</p><p>더 매운 전개를 원하면 강력으로 병행해도 돼요. 돌발 상황을 원하면 신규 사건·NPC 난입·장면 유지 강도를 낮춰 주세요. 다른 확프의 지침은 자동 변경하지 않아요.</p>
<p><b>✦ 조아바 이용자 안내</b></p><p>✦ 새로고침 시 서사컨트롤러만 외부에 나타나거나 조아바 독에 뒤늦게 연결된다면, 기존 등록 항목을 × 버튼으로 제거한 후 다시 등록해 주세요.</p><p><b>정상적으로 연결되는 경우에는 재등록하지 않으셔도 돼요!</b></p><p>✦ 서사컨트롤러가 중복 등록되어 있다면 비활성화된 항목 옆 × 버튼으로 제거해 주세요. 확프를 재설치할 필요는 없어요.</p><p class="guideGroup"><b>🔔 업데이트 안내</b></p><p>업데이트 안내가 있는 경우, 업데이트 후 표시되는 1회성 팝업에서만 확인할 수 있어요.</p><p class="guideGroup">※ 모델 및 서버 상태에 따라 효과가 달라질 수 있어요.</p></div></section></div></div><div id="panelScrollTrack" hidden aria-hidden="true"><div id="panelScrollThumb"></div></div></div><small id="storageStatus" hidden role="status" style="display:block;color:#9b3154;margin:4px 0 8px;line-height:1.5"></small><button type="button" id="storageRetry" hidden style="flex:none;align-self:flex-start;margin:0 0 6px;padding:5px 9px;border:1px solid #c9b6df;background:#eae0f4;color:#58446e;border-radius:8px;font-size:12px">저장 다시 시도</button><button type="button" id="storageCopy" hidden style="flex:none;align-self:flex-start;margin:0 0 6px;padding:5px 9px;border:1px solid #c9b6df;background:#eae0f4;color:#58446e;border-radius:8px;font-size:12px">현재 서사 설정 백업</button><div id="storageBackup" hidden style="flex:none;margin:0 0 6px;max-width:100%;min-width:0"><small>복사해 메모장에 보관해 주세요. 저장소 복구 후 나의 취향 보관함 → 가져오기 → 불러오기로 되돌릴 수 있어요.</small><textarea id="storageBackupText" readonly rows="3" aria-label="현재 서사 설정 백업" style="box-sizing:border-box;width:100%;max-width:100%;resize:none;display:block;margin:4px 0;border:1px solid #c9b6df;border-radius:6px;color:#58446e;background:#faf7fc;font:12px system-ui"></textarea><button id="storageBackupClose" type="button" style="border:0;background:#eae0f4;color:#58446e;border-radius:6px;padding:5px 8px;font-size:12px">닫기</button></div><small id="status" hidden></small><footer><small>랙시들 전용 서사컨트롤러 🎬💜</small></footer></section>`;
// Publish a complete shadow launcher, with the same host and selector as previous releases.
document.body.append(host);
const launch=$('launch'),panel=$('panel'), mounted=host;
const scrollBody=$('panelBody'),scrollTrack=$('panelScrollTrack'),scrollThumb=$('panelScrollThumb');
function scrollMetrics(view,total,position,track){const range=total-view;if(view<=0||range<=1||track<=0)return null;const height=Math.min(track,Math.max(18,track*view/total));return {height,top:(track-height)*Math.max(0,Math.min(1,position/range))};}
function syncPanelScroll(){if(!mounted.isConnected||panel.hidden){scrollTrack.hidden=true;return;}const view=scrollBody.clientHeight,total=scrollBody.scrollHeight;scrollTrack.hidden=view<=0||total-view<=1;if(scrollTrack.hidden)return;const m=scrollMetrics(view,total,scrollBody.scrollTop,scrollTrack.clientHeight);if(!m){scrollTrack.hidden=true;return;}scrollThumb.style.height=m.height+'px';scrollThumb.style.transform='translateY('+m.top+'px)';}
scrollBody.addEventListener('scroll',syncPanelScroll,{passive:true});
const scrollObserver=typeof ResizeObserver==='function'?new ResizeObserver(syncPanelScroll):null;
if(scrollObserver){scrollObserver.observe(scrollBody);for(const page of scrollBody.children)scrollObserver.observe(page);}
mounted.__sceneScrollCleanup=()=>scrollObserver?.disconnect();
placeOpenPanel=()=>{if(host===mounted)placePanel();};for(const id of ['noteDetails'])$(id).addEventListener('toggle',()=>placePanel());let drag=null, suppress=false, custom=null;let activeTab="\x73\x63\x65\x6e\x65";
let _q1b=null,_q15=null;
const _qu=new Set(["capsule"]);
function selectTab(next){
 if(next===activeTab)return;
 const b=[...$("mainTabs").children].find(x=>x.dataset.tab===next);if(!b)return;
 if(_qu.has(activeTab))try{_q1b?.close()}catch{}
 if(_qu.has(next)){
   try{
     if(!_q15){const el=document.createElement("div");el.dataset.page=next;const S=el.attachShadow({mode:"open"});const widget=_q1e(S,room(),scroll=>{if(scroll)$("panelBody").scrollTop=0;placePanel()});_q15=el;_q1b=widget;$("panelBody").append(el);scrollObserver?.observe(el);}
     _q15.dataset.page=next;_q15.hidden=false;_q1b.open(next);
   }catch(e){_q15?.remove();_q15=null;_q1b=null;console.warn("[Scene Controller] Optional panel unavailable",e);return}
 }
 activeTab=next;for(const p of $("panelBody").children)p.hidden=p.dataset.page!==next;for(const x of $("mainTabs").children)x.setAttribute("aria-pressed",String(x===b));$("panelBody").scrollTop=0;placePanel();
}

for(const b of $('mainTabs').children)b.onclick=()=>selectTab(b.dataset.tab);
const capTab=document.createElement('button');capTab.type='button';capTab.dataset.tab='capsule';capTab.textContent='타임캡슐';capTab.setAttribute('aria-pressed','false');capTab.onclick=()=>selectTab('capsule');
$('mainTabs').insertBefore(capTab,$('mainTabs').querySelector('[data-tab="guide"]'));
const capTabsStyle=document.createElement('style');capTabsStyle.textContent='#mainTabs button{min-width:0;padding-inline:3px;white-space:nowrap;font-size:12px}';root.append(capTabsStyle);
const _q1h=mounted.__sceneScrollCleanup;
mounted.__sceneScrollCleanup=()=>{_q1h?.();try{_q1b?.destroy()}catch{}};

function position(x,y){host.style.left=x+'px';host.style.top=y+'px';placePanel();}
const sizeKey='crack.scene.panel.size.v1';let panelSize=null, sizeDrag=null;
try{const p=JSON.parse(sceneStore.getItem(sizeKey)||'null');if(p&&Number.isFinite(p.w)&&Number.isFinite(p.h)&&p.w>0&&p.h>0)panelSize=p;}catch{}
function fitSize(w,h,v){const mw=Math.max(1,v.width-16),mh=Math.max(1,v.height-16);return {w:Math.min(mw,Math.max(Math.min(240,mw),w)),h:Math.min(mh,Math.max(Math.min(200,mh),h))};}
function placePanel(){if(panel.hidden){syncPanelScroll();return;}const v=viewportBounds(),maxH=Math.max(80,Math.min(v.height-16,Math.floor(v.height*.82)));const size=panelSize?fitSize(panelSize.w,panelSize.h,v):null;panel.style.setProperty('--scene-panel-max',(size?size.h:maxH)+'px');panel.style.width=(size?size.w:Math.min(320,Math.max(80,v.width-16)))+'px';panel.style.height=(size?size.h:maxH)+'px';const r=launch.getBoundingClientRect(),w=panel.offsetWidth,h=panel.offsetHeight;panel.style.left=Math.max(v.left+8,Math.min(v.left+v.width-w-8,r.right-w))+'px';panel.style.top=Math.max(v.top+8,Math.min(v.top+v.height-h-8,r.top-h-8>=v.top+8?r.top-h-8:r.bottom+8))+'px';syncPanelScroll();requestAnimationFrame(()=>{if(host===mounted)syncPanelScroll();});}
const grip=$('panelResize'),reset=$('panelReset');let skipResizeClick=false;
grip.addEventListener('pointerdown',e=>{if(e.button!==0||!e.isPrimary)return;skipResizeClick=false;sizeDrag={id:e.pointerId,x:e.clientX,y:e.clientY,w:panel.offsetWidth,h:panel.offsetHeight,old:panelSize,moved:false};try{grip.setPointerCapture(e.pointerId);}catch{}e.preventDefault();});
grip.addEventListener('pointermove',e=>{const d=sizeDrag;if(!d||d.id!==e.pointerId)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(Math.hypot(dx,dy)>5)d.moved=true;if(!d.moved)return;panelSize=fitSize(d.w+dx,d.h-dy,viewportBounds());placePanel();e.preventDefault();});
function endSize(e){const d=sizeDrag;if(!d||d.id!==e.pointerId)return;sizeDrag=null;skipResizeClick=true;if(e.type==='pointerup'){if(d.moved){try{sceneStore.setItem(sizeKey,JSON.stringify(panelSize));}catch{}reset.hidden=true;}else reset.hidden=!reset.hidden;}else panelSize=d.old;placePanel();}
for(const event of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(event,endSize);
grip.onclick=()=>{if(skipResizeClick){skipResizeClick=false;return;}reset.hidden=!reset.hidden;placePanel();};
reset.onclick=()=>{panelSize=null;try{sceneStore.removeItem(sizeKey);}catch{}reset.hidden=true;placePanel();};

function toggle(open){if(!open&&_qu.has(activeTab))try{_q1b?.close()}catch{}if(open&&availableVersion){ackVersion=availableVersion;clearTimeout(updateSignalTimer);updateSignalTimer=0;}panel.hidden=!open;launch.setAttribute('aria-expanded',String(open));placePanel();}
try{const p=JSON.parse(sceneStore.getItem(posKey)||'null');if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y))custom=p;}catch{}
function viewportBounds(){const v=window.visualViewport;return {left:v?.offsetLeft||0,top:v?.offsetTop||0,width:v?.width||innerWidth,height:v?.height||innerHeight};}
// Launcher coordinates belong to the layout viewport, not the keyboard-sensitive visual viewport.
function layoutSize(){return {width:document.documentElement.clientWidth||innerWidth,height:document.documentElement.clientHeight||innerHeight};}
let layout=layoutSize();
function clampLaunch(x,y){return [Math.max(4,Math.min(layout.width-32,x)),Math.max(4,Math.min(layout.height-32,y))];}
// Free floating launcher: never derive its position from the composer or other widgets.
function defaultLaunch(){return {x:Math.max(4,layout.width-44),y:Math.max(4,layout.height*.42)};}
function restoreLaunch(){if(drag||host!==mounted||!mounted.isConnected)return;const p=custom||defaultPosition;const [x,y]=clampLaunch(p.x,p.y);position(x,y);}
const defaultPosition=defaultLaunch();
// Native room menus may be non-modal divs. Detect visible panels without changing launcher coordinates.
function visibleMenuRect(e){if(!e?.isConnected||e.closest('[hidden],[inert],[aria-hidden="true"],[data-state="closed"]'))return null;const st=getComputedStyle(e);if(st.display==='none'||st.visibility!=='visible'||Number(st.opacity)===0||st.pointerEvents==='none')return null;const r=e.getBoundingClientRect(),w=document.documentElement.clientWidth||innerWidth,h=document.documentElement.clientHeight||innerHeight;if(Math.min(r.right,w)-Math.max(r.left,0)<24||Math.min(r.bottom,h)-Math.max(r.top,0)<24)return null;return r;}
function menuOpen(){const html=document.documentElement,w=html.clientWidth||innerWidth;
 if([...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],[data-radix-dialog-content],[data-vaul-drawer]')].some(e=>{const r=visibleMenuRect(e);return r&&r.width>=24&&r.height>=24;}))return true;
 // PC Base marks its own open overlay regions; a permanent desktop left sidebar is not a popup.
 if([...document.querySelectorAll('[data-cpb-region="right"][data-cpb-open],[data-cpb-region="left"][data-cpb-open]')].some(e=>visibleMenuRect(e)))return true;
 const right='main .border-l.border-outline_tertiary,[data-cpb-region="right"],main [class*="w-[260px]"]';
 const isRight=e=>{const r=visibleMenuRect(e);return r&&r.width>120&&r.height>=180&&r.left<w-100&&r.right>=w-32&&r.width<=Math.min(640,w*.98)&&!/^(MAIN|BODY|HTML)$/.test(e.tagName);};
 if([...document.querySelectorAll(right)].some(e=>isRight(e)&&/채팅방 설정|스토리 고급 설정|유저 사칭 방지|나의 크래커|키보드 단축키/.test(e.textContent||'')))return true;
 // Fallback for native menu class changes: require two exact menu labels and a right-edge panel.
 for(const label of document.querySelectorAll('main p,main span,main h2,main h3,main [role="heading"]')){if(label.childElementCount||! /^(스토리 고급 설정|나의 크래커|채팅방 설정)$/.test((label.textContent||'').trim()))continue;for(let e=label.parentElement,n=0;e&&n<8;n++,e=e.parentElement){if(e.matches('main')||e.querySelector('.__chat_input_textarea,[data-message-group-id]'))break;if(isRight(e)&&/유저 사칭 방지|상황 이미지 보기|키보드 단축키|유저 노트/.test(e.textContent||''))return true;}}
 if(w<=820&&[...document.querySelectorAll('.bg-sidebar,[data-crack-ui-mobile-chat-list-popover="1"],[data-crack-ui-chat-list-panel="1"]')].some(e=>{const r=visibleMenuRect(e);return r&&r.width>120&&r.height>180&&r.left<32&&r.right>100&&!e.querySelector('.__chat_input_textarea');}))return true;
 return false;}
function sync(){if(host!==mounted||!mounted.isConnected)return;const hide=menuOpen();foldMenuOpen=hide;checkFoldButton();if(hide){if(drag){try{launch.releasePointerCapture(drag.id);}catch{}drag=null;}if(!panel.hidden)toggle(false);if(mounted.style.visibility!=='hidden'){mounted.style.visibility='hidden';mounted.style.pointerEvents='none';}}else if(mounted.style.visibility==='hidden'){mounted.style.visibility='';mounted.style.pointerEvents='auto';}}
// Observe native menu transitions, in addition to the existing recovery interval.
let menuFrame=0;const menuWatch=new MutationObserver(records=>{if(host!==mounted){menuWatch.disconnect();return;}if(records.some(m=>m.target!==mounted&&m.target!==foldButton&&!mounted.contains(m.target)&&!m.target.closest?.('[data-message-group-id],#scene-count,[contenteditable]'))&&!menuFrame)menuFrame=requestAnimationFrame(()=>{menuFrame=0;sync();});});
menuWatch.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden','inert','aria-hidden','aria-modal','data-state','data-cpb-open']});

restoreLaunch();syncLaunch=()=>{sync()};sync();
launch.addEventListener('pointerdown',e=>{if(e.button!==0||!e.isPrimary)return;drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:parseFloat(host.style.left)||0,top:parseFloat(host.style.top)||0,moved:false};suppress=false;try{launch.setPointerCapture(e.pointerId);}catch{}});
launch.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.hypot(dx,dy)>5)drag.moved=true;if(drag.moved){position(...clampLaunch(drag.left+dx,drag.top+dy));e.preventDefault();}});
function finish(e){if(!drag||drag.id!==e.pointerId)return;suppress=true;const moved=drag.moved;if(moved&&e.type==='pointerup'){custom={x:parseFloat(host.style.left),y:parseFloat(host.style.top)};try{sceneStore.setItem(posKey,JSON.stringify(custom));}catch{}}drag=null;if(e.type!=='pointerup'){restoreLaunch();return;}if(!moved)toggle(panel.hidden);}
launch.addEventListener('pointerup',finish);launch.addEventListener('pointercancel',finish);launch.addEventListener('lostpointercapture',finish);launch.onclick=e=>{if(suppress){suppress=false;return;}if(e.detail===0)toggle(panel.hidden);};// Keep panel gestures inside the shadow UI, without cancelling native scrolling or controls.
for(const type of ['pointerdown','pointermove','pointerup','pointercancel','mousedown','mouseup','touchstart','touchmove','touchend','touchcancel','click','dblclick','contextmenu']){
  panel.addEventListener(type,e=>e.stopPropagation());
}
const closeButton=$('close');
closeButton.style.touchAction='manipulation';
closeButton.addEventListener('click',e=>{
  e.preventDefault();e.stopPropagation();
  // Close only after the actual click, not on touchend/pointerup.
  toggle(false);
});
// Keyboard opening/closing, visual viewport scrolling and height-only resizes never move the launcher.
const vv=window.visualViewport;
const panelViewport=()=>{if(host!==mounted){vv?.removeEventListener('resize',panelViewport);vv?.removeEventListener('scroll',panelViewport);return;}placePanel();};
const resize=()=>{if(host!==mounted){window.removeEventListener('resize',resize);return;}const next=layoutSize();if(next.width!==layout.width){layout=next;restoreLaunch();}else placePanel();};
window.addEventListener('resize',resize);vv?.addEventListener('resize',panelViewport);vv?.addEventListener('scroll',panelViewport);
for(const b of $('modeTabs').children)b.onclick=()=>{$('mode').value=b.dataset.mode;$('mode').onchange();};$('mode').onchange=()=>{if(path!==location.pathname)return;const next=$('mode').value;if(next==='individual'&&!state.individualInitialized){state.individual=rules.map(()=>state.strength);state.individualInitialized=true;}state.mode=next;save();render();};function strengthUI(){for(const b of $('strengthButtons').children)b.setAttribute('aria-pressed',String(b.textContent===state.strength));}for(const b of $('strengthButtons').children)b.onclick=()=>{$('strength').value=b.textContent;$('strength').onchange();};$('strength').onchange=()=>{if(path!==location.pathname)return;state.strength=$('strength').value;save();strengthUI();refreshRuleHelp();placePanel();};for(let i=0;i<3;i++)$('info'+i).onchange=()=>{if(path!==location.pathname)return;const a=readInfoPrefs();a[i]=$('info'+i).checked;const ok=saveInfoPrefs(a);infoScan();if(!ok)say('채팅 정보 설정 저장 실패 · 현재 페이지에만 적용');};$('counterEnabled').onchange=()=>{if(path!==location.pathname)return;state.counter=$('counterEnabled').checked;save();render();};$('enabled').onchange=()=>{if(path!==location.pathname)return;state.enabled=$('enabled').checked;save();render();placePanel();};render();strengthUI();comfortUI(placePanel);
$('storageRetry').onclick=()=>sceneStore.retry();
$('storageCopy').onclick=async()=>{
 if(path!==location.pathname)return;
 const t=$('storageBackupText'),wrap=$('storageBackup');
 try{t.value=serializePresets([{id:presetId(),name:'복구용 서사 설정',settings:presetSnapshot(state)}]);wrap.hidden=false;placeOpenPanel();
  try{await navigator.clipboard.writeText(t.value);say('현재 서사 설정 백업 복사 완료');}catch{t.focus();t.select();}
 }catch{say('설정 백업 실패 · 현재 설정을 캡처해 주세요');}
};
$('storageBackupClose').onclick=()=>{$('storageBackup').hidden=true;$('storageBackupText').value='';placeOpenPanel();};
settingsWarning();
// Joahbar 0.1.38 observes newly added notification classes; allow its startup scans to finish.
const updateMountAt=Date.now();let updateSignalTimer=0,availableVersion='',ackVersion='',signaledVersion='';
function syncUpdateSignal(version){
 if(availableVersion!==version){clearTimeout(updateSignalTimer);updateSignalTimer=0;availableVersion=version;}
 if(!version){signaledVersion='';ackVersion='';for(const c of [...launch.classList])if(c.startsWith('scene-update-'))launch.classList.remove(c);return;}
 if(!panel.hidden){ackVersion=version;return;}
 if(ackVersion===version||signaledVersion===version||updateSignalTimer)return;
 updateSignalTimer=setTimeout(()=>{updateSignalTimer=0;if(host!==mounted||!mounted.isConnected||availableVersion!==version||ackVersion===version)return;if(!panel.hidden){ackVersion=version;return;}signaledVersion=version;for(const c of [...launch.classList])if(c.startsWith('scene-update-'))launch.classList.remove(c);launch.classList.add('scene-update-'+version.replace(/\./g,'-'));},Math.max(0,12000-(Date.now()-updateMountAt)));
}
let updateBusy=false,updateLast=0;
function newerVersion(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);return x.some((n,i)=>n>y[i]&&x.slice(0,i).every((z,j)=>z===y[j]));}
async function checkUpdate(){if(!UPDATE_URL||updateBusy||host!==mounted||document.hidden||Date.now()-updateLast<5000)return;updateBusy=true;updateLast=Date.now();const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);try{const res=await fetch(UPDATE_URL+'?t='+Date.now(),{cache:'no-store',credentials:'omit',signal:controller.signal});if(!res.ok)throw Error();const code=await res.text();const v=code.match(/^\s*\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m)?.[1];if(!v)throw Error();if(host!==mounted)return;const a=v.split('.').map(Number),b=VERSION.split('.').map(Number);const newer=a.some((n,i)=>n>b[i]&&a.slice(0,i).every((x,j)=>x===b[j]));$('version').textContent='v'+VERSION+(newer?' · 새 버전 출시':' · 최신 버전');$('updateBox').hidden=!newer;$('dot').hidden=!newer;syncUpdateSignal(newer?v:'');$('updateText').textContent='v'+v+' 업데이트';$('updateLink').href=UPDATE_URL;placePanel();}catch{if(host===mounted)$('version').textContent='v'+VERSION+' · 업데이트 확인 실패';}finally{clearTimeout(timeout);updateBusy=false;}}
$('version').textContent='v'+VERSION; if(UPDATE_URL){checkUpdate();const wake=()=>{if(host!==mounted){document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);return;}if(!document.hidden)checkUpdate();};document.addEventListener('visibilitychange',wake);window.addEventListener('focus',wake);const timer=setInterval(()=>{if(host!==mounted){clearInterval(timer);document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);return;}checkUpdate();},30000);}
}
function refreshLauncher(){if(path!==location.pathname){clearTimeout(noteTimer);noteTimer=0;path=location.pathname;state=load();openRuleHelp=-1;lastNote=null;noteFailed=false;queueNote();queueClean();if(host){host.__sceneScrollCleanup?.();host.remove();host=null;root=null;}}if(!isChatScreen()){if(host){host.__sceneScrollCleanup?.();host.remove();host=null;root=null;}return;}if(document.hidden)return;if(host&&!host.isConnected){host.__sceneScrollCleanup?.();host=null;root=null;syncLaunch=null;}if(!host){try{mount();}catch(e){console.warn("[Scene Controller] UI mount failed",e);host?.remove();host=null;root=null;syncLaunch=null;}}syncLaunch?.();}
// Mount immediately, then react to chat DOM readiness without waiting for the recovery tick.
let launchFrame=0;
function queueLauncher(){if(launchFrame||document.hidden)return;launchFrame=requestAnimationFrame(()=>{launchFrame=0;if(!host||!host.isConnected||path!==location.pathname)refreshLauncher();});}
const launchReadyObserver=new MutationObserver(()=>{if(!host||!host.isConnected||path!==location.pathname)queueLauncher();});
launchReadyObserver.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['contenteditable','placeholder','data-placeholder','class','hidden']});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshLauncher();});
refreshLauncher();setInterval(refreshLauncher,500);if(RELEASE_NOTES.length)setInterval(()=>{try{noticeTick();}catch{}},500);queueClean();queueNote();
})();

};
const beginScene=()=>sceneStore.ready.then(startScene);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',beginScene,{once:true});else beginScene();
})();