'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {inspectRaster,isSafeImageUrl,cleanImage,importError}=require('./media')

// Single-pixel fixtures. Keep these tests runnable without Electron or a browser.
const fixtures={
  'image/png':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'image/jpeg':'/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwA//9k=',
  'image/gif':'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  'image/webp':'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
}
const sample=mime=>Buffer.from(fixtures[mime],'base64')
const url=(mime,data)=>'data:'+mime+';base64,'+data.toString('base64')
function reject(data,mime){
  assert.equal(inspectRaster(data,mime),false)
  assert.equal(isSafeImageUrl(url(mime,data)),false)
}

for(const mime of Object.keys(fixtures)){
  test(mime+' accepts a raster with matching MIME only',()=>{
    const data=sample(mime)
    assert.equal(inspectRaster(data,mime),true)
    assert.equal(isSafeImageUrl(url(mime,data)),true)
    for(const other of Object.keys(fixtures))if(other!==mime)reject(data,other)
    reject(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),mime)
    reject(Buffer.from('MZ This is just a test fixture.'),mime)
  })
  test(mime+' rejects all truncated prefixes and appended bytes',()=>{
    const data=sample(mime)
    for(let n=0;n<data.length;n++)reject(data.subarray(0,n),mime)
    reject(Buffer.concat([data,Buffer.from('extra')]),mime)
    reject(Buffer.concat([data,data]),mime)
  })
}

test('rejects oversized dimensions before decoding',()=>{
  const png=sample('image/png')
  png.writeUInt32BE(8193,16)
  reject(png,'image/png')
  png.writeUInt32BE(4097,16)
  png.writeUInt32BE(4096,20)
  reject(png,'image/png')
  const jpeg=sample('image/jpeg')
  jpeg.writeUInt16BE(8193,jpeg.indexOf(Buffer.from([0xff,0xc0]))+5)
  reject(jpeg,'image/jpeg')
  const gif=sample('image/gif')
  gif.writeUInt16LE(8193,6)
  reject(gif,'image/gif')
  const webp=sample('image/webp')
  webp.writeUInt16LE(8193,26)
  reject(webp,'image/webp')
})

test('rejects remote, file, non-image and malformed URLs',()=>{
  for(const src of [null,{},'','file:///image.png','https://example.org/a.png','blob:example',
    'data:image/png;base64,','data:image/png;base64,###','data:image/png,hello',
    'data:image/svg+xml;base64,PHN2Zy8+','data:text/html;base64,'+fixtures['image/png'],
    'data:image/png;base64,'+fixtures['image/png']+'\n']){
    assert.equal(isSafeImageUrl(src),false)
  }
})

test('file imports reject oversized, mislabeled or disguised files before browser decoding',async()=>{
  const png=sample('image/png')
  const file={name:'image.png',type:'image/png',size:png.length,arrayBuffer:async()=>png}
  const tooLarge=8*1024*1024+1
  let read=false
  await assert.rejects(cleanImage({...file,size:tooLarge,arrayBuffer:async()=>{read=true}}),{message:importError})
  assert.equal(read,false)
  await assert.rejects(cleanImage({...file,name:'image.png.exe'}),{message:importError})
  await assert.rejects(cleanImage({...file,name:'image.jpg',type:'image/jpeg'}),{message:importError})
  await assert.rejects(cleanImage({...file,arrayBuffer:async()=>Buffer.from('<svg/>')}),{message:importError})
})
