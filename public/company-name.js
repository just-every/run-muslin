import {el,ask,button,call} from './forms.js'

// The studio reads this anew with every refresh.
let read={name:'',company:false,change:false}
export const learn=customersRead=>{read=customersRead}
export const companyName=()=>read.company?read.name:''

const question='Your company’s name, as customers know it'
function name(value,then){
 ask('What customers read',[['name',question,value]],'Save',async({name})=>{
  await call('company.name',{name})
  await then()
 },{title:'Your requests come from this name',detail:'It stands in the mail, on the private page and wherever that page speaks of you.'})
}

/** Who asks, above the requests. */
export function askedBy(refresh){
 const line=el('p',read.company?'Customers read your requests as coming from '+read.name+'. ':'Your requests come from “'+read.name+'”. Nobody has confirmed yet that customers know the company by that name. ')
 if(read.change)line.append(button(read.company?'Change the name':'Give your company’s name',()=>name(companyName(),refresh)))
 return line
}

/** The first request waits until its reader can know who asks. */
export function named(refresh,next){
 if(read.company||!read.change)next()
 // The first dialog closes by itself when its work is done, so the next one opens after that.
 else name('',async()=>{await refresh();setTimeout(next)})
}
