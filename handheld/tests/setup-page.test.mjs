import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../main/monitor/setup.html',import.meta.url),'utf8');
assert.equal((html.match(/__SETUP_TOKEN__/g)||[]).length,1);
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function fixture(responses){
 const elements=new Map(),timers=[],requests=[];
 for(const id of ['form','ssid','password','save','result','heading','status','address','password-toggle'])elements.set(id,{value:'',textContent:'',hidden:true,disabled:false,type:'password'});
 const context=vm.createContext({document:{getElementById:id=>elements.get(id)},TextEncoder,console,
  setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:()=>{timers.length=0;},
  fetch:async(path,options)=>{requests.push({path,options});const r=responses.shift();if(r instanceof Error)throw r;assert(r,'Unexpected fetch');return {ok:r.status<400,status:r.status,json:async()=>r.body};}});
 new vm.Script(script).runInContext(context);
 const get=id=>elements.get(id);
 const submit=async()=>{await get('form').onsubmit({preventDefault(){}});};
 const tick=async()=>{assert(timers.length);await timers.shift()();};
 return{get,submit,tick,requests,timers};
}
{
 const f=fixture([{status:200,body:{saved:true}},{status:200,body:{state:'retrying',message:'未找到 Wi-Fi'}},{status:200,body:{state:'connected',ip:'192.168.5.26'}}]);
 f.get('ssid').value='工作室';f.get('password').value='12345678';await f.submit();assert(f.get('save').disabled);
 assert.equal(f.requests[0].path,'/setup');assert.equal(f.requests[0].options.headers['X-Folo-Setup'],'__SETUP_TOKEN__');
 await f.tick();assert(f.get('status').textContent.includes('未找到'));assert.equal(f.timers.length,1);
 await f.tick();assert.equal(f.get('heading').textContent,'连接成功');assert.equal(f.get('address').href,'http://192.168.5.26/');
 assert(f.get('status').textContent.includes('手机切回'));assert.equal(f.get('password').value,'');assert(!f.get('address').hidden);assert(!f.get('save').disabled);
}
{
 const f=fixture([]);f.get('ssid').value='中'.repeat(11);f.get('password').value='12345678';await f.submit();assert.equal(f.requests.length,0);assert(f.get('status').textContent.includes('32 字节'));
}
{
 const f=fixture([{status:403}]);f.get('ssid').value='Office';f.get('password').value='12345678';await f.submit();assert(!f.get('save').disabled);assert(f.get('status').textContent.includes('配网窗口'));
}
{
 const f=fixture([{status:200},{status:200,body:{state:'connected',ip:'javascript:alert(1)'}}]);
 f.get('ssid').value='Open';await f.submit();await f.tick();assert(f.get('address').hidden);assert.equal(f.get('address').href,undefined);
}
{
 const f=fixture([{status:200},new Error('热点连接断开')]);f.get('ssid').value='Open';await f.submit();await f.tick();assert(!f.get('save').disabled);assert(f.get('status').textContent.includes('热点连接断开'));
}
console.log('PASS: setup page real JavaScript: UTF-8 limits, token header, retry → success with actual IP, credential clearing, revoked window, unsafe address and network failure');
