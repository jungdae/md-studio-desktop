const {contextBridge,ipcRenderer,webUtils}=require('electron')
contextBridge.exposeInMainWorld('studio',{
 run:(key,...args)=>{
   if(typeof key!=='string'||key==='drop')throw Error('허용되지 않는 작업입니다.')
   return ipcRenderer.invoke('studio',key,...args)
 },
 on:fn=>ipcRenderer.on('action',(_,key,value)=>fn(key,value)),
 drop:files=>ipcRenderer.invoke('studio','drop',files.map(f=>webUtils.getPathForFile(f)))
})
