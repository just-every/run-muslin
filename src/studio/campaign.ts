import {campaignUrl,projectCampaign} from './delivery/validation.ts'
import {Refusal,type Input} from './store.ts'

export function campaign(input:Input){
 try{return projectCampaign(input)}
 catch{throw new Refusal('Use a public campaignId and UTM tags with short public identifiers only')}
}

export function publicLink(input:Input,key:'url'|'ctaUrl'|'href'){
 try{return campaignUrl(input[key])}
 catch{throw new Refusal('Use a public HTTPS '+key+' with only unique UTM tags and no private link or fragment')}
}
