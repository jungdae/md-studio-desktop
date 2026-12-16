'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const {validName,assertPath,readBounded,readDocument,checkMarkdown,unsafeLink,textLimit}=require('./guard')
test('Only local documents and matching export extensions are permitted',()=>{
 const local=n=>path.join(__dirname,n)
 for(const n of ['안내.md','가이드.MARKDOWN','2026.3.mdstudio'])assert.ok(validName(local(n)))
 for(const n of ['tool.EXE.md','note.md.cmd','setup.bat.md','link.LNK.md','nul.md','report.md:stream.md','a\u202e.md','doc.md.','page.html'])assert.equal(validName(local(n)),false,n)
 for(const p of ['note.md','//host/storage/guide.md','\\\\host\\share\\note.md',__dirname+path.sep+'..'+path.sep+'note.md'])assert.equal(validName(p),false,p)
 for(const ext of ['docx','hwpx','pdf']){
  assert.ok(validName(local('report.'+ext),ext))
  assert.equal(validName(local('file.exe.'+ext),ext),false)
  assert.equal(validName(local('report.md'),ext),false)
 }
 assert.throws(()=>assertPath(local('report.msi')))
})
test('File reads are bounded, and binaries are refused',()=>{
 assert.throws(()=>readBounded(__filename,1))
 assert.throws(()=>readDocument(__filename))
 assert.ok(readDocument(path.join(__dirname,'README.md')).length>0)
 for(const doc of ['x\0y','%PDF-1.0','PK\x03\x04','a'.repeat(textLimit+1),'\n'.repeat(100001)])assert.throws(()=>checkMarkdown(doc))
})
test('Common domains, references, plain Korean, images and code examples round trip',()=>{
 const src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
 for(const source of ['# 문서\r\n- [x] 확인','[공식](https://github.com)','[메일](mailto:user@example.com)','[문서](docs/readme.md)','[예시](https://example.com?q=exe)','[사이트]: https://example.com','~~~html\n<iframe></iframe>\n~~~','설명 \x60<script>\x60 태그','![이미지]('+src+')'])assert.equal(checkMarkdown(source),source)
})
test('Dangerous destinations and unsupported attachments cannot be saved or opened',()=>{
 for(const u of ['file:///file.txt','//host/file.txt','some.EXE','https://example.org/app.msi?d=1','https://example.com/setup%2Eexe','blob:sample','data:text/plain;base64,QQ==']){
  assert.equal(unsafeLink(u),true,u)
  assert.throws(()=>checkMarkdown('[참고]('+u+')'))
  assert.throws(()=>checkMarkdown('[참고]: '+u))
 }
 for(const text of ['<iframe></iframe>','<script></script>','<object>','![파일](data:application/octet-stream;base64,QQ==)','![파일](data:image/png;base64,QQ==)','![파일](data:image/svg+xml;base64,QQ==)'])assert.throws(()=>checkMarkdown(text))
})
