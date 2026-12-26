// Guarda o app no aparelho para abrir sem internet. `build-phone.js` preenche a
// lista de arquivos e a versão, que muda quando qualquer arquivo muda.
const CACHE = "plan-820814f7add4";
const FILES = ["./","agenda.js","app.js","area.js","calendar.js","core.js","galpao.html","github.js","guia-celular.html","icon-180.png","icon-192.png","icon-512.png","icon.svg","icons.js","index.html","items.js","manifest.webmanifest","phone.js","published.js","recurrence.js","state.js","styles.css","sync.js","tasks.js","theme.js","today.js","ui.js"];

addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" }))))
    .then(() => skipWaiting()));
});
addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => name.startsWith("plan-") && name !== CACHE).map((name) => caches.delete(name))))
    .then(() => clients.claim()));
});
addEventListener("fetch", (event) => {
  const { method, url } = event.request;
  if (method !== "GET" || !url.startsWith(registration.scope)) return;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(event.request, { ignoreSearch: true }))
    .then((saved) => saved ?? fetch(event.request)));
});
