import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fresh, mark, validate, contrast } from "../web/design.mjs";
import { handle, hookSecret, reply } from "../edge/worker.mjs";
const origin = "https://ddbrandbot.example.workers.dev";
const font = JSON.parse(
  fs.readFileSync(new URL("../web/glyphs.json", import.meta.url)),
);
const env = {
  TELEGRAM_BOT_TOKEN: "test-only",
  ASSETS: { fetch: async () => new Response("image") },
};
test("wordmark is real editable vector geometry and handles Cyrillic & punctuation", () => {
  const p = fresh();
  p.name = "Штрих & Ко.";
  for (const style of ["grotesk", "editorial", "mono"]) {
    p.style = style;
    const svg = mark(p, font);
    assert.ok(svg.includes("<path"));
    assert.ok(svg.includes("&amp;"));
    assert.ok(!svg.includes("<text"));
  }
  assert.throws(() => mark({ ...p, name: "🌵" }, font));
});
test("import validates project and embedded artwork", () => {
  const p = fresh();
  assert.deepEqual(validate(p), p);
  assert.throws(() => validate({ ...p, image: "https://example.org/x" }));
  assert.equal(contrast("#000000", "#FFFFFF"), 21);
});
test("webhook verifies Telegram secret, replies only in a private chat", async () => {
  const msg = {
    message: { chat: { id: 33, type: "private" }, text: "/slides" },
  };
  const post = (secret) =>
    new Request(origin + "/telegram", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify(msg),
    });
  assert.equal((await handle(post("no"), env)).status, 403);
  const out = await (
    await handle(post(await hookSecret("test-only", origin)), env)
  ).json();
  assert.equal(
    out.reply_markup.inline_keyboard[0][0].web_app.url,
    origin + "/#slides",
  );
  assert.equal(
    reply({ message: { chat: { id: 1, type: "group" } } }, origin),
    null,
  );
});
test("activate refuses a different bot or active installation and is idempotent", async () => {
  const request = () =>
    new Request(origin + "/api/activate", {
      method: "POST",
      headers: { Origin: origin },
    });
  let username = "another",
    url = "";
  const calls = [];
  const api = async (input, init) => {
    const method = input.split("/").pop();
    calls.push(method);
    if (method === "setWebhook") url = JSON.parse(init.body).url;
    return Response.json({
      ok: true,
      result:
        method === "getMe"
          ? { username }
          : method === "getWebhookInfo"
            ? { url }
            : true,
    });
  };
  assert.equal((await handle(request(), env, api)).status, 409);
  username = "ddbrandbot";
  url = "https://example.com/other";
  assert.equal((await handle(request(), env, api)).status, 409);
  assert.ok(!calls.includes("setWebhook"));
  url = "";
  assert.equal((await handle(request(), env, api)).status, 200);
  assert.ok(calls.includes("setMyProfilePhoto"));
  assert.equal((await handle(request(), env, api)).status, 200);
  assert.equal(calls.filter((x) => x === "setWebhook").length, 1);
});
import { fromBrief } from "../web/design.mjs";
test("a partial brief builds verbatim grounded slides and a custom title", () => {
  const p = fresh();
  p.name = "Тест";
  p.briefing = {
    goal: "report",
    answers: ["", "Посетители\nПришли 24 человека", ""],
  };
  const s = fromBrief(p);
  assert.equal(s.length, 2);
  assert.deepEqual(s[1], { title: "Посетители", body: "Пришли 24 человека" });
  assert.deepEqual(validate(p).briefing, p.briefing);
});
import { createHmac } from "node:crypto";
import { telegramUser, deliver } from "../edge/delivery.mjs";
test("exports can only be delivered to the user in fresh signed Telegram initData", async () => {
  const now = Math.floor(Date.now() / 1000),
    params = new URLSearchParams({
      auth_date: String(now),
      user: JSON.stringify({ id: 731 }),
    });
  const part = [...params].map(([k, v]) => k + "=" + v).join("\n"),
    key = createHmac("sha256", "WebAppData").update("test-token").digest();
  params.set("hash", createHmac("sha256", key).update(part).digest("hex"));
  assert.equal(await telegramUser(params.toString(), "test-token", now), 731);
  assert.equal(
    await telegramUser(params.toString(), "test-token", now + 3601),
    null,
  );
  let received;
  const req = new Request(origin + "/api/deliver", {
    method: "POST",
    headers: {
      "Content-Type": "application/zip",
      "X-Telegram-Init-Data": params.toString(),
    },
    body: new Uint8Array([80, 75, 3, 4, 0]),
  });
  const result = await deliver(req, "test-token", async (_, o) => {
    received = o.body.get("chat_id");
    return Response.json({ ok: true });
  });
  assert.equal(result.status, 200);
  assert.equal(received, "731");
  params.set("user", JSON.stringify({ id: 999 }));
  assert.equal(await telegramUser(params.toString(), "test-token", now), null);
});
import { scene } from "../web/layout.mjs";
test("explicit composition survives round-trip without modifying neighbouring slides", () => {
  const p = fresh();
  p.slides = [
    { title: "Один", body: "" },
    { title: "Два", body: "", layout: "split" },
  ];
  const copy = validate(p);
  assert.equal(copy.slides[1].layout, "split");
  assert.ok(scene(copy, 1).rule2);
  assert.equal(scene(copy, 0).fg, p.colors[1]);
  assert.throws(() =>
    validate({ ...p, slides: [{ title: "X", body: "", layout: "invalid" }] }),
  );
});
