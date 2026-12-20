const file={hit:'arrow-hit.mp3',dash:'dash.mp3',portal:'portal.mp3',music:'dungeon-bed.mp3'};

export function connectBrowserAudio(assetBase) {
  const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
  if(!Audio) throw new Error('Web Audio unavailable');
  const context=new Audio({latencyHint:'interactive'});
  const request=new AbortController();
  return {
    async resume(){await context.resume();return context.state==='running'},
    async load(key){
      const response=await fetch(new URL(file[key],assetBase),{signal:request.signal,credentials:'same-origin'});
      if(!response.ok)throw new Error('Audio unavailable');
      return context.decodeAudioData(await response.arrayBuffer());
    },
    play(buffer,{loop,volume,ended}){
      if(context.state!=='running')return;
      const source=context.createBufferSource(), gain=context.createGain();
      let stopped=false;
      const cleanup=()=>{source.disconnect();gain.disconnect();ended?.()};
      source.buffer=buffer;source.loop=loop;
      if(loop)source.loopEnd=Math.min(buffer.duration,24);
      gain.gain.value=volume;
      source.connect(gain);gain.connect(context.destination);
      source.onended=cleanup;
      try{source.start()}catch(e){source.onended=null;cleanup();throw e}
      return {stop(){if(!stopped){stopped=true;gain.gain.value=0;try{source.stop()}catch{cleanup()}}}};
    },
    close(){request.abort();return context.close()}
  };
}
