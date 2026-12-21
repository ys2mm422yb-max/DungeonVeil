export type BoneArcherLane = Readonly<{
  x:number; y:number; angle:number; dx:number; dy:number; length:number; halfWidth:number;
}>;
const HALF_WIDTH = 15;
const T = 1e-6;

export function lockBoneArcherLane(
  x:number,y:number,targetX:number,targetY:number,range:number,
  blocked:(endX:number,endY:number)=>boolean,
): BoneArcherLane {
  const angle=Math.atan2(targetY-y,targetX-x), dx=Math.cos(angle), dy=Math.sin(angle);
  const cap=range*1.18;
  let length=cap;
  if(blocked(x+dx*cap,y+dy*cap)){
    let low=0,high=cap;
    for(let i=0;i<7;i++){
      const mid=(low+high)/2;
      if(blocked(x+dx*mid,y+dy*mid))high=mid;else low=mid;
    }
    length=low;
  }
  return {x,y,angle,dx,dy,length,halfWidth:Math.min(HALF_WIDTH,length)};
}

export function isInsideBoneArcherLane(lane:BoneArcherLane,x:number,y:number) {
  const a=x-lane.x,b=y-lane.y;
  const forward=a*lane.dx+b*lane.dy;
  const side=Math.abs(a*lane.dy-b*lane.dx);
  return forward > 0 && side <= lane.halfWidth+T && Math.hypot(a,b) <= lane.length+T;
}
