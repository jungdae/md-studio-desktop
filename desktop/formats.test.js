'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const JSZip = require('jszip')
const {encode,decode}=require('./formats')
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const md=[
  '# 한글 테스트 & <기술 문서>', '',
  '**굵게** _기울임_ [링크](https://example.org/?a=b&c=d)', '',
  '- 첫 항목', '- [x] 검토 완료', '- [ ] 진행 중', '',
  '1. 순서', '2. 두 번째', '',
  '| 항목 | 내용 |', '| --- | ---: |', '| 이름 | 홍길동 |', '',
  '~~~sql','select * from test where x < 2;','~~~','',
  '[[page-break]]','','## 다음 장','',
  '![그림](data:image/png;base64,'+png+')','','마지막 문장'
].join('\r\n')
const settings={font:'맑은 고딕',size:12,paper:'A4',landscape:true,header:'머리글',footer:'꼬리말',pageNumbers:true,spacing:165,
  meta:{tables:[{header:'#eeeeee',cells:{'1:1':{bg:'#aabbcc',align:'center'}},widths:[40,60]}],images:[{width:15}]}}
async function projectTests(){
  const full={...settings,startMode:'split',paragraph:6,zoom:100,margin:18,paperView:true,
    tableHeader:'#f2efe8',tableBorder:'#d4cfc7',tablePadding:4,
    headingSizes:[21,16,14,13,12,11],headingColors:Array(6).fill('#202d30'),
    meta:{...settings.meta,blocks:[null,{align:'center'}],
      tables:[null,{fit:true,header:'#ffddcc',border:'#ffffff',weight:0,rows:[null,50],
        cells:{'0:0':{bg:'',align:''}},widths:[32.66,67.34]}],
      text:[{from:1,to:4,underline:true,font:'',size:0,color:'#121212'}]}}
  const archive=await encode('mdstudio',md,full)
  assert.deepEqual(await decode(archive),{text:md,settings:full})
  assert.equal((await decode(await encode('mdstudio',''))).text,'')
  const original=await JSZip.loadAsync(archive)
  const info=JSON.parse(await original.file('manifest.json').async('string'))
  async function variant(change){
    const z=new JSZip()
    z.file('manifest.json',JSON.stringify(info))
    z.file('document.md',md)
    change?.(z)
    return z.generateAsync({type:'nodebuffer',compression:'STORE'})
  }
  assert.deepEqual(await decode(await variant()),{text:md,settings:full})
  for(const change of [
    z=>z.file('notes.txt','plain text'),
    z=>z.remove('document.md'),
    z=>z.file('manifest.json','not json'),
    z=>z.file('manifest.json',JSON.stringify({...info,version:2})),
    z=>z.file('manifest.json',JSON.stringify({...info,extra:'unused'})),
    z=>z.file('manifest.json',JSON.stringify({...info,settings:{folder:'local'}})),
    z=>z.file('manifest.json',JSON.stringify({...info,settings:{meta:{tables:[{cells:[]}]}}})),
    z=>z.file('manifest.json',JSON.stringify({...info,settings:{headingSizes:[999]}}))
  ])await assert.rejects(()=>variant(change).then(decode),/MD Studio/)
  await assert.rejects(()=>decode(Buffer.concat([archive,Buffer.of(0)])))
  await assert.rejects(()=>decode(archive.subarray(1)))
  const directory=archive.readUInt32LE(archive.length-6)
  // Keep tests small: change only the declared sizes, flags and checksums.
  for(const change of [
    b=>b.writeUInt32LE(33*1024*1024,18),
    b=>b.writeUInt32LE(1,18),
    b=>b.writeUInt16LE(1,6),
    b=>b.writeUInt16LE(99,8),
    b=>b.writeUInt32LE(0,14)
  ]){
    const bad=Buffer.from(archive)
    change(bad)
    bad.copy(bad,directory+6,4,30)
    await assert.rejects(()=>decode(bad))
  }
  const wrongName=Buffer.from(archive)
  wrongName[30]=0x41
  await assert.rejects(()=>decode(wrongName))
  console.log('project validation passed')
}
async function test(){
  await projectTests()
  const bytes=await encode('mdstudio',md,settings)
  assert.deepEqual(await decode(bytes),{text:md,settings})
  assert.deepEqual(await decode(await encode('mdstudio','\uFEFF\ufeff\r\n📝',{})),{text:'\uFEFF\ufeff\r\n📝',settings:{}})
  const zip=await JSZip.loadAsync(bytes)
  zip.file('document.md','overwritten')
  await assert.rejects(async()=>decode(await zip.generateAsync({type:'nodebuffer'})))
  await assert.rejects(()=>decode(Buffer.from('incorrect')))
  await assert.rejects(()=>encode('pptx',md))
  for (const fmt of ['docx','hwpx']) {
    const buf=await encode(fmt,md,settings)
    const z=await JSZip.loadAsync(buf,{checkCRC32:true})
    const word=fmt==='docx'
    const body=await z.file(word?'word/document.xml':'Contents/section0.xml').async('string')
    const refs=await z.file(word?'word/_rels/document.xml.rels':'Contents/header.xml').async('string')
    assert.ok(body.includes('한글 테스트 &amp; &lt;기술 문서&gt;'))
    assert.ok(body.includes('홍길동') && body.includes('마지막 문장') && body.includes('☑ 검토 완료'))
    assert.ok(body.includes(word?'<w:tbl>':'<hp:tbl '))
    assert.ok((body+refs).includes('aabbcc'))
    assert.ok(body.includes(word?'<w:pageBreakBefore/>':'pageBreak="1"'))
    assert.ok(body.includes(word?'w:orient="landscape"':'landscape="NARROWLY"'))
    assert.ok(body.includes(word?'<w:drawing>':'<hp:pic '))
    assert.ok(body.includes('select * from test where x &lt; 2;'))
    assert.equal(await z.file(word?'word/media/image1.png':'BinData/image1.png').async('base64'),png)
    if (!word) assert.equal(buf.subarray(30,57).toString(),'mimetypeapplication/hwp+zip')
    if(process.argv.includes('--sample')) {
      fs.mkdirSync('dist',{recursive:true})
      fs.writeFileSync('dist/format-sample.'+fmt,buf)
    }
  }
  console.log('format validation passed')
}
test().catch(err=>{console.error(err);process.exitCode=1})
