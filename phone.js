// O Plan no celular: as mesmas telas, com os dados guardados no aparelho.
import { checkFile, coreRoute, createCore } from "./core.js";
import { createSync, fromBase64, toBase64, waitFor } from "./github.js";
import { setBackend } from "./state.js";
import published from "./published.js";
import { h } from "./ui.js";

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
let db;
let imageDb; // banco à parte: ampliar o primeiro travaria com outra aba aberta
function openDb(name, stores) {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => stores.forEach((store) => request.result.createObjectStore(store));
  return done(request);
}
const dbOf = (store) => (["files", "sent"].includes(store) ? imageDb : db);
const read = (store, key) => done(dbOf(store).transaction(store).objectStore(store).get(key));
const write = (store, list) => new Promise((resolve, reject) => {
  const transaction = dbOf(store).transaction(store, "readwrite");
  for (const [key, value] of list) transaction.objectStore(store).put(value, key);
  transaction.oncomplete = resolve;
  transaction.onabort = () => reject(new Error("Não consegui guardar. Veja se há espaço livre no celular."));
});

// Uma operação por vez, inclusive com o Plan aberto em duas abas.
const withCore = (run) => navigator.locks.request("plan-records", async () => {
  const store = db.transaction("records").objectStore("records");
  const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
  const pending = [];
  const core = createCore({
    records: new Map(keys.map((key, i) => [key, values[i]])),
    save: (list) => { pending.push(...list); },
  });
  const result = run(core);
  if (pending.length) await write("records", pending);
  return result;
});

const files = {
  read: async (id) => (await read("files", id)) ?? null,
  write: async (id, bytes) => {
    checkFile(id, bytes);
    await write("files", [[id, bytes]]);
  },
  has: async (id) => Boolean(await done(imageDb.transaction("files").objectStore("files").getKey(id))),
  isSent: async (id) => Boolean(await read("sent", id)),
  markSent: (id) => write("sent", [[id, true]]),
  forgetSent: () => done(imageDb.transaction("sent", "readwrite").objectStore("sent").clear()),
};

const sync = createSync({
  files,
  config: { get: async () => (await read("config", "github")) ?? null, set: (value) => write("config", [["github", value]]) },
  merge: (remote) => withCore((core) => core.merge(remote)),
});

setBackend(async (method, path, body) => {
  const [, image] = path.match(/^files\/([\w-]{8,60})$/) ?? [];
  if (image && method === "PUT") return files.write(image, fromBase64(body.data));
  if (image) {
    const bytes = await files.read(image);
    return { data: bytes && toBase64(bytes) };
  }
  switch (`${method} ${path}`) {
    case "GET state": return { ...await withCore((core) => core.state()), google: null, sync: await sync.status() };
    case "PUT sync": {
      const result = await sync.connect(body);
      navigator.storage?.persist?.();
      return result;
    }
    case "POST sync": return sync.sync();
    case "DELETE sync": return sync.disconnect();
    default: {
      const result = await withCore((core) => coreRoute(core, method, path, body));
      if (method !== "GET") sync.soon(waitFor(path));
      return result;
    }
  }
});

async function start() {
  // Vale o texto mais recente: o sincronizado ou o que veio com o site.
  globalThis.CONTENT = await withCore((core) => core.contentTime() > published.time ? core.content() : published.content);
  document.body.className = "app";
  document.querySelector("main").replaceChildren();
  await import("./app.js");
  setInterval(() => { if (!document.hidden) sync.sync(); }, 2 * 60_000);
  addEventListener("online", () => sync.sync());
  // Ao sair do app, envia na hora o que mudou.
  document.addEventListener("visibilitychange", () => { if (document.hidden) sync.sync(); });
}

// Versão nova recém-baixada: recarrega sozinho se a página acabou de abrir.
if (navigator.serviceWorker?.controller) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (performance.now() < 15_000 && !document.activeElement?.matches("input, textarea, [contenteditable]")) location.reload();
  }, { once: true });
}
navigator.serviceWorker?.register("sw.js").catch((error) => console.error(error));
try {
  db = await openDb("plan", ["records", "config"]);
  imageDb = await openDb("plan-images", ["files", "sent"]);
  await start();
} catch (error) {
  console.error(error);
  document.querySelector("main").replaceChildren(h("div.start", h("h1", "Plan"),
    h("p", "Não consegui abrir os dados neste navegador. Saia da navegação anônima e tente de novo.")));
}
