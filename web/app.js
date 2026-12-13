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
let engine, context, analyser, active, busy = false, version = 0;

const track = $('track-audio'), picker = $('track-file'), dropZone = $('drop-zone');
const trackPlay = $('track-play'), seek = $('track-seek'), trackTime = $('track-time');
const download = $('track-download'), trackStatus = $('track-status');
const spectrum = $('spectrum'), drawing = spectrum.getContext('2d');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let trackUrl, trackSource, bins, frame = 0;

function audioContext() {
  if (!context) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    need(Audio, 'This browser does not support Web Audio.');
    context = new Audio();
    analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.8;
    analyser.connect(context.destination);
    bins = new Uint8Array(analyser.frequencyBinCount);
  }
  return context;
}

function drawSpectrum() {
  if (!drawing) return;
  const scale = window.devicePixelRatio || 1;
  const width = Math.round(spectrum.clientWidth * scale);
  const height = Math.round(spectrum.clientHeight * scale);
  if (!width || !height) return;
  if (spectrum.width !== width) spectrum.width = width;
  if (spectrum.height !== height) spectrum.height = height;
  drawing.clearRect(0, 0, width, height);
  const playing = Boolean(active || (!track.paused && !track.ended));
  const moving = playing && !reducedMotion.matches;
  if (moving) analyser?.getByteFrequencyData(bins);

  const gradient = drawing.createLinearGradient(0, height * 0.15, 0, height * 0.85);
  gradient.addColorStop(0, '#ffd5a5');
  gradient.addColorStop(1, '#d77876');
  drawing.fillStyle = playing ? gradient : '#554447';

  const count = 40;
  const stride = width * 0.9 / count;
  for (let i = 0; i < count; i++) {
    const bin = Math.round(1.15 ** i);
    const energy = moving && bins ? bins[bin] / 255 : 0;
    const barHeight = Math.max(2 * scale, energy * height * 0.8);
    drawing.fillRect(width * 0.05 + i * stride, (height - barHeight) / 2, stride * 0.68, barHeight);
  }
  if (moving) frame = requestAnimationFrame(drawSpectrum);
}

function refreshSpectrum() {
  cancelAnimationFrame(frame);
  drawSpectrum();
}
window.addEventListener('resize', refreshSpectrum);
reducedMotion.addEventListener('change', refreshSpectrum);
refreshSpectrum();

function setTrackStatus(message, error = false) {
  trackStatus.textContent = message;
  trackStatus.classList.toggle('error', error);
}

function formatTime(seconds) {
  const total = Math.floor(Number.isFinite(seconds) ? seconds : 0);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

function updateTime() {
  const duration = Number.isFinite(track.duration) ? track.duration : 0;
  seek.max = duration;
  seek.value = track.currentTime;
  seek.disabled = duration <= 0;
  trackTime.textContent = formatTime(track.currentTime) + ' / ' + formatTime(duration);
}

function loadTrack(file) {
  if (!file || !file.size || !(
    file.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|flac|ogg|opus|aiff?|wma|webm)$/i.test(file.name)
  )) {
    setTrackStatus('Choose a non-empty audio file.', true);
    return;
  }
  track.pause();
  const previousUrl = trackUrl;
  trackUrl = URL.createObjectURL(file);
  track.src = trackUrl;
  if (previousUrl) URL.revokeObjectURL(previousUrl);
  download.href = trackUrl;
  download.download = file.name;
  download.hidden = false;
  trackPlay.disabled = false;
  trackPlay.textContent = 'Play';
  updateTime();
  setTrackStatus(file.name);
}

picker.addEventListener('change', () => {
  if (picker.files.length) loadTrack(picker.files[0]);
  picker.value = '';
});
for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dropZone.classList.add('dragging');
  });
}
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragging'));
dropZone.addEventListener('drop', event => {
  event.preventDefault();
  dropZone.classList.remove('dragging');
  loadTrack(event.dataTransfer.files[0]);
});

trackPlay.addEventListener('click', async () => {
  if (!track.paused) {
    track.pause();
    return;
  }
  const selectedUrl = trackUrl;
  try {
    const audio = audioContext();
    if (!trackSource) {
      trackSource = audio.createMediaElementSource(track);
      trackSource.connect(analyser);
    }
    const resuming = audio.resume();
    version++;
    if (active) {
      kill();
      status('Stopped.');
    }
    await Promise.all([resuming, track.play()]);
    if (selectedUrl === trackUrl) setTrackStatus(download.download);
  } catch (error) {
    if (selectedUrl !== trackUrl || error.name === 'AbortError') return;
    track.pause();
    setTrackStatus(track.error ? 'This browser couldn’t play that audio format.' : 'Couldn’t start playback. Try pressing Play again.', true);
  }
});
for (const eventName of ['loadedmetadata', 'durationchange', 'timeupdate', 'emptied']) {
  track.addEventListener(eventName, updateTime);
}
for (const eventName of ['playing', 'pause', 'ended', 'emptied']) {
  track.addEventListener(eventName, () => {
    trackPlay.textContent = track.paused || track.ended ? 'Play' : 'Pause';
    refreshSpectrum();
  });
}
track.addEventListener('error', () => {
  if (!track.error) return;
  trackPlay.disabled = true;
  trackPlay.textContent = 'Play';
  setTrackStatus('This browser couldn’t play that audio format.', true);
  refreshSpectrum();
});
seek.addEventListener('input', () => {
  track.currentTime = Number(seek.value);
  updateTime();
});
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
  refreshSpectrum();
}
play.onclick=async()=>{
  if(busy) return;
  const token=++version;
  busy=true;
  try {
    const s=parse(score.value);
    await audioContext().resume();
    if(token!==version) return;
    if(context.state!=='running') throw new Error('Tap Play again to enable audio.');
    const data=render(s);
    const buffer=context.createBuffer(2,data.length/2,rate);
    for(let k=0;k<2;k++){
      const out=buffer.getChannelData(k);
      for(let i=0;i<out.length;i++) out[i]=data[2*i+k];
    }
    const source=context.createBufferSource();
    source.buffer=buffer; source.loop=true; source.connect(analyser);
    track.pause();
    kill(); source.start(); active=source;
    refreshSpectrum();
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
