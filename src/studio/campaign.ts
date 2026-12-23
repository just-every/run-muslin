import {campaignUrl,projectCampaign} from './delivery/validation.ts'
import {Refusal,type Input} from './store.ts'

export function campaign(input:Input){
 try{return projectCampaign(input)}
 catch{throw new Refusal('Use a public campaignId and UTM tags with short public identifiers only')}
}

export function publicLink(input:Input,key:'url'|'ctaUrl'|'href'){
 try{return campaignUrl(input[key])}
 catch{throw new Refusal(key+' must be a public HTTPS address. The only query allowed is utm_ tags, each once. No fragment, port, sign-in or private link, and no reserved name such as .example or .test')}
}
