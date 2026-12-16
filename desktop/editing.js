import './editing.css'
import { Plugin } from 'prosemirror-state'
import { Step,StepResult } from 'prosemirror-transform'
import { closeHistory } from 'prosemirror-history'
import { Decoration, DecorationSet } from 'prosemirror-view'
import DOMPurify from 'dompurify'
import { cleanImage, altName, isSafeImageUrl, importError } from './media'

const fonts = ['맑은 고딕','바탕','굴림','돋움','나눔고딕','Arial','Georgia','Consolas']
const alignments = ['left','center','right']
const color = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : ''
const clamp = (n,min,max) => Math.min(max,Math.max(min, Number(n)||min))
const list = a => Array.isArray(a)?a:[]
const blank = () => ({tables:[],images:[],blocks:[],text:[]})
// Record decoration-only changes in the same undo stack as text edits.
class FormattingStep extends Step{
  constructor(before,after){super();this.before=before;this.after=after}
  apply(doc){return StepResult.ok(doc)}
  invert(){return new FormattingStep(this.after,this.before)}
  map(){return this}
}
const ord = (nodes,node) => Array.prototype.indexOf.call(nodes,node)
const parts = [
  ['addRowToUp','위에 행 삽입'],['addRowToDown','아래에 행 삽입'],
  ['addColumnToLeft','왼쪽 열 삽입'],['addColumnToRight','오른쪽 열 삽입'],
  ['removeRow','행 삭제'],['removeColumn','열 삭제'],['removeTable','표 삭제']
]
const rgbDark = hex => {
  const [r,g,b] = hex.slice(1).match(/../g).map(p=>parseInt(p,16)/255).map(v=>v<=.04?v/12.92:((v+.055)/1.055)**2.4)
  return .2126*r+.7152*g+.0722*b<.18
}

// Use validated style properties only, including when reading third-party .mdstudio files.
function styles(meta) {
  const rules = []
  const add = (selector,body) => rules.push(':is(#editor,#paper,.mds-sample) '+selector+'{'+body+'}')
  meta.images.forEach((item,i)=>{
    if(item?.width)add('.mds-pic-'+i,'max-width:100%;height:auto;width:'+clamp(item.width,5,100)+'%!important')
  })
  meta.blocks.forEach((item,i)=>{
    if(alignments.includes(item?.align))add('.mds-block-'+i,'text-align:'+item.align+'!important')
  })
  meta.text.forEach((item,i)=>{
    if(!item)return
    let css=''
    if(fonts.includes(item.font))css+='font-family:"'+item.font+'"!important;'
    if(item.size)css+='font-size:'+clamp(item.size,7,80)+'pt!important;'
    if(color(item.color))css+='color:'+item.color+'!important;'
    if(item.underline)css+='text-decoration:underline;text-underline-offset:0.18em'
    add('.mds-run-'+i,css)
  })
  meta.tables.forEach((item,i)=>{
    if(!item)return
    const t='table.mds-grid-'+i
    if(item.fit||list(item.widths).length)add(t,'width:100%!important;table-layout:fixed;display:table')
    let border=''
    if(color(item.border))border+='border-color:'+item.border+'!important;'
    if(item.weight!=null)border+='border-width:'+clamp(item.weight,0,5)+'px!important;'
    add(t+' :is(td,th)',border+'overflow-wrap:anywhere;min-width:0!important')
    function fill(selector,hex,align){
      const bg=color(hex)
      if(bg)add(selector,'background:'+bg+'!important')
      const text=(bg?'color:'+(rgbDark(bg)?'#fff':'#201e1c')+'!important;':'')+
        (alignments.includes(align)?'text-align:'+align+'!important;':'')
      if(text)add(selector+','+selector+' p',text)
    }
    fill(t+' th',item.header)
    list(item.widths).forEach((v,j)=>add(t+' th:nth-child('+(j+1)+')','width:'+clamp(v,1,100)+'%!important'))
    const row = r => t + (r===0?' thead tr':' tbody tr:nth-child('+r+')')
    list(item.rows).forEach((v,j)=>{if(v)add(row(j),'height:'+clamp(v,20,500)+'px!important')})
    for(const [key,cell] of Object.entries(item.cells||{})){
      if(!/^\d+:\d+$/.test(key))continue
      const [r,c]=key.split(':').map(Number)
      fill(row(r)+' > :nth-child('+(c+1)+')',cell?.bg,cell?.align)
    }
  })
  return rules.join('\n')
}

function slots(doc){
  const groups={images:[],tables:[],blocks:[]}
  doc.descendants((node,pos)=>{
    const key=node.type.name==='table'?'tables':node.type.name==='image'?'images':node.isTextblock?'blocks':null
    if(key)groups[key].push({node,pos})
  })
  return groups
}
function remap(meta,tr){
  // A full document replacement also happens on split/direct mode switches.
  if(tr.steps.some(s=>s.from===0 && s.to===tr.before.content.size))return
  meta.text=meta.text.map(run=>({...run,from:tr.mapping.map(run.from,1),to:tr.mapping.map(run.to,-1)}))
    .filter(run=>run.to>run.from)
  const prev=slots(tr.before), next=slots(tr.doc)
  for(const key of Object.keys(prev)){
    if(!meta[key].length)continue
    const incoming=[]
    const byPos=new Map(next[key].map(({pos},i)=>[pos,i]))
    prev[key].forEach(({pos},i)=>{
      if(!meta[key][i])return
      const mapped=tr.mapping.mapResult(pos,1)
      const j=byPos.get(mapped.pos)
      if(j!=null&&!mapped.deletedAcross)incoming[j]=meta[key][i]
    })
    meta[key]=incoming
  }
}
function decorate(doc,meta){
  const decorations=[]
  const groups=slots(doc)
  for(const [key,token] of [['images','pic'],['tables','grid'],['blocks','block']]){
    groups[key].forEach(({pos,node},i)=>{
      if(meta[key][i])decorations.push(Decoration.node(pos,pos+node.nodeSize,{class:'mds-'+token+'-'+i}))
    })
  }
  meta.text.forEach((item,i)=>{
    if(!Number.isInteger(item.from)||!Number.isInteger(item.to)||item.from<0||item.to>doc.content.size||item.from>=item.to)return
    decorations.push(Decoration.inline(item.from,item.to,{class:'mds-run-'+i}))
  })
  return DecorationSet.create(doc,decorations)
}

// Transform only cloned/static content. The original source code remains editable.
let diagram, serial=0
function staticDiagram(svg){
  // Mermaid's generated CSS must stay local to this diagram. Resolve only
  // presentation properties, then discard style sheets before attachment.
  const fragment=DOMPurify.sanitize(svg,{USE_PROFILES:{svg:true},
    FORBID_TAGS:['script','foreignObject','a','image','use','animate','set','animateMotion','animateTransform','filter'],
    FORBID_ATTR:['href','xlink:href','src','tabindex'],ALLOW_DATA_ATTR:false,RETURN_DOM_FRAGMENT:true})
  const root=fragment.querySelector('svg')
  if(!root)throw Error('다이어그램 오류')
  const sheet=new CSSStyleSheet()
  const css=Array.from(root.querySelectorAll('style'),el=>el.textContent).join('\n')
  root.querySelectorAll('style').forEach(el=>el.remove())
  if(css.length<100000&&!/@|url\s*\(|\\/i.test(css)){
    sheet.replaceSync(css)
    for(const rule of sheet.cssRules){
      if(!rule.selectorText||!rule.style)continue
      for(const el of root.querySelectorAll(rule.selectorText)){
        for(const property of ['fill','stroke','stroke-width','stroke-dasharray','font-size','font-weight','color','opacity']){
          const val=rule.style.getPropertyValue(property)
          if(val)el.setAttribute(property,val)
        }
      }
    }
  }
  for(const el of [root,...root.querySelectorAll('*')]){
    for(const a of [...el.attributes]){
      if(a.name==='style'||/^(?:href|xlink:href|src|on\w+)/i.test(a.name)||
        /(?:url\s*\(|\\|@|:\/?\/)/i.test(a.value)&&!/^url\(#[A-Za-z0-9_.:-]+\)$/.test(a.value))el.removeAttribute(a.name)
    }
  }
  return root
}
async function visualize(root){
  for(const code of root.querySelectorAll('pre > code[data-language]')){
    const raw=code.textContent
    if(code.dataset.mdsSource===raw)continue
    const language=code.dataset.language.trim().split(/\s/)[0].toLowerCase()
    const holder=document.createElement('div')
    holder.className='mds-media'
    try{
      if(language==='mermaid'){
        // Keep the source as plain code for configs, actions, embedded media or HTML.
        if(raw.length>50000||/(?:^\s*---|%%\s*\{|@\s*\{|<\s*\/?[a-z][^>]*>|\b(?:click|callback|href|style|classDef|linkStyle|url|javascript|data|file|https?)\s*[:( ]|(?:^|[;\n])\s*link\s+)/im.test(raw))continue
        if(!diagram){
          diagram=(await import('mermaid')).default
          diagram.initialize({startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true,
            htmlLabels:false,flowchart:{htmlLabels:false},maxTextSize:50000,maxEdges:500})
        }
        const {svg}=await diagram.render('mdsDiagram'+(++serial),raw)
        holder.append(staticDiagram(svg))
      }else if(['math','tex','latex','katex'].includes(language)){
        const katex=(await import('katex')).default
        katex.render(raw,holder,{displayMode:true,output:'mathml',throwOnError:true,trust:false,maxSize:12})
      }else{
        const hljs=(await import('highlight.js/lib/common')).default
        if(hljs.getLanguage(language)){
          const html=hljs.highlight(raw,{language,ignoreIllegals:true}).value
          if(code.textContent===raw)code.innerHTML=html
          code.dataset.mdsSource=raw
        }
        continue
      }
      if(code.textContent===raw && code.isConnected){
        const pre=code.closest('.toastui-editor-ww-code-block,pre')
        pre.replaceChildren(holder)
        pre.classList.add('mds-transformed')
      }else if(!code.isConnected)code.closest('pre')?.replaceWith(holder)
    }catch{
      code.title='구문을 확인해 주세요. 입력한 원본을 표시합니다.'
    }
  }
}

function parseGrid(text){
  const rows=[], input=text.replace(/\r\n?/g,'\n').replace(/\n$/,'')
  let row=[],field='',quoted=false
  for(let i=0;i<input.length;i++){
    const ch=input[i]
    if(ch==='"'&&(quoted||!field)){
      if(quoted&&input[i+1]==='"'){field+='"';i++}
      else quoted=!quoted
    }else if(!quoted&&(ch==='\t'||ch==='\n')){
      row.push(field);field=''
      if(ch==='\n'){rows.push(row);row=[]}
    }else field+=ch==='\n'?' ':ch
  }
  row.push(field)
  rows.push(row)
  return rows
}

export function setupEditing(editor,{changed=()=>{},notify=msg=>alert(msg),sanitize}={}){
  const view=editor.wwEditor.view
  // Direct mode uses node views and bypasses the Markdown preview sanitizer.
  // Keep the source intact for round trips, but never fetch untrusted images.
  view.setProps({nodeViews:{...view.props.nodeViews,image(node){
    const {imageUrl,altText}=node.attrs
    const dom=document.createElement('img')
    dom.alt=altText||'그림'
    if(isSafeImageUrl(imageUrl))dom.src=imageUrl
    else dom.title='지원하지 않는 그림을 불러오지 않았습니다.'
    return {dom}
  }}})
  const style=document.createElement('style')
  document.head.append(style)
  let meta=blank(),timer,lastImage,runVersion=0
  let checkpoint=blank()
  const dialog=document.createElement('dialog')
  dialog.className='mds-form'
  document.body.append(dialog)
  const menu=document.createElement('div')
  menu.className='mds-menu'
  menu.hidden=true
  document.body.append(menu)
  const md=editor.getEditorElements().mdPreview
  const rebuild=()=>{style.textContent=styles(meta)}
  const plugin=new Plugin({
    state:{
      init:(_,s)=>decorate(s.doc,meta),
      apply(tr,old){
        const format=tr.steps.find(step=>step instanceof FormattingStep)
        if(format){
          checkpoint=format.after
          meta=structuredClone(checkpoint)
          rebuild()
          return decorate(tr.doc,meta)
        }
        if(tr.docChanged){
          if(Object.values(meta).some(entries=>entries.length)){
            remap(meta,tr);checkpoint=structuredClone(meta);rebuild()
          }else return DecorationSet.empty
        }
        return tr.docChanged||tr.getMeta('mds-refresh')?decorate(tr.doc,meta):old
      }
    },
    props:{decorations:s=>plugin.getState(s)}
  })
  view.updateState(view.state.reconfigure({plugins:[...view.state.plugins,plugin]}))
  function refresh(){
    clearTimeout(timer)
    timer=setTimeout(()=>{
      if(!editor.isMarkdownMode()||!md)return
      md.querySelectorAll('table').forEach((el,i)=>el.classList.add('mds-grid-'+i))
      md.querySelectorAll('img').forEach((el,i)=>el.classList.add('mds-pic-'+i))
      visualize(md)
    },180)
  }
  editor.on('change',refresh)
  editor.on('changeMode',refresh)
  editor.on('updatePreview',refresh)
  function redraw(save=true){
    rebuild()
    if(save){
      const step=new FormattingStep(checkpoint,structuredClone(meta))
      view.dispatch(closeHistory(view.state.tr).step(step))
    }else view.dispatch(view.state.tr.setMeta('mds-refresh',true).setMeta('addToHistory',false))
    refresh()
    if(save)changed()
  }
  function setMeta(data){
    meta=blank()
    for(const key of Object.keys(meta))meta[key]=structuredClone(list(data?.[key]))
    meta.text=meta.text.filter(v=>v&&Number.isInteger(v.from)&&Number.isInteger(v.to)&&v.to>v.from)
    checkpoint=structuredClone(meta)
    lastImage=null
    runVersion++
    redraw(false)
  }
  function popup(title,content,save,tips='세부 서식은 .mdstudio 형식에 저장됩니다.'){
    dialog.innerHTML='<form><h2>'+title+'</h2><div class="mds-fields">'+content+
      '</div><p>'+tips+'</p><div class="mds-controls"><button type="button">취소</button><button type="submit">적용</button></div></form>'
    const form=dialog.querySelector('form')
    form.querySelector('[type=button]').onclick=()=>dialog.close()
    form.onsubmit=e=>{
      e.preventDefault()
      const values=Object.fromEntries(new FormData(form))
      dialog.close()
      save(values)
      editor.focus()
    }
    dialog.showModal()
    return form
  }
  function textStyle(style,position=editor.getSelection()){
    const [from,to]=position
    if(from===to)return notify('서식을 적용할 글자를 먼저 선택하세요.')
    const next=[]
    for(const item of meta.text){
      if(item.to<=from||item.from>=to){next.push(item);continue}
      if(item.from<from)next.push({...item,to:from})
      if(item.to>to)next.push({...item,from:to})
      const inner={...item,from:Math.max(from,item.from),to:Math.min(to,item.to)}
      for(const key of Object.keys(style))delete inner[key]
      if(Object.keys(inner).length>2)next.push(inner)
    }
    next.push({from,to,...style})
    meta.text=next
    redraw()
  }
  function fontPopup(){
    const pos=editor.getSelection()
    if(pos[0]===pos[1])return notify('서식을 적용할 글자를 먼저 선택하세요.')
    const active=Object.assign({},...meta.text.filter(r=>r.from<=pos[0]&&r.to>pos[0]))
    const form=popup('글자 모양',
      '<label>글꼴<select name="font"><option value="">문서 기본</option>'+fonts.map(f=>'<option>'+f+'</option>').join('')+'</select></label>'+
      '<label>크기 (pt)<input name="size" type="number" placeholder="문서 기본" min="7" max="80"></label>'+
      '<label>글자색<input name="color" type="color"></label><label>밑줄<input type="checkbox" name="underline"></label>',
      v=>textStyle({...v,size:Number(v.size),underline:Boolean(v.underline)},pos))
    form.elements.font.value=active.font||''
    form.elements.size.value=active.size||''
    form.elements.color.value=color(active.color)||'#292622'
    form.elements.underline.checked=!!active.underline
  }
  function align(value){
    const {doc,selection}=view.state
    slots(doc).blocks.forEach(({pos,node},i)=>{
      if(pos+node.nodeSize>selection.from&&pos<selection.to)meta.blocks[i]={align:value}
    })
    redraw()
  }
  function selectionNode(){
    const dom=view.domAtPos(view.state.selection.from).node
    return dom.nodeType===1?dom:dom.parentElement
  }
  function tableFocus(cell=selectionNode().closest('td,th')){
    const table=cell?.closest('table')
    if(!table)return
    return {table,index:ord(view.dom.querySelectorAll('table'),table),r:cell.parentElement.rowIndex,c:cell.cellIndex}
  }
  function widths(t){
    const total=t.getBoundingClientRect().width||1
    return Array.from(t.rows[0].cells,cell=>cell.getBoundingClientRect().width*100/total)
  }
  function setWidth(values,c,pct){
    if(values.length<=1)return [100]
    const room=100-values[c]||1
    const width=clamp(pct,2,98)
    return values.map((v,j)=>j===c?width:v*(100-width)/room)
  }
  function tablePopup(){
    const selected=tableFocus()
    if(!selected)return notify('표 안의 셀을 선택해 주세요.')
    const {index,table,r,c}=selected
    const item=meta.tables[index]||{},key=r+':'+c,cell=item.cells?.[key]
    const form=popup('표 및 셀 속성',
      '<label>표 디자인<select name="preset"><option value="">사용자 지정</option><option value="sand">모래색</option><option value="blue">옅은 파랑</option><option value="green">연두색</option><option value="plain">흰색</option></select></label>'+
      '<label>머리글 배경<input name="header" type="color"></label>'+
      '<label>테두리 색<input name="border" type="color"></label><label>선 굵기 (px)<input name="weight" min="0" max="5" type="number" required></label>'+
      '<label>이 셀 배경<input name="bg" type="color"></label><label>이 셀 정렬<select name="align"><option value="">기본</option><option value="left">왼쪽</option><option value="center">가운데</option><option value="right">오른쪽</option></select></label>'+
      '<label>열 너비 (%)<input name="width" type="number" min="1" max="100" step="any"></label><label>행 높이 (px)<input name="height" type="number" min="20" max="500" placeholder="자동"></label>'+
      '<label>용지 폭에 맞춤<input name="fit" type="checkbox" checked></label><label>사용자 서식 지우기<input name="clear" type="checkbox"></label>',
      v=>{
        if(v.clear)meta.tables[index]=null
        else{
          const rows=[...list(item.rows)]
          rows[r]=Number(v.height)||null
          const bg=v.bg===(r?'#ffffff':v.header)?'':v.bg
          meta.tables[index]={
            ...item,fit:!!v.fit,header:v.header,border:v.border,weight:+v.weight,rows,
            cells:{...item.cells,[key]:{bg,align:v.align}},
            widths:v.width&&v.fit?setWidth(widths(table),c,+v.width):[]
          }
        }
        redraw()
      })
    const fields=form.elements
    fields.header.value=color(item.header)||'#f2efe8'
    fields.border.value=color(item.border)||'#ded7cb'
    fields.weight.value=item.weight??1
    fields.bg.value=color(cell?.bg)||(r?'#ffffff':fields.header.value)
    fields.align.value=cell?.align||''
    fields.height.value=item.rows?.[r]||''
    fields.width.value=item.widths?.[c]?Math.round(item.widths[c]):''
    fields.width.placeholder=Math.round(widths(table)[c])+'% (자동)'
    fields.fit.checked=item.fit!==false
    fields.preset.onchange=()=>{
      const theme={sand:['#f2efe8','#ded7cb'],blue:['#e1ecf9','#afc7df'],green:['#e0f1e6','#a8cdb9'],plain:['#ffffff','#bbbbbb']}[fields.preset.value]
      if(theme){
        fields.header.value=theme[0];fields.border.value=theme[1]
        if(!r)fields.bg.value=theme[0]
      }
    }
    fields.header.oninput=()=>{if(!r)fields.bg.value=fields.header.value}
    fields.width.oninput=()=>{fields.fit.checked=true}
  }

  function tableOp(key){
    const selected=tableFocus()
    if(!selected)return notify('표 안의 셀을 선택해 주세요.')
    const {r,c,index,table}=selected
    if(!r&&['addRowToUp','removeRow'].includes(key))return notify('머리글 위에 행을 넣거나 머리글을 삭제할 수 없습니다.')
    const old=meta.tables[index],row=key.includes('Row')
    const before=row?table.rows.length:table.rows[0].cells.length
    editor.exec(key)
    editor.focus()
    if(!old||key==='removeTable'||!table.isConnected)return
    const count=row?table.rows.length:table.rows[0].cells.length
    if(before===count)return
    const delta=count-before
    const offset=(row?r:c)+(/Down|Right/.test(key)?1:0)
    const cells={}
    for(const [k,v] of Object.entries(old.cells||{})){
      const rc=k.split(':').map(Number),n=row?0:1
      if(delta<0&&rc[n]===offset)continue
      if(rc[n]>=offset)rc[n]+=delta
      cells[rc.join(':')]=v
    }
    const rows=[...list(old.rows)]
    if(row){
      if(delta<0)rows.splice(offset,1)
      else if(offset<rows.length)rows.splice(offset,0,null)
    }
    meta.tables[index]={...old,rows,cells,widths:row?old.widths:[]}
    redraw()
  }
  function currentImage(){
    const images=view.dom.querySelectorAll('img:not(.ProseMirror-separator)')
    return images[lastImage]||images[0]
  }
  function imagePopup(){
    const image=currentImage()
    if(!image)return notify('그림을 먼저 삽입해 주세요.')
    const i=ord(view.dom.querySelectorAll('img:not(.ProseMirror-separator)'),image)
    const form=popup('그림 크기','<label>본문 너비 대비 (%)<input name="width" type="number" min="5" max="100" required></label><label>원본 크기<input name="original" type="checkbox"></label>',
      v=>{meta.images[i]=v.original?null:{width:+v.width};redraw()})
    form.elements.width.value=meta.images[i]?.width||Math.round(clamp(100*image.width/image.parentElement.clientWidth,5,100))
  }
  function showMenu(e,commands){
    e.preventDefault();e.stopPropagation()
    menu.replaceChildren()
    for(const [key,label] of commands){
      const button=document.createElement('button')
      button.textContent=label
      button.onclick=()=>{menu.hidden=true;command(key)}
      menu.append(button)
    }
    menu.hidden=false
    menu.style.left=Math.max(0,Math.min(e.clientX,window.innerWidth-menu.offsetWidth-8))+'px'
    menu.style.top=Math.max(0,Math.min(e.clientY,window.innerHeight-menu.offsetHeight-8))+'px'
    menu.firstElementChild.focus()
  }
  view.dom.addEventListener('contextmenu',e=>{
    const cell=e.target.closest('td,th')
    if(cell){
      const p=cell.querySelector('p')||cell
      editor.setSelection(view.posAtDOM(p,0))
      showMenu(e,[['tableStyle','표 및 셀 속성'],...parts])
    }else if(e.target.matches('img')){
      lastImage=ord(view.dom.querySelectorAll('img:not(.ProseMirror-separator)'),e.target)
      showMenu(e,[['imageSize','그림 크기']])
    }
  },true)
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))menu.hidden=true})
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){menu.hidden=true;editor.focus()}})
  view.dom.addEventListener('dblclick',e=>{
    if(e.target.matches('img')){
      lastImage=ord(view.dom.querySelectorAll('img:not(.ProseMirror-separator)'),e.target)
      imagePopup()
    }
  })
  function dragInfo(e){
    const el=e.target.closest('td,th,img')
    if(!el)return
    const rect=el.getBoundingClientRect()
    if(el.matches('img'))return e.clientX>=rect.right-14||e.clientY>=rect.bottom-14?{el,rect,kind:'img'}:null
    const focus=tableFocus(el)
    const {table,c}=focus
    if(e.clientX>=rect.right-6&&table.rows[0].cells[c+1])return {el,rect,kind:'col',...focus}
    if(e.clientY>=rect.bottom-6)return {el,rect,kind:'row',...focus}
  }
  let gesture
  view.dom.addEventListener('pointermove',e=>{
    if(gesture||e.buttons)return
    const kind=dragInfo(e)?.kind
    const cursor=kind?({img:'nwse-resize',col:'col-resize',row:'row-resize'})[kind]:''
    if(view.dom.style.cursor!==cursor)view.dom.style.cursor=cursor
  })
  view.dom.addEventListener('pointerdown',e=>{
    if(e.button!==0)return
    if(e.target.matches('img'))lastImage=ord(view.dom.querySelectorAll('img:not(.ProseMirror-separator)'),e.target)
    const hit=dragInfo(e)
    if(!hit)return
    const {table,rect,kind,el,index,r,c}=hit
    e.preventDefault();e.stopPropagation()
    const values=table&&widths(table)
    const initial=table?(meta.tables[index]||{}):{}
    const ratio=table?100/table.getBoundingClientRect().width:100/el.parentElement.getBoundingClientRect().width
    const pxToScreen=el.offsetHeight/rect.height
    gesture=true
    let didMove=false
    const move=event=>{
      const dx=event.clientX-e.clientX,dy=event.clientY-e.clientY
      if(!didMove&&Math.abs(dx)+Math.abs(dy)<3)return
      didMove=true
      if(kind==='img'){
        const width=Math.round(clamp((rect.width+(Math.abs(dx)>=Math.abs(dy)?dx:dy*rect.width/rect.height))*ratio,5,100))
        meta.images[lastImage]={width}
      }else if(kind==='row'){
        const rows=[...list(initial.rows)]
        rows[r]=Math.round(clamp((rect.height+dy)*pxToScreen,20,500))
        meta.tables[index]={...initial,rows}
      }else{
        const w=values.slice(),total=w[c]+w[c+1],min=Math.min(3,total/3)
        w[c]=clamp(w[c]+dx*ratio,min,total-min)
        w[c+1]=total-w[c]
        meta.tables[index]={...initial,widths:w,fit:true}
      }
      if(!gesture.paint){redraw(false);gesture={paint:true}}
      else rebuild()
    }
    const finish=()=>{
      gesture=false
      window.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',finish)
      window.removeEventListener('pointercancel',finish)
      if(didMove)redraw()
    }
    window.addEventListener('pointermove',move)
    window.addEventListener('pointerup',finish)
    window.addEventListener('pointercancel',finish)
  },true)

  async function insertImages(files){
    const version=runVersion
    const total=Array.from(files).reduce((n,f)=>n+f.size,0)
    if(files.length>12||total>16*1024*1024)return notify('한 번에 그림 12개, 총 16MB까지 삽입할 수 있습니다.')
    for(const file of files){
      try{
        const imageUrl=await cleanImage(file)
        if(version!==runVersion)return
        editor.exec('addImage',{imageUrl,altText:altName(file)})
      }catch{notify(importError)}
    }
    editor.focus()
  }
  function imageFile(){
    const input=document.createElement('input')
    input.type='file'; input.multiple=true
    input.accept='image/jpeg,image/png,image/gif,image/webp'
    input.onchange=()=>insertImages(input.files)
    input.click()
  }
  for(const target of [view,editor.mdEditor.view]){
    const pane=target.dom
    pane.addEventListener('dragover',e=>{
      if(e.dataTransfer.types.includes('Files'))e.preventDefault()
    },true)
    pane.addEventListener('drop',e=>{
      const files=Array.from(e.dataTransfer.files)
      if(!files.length&&target.dragging?.slice)return
      e.preventDefault();e.stopImmediatePropagation()
      const point=target.posAtCoords({left:e.clientX,top:e.clientY})
      if(point){
        const {state}=target
        target.dispatch(state.tr.setSelection(state.selection.constructor.near(state.doc.resolve(point.pos))))
      }
      const images=files.filter(f=>f.type.startsWith('image/'))
      if(images.length)return insertImages(images)
      if(files.length)return
      const text=e.dataTransfer.getData('text/plain')
      if(text&&text.length<=2*1024*1024)editor.insertText(text)
      else notify('그림 파일 또는 일반 텍스트만 끌어 넣을 수 있습니다.')
    },true)
    pane.addEventListener('paste',e=>{
      if(!e.clipboardData)return
      // Consume plain text, never a clipboard HTML/RTF fragment. CodeMirror
      // text fields retain their own native text-only paste behavior.
      if(e.target.closest?.('input,textarea'))return
      e.preventDefault();e.stopImmediatePropagation()
      const text=e.clipboardData.getData('text/plain')
      const files=Array.from(e.clipboardData.files).filter(f=>f.type.startsWith('image/'))
      if(text.length>2*1024*1024)return notify('한 번에 붙여 넣을 수 있는 텍스트가 너무 깁니다.')
      if(!text){
        if(files.length)return insertImages(files)
        return notify('복사한 항목에 일반 텍스트나 지원하는 그림이 없습니다.')
      }
      if(text.includes('\t')&&/\n/.test(text)&&!editor.isMarkdownMode()&&
        !selectionNode().closest('pre,td,th')&&view.state.selection.empty){
        const rows=parseGrid(text)
        const columnCount=rows.reduce((n,r)=>Math.max(n,r.length),0)
        if(columnCount>=2&&rows.length>=2&&rows.every(r=>r.length===columnCount)){
          if(rows.length*columnCount>25000)return notify('표는 한 번에 25,000셀까지 붙여 넣을 수 있습니다.')
          return editor.exec('addTable',{rowCount:rows.length,columnCount,data:rows.flat()})
        }
      }
      target.pasteText(text,e)
    },true)
  }
  function insertCode(language){
    const original=editor.getSelectedText()
    const formula=language==='math'
    const form=popup(formula?'수식 삽입':'Mermaid 다이어그램',
      '<textarea class="mds-wide" name="source" rows="7" spellcheck="false" required></textarea>',
      ({source})=>{
        if(editor.isMarkdownMode())editor.insertText('\n~~~'+language+'\n'+source+'\n~~~\n')
        else{
          const {schema,tr}=view.state
          view.dispatch(tr.replaceSelectionWith(schema.nodes.codeBlock.create({language},schema.text(source))).scrollIntoView())
        }
      },'분할 화면과 인쇄 미리보기에서 결과를 확인할 수 있습니다.')
    form.elements.source.value=original||(formula?'E = mc^2':'flowchart LR\n  A[시작] --> B[검토] --> C[완료]')
  }
  async function previewContent(){
    dialog.innerHTML='<div class="mds-controls"><h2>서식 미리보기</h2><button type="button">닫기</button></div><div class="mds-sample toastui-editor-contents"></div>'
    dialog.querySelector('button').onclick=()=>dialog.close()
    const sample=dialog.querySelector('.mds-sample')
    sample.innerHTML=sanitize?sanitize(editor.getHTML()):DOMPurify.sanitize(editor.getHTML(),{USE_PROFILES:{html:true},FORBID_ATTR:['style','id','contenteditable','href','src','srcset'],FORBID_TAGS:['form','style']})
    dialog.showModal()
    await visualize(sample)
  }
  function command(key,value){
    if(key==='imageFile')return imageFile()
    if(key==='highlight')return previewContent()
    if(key==='mermaid'||key==='math')return insertCode(key)
    if(editor.isMarkdownMode())return notify('세부 서식은 직접 편집에서 변경해 주세요.')
    if(parts.some(([k])=>k===key))return tableOp(key)
    if(key==='tableStyle')return tablePopup()
    if(key==='imageSize')return imagePopup()
    if(['font','color','size'].includes(key))return value?textStyle({[key]:value}):fontPopup()
    if(key==='underline'){
      const [start]=editor.getSelection()
      return textStyle({underline:!meta.text.some(r=>r.from<=start&&start<r.to&&r.underline)})
    }
    if(['alignLeft','alignCenter','alignRight'].includes(key))return align(key.slice(5).toLowerCase())
    editor.exec(key,value)
  }
  return {command,getMeta:()=>structuredClone(meta),setMeta,refresh,preparePrint:visualize}
}



