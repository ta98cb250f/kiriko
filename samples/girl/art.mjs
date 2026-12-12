// サンプルの少女キャラ「ミオ」の部品の絵（SVG）。組み上がった姿の座標（幅 480・高さ 880 の画素）で部品ごとに描く。
// 重なりで隠れる所（頭の後ろの髪、スカートの中の脚、袖の付け根、手首の中の手）まで描いておき、骨で動かしても穴が見えないようにする。
// build.mjs がこれを1枚の素材の画像（部品を並べた透過 PNG）にし、ツールの道具で切り出して組む。
export const W = 480, H = 880;

const C = {
  line: "#4a2e2a", skin: "#fde6d6", skinS: "#f3c7b2", blush: "#f5a39a",
  hair: "#5c3b30", hairS: "#4a2f25", hairH: "#86604d",
  cream: "#fff8ec", creamS: "#e9dcc6", teal: "#3f8c89", tealS: "#2e6c6a", tealH: "#5aa9a5",
  red: "#d9534f", redS: "#a93a37", tights: "#3b3652", tightsS: "#2a2640", shoe: "#7b4a33", shoeS: "#5a3423",
  iris: "#c77a2f", irisD: "#5e3216", pin: "#f2c14b",
};
const LW = 3;
const f = (n) => Math.round(n * 100) / 100;
const stroke = (w = LW) => `stroke="${C.line}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

// 太さの変わる筒（端は丸い）の輪郭。p0 の半径 r0 から p1 の半径 r1 へ。
function capsule([x0, y0], r0, [x1, y1], r1, { openTop = false } = {}) {
  const a = Math.atan2(y1 - y0, x1 - x0), nx = -Math.sin(a), ny = Math.cos(a);
  const L0 = [x0 + nx * r0, y0 + ny * r0], R0 = [x0 - nx * r0, y0 - ny * r0];
  const L1 = [x1 + nx * r1, y1 + ny * r1], R1 = [x1 - nx * r1, y1 - ny * r1];
  const fill = `M${f(R0[0])},${f(R0[1])} A${r0},${r0} 0 0 0 ${f(L0[0])},${f(L0[1])} L${f(L1[0])},${f(L1[1])} A${r1},${r1} 0 0 0 ${f(R1[0])},${f(R1[1])} Z`;
  // openTop: 根元の丸みには線を引かない（関節で前の部品と重ねたとき継ぎ目が見えないように）
  const line = openTop ? `M${f(L0[0])},${f(L0[1])} L${f(L1[0])},${f(L1[1])} A${r1},${r1} 0 0 0 ${f(R1[0])},${f(R1[1])} L${f(R0[0])},${f(R0[1])}` : fill;
  return { fill, line };
}
const mirror = (svg) => `<g transform="translate(${W},0) scale(-1,1)">${svg}</g>`;

// ---------- 髪 ----------
const hairBack = `
  <path d="M240,58 C164,58 132,112 134,190 C136,240 140,274 150,300 Q156,316 172,314 Q186,312 196,300 L284,300 Q294,312 308,314 Q324,316 330,300 C340,274 344,240 346,190 C348,112 316,58 240,58 Z" fill="${C.hairS}" ${stroke()}/>
  <path d="M152,226 Q156,270 168,300 M328,226 Q324,270 312,300" fill="none" stroke="#2f1d17" stroke-width="2.5" stroke-linecap="round" opacity="0.6"/>`;

const bangs = (() => {
  const top = "M156,206 C142,124 176,66 240,64 C304,66 338,124 324,206";
  // 前髪の毛先（右から左へ）。Q の制御点で房の丸みをつける
  const edge = "Q322,156 302,120 Q302,142 294,158 Q284,134 268,118 Q270,140 256,156 Q252,132 238,116 Q236,140 222,158 Q216,134 202,120 Q198,144 186,158 Q182,140 178,124 Q160,156 156,206 Z";
  return `
  <path d="${top} ${edge}" fill="${C.hair}" ${stroke()}/>
  <path d="M190,92 Q214,78 240,80 M262,84 Q284,90 298,104" fill="none" stroke="${C.hairH}" stroke-width="6" stroke-linecap="round"/>
  <path d="M228,98 Q232,108 236,114 M276,98 Q282,106 288,116 M196,104 Q192,112 190,120" fill="none" stroke="${C.hairS}" stroke-width="2.5" stroke-linecap="round"/>
  <g transform="rotate(-24 296 104)"><rect x="282" y="98" width="30" height="7" rx="3.5" fill="${C.pin}" ${stroke(2)}/><rect x="284" y="108" width="26" height="6" rx="3" fill="${C.pin}" ${stroke(2)}/></g>`;
})();

const sideLock = `
  <path d="M164,140 C150,200 146,262 152,324 Q160,338 172,326 C176,300 178,276 182,252 C186,214 190,180 194,150 Z" fill="${C.hair}" ${stroke()}/>
  <path d="M170,172 C164,220 162,268 164,310" fill="none" stroke="${C.hairS}" stroke-width="2.5" stroke-linecap="round"/>`;

// ---------- 顔 ----------
const face = `
  <path d="M164,180 Q156,170 154,186 Q154,206 168,214 Z" fill="${C.skin}" ${stroke()}/>
  <path d="M316,180 Q324,170 326,186 Q326,206 312,214 Z" fill="${C.skin}" ${stroke()}/>
  <path d="M166,140 C166,214 198,270 240,282 C282,270 314,214 314,140 C314,84 166,84 166,140 Z" fill="${C.skin}" ${stroke()}/>
  <ellipse cx="194" cy="232" rx="13" ry="6" fill="${C.blush}" opacity="0.55"/>
  <ellipse cx="286" cy="232" rx="13" ry="6" fill="${C.blush}" opacity="0.55"/>
  <path d="M194,172 Q206,167 220,167 M260,167 Q274,167 286,172" fill="none" stroke="${C.hairS}" stroke-width="3" stroke-linecap="round"/>
  <path d="M238,224 Q240,227 243,225" fill="none" stroke="${C.line}" stroke-width="2" stroke-linecap="round" opacity="0.7"/>`;

const eye = (cx) => `
  <path d="M${cx - 18},${f(198)} Q${cx},${f(180)} ${cx + 18},${f(196)} L${cx + 15},${f(214)} Q${cx},${f(226)} ${cx - 15},${f(214)} Z" fill="#ffffff"/>
  <ellipse cx="${cx}" cy="206" rx="12.5" ry="17" fill="url(#iris)" stroke="${C.irisD}" stroke-width="1.5"/>
  <ellipse cx="${cx}" cy="207" rx="5.5" ry="8" fill="${C.irisD}"/>
  <circle cx="${cx - 5}" cy="198" r="4.5" fill="#ffffff"/><circle cx="${cx + 5}" cy="214" r="2" fill="#ffffff"/>
  <path d="M${cx - 20},${f(200)} Q${cx - 2},${f(177)} ${cx + 19},${f(194)}" fill="none" stroke="${C.line}" stroke-width="5" stroke-linecap="round"/>
  <path d="M${cx - 19},${f(200)} L${cx - 24},${f(203)}" stroke="${C.line}" stroke-width="3.5" stroke-linecap="round"/>`;
const eyesOpen = `<path d="M0,0" fill="none"/>${eye(208)}${mirror(eye(208))}`;
const eyeClosed = (cx) => `<path d="M${cx - 19},${f(206)} Q${cx},${f(218)} ${cx + 19},${f(206)}" fill="none" stroke="${C.line}" stroke-width="4" stroke-linecap="round"/>
  <path d="M${cx - 17},${f(207)} L${cx - 23},${f(204)}" stroke="${C.line}" stroke-width="3" stroke-linecap="round"/>`;
const eyesClosed = `${eyeClosed(208)}${mirror(eyeClosed(208))}`;
const mouth = `<path d="M230,246 Q240,254 250,246" fill="none" stroke="${C.line}" stroke-width="2.6" stroke-linecap="round"/>`;
const mouthOpen = `<path d="M228,245 Q240,247 252,245 Q250,262 240,262 Q230,262 228,245 Z" fill="#b4524b" ${stroke(2.4)}/>
  <path d="M233,256 Q240,252 247,256 Q244,261 240,261 Q236,261 233,256 Z" fill="#e88d84"/>`;

// ---------- 胴（ブラウスとジャンパースカート）----------
const neck = `<path d="M224,250 L224,306 Q240,314 256,306 L256,250 Z" fill="${C.skin}" ${stroke()}/>
  <path d="M224,272 Q240,286 256,272 L256,262 L224,262 Z" fill="${C.skinS}"/>`;
const torso = `
  <path d="M204,300 Q182,302 176,322 L174,352 Q172,390 182,420 L298,420 Q308,390 306,352 L304,322 Q298,302 276,300 Z" fill="${C.cream}" ${stroke()}/>
  <path d="M182,418 L150,572 Q240,592 330,572 L298,418 Z" fill="${C.teal}" ${stroke()}/>
  <path d="M182,418 Q240,428 298,418 L299,432 Q240,442 181,432 Z" fill="${C.tealS}" ${stroke(2)}/>
  <path d="M206,436 L196,580 M240,442 L240,586 M274,436 L284,580" fill="none" stroke="${C.tealS}" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M172,566 Q240,584 308,566 L330,572 Q240,592 150,572 Z" fill="${C.tealS}" opacity="0.6"/>
  <path d="M204,346 L276,346 L282,420 L198,420 Z" fill="${C.teal}" ${stroke()}/>
  <path d="M206,346 L196,304 L210,302 L218,346 Z M274,346 L284,304 L270,302 L262,346 Z" fill="${C.teal}" ${stroke(2.5)}/>
  <rect x="222" y="372" width="36" height="28" rx="4" fill="${C.tealS}" ${stroke(2)}/>
  <circle cx="209" cy="352" r="3.5" fill="${C.pin}" ${stroke(1.5)}/><circle cx="271" cy="352" r="3.5" fill="${C.pin}" ${stroke(1.5)}/>
  <path d="M240,306 Q216,300 204,306 Q202,324 222,328 Q236,326 240,314 Z" fill="#ffffff" ${stroke(2.5)}/>
  <path d="M240,306 Q264,300 276,306 Q278,324 258,328 Q244,326 240,314 Z" fill="#ffffff" ${stroke(2.5)}/>
  <path d="M240,318 L224,310 L222,330 Z M240,318 L256,310 L258,330 Z" fill="${C.red}" ${stroke(2)}/>
  <path d="M236,318 L232,340 L238,336 Z M244,318 L248,340 L242,336 Z" fill="${C.redS}" ${stroke(1.8)}/>
  <circle cx="240" cy="318" r="5" fill="${C.red}" ${stroke(2)}/>`;

// ---------- 脚 ----------
const leg = (() => {
  return `
  <path d="M194,520 C192,580 196,626 200,656 C197,690 200,730 204,772 L230,772 C234,730 238,690 234,656 C239,626 240,580 238,520 Z" fill="${C.tights}" ${stroke()}/>
  <path d="M230,590 C232,620 230,640 228,652 M228,676 C230,700 228,724 226,744" fill="none" stroke="${C.tightsS}" stroke-width="5" stroke-linecap="round"/>
  <path d="M200,762 Q192,792 200,804 Q216,812 234,804 Q240,792 232,762 Z" fill="${C.shoe}" ${stroke()}/>
  <path d="M200,778 Q216,772 232,778" fill="none" stroke="${C.shoeS}" stroke-width="4" stroke-linecap="round"/>
  <path d="M204,800 Q216,806 230,800" fill="none" stroke="${C.shoeS}" stroke-width="2.5" stroke-linecap="round"/>`;
})();

// ---------- 腕（上腕・前腕・手）。キャラの右腕（画面の左）で描き、左腕は左右反転 ----------
export const ARM = { shoulder: [182, 320], elbow: [174, 416], wrist: [170, 496], hand: [169, 540] };
const upperArm = (() => {
  const c = capsule(ARM.shoulder, 18, ARM.elbow, 15);
  return `<path d="${c.fill}" fill="${C.cream}" ${stroke()}/>
  <path d="M170,330 Q176,350 172,372" fill="none" stroke="${C.creamS}" stroke-width="4" stroke-linecap="round"/>`;
})();
const foreArm = (() => {
  const c = capsule(ARM.elbow, 15, ARM.wrist, 14, { openTop: true });

  return `<path d="${c.fill}" fill="${C.cream}"/><path d="${c.line}" fill="none" ${stroke()}/>
  <path d="M164,430 Q166,456 164,476" fill="none" stroke="${C.creamS}" stroke-width="4" stroke-linecap="round"/>
  <path d="M155.5,480 Q170.5,485 185.5,480 L185,496 Q170,501 155,496 Z" fill="#ffffff" ${stroke(2.5)}/>`;
})();
// 下ろした手（横から見た手、親指は体の側）
const handRelaxed = `<path d="M160,486 C156,508 156,528 162,544 Q170,552 178,544 C182,532 182,516 180,502 L182,490 Z" fill="${C.skin}" ${stroke()}/>
  <path d="M178,508 Q186,514 182,526" fill="none" stroke="${C.line}" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M166,532 Q168,540 172,544" fill="none" stroke="${C.skinS}" stroke-width="2" stroke-linecap="round"/>`;
// 振るときの手（開いた手のひら）。手首から下向きに描く（腕を上げると上向きになる）
const handOpen = (() => {
  const fingers = [[-12, 40, -0.25], [-4, 46, -0.08], [4, 46, 0.08], [12, 40, 0.25]];
  let s = `<path d="M156,486 L184,486 L186,520 Q170,532 154,520 Z" fill="${C.skin}" ${stroke()}/>`;
  for (const [dx, len, a] of fingers) {
    const x0 = 170 + dx * 0.9, y0 = 516, x1 = x0 + Math.sin(a) * (len - 24), y1 = y0 + Math.cos(a) * (len - 24) + 8;
    s += `<path d="${capsule([x0, y0], 4.6, [f(x1), f(y1)], 4.2).fill}" fill="${C.skin}" ${stroke(2.4)}/>`;
  }
  s += `<path d="${capsule([157, 506], 5, [144, 520], 4.4).fill}" fill="${C.skin}" ${stroke(2.4)}/>`;
  s += `<path d="M158,500 L182,500 L184,518 Q170,528 156,518 Z" fill="${C.skin}"/>`;
  s += `<path d="M162,512 Q170,518 178,512" fill="none" stroke="${C.skinS}" stroke-width="2.4" stroke-linecap="round"/>`;
  return s;
})();

export const DEFS = `<defs><linearGradient id="iris" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.irisD}"/><stop offset="0.55" stop-color="${C.iris}"/><stop offset="1" stop-color="#f0b36a"/></linearGradient></defs>`;

// 描く順は配列の順（後ろほど手前）。name は部品の名前、svg は組み上がった姿の座標の絵。
export const PARTS = [
  { name: "後ろ髪", svg: hairBack },
  { name: "左脚", svg: mirror(leg) },
  { name: "右脚", svg: leg },
  { name: "首", svg: neck },
  { name: "胴", svg: torso },
  { name: "左手", svg: mirror(handRelaxed) },
  { name: "左上腕", svg: mirror(upperArm) },
  { name: "左前腕", svg: mirror(foreArm) },
  { name: "右手", svg: handRelaxed },
  { name: "右手（開く）", svg: handOpen },
  { name: "右上腕", svg: upperArm },
  { name: "右前腕", svg: foreArm },
  { name: "顔", svg: face },
  { name: "目", svg: eyesOpen },
  { name: "閉じた目", svg: eyesClosed },
  { name: "口", svg: mouth },
  { name: "開いた口", svg: mouthOpen },
  { name: "右の横髪", svg: sideLock },
  { name: "左の横髪", svg: mirror(sideLock) },
  { name: "前髪", svg: bangs },
];
export const svgOf = (parts) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${DEFS}${parts.map((p) => p.svg).join("")}</svg>`;
