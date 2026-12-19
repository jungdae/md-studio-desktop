export const fonts=['맑은 고딕','바탕','굴림','돋움','나눔고딕','Arial','Georgia','Consolas']
export const templates={
 '빈 문서':'',
 '업무 메모':'# 새 업무 메모\n\n## 핵심 요약\n\n- 오늘 정리할 내용을 여기에 적습니다.\n- 체크박스와 표도 바로 확인할 수 있습니다.\n\n## 할 일\n\n- [ ] 초안 작성\n- [ ] 검토\n- [ ] 배포\n\n## 표 예시\n\n| 구분 | 내용 |\n| --- | --- |\n| 목적 | Markdown 문서 관리 |\n| 상태 | 작성 중 |',
 '회의록':'# 회의록\n\n- 일시 및 장소\n- 참석자\n\n## 논의 안건\n\n## 결정 사항\n\n## 후속 조치\n\n| 담당 | 할 일 | 기한 |\n|---|---|---|\n| | | |',
 '업무보고서':'# 업무보고서\n\n## 보고 요약\n\n## 주요 실적\n\n## 현안 및 대응\n\n## 다음 주 계획',
 '사업계획서':'# 사업계획서\n\n## 추진 배경\n\n## 사업 목표\n\n## 추진 일정\n\n## 예산\n\n## 기대 효과',
 '개발 가이드':'# 프로그램 개발 가이드\n\n## 개요\n\n## 시스템 구성\n\n## 개발 환경\n\n## 구현 방법\n\n## 테스트\n\n## 배포',
 '설치 매뉴얼':'# 시스템 설치 매뉴얼\n\n## 사전 준비\n\n- [ ] 요구 사양 확인\n- [ ] 데이터 백업\n\n## 설치 절차\n\n## 정상 동작 확인\n\n## 문제 해결',
 '작업 체크리스트':'# 작업 체크리스트\n\n## 작업 전\n\n- [ ] 일정 확인\n- [ ] 담당자 지정\n\n## 작업 후\n\n- [ ] 결과 확인\n- [ ] 공유'
}
export const docDefaults={startMode:'wysiwyg',font:fonts[0],size:11,spacing:165,paragraph:6,zoom:100,paper:'A4',landscape:false,margin:18,header:'',footer:'',pageNumbers:true,paperView:true,tableHeader:'#f2efe8',tableBorder:'#d4cfc7',tablePadding:4,headingSizes:[21,16,14,13,12,11],headingColors:Array(6).fill('#202d30')}
export const defaults={...docDefaults,theme:'light',start:'blank',templateName:'빈 문서',custom:{},folder:'',autosave:30,backups:10,shortcuts:{},side:'outline',remember:true,autoUpdates:false}
export function docOptions(s){
 const v={}
 for(const [k,d] of Object.entries(docDefaults)){
   const x=s?.[k]
   v[k]=Array.isArray(d)?Array.isArray(x)&&x.length===6?[...x]:[...d]:typeof x===typeof d?x:d
 }
 if(!fonts.includes(v.font))v.font=fonts[0]
 if(!['A4','A3','B5'].includes(v.paper))v.paper='A4'
 if(!['split','wysiwyg'].includes(v.startMode))v.startMode='wysiwyg'
 return v
}
export const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export const $=id=>document.getElementById(id)
export const run=window.studio.run
export function modal(title,html,ok='',onSubmit,extra=''){
 $('caption').textContent=title
 $('content').innerHTML=html
 $('content').scrollTop=0
 $('actions').innerHTML=extra+'<button type="button" id="cancel">'+(ok?'취소':'닫기')+'</button>'+(ok?'<button class="primary" id="accept">'+esc(ok)+'</button>':'')
 $('dismiss').onclick=$('cancel').onclick=()=>$('popup').close()
 $('panel').onsubmit=async e=>{
  e.preventDefault()
  if(!onSubmit)return
  try{if(await onSubmit()!==false)$('popup').close()}catch(err){alert(err.message)}
 }
 if(!$('popup').open)$('popup').showModal()
}
export const choices=(items,val)=>Object.entries(items).map(([k,v])=>'<option value="'+esc(k)+'" '+(String(val)===k?'selected':'')+'>'+esc(v)+'</option>').join('')
export const opts=values=>Object.fromEntries(values.map(v=>[v,v]))
export function editPreferences({prefs,doc,markdown,commands,keys,save,section='일반',local=false}){
 let draft=structuredClone(local?docOptions(doc):prefs)
 const sections=local?['편집','제목','표','용지']:['일반','편집','제목','표','용지','저장','양식','단축키']
 function form(){
 const row=(key,label,items)=>'<label>'+label+(typeof items==='object'&&!Array.isArray(items)?'<select data-field="'+key+'">'+choices(items,draft[key])+'</select>':'<input data-field="'+key+'" '+(Array.isArray(items)?'type="number" required min="'+items[0]+'" max="'+items[1]+'"':'type="'+(items||'text')+'"')+' value="'+esc(draft[key])+'" '+(draft[key]===true?'checked':'')+'>')+'</label>'
 const panes={
 '일반':()=>row('theme','화면 테마',{light:'밝게',dark:'어둡게',auto:'Windows 설정'})+row('start','시작 화면',{blank:'기본 양식',recent:'최근 문서',choose:'양식 선택'})+row('side','시작 사이드바',{outline:'목차',recent:'최근 문서',files:'파일',off:'닫기'})+row('remember','마지막 읽은 위치 기억','checkbox')+
  row('autoUpdates','시작 시 업데이트 확인','checkbox')+'<p class="full">앱을 시작할 때 공식 사이트에서 새 버전을 확인합니다. 최근 24시간 이내에 확인했다면 저장된 결과를 사용합니다. 문서 내용과 파일명은 보내지 않습니다.</p>',
 '편집':()=>row('startMode','편집 모드',{wysiwyg:'직접 편집',split:'분할'})+row('font','글꼴',opts(fonts))+row('size','본문 크기 (pt)',[8,24])+row('spacing','줄 간격 (%)',[110,250])+row('paragraph','문단 간격 (pt)',[0,36])+row('zoom','화면 확대 (%)',[60,180]),
 '제목':()=>draft.headingSizes.map((s,i)=>'<label>제목 '+(i+1)+' (pt)<input type="number" min="8" max="72" required data-heading="'+i+'" value="'+esc(s)+'"></label><label>색상<input type="color" data-color="'+i+'" value="'+esc(draft.headingColors[i])+'"></label>').join(''),
 '표':()=>row('tableHeader','머리글 배경','color')+row('tableBorder','테두리','color')+row('tablePadding','셀 여백 (pt)',[0,24]),
 '용지':()=>row('paper','용지 크기',opts(['A4','A3','B5']))+row('landscape','방향',{false:'세로',true:'가로'})+row('margin','사방 여백 (mm)',[6,55])+row('paperView','편집할 때 용지 표시','checkbox')+row('header','머리말')+row('footer','꼬리말')+row('pageNumbers','쪽 번호 표시','checkbox'),
 '저장':()=>row('autosave','임시 저장 간격 (초)',[5,600])+row('backups','보관할 이전 버전 수',[0,50])+'<p class="full">수정 중인 내용은 이 PC에 별도로 복구 저장됩니다. 원본은 저장 명령으로만 갱신합니다. 백업 개수를 0으로 설정하면 새 백업을 만들지 않습니다.</p><div class="full"><button type="button" id="folderSelect">기본 저장 폴더 선택</button> <button type="button" id="folderReset">초기화</button><p id="folderPath">'+esc(draft.folder||'내 문서')+'</p></div>',
 '양식':()=>'<label class="full">기본 양식<select id="templateName">'+choices(opts(Object.keys({...templates,...draft.custom})),draft.templateName)+'</select></label><div class="full"><textarea id="template" rows="9" placeholder="Markdown 시작 내용"></textarea><p><button type="button" id="capture">현재 문서 가져오기</button> <button type="button" id="remove">양식 삭제</button></p><div class="inline"><input id="customName" placeholder="새 양식 이름"><button type="button" id="addTemplate">등록 및 기본 지정</button></div></div>',
 '단축키':()=>'<p class="full">변경할 칸에서 Ctrl 또는 Alt와 함께 키를 누르세요. Backspace로 해제합니다.</p>'+Object.keys(keys).map(k=>'<label>'+esc(commands[k])+'<input readonly data-key="'+k+'" value="'+esc(draft.shortcuts[k]??keys[k])+'"></label>').join('')
 }
 const all=()=>({...templates,...draft.custom})
 function draw(){
  $('prefsFields').innerHTML=panes[section]()
  document.querySelectorAll('[data-section]').forEach(b=>b.classList.toggle('active',b.dataset.section===section))
  if(section==='저장'){
   $('folderSelect').onclick=async()=>{draft.folder=await run('pickDir')||draft.folder;draw()}
   $('folderReset').onclick=()=>{draft.folder='';draw()}
  }
  if(section==='양식'){
   const selected=$('templateName')
   $('template').value=all()[selected.value]||''
   $('customName').value=Object.hasOwn(draft.custom,selected.value)?selected.value:''
   $('remove').disabled=!Object.hasOwn(draft.custom,selected.value)
   selected.onchange=()=>{draft.templateName=selected.value;draw()}
   $('capture').onclick=()=>{$('template').value=markdown;$('customName').focus()}
   $('remove').onclick=()=>{if(confirm('이 양식을 삭제할까요?')){delete draft.custom[selected.value];draft.templateName='빈 문서';draw()}}
   $('addTemplate').onclick=()=>{const n=$('customName').value.trim();if(!n||n in templates)return alert('새 양식 이름을 입력하세요.');draft.custom[n]=$('template').value;draft.templateName=n;draw()}
  }
  document.querySelectorAll('[data-key]').forEach(input=>input.onkeydown=e=>{
    e.preventDefault()
    if(['Control','Shift','Alt'].includes(e.key)||!(e.ctrlKey||e.altKey||e.key==='Backspace'))return
    const combination=e.key==='Backspace'?'':hotkey(e)
    if(combination&&Object.entries({...keys,...draft.shortcuts}).some(([k,v])=>v===combination&&k!==input.dataset.key))return alert('이미 사용 중인 단축키입니다.')
    input.value=draft.shortcuts[input.dataset.key]=combination
  })
 }
 function collect(){
  if(!$('panel').reportValidity())return false
  if(section==='양식'&&$('template').value!==(all()[draft.templateName]||'')){
   const name=$('customName').value.trim()
   if(!name||name in templates){alert('수정한 양식의 이름을 입력해 주세요.');return false}
   draft.custom[name]=$('template').value;draft.templateName=name
  }
  document.querySelectorAll('[data-field]').forEach(el=>{
   const k=el.dataset.field
   draft[k]=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:k==='landscape'?el.value==='true':el.value
  })
  document.querySelectorAll('[data-heading]').forEach(el=>draft.headingSizes[el.dataset.heading]=el.valueAsNumber)
  document.querySelectorAll('[data-color]').forEach(el=>draft.headingColors[el.dataset.color]=el.value)
  return true
 }
 modal(local?'현재 문서 서식':'환경 설정','<div class="prefsLayout"><div>'+sections.map(s=>'<button type="button" data-section="'+s+'">'+s+'</button>').join('')+'</div><div><div id="prefsFields"></div><small>'+(local?'문서 서식을 보존하려면 MD Studio 형식으로 저장하세요.':'문서 양식과 서식은 새 문서부터, 테마와 저장 설정은 즉시 적용됩니다.')+'</small></div></div>',local?'적용':'설정 저장',async()=>{if(!collect())return false;await save(draft)},'<button type="button" id="reset">기본값 복원</button>')
 $('reset').onclick=()=>{draft=structuredClone(local?docDefaults:{...defaults,custom:draft.custom});draw()}
 document.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>{if(collect()){section=b.dataset.section;draw()}})
 draw()
 }
 form()
}
export const hotkey=e=>[e.ctrlKey?'Ctrl':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',e.code.startsWith('Key')?e.code.slice(3):e.key].filter(Boolean).join('+')

