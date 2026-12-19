const {app,BrowserWindow,ipcMain,Menu,dialog,protocol,shell}=require('electron')
const {createUpdateChecker,VERSIONS_URL}=require('./updates')
const {validName,assertPath,readBounded,readDocument,checkMarkdown,unsafeLink,textLimit,archiveLimit}=require('./guard')
const home='mdstudio://app/index.html'
protocol.registerSchemesAsPrivileged([{scheme:'mdstudio',privileges:{standard:true,secure:true,supportFetchAPI:true}}])
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {encode,decode,validSettings}=require('./formats')
const test=!app.isPackaged&&process.argv.includes('--studio-test')
if(test)app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'studio-')))
const root=app.getPath('userData')
const id=()=>crypto.randomUUID(), hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const docs=new Map(), allowed=new Set()
const markdown={name:'Markdown',extensions:['md','markdown']},studio={name:'MD Studio',extensions:['mdstudio']}
const valid=f=>validName(f)
const isProject=f=>/\.mdstudio$/i.test(f)
const profile=path.join(root,'preferences.json'), historyFile=path.join(root,'recent.json')
const dir=name=>{const p=path.join(root,name);fs.mkdirSync(p,{recursive:true});return p}
const drafts=dir('Recovery'),versions=dir('Versions')
const draftPath=k=>path.join(drafts,k+'.json')
const draftList=()=>fs.readdirSync(drafts).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>n.slice(0,-5))
function json(p,def={}){
 try{
  if(fs.lstatSync(p).isSymbolicLink())return def
  return JSON.parse(readBounded(p,2*archiveLimit).toString('utf8'))
 }catch{return def}
}
function draftInfo(k){
 const p=draftPath(k),data=json(p,null)
 if(typeof data?.text!=='string')return []
 const stat=fs.statSync(p,{throwIfNoEntry:false})
 return stat?[{id:k,name:valid(data.path)?path.basename(data.path):'새 문서',time:stat.mtimeMs}]:[]
}
function write(p,data){
 const tmp=path.join(path.dirname(p),'.'+id()+'.tmp')
 try{fs.writeFileSync(tmp,data,{flag:'wx',flush:true});fs.renameSync(tmp,p)}
 finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
let prefs={backups:10,...json(profile,json(path.join(root,'new-document.json')))},recent=json(historyFile,[])
recent=Array.isArray(recent)?recent.filter(r=>valid(r?.path)).slice(0,20):[]
if(!validName(prefs.folder,'folder'))prefs.folder=''
if(!prefs.shortcuts||typeof prefs.shortcuts!=='object')prefs.shortcuts={}
prefs.custom=Object.fromEntries(Object.entries(prefs.custom||{}).filter(([,value])=>{
 try{checkMarkdown(value);return true}catch{return false}
}))
let win,exiting=false,pdf,printSettings,closing=false
const send=(key,data)=>win.webContents.send('action',key,data)
const fileKey=f=>path.resolve(f).toLowerCase()
const byFile=f=>[...docs.values()].find(d=>d.path&&fileKey(d.path)===fileKey(f))
function record(file,scroll){
 if(!file)return
 const old=recent.find(i=>i.path===file)
 recent=[{path:file,scroll:scroll??old?.scroll??0},...recent.filter(i=>i!==old)].slice(0,20)
 write(historyFile,JSON.stringify(recent))
}
function registry(k){const d=docs.get(k);if(!d)throw Error('문서가 닫혔습니다.');return d}
function blank(){
 const d={id:id(),path:'',hash:'',eol:'\n'}
 docs.set(d.id,d)
 return {...d,text:''}
}
async function parse(file,bytes){
 if(isProject(file)){
  const data=await decode(bytes)
  checkMarkdown(data.text)
  return data
 }
 if(bytes.length>64&&bytes[0]===77&&bytes[1]===90){
  const pe=bytes.readUInt32LE(60)
  if(pe<=bytes.length-4&&bytes.readUInt32LE(pe)===0x4550)throw Error('실행 프로그램은 열 수 없습니다.')
 }
 const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
 checkMarkdown(raw)
 return {text:raw.replace(/^\uFEFF/,''),bom:raw.startsWith('\uFEFF'),eol:raw.includes('\r\n')?'\r\n':'\n'}
}
async function open(file,refresh=false){
 if(!valid(file))throw Error('Markdown 또는 MD Studio 문서를 선택하세요.')
 const existing=byFile(file)
 if(existing&&!refresh)return {id:existing.id,existing:true}
 const bytes=readDocument(file),data=await parse(file,bytes)
 const d={id:existing?.id||id(),path:file,hash:hash(bytes),bom:data.bom,eol:data.eol||'\n',mtime:fs.statSync(file).mtimeMs}
 record(file)
 docs.set(d.id,d)
 return {...d,text:data.text,settings:data.settings,scroll:recent[0].scroll}
}
const versionFolder=f=>path.join(versions,hash(fileKey(f)))
function copies(f){
 if(!f||!fs.existsSync(versionFolder(f)))return []
 return fs.readdirSync(versionFolder(f)).filter(s=>/^\d+\.bak$/.test(s)).sort().reverse()
}
function backup(file){
 if(!fs.existsSync(file)||!prefs.backups)return
 const folder=versionFolder(file)
 fs.mkdirSync(folder,{recursive:true})
 fs.copyFileSync(file,path.join(folder,Date.now()+'.bak'))
 for(const n of copies(file).slice(Math.max(1,Number(prefs.backups)||10)))fs.unlinkSync(path.join(folder,n))
}
function savePath(current,ext,as){
 if(!as&&current)return current
 const filters=ext==='md'?[markdown,studio]:ext==='mdstudio'?[studio,markdown]:[{name:ext.toUpperCase(),extensions:[ext]}]
 const base=(current||path.join(prefs.folder||app.getPath('documents'),'새 문서')).replace(/\.(md|markdown|mdstudio)$/i,'')
 return dialog.showSaveDialogSync(win,{defaultPath:base+'.'+ext,filters})
}
function clearDraft(k){const p=draftPath(k);if(fs.existsSync(p))fs.unlinkSync(p)}
async function save(k,payload,as,target){
 checkMarkdown(payload.text)
 if(as&&!['md','mdstudio'].includes(as))throw Error('올바른 문서 형식을 선택하세요.')
 const d=registry(k),ext=as|| (isProject(d.path)?'mdstudio':'md')
 let file=target||savePath(d.path,ext,!!as)
 if(!file)return
 if(!valid(file))throw Error('.md 또는 .mdstudio 확장자를 사용하세요.')
 if(!isProject(file)&&payload.rich){
  const choice=dialog.showMessageBoxSync(win,{type:'question',message:'표 너비, 글자 서식과 용지 설정을 함께 보관할까요?',detail:'일반 Markdown에는 고급 서식이 포함되지 않습니다.',buttons:['MD Studio로 저장','Markdown만 저장','취소'],cancelId:2})
  if(choice===2)return
  if(!choice){
   file=savePath(file,'mdstudio',true)
   if(!file)return
   if(!isProject(file))throw Error('.mdstudio 파일 이름을 사용하세요.')
  }
 }
 assertPath(file)
 const other=byFile(file)
 if(other&&other!==d)throw Error('이미 다른 탭에 열려 있는 파일입니다.')
 const bytes=isProject(file)?await encode('mdstudio',payload.text,payload.settings):
  Buffer.from((d.bom?'\uFEFF':'')+payload.text.replace(/\r?\n/g,d.eol))
 if(bytes.byteLength>(isProject(file)?archiveLimit:textLimit))throw Error('저장 가능한 문서 크기를 초과했습니다. 문서를 나눠 주세요.')
 if(other===d&&fs.existsSync(file)&&hash(readDocument(file))!==d.hash){
  if(dialog.showMessageBoxSync(win,{message:'외부에서 수정된 파일입니다. 덮어쓸까요?',buttons:['취소','덮어쓰기'],cancelId:0})!==1)return
 }
 backup(file);write(file,bytes)
 Object.assign(d,{path:file,hash:hash(bytes),mtime:fs.statSync(file).mtimeMs})
 record(file,payload.scroll);clearDraft(k)
 return {path:file,hash:d.hash}
}
function filesIn(folder){
 if(!allowed.has(folder))throw Error('폴더를 다시 선택해 주세요.')
 assertPath(folder,'folder')
 const entries=[]
 for(const e of fs.readdirSync(folder,{withFileTypes:true})){
  const f=path.join(folder,e.name)
  if(e.name.startsWith('.')||e.isSymbolicLink()||!(e.isDirectory()||e.isFile()&&valid(f)))continue
  allowed.add(f);entries.push({path:f,dir:e.isDirectory()})
 }
 return entries.sort((a,b)=>Number(b.dir)-Number(a.dir)||a.path.localeCompare(b.path,'ko',{numeric:true}))
}
function pickDir(){
 const folder=dialog.showOpenDialogSync(win,{properties:['openDirectory']})?.[0]
 if(folder)assertPath(folder,'folder')
 return folder
}
function changed(k){
 const d=registry(k)
 if(!d.path)return false
 try{
  const mt=fs.statSync(d.path).mtimeMs
  if(d.mtime===mt)return false
  d.mtime=mt
  return hash(readDocument(d.path))!==d.hash
 }catch{if(d.mtime===-1)return false;d.mtime=-1;return true}
}
async function localAI(model,prompt){
 const url='http://127.0.0.1:11434/api/'
 const params={signal:AbortSignal.timeout(120000),redirect:'error'}
 if(model)Object.assign(params,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,prompt,stream:false})})
 const res=await fetch(url+(model?'generate':'tags'),params)
 if(!res.ok)throw Error('로컬 모델을 실행할 수 없습니다.')
 const data=await res.json()
 return model?data.response:data.models.map(m=>m.name).filter(n=>!n.includes('cloud'))
}
const updateCache=path.join(root,'update-check.json')
const checkUpdates=createUpdateChecker({
 version:require('./package.json').version,
 readCache:()=>json(updateCache,null),
 writeCache:entry=>write(updateCache,JSON.stringify(entry)),
 ...(test?{fetchImpl:async()=>Response.json({version:'99.0.0',title:'테스트 변경 사항'})}:{})
})
const api={
 checkUpdates:automatic=>automatic===true&&prefs.autoUpdates!==true?null:checkUpdates(automatic===true),
 openVersions:()=>test?VERSIONS_URL:shell.openExternal(VERSIONS_URL),
 init:()=>({prefs,recent,start:process.argv.find(valid),drafts:draftList().flatMap(draftInfo)}),
 checkLink:url=>typeof url==='string'&&/^https?:\/\//i.test(url)&&!unsafeLink(url),
 prefs:v=>{
  if(v.folder)assertPath(v.folder,'folder')
  for(const template of Object.values(v.custom||{}))checkMarkdown(template)
  write(profile,JSON.stringify(v));prefs=v
 },
 recent:()=>recent, clearRecent:()=>{write(historyFile,'[]');recent=[]},
 new:blank, open:async f=>{
  if(f&&!allowed.has(f)&&!recent.some(r=>r.path===f)&&!process.argv.includes(f))throw Error('파일을 다시 선택해 주세요.')
  f=f||dialog.showOpenDialogSync(win,{filters:[{name:'문서',extensions:['md','markdown','mdstudio']}],properties:['openFile']})?.[0]
  return f?open(f):null
 },
 drop:async paths=>{
  if(paths.length>24)throw Error('한 번에 문서 24개까지 열 수 있습니다.')
  const files=paths.filter(valid)
  if(files.length!==paths.length)throw Error('Markdown 또는 MD Studio 문서만 열 수 있습니다.')
  files.forEach(f=>allowed.add(f));return files
 },
 pickDir,folder:()=>{const p=pickDir();if(p)allowed.add(p);return p},list:filesIn,
 reload:k=>open(registry(k).path,true), changed,
 save:(k,payload,as)=>save(k,payload,as),
 confirm:(name)=>dialog.showMessageBoxSync(win,{message:name+' 문서의 변경 사항을 저장할까요?',buttons:['저장','저장 안 함','취소'],cancelId:2}),
 release:(k,scroll)=>{
  const d=registry(k),item=recent.find(r=>r.path===d.path)
  if(item&&prefs.remember!==false&&Number.isFinite(scroll)){
   item.scroll=scroll
   write(historyFile,JSON.stringify(recent))
  }
  clearDraft(k);docs.delete(k)
 },
 clearDraft:k=>clearDraft(registry(k).id),
 draft:(k,value)=>{
   const d=registry(k)
   if(typeof value?.text!=='string')throw Error('임시 저장할 본문이 없습니다.')
   const jsonText=JSON.stringify({...value,path:d.path,hash:d.hash})
   // Keep the previous copy if a new one would exceed the recovery reader's limit.
   if(Buffer.byteLength(jsonText)>2*archiveLimit)throw Error('임시 저장 용량을 초과했습니다. 문서를 나누어 주세요.')
   let warning=''
   try{checkMarkdown(value.text)}catch(e){warning=e.message}
   write(draftPath(k),jsonText)
   return warning
 },
 recover:(k,corrected)=>{
   if(!draftList().includes(k))throw Error('복구 파일을 찾지 못했습니다.')
   const data=json(draftPath(k),null)
   if(typeof data?.text!=='string')throw Error('임시 문서를 읽을 수 없습니다.')
   const recovered=valid(data.path)?path.basename(data.path):'새 문서'
   const settings=validSettings(data.settings)?data.settings:undefined
   if(corrected!==undefined){
     checkMarkdown(corrected)
     // Use a new document ID so saving or closing this copy cannot delete the original draft.
     return {...blank(),text:corrected,recovered,settings:settings&&{...settings,meta:undefined}}
   }
   try{checkMarkdown(data.text)}catch(e){
     return {plainText:data.text,warning:e.message}
   }
   const d={id:k,path:'',hash:'',eol:'\n'}
   docs.set(k,d)
   return {...d,text:data.text,settings,recovered}
 },
 discard:k=>{if(draftList().includes(k)&&!docs.has(k))clearDraft(k)},
 backups:k=>copies(registry(k).path),
 previous:async(k,key)=>{
  const file=registry(k).path
  if(!copies(file).includes(key))throw Error('백업을 찾을 수 없습니다.')
  return parse(file,readBounded(path.join(versionFolder(file),key),archiveLimit))
 },
 compare:async()=>{
  const f=dialog.showOpenDialogSync(win,{filters:[markdown,studio],properties:['openFile']})?.[0]
  if(f)return (await parse(f,readDocument(f))).text
 },
 export:async(k,ext,payload)=>{
  if(!['hwpx','docx'].includes(ext))return
  checkMarkdown(payload.text)
  const file=savePath(registry(k).path,ext,true)
  if(!file)return
  if(!file.toLowerCase().endsWith('.'+ext))throw Error('.'+ext+' 확장자를 사용하세요.')
  assertPath(file,ext)
  write(file,await encode(ext,payload.text,payload.settings))
  return file
 },
 prepare:async(opts)=>{
  printSettings={pageSize:opts.paper==='B5'?{width:176000,height:250000}:opts.paper,landscape:opts.landscape}
  pdf=await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false})
  return pdf
 },
 pdf:k=>{
  const file=savePath(registry(k).path,'pdf',true)
  if(!file)return
  if(!/\.pdf$/i.test(file))throw Error('.pdf 확장자를 사용하세요.')
  assertPath(file,'pdf')
  write(file,pdf);return file
 },
 print:()=>new Promise((resolve,reject)=>win.webContents.print({...printSettings,silent:false,printBackground:true},(ok,reason)=>{
  if(ok||/cancel/i.test(reason))resolve();else reject(Error(reason||'프린터를 확인해 주세요.'))
 })),
 end:()=>{pdf=null},
 fullscreen:()=>win.setFullScreen(!win.isFullScreen()),
 ai:localAI, quit:()=>{exiting=true;win.close()},cancelQuit:()=>{closing=false}
}
app.whenReady().then(()=>{
 const resources=new Map([
   ['index.html','text/html; charset=utf-8'],['bundle.js','text/javascript'],
   ['pdf.min.mjs','text/javascript'],['pdf.worker.min.mjs','text/javascript'],
   ['style.css','text/css'],['bundle.css','text/css'],['ui.css','text/css'],
   ['brand/logo-primary.svg','image/svg+xml'],['brand/logo-reverse.svg','image/svg+xml']
 ])
 protocol.handle('mdstudio',request=>{
   const key=request.url.slice('mdstudio://app/'.length)
   if(request.method!=='GET'||!request.url.startsWith('mdstudio://app/')||!resources.has(key))return new Response(null,{status:403})
   return new Response(fs.readFileSync(path.join(__dirname,key)),{headers:{'Content-Type':resources.get(key),'X-Content-Type-Options':'nosniff'}})
 })
 win=new BrowserWindow({width:1380,height:930,minWidth:820,minHeight:580,show:!test,backgroundColor:'#ffffff',icon:path.join(__dirname,'icon.ico'),
  webPreferences:{preload:path.join(__dirname,'preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,devTools:!app.isPackaged,backgroundThrottling:!test}})
 Menu.setApplicationMenu(null)
 const wc=win.webContents
 wc.setWindowOpenHandler(()=>({action:'deny'}))
 wc.on('will-navigate',e=>e.preventDefault())
 wc.on('will-frame-navigate',e=>e.preventDefault())
 wc.on('will-attach-webview',e=>e.preventDefault())
 wc.session.on('will-download',e=>e.preventDefault())
 wc.session.setPermissionCheckHandler(()=>false)
 wc.session.setPermissionRequestHandler((_,__,cb)=>cb(false))
 win.on('close',e=>{if(!exiting){e.preventDefault();if(!closing){closing=true;send('quit')}}})
 ipcMain.handle('studio',(event,key,...args)=>{
  if(event.sender!==wc||event.senderFrame!==wc.mainFrame||event.senderFrame.url!==home)throw Error('편집기에서만 실행할 수 있습니다.')
  if(!Object.hasOwn(api,key))throw Error('알 수 없는 작업')
  return api[key](...args)
 })
 if(test){
  wc.on('console-message',event=>console.log(event.message))
  setTimeout(()=>app.exit(2),90000)
  wc.once('did-finish-load',async()=>{
   try{
    await require(process.argv.includes('--toolbar-test')?'./toolbar.test':'./smoke')({wc,root,api,open,save,docs,win})
    console.log('PASS');app.exit(0)
   }catch(e){console.error(e);app.exit(1)}
  })
 }
 win.loadURL(home)
})






