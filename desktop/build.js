require('esbuild').buildSync({
 define:{__APP_VERSION__:JSON.stringify(require('./package.json').version)},
 entryPoints:['renderer.js'],external:['./pdf.min.mjs'],bundle:true,minify:true,outfile:'bundle.js',legalComments:'inline'
})
const fs=require('node:fs')
for(const file of ['pdf.min.mjs','pdf.worker.min.mjs']){
 fs.copyFileSync('node_modules/pdfjs-dist/build/'+file,file)
}
fs.copyFileSync('node_modules/pdfjs-dist/LICENSE','pdf-license.txt')

