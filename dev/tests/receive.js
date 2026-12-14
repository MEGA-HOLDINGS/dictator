// usage: node receive.js core.js in.wav  -> streams audio in 128-sample chunks like a browser AudioWorklet
const C=require(require('path').resolve(process.argv[2])),W=require('./wav.js');
(async()=>{const {sr,samples}=W.read(process.argv[3]);const col=new C.PacketCollector();let got=0,bad=0,lost=0,doneAt=null,result=null;const log=[];
const decs=[["auto"]].map(([name])=>new C.ToneDecoder(sr,p=>{if(col.add(p)){got++;log.push({t:+(pos/sr).toFixed(2),piece:p.index,of:p.total,by:p.speed,shift:p.shift});if(col.complete()&&doneAt===null)doneAt=pos/sr;}},s=>{if(s.kind==='bad')bad++;if(s.kind==='lost')lost++;}));
let pos=0;for(;pos<samples.length;pos+=128){const ch=samples.subarray(pos,pos+128);for(const d of decs)d.push(ch);}
if(col.complete()){try{result=await C.unpackBytes(col.blob());}catch(e){result={error:e.message};}}
console.log(JSON.stringify({sr,pieces:col.pieces.size,total:col.total,missing:col.missing(),doneAtSec:doneAt&&+doneAt.toFixed(1),badPieces:bad,lostPieces:lost,verified:!!(result&&result.code!==undefined),error:result&&result.error,bytes:result&&result.bytes}));
if(process.argv[4])require('fs').writeFileSync(process.argv[4],JSON.stringify({log,code:result&&result.code}));})();
