/* MA CHESS Skin Engine — isolated presentation layer. No chess rules/state are modified. */
const select = document.querySelector("#skinSelect");
const link = document.querySelector("#activeSkin");
const status = document.querySelector("#skinStatus");
const packs = {
  classic: { label: "Classic", css: null },
  cyberpunk: { label: "Cyberpunk Neon", css: "/skins/cyberpunk/skin.css" }
};
function applySkin(id) {
  const pack = packs[id] || packs.classic;
  id = packs[id] ? id : "classic";
  document.documentElement.dataset.skin = id;
  if (pack.css) link.href = pack.css;
  else link.removeAttribute("href");
  select.value = id;
  status.textContent = pack.label + " skin đang hoạt động";
  document.dispatchEvent(new Event("ma-chess-skin-change"));
  try { localStorage.setItem("ma-chess-skin", id); } catch {}
}
let saved = "classic";
try { saved = localStorage.getItem("ma-chess-skin") || "classic"; } catch {}
applySkin(saved);
select.addEventListener("change", () => applySkin(select.value));
