const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const github='https://github.com/jungdae/md-studio-desktop/releases/'
export const assetUrl=entry=>github+'download/v'+entry.version+'/'+entry.file

export function versionPage(template,current){
  const releases=[current,...current.history]
  const seen=new Set()
  const links=[],entries=[]
  let previous
  for(const release of releases){
    const {version,date,file,size,sha256,title,changes}=release
    const validVersion=/^\d+\.\d+\.\d+$/.test(version)
    if(!validVersion||seen.has(version)||file!=='MD-Studio-'+version+'-Portable.exe'||
      !Number.isSafeInteger(size)||size<=0||!/^[a-f0-9]{64}$/.test(sha256)||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||!title||!Array.isArray(changes)||!changes.length)
      throw Error('Invalid release metadata for '+version)
    if(previous&&version.localeCompare(previous,'en',{numeric:true})>=0)throw Error('List newest release first')
    previous=version
    seen.add(version)
    const latest=release===current
    const badge=latest?'<span class="latest-badge">최신</span>':''
    const url=assetUrl(release)
    const notes=changes.map(([area,text])=>{
      if(!['Windows','웹 편집기','사이트'].includes(area)||!text)throw Error('Invalid change note in '+version)
      return '<li><span>'+area+'</span><div>'+escape(text)+'</div></li>'
    }).join('\n')
    links.push(`<a href="#v${version}">v${version}${badge}</a>`)
    entries.push(`<article id="v${version}" class="version-entry${latest?' current':''}">
      <div class="version-meta"><h2>v${version}</h2>${badge}<time datetime="${date}">${date.replaceAll('-','.')}</time></div>
      <h3>${escape(title)}</h3>
      <ul>${notes}</ul>
      <details class="file-info">
        <summary>다운로드 및 SHA-256 · ${(size/1048576).toFixed(1)} MiB</summary>
        <p><b>${file}</b> (${size.toLocaleString('en-US')}바이트)</p>
        <code>${sha256}</code>
        <div class="verify-links">
          <a download href="${url}">{{download}} v${version} 받기</a>
          <a download href="${url}.sha256">검증 파일 받기</a>
          <a href="${github}tag/v${version}">GitHub 릴리스 {{external}}</a>
        </div>
      </details>
    </article>`)
  }
  return template.replace('<!--VERSION_LINKS-->',links.join('\n')).replace('<!--VERSION_ENTRIES-->',entries.join('\n'))
}
