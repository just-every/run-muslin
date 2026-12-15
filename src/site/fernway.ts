// The same moment in Take 3. Each view clips the week to the destination
// aperture. The caption remains typeset in the safe area of that version.
export function frame(view:'laptop'|'strip'|'wide'|'square'|'portrait'){
  const laptop=view==='laptop'
  const days=['Mon','Tue','Wed','Thu','Fri'].map((day,i)=>`<div><b>${day}</b><span>${14+i}</span></div>`).join('')
  return `<div class="frame ${view}">
    ${laptop?'<div class="takeBar">Take 3 · staging.fernway.app · 4.2 <strong>REC</strong></div>':''}
    <strong>Bulk reschedule</strong>
    <div class="week">${days}
      <div class="booking"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v16H3zM8 2v6m8-6v6M3 11h18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
      <i></i><svg viewBox="0 0 24 28" aria-hidden="true"><path d="M2 2v21l6-5 5 9 5-3-5-9 8-1z" fill="#230a26" stroke="white" stroke-width="1.5"/></svg></div>
    </div><span class="subtitle">Drag a visit to Thursday.</span>
  </div>`
}

export function take(){
  return `<figure class="take">
    <div class="still">${frame('strip')}</div>
    <div class="marks"><span>0:00</span><span>0:14</span><span>0:28</span><span>0:42</span></div>
    <ol><li>Open schedule</li><li>Select visits</li><li>Drag to Thursday</li><li>Confirm</li></ol>
    <figcaption>Take 3 · Bulk reschedule · staging.fernway.app · build 4.2 · 1440×900 · 0:42</figcaption>
    <svg class="finger" aria-hidden="true" viewBox="0 0 310 142">
     <path d="M314 60Q245 56 160 36L151 55 317 100M158 47L318 138" stroke="#351325" stroke-width="5" fill="#351325"/>
     <path d="M162 39C114 16 96 1 65 8L8 26Q-4 31 5 38Q12 41 61 32L45 46Q38 61 55 57L73 45 56 60Q51 73 66 71L85 56 70 73Q68 86 81 84L102 66Q119 66 148 54Z" fill="#351325"/>
     <circle cx="156" cy="46" r="12" fill="#e7527c" stroke="#351325" stroke-width="4"/>
    </svg>
  </figure>`
}

export function placements(){
 const rows=['LinkedIn ad','Sales deck, slide 7','Launch email','Docs','G2 profile']
 const tag='<span class="retake" aria-label="Retaken"></span>'
 return `<section class="record"><div>
    <h2>14 of 14 <br>on 4.2.</h2>
    <p>Find every known use when the product or a permission changes. Remove managed links and follow up with the people who hold copies.</p>
  </div>
  <div class="ledger">
   <div class="stamp">Updated</div>
   <p>Fictional example</p>
   <details open><summary><span>fernway.com</span>${tag}<b>4.2</b></summary>
    <div class="trace"><strong>Bulk reschedule · Cut BR-07</strong>
     <span>website · landscape · 1 recorded placement</span>
     <span>fernway.com homepage · Fernway Web Desk</span>
     <a href="/docs/placements">Trace placement →</a></div>
   </details>
   ${rows.map((row,i)=>`<div class="place">${row}${i<2?tag:''}<b>4.2</b></div>`).join('')}
   <strong>+ 8 more · 14 placements</strong>
   <p>${tag} old UI → retaken → replaced</p>
  </div></section>`
}
