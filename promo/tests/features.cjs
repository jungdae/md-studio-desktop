'use strict';
// From promo/: node build.mjs && node --test tests/features.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const crypto = require('node:crypto');
const { chromium } = require('playwright-core');
const ai = require('../api/ai.js');

const dist = path.resolve(__dirname, '../dist');
const config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../vercel.json'), 'utf8'));
const shots = process.env.MD_STUDIO_SHOTS || '';
const types = {
 '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
 '.json':'application/json','.png':'image/png','.svg':'image/svg+xml',
 '.woff2':'font/woff2','.webmanifest':'application/manifest+json'
};
const png=fs.readFileSync(path.join(__dirname,'../web/icons/md-studio-64.png'));
let server,browser,origin;

function matches(source,url){
 if(source==='/(.*)')return true;
 if(source==='/((?!(?:web|view)(?:/|$)).*)')return !/^\/(web|view)(\/|$)/.test(url);
 if(source.endsWith('/(.*)'))return url.startsWith(source.slice(0,-4));
 return source===url;
}
const upstreamAuth=[];
const testHandler=ai.createHandler({
 env:{XAI_API_KEY:'test-xai-secret',MD_STUDIO_GOOGLE_CLIENT_ID:'test-client'},
 fetch:async(url,options)=>{
  if(url==='https://oauth2.googleapis.com/tokeninfo'){
   const token=new URLSearchParams(options.body).get('access_token');
   if(token==='bad'||token==='local-synthetic-test')return new Response('{}',{status:400});
   // 'nosub' mimics a real drive.file-only token: tokeninfo has no sub/user_id.
   return Response.json({
    ...(token==='nosub'?{}:{sub:'user-'+token}),
    aud:token==='other'?'other-client':'test-client',
    azp:token==='other'?'other-client':'test-client',
    expires_in:'3600',
    scope:'https://www.googleapis.com/auth/drive.file'
   });
  }
  if(url==='https://www.googleapis.com/drive/v3/about?fields=user(permissionId)'){
   const token=String(options.headers.Authorization||'').replace('Bearer ','');
   return Response.json({user:{permissionId:'perm-'+token}});
  }
  if(url==='https://api.x.ai/v1/chat/completions'){
   upstreamAuth.push(options.headers.Authorization);
   const body=JSON.parse(options.body);
   const content=body.messages[0].content.includes('마크다운 표만')
    ?'| 이름 | 값 |\n| --- | --- |\n| 가 | 1 |'
    :'# AI 결과\n\n다듬어진 내용';
   const events=[
    'data: '+JSON.stringify({choices:[{delta:{content:content.slice(0,5)}}]})+'\n\n',
    'data: '+JSON.stringify({choices:[{delta:{content:content.slice(5)},finish_reason:'stop'}]})+'\n\n',
    'data: [DONE]\n\n'
   ];
   return new Response(events.join(''),{status:200,headers:{'Content-Type':'text/event-stream'}});
  }
  throw Error('unexpected fetch');
 }
});

before(async()=>{
 server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/ai')return testHandler(req,res);
  let u=decodeURIComponent(url.pathname);
  if(u.endsWith('/'))u+='index.html';
  const f=path.join(dist,u);
  for(const rule of config.headers)if(matches(rule.source,url.pathname))
   for(const h of rule.headers)res.setHeader(h.key,h.value);
  if(!f.startsWith(dist)||!fs.existsSync(f)||!fs.statSync(f).isFile()){res.writeHead(404);return res.end();}
  res.writeHead(200,{'Content-Type':types[path.extname(f)]||'application/octet-stream'});
  res.end(fs.readFileSync(f));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 origin='http://127.0.0.1:'+server.address().port;
 try{browser=await chromium.launch({channel:'chrome',headless:true});}
 catch{browser=await chromium.launch({channel:'msedge',headless:true});}
});
after(async()=>{
 await browser?.close();
 if(server){server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});

const cors={
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'Authorization,Content-Type,X-Goog-Drive-Resource-Keys',
 'Access-Control-Allow-Methods':'GET,POST,PATCH,DELETE,OPTIONS'
};
const FOLDER='application/vnd.google-apps.folder';

const gis=[
 'window.google=window.google||{};google.accounts={oauth2:{',
 "initTokenClient(cfg){return {callback:null,requestAccessToken(){this.callback({access_token:'mock-token',expires_in:3600,scope:cfg.scope});}}},",
 'revoke(){}','}};'
].join('\n');
const picker=[
 'class View{constructor(id){this.id=id}',
 'setIncludeFolders(){return this} setMimeTypes(){return this} setEnableDrives(){return this}',
 'setOwnedByMe(){return this} setStarred(){return this} setSelectFolderEnabled(){return this}}',
 'class B{addView(v){this.v=this.v||v;return this}setTitle(){return this}setOAuthToken(){return this}',
 'setDeveloperKey(){return this}setLocale(){return this}setAppId(){return this}setSize(){return this}',
 'setCallback(c){this.c=c;return this}build(){const b=this;return {',
 "setVisible(v){if(v)setTimeout(()=>b.c({action:'picked',docs:[b.v.id==='folders'?{id:'parent',name:'업무 폴더'}:{id:'doc2',name:'계획.md',mimeType:'text/markdown'}]}),10)},",
 'dispose(){}}}}',
 "google.picker={DocsView:View,PickerBuilder:B,ViewId:{DOCS:'all',FOLDERS:'folders'}};",
 'window.gapi={load(n,o){o.callback()}};'
].join('\n');


async function fixture(t,opts={}){
 const width=opts.width||1280;
 const c=await browser.newContext({
  viewport:{width,height:width<600?844:900},isMobile:width<600,hasTouch:width<600,
  serviceWorkers:opts.serviceWorkers?'allow':'block',
  permissions:['clipboard-read','clipboard-write'],locale:'ko-KR'
 });
 c.setDefaultTimeout(10000);
 const errors=[],calls=[];
 let seq=1,offline=false;
 const files=new Map();
 function sync(f){
  if(f.mimeType===FOLDER)return;
  f.headRevisionId=f.revisions.at(-1).id;
  f.md5Checksum=crypto.createHash('md5').update(f.content).digest('hex');
  f.size=String(f.content.length);
 }
 function add(f){
  const file={
   mimeType:'text/markdown',parents:[],modifiedTime:new Date(Date.now()+(++seq)*1000).toISOString(),
   version:'1',capabilities:{canEdit:true,canDownload:true,canRename:true},
   permissions:[],revisions:[],...f
  };
  if(file.mimeType!==FOLDER){
   file.content=Buffer.isBuffer(file.content)?file.content:Buffer.from(file.content||'');
   file.revisions.push({id:'r1',modifiedTime:file.modifiedTime,content:file.content});
  }
  sync(file);files.set(file.id,file);return file;
 }
 function change(id,content,metadataOnly=false){
  const f=files.get(id);f.version=String(Number(f.version)+1);
  f.modifiedTime=new Date(Date.now()+(++seq)*1000).toISOString();
  if(!metadataOnly){
   f.content=Buffer.isBuffer(content)?content:Buffer.from(content);
   f.revisions.push({id:'r'+(f.revisions.length+1),modifiedTime:f.modifiedTime,content:f.content});
  }
  sync(f);
 }
 add({id:'parent',name:'업무 폴더',mimeType:FOLDER});
 add({id:'doc1',name:'회의.md',parents:['parent'],content:'# 회의\n\n첫 번째 내용\n'});
 change('doc1','# 회의\n\n두 번째 내용\n');
 add({id:'doc2',name:'계획.md',parents:['parent'],content:'# 계획\n'});
 function meta(f){const {content,revisions,permissions,...m}=f;return m;}

 await c.addInitScript(()=>{
  window.__csp=[];
  document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI));
 });
 await c.route('**/web/config.js',r=>r.fulfill({contentType:'text/javascript',body:'window.MDS_GOOGLE_CONFIG={clientId:"test-client",apiKey:"public-test-key",appId:""};'}));
 await c.route('https://accounts.google.com/gsi/client',r=>r.fulfill({contentType:'text/javascript',body:gis}));
 await c.route('https://apis.google.com/js/api.js',r=>r.fulfill({contentType:'text/javascript',body:picker}));
 await c.route('https://www.googleapis.com/**',async route=>{
  const req=route.request(),u=new URL(req.url()),method=req.method();
  if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
  if(offline)return route.abort('internetdisconnected');
  const json=(data,status=200)=>route.fulfill({status,headers:{...cors,'Content-Type':'application/json'},body:JSON.stringify(data)});
  const auth=req.headers()['authorization'];
  const publicRequest=!auth&&u.searchParams.get('key')==='public-test-key';
  calls.push({method,path:u.pathname,query:u.searchParams.get('q'),publicRequest});
  if(u.pathname==='/drive/v3/about')return json({user:{displayName:'테스트',emailAddress:'tester@example.com',permissionId:'p1'}});
  if(!auth&&!publicRequest)return json({error:{message:'unauthorized'}},401);

  if(u.pathname==='/drive/v3/files'&&method==='GET'){
   const q=u.searchParams.get('q')||'';
   let result=[...files.values()].filter(f=>!f.trashed);
   const parent=q.match(/'([^']+)' in parents/);
   if(parent)result=result.filter(f=>(f.parents||[]).includes(parent[1]));
   const prop=q.match(/appProperties has \{ key='mdStudio' and value='([^']+)' \}/);
   if(prop)result=result.filter(f=>f.appProperties?.mdStudio===prop[1]);
   return json({files:result.map(meta)});
  }
  if(u.pathname==='/drive/v3/files'&&method==='POST'){
   return json(meta(add({...JSON.parse(req.postData()),id:'new'+(++seq)})));
  }
  if(u.pathname==='/upload/drive/v3/files'&&method==='POST'){
   const boundary=req.headers()['content-type'].split('boundary=')[1];
   const buf=req.postDataBuffer(),sep=Buffer.from('\r\n\r\n');
   const first=buf.indexOf(sep);
   const next=buf.indexOf(Buffer.from('\r\n--'+boundary),first+4);
   const md=JSON.parse(buf.subarray(first+4,next).toString());
   const second=buf.indexOf(sep,next);
   const end=buf.lastIndexOf(Buffer.from('\r\n--'+boundary+'--'));
   return json(meta(add({...md,id:'new'+(++seq),content:buf.subarray(second+4,end)})));
  }
  let m=u.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/);
  if(m&&method==='PATCH'){
   change(m[1],req.postDataBuffer());return json(meta(files.get(m[1])));
  }
  m=u.pathname.match(/^\/drive\/v3\/files\/([^/]+)(?:\/(.*))?$/);
  if(!m)return json({error:{message:'unexpected'}},404);
  const f=files.get(m[1]),rest=m[2]||'';
  if(!f)return json({error:{message:'none'}},404);
  if(publicRequest&&!f.permissions.some(p=>p.type==='anyone'))return json({error:{message:'private'}},404);
  if(!rest&&method==='GET'){
   if(u.searchParams.get('alt')==='media')return route.fulfill({status:200,headers:{...cors,'Content-Type':f.mimeType},body:f.content});
   return json(meta(f));
  }
  if(rest==='permissions'&&method==='GET')return json({permissions:f.permissions});
  if(rest==='permissions'&&method==='POST'){
   const p={id:'anyoneWithLink',...JSON.parse(req.postData())};
   f.permissions.push(p);change(f.id,null,true);return json(p);
  }
  if(rest.startsWith('permissions/')&&method==='DELETE'){
   f.permissions=f.permissions.filter(p=>p.id!==rest.split('/')[1]);
   change(f.id,null,true);return route.fulfill({status:204,headers:cors});
  }
  if(rest==='revisions'&&method==='GET'){
   return json({revisions:f.revisions.map(r=>({id:r.id,modifiedTime:r.modifiedTime,size:String(r.content.length),lastModifyingUser:{displayName:'테스트'}}))});
  }
  if(rest.startsWith('revisions/')&&method==='GET'){
   const r=f.revisions.find(x=>x.id===rest.split('/')[1]);
   if(!r)return json({error:{message:'none'}},404);
   return route.fulfill({status:200,headers:{...cors,'Content-Type':f.mimeType},body:r.content});
  }
  return json({error:{message:'unexpected '+method+' '+rest}},404);
 });

 const dialogs=[];let dialogMode='accept';
 c.on('page',p=>{
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  p.on('dialog',d=>{dialogs.push({type:d.type(),message:d.message()});return dialogMode==='accept'?d.accept():d.dismiss();});
 });
 const p=await c.newPage();
 if(shots)fs.mkdirSync(shots,{recursive:true});
 const fx={
  c,p,files,calls,errors,dialogs,add,change,allowedErrors:[],
  shot:async name=>{if(shots)await p.screenshot({path:path.join(shots,name+'.png')});},
  setDialog(mode){dialogMode=mode;},
  async offline(on){offline=on;await c.setOffline(on);},
  async login(route='/web/'){
   await p.goto(origin+route);
   await p.click('#btn-drive');if(await p.locator('#drive-login').isVisible())await p.click('#drive-login');
   await p.locator('#drive-account').filter({hasText:'tester@example.com'}).waitFor();
  },
  async openDoc(id='doc1'){
   await p.evaluate(id=>window.mdsDriveApi.open(id,null),id);
   await p.waitForFunction(n=>document.querySelector('#doc-name').textContent===n,files.get(id).name);
   await p.evaluate(()=>window.mdsDriveApi.closePanel());
  },
  saved:()=>p.waitForFunction(()=>document.querySelector('#drive-state').textContent==='저장됨',null,{timeout:10000})
 };
 t.after(async()=>{
  try{
   if(!p.isClosed()){
    const csp=await p.evaluate(()=>window.__csp||[]).catch(()=>[]);
    assert.deepEqual(csp,[],'CSP violations');
   }
   assert.deepEqual(errors.filter(e=>!fx.allowedErrors.some(x=>e.includes(x))),[],'browser errors');
  }finally{await c.close();}
 });
 return fx;
}
async function api(body,token,method='POST'){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const res=await fetch(origin+'/api/ai',{method,headers,body:method==='POST'?JSON.stringify(body):undefined});
 const text=await res.text();let data=null;try{data=JSON.parse(text);}catch{}
 return {status:res.status,text,data};
}

test('AI 서버는 Google 토큰을 검증하고 입력과 일일 요청 수를 제한한다',async()=>{
 const body={action:'polish',text:'문장을 다듬어 주세요.'};
 assert.equal((await api(body)).status,401);
 assert.equal((await api(body,'bad')).status,401);
 assert.equal((await api(body,'other')).status,401);
 assert.equal((await api(body,'local-synthetic-test')).status,401);
 assert.equal((await api(body,null,'GET')).status,405);
 assert.equal((await api({action:'polish',text:'가'.repeat(20001)},'limit-user')).status,413);
 assert.equal((await api({action:'toString',text:'x'},'limit-user')).status,400);
 const ok=await api(body,'ok-user');
 assert.equal(ok.status,200);
 assert(ok.text.includes('다듬어진 내용'));
 assert(!ok.text.includes('test-xai-secret'));
 for(let i=0;i<50;i++)assert.equal((await api(body,'quota-user')).status,200);
 assert.equal((await api(body,'quota-user')).status,429);

 // A production Vercel process must never honor the local test bypass.
 const old=process.env.VERCEL;
 process.env.VERCEL='1';
 try{
  const h=ai.createHandler({localTest:true,env:{XAI_API_KEY:'x'},fetch:async()=>new Response('{}',{status:400})});
  const s=http.createServer(h);
  await new Promise(r=>s.listen(0,'127.0.0.1',r));
  try{
   const r=await fetch('http://127.0.0.1:'+s.address().port,{method:'POST',headers:{Authorization:'Bearer local-synthetic-test','Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(r.status,401);
  }finally{s.closeAllConnections();s.close();}
 }finally{if(old===undefined)delete process.env.VERCEL;else process.env.VERCEL=old;}
});

for(const width of [1280,390]){
 test('AI 문서 도우미는 미리 보기 후 사용자가 선택한 경우에만 적용한다 ('+width+'px)',async t=>{
  const f=await fixture(t,{width}),p=f.p;
  await p.goto(origin+'/web/');
  await p.click('#btn-ai');
  assert(await p.locator('#mds-ai-polish').isDisabled());
  await f.login();await f.openDoc();
  await p.click('#btn-ai');
  const original=await p.inputValue('#source');
  const requests=[];
  p.on('request',r=>{if(r.url().endsWith('/api/ai'))requests.push(r.postDataJSON());});
  await p.click('#mds-ai-report');
  await p.locator('#mds-ai-replace:enabled').waitFor();
  assert.equal(await p.inputValue('#source'),original);
  assert.equal(requests[0].text,original);
  await p.click('#mds-ai-diff-tab');
  assert(await p.locator('.mds-ai-diff .add').count()>0);
  await p.click('#mds-ai-preview-tab');
  await f.shot('ai-'+width);
  await p.click('#mds-ai-replace');
  assert.equal(await p.inputValue('#source'),'# AI 결과\n\n다듬어진 내용');
  await p.keyboard.press('Control+s');
  await f.saved();

  if(await p.locator('#mds-ai').isHidden())await p.click('#btn-ai');
  await p.locator('#source').evaluate(s=>{
   s.focus();s.setSelectionRange(0,s.value.split('\n')[0].length);
   s.dispatchEvent(new Event('select',{bubbles:true}));
  });
  await p.click('#mds-ai-table');
  await p.locator('#mds-ai-insert:enabled').waitFor();
  assert.equal(requests.at(-1).text,'# AI 결과');
  await p.click('#mds-ai-insert');
  assert((await p.inputValue('#source')).includes('| 이름 | 값 |'));

  // Changes made after generation must not be overwritten.
  if(await p.locator('#mds-ai').isHidden())await p.click('#btn-ai');
  await p.click('#mds-ai-summary');
  await p.locator('#mds-ai-replace:enabled').waitFor();
  await p.fill('#source','사용자가 나중에 수정한 내용');
  await p.click('#mds-ai-replace');
  assert.equal(await p.inputValue('#source'),'사용자가 나중에 수정한 내용');
  assert((await p.locator('#mds-ai-status').innerText()).includes('수정되었습니다'));
  await p.click('#mds-ai-discard');
 });
}

test('drive.file 토큰에 sub가 없어도 Drive 계정으로 확인하고, 사용자 xAI 키는 로그인·할당량 없이 그 요청에만 쓴다',async()=>{
 const body={action:'polish',text:'문장을 다듬어 주세요.'};
 const ok=await api(body,'nosub');
 assert.equal(ok.status,200);
 assert(ok.text.includes('다듬어진 내용'));
 const call=async(key,b=body)=>{
  const res=await fetch(origin+'/api/ai',{method:'POST',headers:{'Content-Type':'application/json','X-User-XAI-Key':key},body:JSON.stringify(b)});
  return {status:res.status,text:await res.text()};
 };
 for(let i=0;i<3;i++){const r=await call('user-own-key-123');assert.equal(r.status,200);assert(r.text.includes('"userKey":true'));assert(!r.text.includes('user-own-key-123'));}
 assert.equal(upstreamAuth.at(-1),'Bearer user-own-key-123');
 assert.equal((await call('bad key')).status,400);
 assert.equal((await call('user-own-key-123',{action:'polish',text:'가'.repeat(20001)})).status,413);
});

test('링크 공유는 확인 후 공개하고 보기 전용 페이지에서 열며 공유를 해제한다',async t=>{
 const f=await fixture(t),p=f.p;
 await f.login();await f.openDoc();
 await p.click('#btn-share');
 await p.locator('#mds-share-enable').waitFor({state:'visible'});
 assert.equal(f.files.get('doc1').permissions.length,0);
 await p.locator('#mds-share [aria-label="닫기"]').click();
 assert.equal(f.files.get('doc1').permissions.length,0);
 await p.click('#btn-share');await p.click('#mds-share-enable');
 await p.locator('#mds-share-url').waitFor({state:'visible'});
 assert.deepEqual(f.files.get('doc1').permissions.map(x=>[x.type,x.role]),[['anyone','reader']]);
 const url=await p.inputValue('#mds-share-url');
 assert(url.includes('/view/?id=doc1'));
 assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),url);

 const v=await f.c.newPage();
 await v.goto(url);
 await v.locator('#paper h1').filter({hasText:'회의'}).waitFor();
 assert.equal(await v.locator('#source').count(),0);
 assert((await v.locator('#paper').innerText()).includes('두 번째 내용'));
 if(shots)await v.screenshot({path:path.join(shots,'viewer.png')});
 await v.close();

 // Sharing changes metadata but must not create a false content conflict.
 await p.locator('#mds-share [aria-label="닫기"]').click();
 await p.fill('#source','# 공유 후 수정');
 await p.keyboard.press('Control+s');await f.saved();
 assert.equal(f.files.get('doc1').content.toString(),'# 공유 후 수정');

 await p.click('#btn-share');await p.click('#mds-share-disable');
 await p.locator('#mds-share').waitFor({state:'hidden'});
 assert.equal(f.files.get('doc1').permissions.length,0);
 f.allowedErrors.push('404');
 const v2=await f.c.newPage();await v2.goto(url);
 await v2.locator('#view-status').filter({hasText:'문서를 열 수 없습니다'}).waitFor();
 await v2.close();
});

test('버전 기록을 비교하고 확인 후 새 버전으로 복원한다',async t=>{
 const f=await fixture(t),p=f.p;
 await f.login();await f.openDoc();
 await p.click('#btn-history');
 await p.locator('#mds-history-list .mds-revision').first().waitFor();
 assert.equal(await p.locator('#mds-history-list .mds-revision').count(),2);
 await p.locator('#mds-history-list [data-id="r1"]').click();
 await p.locator('#mds-history-content').filter({hasText:'첫 번째 내용'}).waitFor();
 await p.click('#mds-history-inline');
 assert(await p.locator('#mds-history-content .del').count()>0);
 await p.click('#mds-history-split');
 assert(await p.locator('#mds-history-content .mds-diff-split').isVisible());
 await f.shot('history');
 f.setDialog('dismiss');
 await p.click('#mds-history-restore');
 assert((await p.inputValue('#source')).includes('두 번째 내용'));
 f.setDialog('accept');
 await p.click('#mds-history-restore');
 await p.locator('#mds-history').waitFor({state:'hidden'});
 assert.equal(f.files.get('doc1').revisions.length,3);
 assert(f.files.get('doc1').content.toString().includes('첫 번째 내용'));
});

test('이미지를 Drive 또는 로컬 문서에 넣고 공개 문서와 인쇄에서 표시한다',async t=>{
 const f=await fixture(t),p=f.p;
 await f.login();await f.openDoc();
 await p.locator('#source').evaluate((s,b64)=>{
  const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const dt=new DataTransfer();dt.items.add(new File([bytes],'붙여넣기.png',{type:'image/png'}));
  s.focus();s.setSelectionRange(s.value.length,s.value.length);
  s.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
 },png.toString('base64'));
 await p.locator('#mds-image-choice[open]').waitFor();
 await p.click('#mds-image-private');
 await p.waitForFunction(()=>{const i=document.querySelector('#paper img');return i&&i.src.startsWith('blob:')&&i.complete&&i.naturalWidth>0;});
 const img=[...f.files.values()].find(x=>x.appProperties?.mdStudio==='image');
 assert(img);
 const folder=f.files.get(img.parents[0]);
 assert.equal(folder.name,'MD Studio 이미지');
 assert.deepEqual(folder.parents,['parent']);
 assert.equal(img.permissions.length,0);
 assert(!(await p.inputValue('#source')).includes('public-test-key'));
 await f.saved();

 await p.click('#btn-share');await p.click('#mds-share-enable');
 await p.locator('#mds-share-url').waitFor({state:'visible'});
 assert.equal(img.permissions.length,1);
 const v=await f.c.newPage();
 await v.goto(await p.inputValue('#mds-share-url'));
 await v.waitForFunction(()=>{const i=document.querySelector('#paper img');return i&&i.src.startsWith('blob:')&&i.complete&&i.naturalWidth>0;});
 await v.close();
 await p.locator('#mds-share [aria-label="닫기"]').click();

 await p.evaluate(b64=>{
  const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const dt=new DataTransfer();dt.items.add(new File([bytes],'드래그.png',{type:'image/png'}));
  document.querySelector('#source').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
 },png.toString('base64'));
 await p.waitForFunction(()=>document.querySelectorAll('#paper img').length===2);
 await p.waitForFunction(()=>[...document.querySelectorAll('#paper img')].filter(i=>i.src.startsWith('blob:')&&i.complete&&i.naturalWidth>0).length===2);
 const images=[...f.files.values()].filter(x=>x.appProperties?.mdStudio==='image');
 assert.equal(images.length,2);
 assert.equal(images[1].permissions.length,1,'shared document automatically shares its new image');
 await p.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
 assert.equal(await p.locator('#paper img').evaluateAll(a=>a.filter(i=>i.src.startsWith('blob:')).length),2);
 await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 await f.saved();

 await p.click('#btn-new');
 await p.locator('#drive-panel').isHidden();
 await p.locator('#source').evaluate((s,b64)=>{
  const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const dt=new DataTransfer();dt.items.add(new File([bytes],'로컬.png',{type:'image/png'}));
  s.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
 },png.toString('base64'));
 // Switching documents replaced selection; the local image is still embedded.
 await p.waitForFunction(()=>document.querySelector('#source').value.includes('data:image/png;base64,'));
 assert.equal([...f.files.values()].filter(x=>x.appProperties?.mdStudio==='image').length,2);
});

for(const width of [1280,390]){
 test('폴더 사이드바에서 파일을 열고 저장되지 않은 변경을 확인한다 ('+width+'px)',async t=>{
  const f=await fixture(t,{width}),p=f.p;
  await f.login();await f.openDoc();
  await p.click('#btn-folders');
  await p.locator('#mds-sidebar [data-file-id="doc2"]').waitFor();
  await p.waitForFunction(()=>document.querySelector('#mds-sidebar').textContent.includes('MD Studio'));
  assert([...f.files.values()].some(x=>x.name==='MD Studio'&&x.mimeType===FOLDER));
  await f.shot('folders-'+width);
  await p.evaluate(()=>window.mdsOffline.flush());

  f.setDialog('dismiss');
  await p.fill('#source','저장하지 못한 내용');
  // Block Drive saves to simulate unsaved changes without disabling the whole browser.
  f.change('doc1','# 다른 곳에서 변경');
  await p.locator('#mds-sidebar [data-file-id="doc2"]').click();
  // A conflict dialog may appear; dismiss it if present.
  await p.waitForTimeout(300);
  if(await p.locator('#drive-conflict[open]').count()){
   await p.locator('#drive-conflict [data-drive-close]').click();
  }
  assert.equal(await p.locator('#doc-name').textContent(),'회의.md');

  f.setDialog('accept');
  if(await p.locator('#mds-sidebar').isHidden())await p.click('#btn-folders');
  await p.locator('#mds-sidebar [data-file-id="doc2"]').click();
  await p.waitForFunction(()=>document.querySelector('#doc-name').textContent==='계획.md');
  const layout=await p.evaluate(()=>({
   scroll:document.documentElement.scrollWidth,width:innerWidth,
   buttons:[...document.querySelectorAll('.web-bar button')].filter(b=>b.getClientRects().length).map(b=>{
    const r=b.getBoundingClientRect();return {id:b.id,x:r.x,y:r.y,right:r.right,bottom:r.bottom};
   })
  }));
  assert(layout.scroll<=width);
  for(const b of layout.buttons)assert(b.x>=0&&b.right<=width+1,JSON.stringify(b));
 });
}


test('PWA는 오프라인에서 마지막 문서를 복원하고 연결 후 Drive에 동기화한다',{timeout:45000},async t=>{
 const f=await fixture(t,{serviceWorkers:true}),p=f.p;
 f.allowedErrors.push('ERR_INTERNET_DISCONNECTED','Failed to fetch','net::ERR_FAILED');
 await f.login();await f.openDoc();
 await p.evaluate(async()=>{await navigator.serviceWorker.ready;await window.mdsOffline.flush();});
 await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const manifest=await p.evaluate(async()=>{
   const link=document.querySelector('link[rel=manifest]');
   return (await fetch(link.href)).json();
 });
 assert.equal(manifest.name,'MD Studio');
 assert.equal(manifest.start_url,'/web/');
 assert.equal(manifest.display,'standalone');
 assert(manifest.icons.some(i=>i.purpose==='maskable'));
 for(const icon of manifest.icons){
   const dims=await p.evaluate(src=>new Promise((resolve,reject)=>{
     const im=new Image();im.onload=()=>resolve(im.naturalWidth+'x'+im.naturalHeight);im.onerror=reject;im.src=src;
   }),icon.src);
   assert.equal(dims,icon.sizes);
 }
 const cdp=await f.c.newCDPSession(p);
 const install=await cdp.send('Page.getInstallabilityErrors');
 assert.deepEqual(install.installabilityErrors.filter(e=>e.errorId!=='in-incognito'),[]);
 await cdp.detach();

 await f.offline(true);
 await p.fill('#source','# 오프라인 편집');
 await p.evaluate(()=>window.mdsDriveApi.save());
 await p.evaluate(()=>window.mdsOffline.flush());
 assert.equal(await p.locator('#drive-state').textContent(),'오프라인');
 assert.equal(f.files.get('doc1').content.toString(),'# 회의\n\n두 번째 내용\n');
 assert.equal((await p.evaluate(()=>window.mdsOffline.getLast())).text,'# 오프라인 편집');

 // A fresh tab has no session storage and must restore from IndexedDB.
 const q=await f.c.newPage();
 await q.goto(origin+'/web/');
 await q.waitForFunction(()=>document.querySelector('#source').value==='# 오프라인 편집');
 assert.equal(await q.locator('#doc-name').textContent(),'회의.md');
 await q.fill('#source','# 오프라인에서 다시 편집');
 await q.evaluate(()=>window.mdsOffline.flush());
 if(shots)await q.screenshot({path:path.join(shots,'offline.png')});

 // Keep only the reopened offline page so the original tab cannot write stale content.
 await p.close({runBeforeUnload:false});
 await f.offline(false);
 await q.click('#btn-drive');if(await q.locator('#drive-login').isVisible())await q.click('#drive-login');
 await q.waitForFunction(()=>document.querySelector('#drive-state').textContent==='저장됨');
 assert.equal(f.files.get('doc1').content.toString(),'# 오프라인에서 다시 편집');

 // Reconnecting the same page automatically saves without another login.
 await f.offline(true);
 await q.evaluate(()=>window.mdsDriveApi.closePanel());
 await q.fill('#source','# 재연결 자동 저장');
 await q.evaluate(()=>window.mdsDriveApi.save());
 await f.offline(false);
 await q.waitForFunction(()=>document.querySelector('#drive-state').textContent==='저장됨');
 assert.equal(f.files.get('doc1').content.toString(),'# 재연결 자동 저장');

 // A remote change made while offline must not be overwritten.
 await f.offline(true);
 await q.fill('#source','# 충돌하는 오프라인 편집');
 await q.evaluate(()=>window.mdsDriveApi.save());
 f.change('doc1','# 다른 사용자의 변경');
 await f.offline(false);
 await q.locator('#drive-conflict[open]').waitFor();
 assert.equal(f.files.get('doc1').content.toString(),'# 다른 사용자의 변경');
 assert.equal(await q.locator('#source').inputValue(),'# 충돌하는 오프라인 편집');

 const cached=await q.evaluate(async()=>{
   const out=[];
   for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())out.push(r.url);
   return out;
 });
 assert(cached.length>0);
 assert(cached.every(u=>new URL(u).origin===origin&&!new URL(u).pathname.startsWith('/api/')));
 await q.close();
});

test('홈페이지 다운로드 횟수는 모든 릴리스의 exe 파일만 합산한다',async t=>{
 const vm=require('node:vm');
 let requests=0,fail=false;
 const releases=[
  {tag_name:'v2.0.5',assets:[{name:'MD-Studio-2.0.5-Portable.exe',download_count:2},{name:'notes.zip',download_count:100}]},
  {tag_name:'v2.0.4',assets:[{name:'MD-Studio-2.0.4-Portable.exe',download_count:2}]},
  {tag_name:'v2.0.3',assets:[{name:'MD-Studio-2.0.3-Portable.exe',download_count:7}]},
  {tag_name:'v2.0.2',assets:[{name:'MD-Studio-2.0.2-Portable.exe',download_count:5}]},
  {tag_name:'v2.0.1',assets:[{name:'MD-Studio-2.0.1-Portable.exe',download_count:12}]},
  {tag_name:'draft',draft:true,assets:[{name:'draft.exe',download_count:100}]}
 ];
 const mod={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../api/downloads.js'),'utf8'),{
  module:mod,AbortSignal,Date,Error,
  fetch:async()=>{requests++;return fail?new Response('',{status:500}):Response.json(releases);}
 });
 async function call(handler,method='GET'){
  const headers={};let body='';
  const res={statusCode:0,setHeader(k,v){headers[k.toLowerCase()]=v;},end(v){body=v||'';}};
  await handler({method},res);
  return {status:res.statusCode,headers,body};
 }
 const first=await call(mod.exports);
 assert.equal(first.status,200);
 const data=JSON.parse(first.body);
 assert.equal(data.total,28);
 assert.equal(data.versions['2.0.5'],2);
 assert.match(first.headers['cache-control'],/s-maxage=3600/);
 await call(mod.exports);assert.equal(requests,1);
 assert.equal((await call(mod.exports,'POST')).status,405);
 fail=true;
 const failing={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../api/downloads.js'),'utf8'),{
  module:failing,AbortSignal,Date,Error,fetch:async()=>new Response('',{status:500})
 });
 assert.equal((await call(failing.exports)).status,503);
});

for(const width of [1280,390]){
 test('홈페이지에 다운로드 횟수를 표시하고 실패하면 숨긴다 ('+width+'px)',async t=>{
  const f=await fixture(t,{width}),p=f.p;
  const version=JSON.parse(fs.readFileSync(path.join(__dirname,'../release.json'),'utf8')).version;
  let fail=false;
  await f.c.route('**/api/downloads',r=>r.fulfill({
   status:fail?503:200,contentType:'application/json',
   body:JSON.stringify(fail?{error:'unavailable'}:{total:28,versions:{[version]:2}})
  }));
  await p.goto(origin+'/');
  await p.locator('[data-download-count]').first().waitFor({state:'visible'});
  assert.equal(await p.locator('[data-download-count]').first().textContent(),'누적 다운로드 28회 · 이번 버전 2회');
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await f.shot('home-'+width);
  fail=true;
  f.allowedErrors.push('503');
  await p.reload();
  await p.waitForLoadState('networkidle');
  assert.equal(await p.locator('[data-download-count]:visible').count(),0);
 });
}

test('AI 테스트용 인증 우회는 기본 서버와 Vercel에서 사용할 수 없다',async()=>{
 assert.equal((await api({action:'summary',text:'내용'},'local-synthetic-test')).status,401);
 const old=process.env.VERCEL;
 const handler=ai.createHandler({
  localTest:true,
  env:{XAI_API_KEY:'test-xai-secret',MD_STUDIO_GOOGLE_CLIENT_ID:'test-client'},
  fetch:async()=>new Response('{}',{status:400})
 });
 const s=http.createServer(handler);
 await new Promise(r=>s.listen(0,'127.0.0.1',r));
 try{
  process.env.VERCEL='1';
  const r=await fetch('http://127.0.0.1:'+s.address().port,{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer local-synthetic-test'},
   body:JSON.stringify({action:'summary',text:'내용'})
  });
  assert.equal(r.status,401);
  assert(!(await r.text()).includes('test-xai-secret'));
 }finally{
  if(old===undefined)delete process.env.VERCEL;else process.env.VERCEL=old;
  s.closeAllConnections();await new Promise(r=>s.close(r));
 }
});
