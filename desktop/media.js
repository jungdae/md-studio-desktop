'use strict'

// This module is shared by Electron main and the browser bundle. Only the
// import/clipboard functions below need browser APIs.
const MAX_BYTES=8*1024*1024
const MAX_PIXELS=16*1024*1024
const dimensions=(x,y)=>x>0&&y>0&&x<=8192&&y<=8192&&x*y<=MAX_PIXELS
function inspectRaster(bytes,mime){
  if(!(bytes instanceof Uint8Array)||bytes.length<14||bytes.length>MAX_BYTES)return false
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const n=bytes.length
  const uint16=(i,little=false)=>view.getUint16(i,little)
  const uint32=(i,little=false)=>view.getUint32(i,little)
  const chunk=(i,s)=>i+s.length<=n&&[...s].every((c,k)=>bytes[i+k]===c.charCodeAt(0))
  if(mime==='image/png'){
    if(n<57||uint32(0)!==0x89504e47||uint32(4)!==0x0d0a1a0a||
      uint32(8)!==13||!chunk(12,'IHDR')||!dimensions(uint32(16),uint32(20)))return false
    let data=false
    for(let i=33;i+12<=n;){
      const size=uint32(i)
      if(i+size+12>n||chunk(i+4,'IHDR')||chunk(i+4,'acTL'))return false
      if(chunk(i+4,'IDAT')&&size)data=true
      if(chunk(i+4,'IEND'))return data&&!size&&i+12===n
      i+=size+12
    }
  }
  if(mime==='image/jpeg'){
    if(uint16(0)!==0xffd8||uint16(n-2)!==0xffd9)return false
    let frame=false,scans=0
    for(let i=2;i<n;){
      if(bytes[i++]!==0xff)return false
      while(bytes[i]===0xff)i++
      const marker=bytes[i++]
      if(marker===0xd9)return scans>0&&i===n
      if(i+2>n||marker<0xc0||marker>=0xd0&&marker<=0xd8)return false
      const size=uint16(i)
      if(size<2||i+size>n)return false
      if([0xc0,0xc1,0xc2].includes(marker)){
        if(frame||size<8||!dimensions(uint16(i+5),uint16(i+3)))return false
        frame=true
      }
      i+=size
      if(marker===0xda){
        if(!frame||size<6||++scans>128)return false
        // Follow each scan to its next marker. Ignore escaped FF bytes and
        // restart markers so progressive JPEGs retain all their scans.
        const start=i
        while(i<n){
          if(bytes[i]!==0xff){i++;continue}
          const next=bytes[i+1]
          if(next!==0&&(next<0xd0||next>0xd7))break
          i+=2
        }
        if(i===start)return false
      }
    }
  }
  if(mime==='image/gif'){
    if(!chunk(0,'GIF87a')&&!chunk(0,'GIF89a'))return false
    const w=uint16(6,true),h=uint16(8,true)
    if(!dimensions(w,h))return false
    const palette=b=>b&0x80?3*(2<<(b&7)):0
    let i=13+palette(bytes[10]),frames=0
    while(i<n){
      const marker=bytes[i++]
      if(marker===0x3b)return i===n&&frames>0
      if(marker===0x21)i++
      else if(marker===0x2c){
        if(i+9>n||++frames>256||frames*w*h>MAX_PIXELS*2)return false
        const fw=uint16(i+4,true),fh=uint16(i+6,true)
        if(!fw||!fh||uint16(i,true)+fw>w||uint16(i+2,true)+fh>h)return false
        i+=10+palette(bytes[i+8])
      }else return false
      while(i<n&&bytes[i])i+=1+bytes[i]
      i++
    }
  }
  if(mime==='image/webp'){
    if(n<26||!chunk(0,'RIFF')||uint32(4,true)!==n-8||!chunk(8,'WEBP'))return false
    const uint24=i=>uint16(i,true)+65536*bytes[i+2]
    let image=false
    for(let i=12;i<n;){
      if(i+8>n)return false
      const size=uint32(i+4,true),end=i+8+size+(size&1)
      if(end>n)return false
      if(chunk(i,'VP8X')){
        if(i!==12||size!==10||(bytes[i+8]&2)||!dimensions(1+uint24(i+12),1+uint24(i+15)))return false
      }else if(chunk(i,'VP8 ')){
        if(image||size<10||!dimensions(uint16(i+14,true)&16383,uint16(i+16,true)&16383))return false
        image=true
      }else if(chunk(i,'VP8L')){
        if(image||size<5||bytes[i+8]!==0x2f)return false
        const bits=uint32(i+9,true)
        if(!dimensions((bits&16383)+1,((bits>>>14)&16383)+1))return false
        image=true
      }else if(chunk(i,'ANIM')||chunk(i,'ANMF'))return false
      i=end
    }
    return image
  }
  return false
}

function isSafeImageUrl(src){
  if(typeof src!=='string'||src.length>Math.ceil(MAX_BYTES/3)*4+32)return false
  const prefix=/^data:(image\/(?:png|jpeg|gif|webp));base64,/i.exec(src)
  if(!prefix)return false
  const payload=src.slice(prefix[0].length)
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(payload))return false
  try{
    const raw=atob(payload)
    const bytes=new Uint8Array(raw.length)
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
    return inspectRaster(bytes,prefix[1].toLowerCase())
  }catch{return false}
}

const importError='PNG, JPEG, GIF, WebP 그림만 사용할 수 있습니다. 파일 형식과 크기를 확인하세요.'
function altName(file){
  return (file.name||'그림').replace(/[^\p{L}\p{N} ._-]/gu,'').slice(0,100)||'그림'
}
async function cleanImage(file){
  const ext={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'}
  const suffix=file?.name?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  if(!file||file.size>MAX_BYTES||!file.size||(suffix&&ext[suffix]!==file.type))throw Error(importError)
  if(!inspectRaster(new Uint8Array(await file.arrayBuffer()),file.type))throw Error(importError)
  const bitmap=await createImageBitmap(file)
  try{
    if(!dimensions(bitmap.width,bitmap.height))throw Error(importError)
    const canvas=document.createElement('canvas')
    canvas.width=bitmap.width
    canvas.height=bitmap.height
    const context=canvas.getContext('2d')
    if(!context)throw Error(importError)
    context.drawImage(bitmap,0,0)
    // Store a fresh, single-frame image. No source EXIF, comments or spare bytes.
    const data=canvas.toDataURL(file.type==='image/jpeg'?'image/jpeg':'image/png',0.92)
    if(!isSafeImageUrl(data))throw Error('변환한 그림이 8MB를 초과합니다. 그림 크기를 줄여 주세요.')
    return data
  }finally{bitmap.close()}
}
function safeImageHook(file,callback){
  cleanImage(file).then(data=>callback(data,altName(file))).catch(()=>window.alert(importError))
  return false
}
module.exports={isSafeImageUrl,inspectRaster,cleanImage,safeImageHook,altName,importError}
