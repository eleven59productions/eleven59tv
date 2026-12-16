const $ = (id) => document.getElementById(id);
const token = (localStorage.token ||= crypto.randomUUID());
let name = localStorage.nickname || "Guest " + token.slice(0, 4);
function profile(v) {
  name = localStorage.nickname = v.trim() || name;
  $("profile").textContent = name[0].toUpperCase();
  $("profile").title = name;
}
profile(name);
$("profile").onclick = () => {
  $("nickname").value = name;
  $("edit").showModal();
};
$("save").onsubmit = (e) => {
  e.preventDefault();
  profile($("nickname").value);
  $("edit").close();
};
$("start").onclick = () => {
  $("name").value = name;
  $("modal").showModal();
};
document
  .querySelectorAll(".x")
  .forEach((x) => (x.onclick = () => x.closest("dialog").close()));
const films = (await (await fetch("/films.json")).json())
  .filter((f) => !f.provider)
  .map((f) => ({ ...f, video: f.id, id: "film-" + f.id, host: "11:59 TV" }));
let publicRooms = [],
  room,
  player,
  ready = false,
  received,
  lastMessages = "",
  lastSync = 0,
  busy = false;
let id = location.hash.slice(1) || "film-0Vkq-4r_jpo";
const thumb = (v) => "https://i.ytimg.com/vi/" + v + "/hqdefault.jpg";
async function api(action, data = {}) {
  const res = await fetch("/.netlify/functions/room", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, id, name, token, ...data }),
  });
  const result = await res.json();
  if (!res.ok)
    throw Error(result.error || "Connection interrupted. Please retry.");
  return result;
}
function go(v) {
  location.hash = v;
}
window.onhashchange = () => location.reload();
function cards() {
  $("cards").replaceChildren();
  const picks = [
    ...publicRooms,
    ...films.slice().sort(() => Math.random() - 0.5),
  ]
    .filter((f) => f.id !== id)
    .slice(0, 6);
  for (const f of picks) {
    const b = document.createElement("button"),
      img = document.createElement("div"),
      tag = document.createElement("span");
    img.style.backgroundImage = "url(" + thumb(f.video) + ")";
    tag.textContent = f.id.startsWith("film-")
      ? "11:59 TV"
      : "Hosted by " + f.host;
    img.append(tag);
    b.append(img, f.title.split(" - dir.")[0]);
    b.onclick = () => go(f.id);
    $("cards").append(b);
  }
}
async function list() {
  try {
    publicRooms = await api("list");
  } catch {}
  cards();
}
$("shuffle").onclick = () => {
  let seen = JSON.parse(sessionStorage.seen || "[]");
  seen.push(id);
  const all = [...publicRooms, ...films].filter((f) => f.id !== id);
  let choices = all.filter((f) => !seen.includes(f.id));
  if (!choices.length) {
    seen = [id];
    choices = all;
  }
  sessionStorage.seen = JSON.stringify(seen);
  const live = choices.filter((f) => !f.id.startsWith("film-"));
  if (live.length) choices = live;
  go(choices[Math.floor(Math.random() * choices.length)].id);
};
$("invite").onclick = async () => {
  const url = location.origin + location.pathname + "#" + id;
  try {
    await navigator.clipboard.writeText(url);
    $("invite").textContent = "Link copied ✓";
    setTimeout(() => ($("invite").textContent = "Invite friends ↗"), 2000);
  } catch {
    prompt("Share this room", url);
  }
};
$("create").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("create").querySelector(".primary");
  try {
    const s = $("url").value.trim();
    const url = new URL(s.includes("://") ? s : "https://" + s);
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    const video =
      host === "youtu.be"
        ? url.pathname.slice(1)
        : host === "youtube.com"
          ? url.searchParams.get("v") ||
            url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]
          : "";
    if (!/^[\w-]{11}$/.test(video || ""))
      throw Error("Enter a valid YouTube video link.");
    profile($("name").value);
    btn.disabled = true;
    const r = await api("create", {
      video,
      title: $("roomTitle").value,
      private: $("private").checked,
    });
    go(r.id);
  } catch (err) {
    $("error").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
};
$("chat").onsubmit = async (e) => {
  e.preventDefault();
  if (!room || !$("message").value.trim()) return;
  try {
    const result = await api("chat", { text: $("message").value });
    $("message").value = "";
    render(result);
  } catch (err) {
    $("notice").textContent = err.message;
  }
};
function target() {
  return (
    room.pos +
    (room.playing
      ? (room.now - room.at + performance.now() - received) / 1000
      : 0)
  );
}
function follow(force = false) {
  if (!ready || room.mine) return;
  const duration = player.getDuration();
  let pos = target();
  if (duration > 0 && pos >= duration) {
    if (id.startsWith("film-")) pos %= duration;
    else {
      player.pauseVideo();
      $("sync").textContent = "Screening ended";
      return;
    }
  }
  const state = player.getPlayerState();
  if (state === 3) return;
  if (force || Math.abs(player.getCurrentTime() - pos) > 2)
    player.seekTo(pos, true);
  if (room.playing && state !== 1) player.playVideo();
  if (!room.playing && state === 1) player.pauseVideo();
  $("sync").textContent = room.playing
    ? state === 1
      ? "● In sync"
      : "Join playback"
    : "Paused by host";
}
async function sendSync() {
  if (!ready || !room.mine || busy) return;
  const state = player.getPlayerState();
  if (![0, 1, 2].includes(state)) return;
  busy = true;
  try {
    await api("sync", { pos: player.getCurrentTime(), playing: state === 1 });
    lastSync = Date.now();
  } catch {
    $("notice").textContent = "Reconnecting…";
  } finally {
    busy = false;
  }
}
$("sync").onclick = () => (room?.mine ? sendSync() : follow(true));
function mount() {
  if (!room || !window.YT?.Player || player) return;
  player = new YT.Player("player", {
    videoId: room.video,
    width: "100%",
    height: "100%",
    playerVars: {
      playsinline: 1,
      rel: 0,
      start: Math.floor(target()),
      origin: location.origin,
    },
    events: {
      onReady: () => {
        ready = true;
        player.mute();
        if (room.playing) player.playVideo();
        follow(true);
      },
      onStateChange: () => {
        if (room.mine) sendSync();
      },
      onError: () => {
        $("notice").textContent =
          "This video cannot play here. Try Shuffle or another YouTube link.";
      },
    },
  });
}
window.onYouTubeIframeAPIReady = mount;
const script = document.createElement("script");
script.src = "https://www.youtube.com/iframe_api";
script.onerror = () => {
  $("notice").textContent = "YouTube could not load. Reload to try again.";
};
document.head.append(script);
function render(r) {
  if (room && room.now > r.now) return;
  room = r;
  received = performance.now();
  $("title").textContent = r.title.split(" - dir.")[0];
  $("host").textContent =
    "Hosted by " + r.host + (r.private ? " · Invite only" : "");
  $("count").textContent = "· " + r.count + " watching";
  if (r.mine) $("sync").textContent = "You control playback";
  if (!player)
    $("screen").style.backgroundImage = "url(" + thumb(r.video) + ")";
  const key = JSON.stringify(r.messages);
  if (key !== lastMessages) {
    lastMessages = key;
    const log = $("messages");
    log.replaceChildren();
    if (!r.messages.length) log.textContent = "Start the conversation.";
    for (const m of r.messages) {
      const a = document.createElement("article"),
        avatar = document.createElement("i"),
        body = document.createElement("div"),
        label = document.createElement("b");
      avatar.textContent = m.name[0].toUpperCase();
      label.textContent = m.name + (m.host ? " · HOST" : "");
      body.append(label, m.text);
      a.append(avatar, body);
      log.append(a);
    }
    log.scrollTop = log.scrollHeight;
  }
  mount();
  follow();
}
async function poll() {
  try {
    const r = await api("watch");
    if ($("notice").textContent === "Reconnecting…")
      $("notice").textContent = "";
    render(r);
    if (r.mine && Date.now() - lastSync > 9000) sendSync();
  } catch (err) {
    $("notice").textContent = err.message.includes("closed")
      ? err.message
      : "Reconnecting…";
  }
  setTimeout(poll, 2500);
}
list();
poll();
setInterval(list, 60000);
