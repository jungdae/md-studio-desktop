'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {isSafeImageUrl}=require('./media')
const MiB=1024*1024
const textLimit=32*MiB, archiveLimit=36*MiB
const executable=/\.(?:exe|com|msi|msp|msix|msixbundle|appx|scr|pif|dll|bat|cmd|ps1|psm1|vbs|wsf|wsh|js|jse|hta|lnk|url|reg|cpl|chm|xll|vbe|jar)(?:\.|$)/i
function unsafeLink(url){
 // A domain ending in .com is not a filename. Inspect just the destination path.
 let destination=url.split(/[?#]/,1)[0]
 if(/^https?:\/\//i.test(url)){
  try{destination=new URL(url).pathname}catch{return true}
 }else if(/^mailto:/i.test(destination))return false
 else if(/^[a-z][a-z0-9+.-]*:/i.test(destination))return true
 try{destination=decodeURIComponent(destination)}catch{/* a literal % is permitted */}
 return /^[\\/]{2}/.test(destination)||executable.test(destination.split(/[\\/]/).pop().trimEnd())
}
function validName(f,kind='doc'){
 if(typeof f!=='string'||!path.isAbsolute(f)||/^[\\/]{2}|[\0-\x1f\u202a-\u202e\u2066-\u2069]/.test(f))return false
 if(process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(f))return false
 const segments=f.slice(path.parse(f).root.length).split(/[\\/]/)
 if(segments.some(s=>s==='..'||s==='.'||/[<>:"|?*]|[. ]$/.test(s)||/^(?:aux|con|prn|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(s)))return false
 if(kind==='folder')return true
 const leaf=path.basename(f)
 if(executable.test(leaf))return false
 return kind==='doc'?/\.(md|markdown|mdstudio)$/i.test(leaf):
 ['pdf','docx','hwpx'].includes(kind)&&leaf.toLowerCase().endsWith('.'+kind)
}
function assertPath(f,kind='doc'){
 if(!validName(f,kind))throw Error('허용되지 않는 파일 이름 또는 경로입니다. 로컬 드라이브의 일반 파일을 선택하세요.')
 let p=f
 while(p!==path.dirname(p)){
  const info=fs.lstatSync(p,{throwIfNoEntry:false})
  if(info?.isSymbolicLink())throw Error('바로 가기와 연결된 경로는 지원하지 않습니다.')
  if(info&&p===f&&!(kind==='folder'?info.isDirectory():info.isFile()))throw Error('일반 문서 파일이나 폴더가 아닙니다.')
  p=path.dirname(p)
 }
}
function readBounded(file,max){
 const fd=fs.openSync(file,'r')
 try{
  const info=fs.fstatSync(fd)
  if(!info.isFile()||info.size>max)throw Error('허용된 문서 크기를 초과했습니다. 최대 '+(max/MiB)+' MB입니다.')
  const data=Buffer.alloc(info.size)
  let offset=0
  while(offset<data.length){
   const count=fs.readSync(fd,data,offset,data.length-offset,null)
   if(!count)throw Error('파일을 읽는 중 내용이 바뀌었습니다.')
   offset+=count
  }
  return data
 }finally{fs.closeSync(fd)}
}
function readDocument(file){
 assertPath(file)
 return readBounded(file,/\.mdstudio$/i.test(file)?archiveLimit:textLimit)
}
function checkMarkdown(text){
 if(typeof text!=='string'||Buffer.byteLength(text)>textLimit)throw Error('Markdown 본문은 32 MB 이하여야 합니다.')
 if(/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(text)||text.startsWith('PK\x03\x04')||text.startsWith('%PDF-'))throw Error('일반 UTF-8 Markdown 문서만 열 수 있습니다.')
 // Code samples stay literal. Only inspect active Markdown/HTML outside fenced blocks.
 let fence=null
 const lines=text.split(/\r\n?|\n/,100001)
 if(lines.length>100000)throw Error('문서가 너무 깁니다. 10만 줄 이하로 나눠 주세요.')
 for(const line of lines){
  const block=/^\s*(\x60{3,}|~{3,})/.exec(line)?.[1]
  if(fence){if(block&&block[0]===fence[0]&&block.length>=fence.length)fence=null;continue}
  if(block){fence=block;continue}
  const raw=line.replace(/\x60[^\x60\n]*\x60/g,'')
  if(/<\s*(?:script|iframe|embed|object|applet|svg|form|base|meta|link|style|audio|video)\b/i.test(raw))
   throw Error('실행 가능한 HTML 요소가 있습니다. 코드 예시는 코드 블록에 넣으세요.')
  const urls=/(\]\(\s*<?|(?:href|src)\s*=\s*["']?|^\s*\[[^\]]{1,256}\]:\s*<?)([^\s)>"']+)/gi
  for(const [,prefix,url] of raw.matchAll(urls)){
   if(/^data:/i.test(url)){
    const image=prefix.startsWith(']')?raw.includes('!['):/^src/i.test(prefix)
    if(!image||!isSafeImageUrl(url))throw Error('문서에 허용되지 않은 첨부 데이터가 포함되어 있습니다.')
   }else if(unsafeLink(url))throw Error('실행 파일 또는 안전하지 않은 연결이 포함되어 있습니다.')
  }
 }
 return text
}
module.exports={validName,assertPath,readBounded,readDocument,checkMarkdown,unsafeLink,textLimit,archiveLimit}

