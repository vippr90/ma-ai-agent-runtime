const HTML = String.raw\`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#101820"><title>MA CHESS — Play & Learn</title>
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
.piece{font-family:"DejaVu Sans","Segoe UI Symbol",serif;font-size:clamp(25px,7.2vw,65px);line-height:1;z-index:1;filter:drop-shadow(0 2px 1px #0004);user-select:none}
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
  if(p){const span=document.createElement("span");span.className="piece "+(p.color==="w"?"white":"black");span.textContent=glyph[p.color+p.type];el.append(span);}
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
render();
</script>
</body></html>\`;
export default {
 async fetch(request) {
  const url=new URL(request.url);
  if(url.pathname==="/api/health") return Response.json({ok:true,service:"ma-chess",version:"0.1.0",mode:"two-player",rules:"chess.js"});
  if(url.pathname!=="/" && url.pathname!=="/index.html") return new Response("Not found",{status:404});
  return new Response(HTML,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"strict-origin-when-cross-origin"}});
 }
};