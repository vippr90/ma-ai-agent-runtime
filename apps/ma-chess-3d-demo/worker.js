export default {async fetch(req){const u=new URL(req.url);if(u.pathname.startsWith("/asset/")){const assets={"zeus.glb":"https://cdn.mint.gg/owned-artifacts/19e55cb27ff9960717e0b0d4fcef220e55c8d14cc2bac1d3493fbf37d6767796","hera.glb":"https://cdn.mint.gg/owned-artifacts/877c050e6a1fb24ded60ddf5f4211a442ced0c7b8baa6cc83b8af57cf6515298","athena.glb":"https://cdn.mint.gg/owned-artifacts/d02c6c4c66349fa927ccd15201d17ee1b62068f8cb8eb592ee02da73e77acc82","hermes.glb":"https://polyfork.dev/cdn/hermes-41cf4f.glb","poseidon.glb":"https://mint.gg/free-3d-models/download/poseidon-greek-god.glb","ares.glb":"https://mint.gg/free-3d-models/download/spartan-hoplite-warrior.glb","hades.glb":"https://cdn.mint.gg/owned-artifacts/394208351d966cfe85feaca3d4ba1b41ae940ff9598c0d43bf9e7593e880820a","persephone.glb":"https://mint.gg/free-3d-models/download/ancient-roman-woman.glb","hecate.glb":"https://mint.gg/free-3d-models/download/greek-goddess-marble-bust.glb","thanatos.glb":"https://cdn.mint.gg/owned-artifacts/39d40a571b4137a2bfcda9c6b4f600b02efd12dee0387f2bbf3a8f907b8df749","hypnos.glb":"https://mint.gg/free-3d-models/download/ancient-greek-philosopher.glb","nemesis.glb":"https://mint.gg/free-3d-models/download/female-fantasy-warrior.glb"};const key=u.pathname.slice("/asset/".length);const source=assets[key];if(!source)return new Response("Not found",{status:404});try{const upstream=await fetch(source,{redirect:"follow"});if(!upstream.ok)return new Response("Asset source returned "+upstream.status,{status:502});const h=new Headers(upstream.headers);h.set("content-type","model/gltf-binary");h.set("access-control-allow-origin","*");h.set("cache-control","public, max-age=86400");h.delete("content-disposition");return new Response(upstream.body,{status:200,headers:h})}catch(e){return new Response("Asset fetch failed",{status:502})}};if(u.pathname==="/olympus"){const page=String.raw`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MA Chess 3D · Olympus</title><style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#090d18;color:#f8edcf;font-family:Inter,system-ui,sans-serif}.backdrop{position:fixed;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 0%,#8b6b3533,transparent 55%),linear-gradient(180deg,#101a2c,#090d18 70%)}.wrap{position:relative;max-width:1400px;margin:auto;padding:24px}.head{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-bottom:18px}.eyebrow{font-size:10px;letter-spacing:.28em;color:#d7b66d}.title{font:bold clamp(24px,4vw,42px) Georgia,serif;letter-spacing:.08em;margin:8px 0}.sub{font-size:13px;color:#c4c8d3;line-height:1.6}.back{background:#302719;color:#ffe8b0;border:1px solid #c5a66a88;border-radius:8px;padding:10px 14px;text-decoration:none;white-space:nowrap}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.card{overflow:hidden;border:1px solid #c5a66a66;border-radius:14px;background:linear-gradient(145deg,#172238,#0b1220);box-shadow:0 12px 38px #0008}.frame{height:clamp(260px,37vw,480px);background:radial-gradient(ellipse,#26354b,#101827 70%)}iframe{display:block;width:100%;height:100%;border:0}.caption{display:flex;justify-content:space-between;align-items:center;padding:12px 15px;border-top:1px solid #c5a66a44}.name{font:bold 19px Georgia,serif;letter-spacing:.08em}.side{font-size:10px;letter-spacing:.16em;color:#d7b66d}.foot{margin-top:16px;padding:12px 15px;border:1px solid #c5a66a44;border-radius:10px;background:#101a2bd9;color:#c4c8d3;font-size:12px;line-height:1.6}@media(max-width:720px){.wrap{padding:12px}.head{align-items:flex-start}.grid{grid-template-columns:1fr}.frame{height:340px}.back{font-size:11px;padding:8px}}</style></head><body><div class="backdrop"></div><main class="wrap"><header class="head"><div><div class="eyebrow">MA DIGITAL WORLDS · 3D CHARACTER GALLERY</div><h1 class="title">OLYMPUS</h1><div class="sub">Bộ sưu tập thần thoại Hy Lạp · Mỗi khung là trình xem mô hình 3D độc lập, có thể kéo xoay và phóng to.</div></div><a class="back" href="/">← Về bàn cờ</a></header><section class="grid"><article class="card"><div class="frame"><iframe title="Zeus 3D model" src="https://polyfork.dev/embed/zeus-b9acb8" loading="eager" allow="fullscreen"></iframe></div><div class="caption"><span class="name">ZEUS</span><span class="side">OLYMPUS · KING</span></div></article><article class="card"><div class="frame"><iframe title="Athena 3D model" src="https://polyfork.dev/embed/athena-289657" loading="eager" allow="fullscreen"></iframe></div><div class="caption"><span class="name">ATHENA</span><span class="side">OLYMPUS · BISHOP</span></div></article><article class="card"><div class="frame"><iframe title="Poseidon 3D model" src="https://polyfork.dev/embed/poseidon-40ae0d" loading="lazy" allow="fullscreen"></iframe></div><div class="caption"><span class="name">POSEIDON</span><span class="side">OLYMPUS · ROOK</span></div></article><article class="card"><div class="frame"><iframe title="Hermes 3D model" src="https://polyfork.dev/embed/hermes-41cf4f" loading="lazy" allow="fullscreen"></iframe></div><div class="caption"><span class="name">HERMES</span><span class="side">OLYMPUS · KNIGHT</span></div></article></section><footer class="foot">Bản sửa này không còn import ES module trực tiếp trong trang MA. Mỗi mô hình chạy trong trình xem 3D độc lập của Polyfork để cô lập lỗi tải mô hình. Đây là phòng trưng bày thử nghiệm, chưa phải bộ quân cờ đã tích hợp vào bàn cờ chơi được.</footer></main></body></html>`;return new Response(page,{headers:{"content-type":"text/html;charset=UTF-8","cache-control":"no-store"}})};if(u.pathname==="/olympus-game"){const page=String.raw`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>MA Chess 3D · Olympus Gods & Underworld</title><style>*{box-sizing:border-box}html,body,#app{margin:0;width:100%;height:100%;overflow:hidden;background:#080b14;color:#f5e8c8;font-family:Inter,system-ui,sans-serif}canvas{display:block;touch-action:none}.hud{position:fixed;z-index:4;pointer-events:none}.top{top:14px;left:16px;right:16px;display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.brand{font-size:10px;letter-spacing:.24em;color:#e0c17b}.brand b{display:block;font: bold 22px Georgia,serif;letter-spacing:.07em;color:#fff;margin-top:5px}.panel{pointer-events:auto;background:#0b1424e8;border:1px solid #c9a65a66;border-radius:12px;padding:10px 13px;box-shadow:0 10px 32px #0008;backdrop-filter:blur(12px)}.topright{max-width:320px}.tag{font-size:9px;letter-spacing:.18em;color:#e1c27d}.small{font-size:11px;color:#c2c9d5;line-height:1.55;margin-top:5px}.bottom{bottom:12px;left:16px;right:16px;display:flex;justify-content:space-between;align-items:end;gap:8px}.status{font-size:12px;color:#f5e8c8}.move{font-size:10px;color:#aeb9c9;margin-top:5px;max-width:50vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}button{pointer-events:auto;border:1px solid #9d8251;background:#302719;color:#ffe7b1;border-radius:8px;padding:8px 11px;font-size:11px;cursor:pointer}.load{position:fixed;z-index:5;left:50%;top:50%;transform:translate(-50%,-50%);width:min(340px,85vw);background:#0a1323f2;border:1px solid #c8a45b88;border-radius:14px;padding:18px;text-align:center;box-shadow:0 20px 60px #000b}.bar{height:5px;border-radius:9px;background:#263247;overflow:hidden;margin-top:12px}.bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#b48c45,#f5df9b);transition:width .2s}.hidden{display:none}.legend{display:flex;gap:10px;margin-top:5px;font-size:9px;color:#b9c2d0}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:4px}@media(max-width:650px){.top{top:7px;left:7px;right:7px}.brand b{font-size:17px}.panel{padding:8px}.topright{max-width:210px}.bottom{left:7px;right:7px;bottom:7px}.small{font-size:9px}.move{max-width:38vw}.btnrow{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}button{padding:7px 8px;font-size:10px}}</style></head><body><div id="app"></div><div class="hud top"><div class="brand">MA DIGITAL WORLDS<b>OLYMPUS · GODS & UNDERWORLD</b></div><div class="panel topright"><div class="tag">MYTHIC CHESS SET · 12 CHARACTERS</div><div class="small">Olympus: cẩm thạch · vàng · ánh bình minh<br>Underworld: hắc thạch · bạc · lửa linh hồn<br><span style="font-size:9px">Hermes model credit: Polyfork · CC BY 4.0</span></div><div class="legend"><span><i class="dot" style="background:#e9c77a"></i>OLYMPUS</span><span><i class="dot" style="background:#9a8bc9"></i>UNDERWORLD</span></div></div></div><div class="hud bottom"><div class="panel"><div class="status" id="status">Đang nạp 12 mô hình 3D…</div><div class="move" id="moves">Tải mô hình xong sẽ bắt đầu ván cờ.</div></div><div class="panel btnrow"><button id="reset">Camera</button><button id="undo">Hoàn tác</button><button id="new">Ván mới</button><button id="back">Bàn cờ gốc</button></div></div><div class="load" id="loading"><div class="tag">SUMMONING THE TWELVE</div><div style="font:22px Georgia,serif;margin-top:7px">Đang triệu hồi thần linh</div><div class="small" id="loadtext">Chuẩn bị mô hình 3D…</div><div class="bar"><i id="progress"></i></div></div><script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"}}</script><script type="module">
import * as T from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import {OrbitControls} from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';
import {GLTFLoader} from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
import {Chess} from 'https://esm.sh/chess.js@1.0.0';
const app=document.querySelector('#app'),scene=new T.Scene();scene.background=new T.Color(0x101522);scene.fog=new T.FogExp2(0x101522,.018);
const camera=new T.PerspectiveCamera(40,innerWidth/innerHeight,.1,160);camera.position.set(10,12,15);
const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;app.appendChild(renderer.domElement);
const orbit=new OrbitControls(camera,renderer.domElement);orbit.target.set(0,.2,0);orbit.enableDamping=true;orbit.minDistance=8;orbit.maxDistance=25;orbit.maxPolarAngle=Math.PI/2.12;orbit.minPolarAngle=Math.PI/7;orbit.enablePan=false;
scene.add(new T.HemisphereLight(0xd8e7ff,0x21162a,1.5));const sun=new T.DirectionalLight(0xffe4b2,3.1);sun.position.set(-7,14,9);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);scene.add(sun);const under=new T.PointLight(0x8e62d8,95,34);under.position.set(5,5,-7);scene.add(under);const goldLight=new T.PointLight(0xffc86b,85,30);goldLight.position.set(-5,5,7);scene.add(goldLight);
const world=new T.Group();scene.add(world);const board=new T.Group();world.add(board);const piecesRoot=new T.Group();world.add(piecesRoot);const tiles=[],pieceObjects=new Map(),ray=new T.Raycaster(),pointer=new T.Vector2();let game=new Chess(),selected=null,legal=[];
const mat=(c,m=.3,r=.5,e=0,ei=0)=>new T.MeshStandardMaterial({color:c,metalness:m,roughness:r,emissive:e,emissiveIntensity:ei});
function mesh(g,geo,m,x,y,z){const o=new T.Mesh(geo,m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;g.add(o);return o}
const obs=mat(0x111827,.62,.28),marble=mat(0xe7ddc6,.18,.55),gold=mat(0xc39a50,.8,.25),silver=mat(0x8c94ad,.8,.25),violet=mat(0x332744,.55,.32,0x4b1b72,.25);
mesh(board,new T.BoxGeometry(9.2,.55,9.2),obs,0,-.42,0);
mesh(board,new T.BoxGeometry(8.9,.13,8.9),gold,0,-.13,0);
for(let z=0;z<8;z++)for(let x=0;x<8;x++){const m=(x+z)%2===0?mat(0xd7c9a8,.1,.78):mat(0x273449,.28,.65);const q=mesh(board,new T.BoxGeometry(.985,.12,.985),m,x-3.5,-.02,z-3.5);q.userData.square=String.fromCharCode(97+x)+(8-z);tiles.push(q)}
const floor=mesh(world,new T.CircleGeometry(17,80),mat(0x101827,.5,.55),0,-.78,0);floor.rotation.x=-Math.PI/2;
const ring=mesh(world,new T.TorusGeometry(8.1,.065,10,120),gold,0,-.7,0);ring.rotation.x=Math.PI/2;
for(let side of [-1,1]){for(let i=0;i<5;i++){const x=(i-2)*3.4;const stone=side===-1?marble:obs;mesh(world,new T.CylinderGeometry(.32,.43,5.3,18),stone,x,1.9,side*7.1);mesh(world,new T.CylinderGeometry(.54,.43,.24,18),side===-1?gold:silver,x,4.65,side*7.1);mesh(world,new T.CylinderGeometry(.46,.46,.12,18),stone,x,4.83,side*7.1)}}
const portal=mesh(world,new T.TorusGeometry(2.1,.18,16,64),silver,0,2.6,-8.8);portal.rotation.y=Math.PI/2;
const portalGlow=new T.PointLight(0x9b64ff,120,18);portalGlow.position.set(0,2.4,-8);world.add(portalGlow);
for(let i=0;i<36;i++){const a=i/36*Math.PI*2,r=10.8+(i%3)*.45;const h=1.2+(i*7%6)*.55;const rock=mesh(world,new T.ConeGeometry(.3,h,5),i%2?obs:violet,Math.cos(a)*r,h/2-.6,Math.sin(a)*r);rock.rotation.z=(i%2?.12:-.1)}
const models={
w:{k:'/asset/zeus.glb',q:'/asset/hera.glb',b:'/asset/athena.glb',n:'/asset/hermes.glb',r:'/asset/poseidon.glb',p:'/asset/ares.glb'},
b:{k:'/asset/hades.glb',q:'/asset/persephone.glb',b:'/asset/hecate.glb',n:'/asset/thanatos.glb',r:'/asset/hypnos.glb',p:'/asset/nemesis.glb'}
};
const names={w:{k:'Zeus',q:'Hera',b:'Athena',n:'Hermes',r:'Poseidon',p:'Ares'},b:{k:'Hades',q:'Persephone',b:'Hecate',n:'Thanatos',r:'Hypnos',p:'Nemesis'}};
const loader=new GLTFLoader(),templates={w:{},b:{}},loadList=[];for(const side of ['w','b'])for(const type of ['k','q','b','n','r','p'])loadList.push({side,type,url:models[side][type]});
function fallback(type,side){const g=new T.Group(),dark=side==='w'?mat(0xe8ddc4,.35,.35):mat(0x292237,.6,.3),trim=side==='w'?gold:silver;mesh(g,new T.CylinderGeometry(.22,.3,.18,18),trim,0,.09,0);mesh(g,new T.CylinderGeometry(.15,.22,.42,16),dark,0,.38,0);mesh(g,new T.SphereGeometry(.16,16,12),dark,0,.69,0);if(type==='k'){mesh(g,new T.BoxGeometry(.07,.35,.07),trim,0,1.0,0);mesh(g,new T.BoxGeometry(.3,.07,.07),trim,0,1.1,0)}else if(type==='q'){mesh(g,new T.ConeGeometry(.23,.34,8),trim,0,.95,0)}else if(type==='b'){mesh(g,new T.ConeGeometry(.12,.32,8),trim,0,.96,0)}else if(type==='n'){
const sculpt=side==='w'?mat(0xf0e7d3,.22,.3):mat(0x171522,.72,.24);
const armor=side==='w'?mat(0xb68a42,.82,.22):mat(0x9298b0,.86,.2);
const shadow=side==='w'?mat(0x9c8767,.28,.42):mat(0x080a12,.55,.3);
const eyeMat=side==='w'?mat(0x4b2517,.25,.18,0x9b5b22,.25):mat(0xb6d5ff,.35,.16,0x536eff,1.8);
const smooth=(x,y,z,sx,sy,sz,m= sculpt)=>{const o=mesh(g,new T.SphereGeometry(1,32,24),m,x,y,z);o.scale.set(sx,sy,sz);return o};
const tube=(pts,r,m,segments=32)=>{const c=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));return mesh(g,new T.TubeGeometry(c,segments,r,10,false),m,0,0,0)};
smooth(0,.55,-.12,.28,.34,.3,sculpt);
const neck=smooth(0,.79,-.12,.205,.39,.24,sculpt);neck.rotation.x=-.48;neck.rotation.z=.08;
const skull=smooth(0,1.12,.035,.205,.255,.29,sculpt);skull.rotation.x=-.12;
smooth(0,.96,.245,.155,.16,.23,sculpt);
const muzzle=smooth(0,.91,.39,.145,.115,.18,sculpt);muzzle.rotation.x=.12;
smooth(0,.835,.37,.115,.045,.12,shadow);
for(const x of [-1,1]){
const cheek=smooth(x*.145,.99,.16,.075,.145,.12,sculpt);cheek.rotation.z=x*.18;
const eyeSocket=smooth(x*.174,1.145,.19,.055,.052,.035,shadow);
smooth(x*.194,1.15,.218,.027,.027,.018,eyeMat);
smooth(x*.194,1.15,.235,.009,.009,.006,armor);
const nostril=smooth(x*.102,.925,.535,.022,.035,.012,shadow);nostril.rotation.z=x*.3;
const ear=smooth(x*.105,1.39,-.005,.065,.16,.065,sculpt);ear.rotation.z=-x*.2;
const earInner=smooth(x*.108,1.405,.045,.027,.095,.012,shadow);earInner.rotation.z=-x*.2;
const cheekGuard=smooth(x*.19,.97,.11,.085,.12,.045,armor);cheekGuard.rotation.z=x*.22;
tube([[x*.19,1.08,.18],[x*.22,1.02,.25],[x*.19,.91,.34],[x*.13,.86,.46]],.018,armor,20);
tube([[x*.19,1.20,.16],[x*.22,1.24,.08],[x*.18,1.28,-.04]],.014,armor,16);
}
tube([[-.18,1.23,.04],[-.12,1.34,.12],[0,1.38,.16],[.12,1.34,.12],[.18,1.23,.04]],.022,armor,28);
tube([[0,1.33,.13],[0,1.48,.02],[0,1.57,-.1]],.035,armor,20);
for(let i=0;i<9;i++){
const z=-.27+i*.055,y=1.18-i*.052;
const tuft=smooth(-.19,y,z,.07,.105,.12,i%3===0?armor:sculpt);tuft.rotation.z=-.35;
const tuft2=smooth(.19,y,z,.07,.105,.12,i%3===0?armor:sculpt);tuft2.rotation.z=.35;
}
for(let i=0;i<5;i++){
const z=-.27-i*.025,y=.99-i*.07;
tube([[-.13,y,z],[-.2,y-.08,z-.06],[-.16,y-.17,z-.13]],.027,i%2?sculpt:armor,16);
tube([[.13,y,z],[.2,y-.08,z-.06],[.16,y-.17,z-.13]],.027,i%2?sculpt:armor,16);
}
const forehead=smooth(0,1.27,.22,.075,.105,.045,armor);
forehead.rotation.x=-.3;
const crest=smooth(0,1.43,.015,.045,.13,.045,armor);crest.rotation.z=.18;
smooth(0,1.55,-.08,.035,.09,.035,side==='w'?gold:silver);
const collar=smooth(0,.69,-.17,.245,.095,.24,armor);
collar.rotation.x=-.25;
tube([[-.22,.68,-.2],[-.18,.58,-.34],[0,.54,-.38],[.18,.58,-.34],[.22,.68,-.2]],.024,armor,28);
}}else if(type==='r'){mesh(g,new T.CylinderGeometry(.28,.28,.16,8),trim,0,.9,0);for(let i=0;i<4;i++)mesh(g,new T.BoxGeometry(.1,.22,.1),trim,(i%2-.5)*.35,1.08,(Math.floor(i/2)-.5)*.35)}else{mesh(g,new T.SphereGeometry(.13,12,10),trim,0,.91,0)}return g}
function normalizeModel(obj,targetHeight=.88){const box=new T.Box3().setFromObject(obj),size=new T.Vector3();box.getSize(size);const scale=targetHeight/Math.max(size.y,.001);obj.scale.setScalar(scale);const b2=new T.Box3().setFromObject(obj);obj.position.y-=b2.min.y-.12;obj.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;if(o.material){o.material.side=T.DoubleSide}}});return obj}
let loaded=0;const loadText=document.querySelector('#loadtext'),progress=document.querySelector('#progress');
await Promise.all(loadList.map(async item=>{try{if(item.type==='n'){templates[item.side][item.type]=fallback('n',item.side)}else{const gltf=await loader.loadAsync(item.url);const candidate=normalizeModel(gltf.scene);let meshCount=0;candidate.traverse(o=>{if(o.isMesh)meshCount++});templates[item.side][item.type]=meshCount?candidate:fallback(item.type,item.side)}}catch(err){templates[item.side][item.type]=fallback(item.type,item.side)}finally{loaded++;progress.style.width=(loaded/12*100)+'%';loadText.textContent='Đã nạp '+loaded+'/12 nhân vật · '+(item.side==='w'?'Olympus':'Underworld')+' / '+names[item.side][item.type]}}));
document.querySelector('#loading').classList.add('hidden');
function clearPieces(){while(piecesRoot.children.length){const o=piecesRoot.children[0];piecesRoot.remove(o)}pieceObjects.clear()}
function addPiece(p,x,z){const key=p.color+p.type+':'+x+':'+z;const holder=new T.Group();holder.position.set(x-3.5,0,z-3.5);const baseMat=p.color==='w'?gold:silver;mesh(holder,new T.CylinderGeometry(.34,.38,.13,28),p.color==='w'?mat(0xdbc38b,.7,.28):mat(0x504a69,.75,.28),0,.065,0);const glow=mesh(holder,new T.TorusGeometry(.29,.018,8,32),baseMat,0,.14,0);glow.rotation.x=Math.PI/2;const model=templates[p.color][p.type].clone(true);model.rotation.y=p.color==='w'?Math.PI:0;holder.add(model);piecesRoot.add(holder);pieceObjects.set(key,holder)}
function draw(){clearPieces();const b=game.board();for(let r=0;r<8;r++)for(let c=0;c<8;c++){const p=b[r][c];if(p)addPiece(p,c,r)}}
function showMoves(){for(const t of tiles){t.material.emissive=new T.Color(0x000000);t.material.emissiveIntensity=0}if(selected){const opts=game.moves({square:selected,verbose:true});for(const m of opts){const t=tiles.find(q=>q.userData.square===m.to);if(t){t.material.emissive=new T.Color(0x39c9a0);t.material.emissiveIntensity=.45}}const s=tiles.find(q=>q.userData.square===selected);if(s){s.material.emissive=new T.Color(0xe6b94f);s.material.emissiveIntensity=.65}}}
function refresh(){draw();showMoves();const side=game.turn();document.querySelector('#status').textContent=game.isCheckmate()?'CHIẾU HẾT':game.isCheck()?'CHIẾU TƯỚNG':(side==='w'?'Olympus':'Underworld')+' đến lượt';const hist=game.history();document.querySelector('#moves').textContent=hist.length?hist.slice(-6).join(' · '):'Chạm một quân cờ để xem nước đi hợp lệ';selected=null;showMoves()}
renderer.domElement.addEventListener('pointerup',e=>{const r=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(pointer,camera);const hit=ray.intersectObjects(tiles)[0];if(!hit)return;const to=hit.object.userData.square;if(selected){try{const mv=game.move({from:selected,to:to,promotion:'q'});if(mv){refresh();return}}catch(err){} }const p=game.get(to);if(p&&p.color===game.turn()){selected=to;showMoves();document.querySelector('#status').textContent=names[p.color][p.type]+' · '+to.toUpperCase()+' — chọn ô đích'}else{selected=null;showMoves()}});
document.querySelector('#new').onclick=()=>{game.reset();refresh()};document.querySelector('#undo').onclick=()=>{game.undo();refresh()};document.querySelector('#reset').onclick=()=>{camera.position.set(10,12,15);orbit.target.set(0,.2,0);orbit.update()};document.querySelector('#back').onclick=()=>location.href='/';
refresh();renderer.setAnimationLoop(()=>{orbit.update();renderer.render(scene,camera)});addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight)});
</script></body></html>`;return new Response(page,{headers:{"content-type":"text/html;charset=UTF-8","cache-control":"no-store"}})};if(u.pathname==="/api/health")return Response.json({ok:true,app:"MA CHESS 3D Demo",version:"0.2.0"});const html=String.raw`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>MA CHESS 3D · SCULPTED SKINS V2</title><style>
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