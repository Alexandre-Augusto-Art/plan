// Recupera projetos excluídos: procura nas versões anteriores do arquivo
// criptografado, com a conexão que já está guardada neste aparelho.
// Página avulsa: só muda algo quando a pessoa clica em "Recuperar".
import { STATUS } from "./core.js";
import { fromBase64 } from "./github.js";
import { h } from "./ui.js";

const PAGES_MAX = 5; // de 100 versões cada
const main = document.querySelector("main");
const status = h("p.muted", { role: "status" });
const results = h("div.stack");

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function openDb() {
  const request = indexedDB.open("plan", 1);
  request.onupgradeneeded = () => ["records", "config"].forEach((store) => request.result.createObjectStore(store));
  return done(request);
}
async function readRecords(db) {
  const store = db.transaction("records").objectStore("records");
  const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
  return new Map(keys.map((key, i) => [key, values[i]]));
}

async function api({ repo, token }, path, accept) {
  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      cache: "no-store",
      headers: { Accept: `application/vnd.github${accept}+json`, Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error("Sem resposta do GitHub. Confira a internet e recarregue a página.");
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`O GitHub não deixou ler o histórico (erro ${response.status}).`);
  return response.json();
}
// Nulo quando a versão é de outra senha.
async function openVersion(settings, sha) {
  const file = await api(settings, `contents/plan.json?ref=${sha}`, ".raw");
  if (!file || file.salt !== settings.salt) return null;
  const key = await crypto.subtle.importKey("raw", fromBase64(settings.key), "AES-GCM", false, ["decrypt"]);
  const packed = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(file.iv) }, key, fromBase64(file.data));
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

// Só o projeto excluído volta. O resto dos dados continua como está.
const restore = (db, { id, parts }) => navigator.locks.request("plan-records", async () => {
  const current = await readRecords(db);
  if (current.get("project:" + id)?.v) return;
  await new Promise((resolve, reject) => {
    const transaction = db.transaction("records", "readwrite");
    for (const [key, { v }] of parts) {
      transaction.objectStore("records").put({ t: Math.max(Date.now(), (current.get(key)?.t ?? 0) + 1), v }, key);
    }
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(new Error("Não consegui guardar o projeto neste aparelho."));
  });
});

function card(db, project, newest) {
  const { id, value, parts, updated } = project;
  const error = h("p.error", { role: "alert" });
  const actions = h("div.actions", h("button.primary", { type: "button", onclick: async (event) => {
    event.target.disabled = true;
    try {
      await restore(db, project);
      actions.replaceChildren(h("span", "Recuperado."), h("a.button", { href: `./#projeto/${id}` }, "Abrir no Plan"));
    } catch (problem) {
      error.textContent = problem.message;
      event.target.disabled = false;
    }
  } }, "Recuperar"));
  return h("section.card", h("h2", value.icon && `${value.icon} `, value.title || "Sem título"),
    h("p.muted", `${newest ? "O mais recente. " : ""}Última mudança em ${new Date(updated).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.`),
    h("p.details", h("span.tag", value.area), h("span.tag", STATUS[value.status]), h("span", `${parts.length - 1} blocos`)),
    error, actions);
}

async function start() {
  main.replaceChildren(h("h1", "Recuperar projetos"), status, results);
  const db = await openDb();
  const settings = await done(db.transaction("config").objectStore("config").get("github"));
  if (!settings) throw new Error("Este navegador não está conectado ao GitHub. Abra o Plan, conecte em Sincronizar e volte aqui.");
  const missing = new Set();
  const local = await readRecords(db);
  const addMissing = (entries) => {
    for (const [key, { v }] of entries) if (key.startsWith("project:") && !v && !local.get(key)?.v) missing.add(key.slice(8));
  };
  addMissing(local);
  const found = [];
  const show = () => {
    found.sort((a, b) => b.updated - a.updated);
    results.replaceChildren(...found.map((project, i) => card(db, project, i === 0)));
  };
  let read = 0;
  search: for (let page = 1; page <= PAGES_MAX; page++) {
    const versions = await api(settings, `commits?path=plan.json&per_page=100&page=${page}`, "") ?? [];
    for (const { sha } of versions) {
      if (read && !missing.size) break search;
      status.textContent = `Procurando nas versões anteriores… ${++read}`;
      const records = await openVersion(settings, sha);
      if (!records) continue;
      const entries = Object.entries(records);
      if (read === 1) addMissing(entries); // exclusões que ainda não chegaram aqui
      for (const id of missing) {
        const project = records["project:" + id];
        if (!project?.v) continue;
        const blocks = entries.filter(([key, { v }]) => key.startsWith("block:") && v?.project === id && !v.gone);
        missing.delete(id);
        found.push({
          id, value: project.v, parts: [["project:" + id, project], ...blocks],
          updated: Math.max(project.t, ...blocks.map(([, { t }]) => t)),
        });
      }
    }
    if (versions.length < 100) break;
  }
  // Só no fim, para que "o mais recente" seja mesmo o mais recente.
  show();
  status.textContent = found.length ? "Escolha o que deve voltar. O link compartilhado antigo continua desligado."
    : "Não encontrei projetos excluídos no histórico.";
}
start().catch((error) => {
  console.error(error);
  status.textContent = error.message;
});
