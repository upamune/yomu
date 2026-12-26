import {type Panel,useReader} from '../lib/view'
import {Sheet} from './common'
import {Shelf} from './shelf'
import {ArticleActions,Batch,Conflicts,Search,Taste} from './actions'
import {Devices,Evaluation,Settings} from './settings'
import {Discover,SourceSettings} from './subscriptions'
import {Delivery,Issues} from './delivery'
import {Editor,Review} from './wiki'
import {Chat,Threads} from './chat'

const shortcuts={'J / K':'次の記事・前の記事','S':'保存の切り替え','M':'既読の切り替え','F':'スターの切り替え','R':'関心を調整','/':'検索','?':'キーボード操作','Esc':'閉じる・一覧へ戻る'}
export function Panels({panel,dark,toggle}:{panel:Panel;dark:boolean;toggle:()=>void}){
 const simple={keys:Keys,review:Proposals,settings:Settings,delivery:Delivery,issues:Issues,devices:Devices,evaluation:Evaluation,threads:Threads,search:Search,batch:Batch,conflicts:Conflicts}
 if(Object.hasOwn(simple,panel.kind)){
 const View=Reflect.get(simple,panel.kind)
 return <View/>
 }
 switch(panel.kind){
 case 'menu':return <Sheet title="メニュー"><Shelf dark={dark} toggle={toggle}/></Sheet>
 case 'wiki':return <Editor {...panel}/>
 case 'proposal':return <Review proposal={panel.proposal}/>
 case 'chat':return <Chat panel={panel}/>
 case 'add':return <Discover source={panel.source}/>
 case 'source':return <SourceSettings source={panel.source}/>
 case 'taste':return <Taste article={panel.article}/>
 case 'article':return <ArticleActions article={panel.article}/>
 }
}

function Proposals(){
 const {open,library}=useReader()
return <Sheet title="承認待ち">{library.proposals.map(row=><button type="button" className="row" key={row.id} onClick={()=>open({kind:'proposal',proposal:row})}>{row.title}</button>)}</Sheet>
}
function Keys(){
return <Sheet title="キーボード操作">{Object.entries(shortcuts).map(([key,label])=><div className="row" key={key}><span>{label}</span><kbd>{key}</kbd></div>)}</Sheet>
}
