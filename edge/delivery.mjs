const enc = new TextEncoder();
async function hmac(key, data) {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", imported, enc.encode(data));
}
export async function telegramUser(
  init,
  token,
  now = Math.floor(Date.now() / 1000),
) {
  if (!init || init.length > 9000) return null;
  const q = new URLSearchParams(init),
    hash = q.get("hash"),
    age = now - Number(q.get("auth_date"));
  if (
    !hash ||
    !/^\w{64}$/.test(hash) ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > 3600 ||
    q.size !== new Set(q.keys()).size
  )
    return null;
  q.delete("hash");
  q.sort();
  const message = [...q].map(([k, v]) => k + "=" + v).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), token);
  const verified = await crypto.subtle.verify(
    "HMAC",
    await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    ),
    Uint8Array.from(hash.match(/../g), (s) => parseInt(s, 16)),
    enc.encode(message),
  );
  if (!verified) return null;
  try {
    const id = JSON.parse(q.get("user")).id;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}
export async function deliver(request, token, send) {
  const user = await telegramUser(
    request.headers.get("X-Telegram-Init-Data"),
    token,
  );
  if (!user)
    return new Response("Откройте студию заново из чата бота.", {
      status: 403,
    });
  const limit = 8 * 1024 * 1024;
  if (
    request.headers.get("content-type") !== "application/zip" ||
    !request.body ||
    Number(request.headers.get("content-length")) > limit
  )
    return new Response("Недопустимый архив.", { status: 413 });
  const reader = request.body.getReader(),
    chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return new Response("До 8 МБ.", { status: 413 });
    }
    chunks.push(value);
  }
  const blob = new Blob(chunks, { type: "application/zip" }),
    prefix = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (prefix.toString() !== "80,75,3,4")
    return new Response("Требуется ZIP.", { status: 400 });
  const form = new FormData();
  form.set("chat_id", String(user));
  form.set("document", blob, "brand-project.zip");
  try {
    const res = await send(
      "https://api.telegram.org/bot" + token + "/sendDocument",
      { method: "POST", body: form },
    );
    if (res.ok && (await res.json()).ok)
      return new Response("Комплект отправлен в ваш чат.");
  } catch {}
  return new Response(
    "Telegram не подтвердил доставку. Скачайте файл на устройство.",
    { status: 502 },
  );
}
