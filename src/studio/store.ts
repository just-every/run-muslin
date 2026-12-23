export type Input = Record<string, unknown>
export class Refusal extends Error {
 readonly status:number
 /** The input or permission field to correct, where one field is the reason. */
 readonly field?:string
 constructor(message: string,status=422,field?:string) { super(message);this.status=status;this.field=field }
}
export function field(input: Input, key: string, max=512) {
 const value = input[key]
 if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Refusal('Check '+key)
 return value.trim()
}
export function list(input: Input, key:string) {
 const items=input[key]
 if (!Array.isArray(items) || !items.length) throw new Refusal('Check '+key)
 return [...new Set(items.map(value=>field({[key]:value}, key)))]
}
export function json(data:unknown, status=200) {
 return Response.json(data,{status, headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
}
export async function hash(bytes:Uint8Array) {
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.slice().buffer))].map(n=>n.toString(16).padStart(2,'0')).join('')
}
export type Row<T> = T & {id:string;actor:string;createdAt:string}
interface Stored {id:string;actor:string;created_at:string;body:string}
function decode<T>(row:Stored):Row<T>{
 return {...JSON.parse(row.body),id:row.id,actor:row.actor,createdAt:row.created_at}
}
export type Transition=(kind:string,id:string,record:object,at:string,afterInsert?:boolean)=>D1PreparedStatement|null
export type WriteBatch = NonNullable<import('../modules/agent-door/index.ts').ToolContext['approvalBatch']>
export class Store {
 readonly db:D1Database
 readonly actor:string
 readonly transition?:Transition
 readonly writeBatch?:WriteBatch
 constructor(db:D1Database,actor:string,transition?:Transition,writeBatch?:WriteBatch){
  this.db=db;this.actor=actor;this.transition=transition;this.writeBatch=writeBatch
 }
 commit([primary,...dependents]:D1PreparedStatement[]){
  return this.writeBatch?this.writeBatch(primary,dependents):this.db.batch([primary,...dependents])
 }
 async get<T>(kind:string,id:string){
  const row=await this.db.prepare('SELECT * FROM studio_records WHERE id=? AND kind=?').bind(id,kind).first<Stored>()
  if(!row)throw new Refusal('Unknown '+kind,404)
  return decode<T>(row)
 }
 // Newest first. A restored archive does not keep the physical row order, so time comes before it here and
 // wherever a row counts as the latest.
 async all<T>(kind:string,assetId?:string){
  const query=assetId
   ?this.db.prepare('SELECT r.* FROM studio_records r JOIN studio_ingredients i ON r.id=i.record_id WHERE r.kind=? AND i.asset_id=? ORDER BY r.created_at DESC,r.rowid DESC').bind(kind,assetId)
   :this.db.prepare('SELECT * FROM studio_records WHERE kind=? ORDER BY created_at DESC,rowid DESC').bind(kind)
  return (await query.all<Stored>()).results.map(decode<T>)
 }
 async save<T extends object>(kind:string,value:T,assets:string[]=[],bytes?:Uint8Array,id=crypto.randomUUID() as string){
  const createdAt=new Date().toISOString()
  const commands=[this.db.prepare('INSERT INTO studio_records(id,kind,actor,created_at,body) VALUES(?,?,?,?,?)').bind(id,kind,this.actor,createdAt,JSON.stringify(value))]
  // A contribution's file adds its request to the index by itself, so a request named here goes in first.
  if(assets.length)commands.push(this.db.prepare(
   "INSERT INTO studio_ingredients(record_id,asset_id) SELECT ?,value FROM json_each(?) ORDER BY value LIKE 'proof:%' DESC"
  ).bind(id,JSON.stringify([...new Set(assets)])))
  if(bytes)for(let at=0;at<bytes.length;at+=256000)commands.push(this.db.prepare('INSERT INTO studio_outputs VALUES(?,?,?)').bind(id,at,bytes.slice(at,at+256000).buffer))
  const event=this.transition?.(kind,id,value,createdAt)
  if(event)commands.push(event)
  await this.commit(commands)
  return {...value,id,actor:this.actor,createdAt}
 }
 async bytes(id:string,digest:string){
  const rows=await this.db.prepare('SELECT data FROM studio_outputs WHERE cut_id=? ORDER BY part').bind(id).raw<[ArrayBuffer]>()
  const bytes=await new Blob(rows.map(([part])=>new Uint8Array(part))).arrayBuffer()
  if(!bytes.byteLength || await hash(new Uint8Array(bytes))!==digest) throw new Refusal('Output unavailable',410)
  return bytes
 }
}
