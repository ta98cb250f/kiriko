// PSD（Photoshop）を読む: レイヤーごとの画素・位置・名前・表示・不透明度・グループ。
// 対応: 8 bit の RGB / グレースケール、圧縮は 無圧縮・RLE・ZIP・予測つき ZIP。PSB（大きいドキュメント）も読む。
// 形式: https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/

export async function readPsd(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 0;
  const u16 = () => { const v = dv.getUint16(p); p += 2; return v; };
  const i16 = () => { const v = dv.getInt16(p); p += 2; return v; };
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v; };
  const i32 = () => { const v = dv.getInt32(p); p += 4; return v; };
  const u64 = () => { const hi = dv.getUint32(p), lo = dv.getUint32(p + 4); p += 8; return hi * 2 ** 32 + lo; };
  const str = (n) => { let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(u8[p + i]); p += n; return s; };

  if (str(4) !== "8BPS") throw new Error("PSD ではありません");
  const version = u16();
  if (version !== 1 && version !== 2) throw new Error("PSD の版 " + version + " は読めません");
  const big = version === 2, len = () => (big ? u64() : u32());
  p += 6;
  const nChannels = u16(), height = u32(), width = u32(), depth = u16(), mode = u16();
  if (depth !== 8) throw new Error(`色深度 ${depth} bit の PSD は読めません（8 bit にしてください）`);
  if (mode !== 3 && mode !== 1) throw new Error("RGB かグレースケールの PSD にしてください（今の色モード " + mode + "）");
  void nChannels;
  // 注意: p += u32() と書くと、足す前の p が使われて 4 バイトずれる
  { const n = u32(); p += n; } // カラーモードデータ
  { const n = u32(); p += n; } // 画像リソース
  const lmLen = len(), lmEnd = p + lmLen;
  const recs = [];
  if (lmLen > 0) {
    const liLen = len(), liEnd = p + liLen;
    if (liLen > 0) {
      const count = Math.abs(i16());
      for (let i = 0; i < count; i++) {
        const top = i32(), left = i32(), bottom = i32(), right = i32();
        const nch = u16(), chans = [];
        for (let c = 0; c < nch; c++) chans.push({ id: i16(), length: len() });
        if (str(4) !== "8BIM") throw new Error("レイヤーの記録が壊れています");
        const blend = str(4), opacity = u8[p++], clipping = u8[p++], flags = u8[p++]; p++;
        const exLen = u32(), exEnd = p + exLen;
        const mLen = u32(); let mask = null;
        if (mLen >= 18) {
          const mt = dv.getInt32(p), ml = dv.getInt32(p + 4), mb = dv.getInt32(p + 8), mr = dv.getInt32(p + 12);
          mask = { top: mt, left: ml, bottom: mb, right: mr, def: u8[p + 16], flags: u8[p + 17] };
        }
        p += mLen;
        { const n = u32(); p += n; } // ブレンド範囲
        const nl = u8[p]; let name = new TextDecoder("latin1").decode(u8.subarray(p + 1, p + 1 + nl));
        p += (((nl + 1 + 3) >> 2) << 2);
        let section = 0;
        while (p + 12 <= exEnd) {
          const sig = str(4);
          if (sig !== "8BIM" && sig !== "8B64") break;
          const key = str(4);
          const bigKeys = ["LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD"];
          const L = big && bigKeys.includes(key) ? u64() : u32();
          const d0 = p;
          if (key === "luni") { const n = dv.getUint32(p); let s = ""; for (let k = 0; k < n; k++) s += String.fromCharCode(dv.getUint16(p + 4 + k * 2)); name = s.replace(/\0+$/, ""); }
          if (key === "lsct" || key === "lsdk") section = dv.getUint32(p);
          p = d0 + L;
          if (p % 2 && p < exEnd && u8[p] === 0) p++; // 偶数にそろえる書き手がある
        }
        p = exEnd;
        recs.push({ top, left, bottom, right, chans, blend, opacity, clipping, hidden: !!(flags & 2), name, section, mask });
      }
      // 画素
      for (const r of recs) {
        const w = r.right - r.left, h = r.bottom - r.top;
        const data = {};
        for (const c of r.chans) {
          const start = p, end = p + c.length;
          const comp = u16();
          const cw = c.id < -1 && r.mask ? r.mask.right - r.mask.left : w, ch = c.id < -1 && r.mask ? r.mask.bottom - r.mask.top : h;
          if (c.id >= -1 && w > 0 && h > 0) data[c.id] = await decodeChannel(u8, dv, p, end, comp, w, h, big);
          else if (c.id === -2 && cw > 0 && ch > 0) { r.maskData = await decodeChannel(u8, dv, p, end, comp, cw, ch, big); }
          p = start + c.length;
        }
        r.data = data;
      }
    }
    p = liEnd;
  }
  p = lmEnd;

  // 上から順にたどってグループを読む（ファイルの中は下から上。フォルダの記録が上端、区切り（section 3）が下端）
  const stack = [], layers = [];
  for (let i = recs.length - 1; i >= 0; i--) {
    const r = recs[i];
    if (r.section === 1 || r.section === 2) { stack.push({ name: r.name, hidden: r.hidden || (stack.length && stack[stack.length - 1].hiddenAll), opacity: r.opacity / 255 * (stack.length ? stack[stack.length - 1].opAll : 1) }); const g = stack[stack.length - 1]; g.hiddenAll = g.hidden; g.opAll = g.opacity; continue; }
    if (r.section === 3) { stack.pop(); continue; }
    const w = r.right - r.left, h = r.bottom - r.top;
    if (w <= 0 || h <= 0) continue;
    const g = stack[stack.length - 1];
    const rgba = new Uint8ClampedArray(w * h * 4);
    const R = r.data[0], G = mode === 3 ? r.data[1] : r.data[0], B = mode === 3 ? r.data[2] : r.data[0], A = r.data[-1];
    for (let k = 0, j = 0; k < w * h; k++, j += 4) {
      rgba[j] = R ? R[k] : 0; rgba[j + 1] = G ? G[k] : 0; rgba[j + 2] = B ? B[k] : 0;
      let a = A ? A[k] : 255;
      // レイヤーマスク（白で見える）を掛ける
      if (r.maskData && r.mask && !(r.mask.flags & 2)) {
        const x = (k % w) + r.left, y = ((k / w) | 0) + r.top, mw = r.mask.right - r.mask.left;
        const mx = x - r.mask.left, my = y - r.mask.top;
        const mv = mx >= 0 && my >= 0 && mx < mw && y < r.mask.bottom ? r.maskData[my * mw + mx] : r.mask.def;
        a = Math.round((a * mv) / 255);
      }
      rgba[j + 3] = a;
    }
    layers.unshift({
      name: r.name, groups: stack.map((x) => x.name), left: r.left, top: r.top, width: w, height: h, rgba,
      visible: !r.hidden && !(g && g.hiddenAll), opacity: (r.opacity / 255) * (g ? g.opAll : 1), blend: r.blend, clipping: !!r.clipping,
    });
  }
  return { width, height, layers }; // layers は下（奥）から上（手前）の順
}

// 1つのチャンネルを w*h のバイト列にする
async function decodeChannel(u8, dv, p, end, comp, w, h, big) {
  const n = w * h;
  if (comp === 0) return u8.slice(p, p + n);
  if (comp === 1) {
    const out = new Uint8Array(n);
    const counts = [];
    for (let y = 0; y < h; y++) { counts.push(big ? dv.getUint32(p) : dv.getUint16(p)); p += big ? 4 : 2; }
    let o = 0;
    for (let y = 0; y < h; y++) {
      const rowEnd = p + counts[y], rowStart = o;
      while (p < rowEnd && o < rowStart + w) {
        const c = (u8[p++] << 24) >> 24;
        if (c >= 0) { for (let k = 0; k <= c; k++) out[o++] = u8[p++]; }
        else if (c !== -128) { const v = u8[p++]; for (let k = 0; k < 1 - c; k++) out[o++] = v; }
      }
      p = rowEnd; o = rowStart + w;
    }
    return out;
  }
  if (comp === 2 || comp === 3) {
    const s = new Blob([u8.subarray(p, end)]).stream().pipeThrough(new DecompressionStream("deflate"));
    const out = new Uint8Array(await new Response(s).arrayBuffer()).slice(0, n);
    if (comp === 3) for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) out[y * w + x] = (out[y * w + x] + out[y * w + x - 1]) & 255;
    return out;
  }
  throw new Error("PSD の圧縮方式 " + comp + " は読めません");
}
