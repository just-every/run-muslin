/** What a customer gave carries a file name and no headline of its own. On this screen it goes by whom it is from. */
export function nameCustomers({assets,cuts,requests}){
 const who=id=>requests.find(r=>r.id===id)?.name||'A customer',types=new Map(assets.map(a=>[a.id,a.mime]))
 const given=mime=>mime?.startsWith('text/')?'words':'recording'
 for(const asset of assets){
  // The record of where it came from is made here with the answer, so nobody can upload a file under it.
  const [kind,request,part]=asset.source.split(':')
  if(kind!=='proof')continue
  asset.customer=true
  asset.name=who(request)+' · '+(part?'part of their ':'their ')+given(asset.mime)
 }
 for(const cut of cuts)if(cut.custody){
  cut.hook=who(cut.custody.requestId)+' · '+(cut.format==='contribution'?'page with their '+given(types.get(cut.use.assetIds[0])):'quote card')
  cut.cta=''
 }
}
/** Where an original comes from. */
export const about=asset=>asset.customer?'from the customer':asset.origin+' · '+asset.mime
