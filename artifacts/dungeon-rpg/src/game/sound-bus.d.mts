export type RunCue = 'hit' | 'dash' | 'portal';
type Playback = {stop(): void};
export type AudioPort = {
  resume(): Promise<boolean>,
  load(key: RunCue | 'music'): Promise<AudioBuffer>,
  play(buffer: AudioBuffer, opts: {loop:boolean,volume:number,ended?:()=>void}): Playback | undefined,
  close(): Promise<void>
};
export function createSoundBus(options:{connect:()=>AudioPort,now?:()=>number}):{
  scene(next:{active:boolean,visible:boolean}):void;
  configure(next:{music:boolean,effects:boolean}):void;
  unlock(trusted:boolean):Promise<boolean>;
  cue(key:RunCue):void;
  dispose():void;
};
