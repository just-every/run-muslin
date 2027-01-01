import {el,button,call,sourceDialog,grantDialog,notice} from './forms.js'
import {resetPlayer} from './player.js'
import {archive,restore,findHistory,moveIn} from './transfer.js'
import {stories} from './contributions.js'
import {collect} from './story-request.js'
import {record} from './recording.js'
import {box,menu,go,count,glyph,status} from './controls.js'
import {rights,privateBriefs} from './terms.js'
import {candidates,releaseButton} from './release.js'
import {edit,ledger,variants,versions} from './editor.js'
import {format,cutLabel} from './placements.js'
import {withdrawn} from './withdrawals.js'
import {ending} from './endings.js'
import {leftOpen,leftStories,readLeft} from './left-links.js'
import {askedBy,learn} from './company-name.js'
import {about,nameCustomers} from './customers.js'

const desk=document.querySelector('#desk')
const query=new URLSearchParams(location.search)
const creation=menu('Add media',[
 button('Record a demo',()=>record(refresh)),button('Collect a story',()=>collect(refresh)),
 button('Add source',()=>sourceDialog(refresh)),button('Import sources',()=>moveIn(refresh))
],'+')
const historyMenu=menu('History options',[
 button('Export archive',archive),button('Search history',findHistory),button('Restore history',restore)
])
const tabs={edit:'Edit',variants:'Versions',placements:'Where it went',rights:'Rights'}
const sections={cuts:'Cuts',sources:'Sources',stories:'Stories',all:'Where it went',briefs:'Briefs',agents:'Agents',
 ...('owner' in document.body.dataset&&{keys:'Connect an agent'})}
function navigation(ctx){
 const {view,asset,cut}=ctx
 const rail=document.querySelector('#rail'),bar=document.querySelector('#bar')
 const brand=go('','cuts',null,null,'wordmark'),mark=el('img')
 mark.src='/brand/mark.svg';mark.alt=''
 brand.append(mark,el('span',document.body.dataset.workspace))
 brand.href='/app'
 const editor=view in tabs
 document.body.classList.toggle('editing',editor)
 const home=go('Creative studio','cuts',null,null,'crumb')
 const trail=box('crumbs')
 trail.append(home)
 if(editor)trail.append(' / ',go('Cuts','cuts'),' / ',el('span',cut?.hook||asset?.name||'New cut'))
 const links=el('nav','','tabs')
 links.setAttribute('aria-label','Cut')
 rail.replaceChildren()
 for(const [key,name] of Object.entries(sections)){
  const a=go('',key)
  if(key==='agents')a.href='/agents'
  if(key==='keys')a.href='/agents/keys'
  if(key===(editor?'cuts':view))a.setAttribute('aria-current','page')
  a.append(glyph(name.split(' ')[0]),el('span',name))
  a.setAttribute('aria-label',name);a.dataset.tip=name
  rail.append(a)
 }
 if(editor)for(const [key,name] of Object.entries(tabs)){
  const a=go(name,key,asset,cut)
  if(view===key)a.setAttribute('aria-current','page')
  links.append(a)
 }
 const actions=box('barActions')
 actions.append(creation,historyMenu)
 if(editor)actions.append(releaseButton(ctx))
 bar.replaceChildren(brand,trail,links,actions)
}
function library({data,view}){
 const list=box('card library')
 if(view==='sources'){
  for(const a of data.assets){
   const row=go('','edit',a,null,'row')
   row.append(el('strong',a.name),el('span','Private original'),el('small',about(a)+(a.customer?'':' · '+a.source)))
   list.append(row)
  }
 }else{
  for(const c of data.cuts){
   const a=data.assets.find(a=>c.use.assetIds.includes(a.id))
   const row=go('','edit',a,c,'row')
   row.append(el('strong',c.hook),status(c.allowed?'permitted':'blocked'),el('small',format(c)+' · '+count(data.placements.filter(p=>p.cutId===c.id).length)+' · Cut '+c.id))
   list.append(row)
  }
 }
 if(!list.childElementCount)list.append(el('p',view==='sources'?'No sources yet. Use + to add a source.':'Nothing is cut yet.'),go('New cut','edit',data.assets[0]))
 return list
}
function empty(){
 const layout=box('edit'),welcome=box('empty'),right=box('stack')
 welcome.append(glyph('Camera'),el('p','Start with a take of the real product or a customer’s own words.'))
 const add=button('＋ Add media',()=>{creation.firstChild.focus();creation.firstChild.click()},'primary')
 welcome.append(add)
 for(const [title,note] of [['Destinations','No versions yet'],['Sources in this cut','Nothing added'],['Where it went','Each place appears here after you share, download or log a copy.']]){
  const card=box('card')
  card.append(el('h2',title),el('p',note));right.append(card)
 }
 layout.append(welcome,right)
 return layout
}
function render(ctx){
 const {data,view,asset,cut}=ctx
 navigation(ctx)
 const heading=cut?cutLabel('h1',cut,ctx.cuts):el('h1',view in tabs?asset?.name||'New cut':sections[view])
 document.title=heading.textContent+' · '+document.body.dataset.workspace
 desk.replaceChildren(heading)
 if(view in tabs){
  if(!asset){desk.append(empty());return}
  const line=box('subline')
  line.append(versions(ctx))
  if(cut){
   line.append(el('span',format(cut)))
   if(data.briefs.some(b=>b.id===cut.briefId)){
    const a=go('Brief','briefs');a.href+='&brief='+encodeURIComponent(cut.briefId);line.append(a)
   }
  }else line.append(el('span','Private original · '+about(asset)))
  desk.append(line,({edit,variants,placements:ledger,rights})[view](ctx))
 }else if(view==='all')desk.append(ledger(ctx))
 else if(view==='stories'){
  const open=query.get('request')
  query.delete('request')
  const left=data.left.find(row=>row.id===open)
  stories(data.requests,refresh,left?null:open,data.answers.says)
  if(left)readLeft(left)
  desk.append(askedBy(refresh),el('p',data.withdrawals.says),leftStories(data.left))
  if(!data.requests.length)desk.append(el('p','No customer stories yet. Choose Collect a story from + to prepare a private packet.'))
 }else if(view==='briefs'){
  const briefs=privateBriefs(data.briefs)
  for(const d of briefs.querySelectorAll('details'))d.open=d.dataset.evidence==='brief:'+query.get('brief')
  if(!data.briefs.length)briefs.append(el('p','No briefs yet. Creating a channel asset saves its brief here.'))
  desk.append(briefs)
 }else desk.append(library(ctx))
}
let turn=0
async function refresh(assetId,cutId,page){
 const ticket=++turn
 try{
  const data=await call('studio')
  if(ticket!==turn)return
  learn(data.customersRead)
  nameCustomers(data)
  const requested=page||query.get('view')
  const view=Object.hasOwn(tabs,requested)||Object.hasOwn(sections,requested)?requested:'edit'
  const editor=Object.hasOwn(tabs,view)
  const id=assetId||query.get('source')
  const asset=editor?(id?data.assets.find(a=>a.id===id):data.assets[0]):null
  const cuts=editor?data.cuts.filter(c=>c.use.assetIds.includes(asset?.id)):data.cuts
  const selected=assetId?cutId:query.get('cut')
  const cut=editor&&selected?cuts.find(c=>c.id===selected):null
  const placements=editor?data.placements.filter(p=>p.use.assetIds.includes(asset?.id)):data.placements
  const ctx={view,asset,cut,cuts,data,placements,refresh}
  ctx.targets=candidates(ctx)
  resetPlayer()
  notice.textContent=''
  withdrawn(document.querySelector('#withdrawn'),ctx)
  ending(document.querySelector('#ending'),ctx)
  leftOpen(document.querySelector('#left'),ctx)
  if(editor&&(id&&!asset||selected&&!cut)){
   navigation(ctx);desk.replaceChildren(el('h1','Version unavailable'),go('Choose a version','cuts'));return
  }
  if(assetId||page){
   const url=new URL(go('',view,asset,cut).href)
   history.replaceState(null,'',url)
   for(const key of ['view','source','cut'])url.searchParams.has(key)?query.set(key,url.searchParams.get(key)):query.delete(key)
  }
  document.querySelector('#stories').replaceChildren()
  render(ctx)
  return ctx
 }catch(e){notice.textContent=e.message}
}
// Private terms travel only in the fragment. Clear it before fetching the signed-in source.
const proposal=new URLSearchParams(location.hash.slice(1))
if(proposal.has('terms'))history.replaceState(null,'',location.pathname+location.search)
refresh().then(ctx=>{
 if(location.pathname==='/app/import')return moveIn(refresh)
 if(!proposal.has('terms')||ctx?.view!=='rights'||!ctx.asset||ctx.cut||ctx.asset.id!==proposal.get('assetId'))return
 if(!('owner' in document.body.dataset)){notice.textContent='Only the owner can confirm this permission.';return}
 if(ctx.asset.origin!=='company'||ctx.asset.customer||!['image/png','image/jpeg'].includes(ctx.asset.mime))return
 if(proposal.get('holder')==='HOLDER')proposal.delete('holder')
 if(proposal.get('terms')==='TERMS')proposal.delete('terms')
 grantDialog(ctx.asset,refresh,proposal)
})
