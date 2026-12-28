export function validEvidence(bytes:Uint8Array,type:string){
 if(bytes.length<10||bytes.length>5*1024*1024)return false
 const starts=(a:number[])=>a.every((v,i)=>bytes[i]===v)
 if(type==='image/png')return starts([137,80,78,71,13,10,26,10])
 if(type==='image/jpeg')return starts([255,216,255])
 return type==='application/pdf'&&starts([37,80,68,70,45])
}
