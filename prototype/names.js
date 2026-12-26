const marks = {
 yomu: ['yomu','ヨム',el('mark').innerHTML],
 vell: ['Vell','ヴェル','<path fill="#252624" d="M.5 3h9.7L21 30l-1.5 3h-7z"/><path fill="#de4b30" d="M14 3h7.9l3.2 8-4 10zM29.5 3h10L26.7 33h-10z"/>'],
 nodo: ['NODO','ノド','<path fill="#242725" d="M1 3q10-1 17 5v25q-6-6-17-5z"/><path fill="#dd4a32" d="M39 3q-10-1-17 5v25q6-6 17-5z"/>'],
 kiosk: ['Kiosk','キオスク','<path fill="#242725" d="M5 17h5v12h20V17h5v17H5zM13 21h14v5H13z"/><path fill="#d64b2e" d="M6 2h28l5 10q-4 7-9 0-5 7-10 0-5 7-10 0-5 7-9 0z"/>'],
 lede: ['Lede','リード','<path fill="#242725" d="M9 3h11l-7 23h20l-2 6H1z"/><circle cx="30" cy="10" r="7" fill="#dd4b2d"/>'],
 spool: ['Spool','スプール','<g fill="none" stroke-width="5.5" stroke-linecap="round"><path stroke="#282928" d="M4 6h30M5 30h31"/><path stroke="#da4d32" d="M8 13l23-1-22 12 23-1"/></g>'],
 nagi: ['凪','なぎ','<circle fill="#db4b2d" cx="20" cy="12" r="10"/><path fill="#282928" d="M1 18h38v3H1zM6 25h28v3H6zM14 32h12v2H14z"/><path fill="#fffef9" d="M2 16h36v2H2z"/>']
}
const nameDialog=el('nameDialog'), switchBrand=el('switchBrand')
function applyIdentity(key){
 const [name,reading,drawing]=marks[key]
 el('mark').innerHTML=drawing
 el('choices').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.choice===key)))
 document.body.dataset.brand=key
 document.title=name+'　｜　個人用フィードリーダー'
 switchBrand.innerHTML=mark+'<span data-product></span>'+icon('chevron-down')
 switchBrand.setAttribute('aria-label','名前を試す　'+name)
 document.querySelectorAll('[data-product]').forEach(e=>e.textContent=name)
 document.querySelectorAll('[data-repo]').forEach(e=>e.textContent='upamune/'+key)
}
for(const [k,[name,kana,drawing]] of Object.entries(marks)){
 const b=document.createElement('button')
 b.type='button';b.className=k;b.dataset.choice=k
 b.innerHTML='<svg aria-hidden="true" viewBox="0 0 40 36">'+drawing+'</svg><b>'+name+'</b><small>'+kana+'</small>'
 b.onclick=()=>{applyIdentity(k);nameDialog.close()}
 el('choices').append(b)
}
switchBrand.onclick=()=>{nameDialog.showModal();nameDialog.querySelector('button[aria-pressed=true]').focus()}
el('nameClose').innerHTML=icon('x')
el('nameClose').onclick=()=>nameDialog.close()
nameDialog.onclick=ev=>{if(ev.target===nameDialog){const r=nameDialog.getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)nameDialog.close()}}
applyIdentity('yomu')
