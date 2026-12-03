import { env } from 'cloudflare:workers';
export const dynamic='force-dynamic';
export async function GET(){
 const object=await env.BUCKET?.get('snapshot.json');
 if(!object)return Response.json({schema:1,accounts:[],exportedAt:'',dataAt:'',revision:''},{headers:{'Cache-Control':'no-store'}});
 return new Response(object.body,{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
