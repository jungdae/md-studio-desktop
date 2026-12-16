// A4 page view for the web version, ported from desktop/pagination.js (v2.0.2).
// ProseMirror decorations are replaced by direct DOM insertions; the measurement
// and break decisions are the same, so pages match the desktop app and print.
(() => {

const dimensions={A4:[210,297],A3:[297,420],B5:[176,250]}
const PX=96/25.4, GAP=20
const bounded=(n,lo,hi,def)=>Number.isFinite(+n)?Math.min(hi,Math.max(lo,+n)):def
const hex=(color,fallback)=>/^#[a-f0-9]{6}$/i.test(color)?color:fallback
const marker='[[page-break]]'
const isBreak=element=>element.tagName==='P'&&element.textContent.trim().replaceAll('\\','')===marker
const sheetRoot='#paper.ProseMirror'
const caption=text=>String(text||'').replace(/[\x00-\x1f]/g,' ').slice(0,160)
const cssText=text=>JSON.stringify(caption(text))
const heightPresets=[21,16,14,13,12,11]

function layout(settings) {
  const dims=dimensions[settings.paper]
  let [width,height]=Array.isArray(dims)?dims:dimensions.A4
  if(settings.landscape)[width,height]=[height,width]
  return {
    width,height,margin:bounded(settings.margin,6,Math.min(55,Math.floor(width/3)),18),
    header:caption(settings.header),footer:caption(settings.footer),numbers:!!settings.pageNumbers,
    zoom:bounded(settings.zoom,60,180,100)/100
  }
}

function applyStyles(element,sheet,settings) {
  const {width,height,margin,zoom}=sheet
  const head=hex(settings.tableHeader,'#f2efe8')
  const [r,g,b]=head.slice(1).match(/../g).map(x=>parseInt(x,16))
  const css={
    width:width+'mm',height:height+'mm',margin:margin+'mm',zoom,
    font:cssText(settings.font||'맑은 고딕')+', sans-serif',
    size:bounded(settings.size,8,24,11)+'pt',line:bounded(settings.spacing,110,250,165)/100,
    gap:bounded(settings.paragraph,0,36,6)+'pt',cell:bounded(settings.tablePadding,0,24,4)+'pt',
    border:hex(settings.tableBorder,'#d4cfc7'),th:head,ink:0.299*r+0.587*g+0.114*b>140?'#211e19':'#ffffff'
  }
  heightPresets.forEach((n,i)=>{
    css['h'+(i+1)]=bounded(settings.headingSizes?.[i],8,72,n)+'pt'
    css['c'+(i+1)]=hex(settings.headingColors?.[i],'#211f1c')
  })
  for(const [name,value] of Object.entries(css))element.style.setProperty('--pg-'+name,value)
}

// Native print fragmentation preserves selectable text, repeated table headings
// and large paragraph splitting. Only the editable canvas needs synthetic gaps.
function pageRule({width,height,margin,header,footer,numbers}) {
  const label='font:9pt "맑은 고딕",sans-serif;color:#625d56;vertical-align:middle;'
  return `@page {
    size:${width}mm ${height}mm;
    margin:${margin}mm;
    @top-left {content:${cssText(header)};${label}}
    @bottom-left {content:${cssText(footer)};${label}}
    @bottom-right {content:${numbers?'counter(page) " / " counter(pages)':'none'};${label}}
  }`
}

function drawSheets(surface,sheet,heights) {
  const {header,footer,numbers}=sheet
  const key=JSON.stringify([header,footer,numbers,heights])
  if(surface._key===key)return
  surface._key=key
  const sheets=heights.map((height,i)=>{
    const page=document.createElement('div')
    page.className='mds-sheet'
    page.style.height=height+'px'
    for(const text of [header,footer,numbers?(i+1)+' / '+heights.length:'']){
      const line=document.createElement('div')
      line.textContent=text
      page.append(line)
    }
    return page
  })
  surface.replaceChildren(...sheets)
}


// Page-gap spacers split tall blocks (code blocks, long paragraphs) at the same
// line boundaries the printed output uses. They are view-only and removed before printing.
let applied=[]
function clearGaps(){
  for(const el of applied){
    if(el.kind==='row'){el.node.style.position='';el.node.style.top='';continue}
    el.node.remove()
  }
  applied=[]
  for(const el of [...view0().querySelectorAll('.mds-page-gap, tr.mds-repeat-head')])el.remove()
}
function view0(){return document.getElementById('paper')}
function insertAt(loc,node){
  const {node:text,offset}=loc
  if(!text||!text.parentNode)return false
  if(offset<=0){text.parentNode.insertBefore(node,text);return true}
  if(offset>=text.data.length){text.parentNode.insertBefore(node,text.nextSibling);return true}
  const rest=text.splitText(offset)
  rest.parentNode.insertBefore(node,rest)
  return true
}
function setGaps(gaps,rowDecos=[]){
  clearGaps()
  // Insert from the end so earlier text offsets in the same text node stay valid.
  const ordered=gaps.map((g,i)=>[g,i]).sort((x,y)=>{
    const a=x[0][0],b=y[0][0]
    if(a&&b&&a.node&&b.node){
      if(a.node===b.node)return b.offset-a.offset
      return a.node.compareDocumentPosition(b.node)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1
    }
    return y[1]-x[1]
  }).map(x=>x[0]).reverse()
  for(const [loc,px,side,thead] of ordered){
    if(side===2){
      const row=loc
      const tpl=document.createElement('template')
      tpl.innerHTML='<table><tbody>'+thead+'</tbody></table>'
      const rows=[...tpl.content.querySelector('thead').rows].map(r=>{const c=r.cloneNode(true);c.classList.add('mds-repeat-head');c.style.position='relative';c.style.top=px+'px';return c})
      let nodes=rows
      if(rows.length>1){
        const wrap=document.createElement('tr')
        wrap.className='mds-repeat-head mds-repeat-multi'
        wrap.style.position='relative'
        wrap.style.top=px+'px'
        const td=document.createElement('td')
        td.colSpan=99
        const inner=document.createElement('table')
        inner.append(...rows)
        td.append(inner)
        wrap.append(td)
        nodes=[wrap]
      }
      for(const n of nodes){row.parentNode.insertBefore(n,row);applied.push({node:n})}
      continue
    }
    const el=document.createElement('span')
    el.className='mds-page-gap'
    el.style.height=px+'px'
    if(side)el.dataset.side='1'
    if(insertAt(loc,el))applied.push({node:el})
  }
  for(const [row,off] of rowDecos){
    row.style.position='relative'
    row.style.top=off+'px'
    applied.push({node:row,kind:'row'})
  }
  view0().normalize()
}
// Effective adjoining margins, including child margins that collapse through a
// wrapper (e.g. <div><hr></div>). Page pushes added to a margin must clear the
// margin they collapse with, otherwise part of the push is swallowed.
function edgeMargin(el,side){
  if(!el||el.nodeType!==1)return 0
  const cs=getComputedStyle(el)
  let m=parseFloat(side==='top'?cs.marginTop:cs.marginBottom)||0
  const kids=[...el.children].filter(k=>!k.classList.contains('mds-page-gap'))
  const open=side==='top'?(cs.borderTopWidth==='0px'&&cs.paddingTop==='0px'):(cs.borderBottomWidth==='0px'&&cs.paddingBottom==='0px')
  if(kids.length&&open&&cs.overflow==='visible')m=Math.max(m,edgeMargin(side==='top'?kids[0]:kids.at(-1),side))
  return m
}
function pushTop(block,distance){
  const mt=parseFloat(getComputedStyle(block).marginTop)||0
  const prev=edgeMargin(block.previousElementSibling,'bottom')
  return Math.max(mt,prev)+distance
}
function pushBottom(block,inner){
  const mb=parseFloat(getComputedStyle(block).marginBottom)||0
  const next=edgeMargin(block.nextElementSibling,'top')
  return Math.max(mb,next)+inner
}

function lineBoxes(block,origin,zoom){
  const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT)
  const lines=[]
  let node
  while((node=walker.nextNode())){
    if(!node.data.length)continue
    const range=document.createRange()
    range.selectNodeContents(node)
    for(const r of range.getClientRects()){
      if(r.width<=0||r.height<=0)continue
      const top=(r.top-origin.top)/zoom, bottom=(r.bottom-origin.top)/zoom, vtop=r.top
      const line=lines.find(l=>Math.abs(l.top-top)<3)
      if(line){line.top=Math.min(line.top,top);line.bottom=Math.max(line.bottom,bottom);if(r.left<line.left){line.left=r.left;line.node=node;line.vtop=r.top}}
      else lines.push({top,bottom,left:r.left,node,vtop})
    }
  }
  lines.sort((a,b)=>a.top-b.top)
  // Glyph rects sit inside the line box. Printing breaks on line boxes, so
  // record each line box's top and bottom (half-leading above and below).
  for(const line of lines){
    const lh=parseFloat(getComputedStyle(line.node.parentElement).lineHeight)
    const glyph=line.bottom-line.top
    const half=Number.isFinite(lh)&&lh>glyph?(lh-glyph)/2:0
    line.boxTop=line.top-half
    line.boxBottom=line.bottom+half
  }
  return lines
}
// Code blocks keep empty lines, and those are line boxes for printing even
// though they contain no glyphs. Add them so a page can break before them
// exactly where the printed page does.
// Position in the block's text as {node, offset}; blank-line positions count the
// newline characters that precede the following line, as the editor does.
function textBefore(block,loc){
  // Characters (newlines kept) between the start of the block and loc.
  const range=document.createRange()
  range.setStart(block,0)
  range.setEnd(loc.node,loc.offset)
  const frag=range.cloneContents()
  let out=''
  const walk=n=>{ if(n.nodeType===3){out+=n.data;return} if(n.nodeName==='BR'){out+='\n';return} for(const c of n.childNodes)walk(c) }
  walk(frag)
  return out
}
function withBlankLines(block,lines){
  if(lines.length<2)return lines
  const diffs=lines.slice(1).map((l,i)=>l.top-lines[i].top).filter(d=>d>3).sort((a,b)=>a-b)
  if(!diffs.length)return lines
  const pitch=diffs[Math.floor(diffs.length/2)]
  const out=[]
  for(let i=0;i<lines.length;i++){
    const line=lines[i]
    if(i>0){
      const prev=lines[i-1]
      const blanks=Math.round((line.top-prev.top)/pitch)-1
      if(blanks>0){
        const startLoc=lineStartLoc(line)
        const before=startLoc?textBefore(block,startLoc):''
        let nl=0
        for(let c=before.length-1;c>=0&&before[c]==='\n';c--)nl++
        for(let b=0;b<blanks;b++){
          const top=prev.top+pitch*(b+1)
          const back=Math.min(nl,blanks-b+1)-1
          const loc=startLoc?shiftLoc(block,startLoc,-back):null
          out.push({top,bottom:top+(line.bottom-line.top),boxTop:top-(prev.top-prev.boxTop),boxBottom:top+pitch-(prev.top-prev.boxTop),blank:true,loc})
        }
      }
    }
    out.push(line)
  }
  return out
}
function textNodes(block){
  const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT)
  const list=[]
  let n
  while((n=walker.nextNode()))list.push(n)
  return list
}
function shiftLoc(block,loc,delta){
  // Move a text position by delta characters within the block's text.
  if(delta===0)return loc
  const nodes=textNodes(block)
  let idx=nodes.indexOf(loc.node)
  if(idx<0)return loc
  let offset=loc.offset+delta
  while(offset<0&&idx>0){idx--;offset+=nodes[idx].data.length}
  while(idx<nodes.length-1&&offset>nodes[idx].data.length){offset-=nodes[idx].data.length;idx++}
  return {node:nodes[idx],offset:Math.max(0,Math.min(nodes[idx].data.length,offset))}
}
function lineStartLoc(line){
  if(line.blank)return line.loc
  const node=line.node, range=document.createRange()
  for(let i=0;i<node.data.length;i++){
    range.setStart(node,i);range.setEnd(node,Math.min(i+1,node.data.length))
    for(const r of range.getClientRects()){
      if(r.width<=0&&r.height<=0)continue
      if(Math.abs(r.top-line.vtop)<3&&r.left<=line.left+1)return {node,offset:i}
    }
  }
  return {node,offset:0}
}
function pagedLayout(view,mount,sheet,surface) {
  // Measure a single continuous layout once, then push content to the next sheet
  // exactly where the desktop page view and the printed page break.
  const saved=mount.scrollTop
  clearRules()
  clearGaps()
  const gaps=[]
  const rowDecos=[]
  const origin=view.getBoundingClientRect()
  if(!origin.width)return []
  const zoom=origin.width/(sheet.width*PX)
  const height=sheet.height*PX, margin=sheet.margin*PX
  const top=el=>(el.getBoundingClientRect().top-origin.top)/zoom
  const h=el=>el.getBoundingClientRect().height/zoom
  const heights=[height],starts=[0],rules=[]
  let shift=0,start=0,force=false
  function next(y) {
    start+=heights.at(-1)+GAP
    starts.push(start)
    heights.push(height)
    const space=start+margin-y
    shift+=space
    return space
  }
  function fits(y,size) {return y+size<=start+height-margin+0.5}
  const children=Array.from(view.children)
  children.forEach((block,i)=>{
    const selector=sheetRoot+'>:nth-child('+(i+1)+')'
    const y=top(block)+shift
    if(isBreak(block)){
      rules.push(selector+'{font:10pt/1.2 Consolas,monospace;color:#89572e;text-align:center;background:#f8f5f1}')
      if(force)next(y)
      force=true
      return
    }
    // Keep a heading together with at least the start of the following block.
    const head=block.matches('h1,h2,h3,h4,h5,h6')
    const table=block.matches('table')?block:block.querySelector(':scope > table')
    const rows=table?Array.from(table.tBodies).flatMap(b=>[...b.rows]):[]
    const list=block.matches('ol,ul')?[...block.children]:[]
    const parts=rows.length?rows:list
    const size=h(block)
    const first=parts[0]
    let need=first?top(first)+h(first)-top(block):size
    if(head){
      // break-after:avoid chains through consecutive headings, so keep them with the start of the content after them.
      let j=i+1
      while(j<children.length&&children[j].matches('h1,h2,h3,h4,h5,h6')){
        need=top(children[j])+h(children[j])-top(block)
        j++
      }
      if(j<children.length&&!isBreak(children[j])){
        const nb=children[j]
        const nt=nb.matches('table')?nb:nb.querySelector(':scope > table')
        const firstRow=nt&&nt.tBodies.length?nt.tBodies[0].rows[0]:(nb.matches('ol,ul')?nb.children[0]:null)
        need=Math.max(need,(firstRow?top(firstRow)+h(firstRow):top(nb)+Math.min(45,h(nb)))-top(block))
      }
    }
    const code=block.matches('.toastui-editor-ww-code-block')||block.matches('pre')
    let lines=(code||block.matches('p'))&&!parts.length?lineBoxes(block,origin,zoom):[]
    if(code&&lines.length)lines=withBlankLines(block,lines)
    const splittable=lines.length>1
    // A splittable block whose first lines still fit stays and continues on the next page.
    const firstLines=splittable?lines[Math.min(1,lines.length-1)].boxBottom-top(block):0
    const stay=splittable&&!force&&fits(y,firstLines)
    if(!stay&&(force||(!fits(y,need)&&y>start+margin+1))){
      const distance=next(y)
      rules.push(selector+'{margin-top:'+pushTop(block,distance)+'px!important}')
    }
    force=false
    let inner=0
    for(const part of parts){
      const recordRow=()=>{      // Row offsets are inline styles so inserted header copies do not shift nth-child indexes.
        if(rows.length&&inner)rowDecos.push([part,inner])
      }
      const py=top(part)+shift
      if(fits(py,h(part))){recordRow();continue}
      if(py>start+margin+1){
        const distance=next(py)
        inner+=distance
        const n=(rows.length?part.sectionRowIndex:list.indexOf(part))+1
        const range=rows.length?' tbody>tr':' >li'
        if(rows.length){
          // Printing repeats a table's header rows at the top of each continuation page.
          // The copy sits in the flow before this row, so it takes the same offset.
          const thead=part.sectionRowIndex>0?table.tHead:null
          if(thead&&thead.rows.length){
            shift+=h(thead)
            gaps.push([part,inner,2,thead.outerHTML])
          }
        } else {
          rules.push(selector+range+':nth-child(n+'+n+'){position:relative;top:'+inner+'px}')
        }
      }
      heights[heights.length-1]=Math.max(heights.at(-1),top(part)+shift+h(part)-start+margin)
      recordRow()
    }
    if(inner){
      rules.push(selector+'{margin-bottom:'+pushBottom(block,inner)+'px!important}')
    }
    if(splittable){
      // Split between lines exactly where the printed page ends.
      let k=0
      while(k<lines.length){
        const lb=lines[k].boxBottom+shift
        if(lb<=start+height-margin+0.5){k++;continue}
        let j=k
        // Keep at least two lines of a paragraph together (orphans/widows, as in print).
        if(!code){
          const onPage=lines.slice(0,k).filter(l=>l.boxBottom+shift>start+margin).length
          if(onPage>0&&onPage<2)j=Math.max(0,k-onPage)
          if(lines.length-j<2&&j>0)j=Math.max(0,lines.length-2)
        }
        if(j<=0||lines[j].boxTop+shift<=start+margin+1){
          // Nothing can move: let the sheet grow rather than loop.
          k++
          continue
        }
        const ly=lines[j].boxTop+shift
        const distance=next(ly)
        const loc=lineStartLoc(lines[j])
        if(loc!=null)gaps.push([loc,distance,code?1:0])
        k=j
      }
    }
    heights[heights.length-1]=Math.max(heights.at(-1),top(block)+shift+size-start+margin)
  })
  const total=start+heights.at(-1)
  mount.style.setProperty('--pg-all',total+'px')
  applyRules(rules)
  drawSheets(surface,sheet,heights)
  setGaps(gaps,rowDecos)
  mount.scrollTop=saved
  return starts
}

// Layout rules (page pushes) are applied as inline styles so the site's
// Content-Security-Policy does not need inline stylesheets.
let styled=[]
function clearRules(){
  for(const [el,prop] of styled)el.style.removeProperty(prop)
  styled=[]
}
function applyRules(rules){
  clearRules()
  for(const rule of rules){
    const m=/^([^{]+)\{([^}]*)\}$/.exec(rule)
    if(!m)continue
    const selector=m[1]
    for(const decl of m[2].split(';')){
      const d=/^\s*([\w-]+)\s*:\s*(.*?)\s*(!important)?\s*$/.exec(decl)
      if(!d)continue
      for(const el of document.querySelectorAll(selector)){
        el.style.setProperty(d[1],d[2],d[3]?'important':'')
        styled.push([el,d[1]])
      }
    }
  }
}

const DEFAULTS={font:'맑은 고딕',size:11,spacing:165,paragraph:6,paper:'A4',landscape:false,margin:18,header:'',footer:'',pageNumbers:true,paperView:true,tableHeader:'#f2efe8',tableBorder:'#d4cfc7',tablePadding:4,zoom:100}

// Static, read-only page view of #paper on A4 sheets. Returns the page count.
function setupPages(mount){
  const view=document.getElementById('paper')
  const surface=document.createElement('div')
  surface.className='mds-sheets'
  surface.setAttribute('aria-hidden','true')
  mount.append(surface)
  const settings={...DEFAULTS}
  const sheet=layout(settings)
  applyStyles(view,sheet,settings)
  applyStyles(mount,sheet,settings)
  let pages=1
  function refresh(){
    if(!view.getClientRects().length)return pages
    const starts=pagedLayout(view,mount,sheet,surface)
    pages=Math.max(1,starts.length)
    return pages
  }
  // Print uses the same @page rule and document as the desktop print output.
  const pageSheet=new CSSStyleSheet()
  document.adoptedStyleSheets=[...document.adoptedStyleSheets,pageSheet]
  pageSheet.replaceSync(pageRule(sheet))
  function preparePrint(){
    clearGaps()
    clearRules()
    view.style.minHeight=''
    for(const item of [...view.children]){
      if(isBreak(item)){item.className='mds-break';item.replaceChildren()}
    }
  }
  return {refresh,preparePrint,settings,pages:()=>pages}
}

window.mdsSetupPages=setupPages
})();
