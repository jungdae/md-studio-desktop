import {readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {assetUrl,versionPage} from './versions.mjs'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=path=>readFileSync(path,'utf8')
const release=JSON.parse(read('release.json'))
const {file,version,size,sha256}=release
// The Windows exe is published as a GitHub Release asset, not committed to this repo.
const downloadUrl=assetUrl(release)
const shaUrl=downloadUrl+'.sha256'
if(!/^\d+\.\d+\.\d+$/.test(version)||file!=='MD-Studio-'+version+'-Portable.exe')throw Error('Invalid release filename')

for(const dir of ['assets','guide','versions','privacy','terms','download','web','web/vendor'])mkdirSync('dist/'+dir,{recursive:true})
const assets=['logo-primary.svg','logo-reverse.svg','symbol-primary.svg','pretendard.woff2','pretendard-license.txt',
  '01-editor.png','03-split.png','04-dark.png','05-templates.png','06-print.png','08-table.png','09-compare.png']
for(const name of assets)copyFileSync('assets/'+name,'dist/assets/'+name)
for(const name of ['site.css','site.js','downloads.js'])copyFileSync(name,'dist/'+name)
mkdirSync('dist/samples',{recursive:true})
copyFileSync('samples/md-studio-sample.md','dist/samples/md-studio-sample.md')
copyFileSync('samples/md-studio-desktop-vibe-prompt.md','dist/samples/md-studio-desktop-vibe-prompt.md')
for(const name of ['web.css','doc.css','app.js','render.js','pages.js','drive.js'])copyFileSync('web/'+name,'dist/web/'+name)
mkdirSync('dist/view',{recursive:true})
mkdirSync('dist/web/icons',{recursive:true})
for(const name of ['tools.js','images-shared.js','images.js','ai.js','sharing.js','folders.js','pwa.js','workspace.js','features.css','manifest.webmanifest'])copyFileSync('web/'+name,'dist/web/'+name)
for(const name of readdirSync('web/icons'))if(name.endsWith('.png'))copyFileSync('web/icons/'+name,'dist/web/icons/'+name)
for(const name of ['view.js','view.css'])copyFileSync('view/'+name,'dist/view/'+name)
{
  const context={window:{}};
  runInNewContext(read('web/config.js'),context,{timeout:1000});
  const base=context.window.MDS_GOOGLE_CONFIG||{};
  const config={
    clientId:String(process.env.MD_STUDIO_GOOGLE_CLIENT_ID||base.clientId||'').trim(),
    apiKey:String(process.env.MD_STUDIO_GOOGLE_API_KEY||base.apiKey||'').trim(),
    appId:String(process.env.MD_STUDIO_GOOGLE_APP_ID||base.appId||'').trim()
  };
  if(config.clientId&&!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(config.clientId))throw Error('Invalid Google OAuth client ID');
  if(config.apiKey&&!/^[A-Za-z0-9_-]+$/.test(config.apiKey))throw Error('Invalid Google API key');
  if(config.appId&&!/^\d+$/.test(config.appId))throw Error('Invalid Google Cloud project number');
  writeFileSync('dist/web/config.js','window.MDS_GOOGLE_CONFIG = '+JSON.stringify(config)+';\n');
}
for(const name of ['markdown-it.umd.min.js','purify.min.js'])copyFileSync('web/vendor/'+name,'dist/web/vendor/'+name)
for(const name of ['markdown-it-LICENSE.txt','dompurify-LICENSE.txt'])copyFileSync('web/vendor/'+name,'dist/web/vendor/'+name)
writeFileSync('dist/download/'+file+'.sha256',sha256+'  '+file+'\n')
writeFileSync('dist/latest.json',JSON.stringify({version:release.version,title:release.title})+'\n')

const symbols={
  arrow:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
  external:'<path d="M6 18 18 6M7 6h11v11"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  book:'<path d="M12 6c-3-2-6-2.7-10-1v14c4-1.7 7-1 10 1 3-2 6-2.7 10-1V5c-4-1.7-7-1-10 1zm0 0v14"/>',
  windows:'<path fill="currentColor" stroke="none" d="M2 2h9.3v9.3H2zm10.7 0H22v9.3h-9.3zM2 12.7h9.3V22H2zm10.7 0H22V22h-9.3z"/>',
  menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',
  close:'<path d="m5 5 14 14M19 5 5 19"/>',
  pen:'<path d="m4 15 12-12a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1 1-6ZM14 5l5 5M4 15l5 5"/>',
  split:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  moon:'<path d="M20.8 13.7A9 9 0 0 1 10.3 3.2a9 9 0 1 0 10.5 10.5Z"/>',
  print:'<path d="M6 9V3h12v6M6 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6zm12-2h.1"/>',
  zoom:'<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/>'
}
const header=read('header.html'),footer=read('footer.html')
const vars={file,version,sha256,size:(size/1048576).toFixed(1),bytes:size.toLocaleString('en-US')}
for(const page of ['index.html','guide/index.html','web/index.html','versions/index.html','privacy/index.html','terms/index.html','view/index.html']){
  const template=page==='versions/index.html'?versionPage(read(page),release):read(page)
  const html=template.replace('<!--HEADER-->',header).replace('<!--FOOTER-->',footer)
    .replace('</head>','<link rel="icon" href="/assets/symbol-primary.svg" type="image/svg+xml">\n  <link rel="preload" href="/assets/pretendard.woff2" as="font" type="font/woff2" crossorigin>\n</head>')
    .replaceAll('href="/download/{{file}}"','href="'+downloadUrl+'"')
    .replaceAll('href="/download/{{file}}.sha256"','href="'+shaUrl+'"')
    .replace(/{{(\w+)}}/g,(_,key)=>{
      if(Object.hasOwn(vars,key))return vars[key]
      if(!Object.hasOwn(symbols,key))throw Error('Unknown icon '+key)
      return '<svg class="icon icon-'+key+'" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">'+symbols[key]+'</svg>'
    })
  for(const [,asset] of html.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)){
    if(!assets.includes(asset))throw Error('Unpublished asset '+asset)
  }
  writeFileSync('dist/'+page,html)
}
{
  const files=['/web/','/site.css','/site.js','/assets/pretendard.woff2','/assets/symbol-primary.svg','/assets/logo-primary.svg','/assets/logo-reverse.svg',
    ...readdirSync('dist/web',{recursive:true}).filter(n=>n!=='index.html'&&n!=='sw.js'&&statSync('dist/web/'+n).isFile()).map(n=>'/web/'+n.split('\\').join('/'))];
  const hash=createHash('sha256');
  for(const f of files)hash.update(f).update(readFileSync(f==='/web/'?'dist/web/index.html':'dist'+f));
  const sw=read('web/sw.js').replace('__BUILD__',hash.digest('hex').slice(0,16)).replace('__ASSETS__',JSON.stringify(files));
  writeFileSync('dist/web/sw.js',sw);
}
console.log('MD Studio website built; downloads point to '+downloadUrl)

