// Página de leitura de um projeto compartilhado. A chave vem depois do # do
// endereço, que o navegador não envia a nenhum servidor.
import { safeUrl } from "./core.js";
import { createHub, embed } from "./embed.js";
import { readShare } from "./github.js";
import { icon } from "./icons.js";
import { showRuns, textOf } from "./richtext.js";
import { h } from "./ui.js";

const main = document.querySelector("main");
const message = (title, text) => main.replaceChildren(h("div.start", h("h1", title), h("p", text)));

function draw(block, hub, openFile) {
  const { type } = block;
  const text = (tag = "div") => {
    const node = h(`${tag}.text`);
    showRuns(node, block.runs);
    return node;
  };
  const content = {
    h1: () => text("h2"),
    h2: () => text("h3"),
    divider: () => h("hr"),
    bullet: () => [h("span.marker", "•"), text()],
    number: () => [h("span.marker"), text()],
    todo: () => [h("input", { type: "checkbox", checked: block.done === true, disabled: true, "aria-label": block.done ? "Concluído" : "A fazer" }), text()],
    link: () => {
      const url = safeUrl(block.url);
      return url && h("a.bookmark", { href: url, target: "_blank", rel: "noopener noreferrer" }, icon("link"),
        h("span", h("strong", textOf(block.runs) || new URL(url).host || url), h("small", url)));
    },
    image: () => {
      const holder = h("span.picture", h("span.muted", "Abrindo a imagem…"));
      openFile(block.file).then((bytes) => {
        const url = URL.createObjectURL(new Blob([bytes], { type: bytes[0] === 0xff ? "image/jpeg" : "image/webp" }));
        holder.replaceChildren(h("img", { src: url, alt: textOf(block.runs) }));
      }).catch(() => holder.replaceChildren(h("span.muted", "Não consegui abrir esta imagem.")));
      return h("figure", h("div.zoom", holder), block.runs.length > 0 && text("figcaption"));
    },
    // Quem visita pode mexer nos controles, mas nada é gravado.
    embed: () => embed(block, hub, () => {}, { fixed: true }),
  }[type]?.() ?? text();
  return h(`div.block${block.done ? ".checked" : ""}`, { "data-type": type }, content);
}

async function start() {
  const [, id, key] = location.hash.match(/^#([0-9a-f]{32})\.([\w-]{43})$/) ?? [];
  if (!id) return message("Link incompleto", "Peça o link de novo a quem compartilhou e copie o endereço inteiro.");
  let shared;
  try {
    shared = await readShare(location.hostname.split(".")[0], id, key);
  } catch (error) {
    return message("Não consegui abrir", error.message);
  }
  const { page, updated, openFile } = shared;
  const blocks = page.blocks;
  while (blocks.length && blocks.at(-1).type === "text" && !textOf(blocks.at(-1).runs).trim()) blocks.pop();
  document.title = page.title || "Projeto compartilhado";
  main.dataset.area = page.area;
  const hub = createHub();
  return main.replaceChildren(h("article.project",
    h("header.project-head", page.icon && h("span.project-icon", page.icon), h("h1.project-title", page.title || "Sem título")),
    h("p.muted", `Somente leitura. Atualizado em ${new Date(updated).toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" })}.`),
    h("div.blocks", blocks.map((block) => draw(block, hub, openFile)))));
}
addEventListener("hashchange", () => location.reload());
start();
