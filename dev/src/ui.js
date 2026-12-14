'use strict';
const C=CodeCastCore,$=id=>document.getElementById(id),enc=new TextEncoder();
function setStatus(el,msg,kind=''){el.textContent=msg;el.className='status'+(kind?' '+kind:'')+(el.id==='rxstatus'?' pad':'');}
function banner(msg){const b=$('banner');if(!msg){b.classList.add('hidden');return;}b.textContent=msg;b.classList.remove('hidden');}
const store={get(k,d){try{const v=localStorage.getItem('codecast.'+k);return v===null?d:v;}catch(e){return d;}},set(k,v){try{localStorage.setItem('codecast.'+k,v);}catch(e){}}};
function fmtTime(sec){if(sec<9.95)return Math.max(0.1,sec).toFixed(1)+' s';sec=Math.round(sec);return sec<90?sec+' s':Math.round(sec/60)+' min';}

// ---------- Tabs (the address can end in #receive to open straight on the receiving page) ----------
function switchTab(name,remember=true){for(const id of ['send','receive','help']){$(id).classList.toggle('active',id===name);$('tab-'+id).classList.toggle('active',id===name);$('tab-'+id).setAttribute('aria-selected',String(id===name));}if(remember){store.set('tab',name);history.replaceState(null,'','#'+name);}}
for(const id of ['send','receive','help'])$('tab-'+id).addEventListener('click',()=>switchTab(id));

// ---------- Sender: source text ----------
let rawSource=null,rawSourceView=null,prepared=null;
function normalizedToRawIndex(raw,position){let j=0,i=0;while(i<raw.length&&j<position){if(raw[i]==='\r'&&raw[i+1]==='\n')i+=2;else i++;j++;}return i;}
function rememberRaw(text){rawSource=text;rawSourceView=$('source').value;}
function getSelectionText(){const el=$('source'),a=el.selectionStart,b=el.selectionEnd;if(rawSource!==null&&rawSourceView===el.value)return b>a?rawSource.slice(normalizedToRawIndex(rawSource,a),normalizedToRawIndex(rawSource,b)):rawSource;return b>a?el.value.slice(a,b):el.value;}
function invalidate(){prepared=null;$('play').disabled=true;$('copywords').disabled=true;for(const id of ['statbytes','statsha','stattone','statwords'])$(id).textContent='—';$('wordspreview').textContent='';if(speech.active)stopSpeech(false);}
$('source').addEventListener('input',()=>{rawSource=null;rawSourceView=null;invalidate();});
$('source').addEventListener('select',()=>{prepared=null;});
$('source').addEventListener('paste',e=>{const el=$('source');if(el.value===''&&e.clipboardData){const t=e.clipboardData.getData('text/plain');if(t){e.preventDefault();el.value=t;rememberRaw(t);invalidate();}}});
$('clear').onclick=()=>{$('source').value='';rawSource=null;invalidate();$('source').focus();};
$('sample').onclick=()=>{$('source').value='def greet(name):\n    message = f"Hello, {name}!"\n    return message\n\nprint(greet("World"))\n';rememberRaw($('source').value);invalidate();};
$('choosefile').onclick=()=>$('file').click();
$('file').onchange=async e=>{const f=e.target.files&&e.target.files[0];if(!f)return;try{if(f.size>1000000)throw Error('Choose a file under 1 MB.');const t=await f.text();$('source').value=t;rememberRaw(t);invalidate();setStatus($('txstatus'),'Loaded '+f.name+'. Send it all, or highlight a part first.','success');}catch(err){setStatus($('txstatus'),err.message,'error');}e.target.value='';};
$('paste').onclick=async()=>{try{if(!navigator.clipboard||!navigator.clipboard.readText)throw Error('This browser blocks clipboard reading here.');const t=await navigator.clipboard.readText();$('source').value=t;rememberRaw(t);invalidate();setStatus($('txstatus'),'Pasted. Ready to send.','success');}catch(e){setStatus($('txstatus'),e.message+' Click in the code box and press Ctrl+V instead.','error');$('source').focus();}};

// Packs the current text once and shows the sizes; reused until the text or selection changes.
async function prepare(){
  const src=getSelectionText();if(!src)throw Error('Paste or open some code first.');
  if(prepared&&prepared.src===src)return prepared;
  const p=await C.pack(src),id=C.transferIdOf(p.blob),packets=C.makePackets(p.blob,id);
  const tpackets=C.makePackets(p.blob,id,C.TURBO.PAYLOAD,C.TURBO.PARITY),frames=C.turboFrames(tpackets); // Turbo: bigger pieces, 4 per frame
  prepared={src,...p,packets,tpackets,frames};showDetails();return prepared;
}
const isTurbo=sp=>sp==='turbo';
const turboLevel=round=>round%2?'turbo2':'turbo1'; // odd rounds fastest, even rounds the sturdier half-speed version
function toneRoundSeconds(p,speed,round=1){return isTurbo(speed)?p.frames.length*C.turboSeconds(turboLevel(round)):p.packets.length*(3+C.MODEM.PACKET_SYMBOLS+4)*C.SPEEDS[speed];}
function piecesOf(p,speed){return isTurbo(speed)?p.tpackets.length:p.packets.length;}
function unitsOf(p,speed){return isTurbo(speed)?p.frames.length:p.packets.length;}
function synthUnit(p,speed,i,round,sr){return isTurbo(speed)?C.synthTurbo(p.frames[i],turboLevel(round),sr):C.synthPacket(p.packets[i],speed,sr);}
function showDetails(){if(!prepared)return;const p=prepared,sp=$('txspeed').value;
  $('statbytes').textContent=p.original.toLocaleString();$('statsha').textContent=p.hash.slice(0,12);
  $('stattone').textContent=piecesOf(p,sp)+' pieces · '+fmtTime(toneRoundSeconds(p,sp))+(isTurbo(sp)?' (backup rounds '+fmtTime(toneRoundSeconds(p,sp,2))+')':'');
  $('statwords').textContent=p.words.length.toLocaleString()+' · ~'+Math.max(1,Math.ceil(p.words.length/145))+' min';
  $('wordspreview').textContent=p.words.join(' ');}
$('txspeed').onchange=()=>{store.set('txspeed3',$('txspeed').value);showDetails();};
$('txspeed').value=store.get('txspeed3','turbo');if(!$('txspeed').value)$('txspeed').value='turbo';

// ---------- Sender: sound signal ----------
const tx={ctx:null,gain:null,timer:null,queue:[],next:0,round:0,playing:false,sources:[]};
$('txvolume').oninput=()=>{$('txvolumevalue').textContent=Math.round($('txvolume').value*100)+'%';if(tx.gain)tx.gain.gain.value=Number($('txvolume').value);store.set('txvolume',$('txvolume').value);};
$('txvolume').value=store.get('txvolume','0.8');$('txvolume').oninput();
async function txContext(){
  if(!window.AudioContext&&!window.webkitAudioContext)throw Error('This browser cannot play generated sound. Use Chrome or Edge.');
  if(!tx.ctx){tx.ctx=new (window.AudioContext||window.webkitAudioContext)();tx.gain=tx.ctx.createGain();tx.gain.connect(tx.ctx.destination);}
  tx.gain.gain.value=Number($('txvolume').value);
  const sink=$('txspeaker').value;if(tx.ctx.setSinkId){try{await tx.ctx.setSinkId(sink||'');}catch(e){/* keep the default speaker */}}
  if(tx.ctx.state!=='running')await tx.ctx.resume();
  return tx.ctx;
}
function playBuffer(samples,when){const ctx=tx.ctx,b=ctx.createBuffer(1,samples.length,ctx.sampleRate);b.copyToChannel(samples,0);const s=ctx.createBufferSource();s.buffer=b;s.connect(tx.gain);s.start(when);tx.sources.push(s);s.onended=()=>{tx.sources=tx.sources.filter(x=>x!==s);};return b.duration;}
function txStop(msg){tx.playing=false;clearInterval(tx.timer);tx.timer=null;for(const s of tx.sources){try{s.stop();}catch(e){}}tx.sources=[];tx.queue=[];$('txstop').disabled=true;$('txplay').disabled=false;$('txprogress').style.width='0';if(msg)setStatus($('txstatus'),msg);}
$('txstop').onclick=()=>txStop('Stopped.');
$('txplay').onclick=async()=>{
  try{
    txStop();const p=await prepare(),ctx=await txContext(),speed=$('txspeed').value;
    tx.playing=true;tx.round=1;tx.next=0;tx.at=ctx.currentTime+0.5;tx.speed=speed;tx.p=p;
    $('txstop').disabled=false;$('txplay').disabled=true;
    const schedule=()=>{ // keeps about 20 seconds of sound queued, so a busy or hidden tab does not cause gaps
      if(!tx.playing)return;
      while(tx.at<ctx.currentTime+20){
        if(tx.next>=unitsOf(p,speed)){if(!$('txrepeat').checked)break;tx.next=0;tx.round++;}
        const i=tx.next++,start=tx.at;tx.at+=playBuffer(synthUnit(p,speed,i,tx.round,ctx.sampleRate),start);tx.queue.push({i,round:tx.round,start,end:tx.at});
      }
      const now=ctx.currentTime;tx.queue=tx.queue.filter(q=>q.end>now);const cur=tx.queue[0];
      if(!cur){txStop('Finished one round. If the receiver still misses pieces, press Send as sound again (or tick “Keep repeating”).');return;}
      if(cur.start<=now){const n=unitsOf(p,speed),what=isTurbo(speed)?'part':'piece';$('txprogress').style.width=Math.round((cur.i+(now-cur.start)/(cur.end-cur.start))/n*100)+'%';
        setStatus($('txstatus'),'Playing '+what+' '+(cur.i+1)+' of '+n+' (round '+cur.round+(isTurbo(speed)?(cur.round%2?', fastest':', sturdier backup'):'')+'). One round takes about '+fmtTime(toneRoundSeconds(p,speed,cur.round))+'. The receiver shows the code by itself once every piece is in.');}
    };
    schedule();tx.timer=setInterval(schedule,250);
  }catch(e){txStop();setStatus($('txstatus'),e.message,'error');}
};
$('txtest').onclick=async()=>{try{const ctx=await txContext(),sr=ctx.sampleRate,n=Math.round(sr*1.0),f=C.MODEM.SYNC_F.safe,s=new Float32Array(n);for(let i=0;i<n;i++){const e=Math.min(1,i/(sr*0.01),(n-i)/(sr*0.01));s[i]=0.6*e*Math.sin(2*Math.PI*f*i/sr);}playBuffer(s,ctx.currentTime+0.05);setStatus($('txstatus'),'Played a 1-second test beep. The receiving page should say it heard a CodeCast tone.','success');}catch(e){setStatus($('txstatus'),e.message,'error');}};
$('txwav').onclick=async()=>{try{const p=await prepare(),sr=48000,speed=$('txspeed').value,parts=[new Float32Array(sr/2)];for(let r=1;r<=(isTurbo(speed)?2:1);r++)for(let i=0;i<unitsOf(p,speed);i++)parts.push(synthUnit(p,speed,i,r,sr));const n=parts.reduce((a,b)=>a+b.length,0),buf=new DataView(new ArrayBuffer(44+n*2));const w=(o,t)=>{for(let i=0;i<t.length;i++)buf.setUint8(o+i,t.charCodeAt(i));};w(0,'RIFF');buf.setUint32(4,36+n*2,true);w(8,'WAVEfmt ');buf.setUint32(16,16,true);buf.setUint16(20,1,true);buf.setUint16(22,1,true);buf.setUint32(24,sr,true);buf.setUint32(28,sr*2,true);buf.setUint16(32,2,true);buf.setUint16(34,16,true);w(36,'data');buf.setUint32(40,n*2,true);let o=44;for(const part of parts)for(const v of part){buf.setInt16(o,Math.max(-32768,Math.min(32767,Math.round(v*32767))),true);o+=2;}download(new Blob([buf],{type:'audio/wav'}),'CodeCast-'+speed+'.wav');setStatus($('txstatus'),'Saved a sound file. You can play it from any device near the receiving laptop.','success');}catch(e){setStatus($('txstatus'),e.message,'error');}};
async function listOutputs(){if(!(window.AudioContext&&AudioContext.prototype.setSinkId)||!navigator.mediaDevices||!navigator.mediaDevices.enumerateDevices)return;try{const outs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audiooutput'&&d.deviceId&&d.deviceId!=='default');if(outs.length<1)return;const sel=$('txspeaker'),prior=store.get('txspeaker','');sel.innerHTML='<option value="">Default speaker</option>';outs.forEach((d,i)=>{const o=document.createElement('option');o.value=d.deviceId;o.textContent=d.label||('Speaker '+(i+1));sel.appendChild(o);});sel.value=[...sel.options].some(o=>o.value===prior)?prior:'';$('txspeakerbox').classList.remove('hidden');}catch(e){}}
$('txspeaker').onchange=()=>{store.set('txspeaker',$('txspeaker').value);if(tx.ctx&&tx.ctx.setSinkId)tx.ctx.setSinkId($('txspeaker').value||'').catch(()=>{});};

// ---------- Sender: spoken words (unchanged method) ----------
const SYMBOL={'(':'open parenthesis',')':'close parenthesis','[':'open bracket',']':'close bracket','{':'open brace','}':'close brace','=':'equals sign','+':'plus sign','-':'hyphen','*':'asterisk','/':'forward slash','\\':'backslash','_':'underscore','.':'period',',':'comma',':':'colon',';':'semicolon','!':'exclamation mark','?':'question mark','@':'at sign','#':'number sign','&':'ampersand','%':'percent sign','^':'caret','|':'pipe','<':'less than sign','>':'greater than sign','"':'open quotes',"'":'apostrophe','`':'backtick','~':'tilde','$':'dollar sign'};
function narrate(src){const tokens=[];for(const hit of src.matchAll(/\r\n|\r|\n|[A-Za-z0-9]+|[ \t]+|./gs)){const t=hit[0];if(t==='\n'||t==='\r'||t==='\r\n')tokens.push('new line');else if(/^[ \t]+$/.test(t)){for(const c of t)tokens.push(c==='\t'?'tab':'space');}else if(/^[A-Za-z0-9]+$/.test(t))tokens.push(t);else tokens.push(SYMBOL[t]||('unicode symbol '+t.codePointAt(0).toString(16)));}return tokens;}
function voices(){const select=$('voice'),prior=select.value;select.innerHTML='<option value="">Default system voice</option>';if(!window.speechSynthesis)return;const english=speechSynthesis.getVoices().map((v,i)=>({v,i})).filter(o=>/^en(-|_)/i.test(o.v.lang));for(const {v,i} of english){const opt=document.createElement('option');opt.value=String(i);opt.textContent=v.name+' ('+v.lang+')'+(v.localService?' • local':'');select.appendChild(opt);}if(prior)select.value=prior;else{const local=english.find(x=>x.v.localService&&/^en-US/i.test(x.v.lang))||english.find(x=>x.v.localService)||english[0];if(local)select.value=String(local.i);}}
if(window.speechSynthesis){voices();speechSynthesis.onvoiceschanged=voices;}
$('rate').oninput=()=>$('ratevalue').textContent=Number($('rate').value).toFixed(2)+'×';
const speech={tokens:[],at:0,active:false,paused:false,epoch:0,timer:null,label:''};
$('prepare').onclick=async()=>{stopSpeech(false);try{const p=await prepare();$('play').disabled=false;$('copywords').disabled=false;setStatus($('playstatus'),'Ready: '+p.words.length+' code words. On the receiver tick “Also type spoken words” and press Start listening, then press Speak verified words.','success');}catch(e){setStatus($('playstatus'),e.message,'error');}};
$('copywords').onclick=()=>prepared&&copyText(prepared.words.join(' '),$('playstatus'));
function speakStart(tokens,label){if(!window.speechSynthesis||!window.SpeechSynthesisUtterance){setStatus($('playstatus'),'This browser cannot speak. Use Chrome or Edge.','error');return;}stopSpeech(false);Object.assign(speech,{tokens,at:0,active:true,paused:false,label});$('pause').disabled=false;$('stop').disabled=false;$('pause').textContent='⏸ Pause';nextPhrase(++speech.epoch);}
function nextPhrase(epoch){if(epoch!==speech.epoch||!speech.active||speech.paused)return;if(speech.at>=speech.tokens.length){speech.active=false;$('pause').disabled=true;$('stop').disabled=true;$('progress').style.width='100%';setStatus($('playstatus'),speech.label+' finished. The receiver checks the words automatically.','success');return;}const size=Number($('wordsperchunk').value)||10,from=speech.at,until=Math.min(from+size,speech.tokens.length);speech.at=until;const u=new SpeechSynthesisUtterance(speech.tokens.slice(from,until).join(', '));const vi=$('voice').value;if(vi!=='')u.voice=speechSynthesis.getVoices()[Number(vi)]||null;u.lang=(u.voice&&u.voice.lang)||'en-US';u.rate=Number($('rate').value);u.volume=1;u.onend=()=>{if(epoch===speech.epoch&&speech.active&&!speech.paused)speech.timer=setTimeout(()=>nextPhrase(epoch),Number($('interval').value));};u.onerror=e=>{if(epoch!==speech.epoch||!speech.active)return;stopSpeech(false);setStatus($('playstatus'),'Speech engine error: '+e.error+'. Pick another voice and retry.','error');};$('progress').style.width=Math.round(from/speech.tokens.length*100)+'%';setStatus($('playstatus'),speech.label+' — '+until+' / '+speech.tokens.length+' words.');speechSynthesis.speak(u);}
function stopSpeech(report=true){speech.epoch++;clearTimeout(speech.timer);speech.timer=null;if(window.speechSynthesis)speechSynthesis.cancel();speech.active=false;speech.paused=false;$('pause').disabled=true;$('stop').disabled=true;$('pause').textContent='⏸ Pause';if(report)setStatus($('playstatus'),'Playback stopped.');}
$('play').onclick=()=>{if(prepared)speakStart(prepared.words,'Verified words');};
$('quick').onclick=()=>{const src=getSelectionText();if(!src){setStatus($('playstatus'),'Paste source code first.','error');return;}speakStart(narrate(src),'Direct commands (not exact)');};
$('pause').onclick=()=>{if(!speech.active)return;if(!speech.paused){speech.paused=true;speech.epoch++;clearTimeout(speech.timer);speechSynthesis.cancel();speech.at=Math.max(0,speech.at-(Number($('wordsperchunk').value)||10));$('pause').textContent='▶ Resume';setStatus($('playstatus'),'Paused. Resume repeats the last phrase; repeated words make the check fail, so delete them in the receiver transcript if needed.');}else{speech.paused=false;$('pause').textContent='⏸ Pause';nextPhrase(++speech.epoch);}};
$('stop').onclick=()=>stopSpeech(true);

// ---------- Receiver: shared result handling ----------
let verified=null;
function showVerified(out,how){
  verified=out;$('recovered').value=out.code;$('recvbytes').textContent=out.bytes.toLocaleString();$('recvsha').textContent='MATCH';$('copycode').disabled=false;$('savecode').disabled=false;
  setStatus($('rxstatus'),'✓ VERIFIED ('+how+'). All '+out.bytes+' bytes match the sender’s SHA-256 ('+out.hash.slice(0,16)+'…). You can copy or save the code.','success');
  rxStop(false);
}
function resetResult(){verified=null;$('recovered').value='';$('copycode').disabled=true;$('savecode').disabled=true;$('recvbytes').textContent='—';$('recvsha').textContent='—';}
$('copycode').onclick=()=>verified&&copyText(verified.code,$('rxstatus'));
$('savecode').onclick=()=>verified&&download(new Blob([enc.encode(verified.code)],{type:'text/plain;charset=utf-8'}),'CodeCast-recovered-code.txt');
$('rxreset').onclick=()=>{resetResult();collector.reset();drawPieces();$('transcript').value='';updateWordStats();setStatus($('rxstatus'),'Cleared. Press “Start listening” for the next transfer.');};

// ---------- Receiver: sound signal ----------
const collector=new C.PacketCollector();
const rx={ctx:null,stream:null,node:null,sink:null,decoder:null,on:false,timer:null,lastStart:0,rms:0,rec:null,wantSpeech:false};
function drawPieces(){const el=$('rxpieces');el.innerHTML='';if(!collector.total)return;for(let i=0;i<collector.total;i++){const d=document.createElement('span');d.className=collector.pieces.has(i)?'got':'';d.title='Piece '+(i+1);el.appendChild(d);}}
async function onPiece(p){
  if(verified)return;
  const isNew=collector.add(p);if(!isNew)return;drawPieces();
  if(!collector.complete()){const miss=collector.missing();setStatus($('rxstatus'),'Hearing the sound signal: '+collector.pieces.size+' of '+collector.total+' pieces. '+(miss.length<=12?'Still missing: '+miss.map(x=>x+1).join(', ')+'. ':'')+'Keep the sender playing; missing pieces come round again.');return;}
  try{showVerified(await C.unpackBytes(collector.blob()),'sound signal');}
  catch(e){$('recvsha').textContent='FAILED';setStatus($('rxstatus'),'✕ All pieces arrived but the final check failed: '+e.message+' Press “Start a new transfer” and send again.','error');collector.reset();}
}
function onToneStat(s){if(s.kind==='start')rx.lastStart=performance.now();}
const TAP_CODE='class CodeCastTap extends AudioWorkletProcessor{constructor(){super();this.buf=new Float32Array(2048);this.n=0;}process(inputs){const ch=inputs[0]&&inputs[0][0];if(ch){for(let i=0;i<ch.length;i++){this.buf[this.n++]=ch[i];if(this.n===this.buf.length){this.port.postMessage(this.buf);this.buf=new Float32Array(2048);this.n=0;}}}return true;}}registerProcessor("codecast-tap",CodeCastTap);';
function micProblem(e){
  const n=e&&e.name;
  if(n==='NotAllowedError'||n==='SecurityError')return 'The microphone is blocked. Click the icon to the left of the address bar → Microphone → Allow, then press Start listening again. On Windows also check Settings → Privacy & security → Microphone (“Let desktop apps access your microphone”).';
  if(n==='NotFoundError'||n==='OverconstrainedError')return 'No microphone was found (or the chosen one is unplugged). Plug one in or pick “Default microphone”.';
  if(n==='NotReadableError'||n==='AbortError')return 'Windows or another app is holding the microphone. Close apps that use it (Teams, Zoom, voice typing) and try again.';
  return 'Could not start the microphone: '+((e&&e.message)||e);
}
async function rxStart(){
  if(rx.on)return;
  if(!window.isSecureContext||!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){setStatus($('rxstatus'),'This browser only allows the microphone on secure pages. Open CodeCast from its https:// address (or as a file) in Chrome or Edge.','error');return;}
  try{
    setStatus($('rxstatus'),'Asking the browser for the microphone… choose “Allow” if it asks.');
    const id=$('rxmic').value,audio={echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1};
    if(id)audio.deviceId={exact:id};
    // Echo cancellation and noise suppression are switched off on purpose: they treat steady beeps as noise and remove them.
    rx.stream=await navigator.mediaDevices.getUserMedia({audio});
    rx.ctx=new (window.AudioContext||window.webkitAudioContext)();
    const src=rx.ctx.createMediaStreamSource(rx.stream);rx.sink=rx.ctx.createGain();rx.sink.gain.value=0;rx.sink.connect(rx.ctx.destination);
    rx.decoder=new C.ToneDecoder(rx.ctx.sampleRate,onPiece,onToneStat);
    const feed=data=>{if(!rx.on)return;let s=0;for(let i=0;i<data.length;i++)s+=data[i]*data[i];rx.rms=Math.max(Math.sqrt(s/data.length),rx.rms*0.85);rx.decoder.push(data);};
    try{const url=URL.createObjectURL(new Blob([TAP_CODE],{type:'application/javascript'}));await rx.ctx.audioWorklet.addModule(url);URL.revokeObjectURL(url);rx.node=new AudioWorkletNode(rx.ctx,'codecast-tap');rx.node.port.onmessage=e=>feed(e.data);}
    catch(e){rx.node=rx.ctx.createScriptProcessor(4096,1,1);rx.node.onaudioprocess=ev=>feed(ev.inputBuffer.getChannelData(0).slice(0));}
    src.connect(rx.node);rx.node.connect(rx.sink);
    rx.on=true;rx.track=rx.stream.getAudioTracks()[0];rx.track.onended=()=>{rxStop(false);setStatus($('rxstatus'),'The microphone was disconnected. Press Start listening again.','error');};
    $('rxstart').disabled=true;$('rxstop').disabled=false;store.set('listened','1');
    if(rx.ctx.state!=='running'){try{await rx.ctx.resume();}catch(e){}}
    if(rx.ctx.state!=='running'){banner('Click anywhere on this page to start hearing (the browser needs one click before it lets a page process sound).');const go=()=>{rx.ctx&&rx.ctx.resume().then(()=>banner(''));};document.addEventListener('pointerdown',go,{once:true});document.addEventListener('keydown',go,{once:true});}
    await listMics();
    rx.timer=setInterval(rxMeter,100);
    setStatus($('rxstatus'),'Listening with “'+(rx.track.label||'microphone')+'”. Press Test beep or Send as sound on the other laptop.');
    if($('rxspeech').checked)speechStart();
  }catch(e){rxStop(false);setStatus($('rxstatus'),micProblem(e),'error');}
}
function rxStop(report=true){
  rx.on=false;clearInterval(rx.timer);rx.timer=null;speechStop();
  if(rx.node){try{rx.node.disconnect();}catch(e){}rx.node=null;}
  if(rx.stream){for(const t of rx.stream.getTracks())t.stop();rx.stream=null;}
  if(rx.ctx){rx.ctx.close().catch(()=>{});rx.ctx=null;}
  $('rxstart').disabled=false;$('rxstop').disabled=true;$('rxlevel').style.width='0';$('rxhear').textContent='Microphone is off.';banner('');
  if(report)setStatus($('rxstatus'),'Stopped listening.');
}
function rxMeter(){
  const db=20*Math.log10(rx.rms+1e-9),pct=Math.max(0,Math.min(100,(db+70)/60*100));rx.rms*=0.9;
  $('rxlevel').style.width=pct.toFixed(0)+'%';
  const heardTone=performance.now()-rx.lastStart<6000;
  $('rxhear').textContent=(rx.ctx&&rx.ctx.state!=='running')?'Waiting for one click on the page…':heardTone?'✓ Hearing a CodeCast tone.':db<-62?'Very quiet: is this the right microphone? Talk and watch the bar.':'Hearing sound, but no CodeCast tone yet.';
  $('rxhear').className='small '+(heardTone?'good':'muted');
}
$("rxstart").onclick=()=>rxStart();
$('rxstop').onclick=()=>rxStop(true);
async function listMics(){try{const ins=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default'&&d.deviceId!=='communications');const sel=$('rxmic'),cur=sel.value||store.get('rxmic','');sel.innerHTML='<option value="">Default microphone</option>';ins.forEach((d,i)=>{const o=document.createElement('option');o.value=d.deviceId;o.textContent=d.label||('Microphone '+(i+1));sel.appendChild(o);});sel.value=[...sel.options].some(o=>o.value===cur)?cur:'';}catch(e){}listOutputs();}
$('rxmic').onchange=()=>{store.set('rxmic',$('rxmic').value);if(rx.on){rxStop(false);rxStart(false);}};
if(navigator.mediaDevices&&navigator.mediaDevices.addEventListener)navigator.mediaDevices.addEventListener('devicechange',listMics);
// Decodes a recording (for example one made with a phone) through the same receiver, without the microphone.
$('rxfile').onclick=()=>$('rxfileinput').click();
$('rxfileinput').onchange=async e=>{const f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;try{setStatus($('rxstatus'),'Reading '+f.name+'…');const ctx=new (window.AudioContext||window.webkitAudioContext)(),buf=await ctx.decodeAudioData(await f.arrayBuffer());ctx.close();const data=buf.getChannelData(0),dec=new C.ToneDecoder(buf.sampleRate,onPiece,()=>{});for(let i=0;i<data.length;i+=buf.sampleRate*2){dec.push(data.subarray(i,i+buf.sampleRate*2));await new Promise(r=>setTimeout(r,0));}dec.push(new Float32Array(buf.sampleRate*15));if(!verified)setStatus($('rxstatus'),'Finished the file: '+collector.pieces.size+' of '+(collector.total||'?')+' pieces found.',collector.pieces.size?'':'error');}catch(err){setStatus($('rxstatus'),'Could not read that sound file: '+err.message,'error');}};

// ---------- Receiver: spoken words, typed by the browser's own speech recognition ----------
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(!SR){$('rxspeech').disabled=true;$('rxspeech').parentElement.append(' — not available in this browser (works in Chrome and Edge).');}
$('rxspeech').checked=!!SR&&store.get('rxspeech','0')==='1';
$('rxspeech').onchange=()=>{store.set('rxspeech',$('rxspeech').checked?'1':'0');if(rx.on){if($('rxspeech').checked)speechStart();else speechStop();}};
function speechStart(){
  if(!SR||rx.rec)return;rx.wantSpeech=true;
  const rec=new SR();rec.continuous=true;rec.interimResults=true;rec.lang='en-US';rx.rec=rec;
  rec.onresult=ev=>{let interim='';for(let i=ev.resultIndex;i<ev.results.length;i++){const r=ev.results[i];if(r.isFinal){const t=$('transcript');t.value=(t.value&&!/\s$/.test(t.value)?t.value+' ':t.value)+r[0].transcript.trim()+' ';scheduleWordCheck();}else interim+=r[0].transcript;}$('interim').textContent=interim?'Hearing: '+interim:'';};
  rec.onerror=ev=>{if(ev.error==='no-speech'||ev.error==='aborted')return;if(ev.error==='not-allowed'||ev.error==='service-not-allowed'){rx.wantSpeech=false;setStatus($('rxstatus'),'The browser refused speech recognition on this page. The sound signal still works.','error');}else if(ev.error==='network'){setStatus($('rxstatus'),'Spoken-word typing needs an internet connection (the browser uses an online service). The sound signal works offline.','error');}};
  rec.onend=()=>{rx.rec=null;if(rx.on&&rx.wantSpeech&&$('rxspeech').checked)setTimeout(speechStart,300);}; // browsers stop after pauses; start again
  try{rx.track?rec.start(rx.track):rec.start();}catch(e){try{rec.start();}catch(e2){rx.rec=null;}}
}
function speechStop(){rx.wantSpeech=false;if(rx.rec){try{rx.rec.abort();}catch(e){}rx.rec=null;}$('interim').textContent='';}
let wordTimer=null;
function scheduleWordCheck(){clearTimeout(wordTimer);wordTimer=setTimeout(()=>checkWords(false),500);}
function updateWordStats(){const r=C.transcriptToWords($('transcript').value);$('recvwords').textContent=r.words.length.toLocaleString();$('recvignored').textContent=r.ignored.toLocaleString();return r;}
async function checkWords(manual){
  if(verified&&!manual)return;const r=updateWordStats();
  if(!r.words.length){if(manual)setStatus($('rxstatus'),'No code words recognised yet.','error');return;}
  try{resetResult();showVerified(await C.unpack(r.words.length%2&&!manual?r.words.slice(0,-1):r.words),'spoken words');}
  catch(e){if(manual){$('recvsha').textContent='FAILED';setStatus($('rxstatus'),'✕ NOT VERIFIED — '+e.message+' Fix the transcript (look for missing or repeated words) and try again.','error');}else if(!collector.pieces.size)setStatus($('rxstatus'),'Hearing spoken words: '+r.words.length+' code words so far. The code appears as soon as the check passes.');}
}
$('transcript').addEventListener('input',()=>{resetResult();scheduleWordCheck();});
$('decode').onclick=()=>checkWords(true);
$('cleartranscript').onclick=()=>{$('transcript').value='';resetResult();updateWordStats();};

// ---------- Small helpers ----------
async function copyText(value,statusEl){try{await navigator.clipboard.writeText(value);setStatus(statusEl,'Copied to clipboard.','success');}catch(e){const t=document.createElement('textarea');t.value=value;document.body.appendChild(t);t.select();const ok=document.execCommand('copy');t.remove();setStatus(statusEl,ok?'Copied to clipboard.':'The clipboard was blocked. Select the text and press Ctrl+C.',ok?'success':'error');}}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}

// ---------- Start-up: open the last used tab; if the microphone was already allowed, start listening by itself ----------
(async()=>{
  const fromHash=(location.hash||'').slice(1),tab=['send','receive','help'].includes(fromHash)?fromHash:store.get('tab','send');switchTab(tab,false);
  listOutputs();
  if(tab==='receive'&&navigator.permissions&&navigator.permissions.query){try{const st=await navigator.permissions.query({name:'microphone'});if(st.state==='granted')rxStart(false);}catch(e){}}
})();
window.CodeCastTest={core:C,narrate};
