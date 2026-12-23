import {withLength} from './library/webm-length.ts'
import {withoutDetails} from './proof/media-formats.ts'

const entities:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
export const escape=(value:string)=>value.replace(/[&<>"']/g,character=>entities[character])
const encoder=new TextEncoder()
/** The start of a page that loads nothing from anywhere, up to its styles. */
export const pageHead=(title:string,css:string)=>'<!doctype html><html lang="en"><meta charset="utf-8">'+
 '<meta name="viewport" content="width=device-width, initial-scale=1">'+
 '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; media-src data:; style-src \'unsafe-inline\'">'+
 '<title>'+escape(title)+'</title><style>'+css+'</style>'

/** A page that holds the recording itself, without what a phone or a program wrote into it beside picture and sound. */
export function pageWithPlayer(before:string,bytes:Uint8Array,mime:string,attributes:string,after:string){
 const tag=mime.startsWith('video/')?'video':'audio',clear=withoutDetails(bytes,mime),shown=mime.endsWith('/webm')?withLength(clear):clear
 const start=encoder.encode(before+'<'+tag+' controls preload="metadata" '+attributes+'src="data:'+escape(mime)+';base64,')
 const end=encoder.encode('"></'+tag+'>'+after)
 const page=new Uint8Array(start.length+Math.ceil(shown.length/3)*4+end.length)
 page.set(start)
 // Written piece by piece: the whole recording as text as well would take its memory twice more.
 let at=start.length
 for(let from=0;from<shown.length;from+=12288)at+=encoder.encodeInto(btoa(String.fromCharCode(...shown.subarray(from,from+12288))),page.subarray(at)).written
 page.set(end,at)
 return page
}
