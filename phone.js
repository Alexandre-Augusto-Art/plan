// O Plan no celular: as mesmas telas, com os dados guardados no aparelho.
import { coreRoute, createCore } from "./core.js";
import { createSync } from "./github.js";
import { setBackend } from "./state.js";
import { guideLink, syncForm } from "./sync.js";
import { h } from "./ui.js";

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
let db;
async function openDb() {
  const request = indexedDB.open("plan", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("records");
    request.result.createObjectStore("config");
  };
  return done(request);
}
const read = (store, key) => done(db.transaction(store).objectStore(store).get(key));
const write = (store, list) => new Promise((resolve, reject) => {
  const transaction = db.transaction(store, "readwrite");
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

const sync = createSync({
  config: { get: async () => (await read("config", "github")) ?? null, set: (value) => write("config", [["github", value]]) },
  merge: (remote) => withCore((core) => core.merge(remote)),
});

setBackend(async (method, path, body) => {
  switch (`${method} ${path}`) {
    case "GET state": return { ...await withCore((core) => core.state()), google: null, sync: await sync.status() };
    case "PUT sync": return sync.connect(body);
    case "POST sync": return sync.sync();
    case "DELETE sync": return sync.disconnect();
    default: {
      const result = await withCore((core) => coreRoute(core, method, path, body));
      sync.soon();
      return result;
    }
  }
});

async function start() {
  const content = await withCore((core) => core.content());
  if (!content) return welcome();
  globalThis.CONTENT = content;
  document.body.className = "app";
  document.querySelector("main").replaceChildren();
  await import("./app.js");
  setInterval(() => { if (!document.hidden) sync.sync(); }, 2 * 60_000);
  addEventListener("online", () => sync.sync());
  // Ao sair do app, envia na hora o que mudou.
  document.addEventListener("visibilitychange", () => { if (document.hidden) sync.sync(); });
}

function welcome() {
  document.querySelector("main").replaceChildren(h("div.start",
    h("h1", "Conectar o Plan"),
    h("p", "Conecte este aparelho aos dados que o Plan do seu computador já enviou. Depois disso, ele abre mesmo sem internet."),
    guideLink(),
    h("section.card", syncForm({
      phone: true,
      connect: async (values) => {
        await sync.connect(values);
        navigator.storage?.persist?.();
        await start();
      },
    }))));
}

navigator.serviceWorker?.register("sw.js").catch((error) => console.error(error));
try {
  db = await openDb();
  await start();
} catch (error) {
  console.error(error);
  document.querySelector("main").replaceChildren(h("div.start", h("h1", "Plan"),
    h("p", "Não consegui abrir os dados neste navegador. Saia da navegação anônima e tente de novo.")));
}
