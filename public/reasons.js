import {lastDay,when,where} from './dates.js'

const known=[
 [/^Asset "[^"]+" grant "[^"]+" expired at (\S+)$/,([at])=>'The permission has ended. Its last day was '+lastDay(at)+'.'],
 [/^Asset "[^"]+" grant "[^"]+" was withdrawn for (?:all channels|channel "([^"]+)") at (\S+) \((.*)\)$/s,([channel,at,why])=>
  'The permission '+(channel?'for “'+where(channel)+'” ':'')+(why.startsWith('Participant withdrew')?'was taken back by the customer on '+when(at)+'.':'was withdrawn on '+when(at)+': '+why)],
]
/** Why a use is closed, for the owner. A sentence that is not known here stands as it is. */
export function plain(reasons){
 return [...new Set(reasons.map(reason=>{
  for(const [form,say] of known){
   const found=form.exec(reason)
   if(found)return say(found.slice(1))
  }
  return reason
 }))]
}
