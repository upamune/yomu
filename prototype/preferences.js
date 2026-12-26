// Static preview. No URLs, account details or secrets are accepted here.
const m = YomuModel
const topics = ['旅','音声制作','アプリ開発','建築','旅','気象','データ基盤','デザイン','旅','アプリ開発','カフェ','音声制作']
const prefsKey = 'yomu.preview.4'
const levelLabel = {star:'スター',highlight:'強調',off:'なし',inherit:'自動'}
const reactions = {more:'読みたい',less:'今は違う',saved:'あとで読む',wiki:'Wiki 保存',star:'スター',highlight:'手動の強調',off:'手動で解除'}
const channels = ['email','webhook']
const labels = { email:'メール', webhook:'Webhook' }
let interests, routes, previewSlot=0, channel='email', picksOnly=false, previewEvent, previewIndex=0, channelDraft
const initial=()=>{
 const now=Date.now()
 const history=[['旅','more',7],['音声制作','more',13],['アプリ開発','star',4],['アプリ開発','more',2],['気象','less',18],['建築','more',27]]
  .map(([topic,kind,days],i)=>({topic,kind,id:'example-'+i,source:'',action:'example',at:now-days*m.day}))
 return {enabled:true,days:21,settings:{},history}
}
const describe=i=>({
 id:'a'+(i+1),topic:topics[i]||'製本',source:feeds[articles[i][0]][0]
})
function startPrefs(){
 interests=initial()
 routes={email:{enabled:false,mode:'edition',filter:'picks'},webhook:{enabled:false,mode:'instant',filter:'stars'}}
 let last
 try{last=JSON.parse(localStorage.getItem(prefsKey))}catch{}
 if(last?.version===4){
  interests=last.interests
  routes=last.routes
  times=last.times
  week=last.week
  saved=new Set(last.saved)
  if(last.wiki)wiki=new Map(last.wiki)
  if(!m.inWindow(articles[cur][1],times,0))slot=Math.max(0,times.findIndex(t=>t>=articles[cur][1]))
  if(!m.inWindow(articles[cur][1],times,slot)){cur=list()[0]??-1;opened=cur>=0}
 }else{
  interests=m.change(interests,describe(2),'saved','saved',Date.now())
  persistPrefs()
 }
}
function persistPrefs(){
 // Only sample IDs are stable across reloads. Newly tested URLs and records never leave this tab.
 const stable=id=>/^a([1-9]|1[0-2])$/.test(id)
 const fixed={...interests,settings:Object.fromEntries(Object.entries(interests.settings).filter(([id])=>stable(id))),
  history:interests.history.filter(e=>(stable(e.id)||e.action==='example')&&Date.now()-e.at<=m.day*180)}
 try{localStorage.setItem(prefsKey,JSON.stringify({version:4,interests:fixed,routes,times,week,
   saved:[...saved].filter(i=>i<12),wiki:[...wiki].filter(([i])=>i<12)}))}catch{}
}
const decision=i=>m.decide(describe(i),interests,Date.now())
const isPick=i=>m.accepts(decision(i).level,picksOnly?'stars':'picks')
const markName=i=>{
 const d=decision(i)
 return (d.manual==='inherit'?'自動':'手動')+' ・ '+levelLabel[d.level]
}
function badge(i){
 const d=decision(i)
 return d.level==='off'?'':`<span role="img" aria-label="${markName(i)}" title="${markName(i)}" class="flag ${d.level}">${icon(d.level==='star'?'star':'marker',d.level==='star'?'filled':'')}</span>`
}
function preferenceTools(i){
 const d=decision(i),star=d.level==='star'
 return `<span class="rating">${ib('star','star',star?'スターを外す':'スターを付ける',star?'gold':'',star)}${ib('taste','tune','関心を調整　'+markName(i),d.level==='highlight'?'gold':'')}</span>`
}
function learn(i,action,value){
 interests=m.change(interests,describe(i),action,value,Date.now());persistPrefs()
}
function updateRatings(){
 if(scope==='picks' && !list().includes(cur))return setScope('picks')
 preserve();render()
}
function toggleStar(){
 if(cur<0)return
 learn(cur,'manual',decision(cur).level==='star'?'off':'star')
 updateRatings()
}
const segmented=(id,items,val)=>`<div class="segment" role="group" id="${id}">${items.map(([k,label])=>
 `<button type="button" data-set="${id}" data-value="${k}" aria-pressed="${String(val)===k}">${label}</button>`).join('')}</div>`
const toggle=(id,title,checked)=>`<label class="setting" for="${id}"><span>${title}</span><input type="checkbox" class="toggle" id="${id}" role="switch" ${checked?'checked':''}></label>`
function adjust(i,focus=''){
 const article=describe(i),d=decision(i),last=interests.history.find(e=>e.action==='vote'&&e.id===article.id)?.kind
 const meter=`<div class="score"><b>${esc(article.topic)}</b><span>${markName(i)}</span><strong>${d.score}<small> / 100</small></strong></div>
 <div class="meter"><i style="width:${d.score}%"></i></div>`
 const reason=d.reasons[0]
 const title=reason?esc(reason.basis)+' ・ '+reactions[reason.kind]+' · '+(reason.action==='example'?'サンプル履歴':(Math.floor((Date.now()-reason.at)/m.day)||'今日')+(Date.now()-reason.at>=m.day?'日前':'')):'履歴なし'
 modal('関心を調整',`<div class="preference">
 <div class="ratingBlock">${meter}<div class="hint">${title}</div></div>
 ${segmented('vote',[['more',icon('like')+'読みたい'],['less',icon('dislike')+'今は違う']],last)}
 <div class="sectionLabel">この記事</div>
 ${segmented('manual',[['inherit','自動'],['star','スター'],['highlight','強調'],['off','なし']],d.manual)}
 ${toggle('autoRate','自動でスター・強調',interests.enabled)}
 <div class="setting"><label for="decay">関心の半減期</label><select id="decay">${[7,21,60].map(k=>`<option value="${k}" ${interests.days===k?'selected':''}>${k}日</option>`).join('')}</select></div>
 <div class="between">${interests.history.some(e=>e.action==='example')?'<button data-pref="clear" class="link">サンプル履歴を外す</button>':'<span></span>'}<button data-pref="done" class="btn primary">完了</button></div>
 </div>`,()=>{
  const dbox=el('modal')
  const refresh=key=>{persistPrefs();shelf();rows();adjust(i,key)}
  dbox.querySelectorAll('[data-set]').forEach(b=>b.onclick=()=>{
   const {set,value}=b.dataset
   learn(i,set,set==='vote'&&value===last?null:value)
   refresh(`[data-set="${set}"][data-value="${value}"]`)
  })
  el('decay').onchange=e=>{interests.days=+e.target.value;refresh('#decay')}
  el('autoRate').onchange=e=>{interests.enabled=e.target.checked;refresh('#autoRate')}
  const clear=dbox.querySelector('[data-pref=clear]')
  if(clear)clear.onclick=()=>{interests.history=interests.history.filter(e=>e.action!=='example');refresh('[data-pref=done]')}
  dbox.querySelector('[data-pref=done]').onclick=()=>close()
  if(focus)dbox.querySelector(focus)?.focus({preventScroll:true})
 })
}
function articleRecords(){
 return articles.map((a,i)=>({...describe(i),time:a[1],title:a[2],url:'https://reader.example/articles/'+(i+1),level:decision(i).level}))
  .sort((a,b)=>b.time.localeCompare(a.time))
}
function deliveryBox(){
 channelDraft=JSON.parse(JSON.stringify(routes))
 previewSlot=Math.min(slot,times.length-1)
 previewIndex=0
 showDelivery()
}
function showDelivery(){
 const rule=channelDraft[channel]
 const instant=rule.mode==='instant'
 modal('配信',`<div class="delivery">
 ${segmented('channel',channels.map(k=>[k,icon(k==='email'?'mail':'hook')+labels[k]]),channel)}
 ${toggle('routeOn',channel==='email'?'me@example.com':'hooks.example/yomu',rule.enabled)}
 <div class="setting"><label for="mode">タイミング</label><select id="mode"><option value="edition" ${instant?'':'selected'}>定時便</option><option value="instant" ${instant?'selected':''}>新着ごと</option></select></div>
 <div class="setting"><label for="subset">対象</label><select id="subset">${[['all','すべて'],['picks','スターと強調'],['stars','スターのみ']].map(([k,v])=>`<option value="${k}" ${rule.filter===k?'selected':''}>${v}</option>`).join('')}</select></div>
 <div id="previewDelivery"></div>
 <div class="between"><small>プレビューのみ</small><button class="btn primary" id="keepRoutes">設定を保存</button></div>
 </div>`,()=>{
  const reset=()=>{previewIndex=0;showDelivery()}
  $$('#channel button').forEach(b=>b.onclick=()=>{channel=b.dataset.value;reset();el('channel').querySelector('[aria-pressed=true]').focus({preventScroll:true})})
  el('routeOn').onchange=e=>{rule.enabled=e.target.checked}
  el('mode').onchange=e=>{rule.mode=e.target.value;previewIndex=0;showSample()}
  el('subset').onchange=e=>{rule.filter=e.target.value;previewIndex=0;showSample()}
  el('keepRoutes').onclick=()=>{routes=channelDraft;persistPrefs();close();shelf()}
  showSample()
 })
}
function showSample(){
 const rule=channelDraft[channel],instant=rule.mode==='instant'
 const matches=m.select(articleRecords(),rule,times,previewSlot)
 const shown=instant?matches.slice(previewIndex,previewIndex+1):matches
 const title=instant?shown[0]?.title:`yomu ・ ${phase(times[previewSlot])[0]} ${times[previewSlot]}`
 const variants=instant?matches.map((a,i)=>[i,`${i+1} / ${matches.length} ・ ${a.time}`]):times.map((t,i)=>[i,t])
 const selected=instant?previewIndex:previewSlot
 const content=shown.length?m.payload('evt_'+crypto.randomUUID(),title,rule.mode,shown):null
 previewEvent=content
 const rendered=!content?'該当記事なし':channel==='email'?`<div class="mailSample"><strong>${esc(title)}</strong>${shown.map(a=>`<div><small>${esc(a.source)}</small>${instant?'':esc(a.title)}<span>${esc(a.url)}</span></div>`).join('')}</div>`:`<pre>${esc(JSON.stringify(content,null,2))}</pre>`
 el('previewDelivery').innerHTML=`<div class="previewLine"><span>${instant?'新着':'定時便'} ・ ${matches.length}件</span>${variants.length?`<select aria-label="配信例" id="sampleAt">${variants.map(([key,label])=>`<option value="${key}" ${selected===key?'selected':''}>${label}</option>`).join('')}</select>`:''}${content?ib('export','download','配信用 JSON を保存'):''}</div><div class="messageSample">${rendered}</div>`
 if(el('sampleAt')) el('sampleAt').onchange=e=>{if(instant)previewIndex=+e.target.value;else previewSlot=+e.target.value;showSample();el('sampleAt').focus({preventScroll:true})}
}
function downloadEvent(){
 if(!previewEvent)return
 const data=new Blob([JSON.stringify(previewEvent,null,2)],{type:'application/json'})
 const link=document.createElement('a')
 link.href=URL.createObjectURL(data);link.download='yomu-event.json';link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
