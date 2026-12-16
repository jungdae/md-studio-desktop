const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))

module.exports=async function toolbar({wc,root,api}){
 const js=s=>wc.executeJavaScript(s)
 async function until(expression){
  for(let i=0;i<350;i++){
   if(await js(expression))return
   await sleep(40)
  }
  throw Error(expression)
 }
 const click=async selector=>{
  await js('document.querySelector('+JSON.stringify(selector)+').click()')
  await sleep(55)
 }
 await until('document.body.dataset.ready')
 const results=[], original='한글 문장'
 const cases={
  ul:/^[-*+] 한글 문장/, ol:/^1[.)] 한글 문장/, task:/^[-*+] \[ \] 한글 문장/, quote:/^> ?한글 문장/,
  bold:/\*\*한글 문장\*\*/,italic:/[*_]한글 문장[*_]/,strike:/~~한글 문장~~/,code:/\x60한글 문장\x60/
 }
 const src='.toastui-editor-md-container .ProseMirror'
 const rich='.toastui-editor-ww-container .ProseMirror'
 async function open(file){
   await click('#sections [data-cmd=recent]')
   await until('document.querySelector("#tree .fileRow")?.title==='+JSON.stringify(file))
   await click('#tree .fileRow')
   await until('document.title.includes('+JSON.stringify(path.basename(file))+')')
 }
 for(const mode of ['wysiwyg','split']){
  for(const [key,pattern] of Object.entries(cases)){
   const file=path.join(root,mode+'-'+key+'.md')
   fs.writeFileSync(file,original)
   await api.drop([file])
   const d=await api.open(file)
   api.release(d.id,0)
   await open(file)
   if(mode==='split')await click('[data-mode=split]')
   const selector=mode==='split'?src:rich
   await js('('+function(sel,select){
     const view=document.querySelector(sel)
     view.focus()
     const text=document.createTreeWalker(view,NodeFilter.SHOW_TEXT).nextNode()
     window.getSelection().setBaseAndExtent(text,0,text,select?text.length:0)
   }.toString()+')('+JSON.stringify(selector)+','+JSON.stringify(['bold','italic','strike','code'].includes(key))+')')
   await sleep(65)
   await click('#bar [data-cmd='+key+']')
   const notice=await js('document.querySelector("#notice").innerText')
   await click('[data-cmd=save]')
   const text=fs.readFileSync(file,'utf8')
   if(!pattern.test(text))results.push([mode,key,text,notice])
   else if(['ul','ol','task','quote'].includes(key)){
     await click('.tab.active .closeTab')
     await open(file)
     const tag={ul:'ul',ol:'ol',task:'li.task-list-item',quote:'blockquote'}[key]
     if(!await js('!!document.querySelector('+JSON.stringify(rich+' '+tag)+')'))results.push([mode,key,'reopen',text])
   }
  }
 }
 console.log('Toolbar failures:',JSON.stringify(results))
 assert.deepEqual(results,[])
 const checkFile=path.join(root,'서식 테스트.md')
 const plain='시작 문장\n\n두 번째 문단\n\n마지막 문장'
 fs.writeFileSync(checkFile,plain)
 await api.drop([checkFile])
 const temp=await api.open(checkFile)
 api.release(temp.id,0)
 await open(checkFile)
 const select=async()=>{
  await js('('+function(sel){
   const pane=document.querySelector(sel)
   pane.focus()
   const text=[...pane.querySelectorAll('p')].find(p=>p.textContent==='두 번째 문단').firstChild
   window.getSelection().setBaseAndExtent(text,0,text,text.length)
  }.toString()+')('+JSON.stringify(rich)+')')
  await sleep(100)
 }
 await select()
 await click('#bar [data-cmd=underline]')
 const under='document.querySelector(".toastui-editor-ww-container .mds-run-0")'
 await until(under)
 await click('#bar [data-cmd=undo]')
 await until('!'+under)
 await click('#bar [data-cmd=redo]')
 await until(under)
 await click('#bar [data-cmd=undo]')
 await select()
 await click('[data-mode=split]')
 await sleep(320)
 assert.equal(await js('window.getSelection().toString()'),'두 번째 문단')
 await click('[data-mode=wysiwyg]')
 await sleep(320)
 assert.equal(await js('window.getSelection().toString()'),'두 번째 문단')
 await click('#bar [data-cmd=link]')
 await js("document.querySelector('#url').value='https://example.com';document.querySelector('#label').value='테스트 링크'")
 await click('#accept')
 await until("document.querySelector('.toastui-editor-ww-container a')?.textContent==='테스트 링크'")
 const doc=await api.open(checkFile)
 api.clearRecent()
 api.release(doc.id,15)
 assert.equal(api.recent().length,0)
 console.log('Formatting undo/redo, selection, links and cleared recents passed.')
}


