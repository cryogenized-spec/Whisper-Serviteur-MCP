import {Buffer} from "node:buffer";
const MODEL="@cf/openai/whisper-large-v3-turbo", MAX=25*1024*1024, TTL=86400, MAX_PARTS=48;
const now=()=>Math.floor(Date.now()/1000);
const random=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const hash=async v=>Buffer.from(await crypto.subtle.digest("SHA-256",typeof v==="string"?new TextEncoder().encode(v):v)).toString("base64url");
const json=(x,s=200,h={})=>new Response(JSON.stringify(x),{status:s,headers:{"Content-Type":"application/json","Cache-Control":"no-store",...h}});
const html=(x,s=200,callbackOrigin="")=>new Response(x,{status:s,headers:{"Content-Type":"text/html;charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'"+(callbackOrigin?" "+callbackOrigin:"")+"; base-uri 'none'; frame-ancestors 'none'"}});
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const page=(title,body)=>"<!doctype html><html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>"+esc(title)+"</title><style>body{font:16px system-ui;background:#10151d;color:#eaf0f8;max-width:620px;margin:36px auto;padding:16px}input,button,select{box-sizing:border-box;font:inherit;margin:10px 0;padding:12px;width:100%;border-radius:8px}button{background:#70b9ff;color:#102030;border:0}small{color:#b5c5d4}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#70b9ff}</style><h1>"+esc(title)+"</h1>"+body+"</html>";
const stmt=(e,q,...a)=>e.DB.prepare(q).bind(...a);
const first=(e,q,...a)=>stmt(e,q,...a).first();
const run=(e,q,...a)=>stmt(e,q,...a).run();
const all=async(e,q,...a)=>(await stmt(e,q,...a).all()).results;
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const bad=(error,error_description)=>json({error,error_description},400);
function redirectOK(v){try{const u=new URL(v);return !u.hash&&!u.username&&!u.password&&(u.protocol==="https:"||(u.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(u.hostname)))}catch{return false}}
async function userByKey(e,k){if(typeof k!=="string"||k.length<32||k.length>200)return null;return first(e,"SELECT id,name,role FROM users WHERE key_hash=? AND revoked=0",await hash(k))}
function rawBearer(r){return /^Bearer ([^\s]+)$/i.exec(r.headers.get("Authorization")||"")?.[1]||""}
async function user(e,r){const k=rawBearer(r);if(!k||k.length>200)return null;const h=await hash(k);return await first(e,"SELECT u.id,u.name,u.role FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=? AND t.kind='access' AND t.expires>? AND u.revoked=0",h,now())||await userByKey(e,k)}
function unauth(o){return json({error:"unauthorized"},401,{"WWW-Authenticate":'Bearer resource_metadata="'+o+'/.well-known/oauth-protected-resource/mcp", scope="transcription"'})}
async function validAuth(e,p,o){
 if(p.response_type!=="code"||p.code_challenge_method!=="S256"||!/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge||"")||!p.client_id||!p.redirect_uri||p.scope&&p.scope!=="transcription"||p.resource&&p.resource!==o+"/mcp")return false;
 const c=await first(e,"SELECT redirects FROM clients WHERE id=?",p.client_id);return c&&JSON.parse(c.redirects).includes(p.redirect_uri)
}
async function issueTokens(e,uid,cid){const a=random(),f=random(),t=now();await e.DB.batch([stmt(e,"INSERT INTO tokens VALUES(?,?,?,?,?)",await hash(a),uid,cid,"access",t+3600),stmt(e,"INSERT INTO tokens VALUES(?,?,?,?,?)",await hash(f),uid,cid,"refresh",t+30*TTL)]);return json({access_token:a,token_type:"Bearer",expires_in:3600,refresh_token:f,scope:"transcription"})}
async function oauth(e,r,u){
 const o=u.origin,p=u.pathname;
 if(p==="/.well-known/oauth-protected-resource"||p==="/.well-known/oauth-protected-resource/mcp")return json({resource:o+"/mcp",authorization_servers:[o],scopes_supported:["transcription"],bearer_methods_supported:["header"]});
 if(p==="/.well-known/oauth-authorization-server"||p==="/.well-known/oauth-authorization-server/mcp")return json({issuer:o,authorization_endpoint:o+"/authorize",token_endpoint:o+"/token",registration_endpoint:o+"/register",response_types_supported:["code"],grant_types_supported:["authorization_code","refresh_token"],token_endpoint_auth_methods_supported:["none"],code_challenge_methods_supported:["S256"],scopes_supported:["transcription"]});
 if(p==="/register"&&r.method==="POST"){
  const b=await r.json();if(!Array.isArray(b.redirect_uris)||!b.redirect_uris.length||b.redirect_uris.length>10||!b.redirect_uris.every(redirectOK)||b.token_endpoint_auth_method&&b.token_endpoint_auth_method!=="none")return bad("invalid_client_metadata","Public PKCE clients only");
  const id=random();await run(e,"INSERT INTO clients VALUES(?,?,?)",id,JSON.stringify(b.redirect_uris),now());
  return json({client_id:id,client_id_issued_at:now(),redirect_uris:b.redirect_uris,token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]},201)
 }
 if(p==="/authorize"&&(r.method==="GET"||r.method==="POST")){
  const a=Object.fromEntries(r.method==="GET"?u.searchParams:await r.formData());
  if(!await validAuth(e,a,o))return html(page("Invalid authorization request","Check the registered redirect and PKCE settings."),400);
  let error="";
  if(r.method==="POST"){
   const usr=await userByKey(e,a.access_key);
   if(usr){
    const code=random();await run(e,"INSERT INTO codes VALUES(?,?,?,?,?,?)",await hash(code),usr.id,a.client_id,a.redirect_uri,a.code_challenge,now()+300);
    const dest=new URL(a.redirect_uri);dest.searchParams.set("code",code);if(a.state!==undefined)dest.searchParams.set("state",a.state);return new Response(null,{status:303,headers:{Location:dest.href,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}})
   }error="<p>Invalid access key.</p>"
  }
  const hidden=["response_type","client_id","redirect_uri","code_challenge","code_challenge_method","state","scope","resource"].filter(k=>a[k]!==undefined).map(k=>'<input type="hidden" name="'+k+'" value="'+esc(a[k])+'">').join("");
  return html(page("Connect Whisper Serviteur",error+"<p>Authorize the client at <strong>"+esc(new URL(a.redirect_uri).origin)+"</strong> to read and manage your own recordings and transcripts.</p><form method=post action=/authorize>"+hidden+'<label>Personal access key<input type=password name=access_key required autocomplete=off></label><button>Authorize</button></form>'),200,new URL(a.redirect_uri).origin)
 }
 if(p==="/token"&&r.method==="POST"){
  const a=Object.fromEntries(await r.formData());if(a.resource&&a.resource!==o+"/mcp")return bad("invalid_target","Wrong resource");
  if(a.grant_type==="authorization_code"){
   if(!a.code||!a.client_id||!a.redirect_uri||!/^[A-Za-z0-9._~-]{43,128}$/.test(a.code_verifier||""))return bad("invalid_grant","Missing code or PKCE verifier");
   const row=await first(e,"DELETE FROM codes WHERE hash=? AND client_id=? AND redirect_uri=? AND challenge=? AND expires>? RETURNING user_id",await hash(a.code),a.client_id,a.redirect_uri,await hash(a.code_verifier),now());
   if(!row||!await first(e,"SELECT id FROM users WHERE id=? AND revoked=0",row.user_id))return bad("invalid_grant","Invalid or expired code");
   return issueTokens(e,row.user_id,a.client_id)
  }
  if(a.grant_type==="refresh_token"&&a.refresh_token&&a.client_id){
   const row=await first(e,"DELETE FROM tokens WHERE hash=? AND client_id=? AND kind='refresh' AND expires>? RETURNING user_id",await hash(a.refresh_token),a.client_id,now());
   if(!row||!await first(e,"SELECT id FROM users WHERE id=? AND revoked=0",row.user_id))return bad("invalid_grant","Invalid or expired refresh token");
   return issueTokens(e,row.user_id,a.client_id)
  }return bad("unsupported_grant_type","Use authorization_code or refresh_token")
 }return null
}
const summary=j=>({id:j.id,name:j.name,status:j.status,created:j.created,updated:j.updated,bytes:j.bytes,sha256:j.sha256,language:j.language,error:j.error});
async function own(e,id,uid){if(typeof id!=="string")fail("job_id required");const j=await first(e,"SELECT * FROM jobs WHERE id=? AND user_id=?",id,uid);if(!j)fail("Job not found",404);return j}

async function newJob(e,usr,a,o){
 const partCount=a.part_count==null?1:Number(a.part_count);
 if(!Number.isInteger(partCount)||partCount<1||partCount>MAX_PARTS)fail("part_count must be an integer from 1 to "+MAX_PARTS);
 const id=crypto.randomUUID(),k=random(),t=now(),name=String(a.name||"Meeting recording").slice(0,250),lang=a.language||null;
 if(lang!==null&&!/^[a-z]{2,3}$/.test(lang))fail("Use an ISO language code or omit for automatic detection");
 const q=stmt(e,"INSERT INTO jobs(id,user_id,name,status,created,updated,language,upload_hash,upload_expires) VALUES(?,?,?,?,?,?,?,?,?)",id,usr.id,name,partCount>1?"awaiting_parts":"awaiting_upload",t,t,lang,await hash(k),t+(partCount>1?TTL:3600));
 if(partCount>1){
  const entries=[q];
  for(let i=0;i<partCount;i++)entries.push(stmt(e,"INSERT INTO job_chunks(job_id,part_index,status,updated) VALUES(?,?,?,?)",id,i,"awaiting_upload",t));
  await e.DB.batch(entries);
 }else await q.run();
 return {job_id:id,status:partCount>1?"awaiting_parts":"awaiting_upload",part_count:partCount,upload_url:o+"/upload/"+id+"#"+k,expires_in:partCount>1?TTL:3600,max_bytes_per_part:MAX,requires_independently_playable_parts:partCount>1};
}

async function renewUpload(e,usr,j,o){
 if(j.status==="completed")fail("Transcription already completed",409);
 if(["processing","uploading"].includes(j.status))fail("Job is active; retry when the current operation finishes",409);
 if(!["awaiting_upload","uploaded","failed","awaiting_parts","processing_parts"].includes(j.status))fail("Job cannot be resumed in its current state",409);
 const key=random(),t=now();
 await run(e,"UPDATE jobs SET upload_hash=?,upload_expires=?,updated=? WHERE id=? AND user_id=?",await hash(key),t+TTL,t,j.id,usr.id);
 return {job_id:j.id,status:j.status,upload_url:o+"/upload/"+j.id+"#"+key,expires_in:TTL,previous_link_revoked:true};
}

const MAX_ARCHIVE_BYTES=70*1024*1024;
function trustedArchiveURL(value){
 let u;try{u=new URL(String(value))}catch{fail("Invalid secure archive URL")}
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash||!u.hostname.endsWith(".oaiusercontent.com")||!u.pathname.startsWith("/files/")||!u.searchParams.has("sig"))fail("Archive URL must be a signed private file link");
 return u.href;
}
async function importArchive(e,usr,j,urlValue){
 const parts=await all(e,"SELECT part_index,status FROM job_chunks WHERE job_id=? ORDER BY part_index",j.id);
 if(parts.length<2||!["awaiting_parts","processing_parts"].includes(j.status))fail("This job does not accept multipart audio archives",409);
 const source=trustedArchiveURL(urlValue);
 let response;
 try{response=await fetch(source,{method:"GET",redirect:"follow",headers:{"Accept":"application/zip"},signal:AbortSignal.timeout(120000)})}catch(err){const type=String(err?.name||"Error").replace(/[^A-Za-z]/g,"").slice(0,30),detail=String(err?.message||"unknown").replace(/https?:\/\/\S+/g,"[private URL]").slice(0,120);fail("Private archive fetch failed ("+type+"): "+detail,502)}
 if(!response.ok||!response.body)fail("Private archive download failed (HTTP "+response.status+")",502);
 const declared=Number(response.headers.get("Content-Length"));
 if(declared>MAX_ARCHIVE_BYTES)fail("Archive exceeds size limit",413);
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){
   const {value,done}=await reader.read();if(done)break;
   total+=value.length;if(total>MAX_ARCHIVE_BYTES){await reader.cancel();fail("Archive exceeds size limit",413)}
   chunks.push(value);
  }
 }finally{reader.releaseLock()}
 const data=new Uint8Array(total);let fill=0;
 for(const c of chunks){data.set(c,fill);fill+=c.length}
 const view=new DataView(data.buffer),read16=p=>view.getUint16(p,true),read32=p=>view.getUint32(p,true);
 const statuses=new Map(parts.map(p=>[p.part_index,p.status])),seen=new Set(),updates=[];
 let pos=0;
 while(pos+4<=data.length){
  const sig=read32(pos);
  if(sig===0x02014b50||sig===0x06054b50)break;
  if(sig!==0x04034b50||pos+30>data.length)fail("Invalid ZIP archive: malformed file header");
  const flags=read16(pos+6),method=read16(pos+8),size=read32(pos+18),original=read32(pos+22),nameLen=read16(pos+26),extraLen=read16(pos+28);
  if(flags&1||flags&8||method!==0||original!==size)fail("Use an unencrypted ZIP with individually playable, stored M4A parts");
  const begin=pos+30+nameLen+extraLen,end=begin+size;
  if(end>data.length)fail("Invalid ZIP archive: truncated audio file");
  const name=new TextDecoder().decode(data.subarray(pos+30,pos+30+nameLen));
  const match=/part_(\d+)\.m4a$/.exec(name);
  if(match){
   const i=Number(match[1]);
   if(!statuses.has(i)||seen.has(i)||size<44||size>MAX)fail("Archive contains an invalid or duplicate audio part");
   seen.add(i);
   const status=statuses.get(i);
   if(status==="awaiting_upload"){
    const audio=data.subarray(begin,end);
    const request=new Request("https://local.whisper.invalid/upload",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:audio});
    const current=await first(e,"SELECT * FROM jobs WHERE id=? AND user_id=?",j.id,usr.id);
    await storePart(e,request,current,i);
    updates.push({part_index:i,status:"uploaded",bytes:size});
   }else if(["uploaded","completed","processing","failed"].includes(status)){
    updates.push({part_index:i,status:"already_"+status});
   }else fail("Audio part is busy; retry after it finishes",409);
  }
  pos=end;
 }
 if(seen.size!==parts.length)fail("Archive has "+seen.size+" audio files, but the job requires "+parts.length);
 return {job_id:j.id,audio_parts:seen.size,imported:updates.filter(x=>x.status==="uploaded").length,parts:updates};
}

async function uploadUser(e,r,id){const k=rawBearer(r);if(k.length>=32&&k.length<=200){const j=await first(e,"SELECT j.user_id FROM jobs j JOIN users u ON u.id=j.user_id WHERE j.id=? AND j.upload_hash=? AND j.upload_expires>? AND u.revoked=0",id,await hash(k),now());if(j)return {id:j.user_id}}return user(e,r)}
async function storeAudio(e,r,j){
 if(j.status!=="awaiting_upload")fail("Job already has audio; create a new job for a different recording",409);
 const declared=Number(r.headers.get("Content-Length"));
 if(declared>MAX)fail("Audio exceeds the KV 25 MiB limit",413);
 if(!r.body)fail("Audio body required");
 const reader=r.body.getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX){await reader.cancel();fail("Audio exceeds the KV 25 MiB limit",413)}parts.push(value)}}finally{reader.releaseLock()}
 if(size<44)fail("Audio file too small");
 const audio=new Uint8Array(size);let off=0;for(const part of parts){audio.set(part,off);off+=part.length}
 const digest=await hash(audio);const hex=Buffer.from(digest,"base64url").toString("hex");
 const claim=await first(e,"UPDATE jobs SET status='uploading',updated=? WHERE id=? AND status='awaiting_upload' RETURNING id",now(),j.id);
 if(!claim)fail("Another upload is in progress",409);
 try{
  await e.AUDIO.put("audio:"+j.id,audio,{expirationTtl:TTL});
  await run(e,"UPDATE jobs SET status='uploaded',bytes=?,sha256=?,updated=?,error=NULL WHERE id=? AND status='uploading'",size,hex,now(),j.id);
 }catch(err){await run(e,"UPDATE jobs SET status='awaiting_upload',error='Upload failed',updated=? WHERE id=? AND status='uploading'",now(),j.id);throw err}
 return {job_id:j.id,status:"uploaded",bytes:size,sha256:hex}
}
async function processJob(e,j){
 if(j.status==="completed")return summary(j);
 if(!["uploaded","failed"].includes(j.status)&&!(j.status==="processing"&&j.updated<now()-900))fail("Job is not ready or already processing",409);
 const attempt=random(),claim=await first(e,"UPDATE jobs SET status='processing',attempt=?,updated=?,error=NULL WHERE id=? AND (status IN ('uploaded','failed') OR (status='processing' AND updated<?)) RETURNING id",attempt,now(),j.id,now()-900);
 if(!claim)fail("Job already claimed",409);
 try{
  const audio=await e.AUDIO.get("audio:"+j.id,"arrayBuffer");if(!audio)throw new Error("Temporary audio expired or missing. Create a new job and reupload.");
  const input={audio:Buffer.from(audio).toString("base64"),task:"transcribe",vad_filter:true};if(j.language)input.language=j.language;
  const result=await e.AI.run(MODEL,input);if(typeof result?.text!=="string")throw new Error("Whisper returned no transcript text");
  await run(e,"UPDATE jobs SET status='completed',transcript=?,segments=?,vtt=?,updated=?,error=NULL WHERE id=? AND attempt=? AND status='processing'",result.text,JSON.stringify(result.segments||[]),result.vtt||null,now(),j.id,attempt);
  return summary(await first(e,"SELECT * FROM jobs WHERE id=?",j.id))
 }catch(err){
  const msg=String(err?.message||err).slice(0,500);
  await run(e,"UPDATE jobs SET status='failed',error=?,updated=? WHERE id=? AND attempt=? AND status='processing'",msg,now(),j.id,attempt);
  return {job_id:j.id,status:"failed",error:msg}
 }
}

async function partManifest(e,j){
 const parts=await all(e,"SELECT part_index,status,bytes,sha256,duration_seconds,error,updated FROM job_chunks WHERE job_id=? ORDER BY part_index",j.id);
 return {job_id:j.id,status:j.status,part_count:parts.length||1,parts};
}
async function storePart(e,r,j,i){
 if(!["awaiting_parts","processing_parts"].includes(j.status))fail("Job is not awaiting audio parts",409);
 const part=await first(e,"SELECT status FROM job_chunks WHERE job_id=? AND part_index=?",j.id,i);
 if(!part)fail("Invalid audio part index",404);
 if(part.status!=="awaiting_upload")fail("This audio part is already uploaded",409);
 const declared=Number(r.headers.get("Content-Length"));
 if(declared>MAX)fail("Audio part exceeds the 25 MiB limit",413);
 if(!r.body)fail("Audio body required");
 const rd=r.body.getReader(),pieces=[];let size=0;
 try{while(true){const {done,value}=await rd.read();if(done)break;size+=value.length;if(size>MAX){await rd.cancel();fail("Audio part exceeds the 25 MiB limit",413)}pieces.push(value)}}finally{rd.releaseLock()}
 if(size<44)fail("Audio part too small");
 const audio=new Uint8Array(size);let offset=0;
 for(const p of pieces){audio.set(p,offset);offset+=p.length}
 const hex=Buffer.from(await hash(audio),"base64url").toString("hex");
 const claim=await first(e,"UPDATE job_chunks SET status='uploading',updated=? WHERE job_id=? AND part_index=? AND status='awaiting_upload' RETURNING part_index",now(),j.id,i);
 if(!claim)fail("Another upload is in progress",409);
 try{
  await e.AUDIO.put("part:"+j.id+":"+i,audio,{expirationTtl:TTL});
  await run(e,"UPDATE job_chunks SET status='uploaded',bytes=?,sha256=?,error=NULL,updated=? WHERE job_id=? AND part_index=? AND status='uploading'",size,hex,now(),j.id,i);
  await run(e,"UPDATE jobs SET status='processing_parts',updated=? WHERE id=? AND status='awaiting_parts'",now(),j.id);
 }catch(err){
  await run(e,"UPDATE job_chunks SET status='awaiting_upload',error='Upload failed',updated=? WHERE job_id=? AND part_index=? AND status='uploading'",now(),j.id,i);
  throw err;
 }
 return {job_id:j.id,part_index:i,status:"uploaded",bytes:size,sha256:hex};
}
async function processPart(e,j,i){
 if(j.status==="completed")return partManifest(e,j);
 if(!["awaiting_parts","processing_parts"].includes(j.status))fail("Not a multipart recording",409);
 const p=await first(e,"SELECT * FROM job_chunks WHERE job_id=? AND part_index=?",j.id,i);
 if(!p)fail("Invalid audio part index",404);
 if(p.status==="completed")return {job_id:j.id,part_index:i,status:"completed",already_processed:true};
 if(!["uploaded","failed"].includes(p.status)&&!(p.status==="processing"&&p.updated<now()-900))fail("Audio part not ready or already processing",409);
 const claim=await first(e,"UPDATE job_chunks SET status='processing',error=NULL,updated=? WHERE job_id=? AND part_index=? AND (status IN ('uploaded','failed') OR (status='processing' AND updated<?)) RETURNING part_index",now(),j.id,i,now()-900);
 if(!claim)fail("Audio part already claimed",409);
 try{
  const audio=await e.AUDIO.get("part:"+j.id+":"+i,"arrayBuffer");
  if(!audio)throw new Error("Audio part expired; create a new multipart job and reupload.");
  const input={audio:Buffer.from(audio).toString("base64"),task:"transcribe",vad_filter:true};
  if(j.language)input.language=j.language;
  const result=await e.AI.run(MODEL,input);
  if(typeof result?.text!=="string")throw new Error("Whisper returned no transcript");
  const reported=Number(result?.transcription_info?.duration);
  const dur=Number.isFinite(reported)&&reported>0?reported:null;
  await run(e,"UPDATE job_chunks SET status='completed',transcript=?,segments=?,vtt=?,duration_seconds=?,updated=?,error=NULL WHERE job_id=? AND part_index=? AND status='processing'",result.text,JSON.stringify(result.segments||[]),result.vtt||null,dur,now(),j.id,i);
  const parts=await all(e,"SELECT part_index,status,bytes,transcript,segments FROM job_chunks WHERE job_id=? ORDER BY part_index",j.id);
  if(parts.every(x=>x.status==="completed")){
   const combined=parts.map(x=>x.transcript||"").join("\n\n");
   const segments=parts.flatMap(x=>(JSON.parse(x.segments||"[]")).map(s=>({...s,part_index:x.part_index,timestamps_relative_to_part:true})));
   const total=parts.reduce((n,x)=>n+(x.bytes||0),0);
   await run(e,"UPDATE jobs SET status='completed',bytes=?,transcript=?,segments=?,vtt=NULL,updated=?,error=NULL WHERE id=? AND status='processing_parts'",total,combined,JSON.stringify(segments),now(),j.id);
   return {job_id:j.id,part_index:i,status:"completed",all_parts_complete:true,parts_total:parts.length};
  }
  return {job_id:j.id,part_index:i,status:"completed",parts_complete:parts.filter(x=>x.status==="completed").length,parts_total:parts.length};
 }catch(err){
  const msg=String(err?.message||err).slice(0,500);
  await run(e,"UPDATE job_chunks SET status='failed',error=?,updated=? WHERE job_id=? AND part_index=? AND status='processing'",msg,now(),j.id,i);
  return {job_id:j.id,part_index:i,status:"failed",error:msg};
 }
}

const props=(p={},req=[])=>({type:"object",properties:p,required:req,additionalProperties:false});
const str=(description)=>({type:"string",description});
const jid=str("Transcription job ID");
const tool=(name,description,inputSchema,readOnlyHint=false)=>({name,description,inputSchema,annotations:{readOnlyHint,openWorldHint:false}});

const attachmentSchema=props({download_url:str("Temporary authorized download URL supplied by ChatGPT"),file_id:str("ChatGPT file identifier"),mime_type:str("Optional MIME type"),file_name:str("Optional original filename")},["download_url","file_id"]);
function trustedAttachmentURL(value){
 let u;try{u=new URL(value)}catch{fail("Invalid attachment URL")}
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash||!(u.hostname==="oaiusercontent.com"||u.hostname.endsWith(".oaiusercontent.com")||u.hostname==="oaisdmntprindiasocentral.blob.core.windows.net"))fail("Attachment must use an authorized OpenAI file host (received host: "+u.hostname+"; scheme: "+u.protocol+"; disallowed URL components: "+Boolean(u.port||u.username||u.password||u.hash)+")");
 return u.href;
}
async function fetchAttachment(file){
 if(!file||typeof file.file_id!=="string"||!file.file_id||typeof file.download_url!=="string")fail("Attach an audio file in ChatGPT");
 let source=trustedAttachmentURL(file.download_url);
 if(file.mime_type&&!/^(audio\/|application\/octet-stream$|video\/mp4$|video\/webm$)/i.test(file.mime_type))fail("Attach a supported audio recording");
 const signal=AbortSignal.timeout(120000);
 for(let i=0;i<4;i++){
  let response;
  try{response=await fetch(source,{method:"GET",redirect:"manual",signal})}catch{fail("Private attachment download failed; refresh the attachment and retry",502)}
  if([301,302,303,307,308].includes(response.status)){
   const location=response.headers.get("Location");
   if(response.body)await response.body.cancel();
   if(!location)fail("Attachment redirect has no destination",502);
   source=trustedAttachmentURL(new URL(location,source).href);
   continue;
  }
  if(!response.ok||!response.body){if(response.body)await response.body.cancel();fail("Attachment download failed (HTTP "+response.status+"); refresh the attachment and retry",502)}
  const type=response.headers.get("Content-Type")||"";
  if(/^(text\/|application\/(?:json|xml|zip|pdf))/i.test(type)){await response.body.cancel();fail("Download did not return audio",415)}
  if(Number(response.headers.get("Content-Length"))>MAX){await response.body.cancel();fail("Audio exceeds 25 MiB; use independently playable parts",413)}
  return response;
 }
 fail("Too many attachment redirects",502);
}
async function transcribeAttachment(e,usr,a,o){
 let j;
 if(a.job_id){
  j=await own(e,a.job_id,usr.id);
  if(j.status==="completed")return {job_id:j.id,...summary(j)};
  if(j.status!=="awaiting_upload"||(await partManifest(e,j)).parts.length)fail("Select an unfinished single-recording job awaiting audio",409);
 }
 const response=await fetchAttachment(a.file);
 try{
  if(!j){const created=await newJob(e,usr,{name:a.name||a.file.file_name,language:a.language},o);j=await own(e,created.job_id,usr.id)}
  await storeAudio(e,response,j);
 }catch(err){
  if(response.body&&!response.body.locked)try{await response.body.cancel()}catch{}
  if(j)return {job_id:j.id,status:"awaiting_upload",error:err.status?err.message:"Attachment storage failed; retry the same job"};
  throw err;
 }
 const result=await processJob(e,await own(e,j.id,usr.id));
 return {...result,job_id:j.id};
}

const TOOLS=[
 {...tool("transcribe_attachment","Transcribe an audio file attached in ChatGPT directly, without a browser upload. Supply the native file parameter. Optionally resume an existing single-file job awaiting upload. Maximum 25 MiB.",props({file:attachmentSchema,name:str("Optional recording title"),language:str("Optional ISO language code"),job_id:jid},["file"])),_meta:{"openai/fileParams":["file"]}},
 tool("create_transcription","Create a private upload link for one recording up to 25 MiB, or for 2-48 independently playable audio parts each up to 25 MiB. Select the numbered parts in your browser; this is not arbitrary byte splitting.",props({name:str("Meeting title"),language:str("Optional ISO language code; omit for auto-detection"),part_count:{type:"integer",minimum:1,maximum:MAX_PARTS,description:"Number of independently playable audio files, already split at audio-frame boundaries. Default 1."}})),
 tool("get_transcription_status","Inspect status and errors for your own recording.",props({job_id:jid},["job_id"]),true),
 tool("renew_upload_link","Recover or rotate a private upload URL for an unfinished recording. Previous links are revoked.",props({job_id:jid},["job_id"])),
 tool("list_transcriptions","List your recent jobs, newest first.",props({limit:{type:"integer",minimum:1,maximum:100}}),true),
 tool("get_transcript","Get a completed transcript, optionally paginated by character offset.",props({job_id:jid,offset:{type:"integer",minimum:0},limit:{type:"integer",minimum:1,maximum:30000}},["job_id"]),true),
 tool("get_transcript_segments","Retrieve timestamped model segments in pages.",props({job_id:jid,offset:{type:"integer",minimum:0},limit:{type:"integer",minimum:1,maximum:200}},["job_id"]),true),
 tool("search_transcript","Find literal text within a completed transcript.",props({job_id:jid,query:str("Search phrase")},["job_id","query"]),true),
 tool("export_transcript","Get TXT or WebVTT transcript content, if available.",props({job_id:jid,format:{type:"string",enum:["txt","vtt"]}},["job_id"]),true),
 tool("retry_transcription","Retry a failed job while temporary audio is retained. May consume AI allowance again.",props({job_id:jid},["job_id"])),
 {...tool("delete_transcription","Permanently delete your job, transcript and temporary audio.",props({job_id:jid},["job_id"])),annotations:{destructiveHint:true,readOnlyHint:false}},
 tool("get_service_info","Show model and current service limits.",props(),true)
];
const ADMIN=[
 tool("create_staff_key","Administrator only: create a separate staff identity and one-time displayed access key. Share privately.",props({name:str("Staff display name")},["name"])),
 tool("list_staff","Administrator only: list staff identities, never keys.",props(),true),
 {...tool("revoke_staff","Administrator only: revoke a staff identity and its tokens.",props({user_id:str("Staff identity ID")},["user_id"])),annotations:{destructiveHint:true,readOnlyHint:false}}
];
const int=(x,d,min,max)=>Number.isInteger(x)?Math.max(min,Math.min(max,x)):d;
async function dispatch(e,usr,name,a,o){
 if(name==="get_service_info")return {model:MODEL,storage:"KV temporary audio, D1 transcripts",max_audio_bytes_per_part:MAX,max_parts:MAX_PARTS,audio_retention_seconds:TTL,diarization:false,native_chatgpt_attachment_support:true,long_file_support:"pre-segmented playable files; no arbitrary byte splitting",timestamps:"per-part relative for multipart; combined transcript text available"};
 if(name==="transcribe_attachment")return transcribeAttachment(e,usr,a,o);
 if(name==="create_transcription")return newJob(e,usr,a,o);
 if(name==="list_transcriptions")return {jobs:(await all(e,"SELECT id,name,status,created,updated,bytes,sha256,language,error FROM jobs WHERE user_id=? ORDER BY created DESC LIMIT ?",usr.id,int(a.limit,20,1,100))).map(summary)};
 if(ADMIN.some(t=>t.name===name)){
  if(usr.role!=="admin")fail("Admin only",403);
  if(name==="create_staff_key"){const k=random(),id=crypto.randomUUID();await run(e,"INSERT INTO users VALUES(?,?,?,?,0,?)",id,String(a.name||"Staff").slice(0,100),await hash(k),"staff",now());return {user_id:id,access_key:k,warning:"This is shown once; share privately."}}
  if(name==="list_staff")return {users:await all(e,"SELECT id,name,role,revoked,created FROM users ORDER BY created")};
  const changed=await first(e,"UPDATE users SET revoked=1 WHERE id=? AND role='staff' RETURNING id",a.user_id);if(!changed)fail("Staff identity not found",404);await run(e,"DELETE FROM tokens WHERE user_id=?",a.user_id);return {revoked:true}
 }
 if(!TOOLS.some(t=>t.name===name))fail("Unknown tool",404);
 const j=await own(e,a.job_id,usr.id);
 if(name==="get_transcription_status")return (await partManifest(e,j)).parts.length?{...summary(j),...await partManifest(e,j)}:summary(j);
 if(name==="renew_upload_link")return renewUpload(e,usr,j,o);
 if(name==="retry_transcription"){const p=await first(e,"SELECT part_index FROM job_chunks WHERE job_id=? AND status IN ('uploaded','failed') ORDER BY part_index LIMIT 1",j.id);return p?processPart(e,j,p.part_index):j.status==="processing_parts"||j.status==="awaiting_parts"?partManifest(e,j):processJob(e,j)}
 if(name==="delete_transcription"){if(["processing","uploading"].includes(j.status))fail("Active job cannot be deleted yet",409);const chunks=await all(e,"SELECT part_index,status FROM job_chunks WHERE job_id=?",j.id);if(chunks.some(x=>["processing","uploading"].includes(x.status)))fail("An audio part is active",409);await e.AUDIO.delete("audio:"+j.id);for(const p of chunks)await e.AUDIO.delete("part:"+j.id+":"+p.part_index);await run(e,"DELETE FROM job_chunks WHERE job_id=?",j.id);await run(e,"DELETE FROM jobs WHERE id=? AND user_id=?",j.id,usr.id);return {deleted:true}}
 if(j.status!=="completed")fail("Transcript not ready",409);
 if(name==="get_transcript"){const off=int(a.offset,0,0,j.transcript.length),lim=int(a.limit,12000,1,30000);return {job_id:j.id,text:j.transcript.slice(off,off+lim),offset:off,next_offset:off+lim<j.transcript.length?off+lim:null,total_characters:j.transcript.length}}
 if(name==="get_transcript_segments"){const s=JSON.parse(j.segments||"[]"),off=int(a.offset,0,0,s.length),lim=int(a.limit,50,1,200);return {segments:s.slice(off,off+lim),next_offset:off+lim<s.length?off+lim:null,total:s.length}}
 if(name==="search_transcript"){const q=String(a.query||"").slice(0,300).toLowerCase();if(!q)fail("Search phrase required");const t=j.transcript.toLowerCase(),hits=[];let i=0;while(hits.length<30&&(i=t.indexOf(q,i))>=0){hits.push({offset:i,context:j.transcript.slice(Math.max(0,i-120),i+q.length+120)});i+=q.length}return {matches:hits}}
 if(name==="export_transcript"){const format=a.format||"txt";if(!["txt","vtt"].includes(format))fail("Unsupported export format");const content=format==="vtt"?j.vtt:j.transcript;if(content==null)fail("Model did not return this export format",404);return {filename:j.id+"."+format,content}}
 fail("Unknown tool")
}
const rpc=(id,result)=>json({jsonrpc:"2.0",id,result});
const rpcerr=(id,code,message)=>json({jsonrpc:"2.0",id:id??null,error:{code,message}});
async function mcp(e,r,u){
 const origin=r.headers.get("Origin");if(origin&&origin!==u.origin)return json({error:"Origin not allowed"},403);
 const usr=await user(e,r);if(!usr)return unauth(u.origin);
 if(r.method!=="POST")return new Response(null,{status:405,headers:{Allow:"POST"}});
 let q;try{q=await r.json()}catch{return rpcerr(null,-32700,"Invalid JSON")}
 if(!q||Array.isArray(q)||q.jsonrpc!=="2.0"||typeof q.method!=="string")return rpcerr(null,-32600,"Invalid request");
 if(q.id===undefined)return new Response(null,{status:202});
 if(q.method==="initialize"){
  const requested=q.params?.protocolVersion;const version=["2024-11-05","2025-03-26","2025-06-18","2025-11-25"].includes(requested)?requested:"2025-11-25";
  return rpc(q.id,{protocolVersion:version,capabilities:{tools:{}},serverInfo:{name:"Whisper Serviteur",version:"0.3.0"},instructions:"For an attached audio file, use transcribe_attachment with the native file input. For other clients or oversized recordings, use create_transcription and the private browser uploader. Retrieve status and transcript. No local inference."})
 }
 if(q.method==="ping")return rpc(q.id,{});
 if(q.method==="tools/list")return rpc(q.id,{tools:usr.role==="admin"?[...TOOLS,...ADMIN]:TOOLS});
 if(q.method==="tools/call"){try{const result=await dispatch(e,usr,q.params?.name,q.params?.arguments||{},u.origin);return rpc(q.id,{content:[{type:"text",text:JSON.stringify(result)}]})}catch(err){return rpc(q.id,{isError:true,content:[{type:"text",text:err.status?err.message:"Service error"}]})}}
 return rpcerr(q.id,-32601,"Method not found")
}

const uploadPage=id=>page("Whisper Serviteur — upload",'<p>Upload one original audio file (max 25 MiB), or choose the correct number of independently playable pre-split audio parts (max 25 MiB each). The private link is remembered for this browser tab. If it expires or is lost, renew it using your personal access key or the renew_upload_link MCP tool. Split M4A/MP3 with an audio encoder; do not simply divide the file into byte slices.</p><input id=file type=file multiple accept="audio/*,.m4a,.mp3,.wav,.aac,.ogg,.flac,.webm"><button id=go>Upload and transcribe</button><pre id=status></pre><script>const id='+JSON.stringify(id)+',freshKey=location.hash.slice(1),storageKey="whisper-upload:"+id,key=freshKey||sessionStorage.getItem(storageKey)||"";if(freshKey)sessionStorage.setItem(storageKey,freshKey);history.replaceState(null,"",location.pathname);const f=document.getElementById("file"),b=document.getElementById("go"),s=document.getElementById("status");async function call(url,method,body){const r=await fetch(url,{method,headers:{Authorization:"Bearer "+key,...(body?{"Content-Type":"application/octet-stream"}:{})},body});const j=await r.json();if(!r.ok)throw Error(j.error||"Request failed");return j}b.onclick=async()=>{if(!key||!f.files.length){s.textContent="Open the original private upload link and choose a file.";return}b.disabled=true;try{const base="/api/jobs/"+id;const manifest=await call(base+"/parts","GET");const parts=manifest.parts||[];const files=[...f.files].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));if(files.length!==manifest.part_count)throw Error("Expected "+manifest.part_count+" files in numerical filename order; selected "+files.length);if(manifest.part_count===1){s.textContent="Uploading audio...";const j=await call(base+"/upload","POST",files[0]);s.textContent="Uploaded "+j.bytes+" bytes. Transcribing in cloud...";const result=await call(base+"/process","POST");s.textContent=JSON.stringify(result,null,2)}else{for(let i=0;i<files.length;i++){const part=parts[i];if(part.status==="completed")continue;if(part.status==="awaiting_upload"){s.textContent="Uploading part "+(i+1)+"/"+files.length+" ("+files[i].name+")";await call(base+"/parts/"+i+"/upload","POST",files[i]);}s.textContent="Transcribing part "+(i+1)+"/"+files.length;const result=await call(base+"/parts/"+i+"/process","POST");if(result.status==="failed")throw Error("Part "+(i+1)+": "+result.error)}s.textContent="All parts processed. Retrieve combined transcript from your MCP client."}}catch(e){s.textContent=e.message+" — the job is resumable; retry with the same numbered files."}finally{b.disabled=false}}</script>');

const importPage=id=>page("Whisper Serviteure — private archive import",'<p>Import independently playable, numbered M4A audio parts from a private ZIP transfer link into an existing transcription job. Your original recording remains unchanged.</p><label>Personal access key<input id=key type=password autocomplete=off></label><label>Signed private ZIP link<input id=source type=url></label><button id=go>Import audio parts to Cloudflare</button><pre id=status></pre><script>document.getElementById("go").onclick=async()=>{const s=document.getElementById("status"),b=document.getElementById("go");b.disabled=true;s.textContent="Importing private audio archive...";try{const r=await fetch("/api/jobs/"+'+JSON.stringify(id)+'+"/import-archive",{method:"POST",headers:{Authorization:"Bearer "+document.getElementById("key").value,"Content-Type":"application/json"},body:JSON.stringify({source_url:document.getElementById("source").value})});const j=await r.json();if(!r.ok)throw Error(j.error||"Import failed");s.textContent=JSON.stringify(j,null,2)}catch(e){s.textContent=e.message}finally{b.disabled=false}}</script>');
const home=()=>page("Whisper Serviteur",'<p>Cloud transcription with Whisper Large V3 Turbo. Connect an MCP client using <code>/mcp</code>, or upload from this page.</p><label>Personal access key<input id=key type=password autocomplete=off></label><label>Meeting name<input id=name placeholder="Morning meeting"></label><label>Number of independently encoded audio parts<input id=parts type=number min=1 max=48 value=1></label><button id=go>Create private upload link</button><label>Unfinished job ID<input id=resumeId placeholder="Existing transcription job ID"></label><button id=resume>Recover an unfinished upload</button><pre id=status></pre><script>document.getElementById("go").onclick=async()=>{const s=document.getElementById("status");try{const r=await fetch("/api/jobs",{method:"POST",headers:{Authorization:"Bearer "+document.getElementById("key").value,"Content-Type":"application/json"},body:JSON.stringify({name:document.getElementById("name").value,part_count:Number(document.getElementById("parts").value)})});const j=await r.json();if(!r.ok)throw Error(j.error);location.href=j.upload_url}catch(e){s.textContent=e.message}};document.getElementById("resume").onclick=async()=>{const s=document.getElementById("status"),id=document.getElementById("resumeId").value.trim();try{if(!/^[0-9a-f-]{36}$/.test(id))throw Error("Enter a valid transcription job ID");const r=await fetch("/api/jobs/"+id+"/renew-upload",{method:"POST",headers:{Authorization:"Bearer "+document.getElementById("key").value}});const j=await r.json();if(!r.ok)throw Error(j.error||"Unable to renew upload link");location.href=j.upload_url}catch(e){s.textContent=e.message}}</script>');
export default {async fetch(r,e){
 const u=new URL(r.url),p=u.pathname;
 try{
  if(p==="/health")return json({service:"whisper-serviteur-mcp",version:"0.3.0",model:MODEL,storage:"kv+d1",status:"ready"});
  if(p==="/"&&r.method==="GET")return html(home());
  const o=await oauth(e,r,u);if(o)return o;
  if(p==="/mcp")return mcp(e,r,u);
  const importPagePath=/^\/import\/([0-9a-f-]{36})$/.exec(p);
  if(importPagePath&&r.method==="GET")return html(importPage(importPagePath[1]));
  if(/^\/upload\/[0-9a-f-]{36}$/.test(p)&&r.method==="GET")return html(uploadPage(p.split("/")[2]));
  const importRoute=/^\/api\/jobs\/([0-9a-f-]{36})\/import-archive$/.exec(p);
  if(importRoute&&r.method==="POST"){const usr=await user(e,r);if(!usr)return unauth(u.origin);const j=await own(e,importRoute[1],usr.id);const b=await r.json();return json(await importArchive(e,usr,j,b.source_url));}
  if(p==="/api/jobs"&&r.method==="POST"){const usr=await user(e,r);if(!usr)return unauth(u.origin);return json(await newJob(e,usr,await r.json(),u.origin),201)}

  const renew=/^\/api\/jobs\/([0-9a-f-]{36})\/renew-upload$/.exec(p);
  if(renew&&r.method==="POST"){const usr=await user(e,r);if(!usr)return unauth(u.origin);return json(await renewUpload(e,usr,await own(e,renew[1],usr.id),u.origin));}
  const manifest=/^\/api\/jobs\/([0-9a-f-]{36})\/parts$/.exec(p);
  if(manifest&&r.method==="GET"){const usr=await uploadUser(e,r,manifest[1]);if(!usr)return unauth(u.origin);return json(await partManifest(e,await own(e,manifest[1],usr.id)))}
  const partRoute=/^\/api\/jobs\/([0-9a-f-]{36})\/parts\/(\d+)\/(upload|process)$/.exec(p);
  if(partRoute&&r.method==="POST"){const usr=await uploadUser(e,r,partRoute[1]);if(!usr)return unauth(u.origin);const j=await own(e,partRoute[1],usr.id),idx=Number(partRoute[2]);return json(partRoute[3]==="upload"?await storePart(e,r,j,idx):await processPart(e,j,idx))}
  const m=/^\/api\/jobs\/([0-9a-f-]{36})\/(upload|process)$/.exec(p);
  if(m&&r.method==="POST"){const usr=await uploadUser(e,r,m[1]);if(!usr)return unauth(u.origin);const j=await own(e,m[1],usr.id);return json(m[2]==="upload"?await storeAudio(e,r,j):await processJob(e,j))}
  return json({error:"Not found"},404)
 }catch(err){return json({error:err.status?err.message:"Service error"},err.status||500)}
}};
