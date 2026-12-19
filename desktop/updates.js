'use strict'

const VERSIONS_URL='https://md-studio-desktop.vercel.app/versions/'
const LATEST_URL='https://md-studio-desktop.vercel.app/latest.json'
const DAY=24*60*60*1000
const MAX_BYTES=4096
const invalid='업데이트 정보의 형식이 올바르지 않습니다. 잠시 후 다시 확인하세요.'

function parts(value){
  if(typeof value!=='string'||!/^(?:0|[1-9]\d{0,15})(?:\.(?:0|[1-9]\d{0,15})){2}$/.test(value))return null
  const numbers=value.split('.').map(Number)
  return numbers.every(Number.isSafeInteger)?numbers:null
}
function validate(data){
  if(!parts(data?.version)||typeof data.title!=='string'||!data.title.trim()||
    data.title.length>120||/[<>\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(data.title))throw Error(invalid)
  // Do not pass arbitrary release fields (particularly URLs) to the UI or cache.
  return {version:data.version,title:data.title.trim()}
}
function newer(version,current){
  const latest=parts(version)
  for(let i=0;i<3;i++){
    if(latest[i]!==current[i])return latest[i]>current[i]
  }
  return false
}

async function fetchLatest(fetchImpl){
  const signal=AbortSignal.timeout(8000)
  try{
    const response=await fetchImpl(LATEST_URL,{
      signal,redirect:'error',credentials:'omit',cache:'no-store',
      headers:{Accept:'application/json'}
    })
    if(response.status!==200||response.redirected){
      await response.body?.cancel()
      throw Error()
    }
    if(!response.body||Number(response.headers.get('content-length'))>MAX_BYTES){
      await response.body?.cancel()
      throw Error(invalid)
    }
    // Bound decoded bytes even for compressed and chunked responses.
    const bytes=new Uint8Array(MAX_BYTES)
    let length=0
    for await(const chunk of response.body){
      if(length+chunk.byteLength>MAX_BYTES)throw Error(invalid)
      bytes.set(chunk,length)
      length+=chunk.byteLength
    }
    try{
      const json=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length))
      return validate(JSON.parse(json))
    }catch{throw Error(invalid)}
  }catch(error){
    if(signal.aborted)throw Error('업데이트 확인 시간이 초과되었습니다. 잠시 후 다시 시도하세요.')
    if(error?.message===invalid)throw error
    throw Error('업데이트 정보를 가져올 수 없습니다. 인터넷 연결을 확인한 후 다시 시도하세요.')
  }
}

function createUpdateChecker({version,fetchImpl=globalThis.fetch,now=Date.now,readCache,writeCache}){
  const current=parts(version)
  if(!current)throw Error('설치된 앱의 버전을 확인할 수 없습니다.')
  let inflight
  // An older installation may have written this cache before an upgrade.
  const result=entry=>({...entry,available:newer(entry.version,current)})
  async function refresh(){
    const latest=await fetchLatest(fetchImpl)
    const entry={...latest,checkedAt:now()}
    try{writeCache?.(entry)}catch{/* A read-only profile must not hide a successful check. */}
    return result(entry)
  }
  return async function check(automatic=false){
    if(inflight)return inflight
    if(automatic){
      try{
        const cached=readCache?.()
        const checkedAt=cached?.checkedAt
        const age=now()-checkedAt
        if(Number.isSafeInteger(checkedAt)&&checkedAt>=0&&age>=0&&age<DAY)
          return result({...validate(cached),checkedAt})
      }catch{/* Ignore corrupted or unreadable cache files. */}
    }
    inflight=refresh().finally(()=>{inflight=undefined})
    return inflight
  }
}

module.exports={createUpdateChecker,VERSIONS_URL}
