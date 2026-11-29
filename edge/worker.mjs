import { deliver } from "./delivery.mjs";
const BOT = "ddbrandbot";
const plain = (text, status = 200) =>
  new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
const bytes = new TextEncoder();
async function sign(token, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return Array.from(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes.encode(value))),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function hookSecret(token, origin) {
  return sign(token, "webhook|" + origin);
}
function same(a, b) {
  if (typeof a !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export function reply(update, origin) {
  const m = update?.message;
  if (
    m?.chat?.type !== "private" ||
    !Number.isSafeInteger(m.chat.id) ||
    m.from?.is_bot
  )
    return null;
  const text = m.text || "",
    slide = /^\/slides\b/.test(text);
  const notice =
    m.document || m.photo
      ? "Откройте студию и выберите «Загрузить свой логотип». Подойдут PNG, JPEG и WebP."
      : slide
        ? "Добавьте название, аудиторию и материалы. Готовую презентацию можно скачать в PPTX и PDF."
        : "Как называется ваш проект? В студии можно собрать логотип, подобрать цвета и оформить презентацию. Проект сохраняется на вашем устройстве.";
  return {
    method: "sendMessage",
    chat_id: m.chat.id,
    text: notice,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: slide ? "Собрать презентацию" : "Открыть студию",
            web_app: { url: origin + "/" + (slide ? "#slides" : "") },
          },
        ],
      ],
    },
  };
}
async function connect(req, env, origin, fetcher) {
  if (!/^https:\/\/ddbrandbot\.[a-z0-9-]+\.workers\.dev$/.test(origin))
    return plain("Откройте основной адрес Worker ddbrandbot.", 400);
  // A new installation may initialize only its own fixed worker hostname. Existing webhook ownership wins.
  if (req.headers.get("origin") !== origin) return plain("Недоступно.", 403);
  const call = async (method, data = {}, form = false) => {
    const res = await fetcher(
      "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method,
      {
        method: "POST",
        headers: form ? undefined : { "Content-Type": "application/json" },
        body: form ? data : JSON.stringify(data),
      },
    );
    const j = await res.json();
    if (!res.ok || !j.ok) throw Error("Telegram: " + method);
    return j.result;
  };
  const info = await call("getMe");
  if (info.username?.toLowerCase() !== BOT)
    return plain("Токен относится к другому боту.", 409);
  const hook = origin + "/telegram",
    live = await call("getWebhookInfo");
  if (live.url === hook) return plain("Бот уже подключён.");
  if (live.url)
    return plain(
      "У бота уже зарегистрирован иной webhook. Действующая установка сохранена.",
      409,
    );
  await call("setMyName", { name: "Бренд." });
  await call("setMyDescription", {
    description:
      "Соберите логотип, палитру и презентацию по материалам вашего проекта. Редактируйте результат в Telegram и скачивайте исходники.",
  });
  await call("setMyCommands", {
    commands: [
      { command: "start", description: "Открыть студию бренда" },
      { command: "slides", description: "Собрать презентацию" },
    ],
  });
  await call("setChatMenuButton", {
    menu_button: {
      type: "web_app",
      text: "Студия",
      web_app: { url: origin + "/" },
    },
  });
  const src = await env.ASSETS.fetch(new Request(origin + "/avatar.jpg"));
  if (!src.ok) throw Error("Аватарка недоступна.");
  const form = new FormData();
  form.set(
    "photo",
    JSON.stringify({ type: "static", photo: "attach://avatar" }),
  );
  form.set("avatar", await src.blob(), "avatar.jpg");
  await call("setMyProfilePhoto", form, true);
  await call("setWebhook", {
    url: hook,
    secret_token: await hookSecret(env.TELEGRAM_BOT_TOKEN, origin),
    allowed_updates: ["message"],
  });
  const verified = await call("getWebhookInfo");
  return verified.url === hook
    ? plain("Подключено. Откройте @ddbrandbot и нажмите Старт.")
    : plain("Telegram ещё не подтвердил адрес.", 503);
}
export async function handle(req, env, fetcher = fetch) {
  const { origin, pathname } = new URL(req.url);
  if (pathname === "/health")
    return Response.json({ service: "ddbrandbot", version: "0.1.0" });
  if (!["/telegram", "/api/activate", "/api/deliver"].includes(pathname))
    return env.ASSETS.fetch(req);
  if (req.method !== "POST") return plain("Требуется POST.", 405);
  if (!env.TELEGRAM_BOT_TOKEN) return plain("Токен ещё не настроен.", 503);
  if (pathname === "/api/deliver")
    return deliver(req, env.TELEGRAM_BOT_TOKEN, fetcher);
  if (pathname === "/api/activate") {
    try {
      return await connect(req, env, origin, fetcher);
    } catch {
      return plain(
        "Не удалось подтвердить настройку в Telegram. Повторите активацию.",
        502,
      );
    }
  }
  if (
    !same(
      req.headers.get("X-Telegram-Bot-Api-Secret-Token"),
      await hookSecret(env.TELEGRAM_BOT_TOKEN, origin),
    )
  )
    return plain("Недоступно.", 403);
  try {
    const j = await req.json();
    const response = reply(j, origin);
    return response ? Response.json(response) : plain("ok");
  } catch {
    return plain("Некорректный запрос.", 400);
  }
}
export default { fetch: (req, env) => handle(req, env) };
