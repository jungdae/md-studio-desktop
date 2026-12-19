import {createElement,FilePlus2,FolderOpen,Save,Printer,Undo2,Redo2,Bold,Italic,Underline,Strikethrough,AlignLeft,AlignCenter,AlignRight,List,ListOrdered,ListChecks,Table2,Image,Link,CodeXml,Search,PanelLeft,Settings,Plus,Minus,FileText,Folder,History,ListTree,ChevronDown,ChevronRight,Maximize,BookOpen,SunMoon,PaintBucket,Palette,Ellipsis,X,Check,Quote,FileDown,BookOpenText} from 'lucide'
import {$,esc,choices,opts,fonts,hotkey} from './preferences'
const icons={new:FilePlus2,open:FolderOpen,save:Save,print:Printer,undo:Undo2,redo:Redo2,bold:Bold,italic:Italic,underline:Underline,strike:Strikethrough,alignLeft:AlignLeft,alignCenter:AlignCenter,alignRight:AlignRight,ul:List,ol:ListOrdered,task:ListChecks,table:Table2,imageFile:Image,link:Link,code:CodeXml,find:Search,side:PanelLeft,settings:Settings,plus:Plus,minus:Minus,doc:FileText,files:Folder,recent:History,outline:ListTree,down:ChevronDown,right:ChevronRight,focus:Maximize,paper:BookOpen,dark:SunMoon,tableStyle:PaintBucket,font:Palette,more:Ellipsis,close:X,check:Check,quote:Quote,export:FileDown,updates:FileDown,help:BookOpenText}
export const icon=(key,size=17)=>icons[key]?createElement(icons[key],{width:size,height:size,'stroke-width':1.8,'aria-hidden':true}).outerHTML:''
export const labels={new:'새 문서',choose:'양식으로 새 문서',open:'열기',folder:'폴더 열기',recent:'최근 문서',save:'저장',as:'다른 이름으로 저장',project:'MD Studio로 저장',md:'Markdown으로 저장',print:'인쇄 미리보기',pdf:'PDF로 저장',docx:'Word 문서로 내보내기',hwpx:'한글 문서로 내보내기',close:'탭 닫기',undo:'실행 취소',redo:'다시 실행',find:'찾기',replace:'찾기 및 바꾸기',compare:'문서 비교',restore:'이전 버전 보기',side:'사이드바',outline:'문서 목차',files:'파일 탐색기',paper:'용지 보기',focus:'집중 모드',fullscreen:'전체 화면',dark:'밝게 / 어둡게',split:'분할',wysiwyg:'직접 편집',table:'표 삽입',imageFile:'그림 삽입',imageSize:'그림 크기',link:'링크',break:'쪽 나누기',toc:'목차 삽입',mermaid:'Mermaid 구성도',math:'수식',code:'인라인 코드',codeBlock:'코드 블록',highlight:'구성도·수식·코드 미리보기',font:'글자 모양과 색상',bold:'굵게',italic:'기울임',strike:'취소선',underline:'밑줄',alignLeft:'왼쪽 정렬',alignCenter:'가운데 정렬',alignRight:'오른쪽 정렬',ul:'글머리 기호',ol:'번호 매기기',task:'체크리스트',quote:'인용',tableStyle:'표 모양과 셀 속성',addRowToUp:'위에 행 추가',addRowToDown:'아래에 행 추가',addColumnToLeft:'왼쪽 열 추가',addColumnToRight:'오른쪽 열 추가',removeRow:'행 삭제',removeColumn:'열 삭제',removeTable:'표 삭제',settings:'환경 설정',layout:'현재 문서 서식',templates:'양식 관리',keys:'단축키 설정',ai:'AI 작성 도우미',help:'사용 안내',updates:'업데이트 확인',about:'MD Studio 정보',plus:'확대',minus:'축소',more:'더 보기',zoom:'확대율 초기화',nextTab:'다음 탭',recovery:'임시 문서 복구'}
export const keys={new:'Ctrl+N',open:'Ctrl+O',save:'Ctrl+S',as:'Ctrl+Shift+S',print:'Ctrl+P',close:'Ctrl+W',find:'Ctrl+F',replace:'Ctrl+H',side:'Ctrl+Shift+L',focus:'F10',fullscreen:'F11',break:'Ctrl+Enter',settings:'Ctrl+,',nextTab:'Ctrl+Tab',bold:'Ctrl+B',italic:'Ctrl+I',underline:'Ctrl+U',undo:'Ctrl+Z',redo:'Ctrl+Y',plus:'Ctrl+=',minus:'Ctrl+-',zoom:'Ctrl+0',link:'Ctrl+K'}
const menus={
 파일:'new choose open folder recent | save as project md | print pdf docx hwpx | close',
 편집:'undo redo | find replace | compare restore',
 보기:'side outline files recent | wysiwyg split paper focus fullscreen dark',
 삽입:'imageFile imageSize link table | break toc | codeBlock mermaid math',
 서식:'layout font bold italic underline strike | alignLeft alignCenter alignRight | ul ol task quote',
 표:'table tableStyle | addRowToUp addRowToDown addColumnToLeft addColumnToRight | removeRow removeColumn removeTable',
 도구:'ai highlight compare restore recovery',
 설정:'settings layout templates keys',도움말:'help updates about'
}
export function controls(cmd){
 const tools=str=>str.split(' ').map(k=>k==='|'?'<span class="sep"></span>':'<button data-cmd="'+k+'">'+icon(k)+'</button>').join('')
 $('nav').innerHTML=Object.keys(menus).map(n=>'<button>'+n+'</button>').join('')
 $('quick').innerHTML=tools('find focus settings')+'<button data-cmd="save" class="primary">'+icon('save',16)+'저장</button>'
 $('add').innerHTML='<button data-cmd="new">'+icon('plus')+'</button>'
 $('bar').innerHTML=tools('side | new open print | undo redo |')+
 '<select id="level" title="문단 스타일"><option value="">스타일</option><option value="0">본문</option>'+[1,2,3,4,5,6].map(n=>'<option value="'+n+'">제목 '+n+'</option>').join('')+'</select>'+
 '<select title="선택 영역 글꼴" id="font">'+choices({'':'글꼴',...opts(fonts)},'')+'</select><select title="선택 영역 크기" id="size">'+choices({'':'크기',...opts([8,9,10,11,12,13,14,16,18,20,22,24,28,32,36,48])},'')+'</select>'+
 tools('bold italic underline strike font | alignLeft alignCenter alignRight | ul ol task | table imageFile link code quote')
 $('scale').innerHTML=tools('paper | minus')+'<button data-cmd="zoom" id="zoom"></button>'+tools('plus')
 $('sections').innerHTML=['outline','files','recent'].map(k=>'<button data-cmd="'+k+'">'+icon(k,16)+({outline:'목차',files:'파일',recent:'최근'})[k]+'</button>').join('')
 for(const k of ['level','font','size'])$(k).onchange=e=>{
  const v=e.target.value;e.target.value=''
  if(v)cmd(k,k==='font'?v:Number(v))
 }
 document.addEventListener('click',e=>{
   const button=e.target.closest('button[data-cmd]')
   if(!button||button.closest('#editor,#paper')||!button.closest('#quick,#add,#bar,#sections,#tree,#bottom,#menu'))return
   const k=button.dataset.cmd
   if(k){hideMenu();cmd(k)}
 })
 for(const b of $('bar').querySelectorAll('button'))b.onmousedown=e=>e.preventDefault()
 const menu=$('menu')
 function hideMenu(){menu.hidden=true;document.querySelectorAll('#nav .active').forEach(b=>b.classList.remove('active'))}
 function showMenu(b){
  hideMenu()
  b.classList.add('active')
  menu.innerHTML=menus[b.textContent].split(' ').map(k=>k==='|'?'<hr>':'<button data-cmd="'+k+'"><span>'+icon(k,15)+'</span>'+esc(labels[k])+'<small>'+esc(bindings[k])+'</small></button>').join('')
  menu.hidden=false
  menu.style.left=Math.min(b.getBoundingClientRect().left,innerWidth-menu.offsetWidth-8)+'px'
 }
 for(const b of $('nav').children){
  b.onclick=()=>b.classList.contains('active')?hideMenu():showMenu(b)
  b.onmouseenter=()=>{if(!menu.hidden)showMenu(b)}
 }
 document.addEventListener('pointerdown',e=>{if(!e.target.closest('#nav,#menu'))hideMenu()})
 let bindings
 function update(prefs){
  bindings={...keys,...prefs.shortcuts}
  for(const b of document.querySelectorAll('#app [data-cmd]')){
    const k=b.dataset.cmd
    b.title=labels[k]+(bindings[k]?'  '+bindings[k]:'')
    b.setAttribute('aria-label',labels[k])
  }
 }
 document.addEventListener('keydown',e=>{
   if(e.isComposing||document.querySelector('dialog[open]')||!$('preview').hidden)return
   if(e.key==='Escape'){
    hideMenu()
    if(!$('find').hidden)$('hideFind').click()
    else if(document.body.classList.contains('focus'))cmd('focus')
    return
   }
   if(e.target.closest('input,textarea,select')&&!['KeyF','KeyH'].includes(e.code))return
   const key=Object.keys(bindings||{}).find(k=>bindings[k]===hotkey(e))
   if(key){e.preventDefault();e.stopPropagation();hideMenu();cmd(key)}
 },true)
 return update
}

