const C=require(require('path').resolve(process.argv[2]));
let ok=0,fail=0,miss=0,caught=0;
function rnd(n){return Math.floor(Math.random()*n);}
for(let t=0;t<3000;t++){
  const msg=Uint8Array.from({length:59},()=>rnd(256));
  const cw=C.rsEncode(msg,16);
  const e=rnd(9); const bad=Uint8Array.from(cw); const pos=new Set();
  while(pos.size<e)pos.add(rnd(cw.length));
  for(const p of pos)bad[p]^=1+rnd(255);
  const r=C.rsDecode(bad,16);
  if(r&&r.every((v,i)=>v===msg[i]))ok++;else fail++;
}
// beyond capacity: should mostly return null, never silently pass CRC
for(let t=0;t<3000;t++){
  const msg=Uint8Array.from({length:59},()=>rnd(256));const cw=C.rsEncode(msg,16);const bad=Uint8Array.from(cw);
  const pos=new Set();while(pos.size<9+rnd(10))pos.add(rnd(cw.length));for(const p of pos)bad[p]^=1+rnd(255);
  const r=C.rsDecode(bad,16); if(r===null)caught++; else if(!r.every((v,i)=>v===msg[i]))miss++;
}
console.log('within capacity (0-8 byte errors): corrected',ok,'failed',fail);
console.log('beyond capacity (9-18 byte errors): refused',caught,'miscorrected (CRC-32 must catch)',miss);
// errors + erasures
let ok2=0,bad2=0;
for(let t=0;t<3000;t++){const msg=Uint8Array.from({length:59},()=>rnd(256));const cw=C.rsEncode(msg,16);const bad=Uint8Array.from(cw);
 const f=rnd(17);const e=rnd(Math.floor((16-f)/2)+1);const all=new Set();while(all.size<f+e)all.add(rnd(cw.length));const arr=[...all];const er=arr.slice(0,f);
 for(const p of arr)if(Math.random()<0.9||!er.includes(p))bad[p]^=1+rnd(255);
 const r=C.rsDecode(bad,16,er); if(r&&r.every((v,i)=>v===msg[i]))ok2++;else bad2++;}
console.log('errors+erasures within capacity (2e+f<=16): corrected',ok2,'failed',bad2);
