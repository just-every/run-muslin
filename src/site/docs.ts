/// <reference types="vite/client" />
import { Marked } from 'marked'
import { escape } from '../base/run-site'
import site from '../../docs/site.json'
import { header, page } from './shell'
import './docs.css'

const files = import.meta.glob<string>('../../docs/*.md', { eager:true, query:'?raw', import:'default' })
const path = (slug:string) => slug ? '/docs/'+slug : '/docs'
const entries = site.sections.flatMap(section=>section.pages)

function article(file:string) {
  const source=files['../../docs/'+file]
  if (!source) throw Error('Missing guide '+file)
  const anchors=new Set<string>()
  const parser=new Marked({renderer:{
    html:({text})=>escape(text),
    heading({text,depth}) {
      const id=text.toLowerCase().replace(/[^a-z0-9 ]/g,'').replace(/ +/g,'-')
      if (!id || anchors.has(id)) throw Error('Invalid heading in '+file)
      anchors.add(id)
      return `<h${depth} id="${id}">${depth===1?escape(text):`<a href="#${id}">${escape(text)}</a>`}</h${depth}>`
    },
  }})
  return {html:parser.parse(source,{async:false}),terms:escape(source.toLowerCase().replace(/\s+/g,' '))}
}

export function docs(styles:string[]) {
  const articles=entries.map(e=>({...e,...article(e.source)}))
  return articles.map((entry,index)=>{
    const links=site.sections.map(section=>`<h2>${escape(section.title)}</h2>`+section.pages.map(item=>{
      const article=articles.find(a=>a.slug===item.slug)!
      return `<a href="${path(item.slug)}" data-terms="${article.terms}"${entry===article?' aria-current="page"':''}>${escape(item.label)}</a>`
    }).join('')).join('')
    const turn=(step:number)=>{
      const item=articles[index+step]
      return item?`<a href="${path(item.slug)}">${step<0?'← ':''}${escape(item.label)}${step>0?' →':''}</a>`:''
    }
    const body=`<a class="skip" href="#guide">Skip to guide</a>${header()}
      <main><aside><label>Search docs<input type="search" placeholder="Find a guide"></label>
      <nav aria-label="Guides">${links}</nav><p role="status"></p></aside>
      <article id="guide" tabindex="-1">${entry.html}
      <nav aria-label="Read next">${turn(-1)}${turn(1)}</nav></article></main>
      <script>
      const field=document.querySelector('input[type=search]'), nav=document.querySelector('aside nav')
      field.oninput=()=>{
        const words=field.value.trim().toLowerCase().split(/\\s+/)
        let n=0
        for(const a of nav.querySelectorAll('a')){
          a.hidden=!words.every(word=>a.dataset.terms.includes(word))
          if(!a.hidden)n++
        }
        document.querySelector('aside p').textContent=field.value?n+' matching '+(n===1?'guide':'guides'):''
      }
      field.oninput()
      </script>`
    return {path:path(entry.slug),html:page(entry.label+' · Muslin',entry.label+' in the Muslin creative studio.',styles,body,'docs')}
  })
}
