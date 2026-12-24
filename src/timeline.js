/** Pure timeline math; old project bundles without speed/audio fields still work. */
export function clipRate(c){return Number.isFinite(c?.speed)&&c.speed>0?c.speed:1;}
export function clipLevel(c){return c?.muted?0:Math.max(0,Math.min(1,c?.volume??1));}
export function sourceTime(c,t){return Math.max(0,(t-c.start)*clipRate(c)+c.sourceOffset);}
export function durationAtNewSpeed(c,rate){if(!Number.isFinite(rate)||rate<=0)throw new Error("Invalid speed");return c.duration*clipRate(c)/rate;}
