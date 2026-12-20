import { useEffect, useRef } from 'react';
import { createSoundBus, type RunCue } from './sound-bus.mjs';
import { connectBrowserAudio } from './browser-audio-port.mjs';

export type AudioPreferences = {music:boolean; effects:boolean};
const key='dungeon-veil-audio-v1';
const changed='dungeon-veil-audio-preferences';
let preferences:AudioPreferences|null=null;
export function getAudioPreferences():AudioPreferences {
  if(preferences) return preferences;
  try {
    const saved=JSON.parse(localStorage.getItem(key) || '{}');
    preferences={music:saved?.music!==false,effects:saved?.effects!==false};
  } catch { preferences={music:true,effects:true}; }
  return preferences;
}
export function setAudioPreferences(next:AudioPreferences) {
  preferences={...next};
  try { localStorage.setItem(key,JSON.stringify(preferences)); } catch {}
  window.dispatchEvent(new Event(changed));
  return preferences;
}
export function useDungeonRunAudio(active:boolean) {
  const sink=useRef<(cue:RunCue)=>void>(()=>{});
  const activation=useRef<(active:boolean)=>void>(()=>{});
  useEffect(()=>{
    const sound=createSoundBus({connect:()=>connectBrowserAudio(new URL(import.meta.env.BASE_URL+'audio/',location.href))});
    let sceneActive=false, left=false;
    const sync=()=>sound.scene({active:sceneActive,visible:!left&&!document.hidden});
    const gesture=(event:Event)=>{ if(event.isTrusted && sceneActive) void sound.unlock(true); };
    const syncPrefs=()=>sound.configure(getAudioPreferences());
    const away=()=>{left=true;sync()};
    const back=()=>{left=false;sync()};
    sink.current=cue=>sound.cue(cue);
    activation.current=value=>{sceneActive=value;sync()};
    syncPrefs();
    window.addEventListener(changed,syncPrefs);
    window.addEventListener('pointerup',gesture,true);
    window.addEventListener('click',gesture,true);
    window.addEventListener('keydown',gesture,true);
    window.addEventListener('pagehide',away);
    window.addEventListener('pageshow',back);
    document.addEventListener('visibilitychange',sync);
    return ()=>{
      sink.current=()=>{};
      activation.current=()=>{};
      sound.dispose();
      window.removeEventListener(changed,syncPrefs);
      window.removeEventListener('pointerup',gesture,true);
      window.removeEventListener('click',gesture,true);
      window.removeEventListener('keydown',gesture,true);
      window.removeEventListener('pagehide',away);
      window.removeEventListener('pageshow',back);
      document.removeEventListener('visibilitychange',sync);
    };
  },[]);
  useEffect(()=>{activation.current(active)},[active]);
  return sink;
}
