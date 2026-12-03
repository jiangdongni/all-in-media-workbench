import { env } from 'cloudflare:workers';
export const dynamic='force-dynamic';
export async function POST(request:Request){
 if(!env.UPLOAD_SECRET || request.headers.get('X-Allin-Upload-Key')!==env.UPLOAD_SECRET)return Response.json({error:'Unauthorized'},{status:401});
 if(!env.BUCKET)return Response.json({error:'Storage unavailable'},{status:503});
 if(Number(request.headers.get('Content-Length')||0)>4*1024*1024)return new Response('Too large',{status:413});
 const reader=request.body?.getReader();if(!reader)return new Response('Missing data',{status:400});const parts:Uint8Array[]=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4*1024*1024){await reader.cancel();return new Response('Too large',{status:413});}parts.push(value);}
 try{
 const buffer=new Uint8Array(size);let offset=0;for(const p of parts){buffer.set(p,offset);offset+=p.length;}const input=JSON.parse(new TextDecoder().decode(buffer));
 if(input.schema!==1||!Array.isArray(input.accounts)||input.accounts.length>100||!/^\w{64}$/.test(input.revision)||!Number.isFinite(Date.parse(input.exportedAt)))throw Error('Invalid snapshot');
 const text=(v:any,n=600)=>typeof v==='string'?v.slice(0,n):'';
 const accounts=input.accounts.map((a:any)=>{if(!['owned','peer'].includes(a.type)||!Array.isArray(a.works)||a.works.length>10000)throw Error('Invalid account');return {key:text(a.key,40),type:a.type,platform:text(a.platform,40),platformName:text(a.platformName,80),name:text(a.name,160),group:text(a.group,160),lastSync:text(a.lastSync,40),works:a.works.map((w:any)=>({key:text(w.key,40),title:text(w.title),publishedAt:text(w.publishedAt,40),url:typeof w.url==='string'&&/^https:\/\//.test(w.url)?text(w.url,1600):'',metrics:Object.fromEntries(Object.entries(w.metrics||{}).filter(([,m]:any)=>Number.isFinite(m?.value)&&m.value>=0).map(([f,m]:any)=>[text(f,80),{value:m.value,label:text(m.label,120),capturedAt:text(m.capturedAt,40)}]))}))};});
 const snapshot={schema:1,revision:input.revision,exportedAt:input.exportedAt,dataAt:text(input.dataAt,40),accounts};
 const prior=await env.BUCKET.get('snapshot.json');if(prior){const current:any=await prior.json();if(current.exportedAt>snapshot.exportedAt)return Response.json({error:'Stale snapshot'},{status:409});}
 await env.BUCKET.put('snapshot.json',JSON.stringify(snapshot),{httpMetadata:{contentType:'application/json'}});return Response.json({ok:true,revision:snapshot.revision});
 }catch{return Response.json({error:'Invalid snapshot'},{status:400});}
}
