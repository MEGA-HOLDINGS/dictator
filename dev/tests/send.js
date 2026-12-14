// usage: node send.js core.js source.txt speed out.wav [rounds] [sampleRate]
// speed: fast | normal | safe | turbo2 | turbo1 | turbo (turbo = rounds alternate turbo2, turbo1, turbo2, ...)
const C=require(require('path').resolve(process.argv[2])),fs=require('fs'),W=require('./wav.js');
(async()=>{const src=fs.readFileSync(process.argv[3],'utf8'),sp=process.argv[4],rounds=Number(process.argv[6]||1),sr=Number(process.argv[7]||48000);
const p=await C.pack(src),turbo=sp.startsWith('turbo');
const pk=turbo?C.makePackets(p.blob,C.transferIdOf(p.blob),C.TURBO.PAYLOAD,C.TURBO.PARITY):C.makePackets(p.blob,C.transferIdOf(p.blob));
const parts=[new Float32Array(Math.round(0.4*sr))];
for(let r=0;r<rounds;r++){const lv=sp==='turbo'?(r%2?'turbo1':'turbo2'):sp;if(turbo)for(const fr of C.turboFrames(pk))parts.push(C.synthTurbo(fr,lv,sr));else for(const k of pk)parts.push(C.synthPacket(k,lv,sr));}
parts.push(new Float32Array(Math.round(0.3*sr)));
const all=new Float32Array(parts.reduce((a,b)=>a+b.length,0));let i=0;for(const x of parts){all.set(x,i);i+=x.length;}
W.write(process.argv[5],all,sr);
console.log(JSON.stringify({bytes:p.original,blob:p.blob.length,pieces:pk.length,seconds:+(all.length/sr).toFixed(2),sha:p.hash.slice(0,12),words:p.words.length}));})();
