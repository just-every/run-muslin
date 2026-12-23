import type {Bindings} from '../../auth.server.ts'
import {tellOfErased,tellStops} from './relay.ts'
import {hearStops,letterAddresses,stopOf} from './stops.ts'

/** What the private page of a request shows and records about mail to this person. */
export interface PageLetters {
 /** Null where Muslin holds no address it could write to. */
 said(contact:string):Promise<{stoppedAt:string|null}|null>
 stop(contact:string):Promise<unknown>
}
/** `after` runs work that the person does not wait for. */
export const pageLetters=(env:Bindings,after:(work:Promise<unknown>)=>unknown):PageLetters=>({
 async said(contact){
  return letterAddresses(contact).length?{stoppedAt:(await stopOf(env.DB,contact))?.at??null}:null
 },
 async stop(contact){
  const at=new Date().toISOString(),said=letterAddresses(contact).map(email=>({email,at,said_to:'Muslin, the private page of a request'}))
  await tellOfErased(env,said)
  await hearStops(env.DB,said,'page')
  await after(tellStops(env).catch(error=>console.error('A stop is recorded and the mail relay does not know it yet',error)))
 },
})
