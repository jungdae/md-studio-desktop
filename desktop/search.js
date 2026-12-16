// A fresh, cancellable worker confines costly user-supplied expressions.
// Keep it self-contained so packaged builds need no separate worker path.
function matchWorker(){
  self.onmessage=({data:{runs,query,sensitive,regex}})=>{
    try{
      const source=regex?query:query.replace(/[.*+?^$()|[\]\\]/g,'\\$&')
      const pattern=new RegExp(source,sensitive?'gu':'giu')
      const results=[]
      let chars=0,empty=false
      for(const {from,text} of runs){
        for(const found of text.matchAll(pattern)){
          if(!found[0]){empty=true;continue}
          chars+=found.reduce((sum,s)=>sum+(s?.length||0),0)
          if(results.length===10000||chars>4000000){
            self.postMessage({error:'검색 범위를 좁혀 주세요.'})
            return
          }
          results.push({
            from:from+found.index,to:from+found.index+found[0].length,
            match:Array.from(found),groups:found.groups
          })
        }
      }
      self.postMessage({results,empty})
    }catch{self.postMessage({error:'정규식을 확인해 주세요.'})}
  }
}

// Only contiguous text is searchable. Images, paragraphs and table cells
// separate runs, so a replacement cannot accidentally delete a document node.
function textRuns(doc){
  const runs=[]
  doc.descendants((node,pos)=>{
    if(!node.isText)return
    const last=runs.at(-1)
    if(last&&last.from+last.text.length===pos)last.text+=node.text
    else runs.push({from:pos,text:node.text})
  })
  return runs
}

function substitute(input,hit){
  return input.replace(/\$(\$|&|[1-9]\d?|<[^>]+>)/g,(key,group)=>{
    if(group==='$')return '$'
    if(group==='&')return hit.match[0]
    if(group.startsWith('<'))return hit.groups?hit.groups[group.slice(1,-1)]??'':key
    return Number(group)<hit.match.length?hit.match[Number(group)]??'':key
  })
}

function span(view,from,to){
  const a=view.domAtPos(from,1), b=view.domAtPos(to,-1)
  const range=new Range()
  range.setStart(a.node,a.offset)
  range.setEnd(b.node,b.offset)
  return range
}

function reveal(range,container){
  const rect=range.getBoundingClientRect()
  let parent=range.startContainer.parentElement
  while(parent&&container.contains(parent)){
    if(parent.scrollHeight>parent.clientHeight&&/auto|scroll/.test(getComputedStyle(parent).overflowY)){
      const box=parent.getBoundingClientRect()
      if(rect.top<box.top+110||rect.bottom>box.bottom-30)
        parent.scrollTop+=rect.top-box.top-parent.clientHeight*.45
      if(rect.left<box.left||rect.right>box.right)
        parent.scrollLeft+=rect.left-box.left-parent.clientWidth*.5
      return
    }
    parent=parent.parentElement
  }
}

export function setupSearch(editor,{notify=()=>{}}={}){
  const $=id=>document.getElementById(id)
  const box=$('find'), query=$('query'), value=$('with'), output=$('matches')
  const sensitive=$('case'), regex=$('regex')
  const toggle=document.createElement('button')
  toggle.type='button'
  value.parentElement.id='replaceRow'
  toggle.setAttribute('aria-controls','replaceRow')
  box.firstElementChild.prepend(toggle)
  output.setAttribute('aria-live','polite')
  const style=document.createElement('style')
  style.textContent='::highlight(mds-result){color:#241d10;background-color:#ffe487}::highlight(mds-current){color:#241d10;background-color:#ffac51}#find [hidden]{display:none!important}'
  document.head.append(style)
  const script=URL.createObjectURL(new Blob(['('+matchWorker.toString()+')()'],{type:'text/javascript'}))
  const currentView=()=>editor.isMarkdownMode()?editor.mdEditor.view:editor.wwEditor.view
  let hits=[],index=0,view,doc,worker,deadline,timer,token=0
  function disable(flag){
    for(const id of ['up','down','one','all'])$(id).disabled=flag
  }
  function clear(){
    token++
    clearTimeout(deadline)
    clearTimeout(timer)
    worker?.terminate()
    worker=null
    hits=[]
    CSS.highlights.delete('mds-current')
    CSS.highlights.delete('mds-result')
    output.textContent=''
    disable(true)
  }
  function current(){return doc===view?.state.doc&&view===currentView()}
  function show(scroll=true){
    if(!hits.length)return
    const active=new Highlight(hits[index].range)
    active.priority=2
    CSS.highlights.set('mds-current',active)
    output.textContent=(index+1)+' / '+hits.length
    if(scroll)reveal(hits[index].range,$('editor'))
  }
  function queue({after=0,scroll=true,immediate=false}={}){
    clear()
    if(box.hidden||!query.value)return
    const id=token
    output.textContent='검색 중…'
    timer=setTimeout(()=>{
      if(id!==token)return
      view=currentView()
      doc=view.state.doc
      worker=new Worker(script)
      function fail(message){
        if(id!==token)return
        clear()
        output.textContent=message
      }
      deadline=setTimeout(()=>fail('검색 시간 초과'),1600)
      worker.onerror=()=>fail('검색에 실패했습니다.')
      worker.onmessage=({data})=>{
        if(id!==token)return
        if(data.error)return fail(data.error)
        clearTimeout(deadline)
        worker.terminate()
        worker=null
        if(!current())return queue()
        hits=data.results
        if(!hits.length){
          output.textContent=data.empty?'빈 일치 제외':'0 / 0'
          return
        }
        try{
          const all=new Highlight()
          for(const hit of hits){
            hit.range=span(view,hit.from,hit.to)
            all.add(hit.range)
          }
          CSS.highlights.set('mds-result',all)
          index=Math.max(0,hits.findIndex(hit=>hit.from>=after))
          disable(false)
          show(scroll)
        }catch{fail('현재 위치를 표시할 수 없습니다.')}
      }
      worker.postMessage({runs:textRuns(doc),query:query.value,sensitive:sensitive.checked,regex:regex.checked})
    },immediate?0:130)
  }
  function move(step){
    if(!hits.length)return
    if(!current())return queue()
    index=(index+step+hits.length)%hits.length
    show()
  }
  function replace(all){
    if(!hits.length)return
    if(!current())return queue()
    const chosen=all?hits:[hits[index]]
    if(chosen.length>2000)return notify('한 번에 2,000개까지 바꿀 수 있습니다. 검색 범위를 좁혀 주세요.')
    const tr=view.state.tr
    let length=0,count=0
    try{
      for(let i=chosen.length-1;i>=0;i--){
        const hit=chosen[i]
        const content=regex.checked?substitute(value.value,hit):value.value
        length+=content.length
        if(length>4000000)return notify('바꿀 내용이 너무 깁니다.')
        const range=doc.slice(hit.from,hit.to)
        if(range.content.childCount!==1||!range.content.firstChild.isText||
          range.content.firstChild.text!==hit.match[0]){
          return notify('서식이 섞인 검색 결과가 있습니다. 분할 모드에서 원본을 확인해 주세요.')
        }
        if(content!==hit.match[0]){
          tr.insertText(content,hit.from,hit.to)
          count++
        }
      }
      const after=all?0:chosen[0].from+length
      if(tr.docChanged)view.dispatch(tr)
      if(all)notify(count.toLocaleString('ko-KR')+'개 항목을 바꿨습니다.')
      queue({after,immediate:true})
    }catch{
      notify('바꿀 수 없는 구간이 있습니다. 선택한 범위를 확인해 주세요.')
      queue()
    }
  }
  function expand(replacing){
    value.parentElement.hidden=!replacing
    toggle.setAttribute('aria-expanded',String(replacing))
    toggle.title=replacing?'바꾸기 접기':'바꾸기 펼치기'
    toggle.setAttribute('aria-label',toggle.title)
    toggle.textContent=replacing?'⌄':'›'
  }
  function open(replacing=false){
    const active=currentView()
    const {from,to}=active.state.selection
    if(!box.contains(document.activeElement)&&to>from&&to-from<512){
      const selected=active.state.doc.textBetween(from,to,'\n')
      if(selected&&!selected.includes('\n'))query.value=selected
    }
    box.hidden=false
    expand(replacing)
    query.focus()
    query.select()
    queue({immediate:true})
  }
  function close(){
    if(box.hidden)return
    clear()
    box.hidden=true
    editor.focus()
  }
  function refresh(){
    if(!box.hidden)queue({after:hits[index]?.from||0,scroll:false})
  }
  toggle.onclick=()=>expand(value.parentElement.hidden)
  $('up').onclick=()=>move(-1)
  $('down').onclick=()=>move(1)
  $('one').onclick=()=>replace(false)
  $('all').onclick=()=>replace(true)
  $('hideFind').onclick=close
  query.oninput=()=>queue()
  regex.onchange=sensitive.onchange=()=>queue()
  box.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
    if(e.target!==query&&e.target!==value)return
    if(e.key==='Enter'){
      e.preventDefault()
      if(e.target===value)replace(false)
      else move(e.shiftKey?-1:1)
    }
  })
  return {open,close,refresh}
}
