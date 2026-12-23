import {el,ask,button,call} from './forms.js'

const question='Your company’s name, as customers know it'
function name(value,then){
 ask('What customers read',[['name',question,value]],'Save',async({name})=>{
  await call('company.name',{name})
  await then()
 },{title:'Your requests come from this name',detail:'It stands in the mail, on the private page and wherever that page speaks of you.'})
}

/** Who asks, above the requests. */
export function askedBy({name:now,company,change},refresh){
 const line=el('p',company?'Customers read your requests as coming from '+now+'. ':'Your requests come from “'+now+'”. Customers may not know who that is. ')
 if(change)line.append(button(company?'Change the name':'Give your company’s name',()=>name(company?now:'',refresh)))
 return line
}

/** The first request waits until its reader can know who asks. */
export function named({company,change},refresh,next){
 if(company||!change)next()
 // The first dialog closes by itself when its work is done, so the next one opens after that.
 else name('',async()=>{await refresh();setTimeout(next)})
}
