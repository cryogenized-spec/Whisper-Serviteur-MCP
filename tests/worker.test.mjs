import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import worker from '../src/worker.js';

const ORIGIN = 'https://whisper-serviteur-mcp-staging.cryogenized.workers.dev';
const key = 'A'.repeat(44);
const hash = x => createHash('sha256').update(x).digest('base64url');
const user = { id:'user-1', name:'Test administrator', role:'admin', revoked:0, key_hash:hash(key) };

function fixture() {
 const users = new Map([[user.id,user]]);
 const clients = new Map(), codes = new Map(), tokens = new Map(), jobs = new Map(), chunks = new Map(), audio = new Map();
 let modelCalls=0;
 const chunkKey=(id,i)=>id+':'+i;
 function entry(sql,args) {
  return {
   async first(){
    if(sql.startsWith('SELECT u.id,u.name,u.role FROM tokens')) {
     const t=tokens.get(args[0]);return t&&t.kind==='access'&&t.expires>Date.now()/1000?{id:user.id,name:user.name,role:user.role}:null;
    }
    if(sql.startsWith('SELECT id,name,role FROM users'))return args[0]===user.key_hash?{id:user.id,name:user.name,role:user.role}:null;
    if(sql.startsWith('SELECT j.user_id FROM jobs')){const j=jobs.get(args[0]);return j&&j.upload_hash===args[1]&&j.upload_expires>Date.now()/1000?{user_id:j.user_id}:null}
    if(sql.startsWith('SELECT * FROM jobs WHERE')){const j=jobs.get(args[0]);return j&&(args.length===1||j.user_id===args[1])?{...j}:null}
    if(sql.startsWith('SELECT status FROM job_chunks')){const p=chunks.get(chunkKey(args[0],args[1]));return p?{status:p.status}:null}
    if(sql.startsWith('SELECT * FROM job_chunks'))return {...chunks.get(chunkKey(args[0],args[1]))};
    if(sql.startsWith('SELECT part_index FROM job_chunks')){const a=[...chunks.values()].find(x=>x.job_id===args[0]&&['uploaded','failed'].includes(x.status));return a?{part_index:a.part_index}:null}
    if(sql.startsWith('UPDATE job_chunks SET status=')){
      const type=sql.match(/SET status='(\w+)'/)?.[1],j=args.includes(undefined)?null:args.find(x=>jobs.has(x));
      const i=type==='uploading'?args[2]:args[2];
      const p=chunks.get(chunkKey(j,i));
      if(!p)return null;
      if(type==='uploading'&&p.status!=='awaiting_upload')return null;
      if(type==='processing'&&!['uploaded','failed'].includes(p.status))return null;
      p.status=type;p.updated=Date.now()/1000;return {part_index:i};
    }
    if(sql.startsWith('SELECT redirects FROM clients')){const c=clients.get(args[0]);return c?{redirects:JSON.stringify(c.redirects)}:null}
    if(sql.startsWith('DELETE FROM codes')){const c=codes.get(args[0]);if(!c||c.client_id!==args[1]||c.redirect_uri!==args[2]||c.challenge!==args[3])return null;codes.delete(args[0]);return {user_id:c.user_id}}
    if(sql.startsWith('SELECT id FROM users'))return users.has(args[0])?{id:args[0]}:null;
    if(sql.startsWith("UPDATE jobs SET status='uploading'")){
      const j=jobs.get(args[1]);if(!j||j.status!=='awaiting_upload')return null;
      Object.assign(j,{status:'uploading',updated:args[0]});return {id:j.id};
    }
    if(sql.startsWith("UPDATE jobs SET status='processing',attempt=")){
      const j=jobs.get(args[2]);if(!j||!['uploaded','failed'].includes(j.status))return null;
      Object.assign(j,{status:'processing',attempt:args[0],updated:args[1],error:null});return {id:j.id};
    }
    if(sql.startsWith('UPDATE jobs SET status=')){return null}
    throw Error('Unhandled first SQL: '+sql);
   },
   async all(){
    if(sql.startsWith('SELECT part_index,status,bytes,sha256,duration_seconds'))return {results:[...chunks.values()].filter(x=>x.job_id===args[0]).sort((a,b)=>a.part_index-b.part_index).map(x=>({...x}))};
    if(sql.startsWith('SELECT part_index,status,bytes,transcript,segments'))return {results:[...chunks.values()].filter(x=>x.job_id===args[0]).sort((a,b)=>a.part_index-b.part_index).map(x=>({...x}))};
    if(sql.startsWith('SELECT part_index,status FROM job_chunks'))return {results:[...chunks.values()].filter(x=>x.job_id===args[0])};
    if(sql.startsWith('SELECT id,name,status,created'))return {results:[...jobs.values()].filter(x=>x.user_id===args[0])};
    throw Error('Unhandled all SQL: '+sql);
   },
   async run(){
    if(sql.startsWith('INSERT INTO clients')){clients.set(args[0],{redirects:JSON.parse(args[1])});return {success:true}}
    if(sql.startsWith('INSERT INTO codes')){codes.set(args[0],{user_id:args[1],client_id:args[2],redirect_uri:args[3],challenge:args[4]});return {success:true}}
    if(sql.startsWith('INSERT INTO tokens')){tokens.set(args[0],{user_id:args[1],client_id:args[2],kind:args[3],expires:args[4]});return {success:true}}
    if(sql.startsWith('INSERT INTO jobs')){const [id,user_id,name,status,created,updated,language,upload_hash,upload_expires]=args;jobs.set(id,{id,user_id,name,status,created,updated,language,upload_hash,upload_expires});return {success:true}}
    if(sql.startsWith('INSERT INTO job_chunks')){const [job_id,part_index,status,updated]=args;chunks.set(chunkKey(job_id,part_index),{job_id,part_index,status,updated});return {success:true}}
    if(sql.startsWith('UPDATE job_chunks SET status=')){
      const j=sql.includes('bytes=?,sha256=?')?args[3]:sql.includes('transcript=?,segments=?')?args[5]:sql.includes('error=?,updated=?')?args[2]:null;
      const i=sql.includes('bytes=?,sha256=?')?args[4]:sql.includes('transcript=?,segments=?')?args[6]:sql.includes('error=?,updated=?')?args[3]:null;
      const part=chunks.get(chunkKey(j,i));if(!part)throw Error('Missing chunk update '+sql);
      if(sql.includes("status='uploaded'"))Object.assign(part,{status:'uploaded',bytes:args[0],sha256:args[1],updated:args[2]});
      if(sql.includes("status='completed'"))Object.assign(part,{status:'completed',transcript:args[0],segments:args[1],vtt:args[2],duration_seconds:args[3],updated:args[4]});
      if(sql.includes("status='failed'"))Object.assign(part,{status:'failed',error:args[0],updated:args[1]});
      return {success:true};
    }
    if(sql.startsWith('UPDATE jobs SET upload_hash=')){
      const j=jobs.get(args[3]);if(!j||j.user_id!==args[4])throw Error('Missing owned job for rotation');
      j.upload_hash=args[0];j.upload_expires=args[1];j.updated=args[2];return {success:true};
    }
    if(sql.startsWith('UPDATE jobs SET status=')){
      const id=sql.includes("bytes=?,transcript=?,segments=?")?args[4]:sql.includes("bytes=?,sha256=?")?args[3]:sql.includes("transcript=?,segments=?,vtt=?")?args[4]:sql.includes("error=?,updated=?")?args[2]:args[1];
      const j=jobs.get(id);if(!j)throw Error('Missing job update');
      if(sql.includes("bytes=?,transcript=?,segments=?"))Object.assign(j,{status:'completed',bytes:args[0],transcript:args[1],segments:args[2],vtt:null,updated:args[3]});
      else if(sql.startsWith("UPDATE jobs SET status='uploaded'"))Object.assign(j,{status:'uploaded',bytes:args[0],sha256:args[1],updated:args[2],error:null});
      else if(sql.startsWith("UPDATE jobs SET status='completed'"))Object.assign(j,{status:'completed',transcript:args[0],segments:args[1],vtt:args[2],updated:args[3],error:null});
      else if(sql.startsWith("UPDATE jobs SET status='awaiting_upload'"))Object.assign(j,{status:'awaiting_upload',updated:args[0]});
      else if(sql.startsWith("UPDATE jobs SET status='failed'"))Object.assign(j,{status:'failed',error:args[0],updated:args[1]});
      else Object.assign(j,{status:'processing_parts',updated:args[0]});
      return {success:true};
    }
    if(sql.startsWith('DELETE FROM job_chunks')){for(const [k,p] of chunks){if(p.job_id===args[0])chunks.delete(k)}return {success:true}}
    if(sql.startsWith('DELETE FROM jobs')){jobs.delete(args[0]);return {success:true}}
    throw Error('Unhandled run SQL: '+sql);
   }
  }
 }
 const DB={
  prepare(sql){return {bind(...args){return entry(sql,args)}}},
  async batch(prepared){for(const p of prepared)await p.run();return []}
 };
 const AUDIO={
  async put(k,value){audio.set(k,value)},
  async get(k){const v=audio.get(k);return v?.buffer??null},
  async delete(k){audio.delete(k)}
 };
 const AI={async run(){modelCalls++;return {text:'Recorded part '+modelCalls,segments:[{start:0,end:2,text:'part '+modelCalls}],vtt:'WEBVTT\n',transcription_info:{duration:2}}}};
 return {env:{DB,AUDIO,AI},db:{jobs,chunks,clients,tokens,audio},modelCalls:()=>modelCalls};
}
const req=(path,init={})=>new Request(ORIGIN+path,init);
const data=async r=>r.json();

test('health, OAuth discovery and protected MCP response',async()=>{
 const {env}=fixture();
 const h=await data(await worker.fetch(req('/health'),env));
 assert.equal(h.version,'0.3.0');
 const meta=await data(await worker.fetch(req('/.well-known/oauth-authorization-server'),env));
 assert.equal(meta.code_challenge_methods_supported[0],'S256');
 assert.ok(meta.registration_endpoint.endsWith('/register'));
 const unauth=await worker.fetch(req('/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),env);
 assert.equal(unauth.status,401);
 assert.match(unauth.headers.get('WWW-Authenticate'),/oauth-protected-resource/);
 const invalid=await worker.fetch(req('/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:['http://bad.example/cb']})}),env);
 assert.equal(invalid.status,400);
});

test('PKCE authorization-code exchange grants bearer MCP tools',async()=>{
 const {env}=fixture(),cb='http://127.0.0.1:5555/callback';
 const reg=await data(await worker.fetch(req('/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:[cb]})}),env));
 const verifier='v'.repeat(48),challenge=hash(verifier),cid=reg.client_id;
 const qs=new URLSearchParams({client_id:cid,response_type:'code',redirect_uri:cb,code_challenge:challenge,code_challenge_method:'S256',state:'nonce',resource:ORIGIN+'/mcp'});
 const authPage=await worker.fetch(req('/authorize?'+qs),env);
 assert.equal(authPage.status,200);
 assert.match(await authPage.text(),/Connect Whisper Serviteur/);
 const authPost=await worker.fetch(req('/authorize',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...Object.fromEntries(qs),access_key:key})}),env);
 assert.equal(authPost.status,303);
 const dest=new URL(authPost.headers.get('Location'));
 assert.equal(dest.searchParams.get('state'),'nonce');
 const token=await worker.fetch(req('/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:cid,redirect_uri:cb,code:dest.searchParams.get('code'),code_verifier:verifier})}),env);
 assert.equal(token.status,200);
 const access=(await data(token)).access_token;
 const mcp=await data(await worker.fetch(req('/mcp',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),env));
 assert.equal(mcp.result.tools.length,15);
});

test('two pre-encoded audio parts upload, transcribe and merge',async()=>{
 const {env,db,modelCalls}=fixture();
 const created=await worker.fetch(req('/api/jobs',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({name:'Meeting',part_count:2})}),env);
 assert.equal(created.status,201);
 const job=await data(created);assert.equal(job.part_count,2);
 const uploadKey=new URL(job.upload_url).hash.slice(1),id=job.job_id;
 assert.equal(db.jobs.get(id)?.user_id,user.id,'created job must be owned by test user');
 const m=await worker.fetch(req('/api/jobs/'+id+'/parts',{headers:{Authorization:'Bearer '+uploadKey}}),env);
 assert.equal(m.status,200,'manifest: '+await m.text());
 const wav=new Uint8Array(44+4000); // valid payload shape for storage-path smoke, AI is mocked
 const base='/api/jobs/'+id+'/parts/';
 for(let i=0;i<2;i++){
  const up=await worker.fetch(req(base+i+'/upload',{method:'POST',headers:{Authorization:'Bearer '+uploadKey},body:wav}),env);
  assert.equal(up.status,200,await up.text());
  const part=await data(await worker.fetch(req(base+i+'/process',{method:'POST',headers:{Authorization:'Bearer '+uploadKey}}),env));
  assert.equal(part.status,'completed');
 }
 assert.equal(modelCalls(),2);
 assert.equal(db.jobs.get(id).status,'completed');
 assert.equal(db.jobs.get(id).transcript,'Recorded part 1\n\nRecorded part 2');
 const manifest=await data(await worker.fetch(req('/api/jobs/'+id+'/parts',{headers:{Authorization:'Bearer '+uploadKey}}),env));
 assert.equal(manifest.parts.length,2);
 assert.ok(manifest.parts.every(p=>p.status==='completed'));
});

test('lost upload URL recovery rotates the capability and preserves job ownership',async()=>{
 const {env}=fixture();
 const created=await data(await worker.fetch(req('/api/jobs',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({name:'Resumable recording',part_count:2})}),env));
 const id=created.job_id,oldKey=new URL(created.upload_url).hash.slice(1);
 const page=await worker.fetch(req('/upload/'+id),env);
 assert.equal(page.status,200);
 assert.match(await page.text(),/sessionStorage\.setItem/);
 const bad=await worker.fetch(req('/api/jobs/'+id+'/renew-upload',{method:'POST',headers:{Authorization:'Bearer '+'B'.repeat(44)}}),env);
 assert.equal(bad.status,401,'only an authenticated owner may renew links');
 const recovered=await data(await worker.fetch(req('/api/jobs/'+id+'/renew-upload',{method:'POST',headers:{Authorization:'Bearer '+key}}),env));
 assert.equal(recovered.previous_link_revoked,true);
 const newKey=new URL(recovered.upload_url).hash.slice(1);
 assert.notEqual(newKey,oldKey);
 assert.equal((await worker.fetch(req('/api/jobs/'+id+'/parts',{headers:{Authorization:'Bearer '+oldKey}}),env)).status,401);
 assert.equal((await worker.fetch(req('/api/jobs/'+id+'/parts',{headers:{Authorization:'Bearer '+newKey}}),env)).status,200);
 const command=await data(await worker.fetch(req('/mcp',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'renew_upload_link',arguments:{job_id:id}}})}),env));
 const third=JSON.parse(command.result.content[0].text);
 assert.notEqual(new URL(third.upload_url).hash.slice(1),newKey);
 assert.equal((await worker.fetch(req('/api/jobs/'+id+'/parts',{headers:{Authorization:'Bearer '+newKey}}),env)).status,401);
 assert.equal((await worker.fetch(req('/api/jobs/'+id+'/parts',{headers:{Authorization:'Bearer '+new URL(third.upload_url).hash.slice(1)}}),env)).status,200);
});

test('browser uploader and home recovery scripts parse as JavaScript',async()=>{
 const {env}=fixture();
 for(const path of ['/','/upload/00000000-0000-4000-8000-000000000000']){
  const res=await worker.fetch(req(path),env);
  assert.equal(res.status,200);
  const document=await res.text();
  const script=document.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script,'missing inline browser JavaScript at '+path);
  assert.doesNotThrow(()=>new Script(script[1]),'invalid browser JavaScript at '+path);
 }
});

function storedZip(files){
 const enc=new TextEncoder(),items=[];let total=0;
 for(const [name,bytes] of files){
  const n=enc.encode(name),h=new Uint8Array(30),v=new DataView(h.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint32(18,bytes.length,true);
  v.setUint32(22,bytes.length,true);v.setUint16(26,n.length,true);
  items.push(h,n,bytes);total+=h.length+n.length+bytes.length;
 }
 const b=new Uint8Array(total);let o=0;for(const x of items){b.set(x,o);o+=x.length}return b;
}
test('private signed ZIP import uploads pre-encoded parts and protects internal addresses',async()=>{
 const {env,db}=fixture();
 const job=await data(await worker.fetch(req('/api/jobs',{
  method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify({name:'Direct Cloud Import',part_count:2})
 }),env));
 const url='https://sdmntprcentralindia.oaiusercontent.com/files/random/raw?sig=private-token';
 const payload=storedZip([['part_00.m4a',new Uint8Array(200)],['part_01.m4a',new Uint8Array(200)]]);
 const oldFetch=globalThis.fetch;
 globalThis.fetch=async(u,options)=>{assert.equal(u,url);assert.equal(options.redirect,'follow');return new Response(payload,{status:200,headers:{'Content-Length':String(payload.length)}})};
 try {
  const api='/api/jobs/'+job.job_id+'/import-archive';
  const bad=await worker.fetch(req(api,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({source_url:'http://127.0.0.1/secrets'})}),env);
  assert.equal(bad.status,400);
  const unauthorized=await worker.fetch(req(api,{method:'POST',headers:{Authorization:'Bearer '+'C'.repeat(44),'Content-Type':'application/json'},body:JSON.stringify({source_url:url})}),env);
  assert.equal(unauthorized.status,401);
  const response=await worker.fetch(req(api,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({source_url:url})}),env);
  assert.equal(response.status,200,await response.clone().text());
  const imported=await data(response);
  assert.equal(imported.imported,2);
  assert.equal(db.chunks.get(job.job_id+':0').status,'uploaded');
  assert.equal(db.chunks.get(job.job_id+':1').status,'uploaded');
  const again=await data(await worker.fetch(req(api,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({source_url:url})}),env));
  assert.equal(again.imported,0,'already-uploaded chunks must not be overwritten');
  const page=await worker.fetch(req('/import/'+job.job_id),env);
  assert.equal(page.status,200);
  assert.match(await page.text(),/Signed private ZIP link/);
 }finally{globalThis.fetch=oldFetch}
});


test('native ChatGPT attachment metadata, existing-job import, and URL validation',async()=>{
 const {env,db,modelCalls}=fixture();
 const rpc=async(method,params)=>data(await worker.fetch(req('/mcp',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),env));
 const tools=(await rpc('tools/list')).result.tools;
 const t=tools.find(x=>x.name==='transcribe_attachment');
 assert.deepEqual(t._meta['openai/fileParams'],['file']);
 assert.deepEqual(t.inputSchema.properties.file.required,['download_url','file_id']);
 assert.deepEqual(Object.keys(t.inputSchema.properties.file.properties).sort(),['download_url','file_id','file_name','mime_type']);
 const call=async a=>(await rpc('tools/call',{name:'transcribe_attachment',arguments:a})).result;
 const job=await data(await worker.fetch(req('/api/jobs',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({name:'Existing meeting'})}),env));
 const file={download_url:'https://files.oaiusercontent.com/file-test?sig=temporary',file_id:'file-test',file_name:'meeting.m4a',mime_type:'audio/mp4'};
 const oldFetch=globalThis.fetch;let downloads=0;
 const payload=new Uint8Array(300);
 globalThis.fetch=async(u,opts)=>{downloads++;assert.equal(u,file.download_url);assert.equal(opts.redirect,'manual');return new Response(payload,{headers:{'Content-Type':'audio/mp4','Content-Length':String(payload.length)}})};
 try{
  const bad=await call({file:{...file,download_url:'https://files.oaiusercontent.com.attacker.example/'}});
  assert.equal(bad.isError,true);assert.equal(downloads,0);
  const badOwner=await call({file,job_id:'unknown-job'});
  assert.equal(badOwner.isError,true);assert.equal(downloads,0);
  const result=JSON.parse((await call({file,job_id:job.job_id})).content[0].text);
  assert.equal(result.job_id,job.job_id);assert.equal(result.status,'completed');assert.equal(modelCalls(),1);
  assert.equal(db.jobs.get(job.job_id).transcript,'Recorded part 1');
  const repeated=JSON.parse((await call({file,job_id:job.job_id})).content[0].text);
  assert.equal(repeated.status,'completed');assert.equal(downloads,1);assert.equal(modelCalls(),1);
  const azureFile={...file,download_url:'https://oaisdmntprindiasocentral.blob.core.windows.net/attachments/test?sig=temporary'};
  globalThis.fetch=async(u,opts)=>{downloads++;assert.equal(u,azureFile.download_url);assert.equal(opts.redirect,'manual');return new Response(payload,{headers:{'Content-Type':'audio/mp4','Content-Length':String(payload.length)}})};
  assert.equal((await call({file:{...file,download_url:'https://other.blob.core.windows.net/test'}})).isError,true);
  const fresh=JSON.parse((await call({file:azureFile})).content[0].text);
  assert.equal(fresh.status,'completed');assert.notEqual(fresh.job_id,job.job_id);assert.equal(modelCalls(),2);
  globalThis.fetch=async()=>new Response(null,{status:302,headers:{Location:'https://127.0.0.1/private'}});
  assert.equal((await call({file})).isError,true);
  globalThis.fetch=async()=>new Response(payload,{headers:{'Content-Length':String(26*1024*1024)}});
  assert.equal((await call({file})).isError,true);
  globalThis.fetch=async()=>new Response('expired',{status:403});
  assert.equal((await call({file})).isError,true);
  assert.equal(db.jobs.size,2,'failed download must not create a new job');
 }finally{globalThis.fetch=oldFetch}
});
