import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

type Directive={name:string;args:string[];children?:Directive[]};
const source=readFileSync(new URL('../../nginx.conf',import.meta.url),'utf8');

// A structural policy check, not a substitute for `nginx -t`. Quoted regexes
// contain braces, so split by nginx tokens rather than matching blocks by `{`.
function parse(text:string):Directive[]{
  const tokens=(text.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\n]*|[{};]|[^\s{};]+/g)??[])
    .filter(token=>!token.startsWith('#'))
    .map(token=>/^['"]/.test(token)?token.slice(1,-1):token);
  let index=0;
  function scope(nested:boolean):Directive[]{
    const directives:Directive[]=[];
    while(index<tokens.length){
      const name=tokens[index++];
      if(name==='}'){
        if(!nested)throw Error('Unexpected closing brace');
        return directives;
      }
      const args:string[]=[];
      while(index<tokens.length&&![';','{','}'].includes(tokens[index]))args.push(tokens[index++]);
      const end=tokens[index++];
      if(end===';')directives.push({name,args});
      else if(end==='{')directives.push({name,args,children:scope(true)});
      else throw Error('Incomplete directive');
    }
    if(nested)throw Error('Unclosed block');
    return directives;
  }
  return scope(false);
}

const server=parse(source).find(item=>item.name==='server')!.children!;
const locations=server.filter(item=>item.name==='location');
const directives=(location:Directive|undefined,name:string)=>
  location?.children?.filter(item=>item.name===name)??[];
const value=(location:Directive|undefined,name:string)=>directives(location,name)[0]?.args;
const rootValue=(name:string)=>server.find(item=>item.name===name)?.args;
const effective=(location:Directive|undefined,name:string)=>value(location,name)??rootValue(name);
const named=(name:string)=>locations.find(location=>location.args[0]===name);

function locationFor(path:string):Directive{
  const exact=locations.find(location=>location.args[0]==='='&&location.args[1]===path);
  if(exact)return exact;
  const prefixes=locations.filter(location=>
    !['=','~','~*'].includes(location.args[0])&&!location.args[0].startsWith('@'))
    .filter(location=>path.startsWith(location.args[0]==='^~'?location.args[1]:location.args[0]))
    .sort((a,b)=>(b.args[0]==='^~'?b.args[1]:b.args[0]).length-(a.args[0]==='^~'?a.args[1]:a.args[0]).length);
  if(prefixes[0]?.args[0]==='^~')return prefixes[0];
  const regex=locations.find(location=>['~','~*'].includes(location.args[0])&&new RegExp(location.args[1],location.args[0]==='~*'?'i':'').test(path));
  return regex??prefixes[0];
}

function cachePolicy(location:Directive){
  return directives(location,'add_header').find(item=>item.args[0]==='Cache-Control')?.args??[];
}

describe('static build delivery policy',()=>{
  it('compresses static text with encoding negotiation, without media types',()=>{
    expect(rootValue('gzip')).toEqual(['on']);
    expect(rootValue('gzip_vary')).toEqual(['on']);
    expect(rootValue('gzip_min_length')).toEqual(['1024']);
    expect(rootValue('gzip_types')).toEqual(expect.arrayContaining(['text/css','application/javascript','application/manifest+json','image/svg+xml']));
    expect(rootValue('gzip_types')!.some(type=>/^(video\/|audio\/)|octet-stream|zip|pdf|image\/(jpeg|png|webp)/.test(type))).toBe(false);
    expect(source).not.toMatch(/proxy_cache|fastcgi_cache|proxy_set_header\s+Range|add_header\s+Accept-Ranges/);
  });

  it.each(['/assets/index-D1ab2C_d.js','/assets/index-B8x3e9Yz.css','/assets/Logo-1a2b3c4d.svg','/assets/workbox-window.prod.es5-DinO8cpW.js'])(
    'caches only the successful fingerprinted resource %s',path=>{
      const location=locationFor(path);
      expect(cachePolicy(location)).toEqual(['Cache-Control','public, max-age=31536000, immutable']);
      expect(value(location,'try_files')).toEqual(['$uri','=404']);
      expect(value(location,'error_page')).toEqual(['404','=','@asset_not_found']);
      expect(effective(location,'gzip')).toEqual(['on']);
    });

  it.each(['/assets/app.js','/assets/app-short.js','/assets/readme.json','/pwa-icon.svg'])(
    'does not pin a mutable or unhashed resource %s',path=>{
      expect(cachePolicy(locationFor(path)).join(' ')).not.toContain('immutable');
      expect(cachePolicy(locationFor(path)).join(' ')).not.toContain('31536000');
    });

  it('returns an uncached real 404 for missing assets instead of the SPA',()=>{
    const missing=named('@asset_not_found');
    expect(cachePolicy(missing!)).toEqual(['Cache-Control','no-store','always']);
    expect(value(missing,'return')).toEqual(['404']);
    expect(value(missing,'try_files')).toBeUndefined();
  });

  it.each(['/index.html','/sw.js','/registerSW.js','/manifest.webmanifest','/manifest.json','/workbox-17f3e7e3.js'])(
    'keeps release entry point %s fresh',path=>{
      const location=locationFor(path);
      expect(cachePolicy(location)).toEqual(['Cache-Control','no-cache, no-store, must-revalidate','always']);
      expect(value(location,'try_files')).toEqual(['$uri','=404']);
    });

  it.each(['/api','/api/metrics/weekly-report','/api/auth/session','/api/evidence/private.mp4'])(
    'neither compresses nor caches or serves the SPA for direct API path %s',path=>{
      const location=locationFor(path);
      expect(effective(location,'gzip')).toEqual(['off']);
      expect(cachePolicy(location)).toEqual(['Cache-Control','no-store','always']);
      expect(value(location,'return')).toEqual(['404']);
      expect(value(location,'try_files')).toBeUndefined();
    });

  it('retains SPA deep links and does not rewrite immutable asset misses to HTML',()=>{
    expect(value(locationFor('/learning/library/42'),'try_files')).toEqual(['$uri','$uri/','/index.html']);
    expect(value(locationFor('/assets/deleted-1234abcd.js'),'try_files')).toEqual(['$uri','=404']);
    expect(value(locationFor('/assets/deleted-1234abcd.js'),'error_page')).toEqual(['404','=','@asset_not_found']);
  });
});
