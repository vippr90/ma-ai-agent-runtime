const SKIN_ENGINE = String.raw`/* MA CHESS Skin Engine — isolated presentation layer. No chess rules/state are modified. */
const select = document.querySelector("#skinSelect");
const link = document.querySelector("#activeSkin");
const status = document.querySelector("#skinStatus");
const packs = {
  classic: { label: "Classic", css: null },
  cyberpunk: { label: "Cyberpunk Neon", css: "/skins/cyberpunk/skin.css" }
};
function applySkin(id) {
  const pack = packs[id] || packs.classic;
  document.documentElement.dataset.skin = id;
  if (pack.css) link.href = pack.css;
  else link.removeAttribute("href");
  select.value = id;
  status.textContent = pack.label + " skin đang hoạt động";
  try { localStorage.setItem("ma-chess-skin", id); } catch {}
}
let saved = "classic";
try { saved = localStorage.getItem("ma-chess-skin") || "classic"; } catch {}
applySkin(saved);
select.addEventListener("change", () => applySkin(select.value));
`;
const CYBER_CSS = String.raw`/* Cyberpunk Neon — presentation-only tokens. The chess core remains untouched. */
:root[data-skin="cyberpunk"] {
  color-scheme: dark;
  --bg:#050914; --panel:#0b1426; --muted:#91a9c5; --gold:#ff3bd4;
  --light:#17344b; --dark:#080f20; --line:#1c6c89;
}
:root[data-skin="cyberpunk"] body {
  background:
    radial-gradient(ellipse at 50% -10%,#163e62 0,transparent 48%),
    repeating-linear-gradient(0deg,#00e5ff08 0 1px,transparent 1px 5px),
    #050914;
}
:root[data-skin="cyberpunk"] .board-wrap,
:root[data-skin="cyberpunk"] .panel {
  background:linear-gradient(145deg,#0c1b30,#080e1d);
  border-color:#167c9d;
  box-shadow:0 0 0 1px #00d9ff20,0 0 28px #00c8ff18,0 18px 55px #0009;
}
:root[data-skin="cyberpunk"] .square.light {
  background:linear-gradient(135deg,#1d5068,#12334a);
}
:root[data-skin="cyberpunk"] .square.dark {
  background:linear-gradient(135deg,#080e20,#10152b);
}
:root[data-skin="cyberpunk"] .square.selected {
  background:#a42a9a!important;
  box-shadow:inset 0 0 0 3px #ff56dc,inset 0 0 22px #ff2fc966;
}
:root[data-skin="cyberpunk"] .square.last:after {background:#00e5ff35}
:root[data-skin="cyberpunk"] .square.legal:before {background:#00f0c899;box-shadow:0 0 12px #00f0c8}
:root[data-skin="cyberpunk"] .square.capture:before {border-color:#ff4fc9;box-shadow:0 0 12px #ff4fc9}
:root[data-skin="cyberpunk"] .piece-art {
  width:82%;height:82%;z-index:1;overflow:visible;
  filter:drop-shadow(0 0 5px #00e5ff99) drop-shadow(0 2px 2px #000);
}
:root[data-skin="cyberpunk"] .square:nth-child(8n+1) .coord {color:#7df5ff}
:root[data-skin="cyberpunk"] .status {background:#071322;border-color:#17617a;color:#c8faff}
:root[data-skin="cyberpunk"] button.action {background:#10283b;border-color:#1c7895}
:root[data-skin="cyberpunk"] button.action.primary {background:#ff3bd4;border-color:#ff3bd4;color:#17071b}
:root[data-skin="cyberpunk"] .brand span {color:#00e5ff;text-shadow:0 0 12px #00d9ff88}
`;
const CYBER_PIECES = String.raw`<svg xmlns="http://www.w3.org/2000/svg">
<defs>
 <linearGradient id="cyan" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d9ffff"/><stop offset=".38" stop-color="#39eaff"/><stop offset="1" stop-color="#0875a8"/></linearGradient>
 <linearGradient id="pink" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff0fc"/><stop offset=".4" stop-color="#ff65d9"/><stop offset="1" stop-color="#9c176f"/></linearGradient>
 <filter id="glow"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<!-- White/cyan faction -->
<symbol id="wk" viewBox="0 0 100 100"><g fill="url(#cyan)" stroke="#d7ffff" stroke-width="3" filter="url(#glow)"><path d="M44 8h12v13h13v11H56v9h24l8 48H12l8-48h24v-9H31V21h13z"/><path d="M8 91h84v6H8z"/></g><path d="M50 4v17M42 12h16" stroke="#fff" stroke-width="4"/></symbol>
<symbol id="wq" viewBox="0 0 100 100"><g fill="url(#cyan)" stroke="#d7ffff" stroke-width="3" filter="url(#glow)"><path d="M12 31l18 12 20-25 20 25 18-12-9 48H21zM17 84h66v9H17z"/><circle cx="12" cy="23" r="7"/><circle cx="50" cy="12" r="7"/><circle cx="88" cy="23" r="7"/></g></symbol>
<symbol id="wr" viewBox="0 0 100 100"><g fill="url(#cyan)" stroke="#d7ffff" stroke-width="3" filter="url(#glow)"><path d="M15 12h15v15h13V12h15v15h13V12h14v28l-8 9v34H23V49l-8-9zM16 85h68v9H16z"/></g></symbol>
<symbol id="wb" viewBox="0 0 100 100"><g fill="url(#cyan)" stroke="#d7ffff" stroke-width="3" filter="url(#glow)"><path d="M50 8c18 18 27 31 20 47l-7 9H37l-7-9C23 39 32 26 50 8zM30 69h40l8 17H22zM16 89h68v7H16z"/></g><path d="M36 44l28-20" stroke="#fff" stroke-width="5"/></symbol>
<symbol id="wn" viewBox="0 0 100 100"><g fill="url(#cyan)" stroke="#d7ffff" stroke-width="3" filter="url(#glow)"><path d="M20 83c2-17 3-31 15-43L27 19l20 8 12-13 7 22 14 12-5 35zM14 87h73v9H14z"/><path d="M61 34l12 3-8 8z" fill="#071322"/></g></symbol>
<symbol id="wp" viewBox="0 0 100 100"><g fill="url(#cyan)" stroke="#d7ffff" stroke-width="3" filter="url(#glow)"><circle cx="50" cy="25" r="14"/><path d="M32 46c10-8 26-8 36 0l9 36H23zM17 86h66v9H17z"/></g></symbol>
<!-- Black/magenta faction -->
<symbol id="bk" viewBox="0 0 100 100"><g fill="url(#pink)" stroke="#ffe2f7" stroke-width="3" filter="url(#glow)"><path d="M44 8h12v13h13v11H56v9h24l8 48H12l8-48h24v-9H31V21h13z"/><path d="M8 91h84v6H8z"/></g><path d="M50 4v17M42 12h16" stroke="#fff" stroke-width="4"/></symbol>
<symbol id="bq" viewBox="0 0 100 100"><g fill="url(#pink)" stroke="#ffe2f7" stroke-width="3" filter="url(#glow)"><path d="M12 31l18 12 20-25 20 25 18-12-9 48H21zM17 84h66v9H17z"/><circle cx="12" cy="23" r="7"/><circle cx="50" cy="12" r="7"/><circle cx="88" cy="23" r="7"/></g></symbol>
<symbol id="br" viewBox="0 0 100 100"><g fill="url(#pink)" stroke="#ffe2f7" stroke-width="3" filter="url(#glow)"><path d="M15 12h15v15h13V12h15v15h13V12h14v28l-8 9v34H23V49l-8-9zM16 85h68v9H16z"/></g></symbol>
<symbol id="bb" viewBox="0 0 100 100"><g fill="url(#pink)" stroke="#ffe2f7" stroke-width="3" filter="url(#glow)"><path d="M50 8c18 18 27 31 20 47l-7 9H37l-7-9C23 39 32 26 50 8zM30 69h40l8 17H22zM16 89h68v7H16z"/></g><path d="M36 44l28-20" stroke="#fff" stroke-width="5"/></symbol>
<symbol id="bn" viewBox="0 0 100 100"><g fill="url(#pink)" stroke="#ffe2f7" stroke-width="3" filter="url(#glow)"><path d="M20 83c2-17 3-31 15-43L27 19l20 8 12-13 7 22 14 12-5 35zM14 87h73v9H14z"/><path d="M61 34l12 3-8 8z" fill="#17071b"/></g></symbol>
<symbol id="bp" viewBox="0 0 100 100"><g fill="url(#pink)" stroke="#ffe2f7" stroke-width="3" filter="url(#glow)"><circle cx="50" cy="25" r="14"/><path d="M32 46c10-8 26-8 36 0l9 36H23zM17 86h66v9H17z"/></g></symbol>
</svg>
`;

const HTML = String.raw`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#101820"><link id="activeSkin" rel="stylesheet"><title>MA CHESS — Play & Learn</title>
<style>
:root{color-scheme:dark;--bg:#101820;--panel:#1b2835;--muted:#aab7c4;--gold:#d9b66f;--light:#eee4cf;--dark:#77917d;--line:#344454}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 50% -20%,#2d4050 0,#101820 55%);color:#f4f2ed;font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;min-height:100vh}
header{max-width:1120px;margin:auto;padding:22px 22px 12px;display:flex;justify-content:space-between;align-items:center;gap:16px}
.brand{font-weight:850;letter-spacing:.16em;font-size:18px}.brand span{color:var(--gold)}.sub{font-size:12px;color:var(--muted);letter-spacing:.08em}
main{max-width:1120px;margin:auto;padding:12px 22px 42px;display:grid;grid-template-columns:minmax(280px, min(66vw,650px)) minmax(250px,1fr);gap:22px;align-items:start}
.board-wrap{background:#17232e;border:1px solid var(--line);border-radius:18px;padding:12px;box-shadow:0 20px 60px #0005}
.board{display:grid;grid-template-columns:repeat(8,1fr);aspect-ratio:1;border-radius:9px;overflow:hidden;touch-action:manipulation}
.square{border:0;padding:0;position:relative;display:grid;place-items:center;min-width:0;aspect-ratio:1;color:#17202a;cursor:pointer}
.square.light{background:var(--light)}.square.dark{background:var(--dark)}
.square.selected{background:#d9b66f!important}.square.last:after{content:"";position:absolute;inset:0;background:#e7c45b55;pointer-events:none}
.square.legal:before{content:"";position:absolute;width:23%;height:23%;border-radius:50%;background:#173e2c99;z-index:2}
.square.capture:before{content:"";position:absolute;inset:5%;border:5px solid #173e2c99;border-radius:50%;z-index:2}
.piece{font-family:"DejaVu Sans","Segoe UI Symbol",serif;font-size:clamp(25px,7.2vw,65px);line-height:1;z-index:1;filter:drop-shadow(0 2px 1px #0004);user-select:none}.piece-art{width:82%;height:82%;z-index:1;overflow:visible}
.white{color:#fffdf4;text-shadow:0 1px 2px #282828,1px 0 #282828,-1px 0 #282828,0 -1px #282828}.black{color:#171717;text-shadow:0 1px 1px #fff7}
.coord{position:absolute;font-size:10px;font-weight:700;opacity:.8;z-index:3}.rank{top:3px;left:4px}.file{right:4px;bottom:2px}
.board-footer{display:flex;justify-content:space-between;color:var(--muted);font-size:12px;padding:10px 3px 0}
.panel{background:linear-gradient(160deg,#1c2a37,#17232e);border:1px solid var(--line);border-radius:18px;padding:18px;min-height:300px}
h1{font-size:21px;margin:0 0 3px}.muted{color:var(--muted)}.status{margin:16px 0;padding:12px 13px;background:#101a23;border:1px solid var(--line);border-radius:12px;font-weight:650}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 18px}button.action{border:1px solid #526272;background:#253747;color:#fff;border-radius:10px;padding:9px 12px;font:inherit;font-weight:650;cursor:pointer}button.action.primary{background:var(--gold);border-color:var(--gold);color:#18212a}button.action:disabled{opacity:.4;cursor:not-allowed}
.moves{margin-top:10px;max-height:290px;overflow:auto;border-top:1px solid var(--line);padding-top:12px}.move-row{display:grid;grid-template-columns:35px 1fr 1fr;gap:8px;padding:5px 7px;border-radius:7px;font-variant-numeric:tabular-nums}.move-row:nth-child(even){background:#ffffff08}.move-no{color:var(--muted)}.tip{font-size:12px;color:var(--muted);margin-top:15px}
footer{max-width:1120px;margin:auto;padding:0 22px 24px;color:#81909e;font-size:11px}
@media(max-width:780px){main{grid-template-columns:1fr;max-width:650px;padding:8px 12px 28px;gap:12px}.board-wrap{padding:7px;border-radius:13px}.panel{padding:14px;min-height:0}header{padding:16px 14px 8px}.piece{font-size:clamp(28px,10vw,58px)}}
</style>
</head>
<body>
<header><div><div class="brand">MA <span>CHESS</span></div><div class="sub">PLAY · LEARN · THINK</div></div><div class="sub">MVP 0.1 · CLOUD EDITION</div></header>
<main>
<section class="board-wrap"><div id="board" class="board" aria-label="Bàn cờ vua"></div><div class="board-footer"><span id="turn">Trắng đi</span><span id="fen">Vị trí ban đầu</span></div></section>
<aside class="panel"><h1>Ván cờ của bạn</h1><div class="muted">Luật đầy đủ · Hai người chơi trên cùng thiết bị</div>
<div id="status" class="status" role="status">Đang tải bộ luật cờ vua…</div>
<label for="skinSelect" class="muted">Giao diện bàn cờ</label><select id="skinSelect" class="action" aria-label="Chọn skin"><option value="classic">Classic — Mặc định</option><option value="cyberpunk">Cyberpunk Neon</option></select><div id="skinStatus" class="tip">Classic skin đang hoạt động</div>
<div class="actions"><button id="undo" class="action">↶ Lùi</button><button id="reset" class="action primary">Chơi lại</button><button id="flip" class="action">⇅ Đổi hướng</button></div>
<div class="muted">Lịch sử nước đi</div><div id="moves" class="moves"></div>
<div class="tip">Chọn một quân cờ, sau đó chọn ô đích được đánh dấu. Luật nhập thành, bắt tốt qua đường và phong cấp được xử lý bởi chess.js.</div>
</aside>
</main>
<footer>MA CHESS · Built with chess.js · This first milestone is local two-player play; chess engine opponent and analysis are planned for the next milestone.</footer>
<script type="module">
import { Chess } from "https://esm.sh/chess.js@1.4.0";
const game = new Chess();
const boardEl=document.querySelector("#board"),statusEl=document.querySelector("#status"),movesEl=document.querySelector("#moves"),turnEl=document.querySelector("#turn"),fenEl=document.querySelector("#fen");
const glyph={wk:"♔",wq:"♕",wr:"♖",wb:"♗",wn:"♘",wp:"♙",bk:"♚",bq:"♛",br:"♜",bb:"♝",bn:"♞",bp:"♟︎"};
let selected=null,targets=[],flipped=false,last=null;
const files="abcdefgh";
function render(){
 const b=game.board(); boardEl.innerHTML="";
 const rows=flipped?[7,6,5,4,3,2,1,0]:[0,1,2,3,4,5,6,7];
 const cols=flipped?[7,6,5,4,3,2,1,0]:[0,1,2,3,4,5,6,7];
 for(const r of rows)for(const c of cols){
  const square=files[c]+(8-r),p=b[r][c],el=document.createElement("button");
  el.type="button";el.className="square "+((r+c)%2?"dark":"light");
  if(square===selected)el.classList.add("selected");
  if(last&&(square===last.from||square===last.to))el.classList.add("last");
  const target=targets.find(m=>m.to===square);if(target)el.classList.add(target.captured?"capture":"legal");
  if(p){if(document.documentElement.dataset.skin==="cyberpunk"){const art=document.createElementNS("http://www.w3.org/2000/svg","svg");art.setAttribute("viewBox","0 0 100 100");art.classList.add("piece-art");const use=document.createElementNS("http://www.w3.org/2000/svg","use");use.setAttribute("href","/skins/cyberpunk/pieces.svg#"+p.color+p.type);art.append(use);el.append(art);}else{const span=document.createElement("span");span.className="piece "+(p.color==="w"?"white":"black");span.textContent=glyph[p.color+p.type];el.append(span);}}
  if(c===cols[0]){const s=document.createElement("span");s.className="coord rank";s.textContent=8-r;el.append(s);}
  if(r===rows[7]){const s=document.createElement("span");s.className="coord file";s.textContent=files[c];el.append(s);}
  el.addEventListener("click",()=>tap(square));boardEl.append(el);
 }
 updateInfo();
}
function tap(sq){
 const piece=game.get(sq);
 if(selected&&targets.some(m=>m.to===sq)){
  try{last=game.move({from:selected,to:sq,promotion:"q"});selected=null;targets=[];render();return;}catch(e){}
 }
 if(piece&&piece.color===game.turn()){
  selected=sq;targets=game.moves({square:sq,verbose:true});render();return;
 }
 selected=null;targets=[];render();
}
function updateInfo(){
 const over=game.isGameOver();let msg=game.turn()==="w"?"Trắng đi":"Đen đi";
 if(game.isCheckmate())msg="Chiếu hết — "+(game.turn()==="w"?"Đen":"Trắng")+" thắng!";
 else if(game.isStalemate())msg="Hòa — hết nước đi hợp lệ.";
 else if(game.isThreefoldRepetition())msg="Hòa — lặp lại vị trí ba lần.";
 else if(game.isInsufficientMaterial())msg="Hòa — không đủ quân chiếu hết.";
 else if(game.isDraw())msg="Ván cờ hòa.";
 else if(game.isCheck())msg+=" · Chiếu!";
 statusEl.textContent=msg;turnEl.textContent=game.turn()==="w"?"Lượt Trắng":"Lượt Đen";fenEl.textContent="Nước "+Math.ceil(game.history().length/2);
 document.querySelector("#undo").disabled=game.history().length===0;
 const hist=game.history();movesEl.innerHTML="";
 for(let i=0;i<hist.length;i+=2){const row=document.createElement("div");row.className="move-row";const no=document.createElement("span"),w=document.createElement("span"),bl=document.createElement("span");no.className="move-no";no.textContent=(i/2+1)+".";w.textContent=hist[i]||"";bl.textContent=hist[i+1]||"";row.append(no,w,bl);movesEl.append(row);}
 movesEl.scrollTop=movesEl.scrollHeight;
 if(over){selected=null;targets=[];}
}
document.querySelector("#undo").addEventListener("click",()=>{game.undo();last=null;selected=null;targets=[];render();});
document.querySelector("#reset").addEventListener("click",()=>{game.reset();last=null;selected=null;targets=[];render();});
document.querySelector("#flip").addEventListener("click",()=>{flipped=!flipped;render();});
document.addEventListener("ma-chess-skin-change",()=>render());
render();
</script>
<script type="module" src="/skin-engine.js"></script>
</body></html>`;
export default {
 async fetch(request) {
  const url=new URL(request.url);
  if(url.pathname==="/skin-engine.js") return new Response(SKIN_ENGINE,{headers:{"content-type":"text/javascript; charset=utf-8","cache-control":"public, max-age=300"}});
  if(url.pathname==="/skins/cyberpunk/skin.css") return new Response(CYBER_CSS,{headers:{"content-type":"text/css; charset=utf-8","cache-control":"public, max-age=300"}});
  if(url.pathname==="/skins/cyberpunk/pieces.svg") return new Response(CYBER_PIECES,{headers:{"content-type":"image/svg+xml; charset=utf-8","cache-control":"public, max-age=300"}});
  if(url.pathname==="/api/health") return Response.json({ok:true,service:"ma-chess",version:"0.1.0",mode:"two-player",rules:"chess.js"});
  if(url.pathname!=="/" && url.pathname!=="/index.html") return new Response("Not found",{status:404});
  return new Response(HTML,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"strict-origin-when-cross-origin"}});
 }
};