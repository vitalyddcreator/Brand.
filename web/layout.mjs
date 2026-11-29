/** All positions are in the same 1280 × 720 design space for the preview and PowerPoint. */
export const layouts = {
  cover: "Обложка",
  statement: "Тезис",
  split: "Две колонки",
  closing: "Финальный",
};
export function chooseLayout(slides, i) {
  return (
    slides[i].layout ||
    (!i
      ? "cover"
      : i === slides.length - 1
        ? "closing"
        : i % 2 === 1
          ? "split"
          : "statement")
  );
}
export function scene(project, i) {
  const key = chooseLayout(project.slides, i),
    [bg, fg, accent] = project.colors;
  const text = (x, y, w, h, size) => ({ x, y, w, h, size });
  const palette = { bg, fg, accent };
  if (key === "split")
    return {
      ...palette,
      rule: [66, 165, 1145, 3],
      logo: [64, 40, 175, 65],
      title: text(65, 220, 500, 340, 77),
      body: text(640, 225, 540, 360, 37),
      folio: [68, 668],
      rule2: [594, 223, 3, 345],
    };
  if (key === "closing")
    return {
      ...palette,
      bg: fg,
      fg: bg,
      rule: [65, 182, 110, 6],
      logo: [64, 42, 180, 65],
      title: text(63, 223, 1150, 188, 91),
      body: text(270, 451, 900, 175, 35),
      folio: [68, 668],
    };
  if (key === "statement")
    return {
      ...palette,
      rule: [66, 168, 72, 5],
      logo: [64, 42, 180, 65],
      title: text(63, 207, 1138, 192, 78),
      body: text(268, 436, 897, 207, 35),
      folio: [68, 668],
    };
  return {
    ...palette,
    rule: [70, 172, 92, 5],
    logo: [66, 42, 190, 65],
    title: text(68, 206, 1140, 198, 94),
    body: text(72, 435, 1114, 196, 35),
    folio: [70, 668],
  };
}
