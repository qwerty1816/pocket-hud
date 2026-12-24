// ==UserScript==
// @name         🎧 LAXY RECORDS 미니 플레이어 UI TEST
// @namespace    local.crack.laxy-records.mini.ui.test
// @version      0.1.0
// @description  별도 UI 실험판: 무음 테스트 영상/내 기기 영상, 자유 이동, 자동 조작부 방향
// @match        https://crack.wrtn.ai/*
// @match        https://crack.wrtn.com/*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// @inject-into  page
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self) return;
  const INSTANCE=Symbol.for('local.crack.laxy.records.mini.ui.test');
  if(window[INSTANCE])return;
  window[INSTANCE]=true;
  const ID='laxy-mini-player-ui-test-host';
  const KEY='crack.laxy.mini.ui.test.position.v1';
  const S=200, R=40, P=4;
  // Original, silent H.264 motion clip; no network, no music, no external player.
  const CLIP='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';
  const isChat=()=>/^\/(?:stories\/[^/]+\/episodes|characters\/[^/]+\/chats|u\/[^/]+\/c)\/[a-f0-9]{24}\/?$/i.test(location.pathname);
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  const finite=n=>typeof n==='number'&&Number.isFinite(n);
  // GEOMETRY_START
  function fit(x,y,v) {
    const L=v.l+P,T=v.t+P,B=v.t+v.h-P,E=v.l+v.w-P;
    const cxMin=Math.min(L+S/2,E-S/2),cxMax=Math.max(L+S/2,E-S/2);
    const cyMin=Math.min(T+S/2,B-S/2),cyMax=Math.max(T+S/2,B-S/2);
    x=clamp(x,L-S/2,Math.max(L-S/2,E-S/2));
    y=clamp(y,T-S/2,Math.max(T-S/2,B-S/2));
    // Half clipping on one axis only, except extremely small visual viewports.
    if(E-L>=S && B-T>=S){
      const clipX=Math.max(0,L-x,x+S-E),clipY=Math.max(0,T-y,y+S-B);
      if(clipX&&clipY){
        if(clipX>=clipY) y=clamp(y+S/2,cyMin,cyMax)-S/2;
        else x=clamp(x+S/2,cxMin,cxMax)-S/2;
      }
    }
    return {x,y};
  }
  function geometry(x,y,v) {
    const f=fit(x,y,v);x=f.x;y=f.y;
    const L=v.l+P,T=v.t+P,E=v.l+v.w-P,B=v.t+v.h-P;
    // Choose the inward-facing rail according to the closest edge.
    const order=[
      ['right',x-L],['left',E-x-S],['bottom',y-T],['top',B-y-S]
    ].sort((a,b)=>a[1]-b[1]).map(a=>a[0]);
    const candidate=side=>{
      const vertical=side==='left'||side==='right';
      const len=Math.min(S,Math.max(0,vertical?B-T:E-L));
      const thickness=Math.min(R,Math.max(0,vertical?E-L:B-T));
      const w=vertical?thickness:len,h=vertical?len:thickness;
      const rx=side==='left'?x-w:side==='right'?x+S:clamp(x,L,Math.max(L,E-w));
      const ry=side==='top'?y-h:side==='bottom'?y+S:clamp(y,T,Math.max(T,B-h));
      return {side,vertical,w,h,rx,ry,ok:rx>=L-.01&&ry>=T-.01&&rx+w<=E+.01&&ry+h<=B+.01&&len>=S-.01&&thickness>=R-.01};
    };
    let selected=order.map(candidate).find(c=>c.ok);
    if(!selected){
      // Keyboard or split screen can leave too little room. Keep the whole rail visible.
      selected=order.map(candidate).sort((a,b)=>(b.vertical?b.h:b.w)-(a.vertical?a.h:a.w))[0];
    }
    const rail={...selected,rx:clamp(selected.rx,L,Math.max(L,E-selected.w)),ry:clamp(selected.ry,T,Math.max(T,B-selected.h))};
    return {x,y,rail};
  }
  // GEOMETRY_END
  function viewport(){
    const vv=window.visualViewport;
    const root=document.documentElement;
    return {l:vv?.offsetLeft||0,t:vv?.offsetTop||0,w:vv?.width||root.clientWidth||innerWidth,h:vv?.height||root.clientHeight||innerHeight};
  }
  function read(){
    try{const p=JSON.parse(localStorage.getItem(KEY)||'null');if(p&&finite(p.u)&&finite(p.v))return {u:clamp(p.u,0,1),v:clamp(p.v,0,1)};}catch{}
    return null;
  }
  let saved=read(),host,launch,panel,video,rail,drag,play,file,reset,close,status,picker;
  let pos={x:0,y:0},opened=false,gesture=null,frame=0,activeUrl='',defaultUrl='',isDefault=true;
  let sourceGeneration=0;
  function store(){
    const v=viewport();
    saved={u:clamp((pos.x+S/2-v.l)/Math.max(1,v.w),0,1),v:clamp((pos.y+S/2-v.t)/Math.max(1,v.h),0,1)};
    try{localStorage.setItem(KEY,JSON.stringify(saved));}catch{}
  }
  function place(x,y){
    const g=geometry(x,y,viewport());
    pos={x:g.x,y:g.y};
    video.style.left=g.x+'px';video.style.top=g.y+'px';
    rail.style.left=g.rail.rx+'px';rail.style.top=g.rail.ry+'px';
    rail.style.width=g.rail.w+'px';rail.style.height=g.rail.h+'px';
    rail.dataset.axis=g.rail.vertical?'column':'row';
    rail.dataset.side=g.rail.side;
  }
  function restore(){
    if(!opened||gesture)return;
    const v=viewport();
    if(saved)place(v.l+saved.u*v.w-S/2,v.t+saved.v*v.h-S/2);
    else place(v.l+v.w-S-12,v.t+Math.max(P,(v.h-S)*.38));
  }
  function updateLauncher(){
    const v=viewport();
    launch.style.left=Math.max(v.l+P,v.l+v.w-44)+'px';
    launch.style.top=clamp(v.t+v.h*.22,v.t+P,Math.max(v.t+P,v.t+v.h-36))+'px';
  }
  function requestLayout(){
    if(frame)return;
    frame=requestAnimationFrame(()=>{frame=0;if(!host?.isConnected)return;updateLauncher();restore();});
  }
  function pause(){try{video?.pause()}catch{}}
  function toggle(){
    if(!opened)return;
    if(!video.paused){pause();return;}
    if(!activeUrl){selectDefault();return;}
    const generation=sourceGeneration;
    try{
      const q=video.play();
      q?.catch(()=>{if(opened&&generation===sourceGeneration)setStatus('영상 재생이 차단됐어요. + 버튼으로 직접 촬영한 동영상을 골라 보세요.');});
    }catch{setStatus('영상 재생을 시작하지 못했어요.');}
  }
  function setStatus(message){status.textContent=message||'';status.hidden=!message;}
  function updatePlay(){
    const running=!video.paused&&!video.ended;
    play.textContent=running?'Ⅱ':'▶';play.setAttribute('aria-label',running?'일시정지':'재생');
    play.title=running?'일시정지':'재생';
  }
  function getDefaultUrl(){
    if(defaultUrl)return defaultUrl;
    const bytes=Uint8Array.from(atob(CLIP),c=>c.charCodeAt(0));
    defaultUrl=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));
    return defaultUrl;
  }
  function assign(url,original){
    pause();
    const previous=activeUrl;
    sourceGeneration++;
    activeUrl=url;isDefault=original;
    video.src=url;
    video.muted=original;
    video.loop=original;
    video.load();
    if(previous&&previous!==defaultUrl&&previous!==url)URL.revokeObjectURL(previous);
    play.textContent='▶';setStatus('');
  }
  function selectDefault(){
    try{assign(getDefaultUrl(),true);}
    catch{setStatus('내장 영상 준비 실패: + 버튼으로 기기 영상을 선택해 주세요.');}
  }
  function open(){
    if(!host||opened)return;
    opened=true;panel.hidden=false;launch.hidden=true;
    if(!activeUrl)selectDefault();
    restore();updatePlay();
  }
  function shut(){
    if(!opened)return;
    if(gesture)finish({pointerId:gesture.id},false);
    pause();opened=false;panel.hidden=true;launch.hidden=false;
    updateLauncher();
  }
  function finish(e,commit){
    if(!gesture||gesture.id!==e.pointerId)return;
    const g=gesture;gesture=null;
    rail.classList.remove('moving');
    try{if(drag.hasPointerCapture(g.id))drag.releasePointerCapture(g.id)}catch{}
    if(commit)store();else restore();
  }
  function button(text,label){
    const b=document.createElement('button');b.type='button';b.textContent=text;b.setAttribute('aria-label',label);b.title=label;return b;
  }
  function mount(){
    if(!document.body||host?.isConnected||document.getElementById(ID))return;
    host=document.createElement('div');host.id=ID;
    // Only our launcher, video, and rail capture input; chat layout is unchanged.
    host.style.cssText='all:initial;position:fixed;inset:0;z-index:1002;pointer-events:none;display:block;';
    const shadow=host.attachShadow({mode:'open'});
    const style=document.createElement('style');
    style.textContent=`
      :host{color-scheme:dark;user-select:none;-webkit-user-select:none}*{box-sizing:border-box} [hidden]{display:none!important}
      button{appearance:none;-webkit-appearance:none;font:inherit;color:#efc3d1;border:0;margin:0;padding:0;cursor:pointer;touch-action:manipulation;background:transparent;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
      button:focus-visible{outline:2px solid #ffd7e5;outline-offset:-2px}
      .launcher{position:fixed;width:32px;height:32px;border-radius:50%;border:1px solid #c58ca1;background:#4a303e;box-shadow:0 1px 6px #0007;pointer-events:auto;display:grid;place-items:center;font:600 15px system-ui}
      .launcher::after{content:"T";position:absolute;right:-2px;top:-3px;font:600 9px/14px system-ui;width:14px;height:14px;color:#fff;background:#9f6079;border-radius:50%;border:1px solid #f1b8ce;text-align:center}
      .panel{position:absolute;inset:0;pointer-events:none}
      video{position:fixed;width:200px;height:200px;object-fit:contain;background:#171217;outline:1px solid #bf879d;pointer-events:auto;border-radius:3px;touch-action:manipulation}
      .rail{position:fixed;display:flex;overflow:hidden;background:#30212c;outline:1px solid #b87d95;border-radius:6px;box-shadow:0 2px 8px #0006;pointer-events:auto;flex-direction:column;touch-action:none}
      .rail[data-axis=row]{flex-direction:row}
      .rail button{flex:1;min-width:0;min-height:0;display:grid;place-items:center;font:600 17px/1 system-ui}
      .rail button+button{border-top:1px solid #694655}
      .rail[data-axis=row] button+button{border-top:0;border-left:1px solid #694655}
      .rail button:active,.rail.moving .drag{background:#ab718a;color:#1d131a}
      .rail .drag{cursor:grab;touch-action:none;font-size:24px;color:#ecc5d5}
      .rail.moving .drag{cursor:grabbing}
      .notice{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);max-width:calc(100vw - 24px);padding:8px 12px;background:#372730;color:#f3dce3;border-radius:8px;font:12px/1.4 system-ui;pointer-events:none;overflow-wrap:anywhere}
    `;
    launch=button('🎧','LAXY 미니 플레이어 UI 테스트 열기');launch.className='launcher';
    panel=document.createElement('div');panel.className='panel';panel.hidden=true;
    video=document.createElement('video');video.playsInline=true;video.setAttribute('playsinline','');video.setAttribute('webkit-playsinline','');video.preload='metadata';video.controls=false;video.setAttribute('aria-label','테스트 동영상');
    rail=document.createElement('div');rail.className='rail';rail.setAttribute('aria-label','테스트 플레이어 조작부');
    drag=button('⠿','드래그하여 위치 이동');drag.className='drag';
    play=button('▶','재생');
    file=button('+','내 기기 동영상 선택');
    reset=button('↺','기본 위치로 되돌리기');
    close=button('×','플레이어 닫기 및 일시정지');
    rail.append(drag,play,file,reset,close);
    picker=document.createElement('input');picker.type='file';picker.accept='video/*';picker.hidden=true;
    status=document.createElement('div');status.className='notice';status.setAttribute('role','status');status.hidden=true;
    panel.append(video,rail,picker,status);shadow.append(style,launch,panel);document.body.append(host);
    updateLauncher();
    launch.addEventListener('click',open);close.addEventListener('click',shut);play.addEventListener('click',toggle);
    video.addEventListener('click',toggle);
    file.addEventListener('click',()=>picker.click());
    reset.addEventListener('click',()=>{saved=null;try{localStorage.removeItem(KEY)}catch{}restore();});
    picker.addEventListener('change',()=>{
      const f=picker.files?.[0];picker.value='';
      if(!f)return;
      if(f.type&&!f.type.startsWith('video/')){setStatus('동영상 파일을 선택해 주세요.');return;}
      try{assign(URL.createObjectURL(f),false);setStatus('선택한 영상은 업로드하지 않아요. ▶ 버튼으로 시작하세요.');}
      catch{setStatus('동영상 파일을 열지 못했어요.');}
    });
    for(const type of ['play','pause','ended','loadedmetadata'])video.addEventListener(type,updatePlay);
    video.addEventListener('playing',()=>{setStatus('');updatePlay()});
    video.addEventListener('error',()=>setStatus('영상 재생 실패. + 버튼으로 기기 영상을 선택하거나 테스트 화면을 알려 주세요.'));
    drag.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.isPrimary===false||gesture)return;
      e.preventDefault();gesture={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:pos.x,y:pos.y};
      rail.classList.add('moving');try{drag.setPointerCapture(e.pointerId)}catch{}
    });
    drag.addEventListener('pointermove',e=>{
      if(!gesture||gesture.id!==e.pointerId)return;
      e.preventDefault();place(gesture.x+e.clientX-gesture.sx,gesture.y+e.clientY-gesture.sy);
    });
    drag.addEventListener('pointerup',e=>finish(e,true));
    drag.addEventListener('pointercancel',e=>finish(e,false));
    drag.addEventListener('lostpointercapture',e=>finish(e,false));
    // Isolate only interaction inside this shadow root; no global touch interception.
    for(const type of ['click','pointerdown','pointermove','pointerup','pointercancel','mousedown','mouseup','touchstart','touchmove','touchend','contextmenu','keydown']){
      shadow.addEventListener(type,e=>{e.stopPropagation();if(type==='contextmenu'&&e.target===drag)e.preventDefault();});
    }
  }
  function sync(){
    if(!isChat()){
      if(host){shut();host.hidden=true;host.style.display='none';}
      return;
    }
    if(!host?.isConnected){
      if(activeUrl&&activeUrl!==defaultUrl)URL.revokeObjectURL(activeUrl);
      activeUrl='';opened=false;gesture=null;mount();
    }
    if(host){host.hidden=false;host.style.display='block';}
  }
  window.addEventListener('resize',requestLayout,{passive:true});
  window.visualViewport?.addEventListener('resize',requestLayout,{passive:true});
  window.visualViewport?.addEventListener('scroll',requestLayout,{passive:true});
  window.addEventListener('popstate',sync);
  window.addEventListener('pageshow',()=>{sync();requestLayout();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();else{sync();requestLayout();}});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
  setInterval(()=>{if(!document.hidden)sync()},1000);
})();
