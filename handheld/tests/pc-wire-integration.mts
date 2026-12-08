import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomBytes,randomUUID} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
const pcRoot=process.argv[2];
assert(pcRoot,'Provide the existing CodexMonitor checkout path');
const {deviceRequest,signature,discoverySchema,pairStatusSchema}=await import(pathToFileURL(pcRoot+'/backend/src/services/handheld-wire.ts').href);
const core=spawn(fileURLToPath(new URL('../build-host/lan_harness.exe',import.meta.url)),[],{stdio:['pipe','pipe','inherit']});
let awaiting: ((v:any)=>void)|undefined;
createInterface({input:core.stdout}).on('line',line=>{const cb=awaiting;awaiting=undefined;cb?.(JSON.parse(line));});
async function command(message:any){assert(!awaiting);return new Promise<any>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Native core timeout')),2000);awaiting=v=>{clearTimeout(timer);resolve(v);};core.stdin.write(JSON.stringify({...message,now:1000})+'\n');});}
const server=http.createServer(async(req,res)=>{
  try {
    const chunks:Buffer[]=[];for await(const b of req)chunks.push(b);
    const r=await command({method:req.method,target:req.url,raw:Buffer.concat(chunks).toString('utf8'),signature:req.headers['x-folo-signature']||''});
    res.writeHead(r.status,{'Content-Type':'application/json',...(r.signature?{'X-Folo-Signature':r.signature}:{})});res.end(r.raw);
  }catch{res.writeHead(500);res.end('{}');}
});
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
const endpoint={address:'127.0.0.1',port:(server.address() as any).port};
const secret=randomBytes(32).toString('hex'),pcId=randomUUID(),requestId=randomUUID(),deviceId='passport_aabbccddeeff';
const base={protocol:'folotoy-codex-lan',version:1};
try {
  const discovery=await command({action:'discover',raw:JSON.stringify({...base,type:'discovery.request',pcId,nonce:'c'.repeat(32),supportedVersions:[2,1]})});
  assert(discovery.ok);discoverySchema.parse(JSON.parse(discovery.raw));
  const pair={...base,type:'pair.request',pcId,pcName:'中文测试电脑',requestId,deviceId,code:'382641',secret,expiresIn:120};
  const initial=await deviceRequest(endpoint,'POST','/folo/v1/pairings',pair,secret);
  pairStatusSchema.parse(initial.data);
  assert.equal(initial.status,202);assert.equal(initial.data.state,'pending');
  let poll=await deviceRequest(endpoint,'GET',`/folo/v1/pairings/${requestId}?pcId=${pcId}`,undefined,secret);assert.equal(poll.data.state,'pending');
  const challengePath=`/folo/v1/challenge?pairingId=${requestId}&pcId=${pcId}&requestNonce=${'a'.repeat(32)}`;
  await assert.rejects(deviceRequest(endpoint,'GET',challengePath,undefined,secret));
  assert.equal((await command({action:'approve'})).ok,true);
  poll=await deviceRequest(endpoint,'GET',`/folo/v1/pairings/${requestId}?pcId=${pcId}`,undefined,secret);assert.equal(poll.data.state,'approved');assert.equal(poll.data.pairingId,requestId);
  const challenge=await deviceRequest(endpoint,'GET',challengePath,undefined,secret);assert.equal(challenge.data.requestNonce,'a'.repeat(32));assert.equal(challenge.data.nonce.length,64);
  assert.equal(challenge.data.capabilities.limits.maxTasks,8);
  const capabilityPath=`/folo/v1/capabilities?pairingId=${requestId}&pcId=${pcId}&requestNonce=${'b'.repeat(32)}`;
  const caps=await deviceRequest(endpoint,'GET',capabilityPath,undefined,secret);
  assert.equal(caps.data.type,'device.capabilities');assert.equal(caps.data.requestNonce,'b'.repeat(32));assert.deepEqual(caps.data.supportedVersions,[1]);assert(caps.data.taskFields.includes('progress'));
  const snapshot={generatedAt:Date.now(),sourceSequence:1234,counts:{total:1,running:1,waiting:0},selectionMissing:false,privacy:{includeText:true,includePaths:false,includeOutputs:false},tasks:[{id:randomUUID(),title:'局域网固件同步测试',status:'RUNNING',rawStatus:'RUNNING',progress:'使用电脑端真实请求函数和手持端 C 核心交叉验证',tokens:null,usage:null}]};
  const packet={...base,type:'sync.snapshot',pcId,pairingId:requestId,deviceId,packetId:randomUUID(),nonce:challenge.data.nonce,sentAt:Date.now(),expiresInMs:180000,snapshot};
  await assert.rejects(deviceRequest(endpoint,'POST','/folo/v1/sync',packet,randomBytes(32).toString('hex')));
  const ack=await deviceRequest(endpoint,'POST','/folo/v1/sync',packet,secret);assert.equal(ack.data.type,'sync.ack');assert.equal(ack.data.packetId,packet.packetId);assert.equal(ack.data.accepted,true);
  await assert.rejects(deviceRequest(endpoint,'POST','/folo/v1/sync',packet,secret));
  const extendedChallenge=await deviceRequest(endpoint,'GET',challengePath,undefined,secret);
  const extended={...packet,nonce:extendedChallenge.data.nonce,packetId:randomUUID(),schema:{major:1,minor:12},requiredFeatures:['snapshot.v1','status.unknown'],futureField:{count:123},snapshot:{...snapshot,tasks:[{...snapshot.tasks[0],status:'QUEUED',futureMetric:1}]}};
  const extendedAck=await deviceRequest(endpoint,'POST','/folo/v1/sync',extended,secret);assert.equal(extendedAck.data.accepted,true);assert.equal(extendedAck.data.unknownStatuses,1);
  const next=await deviceRequest(endpoint,'GET',challengePath,undefined,secret);
  const revoke={...base,type:'pair.revoke',pcId,pairingId:requestId,deviceId,packetId:randomUUID(),nonce:next.data.nonce};
  const revoked=await deviceRequest(endpoint,'POST','/folo/v1/unpair',revoke,secret);assert.equal(revoked.data.type,'pair.revoked');
  await assert.rejects(deviceRequest(endpoint,'GET',challengePath,undefined,secret));
  console.log('PASS: production CodexMonitor HTTP/signing client ↔ native firmware C core: legacy schemas, pending/physical decision, Chinese UTF-8, challenge, signed capability query, additive fields/minor/new status, TTL, HMAC, replay, revoke');
} finally {server.close();core.stdin.end();core.kill();}
