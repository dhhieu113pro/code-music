const rate = 44100;
const original = `# Four bars, 16 steps per bar. Edit the notes or the tempo.
bpm: 112
kick: x..x.x.x
clap: .x.x
hat: xxxxxxxx
roots: C3 G2 A2 F2
bells: E5 . . G5 . . . C6 . . G5 . . E5 . . |
       D5 . . B4 . . G4 . . . C5 . . D5 . . |
       E5 . . C5 . . D5 . . G5 . . . E5 . . |
       F5 . . E5 . . C5 . . . A4 . . C5 . .
`;
const $ = id => document.getElementById(id);
const score = $('score'), play = $('play'), stop = $('stop'), save = $('save');
score.value = original;
let engine, context, active, busy = false, version = 0;
function status(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}
function need(ok, text) { if (!ok) throw new Error(text); }
function midi(text) {
  const m = /^([A-G])([#b]?)([1-7])$/i.exec(text);
  need(m, 'Invalid note “' + text + '”. Use notes like C3, F#4, or Bb5.');
  return (+m[3]+1)*12 + {C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1].toUpperCase()] + (m[2]==='#'?1:m[2].toLowerCase()==='b'?-1:0);
}
function parse(text) {
  need(text.length <= 12000,'Score is too long.');
  const fields = new Map();
  let key;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-z]+)\s*:\s*(.*)$/.exec(line);
    if (m) {
      key = m[1];
      need(['bpm','kick','clap','hat','roots','bells'].includes(key) && !fields.has(key), 'Unknown or duplicate field: '+key);
      fields.set(key,m[2]);
    } else {
      need(key==='bells','Expected a field name before “'+line+'”.');
      fields.set(key,fields.get(key)+' '+line);
    }
  }
  const bpm = Number(fields.get('bpm'));
  need(Number.isInteger(bpm) && bpm>=60 && bpm<=180, 'Set bpm to a whole number between 60 and 180.');
  const drums = ['kick','clap','hat'].map(key=>{
    const s = fields.get(key) || '';
    need(/^[x.]{1,16}$/.test(s),key+': use 1–16 x or . characters.');
    return s;
  });
  const roots = (fields.get('roots') || '').split(/\s+/).filter(Boolean);
  need(roots.length===4,'roots: enter four bass notes, one per bar.');
  const bars = (fields.get('bells') || '').split('|').map(b=>b.trim().split(/\s+/));
  need(bars.length===4 && bars.every(b=>b.length===16),'bells: use exactly four bars of 16 notes or rests.');
  return {bpm,drums,roots:roots.map(t=>t==='.'?null:midi(t)),bells:bars.map(b=>b.map(t=>t==='.'?null:midi(t)))};
}
function render(s) {
  const n = engine.begin(s.bpm);
  need(n>0,'Unable to start the Rust engine.');
  const emit = (type,pitch,beat,gain,pan=0) => engine.event(type,pitch,Math.round(beat*rate*60/s.bpm)%n,gain,pan);
  for(let bar=0;bar<4;bar++) {
    const start=4*bar;
    s.drums.forEach((pattern,voice)=>[...pattern].forEach((hit,i)=>{
      if(hit==='x') emit(voice,0,start+4*i/pattern.length+(voice===2&&i%2?.025:0),
        [.55,.32,i%2?.07:.10][voice],voice===2?(i%2?-.35:.32):0);
    }));
    if(s.roots[bar]!==null) [[0,0],[.75,0],[1.5,12],[2.5,7],[3.25,0]].forEach(([beat,delta])=>emit(3,s.roots[bar]+delta,start+beat,.32));
    s.bells[bar].forEach((note,step)=>{
      if(note===null) return;
      const beat=start+step/4, pan=step%2?-.30:.30;
      emit(4,note,beat,.22,pan);
      emit(4,note,beat+.375,.04,-pan);
    });
  }
  const ptr=engine.finish();
  return new Float32Array(engine.memory.buffer,ptr,n*2).slice();
}
function kill() {
  if(active) { active.stop(); active.disconnect(); active=null; }
  play.textContent='Play'; stop.disabled=true;
}
play.onclick=async()=>{
  if(busy) return;
  const token=++version;
  busy=true;
  try {
    const s=parse(score.value);
    const Audio=window.AudioContext || window.webkitAudioContext;
    need(Audio,'This browser does not support Web Audio.');
    context ||= new Audio();
    await context.resume();
    if(token!==version) return;
    if(context.state!=='running') throw new Error('Tap Play again to enable audio.');
    const data=render(s);
    const buffer=context.createBuffer(2,data.length/2,rate);
    for(let k=0;k<2;k++){
      const out=buffer.getChannelData(k);
      for(let i=0;i<out.length;i++) out[i]=data[2*i+k];
    }
    const source=context.createBufferSource();
    source.buffer=buffer; source.loop=true; source.connect(context.destination);
    kill(); source.start(); active=source;
    play.textContent='Update loop'; stop.disabled=false;
    status('Playing · '+s.bpm+' BPM · '+buffer.duration.toFixed(2)+' s loop');
  } catch(e) { status((active?'Previous loop still playing. ':'')+e.message,true); }
  finally { busy=false; }
};
stop.onclick=()=>{version++;kill();status('Stopped.');};
$('reset').onclick=()=>{score.value=original;status(active?'Score reset. Press Update loop to hear it.':'Score reset.');};
function wav(data){
  const file=new ArrayBuffer(44+data.length*2), v=new DataView(file);
  const str=(i,s)=>[...s].forEach((c,j)=>v.setUint8(i+j,c.charCodeAt(0)));
  str(0,'RIFF');v.setUint32(4,file.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*4,true);v.setUint16(32,4,true);v.setUint16(34,16,true);
  str(36,'data');v.setUint32(40,data.length*2,true);
  data.forEach((x,i)=>v.setInt16(44+i*2,Math.round(x*32767),true));
  return new Blob([file],{type:'audio/wav'});
}
save.onclick=()=>{
  try{
    const s=parse(score.value);
    const url=URL.createObjectURL(wav(render(s)));
    const a=document.createElement('a');a.href=url;a.download='dem-dong.wav';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    status('Exported one loop at '+s.bpm+' BPM.');
  }catch(e){status(e.message,true);}
};
WebAssembly.instantiate(Uint8Array.from(atob(WASM),c=>c.charCodeAt(0)))
  .then(({instance})=>{engine=instance.exports;play.disabled=save.disabled=false;status('Ready · tap Play to start');})
  .catch(e=>status('Rust engine could not load: '+e.message,true));
