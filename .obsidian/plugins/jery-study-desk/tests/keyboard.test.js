const test=require("node:test");
const assert=require("node:assert/strict");
const {nearestControl,navigationKey}=require("../keyboard");
function control(left,top,width=30,height=20){
  return {getBoundingClientRect:()=>({left,top,right:left+width,bottom:top+height})};
}
test("directional keys follow visible rows and columns independently of DOM order",()=>{
  const tl=control(0,0),tr=control(60,4),bl=control(4,42),br=control(64,46);
  const items=[tl,bl,tr,br];
  assert.equal(nearestControl(items,tl,"l"),tr);
  assert.equal(nearestControl(items,tr,"j"),br);
  assert.equal(nearestControl(items,br,"h"),bl);
  assert.equal(nearestControl(items,bl,"k"),tl);
  assert.equal(nearestControl(items,tl,"h"),null);
});
test("initial and end navigation work from neutral focus or empty views",()=>{
  const items=[control(20,0),control(0,50)];
  assert.equal(nearestControl(items,null,"j"),items[0]);
  assert.equal(nearestControl(items,null,"G"),items[1]);
  assert.equal(nearestControl(items,items[1],"g"),items[0]);
  assert.equal(nearestControl([],null,"G"),null);
});

test("navigation supports physical Vim keys in the Russian layout",()=>{
  assert.equal(navigationKey({key:"о",code:"KeyJ"}),"j");
  assert.equal(navigationKey({key:"П",code:"KeyG",shiftKey:true}),"G");
  assert.equal(navigationKey({key:"Escape",code:"Escape"}),"Escape");
});
