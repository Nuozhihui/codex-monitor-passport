import { createRequire } from 'node:module';
import { cpSync,mkdirSync,readFileSync,writeFileSync,readdirSync,existsSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const require=createRequire(import.meta.url);const {build}=require('esbuild');const root=process.cwd();const release=path.join(root,'releases','CodexMonitor-win-x64');mkdirSync(path.join(release,'service'),{recursive:true});
await build({entryPoints:[path.join(root,'backend/src/main.ts')],outfile:path.join(release,'service/main.mjs'),bundle:true,platform:'node',target:'node24',format:'esm',external:['better-sqlite3'],banner:{js:"import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);"},logLevel:'warning'});
for(const name of ['better-sqlite3','bindings','file-uri-to-path']){
  const packageFile=require.resolve(name+'/package.json',{paths:[path.dirname(require.resolve('better-sqlite3/package.json'))]});const directory=path.dirname(packageFile);
  cpSync(directory,path.join(release,'node_modules',name),{recursive:true,filter:file=>!file.includes(`${path.sep}deps${path.sep}`)&&!file.includes(`${path.sep}src${path.sep}`)&&!file.endsWith('.obj')&&!file.endsWith('.pdb')});
}
mkdirSync(path.join(release,'runtime'),{recursive:true});cpSync(process.execPath,path.join(release,'runtime/node.exe'));
for(const name of ['dist','scripts','shared'])cpSync(path.join(root,name),path.join(release,name),{recursive:true,filter:p=>!p.endsWith('.ts')});
for(const name of ['启动监控客户端.cmd','停止监控服务.cmd','启动托盘.cmd','README.md','PROTOCOL.md','HANDHELD_PROTOCOL.md','CAPABILITIES.md','VALIDATION.md','UI-AUDIT.md'])cpSync(path.join(root,name),path.join(release,name));
writeFileSync(path.join(release,'package.json'),JSON.stringify({name:'codex-monitor-portable',version:'1.0.0',type:'module',private:true}));
const notices=path.join(release,'licenses');mkdirSync(notices,{recursive:true});const packages:any[]=[];
for(const entry of readdirSync(path.join(root,'node_modules','.pnpm'),{withFileTypes:true})){
  if(!entry.isDirectory())continue;const modules=path.join(root,'node_modules','.pnpm',entry.name,'node_modules');if(!existsSync(modules))continue;
  const collect=(directory:string)=>{const file=path.join(directory,'package.json');if(!existsSync(file))return;try{const p=JSON.parse(readFileSync(file,'utf8'));const id=(p.name+'-'+p.version).replaceAll('/','_');packages.push({name:p.name,version:p.version,license:p.license});for(const n of readdirSync(directory))if(/^(licen[cs]e|copying|notice)(\.|$)/i.test(n))try{cpSync(path.join(directory,n),path.join(notices,id+'-'+n));}catch{}}catch{}};
  for(const child of readdirSync(modules,{withFileTypes:true})){if(!child.isDirectory()||child.isSymbolicLink())continue;const dir=path.join(modules,child.name);if(child.name.startsWith('@'))for(const p of readdirSync(dir,{withFileTypes:true})){if(p.isDirectory()&&!p.isSymbolicLink())collect(path.join(dir,p.name));}else collect(dir);}
}
if(existsSync(path.join(root,'licenses','NODE_LICENSE.txt')))cpSync(path.join(root,'licenses','NODE_LICENSE.txt'),path.join(notices,'NODE_LICENSE.txt'));
writeFileSync(path.join(release,'THIRD_PARTY_NOTICE.json'),JSON.stringify({runtime:process.version,packages},null,2));
cpSync(path.join(root,'pnpm-lock.yaml'),path.join(release,'pnpm-lock.yaml'));
cpSync(path.join(root,'..','docs'),path.join(release,'docs'),{recursive:true});
for(const name of ['README.md','VALIDATION.md']){const file=path.join(release,name);writeFileSync(file,readFileSync(file,'utf8').replaceAll('(../docs/','(docs/'));}
writeFileSync(path.join(release,'release-manifest.json'),JSON.stringify({suiteVersion:'v1.3.0',desktopVersion:'1.0.0',runtime:process.version,platform:process.platform,architecture:process.arch,pairedFirmware:'codex-handheld-1.3.0',personalRuntimeDataIncluded:false},null,2));
const zip=release+'.zip';mkdirSync(path.join(root,'data'),{recursive:true});const compressScript=path.join(root,'data','compress-release.ps1');
writeFileSync(compressScript,`param([string]$Source,[string]$Destination)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$sourcePath=(Resolve-Path -LiteralPath $Source).Path.TrimEnd('\\')
$prefix=[IO.Path]::GetFileName($sourcePath)
$stream=[IO.File]::Open($Destination,[IO.FileMode]::Create)
$archive=New-Object IO.Compression.ZipArchive($stream,[IO.Compression.ZipArchiveMode]::Create)
try {
  foreach($entry in @(Get-ChildItem -LiteralPath $sourcePath -Force | Where-Object { $_.Name -notin @('data','.access-key','runtime.json','tray.json') })) {
    $files=if($entry.PSIsContainer){@(Get-ChildItem -LiteralPath $entry.FullName -File -Recurse)}else{@($entry)}
    foreach($file in $files){
      $relative=$file.FullName.Substring($sourcePath.Length+1).Replace('\\','/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,($prefix+'/'+$relative),[IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  }
}finally{$archive.Dispose();$stream.Dispose()}
`);
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',compressScript,'-Source',release,'-Destination',zip],{windowsHide:true,stdio:'inherit'});
console.log(zip);
