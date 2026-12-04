'use strict';
// A minimal PostgREST emulator for integration tests (synthetic databases only). It serves exactly the request shapes
// the Paperworld server modules send with the service-role key, by translating them to SQL run with psql AS
// service_role, so every trigger, check, grant and RLS rule of the real schema applies:
//   GET    /rest/v1/<table>?<col>=eq.<v>&<col>->><key>=eq.<v>&<col>->k=cs.<json>&<col>=is.null&<col>=gt.<v>&order=<col>.desc&limit=n
//   POST   /rest/v1/<table>            insert one row (only the given columns), returns [row]
//   PATCH  /rest/v1/<table>?<filters>  update the given columns, returns [rows]
//   POST   /rest/v1/rpc/<function>     named arguments, returns the result as JSON
// Any SQL error becomes HTTP 400 with {message}. Requests to any other host get 404. Never used outside tests.
const {execFileSync}=require('node:child_process');
const crypto=require('node:crypto');

const IDENT=/^[a-z_][a-z0-9_]*$/;
const lit=v=>{const tag='$E'+crypto.randomBytes(6).toString('hex')+'$';return tag+v+tag};
function column(key){
 const m=/^([a-z_][a-z0-9_]*)(?:(->>|->)([A-Za-z_][A-Za-z0-9_]*))?$/.exec(key);
 if(!m)throw Error('emulator_filter_key '+key);
 return m[2]?m[1]+m[2]+"'"+m[3]+"'":m[1];
}
function where(params){
 const out=[];
 for(const [key,raw] of params){
  if(['select','order','limit'].includes(key))continue;
  const dot=raw.indexOf('.');
  const op=raw.slice(0,dot),value=raw.slice(dot+1);
  const lhs=column(key);
  if(op==='eq')out.push(lhs+'='+lit(value));
  else if(op==='neq')out.push(lhs+'<>'+lit(value));
  else if(op==='gt')out.push(lhs+'>'+lit(value));
  else if(op==='gte')out.push(lhs+'>='+lit(value));
  else if(op==='lt')out.push(lhs+'<'+lit(value));
  else if(op==='is'&&value==='null')out.push(lhs+' is null');
  else if(op==='cs')out.push(lhs+'@>'+lit(value)+'::jsonb');
  else if(op==='in')out.push(lhs+'::text = any('+lit('{'+value.replace(/^\(|\)$/g,'')+'}')+'::text[])');
  else throw Error('emulator_filter_op '+op);
 }
 return out.length?' where '+out.join(' and '):'';
}
function makePostgrestEmulator({role='service_role',env=process.env,base='https://jrevhzvrgenucuozjowm.supabase.co',log=null}={}){
 const run=sql=>execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c','set role '+role+';'+sql],
  {encoding:'utf8',env,stdio:['ignore','pipe','pipe']}).trim().split('\n').pop();
 return async function fetcher(url,init={}){
  const u=new URL(url);
  if(u.origin!==base||!u.pathname.startsWith('/rest/v1/'))return Response.json({message:'not served'},{status:404});
  const method=(init.method||'GET').toUpperCase();
  const resource=decodeURIComponent(u.pathname.slice('/rest/v1/'.length));
  const body=init.body===undefined?undefined:JSON.parse(init.body);
  let sql;
  try{
   if(resource.startsWith('rpc/')){
    const fn=resource.slice(4);
    if(!IDENT.test(fn))throw Error('emulator_function');
    const args=Object.entries(body||{}).map(([k,v])=>{
     if(!IDENT.test(k))throw Error('emulator_argument');
     return k+'=>'+(v!==null&&typeof v==='object'?lit(JSON.stringify(v))+'::jsonb':v===null?'null':lit(String(v)));
    });
    sql='select coalesce(to_jsonb(public.'+fn+'('+args.join(',')+')),\'null\'::jsonb)';
   }else{
    if(!IDENT.test(resource))throw Error('emulator_table');
    const T='public.'+resource;
    const params=[...u.searchParams.entries()];
    if(method==='GET'){
     const order=u.searchParams.get('order'),limit=u.searchParams.get('limit');
     const ord=order?' order by '+order.split(',').map(o=>{const [c,d]=o.split('.');if(!IDENT.test(c))throw Error('emulator_order');
      return c+(d==='desc'?' desc':' asc')}).join(','):'';
     sql='select coalesce(jsonb_agg(to_jsonb(t)),\'[]\'::jsonb) from (select * from '+T+where(params)+ord+
      (limit?' limit '+Number(limit):'')+') t';
    }else if(method==='POST'){
     const cols=Object.keys(body);
     if(!cols.every(c=>IDENT.test(c)))throw Error('emulator_column');
     sql='with r as (insert into '+T+'('+cols.join(',')+') select '+cols.join(',')+' from jsonb_populate_record(null::'+T+','+
      lit(JSON.stringify(body))+'::jsonb) returning *) select coalesce(jsonb_agg(to_jsonb(r)),\'[]\'::jsonb) from r';
    }else if(method==='PATCH'){
     const cols=Object.keys(body);
     if(!cols.length||!cols.every(c=>IDENT.test(c)))throw Error('emulator_column');
     sql='with r as (update '+T+' set ('+cols.join(',')+')=(select '+cols.join(',')+' from jsonb_populate_record(null::'+T+','+
      lit(JSON.stringify(body))+'::jsonb))'+where(params)+' returning *) select coalesce(jsonb_agg(to_jsonb(r)),\'[]\'::jsonb) from r';
     if(cols.length===1)sql=sql.replace(' set ('+cols[0]+')=(select '+cols[0]+' from',' set '+cols[0]+'=(select '+cols[0]+' from');
    }else throw Error('emulator_method');
   }
   const out=JSON.parse(run(sql));
   log?.push({method,resource,ok:true});
   return Response.json(out);
  }catch(e){
   const message=/ERROR:\s+([^\n]+)/.exec(String(e.stderr||''))?.[1]||String(e.message);
   log?.push({method,resource,ok:false,message});
   return Response.json({message},{status:400});
  }
 };
}
module.exports=Object.freeze({makePostgrestEmulator});
