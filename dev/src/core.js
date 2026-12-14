// CodeCast core: pure logic shared by the page and the offline tests (no page elements used here).
const CodeCastCore=(()=>{
'use strict';
// ---------- 1. Shared packing (unchanged "CC1!" format, so old transcripts still decode) ----------
// The 16 ordinary English words encode hexadecimal nibbles in order. Their first letters a..p are all different.
const DICT=['apple','basket','candle','dolphin','eagle','forest','garden','hammer','island','jacket','kitten','lemon','marble','needle','orange','pumpkin'];
const BYWORD=new Map(DICT.map((w,i)=>[w,i]));
const MAGIC=[67,67,49,33]; // CC1!
const HEADER=41, LIMIT=1000000;
const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
function u32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];}
function readU32(b,at){return ((b[at]*0x1000000)+(b[at+1]<<16)+(b[at+2]<<8)+b[at+3])>>>0;}
function concat(arrays){const out=new Uint8Array(arrays.reduce((a,b)=>a+b.length,0));let i=0;for(const a of arrays){out.set(a,i);i+=a.length;}return out;}
function hex(bytes){return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
async function digest(bytes){if(!globalThis.crypto||!crypto.subtle)throw Error('SHA-256 is unavailable. Open CodeCast in an up-to-date Chrome or Edge browser.');return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));}
async function gzip(bytes){if(!('CompressionStream'in globalThis))return null;const s=new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));return new Uint8Array(await new Response(s).arrayBuffer());}
async function gunzip(bytes){if(!('DecompressionStream'in globalThis))throw Error('This browser cannot decompress the transfer. Use current Chrome or Edge.');const s=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));return new Uint8Array(await new Response(s).arrayBuffer());}
function bytesToWords(bytes){const out=[];for(const b of bytes)out.push(DICT[b>>4],DICT[b&15]);return out;}
function wordsToBytes(words){if(words.length%2)throw Error('Odd number of code words: a word was lost or added.');const a=new Uint8Array(words.length/2);for(let i=0;i<words.length;i+=2)a[i/2]=(BYWORD.get(words[i])<<4)|BYWORD.get(words[i+1]);return a;}
// Builds the "blob": header (magic, gzip flag, original length, SHA-256) followed by the (maybe gzipped) text.
async function pack(source){
  const input=enc.encode(source);
  if(input.length>LIMIT)throw Error('Transfers are limited to 1 MB of selected code. Use smaller snippets.');
  const hash=await digest(input);let data=input,flag=0;
  try{const z=await gzip(input);if(z&&z.length<input.length){data=z;flag=1;}}catch(e){/* fall back to raw text */}
  const blob=concat([new Uint8Array([...MAGIC,flag,...u32(input.length),...hash]),data]);
  return {blob,words:bytesToWords(blob),original:input.length,payload:data.length,hash:hex(hash),compressed:!!flag};
}
// Checks a received blob. Throws a plain-English error unless every byte matches the sender's SHA-256.
async function unpackBytes(bytes){
  if(bytes.length<HEADER)throw Error('Incomplete: fewer than '+HEADER+' header bytes so far.');
  if(!MAGIC.every((b,i)=>bytes[i]===b))throw Error('The start of the transfer is wrong: the first words were misheard, added or missed.');
  if(bytes[4]!==0&&bytes[4]!==1)throw Error('Invalid compression marker: a word near the start was misheard.');
  const rawSize=readU32(bytes,5);if(rawSize>LIMIT)throw Error('The size in the header is damaged.');
  const expected=bytes.slice(9,HEADER),packed=bytes.slice(HEADER);let body;
  try{body=bytes[4]===1?await gunzip(packed):packed;}catch(e){throw Error('The compressed part is damaged or not finished yet.');}
  if(body.length!==rawSize)throw Error('Length check failed: expected '+rawSize+' bytes, got '+body.length+'.');
  const actual=await digest(body);
  if(hex(actual)!==hex(expected))throw Error('SHA-256 MISMATCH: something was misheard, so the code was rejected.');
  return {code:dec.decode(body),bytes:body.length,hash:hex(actual)};
}
async function unpack(words){return unpackBytes(wordsToBytes(words));}

// ---------- 2. Forgiving word matching for speech recognisers ----------
function editDistance(a,b){const m=a.length,n=b.length;let prev=new Array(n+1),cur=new Array(n+1);for(let j=0;j<=n;j++)prev[j]=j;for(let i=1;i<=m;i++){cur[0]=i;for(let j=1;j<=n;j++)cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));[prev,cur]=[cur,prev];}return prev[n];}
// Returns the nibble (0..15) for a heard word, or -1. Exact words win; otherwise a close spelling ("kitchen" for
// "kitten", "candles" for "candle") is accepted only if it is near one code word and clearly nearer than any other.
function matchWord(raw){
  let w=raw.toLowerCase().replace(/[^a-z]/g,'');if(!w)return -1;
  if(BYWORD.has(w))return BYWORD.get(w);
  if(w.length>3&&w.endsWith('s')&&BYWORD.has(w.slice(0,-1)))return BYWORD.get(w.slice(0,-1));
  if(w.length<4)return -1;
  let best=-1,bd=99,second=99;
  for(let i=0;i<16;i++){const d=editDistance(w,DICT[i]);if(d<bd){second=bd;bd=d;best=i;}else if(d<second)second=d;}
  const allowed=Math.max(1,Math.floor(DICT[best].length/3));
  return bd<=allowed&&second>=bd+2?best:-1;
}
function transcriptToWords(text){const tokens=text.match(/[A-Za-z']+/g)||[];const words=[];let ignored=0;for(const t of tokens){const n=matchWord(t.replace(/'.*$/,''));if(n>=0)words.push(DICT[n]);else ignored++;}return {words,ignored};}

// ---------- 3. Error correction: CRC-32 and Reed-Solomon over GF(256) ----------
const CRC=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;CRC[n]=c>>>0;}
function crc32(b){let c=0xFFFFFFFF;for(const x of b)c=CRC[(c^x)&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
const EXP=new Uint8Array(512),LOG=new Uint8Array(256);{let x=1;for(let i=0;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11d;}for(let i=255;i<512;i++)EXP[i]=EXP[i-255];}
const gmul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
const gdiv=(a,b)=>{if(!b)throw Error('gf div0');return a?EXP[(LOG[a]+255-LOG[b])%255]:0;};
const gpow=(a,n)=>EXP[(((LOG[a]*n)%255)+255)%255];
const ginv=a=>EXP[255-LOG[a]];
function pmul(p,q){const r=new Array(p.length+q.length-1).fill(0);for(let j=0;j<q.length;j++)for(let i=0;i<p.length;i++)r[i+j]^=gmul(p[i],q[j]);return r;}
function padd(p,q){const r=new Array(Math.max(p.length,q.length)).fill(0);for(let i=0;i<p.length;i++)r[i+r.length-p.length]=p[i];for(let i=0;i<q.length;i++)r[i+r.length-q.length]^=q[i];return r;}
const pscale=(p,x)=>p.map(c=>gmul(c,x));
function peval(p,x){let y=p[0];for(let i=1;i<p.length;i++)y=gmul(y,x)^p[i];return y;}
const GEN={};function generator(n){if(GEN[n])return GEN[n];let g=[1];for(let i=0;i<n;i++)g=pmul(g,[1,gpow(2,i)]);return GEN[n]=g;}
function rsEncode(msg,nsym){const g=generator(nsym),out=new Uint8Array(msg.length+nsym);out.set(msg);for(let i=0;i<msg.length;i++){const c=out[i];if(c)for(let j=1;j<g.length;j++)out[i+j]^=gmul(g[j],c);}out.set(msg);return out;}
function syndromes(msg,nsym){const s=new Array(nsym+1).fill(0);for(let i=0;i<nsym;i++)s[i+1]=peval(msg,gpow(2,i));return s;}
// Returns the corrected message (without parity) or null when it cannot be repaired. "erase" lists byte positions
// already known to be doubtful; each of those costs half as much repair power as an unknown error (2*errors+erasures<=nsym).
function rsDecode(input,nsym,erase=[]){
  const msg=Array.from(input);if(erase.length>nsym)return null;
  for(const p of erase)msg[p]=0;
  const synd=syndromes(msg,nsym);
  if(synd.every(v=>v===0))return Uint8Array.from(msg.slice(0,msg.length-nsym));
  const fs=synd.slice(1);
  for(const p of erase){const x=gpow(2,msg.length-1-p);for(let j=0;j<fs.length-1;j++)fs[j]=gmul(fs[j],x)^fs[j+1];}
  let loc=[1],old=[1];
  for(let i=0;i<nsym-erase.length;i++){let delta=fs[i];for(let j=1;j<loc.length;j++)delta^=gmul(loc[loc.length-1-j],fs[i-j]);old=old.concat([0]);if(delta){if(old.length>loc.length){const nl=pscale(old,delta);old=pscale(loc,ginv(delta));loc=nl;}loc=padd(loc,pscale(old,delta));}}
  while(loc.length&&loc[0]===0)loc.shift();
  const errs=loc.length-1;if(errs*2+erase.length>nsym)return null;
  const rev=loc.slice().reverse(),found=[];
  for(let i=0;i<msg.length;i++)if(peval(rev,gpow(2,i))===0)found.push(msg.length-1-i);
  if(found.length!==errs)return null;
  const pos=erase.concat(found.filter(p=>!erase.includes(p)));
  const coef=pos.map(p=>msg.length-1-p);
  let eloc=[1];for(const c of coef)eloc=pmul(eloc,padd([1],[gpow(2,c),0]));
  const prod=pmul(synd.slice().reverse(),eloc),ev=prod.slice(prod.length-eloc.length);
  const X=coef.map(c=>gpow(2,c)),E=new Array(msg.length).fill(0);
  for(let i=0;i<X.length;i++){const xi=ginv(X[i]);let lp=1;for(let j=0;j<X.length;j++)if(j!==i)lp=gmul(lp,1^gmul(xi,X[j]));if(!lp)return null;E[pos[i]]=gdiv(gmul(X[i],peval(ev,xi)),lp);}
  const fixed=msg.map((v,i)=>v^E[i]);
  if(!syndromes(fixed,nsym).every(v=>v===0))return null;
  return Uint8Array.from(fixed.slice(0,fixed.length-nsym));
}

// ---------- 4. Sound modem: code -> tones -> code ----------
// Each symbol is one beep that carries 4 bits (one of 16 pitches). The 48 pitches (1200..4960 Hz, 80 Hz apart, the
// range ordinary laptop speakers and microphones handle well) are split into 3 groups of 16, and symbols take turns:
// group A, B, C, A, B, C ... A room's echo of a beep therefore lands in groups the receiver is not reading for the next
// two beeps, which removes the strongest echoes completely. A fixed shuffle (the same on both laptops) spreads repeated
// values over different pitches. Each piece starts with a start tone whose pitch tells the speed.
const M={BANKS:3,BANK_TONES:16,F0:1440,DF:80,PAYLOAD:48,PARITY:16,AMP:0.6,SYNC_F:{fast:1310,normal:1180,safe:1050,turbo2:925,turbo1:800}};
M.DATA_TONES=M.BANKS*M.BANK_TONES;
M.FREQS=[...Array(M.DATA_TONES)].map((_,i)=>M.F0+i*M.DF);
M.SPEED_NAMES=['fast','normal','safe','turbo2','turbo1']; // turbo2/turbo1: start tones of the Turbo pieces (section 5)
M.ALL_FREQS=M.FREQS.concat(M.SPEED_NAMES.map(n=>M.SYNC_F[n])); // sync bins come after the 48 data bins
M.PACKET_BYTES=7+M.PAYLOAD+4+M.PARITY; // header 7 + payload + CRC-32 + Reed-Solomon parity = 75 bytes
M.PACKET_SYMBOLS=M.PACKET_BYTES*2;
const SPEEDS={fast:0.04,normal:0.06,safe:0.09,turbo2:0.02,turbo1:0.02}; // seconds per beep (Turbo: per start-tone third)
const HOP=[...Array(M.PACKET_SYMBOLS)].map((_,i)=>((i*11+(i*i>>3)+5)&15)); // fixed shuffle, identical on both ends
const toneOf=(i,n)=>(i%M.BANKS)*M.BANK_TONES+((n+HOP[i])&15);
const nibbleOf=(i,j)=>((j-HOP[i])&15);
// Splits a blob into pieces. Each piece: transfer id(2) index(2) total(2) length(1) payload(48) CRC-32(4) + parity(16).
function makePackets(blob,transferId,payload=M.PAYLOAD,parity=M.PARITY){
  const total=Math.max(1,Math.ceil(blob.length/payload));if(total>65535)throw Error('Too large for sound transfer.');
  const out=[];
  for(let i=0;i<total;i++){
    const part=blob.slice(i*payload,(i+1)*payload),body=new Uint8Array(7+payload);
    body.set([(transferId>>8)&255,transferId&255,i>>8,i&255,total>>8,total&255,part.length]);body.set(part,7);
    out.push(rsEncode(concat([body,new Uint8Array(u32(crc32(body)))]),parity));
  }
  return out;
}
function parsePacket(bytes,erase=[],payload=M.PAYLOAD,parity=M.PARITY){
  const fixed=rsDecode(bytes,parity,erase);if(!fixed)return null;
  const body=fixed.slice(0,7+payload);if(crc32(body)!==readU32(fixed,7+payload))return null;
  const len=body[6];if(len>payload)return null;
  return {transferId:(body[0]<<8)|body[1],index:(body[2]<<8)|body[3],total:(body[4]<<8)|body[5],payload:body.slice(7,7+len)};
}
function packetToTones(bytes){const t=[];let i=0;for(const b of bytes)for(const n of [b>>4,b&15]){t.push(toneOf(i,n));i++;}return t;}
// Draws one piece as sound samples: start tone (3 symbols long), data beeps, then a short quiet gap.
function synthPacket(bytes,speed,sr,amp=M.AMP){
  const T=SPEEDS[speed],tones=packetToTones(bytes),sym=Math.round(T*sr),sync=3*sym,gap=4*sym;
  const out=new Float32Array(sync+tones.length*sym+gap),ramp=Math.max(1,Math.round(Math.min(0.005,T*0.12)*sr));
  const put=(start,len,f)=>{const w=2*Math.PI*f/sr;for(let n=0;n<len;n++){const e=n<ramp?0.5-0.5*Math.cos(Math.PI*n/ramp):n>=len-ramp?0.5-0.5*Math.cos(Math.PI*(len-n)/ramp):1;out[start+n]=amp*e*Math.sin(w*n);}};
  put(0,sync,M.SYNC_F[speed]);tones.forEach((k,i)=>put(sync+i*sym,sym,M.FREQS[k]));
  return out;
}
// Listens to a stream of samples and reports every piece whose error-correction and CRC-32 checks pass.
// Step 1 spots a start tone; its pitch gives the speed and the moment it stops (its steepest drop) gives the timing.
// Step 2 waits until the whole piece has arrived, then reads each beep, comparing only the 16 pitches of that beep's
// group. Step 3 tries small timing shifts and keeps the first reading that passes both Reed-Solomon repair and the
// CRC-32 check, so a slightly-off timing guess cannot slip through.
class ToneDecoder{
  constructor(sr,onPacket,onStat){
    this.sr=sr;this.onPacket=onPacket;this.onStat=onStat||(()=>{});
    this.size=Math.ceil(sr*((3+M.PACKET_SYMBOLS+6)*SPEEDS.safe+1));this.ring=new Float32Array(this.size);this.total=0;
    this.sN=Math.round(sr*0.02);this.sHop=Math.round(sr*0.005);this.sWin=hann(this.sN);this.sBuf=new Float32Array(this.sN);
    this.coef=M.ALL_FREQS.map(f=>2*Math.cos(2*Math.PI*f/sr));this.pw=new Float64Array(M.ALL_FREQS.length);
    this.ref=[];for(let k=0;k<M.DATA_TONES;k+=3)this.ref.push(k); // spread of data pitches used as a comparison
    this.since=0;this.runs={};this.pending=[];this.toneLevel=0;
  }
  push(samples){
    for(let i=0;i<samples.length;i++){
      this.ring[this.total%this.size]=samples[i];this.total++;
      if(++this.since>=this.sHop&&this.total>=this.sN){this.since=0;this.syncFrame();}
    }
    while(this.pending.length&&this.total>=this.pending[0].deadline)this.decode(this.pending.shift());
  }
  power(start,len,win,buf,k){const c=this.coef[k];let s1=0,s2=0;for(let n=0;n<len;n++){const s=buf[n]+c*s1-s2;s2=s1;s1=s;}return s1*s1+s2*s2-c*s1*s2;}
  fill(start,len,win,buf){for(let n=0;n<len;n++)buf[n]=this.ring[(start+n)%this.size]*win[n];}
  syncFrame(){
    const start=this.total-this.sN,buf=this.sBuf,pw=this.pw;this.fill(start,this.sN,this.sWin,buf);
    let maxRef=0,sumRef=0;for(const k of this.ref){const p=this.power(start,this.sN,this.sWin,buf,k);if(p>maxRef)maxRef=p;sumRef+=p;}
    let best=-1,bp=0;for(let s=0;s<M.SPEED_NAMES.length;s++){const p=this.power(start,this.sN,this.sWin,buf,M.DATA_TONES+s);pw[s]=p;if(p>bp){bp=p;best=s;}}
    // a Fast/Normal/Safe start tone only has to stand out from the other two of those (as in version 2), so a voice
    // near the low Turbo pitches cannot hide it; a Turbo start tone has to stand out from all four others
    let sb=0;for(let s=0;s<M.SPEED_NAMES.length;s++)if(s!==best&&(best>=3||s<3)&&pw[s]>sb)sb=pw[s];
    const amp=x=>Math.sqrt(Math.max(x,0))*4/this.sN;
    this.toneLevel=amp(Math.max(maxRef,bp));
    const center=start+this.sN/2,isSync=amp(bp)>1e-4&&bp>=4*maxRef&&bp>=40*sumRef/this.ref.length&&bp>=4*sb;
    // one run per start-tone pitch, so a false start on one pitch (say, a voice near 800 Hz) never hides a real one
    for(const sk of Object.keys(this.runs)){const run=this.runs[sk];run.frames.push([center,pw[run.s]]);
      if(isSync&&best===run.s){run.last=center;run.n++;run.miss=0;}
      else if(++run.miss>=4){delete this.runs[sk];this.endSync(run);}}
    if(isSync&&!this.runs[best])this.runs[best]={s:best,first:center,last:center,n:1,miss:0,frames:[[center,bp]]};
  }
  endSync(run){
    const speed=M.SPEED_NAMES[run.s],T=SPEEDS[speed]*this.sr;
    if(run.last-run.first<1.5*T)return; // too short to be a start tone (3 symbols long)
    const fr=run.frames;let end=run.last,bestDrop=0;
    const from=run.first+1.5*T; // the start tone lasts 3 beeps, so its stop cannot be in the first half of it
    for(let j=1;j<fr.length-1;j++){if(fr[j][0]<from)continue;const drop=fr[j-1][1]-fr[j+1][1];if(drop>bestDrop){bestDrop=drop;end=fr[j][0];}}
    this.onStat({kind:'start',speed});
    if(TB.LEVELS[speed])this.pending.push({end,T,speed,turbo:true,deadline:Math.ceil(end+(turboAfterSync(speed)+0.03)*this.sr)+1});
    else this.pending.push({end,T,speed,deadline:Math.ceil(end+(M.PACKET_SYMBOLS+0.6)*T)+1});
    this.pending.sort((x,y)=>x.deadline-y.deadline);
  }
  decode(job){
    if(job.turbo){const ps=decodeTurbo(this,job);for(const p of ps){p.speed=job.speed;this.onPacket(p);}for(let i=ps.length;i<TB.PER_FRAME;i++)this.onStat({kind:'bad',speed:job.speed});return;}
    const {end,T}=job,a=Math.round(0.08*T),len=Math.round(0.86*T),win=hann(len),buf=new Float32Array(len),S=M.PACKET_SYMBOLS;
    const P=new Float64Array(S*16),steps=[0];for(let k=1;k<=24;k++)steps.push(k,-k); // up to 1.5 beeps either side, nearest first
    for(const s of steps){
      const off=end+s*T/16;if(off<this.total-this.size)continue;
      for(let i=0;i<S;i++){const st=Math.round(off+i*T)+a,base=(i%M.BANKS)*M.BANK_TONES;this.fill(st,len,win,buf);for(let j=0;j<16;j++)P[i*16+j]=this.power(st,len,win,buf,base+j);}
      const p=readSymbols(P);
      if(p){p.speed=job.speed;p.shift=s;this.onPacket(p);return;}
    }
    this.onStat({kind:'bad',speed:job.speed});
  }
}
// Turns the measured loudness of every pitch in every beep into a checked piece, or null.
// 1st reading: loudest pitch wins. 2nd reading: each pitch is first scaled by how loud that pitch usually arrives
// (rooms and speakers make some pitches quieter), so a quiet pitch is not out-shouted by echoes. For each reading the
// least certain bytes are then marked as doubtful (Reed-Solomon repairs doubtful bytes at half the cost of unknown ones).
function readSymbols(P){
  const S=M.PACKET_SYMBOLS,pick=new Int8Array(S),conf=new Float64Array(S);
  const decide=(gain)=>{for(let i=0;i<S;i++){let b=0,bs=-1,sec=-1;const base=(i%M.BANKS)*16;for(let j=0;j<16;j++){const v=P[i*16+j]/(gain?gain[base+j]:1);if(v>bs){sec=bs;bs=v;b=j;}else if(v>sec)sec=v;}pick[i]=b;conf[i]=bs/(sec>0?sec:1e-30);}};
  const attempt=()=>{
    const bytes=new Uint8Array(M.PACKET_BYTES);for(let i=0;i<S;i++){const n=nibbleOf(i,pick[i]);if(i%2)bytes[i>>1]|=n;else bytes[i>>1]=n<<4;}
    const order=[...Array(M.PACKET_BYTES).keys()].sort((x,y)=>Math.min(conf[2*x],conf[2*x+1])-Math.min(conf[2*y],conf[2*y+1]));
    for(const k of [0,4,8,12]){const p=parsePacket(bytes,order.slice(0,k));if(p)return p;}
    return null;
  };
  decide(null);let p=attempt();if(p)return p;
  const sums=new Float64Array(M.DATA_TONES),counts=new Float64Array(M.DATA_TONES);let all=0;
  for(let i=0;i<S;i++){const t=(i%M.BANKS)*16+pick[i],v=P[i*16+pick[i]];sums[t]+=Math.sqrt(v);counts[t]++;all+=Math.sqrt(v);}
  const avg=all/S,gain=new Float64Array(M.DATA_TONES);
  for(let t=0;t<M.DATA_TONES;t++){const g=counts[t]?sums[t]/counts[t]:avg;gain[t]=Math.pow((g*counts[t]+avg)/(counts[t]+1),2);} // gently pulled toward the average
  decide(gain);return attempt();
}
function hann(n){const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=0.5-0.5*Math.cos(2*Math.PI*(i+0.5)/n);return w;}
// Collects pieces (in any order, over any number of repeats) and rebuilds the blob once every piece is in.
class PacketCollector{
  constructor(){this.reset();}
  reset(){this.transferId=null;this.total=0;this.pieces=new Map();}
  add(p){
    if(this.transferId!==p.transferId||this.total!==p.total){this.transferId=p.transferId;this.total=p.total;this.pieces=new Map();}
    const isNew=!this.pieces.has(p.index);if(isNew)this.pieces.set(p.index,p.payload);
    return isNew;
  }
  missing(){const m=[];for(let i=0;i<this.total;i++)if(!this.pieces.has(i))m.push(i);return m;}
  complete(){return this.total>0&&this.pieces.size===this.total;}
  blob(){return concat([...Array(this.total)].map((_,i)=>this.pieces.get(i)));}
}

// ---------- 5. Turbo: many pitches at once, for laptops close together ----------
// Instead of one beep at a time, Turbo plays 2000 pitches together (1500 to 6497.5 Hz, 2.5 Hz apart) as one long chord.
// Each pitch carries information in how far its wave has shifted since the previous chord ("phase"):
// 4 possible shifts = 2 bits per pitch ("turbo2"), or 2 shifts = 1 bit per pitch ("turbo1", sturdier, half speed).
// A chord lasts 525 ms. Its first 125 ms are settling time in which the room's echoes of the previous chord die
// down; only the last 400 ms are listened to. Long chords are what make this work in a real, echoey room.
// One "frame" = start tone (60 ms; its pitch says turbo2 or turbo1) -> rising sweep (20 ms, pins the timing to a
// fraction of a sample) -> one reference chord -> data chords carrying 4 pieces -> a second sweep. The
// distance between the two sweeps measures how far the two laptops' sound-card clocks disagree, and is corrected. Every piece holds 191 bytes plus 48 repair bytes and its own CRC check.
const TB={R:40960,N:16384,G:5120,BIN0:600,K:2000,PAYLOAD:191,PARITY:48,PER_FRAME:4,REFS:1,C0:1400,C1:6600,CHIRP:0.02,GAP:0.005,TAIL:0.03,AMP:0.6,CLIP:2,LEVELS:{turbo2:2,turbo1:1}};
TB.PACKET_BYTES=7+TB.PAYLOAD+4+TB.PARITY;TB.SYM=TB.N+TB.G;TB.F0=TB.BIN0*TB.R/TB.N;TB.DF=TB.R/TB.N; // 250 bytes; 21504 samples (0.525 s); 1500 Hz; 2.5 Hz
const turboDataSymbols=level=>Math.ceil(TB.PER_FRAME*TB.PACKET_BYTES*8/(TB.K*TB.LEVELS[level]));
const turboLead=level=>3*SPEEDS[level]+TB.GAP+TB.CHIRP+TB.GAP; // start of the first reference chord
const turboAfterSync=level=>TB.GAP+TB.CHIRP+TB.GAP+(TB.REFS+turboDataSymbols(level))*TB.SYM/TB.R+TB.GAP+TB.CHIRP;
const turboSeconds=level=>3*SPEEDS[level]+turboAfterSync(level)+TB.TAIL; // one frame (4 pieces)
const GRAY=[0,1,3,2];
// slot j of a chord goes on pitch PERM[j]: each piece is spread over low and high pitches alike
const PERM=Array.from({length:TB.K},(_,j)=>(j*601)%TB.K); // shift number -> 2-bit value; neighbouring shifts differ by one bit only
const FFT_CACHE={};
function fft(re,im,inverse){ // in-place radix-2 FFT, length a power of 2
  const n=re.length;let c=FFT_CACHE[n];
  if(!c){const rev=new Uint32Array(n),bits=Math.log2(n);for(let i=0;i<n;i++){let r=0;for(let b=0;b<bits;b++)r|=((i>>b)&1)<<(bits-1-b);rev[i]=r;}
    const cs=new Float64Array(n/2),sn=new Float64Array(n/2);for(let i=0;i<n/2;i++){cs[i]=Math.cos(2*Math.PI*i/n);sn[i]=Math.sin(2*Math.PI*i/n);}c=FFT_CACHE[n]={rev,cs,sn};}
  for(let i=0;i<n;i++){const j=c.rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  const sg=inverse?1:-1;
  for(let len=2;len<=n;len<<=1){const h=len>>1,st=n/len;for(let i=0;i<n;i+=len)for(let j=0;j<h;j++){const wr=c.cs[j*st],wi=sg*c.sn[j*st],a=i+j,b=a+h;
    const xr=re[b]*wr-im[b]*wi,xi=re[b]*wi+im[b]*wr;re[b]=re[a]-xr;im[b]=im[a]-xi;re[a]+=xr;im[a]+=xi;}}
}
// Lanczos interpolation: value of the sound between samples (used to convert between sample rates)
function lanczos(get,x,a=4){const i0=Math.floor(x);let s=0,ws=0;for(let i=i0-a+1;i<=i0+a;i++){const d=x-i;let w;if(Math.abs(d)<1e-9)w=1;else{const pd=Math.PI*d;w=a*Math.sin(pd)*Math.sin(pd/a)/(pd*pd);}s+=w*get(i);ws+=w;}return s/ws;}
function chirpWave(sr){const n=Math.round(TB.CHIRP*sr),c=new Float32Array(n),q=new Float32Array(n),r=Math.round(0.001*sr);
  for(let i=0;i<n;i++){const t=i/sr,ph=2*Math.PI*(TB.C0*t+(TB.C1-TB.C0)*t*t/(2*TB.CHIRP)),e=i<r?0.5-0.5*Math.cos(Math.PI*i/r):i>=n-r?0.5-0.5*Math.cos(Math.PI*(n-i)/r):1;c[i]=e*Math.cos(ph);q[i]=e*Math.sin(ph);}return {c,q};}
function bytesToBits(bytes){const b=new Uint8Array(bytes.length*8);for(let i=0;i<b.length;i++)b[i]=(bytes[i>>3]>>(7-(i&7)))&1;return b;}
// The pieces of one frame: always 4 (a short transfer repeats its first pieces to fill the frame).
function turboFrames(packets){const out=[];for(let f=0;f*TB.PER_FRAME<packets.length;f++){const fr=[];for(let j=0;j<TB.PER_FRAME;j++)fr.push(packets[(f*TB.PER_FRAME+j)%packets.length]);out.push(fr);}return out;}
function synthTurbo(framePackets,level,sr,amp=TB.AMP){
  const bits=TB.LEVELS[level],S=turboDataSymbols(level),K=TB.K,N=TB.N,G=TB.G,stream=bytesToBits(concat(framePackets));
  const syms=TB.REFS+S,can=new Float32Array(syms*TB.SYM),ph=new Float64Array(K),re=new Float64Array(N),im=new Float64Array(N),fade=128;
  for(let k=0;k<K;k++)ph[k]=Math.PI*PERM[k]*PERM[k]/K; // reference chord: spread-out phases keep its loudest peaks low
  for(let s=0;s<syms;s++){
    if(s>=TB.REFS)for(let k=0;k<K;k++){let v=0;for(let j=0;j<bits;j++){const at=((s-TB.REFS)*K+k)*bits+j;v=(v<<1)|(at<stream.length?stream[at]:0);}ph[k]+=(bits===2?GRAY.indexOf(v)*Math.PI/2:v*Math.PI);}
    re.fill(0);im.fill(0);for(let k=0;k<K;k++){re[TB.BIN0+PERM[k]]=Math.cos(ph[k]);im[TB.BIN0+PERM[k]]=Math.sin(ph[k]);}
    fft(re,im,true); // one period of the chord; real part = sum of the 1000 cosines
    let rms=0;for(let t=0;t<N;t++)rms+=re[t]*re[t];rms=Math.sqrt(rms/N);const clip=TB.CLIP*rms;
    for(let t=0;t<TB.SYM;t++){let v=re[(t-G+N)%N];if(v>clip)v=clip;else if(v<-clip)v=-clip;let e=1;if(t<fade)e=0.5-0.5*Math.cos(Math.PI*t/fade);else if(t>=TB.SYM-fade)e=0.5-0.5*Math.cos(Math.PI*(TB.SYM-t)/fade);can[s*TB.SYM+t]=e*v/clip;}
  }
  const lead=turboLead(level),total=Math.ceil(turboSeconds(level)*sr),out=new Float32Array(total);
  const syncN=Math.round(3*SPEEDS[level]*sr),ramp=Math.round(0.004*sr),wS=2*Math.PI*M.SYNC_F[level]/sr;
  for(let n=0;n<syncN;n++){const e=n<ramp?0.5-0.5*Math.cos(Math.PI*n/ramp):n>=syncN-ramp?0.5-0.5*Math.cos(Math.PI*(syncN-n)/ramp):1;out[n]=amp*e*Math.sin(wS*n);}
  const ch=chirpWave(sr),c0=Math.round((3*SPEEDS[level]+TB.GAP)*sr);for(let i=0;i<ch.c.length;i++)out[c0+i]=amp*ch.c[i];
  const get=i=>i>=0&&i<can.length?can[i]:0,m0=Math.ceil(lead*sr),m1=Math.min(total,Math.floor((lead+can.length/TB.R)*sr));
  for(let m=m0;m<m1;m++)out[m]=amp*lanczos(get,(m/sr-lead)*TB.R);
  const e0=Math.round((lead+can.length/TB.R+TB.GAP)*sr);for(let i=0;i<ch.c.length;i++)out[e0+i]=amp*ch.c[i];
  return out;
}
// Reads one Turbo frame from the decoder's ring of samples. job.end = where the start tone stopped.
const CHIRP_CACHE={};
function decodeTurbo(dec,job){
  const sr=dec.sr,level=job.speed,bits=TB.LEVELS[level],S=turboDataSymbols(level),K=TB.K,N=TB.N,G=TB.G,ring=dec.ring,size=dec.size;
  const at=i=>ring[((i%size)+size)%size],ch=CHIRP_CACHE[sr]||(CHIRP_CACHE[sr]=chirpWave(sr));
  // 1. find the sweep: slide a copy of it over +-25 ms around where it should be and keep the best match
  const findChirp=(expect,span)=>{const Lc=ch.c.length,score=new Float64Array(2*span+1);let bi=0;
    for(let d=-span;d<=span;d++){const st=expect+d;let a=0,b=0;for(let i=0;i<Lc;i++){const x=at(st+i);a+=x*ch.c[i];b+=x*ch.q[i];}score[d+span]=Math.sqrt(a*a+b*b);if(score[d+span]>score[bi])bi=d+span;}
    let frac=0;if(bi>0&&bi<2*span){const y0=score[bi-1],y1=score[bi],y2=score[bi+1],den=y0-2*y1+y2;if(den<0)frac=0.5*(y0-y2)/den;}
    let e=0,ec=0;const st=expect+bi-span;for(let i=0;i<Lc;i++){const x=at(st+i);e+=x*x;ec+=ch.c[i]*ch.c[i];}
    return {at:expect+bi-span+frac,match:score[bi]/Math.sqrt(2*e*ec+1e-30)};}; // match: 1 = exactly the sweep, ~0.1 = unrelated sound
  const first=findChirp(Math.round(job.end+TB.GAP*sr),Math.round(0.025*sr));if(TB.debugMatch)TB.debugMatch(first.match);
  if(first.match<TB.MIN_MATCH)return []; // no sweep after the start tone: it was a voice or a whistle, not CodeCast
  const c1at=first.at;
  const gapC=(TB.CHIRP+TB.GAP+(TB.REFS+S)*TB.SYM/TB.R+TB.GAP)*sr; // nominal distance between the two sweeps
  const c2at=findChirp(Math.round(c1at+gapC),Math.round(0.0006*gapC/sr*sr)+3).at;
  const eps0=(c2at-c1at)/gapC-1; // clock difference between the laptops (e.g. 0.0002 = 200 parts per million)
  const d0=c1at+(TB.CHIRP+TB.GAP)*sr*(1+eps0); // first reference chord starts here (receiver samples)
  const syms=TB.REFS+S,re=new Float64Array(N),im=new Float64Array(N),got=new Map();
  const total=TB.PER_FRAME,need=()=>got.size<total;
  for(const a of [0.9,0.6,0.75]){ if(!need())break;
    const eps=eps0,step=sr/TB.R*(1+eps),Y=[]; // 2. measure every pitch of every chord (clock difference corrected)
    for(let s=0;s<syms;s++){const w0=s*TB.SYM+a*G;for(let t=0;t<N;t++){re[t]=lanczos(at,d0+(w0+t)*step);im[t]=0;}fft(re,im,false);
      const yr=new Float64Array(K),yi=new Float64Array(K);for(let k=0;k<K;k++){yr[k]=re[TB.BIN0+PERM[k]];yi[k]=im[TB.BIN0+PERM[k]];}Y.push([yr,yi]);}
    // 3. phase change from each chord to the next, per pitch (the room's own colouring cancels out)
    const D=S,zr=new Float64Array(D*K),zi=new Float64Array(D*K);
    for(let s=0;s<D;s++){const [ar,ai]=Y[TB.REFS+s-1],[br,bi2]=Y[TB.REFS+s];for(let k=0;k<K;k++){zr[s*K+k]=br[k]*ar[k]+bi2[k]*ai[k];zi[s*K+k]=bi2[k]*ar[k]-br[k]*ai[k];}}
    const stepA=bits===2?Math.PI/2:Math.PI,nsh=bits===2?4:2,mag=new Float64Array(D*K),mag2=new Float64Array(D*K);
    // how sure each reading is: the distance to the nearest wrong answer, compared with the strength of both chords
    for(let s=0;s<D;s++){const [ar,ai]=Y[TB.REFS+s-1],[br,bi2]=Y[TB.REFS+s];for(let k=0;k<K;k++){const i=s*K+k,z=Math.hypot(zr[i],zi[i]);mag[i]=Math.sqrt(z);mag2[i]=z/Math.sqrt(ar[k]*ar[k]+ai[k]*ai[k]+br[k]*br[k]+bi2[k]*bi2[k]+1e-30);}}
    let c0=0,c1=0;const bytesPer=TB.PACKET_BYTES,bitsPer=bytesPer*8;
    for(let pass=0;pass<3&&need();pass++){
      const stream=new Uint8Array(D*K*bits),conf=new Float64Array(D*K);let sw=0,sf=0,sff=0,sr0=0,sfr=0;
      for(let i=0;i<D*K;i++){const f=PERM[i%K]/K;let th=Math.atan2(zi[i],zr[i])-(c0+c1*f);th=((th%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
        const q=Math.round(th/stepA),r=th-q*stepA,v=bits===2?GRAY[q%nsh]:q%nsh;conf[i]=Math.sin(Math.max(0,stepA/2-Math.abs(r)))*mag2[i];
        for(let j=0;j<bits;j++)stream[i*bits+j]=(v>>(bits-1-j))&1;const w=mag[i]*mag[i];sw+=w;sf+=w*f;sff+=w*f*f;sr0+=w*r;sfr+=w*f*r;}
      for(let p=0;p<total;p++){if(got.has(p))continue;
        const bytes=new Uint8Array(bytesPer),bconf=new Float64Array(bytesPer).fill(Infinity);
        for(let b=0;b<bitsPer;b++){const g=p*bitsPer+b;bytes[b>>3]|=stream[g]<<(7-(b&7));const sym=Math.floor(g/bits);if(conf[sym]<bconf[b>>3])bconf[b>>3]=conf[sym];}
        if(TB.debug)TB.debug(bytes,{a,pass,p,eps});
        const order=[...Array(bytesPer).keys()].sort((x,y)=>bconf[x]-bconf[y]);
        for(let e=0;e<=TB.PARITY;e+=4){const pk=parsePacket(bytes,order.slice(0,e),TB.PAYLOAD,TB.PARITY);if(pk){pk.shift=a;got.set(p,pk);break;}}
      }
      const det=sw*sff-sf*sf;if(sw<=0||Math.abs(det)<1e-12)break;const d1=(sw*sfr-sf*sr0)/det,dc=(sr0-d1*sf)/sw;c1+=d1;c0+=dc; // leftover slow turning: removed
    }
  }
  return [...got.values()];
}
// Transfer id = first 2 bytes of the SHA-256 in the header, so pieces of different transfers never mix.
function transferIdOf(blob){return (blob[9]<<8)|blob[10];}

return {DICT,BYWORD,pack,unpack,unpackBytes,bytesToWords,wordsToBytes,matchWord,transcriptToWords,editDistance,
  crc32,rsEncode,rsDecode,MODEM:M,SPEEDS,makePackets,parsePacket,packetToTones,synthPacket,ToneDecoder,PacketCollector,transferIdOf,hex,TURBO:TB,synthTurbo,turboSeconds,turboFrames};
})();
if(typeof module!=='undefined')module.exports=CodeCastCore;
