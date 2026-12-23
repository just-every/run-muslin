import type {Cut} from './cuts.ts'
import type {CustodyGrant} from './custody-rights.ts'
import {permissions} from './permissions.ts'
import type {Grant} from './rights/index.ts'
import {Refusal,type Input,type Store} from './store.ts'

/** The fields of a permission as Record permission labels them. */
const labels={channels:'Channels',publishers:'Publisher',audiences:'Audience',purposes:'Purpose',territories:'Territory',edits:'Permitted edits',
 handoffs:'Allow copies for destination/recipient pairs',endsAt:'Expires at 00:00 UTC'} as const
type Field=keyof typeof labels
/** The same fields as Collect a story labels them. Only a new request to the customer can change theirs. */
const asked:Record<Field,string>={channels:'Where',publishers:'Shown by',audiences:'To whom',purposes:'What for',territories:'In which countries',edits:'You may',
 handoffs:'Who else may get the file',endsAt:'Last day'}
const labelled=(grant:Grant|CustodyGrant)=>'custody' in grant?asked:labels
const scopes=[['channel','channels'],['publisher','publishers'],['audience','audiences'],['purpose','purposes'],['territory','territories']] as const
const quoted=(values:string[]|undefined)=>values?.length?values.map(value=>`"${value}"`).join(', '):'nothing'

/** What stands between one permission and this copy: the field, what it says and what it would have to say. */
function gap(grant:Grant|CustodyGrant,cut:Cut,input:Input,pair:string):{says:string;field?:string;needs?:string;label?:string}|null{
 const labels=labelled(grant)
 const lists=(field:Exclude<Field,'endsAt'>,needs:string)=>({field,says:`lists ${quoted(grant[field])} under "${labels[field]}"`,needs:`"${needs}"`,label:labels[field]})
 const now=Date.now(),stopped=grant.withdrawals?.find(item=>(item.channel==='*'||item.channel===cut.use.channel)&&Date.parse(item.at)<=now)
 if(stopped)return {says:`was taken back at ${stopped.at} (${stopped.reason})`}
 if(grant.endsAt&&Date.parse(grant.endsAt)<=now)return {field:'endsAt',says:`ended at ${grant.endsAt}`,needs:'a later date',label:labels.endsAt}
 if(grant.startsAt&&Date.parse(grant.startsAt)>now)return {field:'startsAt',says:`starts only at ${grant.startsAt}`}
 for(const [key,field] of scopes){
  // Only a customer's permission is held against what the call asks for. Any other copy follows the version's own use.
  const value='custody' in grant&&typeof input[key]==='string'?input[key]:cut.use[key]
  if(!grant[field].includes('*')&&!grant[field].includes(value))return lists(field,value)
 }
 const edit=cut.use.edits.find(edit=>!grant.edits.includes('*')&&!grant.edits.includes(edit))
 if(edit)return lists('edits',edit)
 return grant.handoffs?.includes(pair)?null:lists('handoffs',pair)
}

/** For a connected delivery. The one who prepares it may not read the evidence, so the permission goes by its ID alone. */
export async function missingPair(store:Store,cut:Cut,pair:string):Promise<{field:string;reason:string}|null>{
 const grant=(await permissions(store,cut.use.assetIds)).find(grant=>cut.grantIds.includes(grant.id)&&!grant.handoffs?.includes(pair))
 return grant?{field:'handoffs',reason:`Permission ${grant.id} does not list "${pair}" in handoffs, "${labelled(grant).handoffs}" in the studio. `+('custody' in grant
  ?'Only the customer can allow that: ask in a new request with this pair in scope.handoffs, then make the version again from their new yes.'
  :'If the holder agreed to that, record a new permission with it, restrict the old one and make the version again. Links made under the old permission close when it is restricted.')}:null
}

/** The refused download again, naming the permission, its field and the exact entry that is missing. */
export async function refusedCopy(store:Store,input:Input,error:Refusal):Promise<Refusal>{
 const {status}=error
 const {cutId}=input,destination=String(input.destination??'').trim(),controller=String(input.controller??'').trim()
 if(![403,410].includes(status)||typeof cutId!=='string'||!destination||!controller)return error
 const slash=destination.includes('/')?['destination','Destination']:controller.includes('/')?['controller','Recipient or custodian']:null
 if(status===403&&slash)return new Refusal(`Leave the / out of "${slash[1]}". A permission names both as destination/recipient.`,status,slash[0])
 const cut=await store.get<Cut>('cut',cutId)
 const all=await permissions(store,cut.use.assetIds)
 for(const grant of all.filter(grant=>cut.grantIds.includes(grant.id))){
  const missing=gap(grant,cut,input,destination+'/'+controller)
  if(!missing)continue
  const {field,says,needs,label}=missing,customer='custody' in grant
  const other=customer?all.find(one=>!cut.grantIds.includes(one.id)&&'custody' in one&&!gap(one,cut,input,destination+'/'+controller)):undefined
  // An agreement can end in a full stop of its own.
  const which=`The permission from ${grant.holder} (${(customer?grant.terms:grant.evidence).replace(/\.$/,'')}) ${says}.`
  const wants=` This copy needs ${needs}${field==='endsAt'?customer?'':` under "${label}"`:' there'}.`
  const next=!needs?field?'':customer?` Do not use this again unless ${grant.holder} says yes in a new request.`:' Ask for a new permission before you use this again.'
   :other?`${wants} Another yes from ${grant.holder} (${other.terms.replace(/\.$/,'')}) covers it. In Stories, open their request and make the version again under that use.`
   :customer?`${wants} Only ${grant.holder} can allow that. In Stories, open their request, choose Copy into a new request, add this and ask them. Then make the version again from their new yes.`
   :`${wants} If ${grant.holder} agreed to that, open Rights, record a new permission with it, restrict the old one and make the version again. Links made under the old permission close when you restrict it.`
  return new Refusal(which+next,status,field)
 }
 return error
}
