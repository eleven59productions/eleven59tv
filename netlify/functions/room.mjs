import { getStore } from "@netlify/blobs";
import { createHash, randomUUID } from "node:crypto";
import films from "../../films.json" with { type: "json" };
const hash = (s) => createHash("sha256").update(s).digest("hex");
const reply = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const clean = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
export default async (req, context) => {
  if (
    req.method !== "POST" ||
    req.headers.get("content-type") !== "application/json"
  )
    return reply({}, 400);
  const raw = await req.text();
  if (raw.length > 2000) return reply({}, 413);
  const input = JSON.parse(raw) || {};
  return handle(
    input,
    getStore({ name: "screenings-v1", consistency: "strong" }),
  );
};
export const config = {
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ["ip"] },
};
export async function handle(b, db) {
  const now = Date.now(),
    name = clean(b.name, 24) || "Guest";
  if (!/^[a-f0-9-]{36}$/.test(b.token)) return reply({}, 400);
  const uid = hash(b.token);
  if (b.action === "list") {
    const list = (await db.get("directory", { type: "json" })) || [];
    return reply(list.filter((r) => r.until > now));
  }
  const creating = b.action === "create";
  const id = creating ? randomUUID() : clean(b.id, 48);
  const film = films.find((f) => !f.provider && id === "film-" + f.id);
  if (!film && !/^[a-f0-9-]{36}$/.test(id)) return reply({}, 400);
  const key = "room/" + id;
  for (let i = 0; i < 7; i++) {
    const old = await db.getWithMetadata(key, { type: "json" });
    let r = old?.data;
    if (!r || r.until < now) {
      if (!film && !creating)
        return reply({ error: "This room has closed." }, 404);
      if (!film && !/^[\w-]{11}$/.test(clean(b.video, 30)))
        return reply({}, 400);
      r = {
        id,
        video: film?.id || clean(b.video, 11),
        title: film?.title || clean(b.title, 70) || name + "’s room",
        host: film ? "11:59 TV" : name,
        owner: film ? null : uid,
        private: !film && !!b.private,
        until: now + 14400000,
        at: now,
        pos: film?.start || 0,
        playing: true,
        people: {},
        messages: [],
      };
    }
    let dirty =
      !old ||
      old.data.until < now ||
      !r.people[uid] ||
      now - r.people[uid] > 12000;
    for (const k in r.people) if (now - r.people[k] > 30000) delete r.people[k];
    r.people[uid] = now;
    const mine = r.owner === uid;
    if (b.action === "chat" && clean(b.text, 280)) {
      if (r.messages.some((m) => m.uid === uid && now - m.time < 1000))
        return reply({ error: "Wait a second before sending again." }, 429);
      r.messages = [
        ...r.messages.slice(-59),
        { name, uid, time: now, text: clean(b.text, 280), host: mine },
      ];
      dirty = true;
    }
    if (
      b.action === "sync" &&
      mine &&
      Number.isFinite(b.pos) &&
      b.pos >= 0 &&
      b.pos < 86400
    ) {
      Object.assign(r, { pos: b.pos, playing: !!b.playing, at: now });
      dirty = true;
    }
    if (
      dirty &&
      !(
        await db.setJSON(
          key,
          r,
          old ? { onlyIfMatch: old.etag } : { onlyIfNew: true },
        )
      ).modified
    )
      continue;
    if (creating && !r.private) {
      for (let j = 0; j < 7; j++) {
        const dir = await db.getWithMetadata("directory", { type: "json" });
        const items = [
          { id, video: r.video, title: r.title, host: name, until: r.until },
          ...(dir?.data || []).filter((x) => x.until > now),
        ].slice(0, 60);
        if (
          (
            await db.setJSON(
              "directory",
              items,
              dir ? { onlyIfMatch: dir.etag } : { onlyIfNew: true },
            )
          ).modified
        )
          break;
      }
    }
    const { people, owner, messages, ...room } = r;
    return reply({
      ...room,
      mine,
      count: Object.keys(people).length,
      messages: messages.map(({ uid, ...m }) => m),
      now,
    });
  }
  return reply({ error: "Room busy. Try again." }, 503);
}
