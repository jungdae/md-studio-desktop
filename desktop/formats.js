'use strict'
// Document settings are scoped to this document. Never pass the app preferences here.
const JSZip = require('jszip')
const MarkdownIt = require('markdown-it')
const {isSafeImageUrl}=require('./media')
const { createHash } = require('node:crypto')
const { crc32, inflateRaw } = require('node:zlib')
const inflate = require('node:util').promisify(inflateRaw)

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const xml = value => String(value ?? '').toWellFormed()
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const clamp = (n, min, max, fallback) => Number.isFinite(n) ? Math.min(max, Math.max(min,n)) : fallback
const color = (c, fallback) => /^#[a-f0-9]{6}$/i.test(c) ? c : fallback
const align = (a, fallback) => ['left','center','right','justify'].includes(a) ? a : fallback
const round = Math.round
const digest = data => createHash('sha256').update(data).digest('hex')
const MiB = 1024 * 1024
const archiveLimit = 36 * MiB
const partLimits = {'document.md':32 * MiB, 'manifest.json':2 * MiB}
const tooBig = '문서가 너무 큽니다. 그림 크기를 줄여서 다시 시도해 주세요.'
const md = new MarkdownIt({ html:false, maxNesting:60 })

// Source images remain inline, so extracting document.md is a lossless fallback.
async function encode(format, markdown, settings={}) {
  const zip = new JSZip()
  if (typeof markdown!=='string') throw Error('문서 본문을 읽지 못했습니다.')
  if (format === 'mdstudio') {
    const info = JSON.stringify({format:'MD Studio',version:1,sha256:digest(markdown),settings})
    if (Buffer.byteLength(info)>partLimits['manifest.json'] || Buffer.byteLength(markdown)>partLimits['document.md']) throw Error(tooBig)
    // Sparse arrays from the editor become null entries on disk.
    validateManifest(JSON.parse(info))
    zip.file('document.md',markdown)
    zip.file('manifest.json', info)
  } else {
    const doc = parse(markdown,settings)
    if (format==='docx') word(zip,doc)
    else if (format==='hwpx') hangul(zip,doc)
    else throw Error('지원하지 않는 문서 형식입니다.')
  }
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:5}})
}

const invalidArchive='지원하지 않거나 손상된 MD Studio 문서입니다.'
function ensure(value){ if(!value) throw Error(invalidArchive) }

// V1 contains two adjacent, ordinary ZIP records. Check both headers before
// inflating. A generic ZIP reader can silently normalise paths or merge names.
function projectEntries(data){
  ensure(data instanceof Uint8Array)
  if(data.byteLength>archiveLimit)throw Error(tooBig)
  const buf=Buffer.from(data.buffer,data.byteOffset,data.byteLength)
  const end=buf.length-22
  const u16=i=>buf.readUInt16LE(i), u32=i=>buf.readUInt32LE(i)
  ensure(end>=0 && u32(end)===0x06054b50 && u32(end+4)===0 && u16(end+20)===0)
  ensure(u16(end+8)===2 && u16(end+10)===2)
  const directory=u32(end+16)
  ensure(directory+u32(end+12)===end)
  const entries=new Map()
  let offset=directory
  for(let i=0;i<2;i++){
    ensure(offset+46<=end && u32(offset)===0x02014b50)
    const nameSize=u16(offset+28), local=u32(offset+42)
    const method=u16(offset+10), packed=u32(offset+20), size=u32(offset+24)
    ensure(offset+46+nameSize<=end && u32(offset+30)===0 && u16(offset+34)===0)
    const name=buf.toString('latin1',offset+46,offset+46+nameSize)
    ensure(Object.hasOwn(partLimits,name) && !entries.has(name))
    if(size>partLimits[name])throw Error(tooBig)
    ensure([0,0x800].includes(u16(offset+8)) && [0,8].includes(method))
    ensure((u32(offset+38)&0x10)===0 && [0,8].includes(u32(offset+38)>>>28))
    const start=local+30+nameSize
    ensure(start+packed<=directory && u32(local)===0x04034b50)
    // Compare version, flags, method, time, CRC, lengths and exact name.
    ensure(buf.subarray(local+4,local+30).equals(buf.subarray(offset+6,offset+32)))
    ensure(buf.toString('latin1',local+30,start)===name)
    entries.set(name,{local,end:start+packed,method,size,crc:u32(offset+16),data:buf.subarray(start,start+packed)})
    offset+=46+nameSize
  }
  const [a,b]=[...entries.values()].sort((x,y)=>x.local-y.local)
  ensure(offset===end && a.local===0 && a.end===b.local && b.end===directory)
  return entries
}

async function projectText(part){
  let bytes=part.data
  if(part.method===8){
    const result=await inflate(part.data,{info:true,maxOutputLength:Math.max(1,part.size)})
    ensure(result.engine.bytesWritten===part.data.length)
    bytes=result.buffer
  }
  ensure(bytes.length===part.size && crc32(bytes)===part.crc)
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
}

// Do not merge user preferences, paths, or unknown fields from a document.
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const shape=fields=>v=>record(v)&&Object.keys(v).every(k=>Object.hasOwn(fields,k)&&fields[k](v[k]))
const range=(min,max)=>v=>Number.isFinite(v)&&v>=min&&v<=max
const six=predicate=>v=>Array.isArray(v)&&v.length===6&&v.every(predicate)
const sparse=predicate=>v=>Array.isArray(v)&&v.length<=100000&&v.every(x=>x===null||predicate(x))
const bool=v=>typeof v==='boolean'
const caption=v=>typeof v==='string'&&v.length<=4096&&!/[\x00-\x1f]/.test(v)
const hex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)
const fontName=v=>['맑은 고딕','바탕','굴림','돋움','나눔고딕','Arial','Georgia','Consolas'].includes(v)
const alignment=v=>['left','center','right'].includes(v)
const cellStyle=shape({bg:v=>v===''||hex(v),align:v=>v===''||alignment(v)})
const tableStyle=shape({
  header:hex,border:hex,weight:range(0,5),fit:bool,
  widths:sparse(range(0,100)),rows:sparse(range(20,500)),
  cells:v=>record(v)&&Object.keys(v).every(k=>/^\d{1,6}:\d{1,6}$/.test(k)&&cellStyle(v[k]))
})
const textStyle=shape({
  from:Number.isSafeInteger,to:Number.isSafeInteger,font:v=>v===''||fontName(v),
  size:range(0,80),color:hex,underline:bool
})
const settingsShape=shape({
  startMode:v=>['wysiwyg','split'].includes(v),font:fontName,size:range(8,24),
  spacing:range(110,250),paragraph:range(0,36),zoom:range(60,180),
  paper:v=>['A3','A4','B5'].includes(v),landscape:bool,margin:range(6,55),
  header:caption,footer:caption,pageNumbers:bool,paperView:bool,
  tableHeader:hex,tableBorder:hex,tablePadding:range(0,24),
  headingSizes:six(range(8,72)),headingColors:six(hex),
  meta:shape({
    tables:sparse(tableStyle),images:sparse(shape({width:range(5,100)})),
    blocks:sparse(shape({align:alignment})),
    text:sparse(v=>textStyle(v)&&v.from>=0&&v.to>v.from)
  })
})
function validateManifest(info){
  ensure(record(info)&&Object.keys(info).length===4&&info.format==='MD Studio'&&info.version===1)
  ensure(typeof info.sha256==='string'&&/^[a-f0-9]{64}$/.test(info.sha256))
  if(!settingsShape(info.settings))throw Error('문서 서식 정보가 올바르지 않습니다.')
}

async function decode(data) {
  try{
    const entries=projectEntries(data)
    const meta=JSON.parse(await projectText(entries.get('manifest.json')))
    validateManifest(meta)
    const text=await projectText(entries.get('document.md'))
    if(meta.sha256!==digest(text))throw Error(invalidArchive)
    return {text,settings:meta.settings}
  }catch(error){
    throw Error(error.message===tooBig?tooBig:invalidArchive)
  }
}

function image(src) {
  // Only raster data URLs. Never load files or access the network during export.
  const hit=/^data:image\/(png|gif|jpe?g);base64,([a-z0-9+/=]+)$/i.exec(src)
  if (!hit || !isSafeImageUrl(src)) return
  const bytes=Buffer.from(hit[2],'base64')
  let w,h,ext
  if (bytes.length<10) return
  if (bytes.length>=24&&bytes.readUInt32BE(0)===0x89504e47){
    w=bytes.readUInt32BE(16); h=bytes.readUInt32BE(20); ext='png'
  } else if (bytes.toString('ascii',0,3)==='GIF') {
    w=bytes.readUInt16LE(6); h=bytes.readUInt16LE(8); ext='gif'
  } else if (bytes.readUInt16BE(0)===0xffd8){
    ext='jpeg'
    for (let i=2;i+9<bytes.length && bytes[i]===255;){
      const tag=bytes[i+1]
      if (tag===218) break
      if (tag>=192&&tag<=207&&![196,200,204].includes(tag)){
        w=bytes.readUInt16BE(i+7); h=bytes.readUInt16BE(i+5); break
      }
      i+=2+bytes.readUInt16BE(i+2)
    }
  }
  if (w&&h) return {w,h,ext,bytes}
}

function parse(markdown,s) {
  let [width,height]=s.paper==='A3'?[297,420]:s.paper==='B5'?[182,257]:[210,297]
  if(s.landscape) [width,height]=[height,width]
  const margin=clamp(s.margin,5,60,18)
  const page={width,height,margin,inner:width-2*margin}
  const font=xml(s.font||'맑은 고딕'), size=clamp(s.size,8,32,11), spacing=clamp(s.spacing,100,300,165)
  const media=[], blocks=[], lists=[]
  let table, row, cell, tableIndex=0, blockIndex=0, imageIndex=0, quote=0, heading=0, marker='', pageBreak=false
  function push(p) {
    p.pageBreak=pageBreak
    pageBreak=false
    p.align=align(s.meta?.blocks?.[blockIndex++]?.align, 'left')
    blocks.push(p)
  }
  function rich(children,available) {
    const runs=[]
    const style={}
    for (const t of children){
      if (t.type==='text'||t.type==='code_inline') runs.push({...style,text:t.content,code:t.type==='code_inline'})
      else if (t.type==='image'){
        const src=t.attrGet('src')
        const img=image(src)
        const widthPct=s.meta?.images?.[imageIndex++]?.width
        if (img){
          const maxWidth=clamp(widthPct,1,100,null)
          const target=maxWidth ? available*maxWidth/100 : Math.min(img.w*25.4/96,available)
          const ratio=Math.min(target/img.w,(page.height-2*margin-8)/img.h)
          const item={...img,id:media.length+1,width:img.w*ratio,height:img.h*ratio,alt:t.content}
          media.push(item)
          runs.push({image:item})
        } else runs.push({text:'['+(t.content||'이미지')+']'})
      } else if (t.type==='hardbreak'||t.type==='softbreak') runs.push({br:true})
      else if (t.type==='link_open') style.href=t.attrGet('href')
      else if (t.type==='link_close') delete style.href
      else if (t.nesting) style[t.tag]=t.nesting===1
    }
    return runs
  }
  for(const token of md.parse(markdown,{})){
    switch(token.type){
      case 'heading_open': heading=Number(token.tag[1]); break
      case 'heading_close': heading=0; break
      case 'blockquote_open': quote++; break
      case 'blockquote_close': quote--; break
      case 'ordered_list_open': lists.push(Number(token.attrGet('start')||1)); break
      case 'bullet_list_open': lists.push(null); break
      case 'ordered_list_close': case 'bullet_list_close': lists.pop(); break
      case 'list_item_open':
        marker='  '.repeat(lists.length-1)+(lists.at(-1)===null?'• ':(lists[lists.length-1]++)+'. ')
        break
      case 'list_item_close':marker='';break
      case 'hr':push({rule:true,runs:[{text:'────────────────────'}]});break
      case 'fence': case 'code_block':
        push({code:true,runs:token.content.replace(/\n$/,'').split('\n').flatMap((text,i)=>[...(i?[{br:true}]:[]),{text,code:true}])})
        break
      case 'table_open':table={rows:[],style:s.meta?.tables?.[tableIndex++]||{}};break
      case 'tr_open':row=[];table.rows.push(row);break
      case 'th_open': case 'td_open':
        cell={align:token.attrGet('style')?.split(':')[1],runs:[]}
        row.push(cell)
        break
      case 'td_close':case 'th_close':cell=null;break
      case 'table_close':{
        const styles=table.style
        const widths=table.rows[0].map((_,i)=>clamp(styles.widths?.[i],1,100,100/table.rows[0].length))
        const total=widths.reduce((a,b)=>a+b,0)
        table.widths=widths.map(n=>page.inner*n/total)
        table.border=color(styles.border,color(s.tableBorder,'#CFC7BD'))
        table.weight=clamp(styles.weight,0,5,1)
        table.heights=table.rows.map((row,r)=>{
          row.forEach((c,i)=>{
            const style=styles.cells?.[r+':'+i]
            c.bg=color(style?.bg,r===0?color(styles.header,color(s.tableHeader,'#F2EFE8')):'#FFFFFF')
            c.align=align(style?.align,align(c.align,r===0?'center':'left'))
          })
          return clamp(styles.rows?.[r],16,500,32)*25.4/96
        })
        push({table})
        table=null
        break
      }
      case 'inline':{
        if (!cell&&token.content.replaceAll('\\','').trim()==='[[page-break]]') {pageBreak=true;break}
        const runs=rich(token.children,cell?Math.max(1,page.inner/table.rows[0].length-2):page.inner)
        if(cell){cell.runs=runs;break}
        if(marker){
          if (/^\[[xX ]\]\s/.test(runs[0]?.text)) {
            runs[0].text=runs[0].text.replace(/^\[([xX ])\]\s/,(_,v)=>v===' '?'☐ ':'☑ ')
          }else runs.unshift({text:marker})
          marker=''
        }
        if(quote)runs.unshift({text:'│ '.repeat(quote)})
        push({heading,quote,runs})
        break
      }
    }
  }
  if(!blocks.length||pageBreak)push({runs:[]})
  const title=blocks.find(p=>p.heading)?.runs.map(r=>r.text||'').join('')||'MD Studio'
  return {font,size,spacing,page,blocks,media,title,s}
}

function runStyle(doc,p,r) {
  const level=p.heading||0
  const {size,font,s}=doc
  const headingSize=clamp(s.headingSizes?.[level-1],8,72,size+[0,10,6,4,2,1,0][level])
  return {
    font:r.code?'Consolas':font,
    size:level?headingSize:(r.code||p.bg?Math.max(8,size-1):size),
    bold:!!(r.strong||level||p.bold),italic:!!r.em,strike:!!r.s,
    color:r.href?'#265988':level?color(s.headingColors?.[level-1],'#272522'):'#252422'
  }
}

function word(zip,doc) {
  const {page,s,blocks,media,font,size,spacing}=doc
  const twips=mm=>round(mm*1440/25.4)
  const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const namespaces=`xmlns:w="${ns}" xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`
  const relationships=list=>declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+list.map(([id,type,path,external])=>`<Relationship Id="${id}" Type="${rel}/${type}" Target="${xml(path)}"${external?' TargetMode="External"':''}/>`).join('')+'</Relationships>'
  const refs=[['styles','styles','styles.xml']]
  const parts=[['document','document.main'],['styles','styles']]
  const fonts=name=>`<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}"/>`
  const headings=Array.from({length:6},(_,i)=>`<w:style w:type="paragraph" w:styleId="Heading${i+1}"><w:name w:val="heading ${i+1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${i}"/></w:pPr></w:style>`)
  zip.file('_rels/.rels',relationships([['doc','officeDocument','word/document.xml']]))
  zip.file('word/styles.xml',declaration+`<w:styles xmlns:w="${ns}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr>${fonts(font)}<w:sz w:val="${size*2}"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:style>${headings.join('')}</w:styles>`)
  for (const img of media) {
    const name='media/image'+img.id+'.'+img.ext
    refs.push(['img'+img.id,'image',name])
    zip.file('word/'+name,img.bytes)
  }
  function picture(img) {
    const extent=`cx="${Math.max(1,round(img.width*36000))}" cy="${Math.max(1,round(img.height*36000))}"`
    const label=`id="${img.id}" name="Image ${img.id}" descr="${xml(img.alt)}"`
    return `<w:r><w:drawing><wp:inline><wp:extent ${extent}/><wp:docPr ${label}/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>
<pic:nvPicPr><pic:cNvPr ${label}/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="img${img.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  }
  function run(p,r){
    if (r.image) return picture(r.image)
    if (r.br) return '<w:r><w:br/></w:r>'
    const st=runStyle(doc,p,r)
    const inner=`<w:r><w:rPr>${fonts(st.font)}${st.bold?'<w:b/>':''}${st.italic?'<w:i/>':''}${st.strike?'<w:strike/>':''}<w:color w:val="${st.color.slice(1)}"/><w:sz w:val="${round(st.size*2)}"/></w:rPr><w:t xml:space="preserve">${xml(r.text)}</w:t></w:r>`
    if (!/^https?:\/\/|^mailto:/i.test(r.href||'')) return inner
    const id='link'+refs.length
    refs.push([id,'hyperlink',r.href,true])
    return `<w:hyperlink r:id="${id}">${inner}</w:hyperlink>`
  }
  function para(p) {
    const type=p.heading?`<w:pStyle w:val="Heading${p.heading}"/>`:''
    const props=type+(p.pageBreak?'<w:pageBreakBefore/>':'')+(p.code?'<w:shd w:fill="F4F4F4"/>':'')
    return `<w:p><w:pPr>${props}<w:spacing w:before="${p.heading?160:0}" w:after="${p.bg?40:100}" w:line="${round(spacing*2.4)}" w:lineRule="auto"/><w:jc w:val="${p.align==='justify'?'both':p.align||'left'}"/></w:pPr>${p.runs.map(r=>run(p,r)).join('')}</w:p>`
  }
  function table(t){
    const widths=t.widths.map(twips)
    const borders=['top','left','bottom','right','insideH','insideV'].map(edge=>`<w:${edge} w:val="${t.weight?'single':'nil'}" w:sz="${Math.max(2,round(t.weight*6))}" w:color="${t.border.slice(1)}"/>`).join('')
    const grid=widths.map(n=>`<w:gridCol w:w="${n}"/>`).join('')
    const rows=t.rows.map((row,r)=>{
      const cells=row.map((c,i)=>`<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/><w:shd w:fill="${c.bg.slice(1)}"/><w:vAlign w:val="center"/></w:tcPr>${para({...c,bold:r===0})}</w:tc>`).join('')
      return `<w:tr><w:trPr><w:trHeight w:val="${twips(t.heights[r])}" w:hRule="atLeast"/>${r===0?'<w:tblHeader/>':''}</w:trPr>${cells}</w:tr>`
    }).join('')
    return `<w:tbl><w:tblPr><w:tblW w:w="${twips(page.inner)}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows}</w:tbl>`
  }
  let section=''
  for (const type of ['header','footer']){
    const isFooter=type==='footer'
    const name=isFooter?'ftr':'hdr'
    if(!s[type]&&!(isFooter&&s.pageNumbers))continue
    const pageField=isFooter&&s.pageNumbers?'<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>':''
    zip.file('word/'+type+'.xml',declaration+`<w:${name} xmlns:w="${ns}"><w:p><w:pPr><w:jc w:val="${isFooter?'center':'left'}"/></w:pPr><w:r><w:rPr>${fonts(font)}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${xml(s[type])} </w:t></w:r>${pageField}</w:p></w:${name}>`)
    section+=`<w:${type}Reference w:type="default" r:id="${type}"/>`
    refs.push([type,type,type+'.xml'])
    parts.push([type,type])
  }
  const margin=twips(page.margin), offset=round(margin/2)
  section+=`<w:pgSz w:w="${twips(page.width)}" w:h="${twips(page.height)}" w:orient="${s.landscape?'landscape':'portrait'}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="${offset}" w:footer="${offset}" w:gutter="0"/>`
  const body=blocks.map(p=>p.table?(p.pageBreak?'<w:p><w:r><w:br w:type="page"/></w:r></w:p>':'')+table(p.table):para(p)).join('')
  zip.file('word/document.xml',declaration+`<w:document ${namespaces}><w:body>${body}<w:sectPr>${section}</w:sectPr></w:body></w:document>`)
  zip.file('word/_rels/document.xml.rels',relationships(refs))
  const images=[...new Set(media.map(i=>i.ext))].map(ext=>`<Default Extension="${ext}" ContentType="image/${ext}"/>`).join('')
  const types=parts.map(([name,type])=>`<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`).join('')
  zip.file('[Content_Types].xml',declaration+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${images}${types}</Types>`)
}

// OWPML package, using 1/7200 inch page coordinates, 1/100 point type.
function hangul(zip,doc) {
  const {s,font,spacing,page,blocks,media}=doc
  const unit=mm=>round(mm*7200/25.4)
  const root='http://www.hancom.co.kr/hwpml/2011/'
  const ns=`xmlns:hh="${root}head" xmlns:hp="${root}paragraph" xmlns:hc="${root}core" xmlns:hs="${root}section"`
  const add=(name,body)=>zip.file(name,declaration+body,{createFolders:false})
  zip.file('mimetype','application/hwp+zip',{compression:'STORE'})
  // "tagetApplication" is the spelling used in HWPX version.xml.
  add('version.xml',`<hv:HCFVersion xmlns:hv="${root}version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.5" application="MD Studio" appVersion="2.0"/>`)
  add('settings.xml',`<ha:HWPApplicationSetting xmlns:ha="${root}app"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>`)
  add('META-INF/manifest.xml','<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>')
  add('META-INF/container.xml','<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/></ocf:rootfiles></ocf:container>')
  const bin=media.map(i=>{
    const name='BinData/image'+i.id+'.'+i.ext
    zip.file(name,i.bytes,{createFolders:false})
    return `<opf:item id="image${i.id}" href="${name}" media-type="image/${i.ext}" isEmbeded="1"/>`
  }).join('')
  add('Contents/content.hpf',`<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id=""><opf:metadata><opf:title>${xml(doc.title)}</opf:title><opf:language>ko</opf:language><opf:meta name="creator" content="text">MD Studio</opf:meta></opf:metadata>
<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>${bin}<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/><opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest>
<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>`)
  const plain=p=>p.runs.map(r=>r.text||r.image?.alt||'').join('')
  zip.file('Preview/PrvText.txt',blocks.map(p=>p.table?p.table.rows.map(row=>row.map(plain).join('\t')).join('\r\n'):plain(p)).join('\r\n').slice(0,4096),{createFolders:false})

  const langs=['hangul','latin','hanja','japanese','other','symbol','user']
  const attrs=num=>langs.map(lang=>`${lang}="${num}"`).join(' ')
  const fonts=langs.map(lang=>`<hh:fontface lang="${lang.toUpperCase()}" fontCnt="2"><hh:font id="0" face="${font}" type="TTF" isEmbedded="0"/><hh:font id="1" face="Consolas" type="TTF" isEmbedded="0"/></hh:fontface>`).join('')
  const chars=new Map(),borders=new Map()
  function charId(p,r) {
    const st=runStyle(doc,p,r)
    const key=JSON.stringify(st)
    if(!chars.has(key)){
      const id=chars.size
      chars.set(key,{id,body:`<hh:charPr id="${id}" height="${round(st.size*100)}" textColor="${st.color}" shadeColor="#FFFFFFFF" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">
<hh:fontRef ${attrs(st.font==='Consolas'?1:0)}/><hh:ratio ${attrs(100)}/><hh:spacing ${attrs(0)}/><hh:relSz ${attrs(100)}/><hh:offset ${attrs(0)}/>${st.bold?'<hh:bold/>':''}${st.italic?'<hh:italic/>':''}
<hh:underline type="NONE" shape="SOLID" color="#000000"/><hh:strikeout shape="${st.strike?'SOLID':'NONE'}" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#000000" offsetX="0" offsetY="0"/></hh:charPr>`})
    }
    return chars.get(key).id
  }
  charId({},{})
  function borderId(bg='',stroke='#000000',weight=0){
    const key=[bg,stroke,weight].join(':')
    if(!borders.has(key)){
      const id=borders.size+1
      const thickness=['0.1','0.2','0.4','0.6','0.7','1.0'][round(weight)]
      const sides=['left','right','top','bottom'].map(side=>`<hh:${side}Border type="${weight?'SOLID':'NONE'}" width="${thickness} mm" color="${stroke}"/>`).join('')
      const fill=bg?`<hc:fillBrush><hc:winBrush faceColor="${bg}" hatchColor="#000000" alpha="0"/></hc:fillBrush>`:''
      borders.set(key,{id,body:`<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>${sides}<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>${fill}</hh:borderFill>`})
    }
    return borders.get(key).id
  }
  borderId()
  const aligns=['left','center','right','justify']
  const alignProps=aligns.map((a,id)=>`<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">
<hh:align horizontal="${a.toUpperCase()}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/><hh:breakSetting breakLatinWord="BREAK_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>
<hh:autoSpacing eAsianEng="0" eAsianNum="0"/><hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="250" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="${spacing}" unit="HWPUNIT"/><hh:border borderFillIDRef="1" offsetLeft="0" offsetTop="0" offsetRight="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>`).join('')
  const width=unit(page.inner)
  let nextObj=1000000, nextParagraph=1
  const sublist=body=>`<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${body}</hp:subList>`
  const pos=(w,h,inline)=>`<hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="${inline?1:0}" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/>`
  const matrix=['transMatrix','scaMatrix','rotMatrix'].map(n=>`<hc:${n} e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>`).join('')
  function picture(img){
    const w=Math.max(1,unit(img.width)), h=Math.max(1,unit(img.height))
    return `<hp:pic id="${nextObj++}" zOrder="${img.id}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${nextObj++}" reverse="0">
<hp:offset x="0" y="0"/><hp:orgSz width="${w}" height="${h}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${round(w/2)}" centerY="${round(h/2)}" rotateimage="0"/>
<hp:renderingInfo>${matrix}</hp:renderingInfo><hc:img binaryItemIDRef="image${img.id}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>
<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w}" y="0"/><hc:pt2 x="${w}" y="${h}"/><hc:pt3 x="0" y="${h}"/></hp:imgRect>
<hp:imgClip left="0" right="${w}" top="0" bottom="${h}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${w}" dimheight="${h}"/><hp:effects/>${pos(w,h,true)}<hp:shapeComment>${xml(img.alt)}</hp:shapeComment></hp:pic>`
  }
  function table(t){
    const widths=t.widths.map(unit)
    widths[widths.length-1]+=width-widths.reduce((a,b)=>a+b,0)
    const heights=t.heights.map(unit)
    const rows=t.rows.map((row,r)=>{
      const cells=row.map((c,i)=>`<hp:tc name="" header="${+!r}" hasMargin="1" protect="0" editable="0" dirty="0" borderFillIDRef="${borderId(c.bg,t.border,t.weight)}">${sublist(para({...c,bold:r===0}))}
<hp:cellAddr colAddr="${i}" rowAddr="${r}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${widths[i]}" height="${heights[r]}"/><hp:cellMargin left="240" right="240" top="80" bottom="80"/></hp:tc>`).join('')
      return '<hp:tr>'+cells+'</hp:tr>'
    }).join('')
    return `<hp:tbl id="${nextObj++}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="${heights.length}" colCnt="${widths.length}" cellSpacing="0" borderFillIDRef="1" noAdjust="0">${pos(width,heights.reduce((a,b)=>a+b,0),false)}<hp:inMargin left="0" right="0" top="0" bottom="0"/>${rows}</hp:tbl>`
  }
  function para(p,section=''){
    const id=section?0:nextParagraph++
    const body=p.table?`<hp:run charPrIDRef="0">${table(p.table)}<hp:t/></hp:run>`:p.runs.map(r=>{
      const content=r.image?picture(r.image)+ '<hp:t/>':'<hp:t>'+(r.br?'<hp:lineBreak/>':xml(r.text))+'</hp:t>'
      return `<hp:run charPrIDRef="${charId(p,r)}">${content}</hp:run>`
    }).join('')
    return `<hp:p id="${id}" paraPrIDRef="${Math.max(0,aligns.indexOf(p.align))}" styleIDRef="0" pageBreak="${p.pageBreak?1:0}" columnBreak="0" merged="0">${section}${body||'<hp:run charPrIDRef="0"><hp:t/></hp:run>'}</hp:p>`
  }
  const margin=unit(page.margin), offset=round(margin/2)
  const heads=['header','footer'].map(type=>s[type]?`<hp:ctrl><hp:${type} id="${nextObj++}" applyPageType="BOTH">${sublist(para({runs:[{text:s[type]}]}))}</hp:${type}></hp:ctrl>`:'').join('')
  const pageNum=s.pageNumbers?'<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar=""/></hp:ctrl>':''
  // HWPX keeps portrait dimensions and changes the orientation flag.
  const section=`<hp:run charPrIDRef="0"><hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">
<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/><hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>
<hp:pagePr landscape="${s.landscape?'NARROWLY':'WIDELY'}" width="${unit(Math.min(page.width,page.height))}" height="${unit(Math.max(page.width,page.height))}" gutterType="LEFT_ONLY"><hp:margin header="${offset}" footer="${offset}" gutter="0" left="${margin}" right="${margin}" top="${margin-offset}" bottom="${margin-offset}"/></hp:pagePr>
<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="0" right="0" top="0" bottom="0"/></hp:pageBorderFill></hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>${heads}${pageNum}</hp:run>`
  const paragraphs=blocks.map((p,i)=>para(p,i===0?section:'')).join('')
  const refs=(tag,map)=>`<hh:${tag} itemCnt="${map.size}">${[...map.values()].map(s=>s.body).join('')}</hh:${tag}>`
  add('Contents/header.xml',`<hh:head ${ns} version="1.5" secCnt="1"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList><hh:fontfaces itemCnt="7">${fonts}</hh:fontfaces>${refs('borderFills',borders)}${refs('charProperties',chars)}
<hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties><hh:paraProperties itemCnt="4">${alignProps}</hh:paraProperties>
<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles></hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument></hh:head>`)
  add('Contents/section0.xml',`<hs:sec ${ns}>${paragraphs}</hs:sec>`)
}

module.exports={encode,decode,validSettings:settingsShape}


