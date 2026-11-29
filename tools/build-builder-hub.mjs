import {copyFileSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const source=fileURLToPath(new URL('../dist/',import.meta.url));
const target=process.argv[2];
if(!target)throw new Error('Usage: node tools/build-builder-hub.mjs OUTPUT_DIRECTORY');
const output=resolve(target);
mkdirSync(output,{recursive:true});
if(readdirSync(output).length)throw new Error('The output directory must be empty.');

const read=name=>readFileSync(join(source,name),'utf8');
const put=(name,content)=>writeFileSync(join(output,name),content);
const modules=new Map([
  ['model.js','model'],
  ['i18n.js','i18n'],
  ['picker.js','picker'],
  ['share.js','sharing'],
  ['minitool.js','container'],
  ['app.js',null]
]);
const loaded=new Set();

function classicScript(name,namespace){
  let script=read(name);
  if(name==='model.js'){
    script=script.replace(/^export \{copyText\} from '\.\/web-copy\.js';\r?\n/m,'');
  }
  script=script.replace(/^import\s+\{([^}]+)\}\s+from\s+['"]\.\/([^'?"\r\n]+)(?:\?[^'"]*)?['"];\r?$/gm,
    (_,bindings,dependency)=>{
      if(!loaded.has(dependency))throw new Error(name+' imports an unavailable dependency '+dependency);
      return 'const {'+bindings+'} = '+modules.get(dependency)+';';
    }
  );
  const names=[];
  script=script.replace(/^export (async function|function|const) ([A-Za-z]\w*)/gm,(_,declaration,identifier)=>{
    names.push(identifier);
    return declaration+' '+identifier;
  });
  if(/^\s*(?:import|export)\b/m.test(script))throw new Error('Unsupported module declaration in '+name);
  loaded.add(name);
  if(!namespace)return '(function(){\n'+script+'\n}());';
  return 'const '+namespace+' = (function(){\n'+script+'\nreturn {'+names.join(', ')+'};\n}());';
}

const entry=read('index.html')
  .replace(/<script type="module" src="app\.js(?:\?v=\d+)?"><\/script>/,'<script defer src="./app.js"></script>')
  .replace(/href="style\.css(?:\?v=\d+)?"/,'href="./style.css"')
  .replace(/<button\b([^>]*)>/g,(_,attributes)=>
    /\bdisabled\b/.test(attributes)?'<button'+attributes+'>':'<button'+attributes+' disabled data-startup-control>'
  );
if(!entry.includes('<script defer src="./app.js"></script>'))throw new Error('The entry script was not converted.');
put('index.html',entry);
const sourceCode = [...modules.entries()].map(([name,namespace])=>classicScript(name,namespace)).join('\n\n');

// 2026-11-29：网页版用的是新写法（?. ?? 对象展开、Object.hasOwn、replaceChildren……），
// 小红书的内置浏览器不一定都认。源码保持和网页版一样，打包时统一降到 ES2017，再补上几个缺的接口。
// 这样以后从网页版同步，只用合并功能，不用再一处处手改写法。
const POLYFILLS=`
if(!Object.hasOwn)Object.hasOwn=function(o,k){return Object.prototype.hasOwnProperty.call(o,k)};
if(!Object.fromEntries)Object.fromEntries=function(entries){var out={};Array.from(entries,function(e){out[e[0]]=e[1]});return out};
if(!Array.prototype.flatMap)Object.defineProperty(Array.prototype,'flatMap',{configurable:true,writable:true,value:function(fn,self){return Array.prototype.concat.apply([],this.map(fn,self))}});
if(!Array.prototype.flat)Object.defineProperty(Array.prototype,'flat',{configurable:true,writable:true,value:function(){return Array.prototype.concat.apply([],this)}});
if(!Array.prototype.findLastIndex)Object.defineProperty(Array.prototype,'findLastIndex',{configurable:true,writable:true,value:function(fn,self){for(var i=this.length-1;i>=0;i--)if(fn.call(self,this[i],i,this))return i;return -1}});
if(!String.prototype.trimStart)String.prototype.trimStart=function(){return this.replace(/^\\s+/,'')};
if(!String.prototype.trimEnd)String.prototype.trimEnd=function(){return this.replace(/\\s+$/,'')};
if(typeof Element!=='undefined'&&!Element.prototype.replaceChildren)Element.prototype.replaceChildren=function(){this.textContent='';this.append.apply(this,arguments)};
if(typeof DocumentFragment!=='undefined'&&!DocumentFragment.prototype.replaceChildren)DocumentFragment.prototype.replaceChildren=Element.prototype.replaceChildren;
`;
let esbuild;
try{esbuild=await import('esbuild')}catch(error){throw new Error('需要 esbuild 来降级语法：先在仓库里跑 npm install')}
const bundled="(function(){\n'use strict';\n"+POLYFILLS+sourceCode+"\n}());\n";
if(/\\p\{/.test(bundled))throw new Error('Unicode property escapes (\\p{...}) cannot be downleveled; use an explicit range instead.');
const lowered=esbuild.transformSync(bundled,{target:'es2017',loader:'js',charset:'utf8',legalComments:'none'});
for(const warning of lowered.warnings)console.warn(warning.text);
put('app.js',lowered.code);
put('style.css',read('style.css').replace(/(\.woff2?)\?v=\d+\b/g,'$1'));

for(const filename of readdirSync(source).filter(name=>/\.woff2?$/.test(name))){
  copyFileSync(join(source,filename),join(output,filename));
}
const licenses=Object.fromEntries(readdirSync(join(source,'font-licenses')).sort().map(name=>
  [name,read(join('font-licenses',name))]
));
put('font-licenses.json',JSON.stringify(licenses,null,2)+'\n');
console.log(output);
