import {id,one,requireThat} from '../../packages/db/runtime.mjs'
import {registration} from '../../packages/db/contract.ts'
export const code=()=>('BOSX-'+id().slice(0,10)).toUpperCase()
export async function reserve(c,cfg,requestId,input){
 const req=registration.parse(input)
 requireThat(req.environment===cfg.env)
 await c.query('select pg_advisory_xact_lock(280012)')
 const found=await one(c,'select shop, request=$2::jsonb as same from jobs where id=$1',[requestId,req])
 if(found){requireThat(found.same,409);return found.shop}
 const shop='shop_'+id(),installation=id()
 await c.query(`insert into registry(id,installation,environment,slug,host,code,name,region,status,secret_ref,dbname)
 values($1,$2,$3,$4,$5,$6,$7,$8,'incomplete',$9,$10)`,[shop,installation,cfg.env,req.slug,req.slug+'.'+cfg.base,code(),req.name,req.region,installation,'bos_s_'+installation])
 await c.query('insert into jobs(id,shop,request) values($1,$2,$3)',[requestId,shop,req])
 return shop
}
