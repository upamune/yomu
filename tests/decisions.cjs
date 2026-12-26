const assert=require('node:assert/strict')
const model=require('../prototype/model.js')
const now=Date.UTC(2026,11,27)
let seed=0x20261227
const rand=limit=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*limit)}
const sample=a=>a[rand(a.length)]
const bands=['off','highlight','star']
const manual=['inherit',...bands]
let cases=0
for(const fixed of manual)for(const enabled of [true,false]){
 let floor=0
 for(let score=0;score<=100;score++){
  const mark=model.resolve(score,enabled,fixed)
  const expected=fixed!=='inherit'?fixed:!enabled||score<=54?'off':score<=79?'highlight':'star'
  assert.equal(mark,expected)
  assert.ok(bands.indexOf(mark)>=floor)
  floor=bands.indexOf(mark)
  cases++
 }
}
const blank={days:21,enabled:true,settings:{},history:[]}
const profile={id:'demo',topic:'技術',source:'Source'}
const sampleVote=model.change(blank,profile,'vote','more',now)
assert.equal(model.decide(profile,sampleVote,now).score,72)
assert.equal(model.decide(profile,sampleVote,now+21*model.day).score,51)
assert.equal(model.decide(profile,sampleVote,now+181*model.day).score,30)
assert.equal(model.decide(profile,model.change(sampleVote,profile,'vote','less',now),now).score,0)
assert.equal(model.decide(profile,model.change(sampleVote,profile,'vote',null,now),now).score,30)
const clocks=['07:30','12:15','18:30']
for(let time of ['00:00','07:30','07:31','12:15','18:30','18:31']){
 assert.equal(clocks.filter((_,i)=>model.inWindow(time,clocks,i)).length,time>'18:30'?0:1)
}
const n=10000
for(let i=0;i<n;i++){
 const items=Array.from({length:rand(16)+1},(_,k)=>({id:'a'+k,topic:'topic'+rand(3),source:'source'+rand(4),time:sample(clocks),level:sample(bands)}))
 let state={...blank,days:sample([7,21,60]),enabled:!!rand(2)}
 const old=now-rand(240)*model.day
 for(let item of items)state=model.change(state,item,'vote',sample(['less','more']),old)
 const item=sample(items),fixed=sample(manual)
 const fixedState=model.change(state,item,'manual',fixed,now)
 assert.deepEqual(model.change(fixedState,item,'manual',fixed,now),fixedState)
 for(const age of [0,60,181]){
  const d=model.decide(item,fixedState,now+age*model.day)
  assert.ok(Number.isInteger(d.score)&&d.score>=0&&d.score<=100)
  if(age===181)assert.equal(d.score,30)
  if(fixed!=='inherit')assert.equal(d.level,fixed)
  assert.ok(bands.includes(d.level))
 }
 const rule={mode:sample(['instant','edition']),filter:sample(['all','picks','stars'])}
 const slot=rand(3)
 const matches=model.select([...items,...items],rule,clocks,slot)
 const valid=items.filter(a=>(rule.mode==='instant'||a.time===clocks[slot])&&
  (rule.filter==='all'||(rule.filter==='picks'?a.level!=='off':a.level==='star')))
 assert.deepEqual(matches,valid)
 if(valid.length){
  const chosen=rule.mode==='instant'?valid.slice(0,1):valid
  const data=model.payload('evt','edition',rule.mode,chosen)
  assert.equal(data.articles.length,chosen.length)
  assert.ok(data.articles.every(a=>!(a.starred&&a.highlighted)&&!('topic' in a)))
 }
}
console.log('PASS decisions='+cases+' randomized='+n+' seed=0x20261227')
