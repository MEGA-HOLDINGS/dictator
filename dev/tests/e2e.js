// End-to-end test of the real index.html in a simulated browser (jsdom) with a fake speaker and fake microphone.
// 1) Sender page: paste code, press "Send as sound"; capture every sound buffer the page schedules -> sender.wav
// 2) (outside) degrade sender.wav through a simulated room -> room.wav
// 3) Receiver page: opened at #receive with microphone permission already granted -> must start listening by itself;
//    feed room.wav through the fake microphone; the page must show VERIFIED and the exact code.
// usage: node e2e.js send <html> <source.txt> <speed> <out.wav>   |   node e2e.js receive <html> <room.wav> <source.txt>
//        node e2e.js speech <html> <source.txt>
const {JSDOM}=require('jsdom');
const fs=require('fs'),W=require('./wav.js'),nodeCrypto=require('crypto');
const [mode,htmlPath,a3,a4,a5]=process.argv.slice(2);
const html=fs.readFileSync(htmlPath,'utf8');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function makeWindow(url,{sampleRate,micGranted,speech}){
  const log={scheduled:[],gum:null,worklets:[],rec:null};
  const dom=new JSDOM(html,{url,runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
    for(const k of ['TextEncoder','TextDecoder','CompressionStream','DecompressionStream','Response','ReadableStream','WritableStream','TransformStream'])w[k]=globalThis[k];
    w.Blob=globalThis.Blob; // Node Blob has .stream(), needed for gzip
    Object.defineProperty(w,'crypto',{value:nodeCrypto.webcrypto});
    Object.defineProperty(w,'isSecureContext',{value:true});
    w.URL.createObjectURL=()=> 'blob:fake';w.URL.revokeObjectURL=()=>{};
    w.HTMLAnchorElement.prototype.click=function(){log.download=this.download;};
    class FakeCtx{constructor(){this.sampleRate=sampleRate;this.currentTime=0;this.state='running';this.destination={};this.audioWorklet={addModule:async()=>{}};log.ctx=this;}
      createGain(){return {gain:{value:1},connect(){},disconnect(){}};}
      createBuffer(ch,len,sr){return {duration:len/sr,copyToChannel(d){this.data=Float32Array.from(d);}};}
      createBufferSource(){const s={connect(){},stop(){},start(when){log.scheduled.push({when,data:s.buffer.data});}};return s;}
      createMediaStreamSource(){return {connect(){}};}
      async resume(){this.state='running';} async close(){this.state='closed';} async setSinkId(id){log.sink=id;}}
    FakeCtx.prototype.setSinkId=FakeCtx.prototype.setSinkId;
    w.AudioContext=FakeCtx;
    w.AudioWorkletNode=class{constructor(){this.port={onmessage:null};log.worklets.push(this);}connect(){}disconnect(){}};
    const track={label:'Fake Array Microphone',stop(){},onended:null};
    Object.defineProperty(w.navigator,'mediaDevices',{value:{getUserMedia:async c=>{log.gum=c;return {getAudioTracks:()=>[track],getTracks:()=>[track]};},enumerateDevices:async()=>[{kind:'audioinput',deviceId:'mic-1',label:'Fake Array Microphone'},{kind:'audiooutput',deviceId:'spk-1',label:'Fake Speakers'}],addEventListener(){}}});
    Object.defineProperty(w.navigator,'permissions',{value:{query:async()=>({state:micGranted?'granted':'prompt'})}});
    if(speech){w.webkitSpeechRecognition=class{constructor(){log.rec=this;}start(){this.started=true;}abort(){}};}
  }});
  return {dom,w:dom.window,log};
}
(async()=>{
  if(mode==='send'){
    const src=fs.readFileSync(a3,'utf8');const {w,log}=makeWindow('https://example.test/dictator/',{sampleRate:48000});
    await sleep(100);const d=w.document;
    d.getElementById('source').value=src;d.getElementById('source').dispatchEvent(new w.Event('input'));
    d.getElementById('txspeed').value=a4;d.getElementById('txrepeat').checked=false;
    d.getElementById('txplay').click();
    for(let i=0;i<300;i++){await sleep(260);log.ctx.currentTime+=5;if(d.getElementById('txstop').disabled)break;}
    const st=d.getElementById('txstatus').textContent;
    const sr=48000,end=Math.max(...log.scheduled.map(s=>s.when*sr+s.data.length));const out=new Float32Array(Math.ceil(end)+sr);
    for(const s of log.scheduled)out.set(s.data,Math.round(s.when*sr));
    W.write(a5,out,sr);
    console.log(JSON.stringify({scheduledBuffers:log.scheduled.length,seconds:+(out.length/sr).toFixed(1),details:d.getElementById('stattone').textContent,status:st.slice(0,90)}));
    process.exit(0);
  }
  if(mode==='receive'){
    const src=fs.readFileSync(a4,'utf8');const {sr,samples}=W.read(a3);
    const {w,log}=makeWindow('https://example.test/dictator/#receive',{sampleRate:sr,micGranted:true});
    await sleep(300);const d=w.document;
    const autoStarted=!!log.gum&&log.worklets.length===1;
    const node=log.worklets[0];let levelSeen=0,hearSeen='';
    for(let i=0;i<samples.length;i+=2048){node.port.onmessage({data:samples.slice(i,i+2048)});if(i%(sr*5)<2048){await sleep(120);levelSeen=Math.max(levelSeen,parseFloat(d.getElementById('rxlevel').style.width)||0);const h=d.getElementById('rxhear').textContent;if(h.includes('✓'))hearSeen=h;}}
    await sleep(800);
    const rec=d.getElementById('recovered').value,status=d.getElementById('rxstatus').textContent;
    console.log(JSON.stringify({autoStartedListening:autoStarted,micSettings:log.gum&&log.gum.audio,activeTab:d.querySelector('.panel.active').id,maxLevelBarPercent:levelSeen,hearLine:hearSeen,piecesShown:d.querySelectorAll('#rxpieces span.got').length+'/'+d.querySelectorAll('#rxpieces span').length,exactMatch:rec===src,status:status.slice(0,110),micStoppedAfterSuccess:d.getElementById('rxstart').disabled===false}));
    process.exit(rec===src?0:1);
  }
  if(mode==='speech'){
    const src=fs.readFileSync(a3,'utf8');const C=require('../src/core.js');const p=await C.pack(src);
    // what a speech recogniser might type: capitals, commas, some near-misses and plurals
    const variants={kitten:'Kitchen',candle:'candles',forest:'Forrest',needle:'needles',eagle:'Eagle.',marble:'marbles',jacket:'Jacket,'};
    const heard=p.words.map((x,i)=>i%7===3&&variants[x]?variants[x]:x);
    const {w,log}=makeWindow('https://example.test/dictator/#receive',{sampleRate:48000,micGranted:false,speech:true});
    await sleep(200);const d=w.document;d.getElementById('rxspeech').checked=true;d.getElementById('rxstart').click();await sleep(300);
    const rec=log.rec;const chunk=10;
    for(let i=0;i<heard.length;i+=chunk){const text=heard.slice(i,i+chunk).join(', ');rec.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});if(i%200===0)await sleep(10);}
    await sleep(1500);
    const out=d.getElementById('recovered').value;
    console.log(JSON.stringify({speechStarted:!!(rec&&rec.started),nearMissesTyped:heard.filter((x,i)=>x!==p.words[i]).length,wordsRecognised:d.getElementById('recvwords').textContent,exactMatch:out===src,status:d.getElementById('rxstatus').textContent.slice(0,100)}));
    process.exit(out===src?0:1);
  }
})().catch(e=>{console.error(e);process.exit(2);});
