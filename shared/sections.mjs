export function validateSection(s) {
  if (!s || s.version !== 1 || !Array.isArray(s.matrix) || s.matrix.length !== 16 || !s.matrix.every(Number.isFinite) ||
    ![s.a,s.b].every(v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)) ||
    !Number.isFinite(s.width) || s.width <= 0 || !Number.isFinite(s.aspect) || s.aspect <= 0 ||
    !Number.isFinite(s.scale) || s.scale <= 0 || !Number.isFinite(s.displacement) || Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1]) < 1e-6) throw new Error('无效的屏幕剖面');
}
export function sectionCoordinates(x,y,z,s) {
  const m=s.matrix,w=m[3]*x+m[7]*y+m[11]*z+m[15];if(w<=0)return null;
  const qx=(m[0]*x+m[4]*y+m[8]*z+m[12])/w*s.aspect-s.a[0],qy=(m[1]*x+m[5]*y+m[9]*z+m[13])/w-s.a[1];
  const length=Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1]),ux=(s.b[0]-s.a[0])/length,uy=(s.b[1]-s.a[1])/length;
  return {s:(qx*ux+qy*uy)*s.scale,t:(-qx*uy+qy*ux-s.displacement)*s.scale,length:length*s.scale};
}
export function sectionHit(x,y,z,s) {
  const p=sectionCoordinates(x,y,z,s);return !!p && p.s>=0 && p.s<=p.length && Math.abs(p.t)<=s.width*s.scale/2;
}
export const sectionLeaf = section => ({kind:'section',version:1,section});
export function stepSection(section,step,direction){
  validateSection(section);
  if(!Number.isFinite(step)||step<=0||![1,-1].includes(direction))throw Error('无效的剖面步长');
  const next={...section,displacement:section.displacement+direction*step/section.scale};validateSection(next);return next;
}
export function validateNamedSections(list){
  if(!Array.isArray(list)||list.length>100)throw Error('无效的命名剖面');
  const names=new Set(),ids=new Set();
  for(const item of list){
    if(!item||item.version!==1||typeof item.id!=='string'||!item.id||item.id.length>100||ids.has(item.id)||typeof item.name!=='string'||!item.name.trim()||item.name.length>80||names.has(item.name)||!Number.isFinite(item.step)||item.step<=0)throw Error('无效的命名剖面');
    validateSection(item.section);ids.add(item.id);names.add(item.name);
  }
}
export function sectionPolygon(s) {
  const dx=s.b[0]-s.a[0],dy=s.b[1]-s.a[1],length=Math.hypot(dx,dy),vx=-dy/length,vy=dx/length;
  return [[s.a, -1],[s.b,-1],[s.b,1],[s.a,1]].map(([p,sign])=>[(p[0]+vx*(s.displacement+sign*s.width/2))/s.aspect,p[1]+vy*(s.displacement+sign*s.width/2)]);
}
