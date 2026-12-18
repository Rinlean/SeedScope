// Original workshop pixel art. All coordinates are native sprite pixels.
(() => {
  const ink = "#261a1c";
  const palette = {
    X: ink, b: "#7f462c", h: "#c47834", g: "#efaf4a", y: "#ffe399",
    w: "#fff6ce", l: "#c68b53", r: "#90432b", d: "#543129", a: "#96e3cf",
    t: "#53b8bc", p: "#327a81", f: "#215054", o: "#ff8c20",
  };

  function surface(id, width, height) {
    const canvas = id ? document.getElementById(id) : document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.style.imageRendering = "pixelated";
    const ctx = canvas.getContext("2d");
    function box(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(Math.floor(x), Math.floor(y), w, h);
    }
    function sprite(x, y, rows) {
      rows.forEach((row, j) => [...row].forEach((key, i) => {
        if (palette[key]) box(x + i, y + j, 1, 1, palette[key]);
      }));
    }
    return { box, sprite, canvas };
  }

  function brand() {
    const { sprite } = surface("spyglass", 24, 24);
    sprite(0, 0, [
      "               XXXXX",
      "             XXyyyygX",
      "            XygghhhggX",
      "           XyhbbXXXXXgX",
      "          XyhbbXawwatXX",
      "        XXXgbbXawaattpX",
      "       XygXgbbXaattttpX",
      "      XyhhgXbbXtttftfpX",
      "     XXgbbhgXbXtfpffffX",
      "    XlrXbbbhgXbXffappX",
      "   XlrrrXbbbhgXbXXXXX",
      "  XXrrdrdXbbbhXbbbXX",
      " XygXdrdddXbbX XXX",
      " XghgXddddXXX",
      " XXbhgXddX",
      "XghXbhgXX",
      "XyghXbX",
      " XghbX",
      "  XbX",
      "   X",
    ]);
    // At tab size only the lens and brass rim remain.
    const { sprite: lens, canvas } = surface(null, 16, 16);
    lens(0, 0, [
      "     XXXXXX", "   XXyyyyggXX", "  XygghhhhhbgX",
      " XygXXXXXXXXhbX", " XgXawwawattXbX", "XygXwwaaatttXbhX",
      "XygXwaaattttXbhX", "XghXaaattfttXbhX", "XghXatfttftfXbhX",
      "XghXtffftpffXbhX", "XgbXffftpaffXbhX", " XgXfffappffXbX",
      " XgbXXXXXXXXbhX", "  XghhhhhhhbgX", "   XXghhhhgXX", "     XXXXXX",
    ]);
    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.href = canvas.toDataURL();
    document.head.append(icon);

    const glyphs = {
      S: [31, 48, 48, 30, 3, 3, 62], e: [0, 0, 30, 51, 63, 48, 31],
      d: [3, 3, 31, 51, 51, 51, 31], c: [0, 0, 31, 48, 48, 48, 31],
      o: [0, 0, 30, 51, 51, 51, 30], p: [0, 0, 62, 51, 51, 51, 62, 48, 48],
    };
    const { box } = surface("wordmark", 65, 13);
    for (const depth of [2, 1, 0]) {
      [..."SeedScope"].forEach((letter, n) => {
        glyphs[letter].forEach((bits, j) => {
          for (let i = 0; i < 6; i++) {
            if (!(bits & (32 >> i))) continue;
            const color = n < 4 ? "#fff0bf" : "#ffbc53";
            box(1 + n * 7 + i + Number(n >= 4), 1 + j + depth, 1, 1,
              depth === 2 ? ink : depth ? "#894222" : color);
          }
        });
      });
    }
  }

  function landscape(about, dark) {
    const height = about ? 120 : 60;
    const { box, sprite } = surface(about ? "workshop-scene" : "panorama", 360, height);
    let state = 2120;
    const random = (n) => {
      state = state * 16807 % 2147483647;
      return Math.floor(state * n / 2147483647);
    };
    const wood = dark ? "#542d23" : "#9a5833";
    const edge = dark ? "#955139" : "#da9353";
    const sky = dark
      ? ["#19243e", "#203455", "#324867", "#526184", "#a27c86"]
      : ["#619fac", "#74b2bc", "#94c8c7", "#c6dbbf", "#ffdf9c"];
    sky.forEach((color, i) => box(0, i * 7, 360, 7, color));
    for (let i = 0; i < 72; i++) {
      const x = random(360), y = random(24);
      if (dark) {
        box(x, y, 1, 1, i % 4 ? "#8ea6bb" : "#ffe6b6");
        if (i % 14 === 0) {
          box(x - 1, y, 3, 1, "#cfe0f0");
          box(x, y - 1, 1, 3, "#fff7d5");
        }
      } else {
        box(x, y, 4 + random(17), 1 + random(2), "#fff4c942");
      }
    }
    for (let j = -6; j <= 6; j++) {
      const span = Math.floor(Math.sqrt(41 - j * j));
      box(199 - span, 11 + j, span * 2 + 1, 1, dark ? "#fff3ca" : "#ffefaa");
      if (dark) box(203 - span, 9 + j, span * 2 + 1, 1, "#203455");
    }
    // Snow-capped ridges, followed by closer pine-covered foothills.
    for (const [x, y, shade] of [[60, 9, 0], [238, 6, 0], [163, 12, 0], [105, 3, 1], [272, 11, 1], [137, 14, 1]]) {
      const rock = dark ? ["#535575", "#393e5d", "#28324e"] : ["#9fa9a0", "#65858b", "#406671"];
      for (let d = 0; d < 36 - y; d++) {
        const w = Math.floor(d * 1.45) + random(3);
        const ridge = Math.floor(d * .45) + random(4);
        box(x - w, y + d, w * 2, 1, rock[shade]);
        box(x - w, y + d, w + ridge, 1, rock[shade + 1]);
        if (d < 6) box(x - w + random(4), y + d, Math.max(1, w - d + random(5)), 1, dark ? "#8294ad" : "#f7eed4");
      }
    }
    const water = dark ? "#345275" : "#539da0";
    box(0, 35, 360, height - 35, water);
    for (let j = 35; j < 88; j++) {
      for (let i = 0; i < 9; i++) box(random(360), j, 2 + random(11), 1, "#b5eed933");
      box(184 + random(23), j, 2 + random(16), 1, "#ffecae8a");
    }
    const forest = dark ? ["#212e46", "#142639", "#0d1b26"] : ["#356660", "#24504b", "#163933"];
    forest.forEach((color, level) => {
      for (let x = 0; x < 360; x++) {
        const bank = Math.floor(36 + level * 10 + Math.sin(x / 22) * 3);
        if (Math.abs(x - 190) < 47 * level + 14 * Math.sin(x / 19)) continue;
        box(x, bank - 4, 1, 5, color);
        if (x % (level * 2 + 3)) continue;
        const h = 5 + random(6 + level * 8);
        for (let j = 0; j < h; j++) {
          const r = Math.floor(j * .22 + (j % 5) * .28);
          box(x - r, bank - h + j, r * 2 + 1, 1, color);
        }
      }
    });
    for (const x of [0, 68, 290, 352]) {
      box(x, 0, 8, height, ink);
      box(x + 1, 0, 5, height, wood);
      box(x + 5, 0, 1, height, edge);
    }
    const desk = about ? 68 : 52;
    for (let y = desk; y < height; y += 10) {
      box(0, y, 360, 10, ink);
      box(0, y, 360, 9, wood);
      box(0, y, 360, 1, edge);
      for (let i = 0; i < 40; i++) box(random(360), y + 1 + random(8), 2 + random(25), 1, "#29170f36");
    }
    const base = desk + 2;
    ["#923f2b", "#2f6557", "#8b4c29", "#385163"].forEach((cover, i) => {
      const x = 12 + random(9), y = base - i * 9 - 9, w = 46 - i * 3;
      box(x, y, w, 10, ink);
      box(x + 1, y + 1, w - 2, 8, cover);
      box(x + 3, y + 1, 2, 8, "#ce8d3e");
      box(x + 8, y + 2, w - 9, 5, "#d6aa70");
      box(x + 9, y + 3, w - 10, 1, "#ffe7aa");
      box(x + 13, y + 5, w - 18, 1, "#ae773f");
      if (i === 2) box(x + 20, y + 4, 3, 10, "#c04d29");
    });
    for (let r = 44; r > 0; r -= 2) {
      for (let j = -r; j <= r; j++) {
        const span = Math.floor(Math.sqrt(r * r - j * j));
        box(323 - span, base - 17 + j, span * 2, 1, dark ? "#ff9c251a" : "#ffae2809");
      }
    }
    sprite(312, base - 41, [
      "        XXXXXXX", "       XgyyyyhgX", "      XgbXXXXXhgX",
      "      XhX     XhX", "      XhX     XhX", "      XhX     XhX",
      "      XhXXXXXXXhX", "      XXhygyghXX", "       XhbbbhX",
      "      XhyyyyyghX", "     XhgggggggbhX", "    XhbbbbbbbbbbhX",
      "  XXgyyyyyyyyyyyyggXX", " XghhhhhhhhhhhhhhhhhhX",
      "XbbbbbbbbbbbbbbbbbbbbX", "XXXXXXXXXXXXXXXXXXXXXX",
    ]);
    box(314, base - 25, 18, 22, ink);
    box(316, base - 25, 14, 20, "#e85a17");
    box(317, base - 24, 12, 18, "#ffae2e");
    box(319, base - 22, 8, 14, "#ffe060");
    box(321, base - 20, 4, 11, "#fffac4");
    for (const x of [315, 330]) box(x, base - 25, 1, 20, "#a05228");
    box(311, base - 5, 24, 6, ink);
    box(312, base - 4, 22, 2, "#e88d34");
    box(313, base - 2, 20, 1, "#963e21");
    if (!about) return;
    // Folded field map, with contours, river, and a surveyed route.
    for (let j = 0; j < 34; j++) {
      const left = 89 - Math.floor(j / 2);
      box(left, 76 + j, 168 + j, 1, "#452617");
      box(left, 74 + j, 168 + j, 1, dark ? "#ce985f" : "#f5d599");
      for (let x = left + 6; x < 254 + j / 2; x++) {
        const contour = Math.sin(x / 11) + Math.cos(j / 4) + Math.sin(x / 4 + j / 9);
        if (contour > .7) box(x, 74 + j, 1, 1, contour > 1 ? "#7f9358" : "#66754c");
        if (x % 13 === 0 || j % 8 === 1) box(x, 74 + j, 1, 1, "#5d442032");
      }
      box(156 + 14 * Math.sin(j / 5), 74 + j, 5, 1, "#428786");
    }
    for (let i = 0; i < 22; i++) box(113 + 4 * i, 87 + 4 * Math.sin(i / 2), 2, 1, "#8e3522");
    for (let i = 0; i < 7; i++) {
      box(199 + i, 80 + i, 2, 1, "#aa321d");
      box(199 + i, 86 - i, 2, 1, "#aa321d");
    }
    for (const [radius, color] of [[13, ink], [12, "#d68c38"], [10, "#ffda8e"], [9, "#432921"]]) {
      for (let j = -radius; j <= radius; j++) {
        const w = Math.floor(Math.sqrt(radius * radius - j * j));
        box(259 - w, 96 + j, w * 2 + 1, 1, color);
      }
    }
    for (let j = -8; j <= 8; j++) {
      const w = 3 - Math.floor(Math.abs(j) / 3);
      box(259 - w - j / 3, 96 + j, w * 2, 1, j > 0 ? "#ffebba" : "#df5739");
    }
    box(32, 84, 18, 14, ink);
    box(35, 80, 12, 6, ink);
    box(36, 81, 10, 2, "#dd9148");
    box(34, 87, 4, 7, "#344254");
    for (let j = 0; j < 38; j++) {
      const w = Math.max(0, Math.floor(7 - Math.abs(j - 19) / 2));
      box(78 - j - w, 44 + j, w * 2 + 1, 1, "#f8e7bd");
      box(78 - j, 44 + j, 1, 1, "#9d714f");
    }
  }

  function paint() {
    const dark = document.documentElement.dataset.theme === "dark";
    landscape(false, dark);
    landscape(true, dark);
  }
  function init() {
    brand();
    paint();
    new MutationObserver(paint).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
