// usage: node send.js core.js source.txt speed out.wav [rounds]
const C=require(require('path').resolve(process.argv[2])),fs=require('fs'),W=require('./wav.js');
(async()=>{const src=fs.readFileSync(process.argv[3],'utf8'),sp=process.argv[4],sr=48000,rounds=Number(process.argv[6]||1);
const p=await C.pack(src);const pk=C.makePackets(p.blob,C.transferIdOf(p.blob));
const parts=[new Float32Array(Math.round(0.4*sr))];for(let r=0;r<rounds;r++)for(const k of pk)parts.push(C.synthPacket(k,sp,sr));
const all=new Float32Array(parts.reduce((a,b)=>a+b.length,0));let i=0;for(const x of parts){all.set(x,i);i+=x.length;}
W.write(process.argv[5],all,sr);
console.log(JSON.stringify({bytes:p.original,blob:p.blob.length,pieces:pk.length,seconds:+(all.length/sr).toFixed(1),sha:p.hash.slice(0,12),words:p.words.length}));})();
