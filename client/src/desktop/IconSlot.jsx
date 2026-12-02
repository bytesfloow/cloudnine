import React, { useLayoutEffect, useRef } from 'react';

/* ============================================================================
   桌面磁贴的「图标槽」
   ----------------------------------------------------------------------------
   桌面上的图标来自三套画法：FinderIcons 的 48 视框文件图标、插件自带的
   icon.svg（64 视框应用方块）、系统项（同样是 48 视框，但另走一套）。
   它们的**外框**都是正方形，画在视框里的位置却不一样：
     文件夹  可见底边在 40/48
     文档    44/48
     插件    62/64
   于是同一个 52px 的 <svg>/<img> 放在一起，可见底边能差 9px；加上内联 SVG
   默认按基线排、<img> 是块级，标签首行的 y 还会再差 4px。

   这里的做法不是挨个缩某一类，而是给所有磁贴一个固定尺寸的槽：
     1. 槽宽高 = 当前档位的图标尺寸（64 / 52 / 32），所有类型共用；
     2. 图标在槽内水平居中、**底边对齐槽底**；
     3. 内联 SVG 的底部透明留白在运行时裁掉（只改 viewBox 的高度，不改缩放），
        裁剪量来自图形实际包围盒（含描边），与具体是哪一类图标无关；
        外链 <img>（插件图标）用 canvas 扫出可见底边，再用 object-fit 裁掉底部留白。
   裁完之后「图标盒底边」和「画出来的底边」都在同一条线上；标签区固定在槽
   下方，槽高 + 固定行高，不再参与磁贴的高度计算。

   测量结果按 iconKey / src 缓存：同一类图标只量一次，切档位只重算像素高度。
   ========================================================================== */

// iconKey -> 可见底边（视框单位）。只缓存测量结果，不缓存尺寸。
const BOTTOM_CACHE = new Map();
// 插件图标是 <img>（icon.svg / .png）：量不到 DOM 包围盒，用 canvas 扫透明像素，
// 得到「可见底边 / 图高」。按 src 缓存，同一图标只扫一次。
const IMG_BOTTOM_CACHE = new Map();

function viewBoxOf(svg) {
  const raw = svg.getAttribute('viewBox') || svg.dataset.baseViewBox;
  if (!raw) return null;
  const [x, y, w, h] = raw.trim().split(/[\s,]+/).map(Number);
  if (!(w > 0 && h > 0)) return null;
  return { x, y, w, h };
}

// 图形实际画到哪儿：逐个可绘制元素取包围盒（不含描边），再加上描边向外
// 扩出的半个线宽。getBBox() 不含描边，直接用它会把 1px 的边框裁掉。
function measureDrawnBottom(svg, vb) {
  const sr = svg.getBoundingClientRect();
  if (!sr.width) return vb.y + vb.h;
  const scale = sr.width / vb.w;             // CSS px / 视框单位
  let bottom = vb.y;
  const nodes = svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,image,text,use');
  for (const node of nodes) {
    if (node.closest('defs')) continue;      // 渐变 / 裁剪定义不是可见图形
    const r = node.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    let b = (r.bottom - sr.top) / scale + vb.y;
    const cs = getComputedStyle(node);
    const sw = parseFloat(cs.strokeWidth);
    if (sw > 0 && cs.stroke && cs.stroke !== 'none') b += sw / 2;
    if (b > bottom) bottom = b;
  }
  return bottom;
}

function fitSvg(svg, iconKey, size) {
  const base = svg.dataset.baseViewBox || svg.getAttribute('viewBox');
  if (!base) return;
  if (!svg.dataset.baseViewBox) svg.dataset.baseViewBox = base;
  const vb = viewBoxOf(svg);
  if (!vb) return;

  // 同一节点被复用成另一种图标时，先还原成原始视框再量（否则会照裁过的
  // 视框二次裁剪）。图标换了类型但尺寸没变时 React 不会重写 viewBox 属性。
  if (svg.getAttribute('viewBox') !== base || svg.getAttribute('height') !== String(size)) {
    svg.setAttribute('viewBox', base);
    svg.setAttribute('height', String(size));
  }

  const cacheKey = `${iconKey}:${vb.x},${vb.y},${vb.w},${vb.h}`;
  let bottom = BOTTOM_CACHE.get(cacheKey);
  if (bottom == null) {
    bottom = measureDrawnBottom(svg, vb);
    BOTTOM_CACHE.set(cacheKey, bottom);
  }

  const drawnH = bottom - vb.y;
  if (!(drawnH > 0) || drawnH >= vb.h - 0.01) return; // 没留白可裁，保持原样

  // 只裁掉底部透明留白：视框宽度不变（水平位置/缩放不变），高度收到绘制底边，
  // 元素高度按同一比例收短，画出来的内容仍是 1:1。
  const hPx = (drawnH / vb.w) * size;
  svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${+drawnH.toFixed(3)}`);
  svg.setAttribute('height', `${+hPx.toFixed(2)}`);
}

function imageBottomRatio(src) {
  if (!src) return Promise.resolve(null);
  if (!IMG_BOTTOM_CACHE.has(src)) {
    IMG_BOTTOM_CACHE.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const N = 256;
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = N;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.clearRect(0, 0, N, N);
          ctx.drawImage(img, 0, 0, N, N);
          const d = ctx.getImageData(0, 0, N, N).data;
          let bottom = 0;
          for (let y = N - 1; y >= 0 && !bottom; y--) {
            for (let x = 0; x < N; x++) {
              if (d[(y * N + x) * 4 + 3] > 8) { bottom = y + 1; break; }
            }
          }
          resolve(bottom ? bottom / N : null);
        } catch {
          resolve(null);      // 跨域图片无法读像素：保持底对齐的盒子，不猜
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    }));
  }
  return IMG_BOTTOM_CACHE.get(src);
}

export default function IconSlot({ iconKey, size, hasShadow = true, children, badge }) {
  const ref = useRef(null);

  // 布局副作用：提交后就能读到真实几何，首帧即对齐，不会出现「先低一寸再跳上来」。
  useLayoutEffect(() => {
    const svg = ref.current?.querySelector('svg');
    if (svg) { fitSvg(svg, iconKey, size); return; }

    // 外链图标：底部透明条带会让可见底边比盒子底边高。按可见底边比例把图盒
    // 高度收到 size*ratio，再用 object-fit: cover + 顶端对齐「裁掉」底部透明条，
    // 画出来的底边和 img 盒底边一起落在槽底（宽度不变，不缩水）。
    const img = ref.current?.querySelector('img');
    if (!img) return;
    // 新图标可能没有底部留白：先把上一个图标的内联样式清掉，再按新比例裁。
    img.style.width = `${size}px`;
    img.style.height = `${size}px`;
    img.style.objectFit = '';
    img.style.objectPosition = '';
    let alive = true;
    imageBottomRatio(img.getAttribute('src') || img.src).then((ratio) => {
      if (!alive) return;
      if (!ratio || ratio >= 0.999) return;
      img.style.height = `${+(size * ratio).toFixed(2)}px`;
      img.style.objectFit = 'cover';
      img.style.objectPosition = 'center top';
    });
    return () => { alive = false; };
  }, [iconKey, size]);

  return (
    <span className="di-icon-wrap">
      <span className={`di-icon-art${hasShadow ? '' : ' no-shadow'}`} ref={ref}>{children}</span>
      {badge != null && <span className="desktop-badge">{badge}</span>}
    </span>
  );
}
