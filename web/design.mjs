import { layouts } from "./layout.mjs";
export const directions = {
  grotesk: {
    label: "Точный",
    colors: ["#05070A", "#F5F7FB", "#B8794B"],
    font: "Liberation Sans",
  },
  editorial: {
    label: "Редакционный",
    colors: ["#F5F0E6", "#252131", "#9B4D38"],
    font: "Liberation Serif",
  },
  mono: {
    label: "Технический",
    colors: ["#123D37", "#F4F7EF", "#BDDA74"],
    font: "Liberation Mono",
  },
};
export const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
const hex = (s) => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
const str = (s, max) => typeof s === "string" && s.length <= max;
export function validate(p) {
  if (
    !p ||
    p.schema !== 1 ||
    !str(p.id, 64) ||
    !p.id ||
    !str(p.name, 48) ||
    !str(p.brief, 550) ||
    !Object.hasOwn(directions, p.style) ||
    !Array.isArray(p.colors) ||
    p.colors.length !== 3 ||
    !p.colors.every(hex) ||
    !Array.isArray(p.slides) ||
    p.slides.length < 1 ||
    p.slides.length > 16 ||
    !p.slides.every(
      (s) =>
        s &&
        str(s.title, 95) &&
        str(s.body, 400) &&
        (!s.layout || Object.hasOwn(layouts, s.layout)),
    ) ||
    (p.image !== null &&
      !(
        typeof p.image === "string" &&
        p.image.length < 2200000 &&
        /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(p.image)
      ))
  )
    throw Error("Файл проекта имеет неподдерживаемый формат.");
  const briefing = p.briefing ?? { goal: "custom", answers: ["", "", ""] };
  if (
    !Object.hasOwn(briefs, briefing.goal) ||
    !Array.isArray(briefing.answers) ||
    briefing.answers.length !== 3 ||
    !briefing.answers.every((x) => str(x, 400))
  )
    throw Error("Проверьте ответы брифа.");
  return {
    briefing: { goal: briefing.goal, answers: [...briefing.answers] },
    schema: 1,
    id: p.id,
    name: p.name,
    brief: p.brief,
    style: p.style,
    colors: [...p.colors],
    image: p.image,
    slides: p.slides.map((s) => ({
      title: s.title,
      body: s.body,
      ...(s.layout ? { layout: s.layout } : {}),
    })),
  };
}
export function contrast(a, b) {
  const lum = (c) =>
    [1, 3, 5]
      .map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const x = lum(a),
    y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function fresh(style = "grotesk") {
  return {
    id: crypto.randomUUID(),
    schema: 1,
    briefing: { goal: "custom", answers: ["", "", ""] },
    name: "",
    brief: "",
    style,
    colors: [...directions[style].colors],
    image: null,
    slides: [{ title: "", body: "" }],
  };
}
export function mark(p, fonts, ink = p.colors[1]) {
  const name = p.name.trim() || "Бренд.",
    font = fonts[p.style];
  let x = 0,
    paths = "",
    bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of Array.from(name)) {
    const glyph = Object.hasOwn(font, c) ? font[c] : null;
    if (!glyph)
      throw Error(
        "Для шрифтового логотипа используйте латиницу, кириллицу или загрузите готовый знак.",
      );
    const [advance, path, b] = glyph;
    if (b) {
      bounds = [
        Math.min(bounds[0], x + b[0]),
        Math.min(bounds[1], b[1]),
        Math.max(bounds[2], x + b[2]),
        Math.max(bounds[3], b[3]),
      ];
      paths += '<path transform="translate(' + x + ',0)" d="' + path + '"/>';
    }
    x += advance + (p.style === "mono" ? 56 : 0);
  }
  if (!Number.isFinite(bounds[0]))
    throw Error("Введите название с видимыми символами.");
  const [l, t, r, b] = bounds,
    w = r - l,
    h = b - t,
    pad = Math.ceil(h * 0.09);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    [l - pad, t - pad, w + 2 * pad, h + 2 * pad].join(" ") +
    '" width="1200" height="' +
    Math.max(1, Math.round((1200 * (h + 2 * pad)) / (w + 2 * pad))) +
    '"><title>' +
    esc(name) +
    '</title><g fill="' +
    ink +
    '">' +
    paths +
    "</g></svg>"
  );
}
export function content(p, i) {
  return {
    title: p.slides[i].title || (!i ? p.name : ""),
    body: p.slides[i].body || (!i ? p.brief : ""),
  };
}
export const briefs = {
  proposal: [
    "Коммерческое предложение",
    "Что вы предлагаете",
    "Чем это подтверждается",
    "Что должен сделать клиент",
  ],
  talk: [
    "Выступление",
    "Главный вопрос",
    "Что показывают ваши примеры",
    "Что важно запомнить",
  ],
  report: [
    "Отчёт",
    "Какую задачу решали",
    "Какой результат получили",
    "Какое решение требуется",
  ],
  custom: [
    "Своя задача",
    "Основной тезис",
    "Пример или доказательство",
    "Следующий шаг",
  ],
};
export function fromBrief(project) {
  const b = project.briefing,
    questions = briefs[b.goal];
  const slides = [{ title: project.name, body: project.brief.slice(0, 400) }];
  if (project.brief.length > 400)
    slides.push({ title: "Продолжение", body: project.brief.slice(400) });
  b.answers.forEach((a, i) => {
    if (!a.trim()) return;
    const split = a.indexOf("\n");
    const hasTitle = split > 0 && split < 90 && a.slice(split + 1).trim();
    slides.push({
      title: hasTitle ? a.slice(0, split) : questions[i + 1],
      body: hasTitle ? a.slice(split + 1).trim() : a.trim(),
    });
  });
  if (slides.length < 2)
    throw Error("Для структуры нужен хотя бы один содержательный ответ.");
  return slides;
}
