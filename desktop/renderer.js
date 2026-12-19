import Editor from '@toast-ui/editor'
import '@toast-ui/editor/dist/i18n/ko-kr'
import '@toast-ui/editor/dist/toastui-editor.css'
import DOMPurify from 'dompurify'
import {isSafeImageUrl,safeImageHook} from './media'
import {diffLines} from 'diff'
import {setupEditing} from './editing'
import {setupPagination} from './pagination'
import {setupSearch} from './search'
import {controls,labels,keys,icon} from './controls'
import {defaults,docOptions,templates,editPreferences,modal,choices,opts,esc,$,run} from './preferences'

// Keep only the document elements used by the editor, never UI or form controls.
const cleaner=DOMPurify(window)
cleaner.addHook('uponSanitizeAttribute',(_,attr)=>{
 if(attr.attrName==='src'&&!isSafeImageUrl(attr.attrValue))attr.keepAttr=false
 if(attr.attrName==='href'&&!/^(?:https?:\/\/|#)/i.test(attr.attrValue))attr.keepAttr=false
})
const sanitize=html=>cleaner.sanitize(html,{
 ALLOWED_TAGS:'p br hr div span a img h1 h2 h3 h4 h5 h6 blockquote pre code em strong b i u mark del s sup sub ins strike ol ul li table colgroup col thead tbody tfoot tr td th'.split(' '),
 ALLOWED_ATTR:'alt align checked class colspan data-language data-task data-task-checked data-nodeid data-sourcepos height href lang rowspan src start title width'.split(' '),
 ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false
})
const editor=new Editor({el:$('editor'),height:'100%',initialEditType:'wysiwyg',hideModeSwitch:true,
 language:'ko-KR',usageStatistics:false,previewStyle:'vertical',placeholder:'여기에 내용을 입력하세요',
 customHTMLSanitizer:sanitize,hooks:{addImageBlobHook:safeImageHook},
 toolbarItems:[['heading','bold','italic','strike'],['hr','quote'],['ul','ol','task'],['table','image','link'],['code','codeblock']]})
const tabs=[]
let prefs=structuredClone(defaults),current,loading=true,side='outline',folder='',busy=false
let timer,toastTimer,backTimer,titleSeq=0,navTicket=0
const name=f=>f.split(/[\\/]/).pop()
const title=d=>d.path?name(d.path):d.recovered?'복구 · '+d.recovered:d.title
const updateKeys=controls(command)
const editing=setupEditing(editor,{changed:()=>changed(true),notify,sanitize})
const pagination=setupPagination(editor)
const search=setupSearch(editor,{notify})
const views=[editor.mdEditor.view,editor.wwEditor.view]
const mount=()=>editor.isMarkdownMode()?views[0].dom:current?.settings.paperView?document.querySelector('#editor .mds-scroll'):views[1].dom
const getScroll=()=>mount()?.scrollTop||0
const refit=()=>{pagination.refresh();editing.refresh();search.refresh()}
function notify(text){
 clearTimeout(toastTimer);$('notice').hidden=false;$('notice').textContent=text
 toastTimer=setTimeout(()=>$('notice').hidden=true,3800)
}
function error(e){console.error(e);notify(e.message||String(e))}
function theme(){
 document.body.classList.toggle('dark',prefs.theme==='dark'||prefs.theme==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches)
 $('logo').src='brand/logo-'+(document.body.classList.contains('dark')?'reverse':'primary')+'.svg'
 updateKeys(prefs)
 clearInterval(backTimer)
 backTimer=setInterval(()=>draftAll().catch(error),Math.max(5,prefs.autosave)*1000)
}
function apply(){
 const s=current.settings
 const style=$('editor').style
 style.setProperty('--font','"'+s.font+'",sans-serif')
 style.setProperty('--size',s.size*s.zoom/100+'pt')
 style.setProperty('--line',s.spacing/100)
 style.setProperty('--head',/^#[\da-f]{6}$/i.test(s.tableHeader)?s.tableHeader:'#f2efe8')
 $('zoom').textContent=s.zoom+'%'
 document.querySelector('[data-cmd=paper]').classList.toggle('active',s.paperView)
 const rgb=s.tableHeader.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)?.slice(1).map(x=>parseInt(x,16))
 if(rgb)style.setProperty('--headInk',rgb[0]*.299+rgb[1]*.587+rgb[2]*.114>140?'#211e19':'#ffffff')
 pagination.apply(s)
 for(const b of $('modes').children)b.classList.toggle('active',b.dataset.mode===s.startMode)
}
function cursorStart(){
 const v=views[editor.isMarkdownMode()?0:1]
 v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.atStart(v.state.doc)))
}
// A Markdown source line contains syntax that is absent from rendered text.
// Anchor both ends by nearby text, preferring the closest repeated occurrence.
function anchorAt(doc,pos){
 const p=doc.resolve(pos)
 const before=p.parent.textBetween(0,p.parentOffset,'',' ').slice(-28)
 const after=p.parent.textBetween(p.parentOffset,p.parent.content.size,'',' ').slice(0,28)
 return {before,after,ratio:pos/Math.max(1,doc.content.size)}
}
function mappedPosition(doc,{before,after,ratio}){
 const expected=ratio*doc.content.size
 let best=null,score=Infinity
 doc.descendants((node,start)=>{
  if(!node.isTextblock)return
  const text=node.textBetween(0,node.content.size,'',' ')
  const candidates=[[before+after,before.length],[before,before.length],[after,0]]
  for(const [s,offset] of candidates){
   if(!s)continue
   let index=text.indexOf(s)
   while(index!==-1){
    const at=start+1+index+offset
    const distance=Math.abs(at-expected)/doc.content.size+(before.length+after.length-s.length)/50
    if(distance<score){score=distance;best=at}
    index=text.indexOf(s,index+1)
   }
  }
  return false
 })
 return best??Math.round(expected)
}
function mode(key){
 const pane=mount()
 const ratio=getScroll()/Math.max(1,pane.scrollHeight-pane.clientHeight)
 const prev=loading
 stash()
 loading=true
 const target=current
 const meta=editing.getMeta()
 current.settings.startMode=key
 const split=key==='split'
 if(editor.isMarkdownMode()!==split){
  const source=views[split?1:0].state
  const ends=[source.selection.anchor,source.selection.head].map(p=>anchorAt(source.doc,p))
  editor.changeMode(split?'markdown':'wysiwyg',true)
  if(split)editor.setMarkdown(current.text,false)
  editor.changePreviewStyle('vertical')
  editing.setMeta(meta)
  const v=views[split?0:1],state=v.state
  const [a,b]=ends.map(end=>state.doc.resolve(mappedPosition(state.doc,end)))
  const selection=state.selection.constructor.between?.(a,b)??state.selection.constructor.near(b)
  // Replacing the entire view during conversion must not be an undo operation.
  v.updateState(state.constructor.create({doc:state.doc,selection,plugins:state.plugins}))
 }
 loading=prev
 apply();refit();editor.focus()
 const restore=()=>{
  if(current!==target||split!==editor.isMarkdownMode())return
  const scroll=mount()
  scroll.scrollTop=ratio*Math.max(0,scroll.scrollHeight-scroll.clientHeight)
  if(split){
    const right=document.querySelector('#editor .toastui-editor-md-preview')
    if(right)right.scrollTop=ratio*Math.max(0,right.scrollHeight-right.clientHeight)
  }
 }
 requestAnimationFrame(restore)
 setTimeout(restore,200)
}
for(const b of $('modes').children)b.onclick=()=>command(b.dataset.mode)
function changed(rich=false){
 if(loading||!current)return
 current.rev++
 if(rich)current.rich=true
 else current.contentChanged=true
 if(!current.dirty){current.dirty=true;drawTabs()}
 current.draftTime=''
 clearTimeout(timer)
 timer=setTimeout(()=>{stash();status();if(side==='outline')outline();search.refresh()},220)
}
editor.on('change',()=>changed())
function stash(){
 if(!current||loading)return
 current.scroll=getScroll()
 current.meta=editing.getMeta()
 if(current.contentChanged){
   let text=editor.getMarkdown()
   if(current.saved.endsWith('\n')&&!text.endsWith('\n'))text+='\n'
   current.text=text
   current.contentChanged=false
 }
}
function payload(d){
 if(d===current)stash()
 return {text:d.text,settings:{...d.settings,meta:d.meta},scroll:d.scroll,rich:d.rich||/\.mdstudio$/i.test(d.path)||Object.values(d.meta||{}).some(a=>a.some(Boolean))}
}
async function draftAll(){
 if(busy||loading)return
 for(const d of tabs){
  if(!d.dirty||d.draftRev===d.rev)continue
  const rev=d.rev
  try{
   const warning=await run('draft',d.id,payload(d))
   if(d.rev!==rev||!d.dirty)continue
   d.draftWarning=warning
   d.draftRev=rev;d.draftTime=new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})
  }catch(e){
   d.draftTime=''
   error(e)
  }
 }
 status()
}
function status(){
 if(!current)return
 const d=current,s=pagination.status()
 const plain=d.dirty&&d.draftTime&&d.draftWarning
 const saved=plain?'임시 저장 · 텍스트로 복구':'임시 저장 '+d.draftTime
 $('status').textContent=d.external?'외부 변경 감지':d.dirty?(d.draftTime?saved:'수정 중'):d.path?'저장됨':'새 문서'
 $('status').title=plain?d.draftWarning:d.path||title(d)
 $('count').textContent=d.text.length.toLocaleString()+'자'
 $('position').textContent=d.settings.paper+(d.settings.paperView&&!editor.isMarkdownMode()?'   '+s.page+' / '+s.pages+'쪽':'')
 document.title=(d.dirty?'● ':'')+title(d)+' — MD Studio '+__APP_VERSION__
}
function drawTabs(){
 $('tabs').innerHTML=tabs.map(d=>'<div class="tab '+(d===current?'active':'')+'" title="'+esc(d.path||title(d))+'"><button class="switch">'+icon('doc',15)+'<span>'+esc(title(d))+'</span>'+(d.dirty?' •':'')+'</button><button class="closeTab" aria-label="탭 닫기">'+icon('close',14)+'</button></div>').join('')
 Array.from($('tabs').children).forEach((el,i)=>{
   el.children[0].onclick=()=>{if(!busy)activate(tabs[i])}
   el.children[1].onclick=()=>command('close',tabs[i])
   if(tabs[i]===current)el.scrollIntoView({block:'nearest',inline:'nearest'})
 })
 status()
}
function activate(d,force=false){
 if(!force&&d===current)return
 clearTimeout(timer)
 search.close()
 if(current&&!force){stash();current.states=views.map(v=>v.state)}
 loading=true
 current=d
 editing.setMeta()
 editor.changeMode(d.settings.startMode==='split'?'markdown':'wysiwyg',true)
 editor.changePreviewStyle('vertical')
 editor.setMarkdown(d.text,false)
 if(!d.states)cursorStart()
 views.forEach((v,i)=>{
   const state=v.state,old=d.states?.[i]
   v.updateState(old&&old.doc.eq(state.doc)?old:state.constructor.create({doc:state.doc,selection:state.selection,plugins:state.plugins}))
 })
 editing.setMeta(d.meta)
 d.states=null
 loading=false
 apply();refit();drawTabs();sidebar()
 editor.focus()
 const y=d.scroll||0; if(y&&d.settings.paperView&&!editor.isMarkdownMode()) $('editor').addEventListener('pagination',()=>{if(current===d&&mount())mount().scrollTop=y},{once:true})
 requestAnimationFrame(()=>{if(current===d&&mount())mount().scrollTop=y})
}
function add(data,text,fromTemplate=false){
 if(!data)return
 if(data.existing)return activate(tabs.find(t=>t.id===data.id))
 const d={...data,title:'새 문서 '+(++titleSeq),text:text??data.text,saved:text??data.text,meta:data.settings?.meta,rev:0,dirty:!!data.recovered,
  settings:docOptions(data.settings||prefs),scroll:prefs.remember?data.scroll:0}
 if(!fromTemplate&&!data.settings&&data.path)d.settings.startMode=prefs.startMode
 tabs.push(d);activate(d)
}
const library=()=>({...templates,...prefs.custom})
async function fresh(label=prefs.templateName){
 add(await run('new'),library()[label]||'',true)
}
async function save(d,as=''){
 const rev=d.rev,snap=payload(d)
 const result=await run('save',d.id,snap,as)
 if(!result)return false
 Object.assign(d,result,{saved:snap.text,external:false,dirty:rev!==d.rev,draftRev:null,draftTime:''})
 drawTabs();sidebar();notify(name(d.path)+' 저장 완료')
 return !d.dirty
}
async function close(d,last=false){
 if(d.dirty){
  const choice=await run('confirm',title(d))
  if(choice===2||choice===0&&!(await save(d)))return false
 }
 if(d===current)stash()
 await run('release',d.id,d.scroll)
 const i=tabs.indexOf(d);tabs.splice(i,1)
 if(d===current){
   current=null
   if(tabs.length&&!last)activate(tabs[Math.min(i,tabs.length-1)])
   else if(!last)await fresh()
 }else if(!last)drawTabs()
 return true
}
async function quit(){
 if(busy||!$('preview').hidden||document.querySelector('dialog[open]')){
  if(!$('preview').hidden&&!printing)await endPreview()
  else if(document.querySelector('dialog[open]'))document.querySelector('dialog[open]').close()
  await run('cancelQuit');return
 }
 busy=true
 try{
  stash()
  for(const d of [...tabs].reverse()){
   if(!await close(d,true)){
    if(!current&&tabs.length)activate(tabs[0])
    drawTabs();await run('cancelQuit');return
   }
  }
  await run('quit')
 }catch(e){error(e);await run('cancelQuit')}finally{busy=false}
}
function headings(){
 const list=[]
 if(!editor.isMarkdownMode()){
   for(const el of views[1].dom.querySelectorAll('h1,h2,h3,h4,h5,h6'))list.push({level:Number(el.tagName[1]),text:el.innerText,el})
 }else{
   let fence=''
   Array.from(views[0].dom.children).forEach(el=>{
    const text=el.textContent,m=/^(#{1,6})\s+(.+)/.exec(text)
    const mark=/^\s*([\x60~]{3})/.exec(text)?.[1]
    if(mark)fence=fence===mark?'':fence||mark
    if(m&&!fence)list.push({level:m[1].length,text:m[2],el})
   })
 }
 return list
}
let outlineList=[],folded=new Set()
function highlightHeading(){
 const y=$('workspace').getBoundingClientRect().top+95
 const i=outlineList.findLastIndex(h=>h.el.getBoundingClientRect().top<=y)
 for(const b of $('tree').querySelectorAll('[data-h]'))b.classList.toggle('selected',Number(b.dataset.h)===Math.max(i,0))
}
function outline(){
 if(side!=='outline')return
 outlineList=headings()
 const tree=$('tree'),scroll=tree.scrollTop
 tree.innerHTML='<div class="treeTitle">문서 목차 <small>'+outlineList.length+'</small></div>'
 if(!outlineList.length)tree.innerHTML+='<p>제목 스타일을 적용하면 여기에 목차가 표시됩니다.</p>'
 let hide=7
 outlineList.forEach(({level,text,el},i)=>{
  if(level>hide)return
  const key=current.id+'-'+i,branch=outlineList[i+1]?.level>level
  hide=branch&&folded.has(key)?level:7
  const row=document.createElement('div')
  row.className='branch';row.style.paddingLeft=(level-1)*12+'px'
  row.innerHTML=(branch?'<button aria-label="하위 제목 접기">'+icon(folded.has(key)?'right':'down',14)+'</button>':'<span style="width:22px"></span>')+'<button data-h="'+i+'" title="'+esc(text)+'">'+esc(text||'제목')+'</button>'
  if(branch)row.firstChild.onclick=()=>{if(folded.has(key))folded.delete(key);else folded.add(key);outline()}
  row.lastChild.onclick=()=>{el.scrollIntoView({block:'start'});highlightHeading()}
  tree.append(row)
 })
 tree.scrollTop=scroll;highlightHeading()
}
function fileRow(item){
 const b=document.createElement('button')
 b.className='fileRow';b.title=item.path;b.innerHTML=icon(item.dir?'files':'doc',16)+'<span>'+esc(name(item.path))+'</span>'
 b.onclick=async()=>{
  try{
   if(!item.dir)return command('open',item.path)
   if(b.nextSibling?.className==='children')return b.nextSibling.remove()
   const el=document.createElement('div');el.className='children'
   for(const child of await run('list',item.path))el.append(fileRow(child))
   if(!el.children.length)el.textContent='문서 없음'
   b.after(el)
  }catch(e){error(e)}
 }
 return b
}
async function sidebar(){
 const ticket=++navTicket
 $('side').hidden=side==='off'
 for(const b of $('sections').children)b.classList.toggle('active',b.dataset.cmd===side)
 if(side==='off')return
 if(side==='outline')return outline()
 const tree=$('tree')
 tree.innerHTML=side==='files'?'<button data-cmd="folder" class="wide">폴더 열기</button><p>'+esc(name(folder))+'</p>':'<div class="treeTitle">최근 문서 <button id="clearRecent">비우기</button></div>'
 if(side==='recent')$('clearRecent').onclick=async()=>{await run('clearRecent');sidebar()}
 try{
  const entries=side==='files'?folder?await run('list',folder):[]:await run('recent')
  if(ticket!==navTicket)return
  for(const item of entries)tree.append(fileRow(item))
  if(!entries.length)tree.insertAdjacentHTML('beforeend','<p>표시할 문서가 없습니다.</p>')
 }catch(e){error(e)}
}
let scrollFrame
$('editor').addEventListener('scroll',()=>{
 if(!current||loading||scrollFrame)return
 scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;status();if(side==='outline')highlightHeading()})
},true)


$('editor').addEventListener('pagination',status)
function settings(key){
 stash()
 const local=key==='layout'
 editPreferences({prefs,doc:current.settings,markdown:current.text,commands:labels,keys,local,
  section:({layout:'용지',templates:'양식',keys:'단축키'})[key]||'일반',
  save:async draft=>{
   if(local){current.settings=draft;mode(draft.startMode);changed(true)}
   else{await run('prefs',draft);prefs=draft;theme();notify('설정을 저장했습니다.')}
  }})
}
// Toolbar identifiers are not necessarily Toast UI command names.
const formatCommands={
 ul:'bulletList',ol:'orderedList',task:'taskList',quote:'blockQuote',
 bold:'bold',italic:'italic',strike:'strike',code:'code',codeBlock:'codeBlock',
 undo:'undo',redo:'redo'
}
async function command(key,value){
 if(busy||!current)return
 try{
  if(['outline','files','recent','side','folder'].includes(key)){
   if(key==='folder'){const p=await run('folder');if(!p)return;folder=p;key='files'}
   side=key==='side'?(side==='off'?'outline':'off'):key;return sidebar()
  }
  if(['wysiwyg','split'].includes(key))return mode(key)
  if(['settings','layout','templates','keys'].includes(key))return settings(key)
  if(key==='find'||key==='replace')return search.open(key==='replace')
  if(key==='break')return pagination.breakPage()
  if(key==='level')return editor.exec('heading',{level:value})
  if(key==='focus'){document.body.classList.toggle('focus');return refit()}
  if(key==='fullscreen')return await run('fullscreen')
  if(key==='dark'){prefs.theme=document.body.classList.contains('dark')?'light':'dark';theme();return await run('prefs',prefs)}
  if(key==='nextTab')return activate(tabs[(tabs.indexOf(current)+1)%tabs.length])
  const s=current.settings
  if(key==='paper'){s.paperView=!s.paperView;apply();return status()}
  if(['plus','minus','zoom'].includes(key)){
    s.zoom=key==='zoom'?100:Math.max(60,Math.min(180,s.zoom+(key==='plus'?10:-10)))
    return apply()
  }
  busy=true
  if(key==='new')return await fresh()
  if(key==='open')return add(await run('open',value))
  if(['save','as','project','md'].includes(key))return await save(current,({as:/\.mdstudio$/i.test(current.path)?'mdstudio':'md',project:'mdstudio',md:'md'})[key])
  if(key==='close')return await close(value||current)
  if(key==='docx'||key==='hwpx'){
   if(await run('export',current.id,key,payload(current)))notify('문서를 내보냈습니다.')
   return
  }
  if(key==='print'||key==='pdf')return await preview(key==='pdf')
  if(await extra(key))return
  editor.focus()
  if(Object.hasOwn(formatCommands,key))editor.exec(formatCommands[key])
  else await editing.command(key,value)
 }catch(e){error(e)}finally{busy=false}
}
function updateNotice(info){
 const button=$('updateAlert')
 button.hidden=!info.available
 if(info.available){
  button.title='MD Studio '+info.version+' 변경 사항 보기'
  button.onclick=()=>showUpdates(info)
 }
}
function showUpdates(cached){
 modal('업데이트 확인','<strong id="updateStatus" role="status"></strong>'+
  '<p id="updateDetail"></p><p>현재 버전 '+esc(__APP_VERSION__)+' · Windows<br>'+
  '시작 시 확인은 설정 → 환경 설정 → 일반에서 켜거나 끌 수 있습니다.</p>'+
  '<small>공식 사이트를 브라우저에서 엽니다. 파일은 자동으로 내려받지 않습니다.</small>',
  '',null,'<button type="button" id="retryUpdate">다시 확인</button>'+
  '<button type="button" id="openVersions" class="primary">변경 내역 및 다운로드 ↗</button>')
 const status=$('updateStatus'),detail=$('updateDetail'),retry=$('retryUpdate')
 const render=info=>{
  updateNotice(info)
  status.textContent=info.available?'새 버전 '+info.version+'을 사용할 수 있습니다.':
   info.version===__APP_VERSION__?'최신 버전을 사용 중입니다.':'현재 버전이 배포 버전보다 앞서 있습니다.'
  detail.textContent=info.title+' · '+new Date(info.checkedAt).toLocaleString('ko-KR')+' 확인'
 }
 retry.onclick=async()=>{
  retry.disabled=true
  status.textContent='최신 버전을 확인하고 있습니다…'
  detail.textContent=''
  try{render(await run('checkUpdates',false))}
  catch{
   status.textContent='새 버전을 확인할 수 없습니다.'
   detail.textContent='인터넷 연결을 확인한 뒤 다시 시도하세요. 오프라인에서도 문서를 편집할 수 있습니다.'
  }finally{retry.disabled=false}
 }
 $('openVersions').onclick=async()=>{
  try{await run('openVersions')}
  catch{detail.textContent='브라우저를 열 수 없습니다. https://md-studio-desktop.vercel.app/versions/ 에서 확인하세요.'}
 }
 if(cached)render(cached)
 else retry.click()
}
async function start(){
 const init=await run('init')
 prefs={...structuredClone(defaults),...init.prefs}
 if(prefs.template!==undefined){
   if(prefs.template){prefs.custom['이전 양식']=prefs.template;prefs.templateName='이전 양식'}
   delete prefs.template
 }
 side=prefs.side;theme()
 if(init.start)try{add(await run('open',init.start))}catch(e){error(e)}
 if(!current)await fresh()
 if(init.drafts.length)recovery(init.drafts)
 else if(!init.start&&prefs.start==='recent')command('recent')
 else if(!init.start&&prefs.start==='choose')command('choose')
 document.body.dataset.ready='yes'
 if(prefs.autoUpdates===true)run('checkUpdates',true).then(info=>{
  if(info&&prefs.autoUpdates===true)updateNotice(info)
 }).catch(()=>{/* Offline startup must stay silent. */})
}
setInterval(()=>{if(current&&!busy)status()},1500)
window.studio.on(key=>{if(key==='quit')quit()})
start().catch(error)



let printing=false,doc,task,number
function lock(flag){
 printing=flag
 for(const b of $('preview').querySelectorAll('button'))b.disabled=flag
 $('prev').disabled=flag||number<=1
 $('next').disabled=flag||number>=doc?.numPages
}
async function showPage(n){
 lock(true)
 try{
  const page=await doc.getPage(n),viewport=page.getViewport({scale:2})
  const canvas=$('page')
  canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
  canvas.style.width='min(100%,'+Math.ceil(viewport.width/1.5)+'px)'
  await page.render({canvas,viewport}).promise
  number=n;$('pages').textContent=n+' / '+doc.numPages;$('sheet').scrollTop=0
 }finally{lock(false)}
}
async function endPreview(){
 await run('end')
 pagination.endPrint()
 $('preview').hidden=true;$('paper').replaceChildren();$('app').inert=false
 task?.destroy();task=null;doc=null;printing=false;editor.focus()
}
async function preview(savePDF){
 $('app').inert=true;$('preview').hidden=false
 search.close()
 lock(true);$('page').width=0;$('pages').textContent='준비 중…'
 const s=current.settings
 $('pageInfo').textContent=s.paper+' '+(s.landscape?'가로':'세로')+'　·　여백 '+s.margin+' mm'
 try{
  const paper=$('paper')
  const meta=editing.getMeta()
  paper.innerHTML=sanitize(editor.getHTML())
  editing.setMeta(meta)
  await editing.preparePrint(paper)
  await Promise.all([...paper.querySelectorAll('img')].map(i=>i.decode().catch(()=>{})))
  await pagination.preparePrint(paper,s)
  const pdfjs=await import('./pdf.min.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc='./pdf.worker.min.mjs'
  const data=await run('prepare',s)
  task=pdfjs.getDocument({data:new Uint8Array(data),isEvalSupported:false})
  doc=await task.promise
  await showPage(1)
  $('print').focus()
  if(savePDF)await $('pdf').onclick()
 }catch(e){await endPreview();throw e}
}
$('next').onclick=()=>showPage(number+1).catch(error)
$('prev').onclick=()=>showPage(number-1).catch(error)
$('back').onclick=endPreview
for(const k of ['pdf','print'])$(k).onclick=async()=>{
 lock(true)
 try{if(await run(k,current.id))notify('PDF 저장 완료')}catch(e){error(e)}finally{lock(false)}
}
document.addEventListener('keydown',e=>{
 if($('preview').hidden||printing)return
 if(e.key==='Escape')endPreview()
 if(['ArrowRight','PageDown'].includes(e.key))$('next').click()
 if(['ArrowLeft','PageUp'].includes(e.key))$('prev').click()
})
function recovery(entries){
 const available=entries.filter(e=>!tabs.some(d=>d.id===e.id))
 if(!available.length)return notify('복구할 임시 문서가 없습니다.')
 modal('임시 문서 복구','<p>선택한 복구본은 새 탭에서 열립니다. 원본은 변경되지 않습니다.</p>'+available.map((f,i)=>'<p class="inline"><button type="button" data-resume="'+i+'">'+esc(f.name)+' 열기</button> '+new Date(f.time).toLocaleString('ko-KR')+'<button type="button" data-discard="'+i+'">삭제</button></p>').join(''))
 document.querySelectorAll('[data-resume]').forEach(b=>b.onclick=async()=>{
  const id=available[b.dataset.resume].id
  try{
   const result=await run('recover',id)
   if(Object.hasOwn(result,'plainText'))return recoverText(id,result)
   add(result);b.parentElement.remove()
  }catch(e){alert(e.message)}
 })
 document.querySelectorAll('[data-discard]').forEach(b=>b.onclick=async()=>{
  if(confirm('이 복구본을 삭제하시겠습니까?')){await run('discard',available[b.dataset.discard].id);b.parentElement.remove()}
 })
}
function recoverText(id,{plainText,warning}){
 // Blocked content must never reach the Markdown renderer or the HTML template.
 modal('일반 텍스트로 복구','<p>'+esc(warning)+'</p><p>내용을 복사하거나 문제가 되는 부분을 수정하세요. 수정한 사본은 다시 검사한 뒤 새 탭에서 엽니다. 원래 임시 문서는 복구 목록에 남습니다.</p><textarea id="recoveryText" aria-label="복구할 본문" spellcheck="false" rows="10"></textarea>',
  '수정한 사본 열기',async()=>{
   const result=await run('recover',id,$('recoveryText').value)
   add(result)
  },'<button type="button" id="selectRecovery">전체 선택</button>')
 const input=$('recoveryText')
 input.value=plainText
 input.focus()
 input.setSelectionRange(0,0)
 $('selectRecovery').onclick=()=>input.select()
}
function compare(old){
 stash()
 const changes=diffLines(old,current.text,{timeout:1200,ignoreNewlineAtEof:true})
 if(!changes)return notify('비교할 범위가 너무 큽니다.')
 modal('문서 비교','<p>이전 내용은 붉은색, 현재 내용은 녹색으로 표시합니다.</p><pre id="diff"></pre>')
 for(const c of changes){
  const span=document.createElement(c.added?'ins':c.removed?'del':'span')
  span.textContent=c.value;$('diff').append(span)
 }
}
async function extra(k){
 if(k==='choose'){
  const lib=library()
  modal('양식으로 새 문서','<div class="grid">'+Object.keys(lib).map((n,i)=>'<button class="templateCard" type="button" data-template="'+i+'">'+icon('doc',20)+esc(n)+'</button>').join('')+'</div>')
  document.querySelectorAll('[data-template]').forEach(b=>b.onclick=()=>{$('popup').close();fresh(Object.keys(lib)[b.dataset.template])})
 }else if(k==='recovery')recovery((await run('init')).drafts)
 else if(k==='table'){
  modal('표 삽입','<div class="grid"><label>행 수 (머리글 포함)<input id="rows" type="number" min="2" max="100" value="3" required></label><label>열 수<input id="cols" type="number" min="1" max="20" value="3" required></label></div>','삽입',()=>{
   const view=views[1]
   if(!editor.isMarkdownMode()){
    const {selection,schema,tr}=view.state
    const pos=selection.$to
    if(pos.depth&&pos.node(1).type.name==='table'){
     const after=pos.after(1)
     view.dispatch(tr.insert(after,schema.nodes.paragraph.create()))
     editor.setSelection(after+1)
    }else if(!selection.empty)editor.setSelection(selection.to)
   }
   editor.exec('addTable',{rowCount:+$('rows').value,columnCount:+$('cols').value,data:[]})
  })
 }else if(k==='link'){
  modal('링크 삽입','<label>표시할 글자<input id="label" value="'+esc(editor.getSelectedText())+'"></label><br><label>웹 주소<input type="url" id="url" required placeholder="https://" pattern="https?://.+"></label>','삽입',async()=>{
   const linkUrl=$('url').value,linkText=$('label').value||linkUrl
   if(!await run('checkLink',linkUrl))throw Error('지원하지 않는 주소 또는 실행 파일 링크입니다.')
   const view=views[1],{selection,tr,schema}=view.state
   if(!editor.isMarkdownMode()&&!selection.empty&&linkText!==editor.getSelectedText()){
    if(!selection.$from.sameParent(selection.$to))throw Error('링크 글자는 한 문단 안에서 변경해 주세요.')
    const mark=schema.mark('link',{linkUrl})
    view.dispatch(tr.replaceSelectionWith(schema.text(linkText,[mark]),false))
   }else editor.exec('addLink',{linkUrl,linkText})
  })
 }else if(k==='toc'){
  const list=headings().map(h=>'  '.repeat(h.level-1)+'- '+h.text).join('\n')
  if(!list)notify('먼저 문서에 제목을 추가하세요.')
  else if(editor.isMarkdownMode())editor.insertText('\n\n**목차**\n\n'+list+'\n\n')
  else{const node=views[1].state.schema.nodes
   const {state,dispatch}=views[1]
   const blocks=['목차',...list.split('\n')].map(s=>node.paragraph.create({},state.schema.text(s.replace(/^ +/,v=>'\u00a0'.repeat(v.length)))))
   dispatch(state.tr.replaceWith(state.selection.from,state.selection.to,blocks).scrollIntoView())}
 }else if(k==='compare'){
  modal('문서 비교','<div class="grid"><button type="button" id="base">마지막 저장본과 비교</button><button type="button" id="other">다른 파일과 비교</button></div>')
  $('base').onclick=()=>compare(current.saved)
  $('other').onclick=async()=>{try{const t=await run('compare');if(t!=null)compare(t)}catch(e){alert(e.message)}}
 }else if(k==='restore'){
  const list=await run('backups',current.id)
  if(!list.length)notify('이 문서에 보관된 이전 버전이 없습니다.')
  else{
   modal('이전 버전','<p>이전 버전은 별도 탭으로 열리며 원본이 유지됩니다.</p>'+list.map((n,i)=>'<p>'+new Date(parseInt(n)).toLocaleString('ko-KR')+'　<button type="button" data-copy="'+i+'">사본 열기</button> <button type="button" data-compare="'+i+'">비교</button></p>').join(''))
   for(const b of document.querySelectorAll('[data-copy],[data-compare]'))b.onclick=async()=>{
    const data=await run('previous',current.id,list[b.dataset.copy??b.dataset.compare])
    if(b.hasAttribute('data-copy')){$('popup').close();add({...await run('new'),...data,recovered:title(current)})}else compare(data.text)
   }
  }
 }else if(k==='ai')ai()
 else if(k==='updates')showUpdates()
 else if(k==='help')modal('사용 안내','<h3>문서 작성</h3><p>왼쪽 목차에서 제목을 누르면 해당 위치로 이동합니다. 표 안에서 오른쪽 버튼을 눌러 행·열을 편집하고 셀 모양을 변경하세요. Excel의 여러 셀을 복사해서 붙여 넣을 수도 있습니다.</p><h3>저장과 복구</h3><p>Markdown은 텍스트 형식입니다. 글자색, 표 너비, 그림 크기와 용지 설정을 보관하려면 .mdstudio를 사용하세요. 복잡한 문법은 분할 모드에서 확인하세요. 임시 저장은 원본을 덮어쓰지 않습니다.</p><h3>인쇄</h3><p>Ctrl+Enter로 쪽을 나눕니다. 문단이나 표가 큰 경우 화면과 인쇄 쪽 수가 다를 수 있습니다. 최종 배치는 인쇄 미리보기에서 확인하세요.</p><h3>단축키</h3>'+Object.entries({...keys,...prefs.shortcuts}).map(([a,b])=>'<p>'+esc(labels[a])+'　'+esc(b)+'</p>').join(''))
 else if(k==='about')modal('MD Studio 정보','<img width="210" alt="MD Studio" src="'+$('logo').getAttribute('src')+'"><p>MD Studio Desktop '+esc(__APP_VERSION__)+' · Windows<br>Markdown 문서 작성과 인쇄를 위한 로컬 편집기</p>')
 else return false
 return true
}
function ai(){
 stash()
 const src=editor.getSelectedText()||current.text
 modal('AI 작성 도우미','<p>이 PC에서 실행 중인 Ollama 모델이 필요합니다. 모델을 선택하고 생성을 누르면 아래 내용이 로컬 서비스로 전달됩니다.</p><div class="grid"><select id="model"><option value="">모델 확인 중…</option></select><select id="task"><option>핵심 내용 요약</option><option>맞춤법과 문장 교정</option><option>업무 문서 초안 작성</option></select></div><textarea id="src" rows="6"></textarea><p><button type="button" id="gen" disabled>생성</button> <small id="aiInfo"></small></p><textarea id="result" rows="6" placeholder="생성된 내용을 확인하고 새 문서로 여세요."></textarea>','새 문서로 열기',async()=>{
  if(!$('result').value.trim())return false
  add({...await run('new'),text:$('result').value,recovered:'AI 초안'})
 })
 $('src').value=src
 const model=$('model'),info=$('aiInfo'),gen=$('gen'),result=$('result')
 run('ai').then(names=>{
  if(!names.length)throw Error()
  model.innerHTML=choices(opts(names),names[0]);gen.disabled=false
 }).catch(()=>{model.innerHTML='<option>사용 가능한 모델 없음</option>';info.textContent='로컬 Ollama와 모델을 확인하세요.'})
 gen.onclick=async()=>{
  gen.disabled=true;info.textContent='작성 중…'
  try{result.value=await run('ai',model.value,'한국어로 다음 작업을 수행하세요. '+$('task').value+'\n\n'+$('src').value);info.textContent='완료'}
  catch{info.textContent='생성에 실패했습니다. 모델 상태를 확인하세요.'}
  finally{gen.disabled=false}
 }
}
window.addEventListener('dragover',e=>e.preventDefault())
window.addEventListener('drop',async e=>{
 e.preventDefault()
 if(busy||!$('preview').hidden||document.querySelector('dialog[open]'))return
 const files=Array.from(e.dataTransfer.files).filter(f=>/\.(md|markdown|mdstudio)$/i.test(f.name))
 if(files.length){
  e.stopPropagation()
  try{for(const f of await window.studio.drop(files))await command('open',f)}catch(err){error(err)}
 }else if(e.dataTransfer.files.length&&![...e.dataTransfer.files].every(f=>/^image\/(png|jpeg|gif|webp)$/i.test(f.type))){
  e.stopPropagation()
  notify('Markdown 문서와 PNG, JPEG, GIF, WebP 그림만 지원합니다.')
 }
},true)
async function checkDisk(){
 if(!current?.path||busy||!$('preview').hidden||document.querySelector('dialog[open]'))return
 const d=current
 try{
  if(await run('changed',d.id)&&d===current&&!busy){
   d.external=true;status()
   if(confirm('파일이 외부에서 변경되었거나 이동했습니다. 디스크의 내용으로 다시 열까요? 현재 수정 내용은 사라집니다.')){
    busy=true
    $('app').inert=true
    try{
     const data=await run('reload',d.id)
     Object.assign(d,data,{settings:docOptions(data.settings||prefs),meta:data.settings?.meta,saved:data.text,dirty:false,states:null,external:false,contentChanged:false,rich:false,draftTime:'',draftRev:null})
     activate(d,true)
     await run('clearDraft',d.id)
    }finally{busy=false;$('app').inert=false;editor.focus()}
   }
  }
 }catch(e){error(e)}
}
window.addEventListener('focus',checkDisk)
setInterval(()=>{if(document.hasFocus())checkDisk()},6000)
window.addEventListener('blur',()=>draftAll().catch(error))
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',theme)








