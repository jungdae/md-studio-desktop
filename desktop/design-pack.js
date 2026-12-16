const fs=require('node:fs')
const JSZip=require('jszip')
async function pack(){
 const zip=new JSZip()
 for(const dir of ['brand','screens']){
  for(const f of fs.readdirSync(dir)){
   if(!/\.(svg|png|ico|html)$/i.test(f))continue
   const p=dir+'/'+f
   zip.file(p,fs.readFileSync(p))
  }
 }
 zip.file('gallery.html',fs.readFileSync('gallery.html'))
 const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
 const verify=await JSZip.loadAsync(bytes,{checkCRC32:true})
 if(!verify.file('brand/guide.html')||verify.file(/^screens\/.+\.png$/).length!==9)throw Error('Incomplete assets')
 fs.mkdirSync('dist',{recursive:true})
 fs.writeFileSync('dist/MD-Studio-Design.zip',bytes)
 console.log('Verified',bytes.length)
}
pack().catch(e=>{console.error(e);process.exitCode=1})

