export default {async fetch(req){const u=new URL(req.url);if(u.pathname==="/olympus"){const page=String.raw`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MA Chess 3D · Olympus</title><style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#090d18;color:#f8edcf;font-family:Inter,system-ui,sans-serif}.backdrop{position:fixed;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 0%,#8b6b3533,transparent 55%),linear-gradient(180deg,#101a2c,#090d18 70%)}.wrap{position:relative;max-width:1400px;margin:auto;padding:24px}.head{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-bottom:18px}.eyebrow{font-size:10px;letter-spacing:.28em;color:#d7b66d}.title{font:bold clamp(24px,4vw,42px) Georgia,serif;letter-spacing:.08em;margin:8px 0}.sub{font-size:13px;color:#c4c8d3;line-height:1.6}.back{background:#302719;color:#ffe8b0;border:1px solid #c5a66a88;border-radius:8px;padding:10px 14px;text-decoration:none;white-space:nowrap}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.card{overflow:hidden;border:1px solid #c5a66a66;border-radius:14px;background:linear-gradient(145deg,#172238,#0b1220);box-shadow:0 12px 38px #0008}.frame{height:clamp(260px,37vw,480px);background:radial-gradient(ellipse,#26354b,#101827 70%)}iframe{display:block;width:100%;height:100%;border:0}.caption{display:flex;justify-content:space-between;align-items:center;padding:12px 15px;border-top:1px solid #c5a66a44}.name{font:bold 19px Georgia,serif;letter-spacing:.08em}.side{font-size:10px;letter-spacing:.16em;color:#d7b66d}.foot{margin-top:16px;padding:12px 15px;border:1px solid #c5a66a44;border-radius:10px;background:#101a2bd9;color:#c4c8d3;font-size:12px;line-height:1.6}@media(max-width:720px){.wrap{padding:12px}.head{align-items:flex-start}.grid{grid-template-columns:1fr}.frame{height:340px}.back{font-size:11px;padding:8px}}</style></head><body><div class="backdrop"></div><main class="wrap"><header class="head"><div><div class="eyebrow">MA DIGITAL WORLDS · 3D CHARACTER GALLERY</div><h1 class="title">OLYMPUS</h1><div class="sub">Bộ sưu tập thần thoại Hy Lạp · Mỗi khung là trình xem mô hình 3D độc lập, có thể kéo xoay và phóng to.</div></div><a class="back" href="/">← Về bàn cờ</a></header><section class="grid"><article class="card"><div class="frame"><iframe title="Zeus 3D model" src="https://polyfork.dev/embed/zeus-b9acb8" loading="eager" allow="fullscreen"></iframe></div><div class="caption"><span class="name">ZEUS</span><span class="side">OLYMPUS · KING</span></div></article><article class="card"><div class="frame"><iframe title="Athena 3D model" src="https://polyfork.dev/embed/athena-289657" loading="eager" allow="fullscreen"></iframe></div><div class="caption"><span class="name">ATHENA</span><span class="side">OLYMPUS · BISHOP</span></div></article><article class="card"><div class="frame"><iframe title="Poseidon 3D model" src="https://polyfork.dev/embed/poseidon-40ae0d" loading="lazy" allow="fullscreen"></iframe></div><div class="caption"><span class="name">POSEIDON</span><span class="side">OLYMPUS · ROOK</span></div></article><article class="card"><div class="frame"><iframe title="Hermes 3D model" src="https://polyfork.dev/embed/hermes-41cf4f" loading="lazy" allow="fullscreen"></iframe></div><div class="caption"><span class="name">HERMES</span><span class="side">OLYMPUS · KNIGHT</span></div></article></section><footer class="foot">Bản sửa này không còn import ES module trực tiếp trong trang MA. Mỗi mô hình chạy trong trình xem 3D độc lập của Polyfork để cô lập lỗi tải mô hình. Đây là phòng trưng bày thử nghiệm, chưa phải bộ quân cờ đã tích hợp vào bàn cờ chơi được.</footer></main></body></html>`;return new Response(page,{headers:{"content-type":"text/html;charset=UTF-8","cache-control":"no-store"}})};if(u.pathname==="/api/health")return Response.json({ok:true,app:"MA CHESS 3D Demo",version:"0.2.0"});const html=String.raw`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>MA CHESS 3D · SCULPTED SKINS V2</title><style>
*{box-sizing:border-box}html,body,#app{margin:0;width:100%;height:100%;overflow:hidden;background:#050914;color:#eaf7ff;font-family:Inter,system-ui,sans-serif}canvas{display:block;touch-action:none}.hud{position:fixed;z-index:2;pointer-events:none}.top{top:16px;left:18px;right:18px;display:flex;justify-content:space-between;align-items:flex-start}.brand{font-size:11px;letter-spacing:.25em;color:#8deaff;font-weight:800}.brand b{display:block;font-size:23px;color:white;margin-top:5px}.panel{pointer-events:auto;background:#091a2be8;border:1px solid #63dfff44;box-shadow:0 10px 38px #0009;backdrop-filter:blur(14px);border-radius:13px;padding:11px}.tools,.right{display:flex;gap:8px;align-items:center}.select,button{background:#10243a;color:#dff8ff;border:1px solid #39708b;border-radius:8px;padding:9px 11px;font-size:12px;cursor:pointer}.bottom{bottom:16px;left:18px;right:18px;display:flex;justify-content:space-between;align-items:end;gap:10px}.hint{font-size:11px;color:#9db8c9;line-height:1.6}.status{font-size:12px;color:#b8f7ff;margin-bottom:4px}.badge{font-size:10px;letter-spacing:.16em;color:#71d8ee}.move{font-size:12px;color:white;margin-top:5px}@media(max-width:650px){.top{top:8px;left:8px;right:8px}.brand b{font-size:18px}.panel{padding:8px}.bottom{left:8px;right:8px;bottom:8px}.select,button{padding:8px;font-size:10px}.hint{max-width:205px}}
</style></head><body><div id="app"></div><div class="hud top"><div class="brand">MA DIGITAL WORLDS<b>CHESS 3D · SKIN V2</b></div><div class="panel tools"><span class="badge">WORLD</span><select class="select" id="world"><option value="cyber">Cyberpunk Neon</option><option value="fantasy">Fantasy Kingdom</option><option value="royal">Royal Palace</option></select><button id="reset">Reset camera</button></div></div><div class="hud bottom"><div class="panel"><div class="status" id="status">Trắng đi trước · Chọn quân cờ</div><div class="hint">Kéo để xoay · Cuộn / chụm để zoom · Chạm quân rồi chạm ô đích</div></div><div class="panel right"><div><div class="badge">MOVE HISTORY</div><div class="move" id="moves">—</div></div><button id="undo">Undo</button><button id="new">Ván mới</button></div></div>
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"}}</script><script type="module">
import * as T from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';import{OrbitControls}from'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';import{Chess}from'https://esm.sh/chess.js@1.0.0';
const root=document.querySelector('#app'),renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;root.appendChild(renderer.domElement);
const scene=new T.Scene();scene.background=new T.Color(0x050914);scene.fog=new T.FogExp2(0x071323,.012);const camera=new T.PerspectiveCamera(42,innerWidth/innerHeight,.1,200);camera.position.set(10,11,13);const orbit=new OrbitControls(camera,renderer.domElement);orbit.target.set(0,0,0);orbit.enableDamping=true;orbit.minDistance=8;orbit.maxDistance=23;orbit.minPolarAngle=Math.PI/7;orbit.maxPolarAngle=Math.PI/2.25;orbit.enablePan=false;orbit.screenSpacePanning=false;
scene.add(new T.HemisphereLight(0xa9d8ff,0x171020,1.25));const sun=new T.DirectionalLight(0xffffff,3);sun.position.set(-7,13,8);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);scene.add(sun);const fill=new T.PointLight(0x28dfff,32,35);fill.position.set(6,5,-5);scene.add(fill);
const world=new T.Group(),board=new T.Group(),pieces=new T.Group();scene.add(world);world.add(board,pieces);const ray=new T.Raycaster(),mouse=new T.Vector2();let tiles=[],game=new Chess(),picked=null,theme='cyber';
const M=(c,metal=.3,rough=.35,em=0,ei=0)=>new T.MeshStandardMaterial({color:c,metalness:metal,roughness:rough,emissive:em,emissiveIntensity:ei});
function bx(g,w,h,d,m,x,y,z){let o=new T.Mesh(new T.BoxGeometry(w,h,d),m);o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;g.add(o);return o}function cy(g,rt,rb,h,m,x,y,z){let o=new T.Mesh(new T.CylinderGeometry(rt,rb,h,28),m);o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;g.add(o);return o}function clear(g){while(g.children.length){let o=g.children.pop();if(o.geometry)o.geometry.dispose()}}
function build(t){theme=t;clear(world);world.add(board,pieces);clear(board);clear(pieces);tiles=[];let d,l,f,b,a,bg;
if(t==='cyber'){d=M(0x10263b,.18,.72,0x06111c,.04);l=M(0x7894a8,.12,.78,0x101f2c,.025);f=M(0x142a3a,.55,.38,0x00a9cc,.12);b=M(0x081321,.7,.42);a=0x22e6ff;bg=0x050914}
if(t==='fantasy'){d=M(0x37304d,.16,.78,0x17102a,.035);l=M(0xc9bddb,.12,.82,0x32234a,.025);f=M(0x392b55,.48,.4,0x8b60ff,.10);b=M(0x19152c,.5,.4);a=0xa78bfa;bg=0x100d22}
if(t==='royal'){d=M(0x59402e,.2,.75);l=M(0xe5d4ad,.12,.82);f=M(0x9c773a,.65,.35,0x684719,.08);b=M(0x211811,.7,.35);a=0xffd27a;bg=0x17100b}
scene.background=new T.Color(bg);scene.fog=new T.FogExp2(bg,.012);fill.color.set(a);sun.color.set(t==='royal'?0xffdfa3:0xffffff);bx(board,9.8,.48,9.8,b,0,-.48,0);bx(board,9.35,.13,9.35,f,0,-.18,0);
for(let z=0;z<8;z++)for(let x=0;x<8;x++){let o=bx(board,.965,.16,.965,(x+z)%2?d:l,x-3.5,-.04,z-3.5);o.userData.square=String.fromCharCode(97+x)+(8-z);tiles.push(o)}
for(let x of [-4.7,4.7])for(let z of [-4.7,4.7])cy(board,.2,.27,.9,f,x*.82,-.83,z*.82);
if(t==='cyber'){let ring=new T.Mesh(new T.TorusGeometry(8.2,.045,8,100),new T.MeshBasicMaterial({color:a}));ring.rotation.x=Math.PI/2;ring.position.y=-.7;board.add(ring);for(let i=0;i<30;i++){let q=i/30*Math.PI*2,r=10.5+i%3,h=2+(i*7%8)*.65;bx(world,.48,h,.48,M(0x10263d,.7,.28,i%2?0x06415c:0x42103d,.6),Math.cos(q)*r,h/2-1.2,Math.sin(q)*r)}}
if(t==='fantasy'){for(let i=0;i<8;i++){let q=i/8*Math.PI*2,h=3.5+i%3*1.5;let o=new T.Mesh(new T.ConeGeometry(1.15,h,5),M(0x40385d,.2,.85,0x32215d,.3));o.position.set(Math.cos(q)*10.5,h/2-1.3,Math.sin(q)*10.5);o.castShadow=true;world.add(o)}}
if(t==='royal'){for(let i=0;i<8;i++){let x=(i-3.5)*2.9;bx(world,.8,6,.8,M(0x6e542f,.8,.22),x,2.45,-9.4);cy(world,.7,.7,.18,M(0xe0bd71,.8,.2),x,5.55,-9.4)}}
let n=180,p=new Float32Array(n*3);for(let i=0;i<n;i++){p[i*3]=(Math.random()-.5)*24;p[i*3+1]=Math.random()*9-1;p[i*3+2]=(Math.random()-.5)*24}let geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(p,3));world.add(new T.Points(geo,new T.PointsMaterial({color:a,size:.06,transparent:true,opacity:.75})))}
function piece(t,c,x,z){
const g=new T.Group(),w=c==='w';
const palette=theme==='cyber'
?{main:w?0xb9f6ff:0x48204e,trim:w?0x20dfff:0xff42bd,glow:w?0x36eaff:0xff168f}
:theme==='fantasy'
?{main:w?0xe8dcff:0x302344,trim:w?0xbda1ff:0x8b5bd2,glow:w?0x9670ff:0x6b35bd}
:{main:w?0xf2e4c7:0x3a2418,trim:w?0xd7b36b:0x9b6933,glow:w?0xffd98a:0x75431f};
const main=M(palette.main,theme==='royal'?.58:.42,theme==='fantasy'?.48:.3,theme==='cyber'?palette.glow:0x000000,theme==='cyber'?.16:0);
const trim=M(palette.trim,.68,.25,theme==='cyber'?palette.glow:0x000000,theme==='cyber'?.28:0);
const dark=M(theme==='cyber'?0x142234:theme==='fantasy'?0x21182e:0x26190f,.62,.38);
function sphere(mat,x,y,z,sx,sy,sz){const o=new T.Mesh(new T.SphereGeometry(1,20,16),mat);o.position.set(x,y,z);o.scale.set(sx,sy,sz);o.castShadow=true;o.receiveShadow=true;g.add(o);return o}
function cone(mat,rt,rb,h,x,y,z,n=8){const o=new T.Mesh(new T.CylinderGeometry(rt,rb,h,n),mat);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;g.add(o);return o}
function box(mat,w,h,d,x,y,z){return bx(g,w,h,d,mat,x,y,z)}
function torus(mat,r,t,x,y,z){const o=new T.Mesh(new T.TorusGeometry(r,t,8,32),mat);o.position.set(x,y,z);o.rotation.x=Math.PI/2;g.add(o);return o}
function blade(mat,x,y,z,scale=1){const o=new T.Mesh(new T.ConeGeometry(.075*scale,.38*scale,6),mat);o.position.set(x,y,z);o.rotation.z=-.12;g.add(o)}
// Shared pedestal language; every copy of a piece type uses this exact deterministic construction.
cone(dark,.38,.43,.16,0,.08,0,12);cone(trim,.31,.34,.105,0,.205,0,12);torus(trim,.285,.035,0,.27,0);
if(t==='p'){
  cone(main,.17,.27,.58,0,.57,0,theme==='cyber'?8:12);
  sphere(main,0,.94,0,.19,.2,.19);
  if(theme==='cyber'){box(trim,.34,.1,.22,0,.72,0);sphere(trim,0,.96,.16,.055,.055,.04)}
  else if(theme==='fantasy'){cone(trim,.13,.19,.2,0,1.12,0,7);sphere(trim,0,.9,.18,.055,.08,.045)}
  else {cone(trim,.12,.18,.16,0,1.1,0,8);torus(trim,.13,.025,0,1.02,0)}
  cone(main,.25,.28,.12,0,.37,0,12);
}
if(t==='r'){
  cone(main,.29,.34,.65,0,.66,0,theme==='cyber'?8:12);
  cone(dark,.32,.29,.12,0,1.04,0,12);
  for(let i=0;i<4;i++){const a=i*Math.PI/2;box(trim,.14,.24,.14,Math.cos(a)*.22,1.18,Math.sin(a)*.22)}
  if(theme==='cyber'){torus(trim,.3,.035,0,.76,0);for(let i=0;i<4;i++)box(trim,.045,.38,.045,(i-1.5)*.13,.66,0)}
  else if(theme==='fantasy'){for(let i=0;i<4;i++){let a=i*Math.PI/2;blade(trim,Math.cos(a)*.23,1.28,Math.sin(a)*.23,.8)}}
  else {box(trim,.48,.07,.08,0,.83,0);box(trim,.08,.07,.48,0,.83,0)}
}
if(t==='n'){
  // A sculpted horse-head/neck silhouette, not a generic cone: the same horse form is reused for both knights of a side.
  sphere(main,0,.61,0,.25,.43,.28);
  sphere(main,0,.96,.02,.2,.32,.22);
  sphere(main,0,1.13,.17,.17,.16,.24);
  sphere(main,0,1.04,.34,.14,.095,.16);
  sphere(trim,-.105,1.26,.03,.055,.17,.065);sphere(trim,.105,1.26,.03,.055,.17,.065);
  sphere(dark,-.085,1.04,.205,.025,.035,.025);sphere(dark,.085,1.04,.205,.025,.035,.025);
  // Mane ridge and armor barding vary by world theme while preserving the recognizable horse.
  for(let i=0;i<4;i++)sphere(theme==='cyber'?trim:theme==='fantasy'?trim:dark,0,.78+i*.105,-.19,.19,.065,.12);
  if(theme==='cyber'){box(trim,.38,.12,.3,0,.72,.02);box(trim,.08,.36,.12,0,.88,-.13);sphere(trim,0,1.12,.27,.055,.055,.035)}
  else if(theme==='fantasy'){cone(trim,.12,.28,.32,0,1.37,-.02,5);sphere(trim,0,.77,.24,.22,.13,.08)}
  else {box(trim,.34,.11,.3,0,.72,.03);torus(trim,.19,.035,0,.96,.02)}
}
if(t==='b'){
  cone(main,.22,.31,.62,0,.62,0,theme==='cyber'?8:12);
  sphere(main,0,1.02,0,.19,.2,.19);
  if(theme==='cyber'){cone(trim,.045,.2,.42,0,1.31,0,6);box(trim,.32,.07,.08,0,1.14,.18);torus(trim,.2,.035,0,.76,0)}
  else if(theme==='fantasy'){cone(main,.035,.2,.4,0,1.31,0,5);blade(trim,0,1.35,0,1.3);sphere(trim,0,1.08,.16,.045,.08,.04)}
  else {cone(trim,.035,.2,.34,0,1.28,0,8);torus(trim,.17,.035,0,1.06,0);box(trim,.06,.2,.06,0,1.32,0)}
}
if(t==='q'){
  cone(main,.12,.34,.76,0,.68,0,theme==='cyber'?8:14);
  cone(trim,.22,.13,.16,0,1.12,0,12);
  if(theme==='cyber'){for(let i=0;i<7;i++){let a=i/7*Math.PI*2;blade(trim,Math.cos(a)*.2,1.31,Math.sin(a)*.2,.9)}sphere(trim,0,1.4,0,.09,.12,.09);torus(trim,.27,.035,0,.57,0)}
  else if(theme==='fantasy'){for(let i=0;i<5;i++){let a=(i/5)*Math.PI*2;cone(trim,.015,.09,.32,Math.cos(a)*.2,1.3,Math.sin(a)*.2,5)}sphere(trim,0,1.45,0,.12,.12,.12);sphere(main,0,.9,.16,.18,.23,.1)}
  else {for(let i=0;i<5;i++){let a=(i/5)*Math.PI*2;blade(trim,Math.cos(a)*.2,1.3,Math.sin(a)*.2,.85)}sphere(trim,0,1.4,0,.09,.1,.09);torus(trim,.22,.035,0,1.17,0)}
}
if(t==='k'){
  cone(main,.14,.36,.78,0,.68,0,theme==='cyber'?8:14);
  cone(trim,.25,.15,.14,0,1.13,0,12);
  if(theme==='cyber'){box(trim,.09,.43,.09,0,1.43,0);box(trim,.38,.09,.09,0,1.49,0);box(trim,.09,.12,.09,0,1.7,0);torus(trim,.3,.035,0,.55,0)}
  else if(theme==='fantasy'){box(trim,.09,.4,.09,0,1.43,0);box(trim,.38,.09,.09,0,1.55,0);sphere(trim,0,1.7,0,.09,.1,.09);sphere(main,0,.91,.16,.2,.23,.11)}
  else {box(trim,.1,.4,.1,0,1.43,0);box(trim,.4,.1,.1,0,1.54,0);cone(trim,.08,.12,.16,0,1.72,0,8);torus(trim,.27,.035,0,.56,0)}
}
g.position.set(x-3.5,.08,z-3.5);pieces.add(g);
}
function draw(){clear(pieces);let b=game.board();for(let r=0;r<8;r++)for(let c=0;c<8;c++){let p=b[r][c];if(p)piece(p.type,p.color,c,r)}}
function update(){draw();let h=game.history();document.querySelector('#moves').textContent=h.length?h.slice(-5).join(' · '):'—';document.querySelector('#status').textContent=game.isCheckmate()?'CHIẾU HẾT':game.isCheck()?'CHIẾU TƯỚNG':(game.turn()==='w'?'Trắng':'Đen')+' đến lượt';picked=null}
renderer.domElement.addEventListener('pointerup',e=>{let r=renderer.domElement.getBoundingClientRect();mouse.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height)*2+1);ray.setFromCamera(mouse,camera);let hit=ray.intersectObjects(tiles)[0];if(!hit)return;let to=hit.object.userData.square;if(picked){try{if(game.move({from:picked,to,promotion:'q'})){update();return}}catch(err){}}let p=game.get(to);if(p&&p.color===game.turn()){picked=to;document.querySelector('#status').textContent='Đã chọn '+to.toUpperCase()+' · Chọn ô đích'}else picked=null});
document.querySelector('#world').onchange=e=>{build(e.target.value);update()};document.querySelector('#reset').onclick=()=>{camera.position.set(10,11,13);orbit.target.set(0,0,0);orbit.update()};document.querySelector('#new').onclick=()=>{game.reset();update()};document.querySelector('#undo').onclick=()=>{game.undo();update()};
build(theme);update();const clock=new T.Clock();function animate(){requestAnimationFrame(animate);orbit.update();let p=world.children.find(x=>x.isPoints);if(p)p.rotation.y=clock.elapsedTime*.012;renderer.render(scene,camera)}animate();addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight)});
</script></body></html>`;return new Response(html,{headers:{"content-type":"text/html;charset=UTF-8","cache-control":"no-store"}})}};