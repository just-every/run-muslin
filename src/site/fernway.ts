import { getCardLayout, type Box } from '../studio/creative/layout'
import type { CardFormat } from '../studio/creative/types'

// Fernway is an invented company. Every picture here shows what the studio
// shows: its fields, its status words and the layout of its own cards.
export function frame(view:'laptop'|'strip'|'shot'){
  const days=['Mon','Tue','Wed','Thu','Fri'].map((day,i)=>`<div><b>${day}</b><span>${14+i}</span></div>`).join('')
  return `<div class="frame ${view}">
    ${view==='laptop'?'<div class="takeBar">staging.fernway.app · build 4.2 <strong>REC</strong></div>':''}
    <strong>Bulk reschedule</strong>
    <div class="week">${days}
      <div class="booking"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v16H3zM8 2v6m8-6v6M3 11h18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
      <i></i><svg viewBox="0 0 24 28" aria-hidden="true"><path d="M2 2v21l6-5 5 9 5-3-5-9 8-1z" fill="#230a26" stroke="white" stroke-width="1.5"/></svg></div>
    </div>
  </div>`
}

// Positions come from the layout the studio renders with, so the picture follows the card.
export function card(format:CardFormat,hook:string){
  const {width,height,brand,hook:headline,image,cta}=getCardLayout(format)
  const part=(value:number)=>(100*value/width).toFixed(3)+'cqw'
  const at=(box:Box)=>`left:${part(box.x)};top:${part(box.y)};width:${part(box.width)};height:${part(box.height)}`
  // The studio fits the whole screenshot into the picture area with a 12 pixel margin.
  const shot=Math.min(image.width-24,(image.height-24)*16/9)
  return `<div class="cutCard" style="aspect-ratio:${width}/${height}">
    <span class="cutBrand" style="${at(brand)};font-size:${part(brand.size)}">Fernway</span>
    <strong style="${at(headline)};font-size:${part(headline.size)}">${hook}</strong>
    <div class="cutImage" style="${at(image)}"><div style="width:${part(shot)}">${frame('shot')}</div></div>
    <span class="cutCta" style="left:${part(cta.x)};top:${part(cta.y)};height:${part(cta.height)};padding:0 ${part(28)};font-size:${part(cta.size)}">See it move</span>
  </div>`
}

export function recording(){
  return `<figure class="take">
    <div class="still">${frame('strip')}</div>
    <div class="player"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3l12 7-12 7z" fill="currentColor"/></svg><span>0:24 / 0:42</span></div>
    <div class="lane"><span>Screen recording.webm</span><i></i></div>
    <figcaption>Private original · company · build 4.2</figcaption>
    <svg class="finger" aria-hidden="true" viewBox="0 0 310 142">
     <path d="M314 60Q245 56 160 36L151 55 317 100M158 47L318 138" stroke="#351325" stroke-width="5" fill="#351325"/>
     <path d="M162 39C114 16 96 1 65 8L8 26Q-4 31 5 38Q12 41 61 32L45 46Q38 61 55 57L73 45 56 60Q51 73 66 71L85 56 70 73Q68 86 81 84L102 66Q119 66 148 54Z" fill="#351325"/>
     <circle cx="156" cy="46" r="12" fill="#e7527c" stroke="#351325" stroke-width="4"/>
    </svg>
  </figure>`
}

export function placements(){
 const rows=[
  ['LinkedIn post','Marketing · Posts you do not pay for','Move a whole day at once · <span>Cut 7dc02ffd</span>','Link works','Shows 4.2, the current version'],
  ['Reels ad','Ad agency · Paid ads','Move a whole day at once · <span>Cut d775162a</span>','Recorded','Shows 4.1, current is 4.2'],
  ['December newsletter','Marketing · newsletter','Omar Reyes · quote card','Removal required',''],
 ]
 return `<section class="record"><div>
    <h2>Know where <br>each one went.</h2>
    <p>Every link Muslin makes goes on the list. Add the other places you used a picture or a quote, and who looks after each. When a permission ends, Muslin closes its own links. For the rest it shows whom to ask, until they confirm.</p>
    <p>Note which product version a screenshot shows, and the list says which places are out of date.</p>
    <p>Muslin knows only the places you record.</p>
  </div>
  <div class="ledger">
   <div class="stamp">On<br>record</div>
   <p>Invented example</p>
   <p><b>2 of 3 places show 4.2 · 1 out of date</b></p>
   <details open><summary><span>fernway.com homepage</span><b>Link works</b></summary>
    <div class="trace"><span>Fernway Web Desk · Your website</span>
     <strong>Bulk reschedule</strong>
     <span>Cut 77031c4e · Your website · landscape</span>
     <span>Shows 4.2, the current version</span>
     <span>Where this version went · 1</span>
     <a href="/docs/placements">Trace placement →</a></div>
   </details>
   ${rows.map(([place,desk,version,status,shows])=>`<div class="place"><span>${place}<small>${desk}</small><small>${version}</small>${shows&&`<small>${shows}</small>`}</span><b>${status}</b></div>`).join('')}
   <strong>Everywhere it went · 4</strong>
  </div></section>`
}
