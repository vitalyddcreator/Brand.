import { layouts, scene } from "./layout.mjs";
import {
  directions,
  validate,
  contrast,
  fresh,
  mark,
  content,
  briefs,
  fromBrief,
} from "./design.mjs";
const $ = (id) => document.getElementById(id),
  msg = (s) => {
    $("status").textContent = s;
  };
const fonts = await fetch("/glyphs.json").then((r) => r.json());
while (document.readyState === "loading")
  await new Promise((r) => setTimeout(r, 10));
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
const scope =
  "brand.studio.1." + (tg?.initDataUnsafe?.user?.id || "device") + ".";
function read(key, def) {
  try {
    return JSON.parse(localStorage.getItem(scope + key)) ?? def;
  } catch {
    return def;
  }
}
function write(key, val) {
  try {
    localStorage.setItem(scope + key, JSON.stringify(val));
  } catch {
    throw Error(
      "На устройстве мало места. Скачайте резервную копию проекта в комплекте.",
    );
  }
}
function favorite() {
  const groups = Object.values(read("votes", {})).filter((v) =>
      Object.hasOwn(directions, v),
    ),
    counts = {};
  for (const v of groups) counts[v] = (counts[v] || 0) + 1;
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[1] >= 2 && sorted[0][1] > (sorted[1]?.[1] || 0)
    ? sorted[0][0]
    : "grotesk";
}
function initial() {
  try {
    return validate(read("draft", null));
  } catch {
    return fresh(favorite());
  }
}
let p = initial(),
  pane = "brand",
  idx = 0,
  history = [];
const dataURI = (s) =>
  "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s);
function image(src) {
  return new Promise((yes, no) => {
    const i = new Image();
    i.onload = () => yes(i);
    i.onerror = () => no(Error("Не удалось открыть изображение."));
    i.src = src;
  });
}
function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
function fit(ctx, img, x, y, w, h) {
  const k = Math.min(w / img.width, h / img.height);
  ctx.drawImage(
    img,
    x + (w - img.width * k) / 2,
    y + (h - img.height * k) / 2,
    img.width * k,
    img.height * k,
  );
}
function touch() {
  if (!history.length || JSON.stringify(history.at(-1)) !== JSON.stringify(p))
    history.push(structuredClone(p));
  if (history.length > 18) history.shift();
}
function keep() {
  try {
    write("draft", p);
  } catch (e) {
    msg(e.message);
  }
}
function hydrate() {
  $("goal").value = p.briefing.goal;
  [...$("questions").children].forEach((l, i) => {
    l.firstChild.textContent = briefs[p.briefing.goal][i + 1];
    l.lastChild.value = p.briefing.answers[i];
  });
  for (const [el, v] of [
    ["name", p.name],
    ["brief", p.brief],
  ])
    $(el).value = v;
  $("slide").replaceChildren(
    ...p.slides.map(
      (s, i) =>
        new Option(i + 1 + ". " + (content(p, i).title || "Слайд"), String(i)),
    ),
  );
  $("slide").value = idx;
  $("layout").value = p.slides[idx].layout || "";
  $("heading").value = p.slides[idx].title;
  $("body").value = p.slides[idx].body;
  $("heading").placeholder = !idx ? p.name : "Заголовок";
  $("body").placeholder = !idx ? p.brief : "Одна мысль и подтверждение";
  [...$("colors").querySelectorAll("input")].forEach(
    (e, i) => (e.value = p.colors[i]),
  );
}
function lines(ctx, text, width) {
  const result = [];
  for (const para of String(text).split("\n")) {
    let l = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      const a = l ? l + " " + word : word;
      if (l && ctx.measureText(a).width > width) {
        result.push(l);
        l = word;
      } else l = a;
    }
    result.push(l);
  }
  return result;
}
function drawText(c, text, x, y, w, h, size, color, family, bold) {
  c.fillStyle = color;
  c.textBaseline = "top";
  for (let pt = size; pt >= 10; pt--) {
    c.font = (bold ? "700 " : "400 ") + pt + "px " + family;
    const ls = lines(c, text, w),
      step = pt * 1.2;
    if (ls.length * step <= h && ls.every((l) => c.measureText(l).width <= w)) {
      ls.forEach((l, i) => c.fillText(l, x, y + i * step));
      return;
    }
  }
  throw Error("Сократите текст слайда или длинное слово.");
}
async function logoSrc() {
  return p.image || dataURI(mark(p, fonts));
}
async function pageCanvas(i, board = false) {
  const c = canvas(1280, 720),
    g = c.getContext("2d"),
    [bg, fg, accent] = p.colors;
  g.fillStyle = bg;
  g.fillRect(0, 0, 1280, 720);
  const spec = scene(p, i),
    logo = await image(
      !board && !p.image ? dataURI(mark(p, fonts, spec.fg)) : await logoSrc(),
    );
  if (board) {
    fit(g, logo, 100, 90, 1080, 310);
    g.fillStyle = fg;
    g.font = "19px Arial";
    g.fillText(directions[p.style].font, 70, 505);
    p.colors.forEach((col, j) => {
      g.fillStyle = col;
      g.fillRect(70 + j * 387, 565, 365, 52);
      g.strokeStyle = fg;
      g.lineWidth = 1;
      g.strokeRect(70 + j * 387, 565, 365, 52);
      g.fillStyle = fg;
      g.fillText(col.toUpperCase(), 70 + j * 387, 648);
    });
    return c;
  }
  const item = content(p, i);
  g.fillStyle = spec.bg;
  g.fillRect(0, 0, 1280, 720);
  fit(g, logo, ...spec.logo);
  g.fillStyle = spec.accent;
  g.fillRect(...spec.rule);
  if (spec.rule2) g.fillRect(...spec.rule2);
  const family =
    p.style === "editorial"
      ? "Georgia,serif"
      : p.style === "mono"
        ? "monospace"
        : "Arial,sans-serif";
  for (const [box, text, face, bold] of [
    [spec.title, item.title, family, p.style !== "editorial"],
    [spec.body, item.body, "Arial,sans-serif", false],
  ]) {
    drawText(
      g,
      text,
      box.x,
      box.y,
      box.w,
      box.h,
      box.size,
      spec.fg,
      face,
      bold,
    );
  }
  g.textBaseline = "top";
  g.fillStyle = spec.fg;
  g.font = "18px Arial";
  g.fillText(
    String(i + 1).padStart(2, "0") +
      " / " +
      String(p.slides.length).padStart(2, "0"),
    ...spec.folio,
  );
  return c;
}
let renderId = 0;
async function render() {
  const id = ++renderId;
  const box = $("art");
  box.style.background = p.colors[0];
  for (const b of $("styles").children)
    b.setAttribute("aria-pressed", b.dataset.key === p.style);
  $("undo").disabled = !history.length;
  $("remove").hidden = !p.image;
  $("editor").hidden = pane !== "deck";
  $("briefing").hidden = pane !== "deck";
  $("brandTab").setAttribute("aria-pressed", pane === "brand");
  $("deckTab").setAttribute("aria-pressed", pane === "deck");
  $("download").textContent =
    pane === "brand" ? "Скачать бренд-комплект" : "Скачать PPTX и PDF";
  try {
    let src;
    if (pane === "brand") {
      const c = canvas(1000, 563),
        g = c.getContext("2d");
      fit(g, await image(await logoSrc()), 80, 68, 840, 427);
      src = c.toDataURL("image/png");
    } else src = (await pageCanvas(idx)).toDataURL("image/png");
    if (id !== renderId) return;
    const im = document.createElement("img");
    im.alt = pane === "brand" ? "Логотип " + p.name : "Слайд " + (idx + 1);
    im.src = src;
    box.replaceChildren(im);
    if (contrast(p.colors[0], p.colors[1]) < 3)
      msg("Текст слабо виден на фоне. Увеличьте контраст палитры.");
  } catch (e) {
    if (id === renderId) {
      box.replaceChildren();
      msg(e.message);
    }
  }
}
function refresh() {
  idx = Math.min(idx, p.slides.length - 1);
  hydrate();
  render();
  keep();
}
function bindText(id, set) {
  const el = $(id);
  el.onfocus = touch;
  el.oninput = () => {
    set(el.value);
    render();
    keep();
  };
  el.onblur = hydrate;
}
bindText("name", (v) => (p.name = v));
bindText("brief", (v) => (p.brief = v));
bindText("heading", (v) => (p.slides[idx].title = v));
bindText("body", (v) => (p.slides[idx].body = v));
for (const [key, s] of Object.entries(directions)) {
  const b = document.createElement("button");
  b.textContent = s.label;
  b.dataset.key = key;
  b.onclick = () => {
    touch();
    p.style = key;
    p.colors = [...s.colors];
    refresh();
  };
  $("styles").append(b);
}
["Фон", "Текст", "Акцент"].forEach((n, i) => {
  const l = document.createElement("label"),
    e = document.createElement("input");
  l.textContent = n;
  e.type = "color";
  e.setAttribute("aria-label", n);
  e.onfocus = touch;
  e.oninput = () => {
    p.colors[i] = e.value;
    render();
    keep();
  };
  l.append(e);
  $("colors").append(l);
});
$("brandTab").onclick = () => {
  pane = "brand";
  refresh();
};
$("deckTab").onclick = () => {
  pane = "deck";
  refresh();
};
$("slide").onchange = () => {
  idx = Number($("slide").value);
  refresh();
};
$("add").onclick = () => {
  if (p.slides.length === 16) return msg("До 16 слайдов в проекте.");
  touch();
  p.slides.push({ title: "", body: "" });
  idx = p.slides.length - 1;
  refresh();
  $("heading").focus();
};
$("drop").onclick = () => {
  if (p.slides.length < 2) return msg("В проекте нужен хотя бы один слайд.");
  touch();
  p.slides.splice(idx, 1);
  refresh();
};
$("undo").onclick = () => {
  if (history.length) {
    p = history.pop();
    refresh();
    msg("Предыдущая версия восстановлена.");
  }
};
async function importPicture(f) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
    f.size > 5e6
  )
    throw Error("Выберите PNG, JPEG или WebP до 5 МБ.");
  const u = URL.createObjectURL(f);
  try {
    const im = await image(u);
    if (im.width * im.height > 18000000)
      throw Error("Изображение больше 18 мегапикселей.");
    const sc = Math.min(1, 1000 / Math.max(im.width, im.height));
    const c = canvas(
      Math.max(1, Math.round(im.width * sc)),
      Math.max(1, Math.round(im.height * sc)),
    );
    fit(c.getContext("2d"), im, 0, 0, c.width, c.height);
    const png = c.toDataURL("image/png");
    if (png.length >= 2200000)
      throw Error("Для проекта нужен логотип меньшего размера.");
    touch();
    p.image = png;
    refresh();
  } finally {
    URL.revokeObjectURL(u);
  }
}
$("upload").onchange = async (e) => {
  if (e.target.files.length)
    try {
      await importPicture(e.target.files[0]);
    } catch (x) {
      msg(x.message);
    }
  e.target.value = "";
};
$("remove").onclick = () => {
  touch();
  p.image = null;
  refresh();
};
function confirmProject() {
  if (!p.name.trim()) throw Error("Введите название бренда.");
  validate(p);
  const all = read("projects", {});
  all[p.id] = p;
  write("projects", all);
  const votes = read("votes", {});
  votes[p.id] = p.style;
  write("votes", votes);
  msg("Проект сохранён на этом устройстве.");
}
$("save").onclick = () => {
  try {
    confirmProject();
  } catch (e) {
    msg(e.message);
  }
};
$("library").onclick = () => {
  const all = Object.values(read("projects", {}));
  $("list").replaceChildren();
  if (!all.length)
    $("list").textContent = "Здесь появятся сохранённые проекты.";
  for (const v of all) {
    const b = document.createElement("button");
    b.textContent = v.name;
    b.onclick = () => {
      touch();
      p = validate(v);
      idx = 0;
      refresh();
      $("projects").close();
    };
    $("list").append(b);
  }
  $("projects").showModal();
};
$("new").onclick = () => {
  touch();
  p = fresh(favorite());
  idx = 0;
  refresh();
  $("projects").close();
};
$("close").onclick = () => $("projects").close();
$("forget").onclick = () => {
  write("votes", {});
  $("projects").close();
  msg("Личные предпочтения сброшены.");
};
$("import").onchange = async (e) => {
  try {
    const f = e.target.files[0];
    if (!f || f.size > 2400000) throw Error("Проверьте размер файла проекта.");
    const next = validate(JSON.parse(await f.text()));
    touch();
    p = next;
    idx = 0;
    refresh();
    $("projects").close();
  } catch (x) {
    msg(x.message);
  }
  e.target.value = "";
};
function saveFile(blob, name) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function pdf(canvases) {
  const doc = await PDFLib.PDFDocument.create();
  for (const c of canvases) {
    const pg = doc.addPage([960, 540]),
      im = await doc.embedPng(c.toDataURL("image/png"));
    pg.drawImage(im, { x: 0, y: 0, width: 960, height: 540 });
  }
  return doc.save();
}
async function transparentLogo(ink = p.colors[1]) {
  const im = await image(p.image || dataURI(mark(p, fonts, ink)));
  const k = Math.min(1600 / im.width, 1600 / im.height),
    c = canvas(
      Math.max(1, Math.round(k * im.width)),
      Math.max(1, Math.round(k * im.height)),
    );
  fit(c.getContext("2d"), im, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
async function presentation() {
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = p.name;
  deck.author = p.name;
  const logos = new Map();
  for (let i = 0; i < p.slides.length; i++) {
    const spec = scene(p, i),
      s = deck.addSlide(),
      q = content(p, i),
      ink = spec.fg.slice(1);
    s.background = { color: spec.bg.slice(1) };
    if (!logos.has(ink)) logos.set(ink, await transparentLogo(spec.fg));
    const logo = logos.get(ink);
    s.addImage({
      data: logo,
      ...deckShape(logo, ...spec.logo.map((v) => v / 96)),
    });
    for (const [x, y, w, h] of [spec.rule, spec.rule2].filter(Boolean))
      s.addShape(deck.ShapeType.rect, {
        x: x / 96,
        y: y / 96,
        w: w / 96,
        h: h / 96,
        line: { transparency: 100 },
        fill: { color: spec.accent.slice(1) },
      });
    for (const [box, text, face, bold] of [
      [spec.title, q.title, directions[p.style].font, p.style !== "editorial"],
      [spec.body, q.body, "Arial", false],
    ]) {
      s.addText(text, {
        x: box.x / 96,
        y: box.y / 96,
        w: box.w / 96,
        h: box.h / 96,
        margin: 0,
        fontFace: face,
        fontSize: box.size * 0.75,
        bold,
        color: ink,
        fit: "shrink",
        valign: "top",
      });
    }
    s.addText(
      String(i + 1).padStart(2, "0") +
        " / " +
        String(p.slides.length).padStart(2, "0"),
      {
        x: spec.folio[0] / 96,
        y: spec.folio[1] / 96,
        w: 1.5,
        h: 0.3,
        margin: 0,
        fontSize: 13,
        color: ink,
      },
    );
  }
  return deck.write({ outputType: "arraybuffer" });
}
let logoRatio = 1;
function deckShape(_, x, y, w, h) {
  const pw = Math.min(w, h * logoRatio),
    ph = pw / logoRatio;
  return { x: x + (w - pw) / 2, y: y + (h - ph) / 2, w: pw, h: ph };
}
async function download() {
  if (!p.name.trim()) throw Error("Введите название бренда.");
  if (contrast(p.colors[0], p.colors[1]) < 2)
    throw Error("Текст сливается с фоном. Выберите контрастные цвета.");
  const zip = new JSZip(),
    lm = await image(await logoSrc());
  logoRatio = lm.width / lm.height;
  zip.file("project.json", JSON.stringify(p, null, 2));
  if (pane === "brand") {
    if (!p.image) {
      zip.file("logo.svg", mark(p, fonts));
      zip.file("logo-black.svg", mark(p, fonts, "#000000"));
      zip.file("logo-white.svg", mark(p, fonts, "#FFFFFF"));
    }
    const avatar = canvas(900, 900),
      ctx = avatar.getContext("2d");
    ctx.fillStyle = p.colors[0];
    ctx.fillRect(0, 0, 900, 900);
    fit(ctx, lm, 108, 180, 684, 540);
    zip.file("avatar.png", avatar.toDataURL().split(",")[1], { base64: true });
    const png = await transparentLogo();
    zip.file("logo.png", png.split(",")[1], { base64: true });
    zip.file("brand-sheet.pdf", await pdf([await pageCanvas(0, true)]));
    zip.file(
      "palette.json",
      JSON.stringify(
        {
          background: p.colors[0],
          text: p.colors[1],
          accent: p.colors[2],
          typeface: directions[p.style].font,
        },
        null,
        2,
      ),
    );
  } else {
    const pages = [];
    for (let i = 0; i < p.slides.length; i++) pages.push(await pageCanvas(i));
    zip.file("presentation.pdf", await pdf(pages));
    zip.file("presentation.pptx", await presentation());
  }
  const name = p.name.replace(/[^\p{L}\p{N}_-]/gu, "_").slice(0, 45);
  const archive = await zip.generateAsync({
    type: "blob",
    mimeType: "application/zip",
  });
  if (tg?.initData) {
    try {
      const res = await fetch("/api/deliver", {
        method: "POST",
        headers: {
          "Content-Type": "application/zip",
          "X-Telegram-Init-Data": tg.initData,
        },
        body: archive,
      });
      if (res.ok && res.headers.get("content-type")?.includes("text/plain")) {
        msg("Комплект отправлен в ваш чат.");
        return;
      }
    } catch {}
  }
  saveFile(archive, name + (pane === "brand" ? "_brand.zip" : "_slides.zip"));
  msg("Комплект готов. Внутри есть файл проекта для следующих правок.");
}
$("download").onclick = async () => {
  const b = $("download");
  b.disabled = true;
  msg("Собираю файлы…");
  try {
    await download();
  } catch (e) {
    msg(e.message);
  } finally {
    b.disabled = false;
  }
};
$("layout").add(new Option("Автоматически", ""));
for (const [k, n] of Object.entries(layouts)) $("layout").add(new Option(n, k));
$("layout").onchange = () => {
  touch();
  const type = $("layout").value;
  if (type) p.slides[idx].layout = type;
  else delete p.slides[idx].layout;
  refresh();
};
for (const [k, qs] of Object.entries(briefs))
  $("goal").add(new Option(qs[0], k));
$("goal").onchange = () => {
  touch();
  p.briefing.goal = $("goal").value;
  refresh();
};
for (let i = 0; i < 3; i++) {
  const l = document.createElement("label"),
    area = document.createElement("textarea");
  l.append(document.createTextNode(""), area);
  area.rows = 2;
  area.maxLength = 400;
  area.onfocus = touch;
  area.oninput = () => {
    p.briefing.answers[i] = area.value;
    keep();
  };
  $("questions").append(l);
}
$("outline").onclick = () => {
  try {
    if (!p.name.trim()) throw Error("Введите название проекта.");
    const slides = fromBrief(p);
    touch();
    p.slides = slides;
    idx = 0;
    refresh();
    $("briefing").open = false;
    msg("Структура готова. Каждый слайд можно отредактировать.");
  } catch (e) {
    msg(e.message);
  }
};
if (location.hash === "#slides") pane = "deck";
refresh();
