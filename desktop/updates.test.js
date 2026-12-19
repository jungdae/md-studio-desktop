'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {createUpdateChecker,VERSIONS_URL}=require('./updates')

const day=86400000
const latest={version:'2.10.0',title:'새 버전 안내'}
const checkedAt=day*100
const reply=(data=latest)=>Response.json(data)
function checker(options={}){
  // Every test runs without contacting the release server.
  return createUpdateChecker({version:'2.9.9',now:()=>checkedAt,fetchImpl:()=>reply(),...options})
}

test('Fixed address, no redirects or credentials, only public version metadata survives',async()=>{
  let request,cached
  const check=checker({
    fetchImpl:(url,options)=>{
      request={url,options}
      return reply({...latest,url:'https://example.org',available:false,checkedAt:0})
    },
    writeCache:entry=>{cached=entry}
  })
  assert.deepEqual(await check(),{...latest,checkedAt,available:true})
  assert.deepEqual(cached,{...latest,checkedAt})
  assert.equal(VERSIONS_URL,'https://md-studio-desktop.vercel.app/versions/')
  assert.equal(request.url,'https://md-studio-desktop.vercel.app/latest.json')
  const {signal,...options}=request.options
  assert.ok(signal instanceof AbortSignal)
  assert.deepEqual(options,{redirect:'error',credentials:'omit',cache:'no-store',headers:{Accept:'application/json'}})
})

test('Numeric comparison handles equal, older, major, minor and patch releases',async()=>{
  for(const [version,available] of [['2.10.0',false],['2.10.1',false],['3.0.0',false],
    ['1.99.9',true],['2.9.100',true]]){
    assert.equal((await checker({version})()).available,available)
  }
  assert.equal((await checker({version:'2.0.9',fetchImpl:()=>reply({...latest,version:'2.0.10'})})()).available,true)
})

test('Auto checks use the last successful check for 24h. Manual checks refresh it',async()=>{
  let calls=0,cache,time=checkedAt
  const config={
    fetchImpl:()=>{calls++;return reply()},now:()=>time,
    readCache:()=>cache,writeCache:entry=>{cache=entry}
  }
  const check=checker(config)
  await check()
  time+=day-1
  const afterUpgrade=checker({...config,version:latest.version})
  assert.deepEqual(await afterUpgrade(true),{...latest,checkedAt,available:false})
  assert.equal(calls,1)
  time++
  assert.equal((await afterUpgrade(true)).checkedAt,time)
  assert.equal(calls,2)
  await afterUpgrade()
  assert.equal(calls,3)
})

test('Future, invalid and unreadable cache records do not block checking',async()=>{
  const entry={...latest,checkedAt}
  for(const cached of [null,{}, {...entry,checkedAt:checkedAt+1},{...entry,version:'bad'},
    {...entry,title:'\n'}, {...entry,checkedAt:String(checkedAt)}]){
    let refreshed
    const check=checker({readCache:()=>cached,writeCache:value=>{refreshed=value}})
    await check(true)
    assert.deepEqual(refreshed,entry)
  }
  const fail=()=>{throw Error('unavailable')}
  assert.equal((await checker({readCache:fail,writeCache:fail})(true)).available,true)
})

test('Concurrent requests share a fetch and failures can be retried without overwriting the cache',async()=>{
  let calls=0,writes=0
  const check=checker({
    fetchImpl:async()=>{if(++calls===1)throw Error('offline');return reply()},
    writeCache:()=>{writes++}
  })
  await Promise.all([assert.rejects(check(),/인터넷/),assert.rejects(check(true),/인터넷/)])
  assert.equal(calls,1)
  assert.equal(writes,0)
  const [a,b]=await Promise.all([check(),check(true)])
  assert.deepEqual(a,b)
  assert.equal(calls,2)
  assert.equal(writes,1)
})

test('Reject malformed versions, invalid titles, oversized responses and non-JSON data',async()=>{
  for(const version of ['2.0','v2.0.1','2.02.0','2.0.1-rc','2.1.0+build','2.0.0.1','2.1.0\n','9007199254740992.1.0',null]){
    await assert.rejects(checker({fetchImpl:()=>reply({...latest,version})})(),/형식/)
  }
  for(const title of ['','  ','abc\nxyz','<b>','a'.repeat(121),null]){
    await assert.rejects(checker({fetchImpl:()=>reply({...latest,title})})(),/형식/)
  }
  for(const response of [
    new Response('not json'),
    new Response(JSON.stringify(latest),{headers:{'content-length':'5000'}}),
    new Response(JSON.stringify(latest)+' '.repeat(4097)),
    new Response(Uint8Array.of(0xff,0xfe))
  ]){
    await assert.rejects(checker({fetchImpl:()=>response})(),/형식/)
  }
  for(const status of [301,404,500]){
    await assert.rejects(checker({fetchImpl:()=>new Response('error',{status})})(),/인터넷/)
  }
})
