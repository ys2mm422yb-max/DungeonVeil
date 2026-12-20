const keys = ['hit', 'dash', 'portal'];
const gap = { hit: 90, dash: 150, portal: 300 };
const level = { hit: .48, dash: .42, portal: .48, music: .22 };
const voiceLimit = 4;
const ignore = () => {};

export function createSoundBus({connect, now=()=>performance.now()}) {
  let port, starting, music, alive=true, open=false, active=false, visible=false;
  let musicOn=true, effectsOn=true;
  const buffers=new Map(), pending=new Map(), voices=new Set(), last=new Map();
  const audible=()=>alive && open && active && visible;
  const safeStop=(voice)=>{try { voice?.stop() } catch {}};
  function reconcile() {
    if (!audible() || !musicOn) { const old=music;music=undefined;safeStop(old); }
    if (!audible() || !effectsOn) {
      for (const voice of voices) safeStop(voice);
      voices.clear();last.clear();
    }
    if (!audible()) return;
    if (effectsOn) for (const key of keys) load(key);
    if (!musicOn || music) return;
    const buffer=buffers.get('music');
    if (!buffer) {load('music');return}
    try { music=port.play(buffer,{loop:true,volume:level.music}); } catch {}
  }
  function load(key) {
    if (buffers.has(key)||pending.has(key)) return;
    const current=port;
    const request=Promise.resolve().then(()=>current.load(key));
    pending.set(key,request);
    request.then(buffer=>{
      pending.delete(key);
      if(!alive || port!==current || !buffer) return;
      buffers.set(key,buffer);
      if(key==='music') reconcile();
    },()=>pending.delete(key)).catch(ignore);
  }
  return {
    scene(next){active=next.active;visible=next.visible;reconcile()},
    configure(next){musicOn=next.music;effectsOn=next.effects;reconcile()},
    async unlock(trusted){
      if(!trusted || !alive || !active || !visible || (!musicOn && !effectsOn))return false;
      if(starting)return starting;
      try{
        port ??= connect();
        // Resume is called synchronously on the trusted-event stack.
        starting=Promise.resolve(port.resume());
        open=await starting===true && alive;
        reconcile();
        return open;
      }catch{open=false;reconcile();return false}
      finally{starting=undefined}
    },
    cue(key){
      if(!audible()||!effectsOn||!keys.includes(key)||voices.size>=voiceLimit)return;
      const buffer=buffers.get(key), t=now();
      if(!buffer||t-(last.get(key)??-Infinity)<gap[key])return;
      try{
        let voice;
        voice=port.play(buffer,{loop:false,volume:level[key],ended:()=>voices.delete(voice)});
        if(voice){voices.add(voice);last.set(key,t)}
      }catch{}
    },
    dispose(){
      if(!alive)return;
      alive=false;reconcile();buffers.clear();pending.clear();
      try{Promise.resolve(port?.close()).catch(ignore)}catch{}
      port=undefined;
    }
  };
}
