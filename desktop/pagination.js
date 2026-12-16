import './pagination.css'

const dimensions={A4:[210,297],A3:[297,420],B5:[176,250]}
const PX=96/25.4, GAP=20
const bounded=(n,lo,hi,def)=>Number.isFinite(+n)?Math.min(hi,Math.max(lo,+n)):def
const hex=(color,fallback)=>/^#[a-f0-9]{6}$/i.test(color)?color:fallback
const marker='[[page-break]]'
const isBreak=element=>element.tagName==='P'&&element.textContent.trim().replaceAll('\\','')===marker
const sheetRoot='#editor.paper-layout .toastui-editor-ww-container .ProseMirror'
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

function pagedLayout(view,mount,sheet,styles,surface) {
  // Measure a single continuous layout once. Styling via nth-child selectors
  // keeps the document tree, native IME selection and undo stack untouched.
  const saved=mount.scrollTop
  styles.textContent=''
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
    if(head&&children[i+1])need+=Math.min(45,h(children[i+1]))
    if(force||(!fits(y,need)&&y>start+margin+1)){
      const distance=next(y)
      const mt=parseFloat(getComputedStyle(block).marginTop)
      rules.push(selector+'{margin-top:'+(mt+distance)+'px!important}')
    }
    force=false
    let inner=0
    for(const part of parts){
      const py=top(part)+shift
      if(fits(py,h(part)))continue
      if(py>start+margin+1){
        inner+=next(py)
        const n=(rows.length?part.sectionRowIndex:list.indexOf(part))+1
        const range=rows.length?' tbody>tr':' >li'
        rules.push(selector+range+':nth-child(n+'+n+'){position:relative;top:'+inner+'px}')
        if(rows.length)rules.push(selector+range+':nth-child('+n+')>td{box-shadow:inset 0 1px var(--pg-border)}')
      }
      heights[heights.length-1]=Math.max(heights.at(-1),top(part)+shift+h(part)-start+margin)
    }
    if(inner){
      const mb=parseFloat(getComputedStyle(block).marginBottom)
      rules.push(selector+'{margin-bottom:'+(mb+inner)+'px!important}')
    }
    // Never put a page gap on top of editable text in a very tall single
    // block. Let its sheet grow on screen; printing still splits it normally.
    heights[heights.length-1]=Math.max(heights.at(-1),top(block)+shift+size-start+margin)
  })
  const total=start+heights.at(-1)
  mount.style.setProperty('--pg-all',total+'px')
  styles.textContent=rules.join('\n')
  drawSheets(surface,sheet,heights)
  mount.scrollTop=saved
  return starts
}

export function setupPagination(editor) {
  const root=document.getElementById('editor')
  const view=root.querySelector('.toastui-editor-ww-container .ProseMirror')
  const mount=view.parentElement
  const surface=document.createElement('div')
  surface.className='mds-sheets'
  surface.setAttribute('aria-hidden','true')
  const styles=document.createElement('style')
  const printer=document.createElement('style')
  document.head.append(styles,printer)
  mount.classList.add('mds-scroll')
  let sheet,active=false,starts=[0],defer
  function refresh() {
    clearTimeout(defer)
    if(!active)return
    defer=setTimeout(()=>{
      if(!active||!view.getClientRects().length)return
      starts=pagedLayout(view,mount,sheet,styles,surface)
      root.dispatchEvent(new Event('pagination'))
    },100)
  }
  function apply(settings) {
    sheet=layout(settings)
    active=!!settings.paperView
    root.classList.toggle('paper-layout',active)
    if(active){
      applyStyles(root,sheet,settings)
      if(!surface.isConnected)mount.append(surface)
      refresh()
    }else{
      styles.textContent=''
      surface.remove()
      starts=[0]
    }
  }
  function status() {
    if(!active||editor.isMarkdownMode())return {page:1,pages:1}
    const y=(mount.scrollTop+mount.clientHeight*0.4-18)/sheet.zoom
    return {page:Math.max(1,starts.filter(pos=>pos<=y).length),pages:Math.max(1,starts.length)}
  }
  function breakPage() {
    editor.focus()
    const [,end]=editor.getSelection()
    // A page break is structural. Keep the selected text, and when inside a
    // table, code block or nested list place the break after its entire block.
    editor.setSelection(end,end)
    if(editor.isMarkdownMode()){
      editor.insertText('\n\n'+marker+'\n\n')
    }else{
      const active=editor.wwEditor.view
      const {schema,tr,selection:{$to}}=active.state
      if($to.depth===1&&$to.parent.type.name==='paragraph'){
        editor.insertText('\n'+marker+'\n')
      }else{
        const pos=$to.depth?$to.after(1):$to.pos
        const br=schema.nodes.paragraph.create(null,schema.text(marker))
        active.dispatch(tr.insert(pos,[br,schema.nodes.paragraph.create()]))
        editor.setSelection(pos+br.nodeSize+1)
      }
    }
    refresh()
    if(!active||editor.isMarkdownMode())return
    root.addEventListener('pagination',()=>{
      if(!active||editor.isMarkdownMode())return
      const position=editor.wwEditor.view.coordsAtPos(editor.wwEditor.view.state.selection.head)
      const rect=mount.getBoundingClientRect()
      if(position.top<rect.top||position.bottom>rect.bottom)
        mount.scrollTop+=position.top-rect.top-mount.clientHeight*.3
    },{once:true})
  }
  async function preparePrint(paper,settings) {
    const output=layout(settings)
    applyStyles(paper,output,settings)
    printer.textContent=pageRule(output)
    for(const item of [...paper.children]){
      if(isBreak(item)){
        item.className='mds-break'
        item.replaceChildren()
      }
    }
    await document.fonts.ready
  }
  function endPrint(){printer.textContent=''}
  editor.on('change',refresh)
  editor.on('changeMode',refresh)
  view.addEventListener('load',refresh,true)
  new ResizeObserver(refresh).observe(mount)
  document.fonts.ready.then(refresh)
  return {apply,refresh,breakPage,preparePrint,endPrint,status}
}
