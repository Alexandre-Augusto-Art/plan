// Bloco interativo: código do usuário em um quadro isolado (veja frame.html).
import { CODE_MAX, safeUrl } from "./core.js";
import { icon } from "./icons.js";
import { h } from "./ui.js";

const HEIGHT_MAX = 8000;
const light = () => (document.documentElement.dataset.theme === "light" ? "light" : "");

// Os blocos interativos da mesma página trocam números com plan.enviar e plan.receber.
export const createHub = () => ({ data: {}, frames: new Set() });
function share(hub, data) {
  const next = { ...hub.data, ...data };
  if (JSON.stringify(next) === JSON.stringify(hub.data)) return;
  hub.data = next;
  for (const frame of hub.frames) {
    if (frame.isConnected) frame.contentWindow?.postMessage({ shared: next }, location.origin);
    else hub.frames.delete(frame);
  }
}

export const MODELS = {
  "Gráfico": `<div class="card stack">
  <h3>Horas por semana</h3>
  <div class="bars" id="barras"></div>
</div>
<script>
// Troque os nomes e os números.
const dados = { Estudo: 10, Trabalho: 40, Casa: 6, Amigos: 8 };
const maior = Math.max(...Object.values(dados));
document.getElementById("barras").innerHTML = Object.entries(dados).map(([nome, valor]) =>
  \`<div class="bar \${valor === maior ? "best" : ""}"><span>\${nome}<b>\${valor} h</b></span><i style="width:\${valor / maior * 100}%"></i></div>\`).join("");
</script>`,
  "Calculadora": `<div class="two">
  <div class="card stack">
    <label class="field" for="valor">Guardar por mês<output id="valor-t"></output>
      <input type="range" id="valor" min="100" max="5000" step="100" value="500"></label>
    <label class="field" for="meses">Meses<output id="meses-t"></output>
      <input type="range" id="meses" min="1" max="60" value="12"></label>
  </div>
  <div class="card"><p>No fim, você terá</p><div class="big" id="total"></div></div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const reais = (n) => "R$ " + n.toLocaleString("pt-BR");
function calcular() {
  const valor = Number($("valor").value), meses = Number($("meses").value);
  $("valor-t").textContent = reais(valor);
  $("meses-t").textContent = meses;
  $("total").textContent = reais(valor * meses);
}
// Todo controle com id guarda sozinho o último valor.
document.addEventListener("input", calcular);
calcular();
</script>`,
  "Cartões": `<div class="three">
  <div class="card"><h3>Primeiro</h3><b class="medium">R$ 100</b><span class="soft">Explique aqui.</span></div>
  <div class="card"><h3>Segundo</h3><b class="medium">R$ 200</b><span class="soft">Explique aqui.</span></div>
  <div class="card"><h3>Terceiro</h3><b class="medium">R$ 300</b><span class="soft">Explique aqui.</span></div>
</div>`,
};

// `fixed`: página compartilhada, sem edição do código.
export function embed(block, hub, touch, { fixed = false } = {}) {
  // Se o código travou a página da última vez, ele não roda sozinho de novo.
  const mark = `plan-embed-${block.id}`;
  const marked = (on) => {
    try {
      if (on === undefined) return localStorage.getItem(mark) !== null;
      if (on) localStorage.setItem(mark, "1");
      else localStorage.removeItem(mark);
    } catch { /* sem armazenamento */ }
    return false;
  };
  const root = h("div.embed");
  const problem = h("p.late", { hidden: true, role: "status" });
  const stage = h("div");
  let frame;

  const say = (text) => { problem.textContent = text; problem.hidden = !text; };
  function run() {
    say("");
    marked(true);
    frame = h("iframe", { title: "Bloco interativo", src: "frame.html" });
    frame.addEventListener("load", () => {
      frame.contentWindow?.postMessage({
        code: block.code, values: block.values, shared: hub.data, theme: light(),
        area: root.closest("[data-area]")?.dataset.area ?? "",
      }, location.origin);
    }, { once: true });
    hub.frames.add(frame);
    for (const delay of [300, 1000, 3000]) setTimeout(measure, delay);
    stage.replaceChildren(frame);
  }
  const listen = ({ source, origin, data }) => {
    if (!root.isConnected) return stop();
    if (source !== frame?.contentWindow || origin !== location.origin) return undefined;
    const message = data.data ?? {};
    if (data.type === "size" && Number.isFinite(message.height)) {
      marked(false);
      frame.style.height = `${Math.max(24, Math.min(HEIGHT_MAX, message.height))}px`;
    } else if (data.type === "values" && message.values && typeof message.values === "object") {
      block.values = message.values;
      touch();
    } else if (data.type === "share" && message.data && typeof message.data === "object") share(hub, message.data);
    else if (data.type === "error") say(`Erro no código: ${String(message.text).slice(0, 300)}`);
    else if (data.type === "open") {
      // Só abre em resposta a um clique ou toque recente.
      const url = safeUrl(message.url);
      if (url && navigator.userActivation?.isActive !== false) window.open(url, "_blank", "noopener");
    }
    return undefined;
  };
  const theme = new MutationObserver(() => {
    if (!root.isConnected) return stop();
    return frame?.contentWindow?.postMessage({ theme: light() }, location.origin);
  });
  const measure = () => frame?.contentWindow?.postMessage({ measure: true }, location.origin);
  const width = new ResizeObserver(measure);
  const leave = () => marked(false);
  function stop() {
    removeEventListener("message", listen);
    removeEventListener("pagehide", leave);
    theme.disconnect();
    width.disconnect();
    marked(false);
  }

  const code = h("textarea", {
    value: block.code, rows: 16, spellcheck: false, maxLength: CODE_MAX, "aria-label": "Código do bloco",
    oninput: () => { block.code = code.value; touch(); },
    onkeydown: (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      run();
    },
  });
  code.setAttribute("autocapitalize", "off");
  const isModel = () => !code.value.trim() || Object.values(MODELS).includes(code.value);
  const panel = h("div.embed-code", { hidden: true },
    h("div.actions", h("span.muted", "Modelos"), Object.keys(MODELS).map((name) => h("button", {
      type: "button",
      onclick: (event) => {
        // Não troca um código escrito à mão sem perguntar.
        if (!isModel() && !event.target.dataset.sure) {
          event.target.dataset.sure = "1";
          event.target.textContent = `Trocar por ${name}?`;
          return;
        }
        delete event.target.dataset.sure;
        event.target.textContent = name;
        code.value = MODELS[name];
        block.code = code.value;
        block.values = {};
        touch();
        run();
      },
    }, name))),
    code,
    h("div.actions",
      h("button.primary", { type: "button", onclick: run }, "Executar"),
      h("button", { type: "button", onclick: () => edit(false) }, "Fechar código"),
      h("small.muted", "HTML, CSS e JavaScript, sem acesso à internet. Ctrl+Enter executa.")));
  function edit(open = panel.hidden) {
    panel.hidden = !open;
    if (open) code.focus();
  }

  addEventListener("message", listen);
  addEventListener("pagehide", leave);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  width.observe(stage);
  root.append(stage, problem, fixed ? "" : panel);
  if (marked()) {
    stage.append(h("div.actions",
      h("span.muted", "Este código não terminou de abrir da última vez."),
      h("button", { type: "button", onclick: run }, "Executar mesmo assim"),
      !fixed && h("button", { type: "button", onclick: () => edit(true) }, "Editar código")));
  } else run();
  root.edit = edit;
  return root;
}
