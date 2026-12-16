const fs=require('fs'),{Resvg}=require('@resvg/resvg-js')
fs.mkdirSync('brand',{recursive:true})
const svg=(w,h,s)=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'">'+s+'</svg>'
function mark(bg,left,right){
 return '<rect width="96" height="96" rx="23" fill="'+bg+'"/><path fill="'+left+'" d="M16 69V23l12 3 20 16 20-16 12-3v46l-13 4V44L48 59 29 44v29z"/><path fill="'+right+'" d="M48 42l20-16 12-3v46l-13 4V44L48 59z"/><path fill="'+right+'" d="M37 59l11 8 11-8v11l-11 8-11-8z"/>'
}
const teal='#123E40',white='#FFFCF4',orange='#FFAC68'
const paths=['M2 42V4l15 22L32 4v38','M44 4v38h11C79 42 79 4 55 4Z','M118 10C112 0 92 2 92 13C92 26 118 19 118 33C118 45 97 46 91 36','M130 7v29q0 8 10 5M124 16h15','M148 16v17c0 13 19 12 19-1M167 16v26','M199 2v40M199 29a11 13 0 1 1 0-.01','M210 16v26M210 4v1','M244 29a12 13 0 1 1 0-.01']
for(const [name,bg,left,right,ink] of [['primary',teal,white,orange,teal],['reverse',white,teal,'#A74916',white],['mono','#151515','#fff','#fff','#151515']]){
 const m=mark(bg,left,right)
 const word='<g transform="translate(119 25)" fill="none" stroke="'+ink+'" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">'+paths.map(p=>'<path d="'+p+'"/>').join('')+'</g>'
 for(const [type,content,width] of [['symbol',m,96],['logo',m+word,370]]){
  const data=svg(width,96,content),base='brand/'+type+'-'+name
  fs.writeFileSync(base+'.svg',data)
  fs.writeFileSync(base+'.png',new Resvg(data,{fitTo:{mode:'width',value:type==='logo'?1850:1024}}).render().asPng())
 }
}
const sizes=[16,20,24,32,40,48,64,128,256],head=Buffer.alloc(6+16*sizes.length),png=[]
head.writeUInt16LE(1,2);head.writeUInt16LE(sizes.length,4)
let offset=head.length
sizes.forEach((n,i)=>{
 const b=new Resvg(svg(96,96,mark(teal,white,orange)),{fitTo:{mode:'width',value:n}}).render().asPng(),p=6+16*i
 head[p]=head[p+1]=n%256;head.writeUInt16LE(1,p+4);head.writeUInt16LE(32,p+6);head.writeUInt32LE(b.length,p+8);head.writeUInt32LE(offset,p+12)
 png.push(b);offset+=b.length
})
fs.writeFileSync('icon.ico',Buffer.concat([head,...png]))
fs.copyFileSync('icon.ico','brand/MD-Studio.ico')

