// Janela "Compartilhar" de um projeto.
import { SHARE_REPO, shareUrl } from "./github.js";
import { change, refresh, request, state } from "./state.js";
import { h, toast } from "./ui.js";

const find = (id) => state.projects.find((project) => project.id === id);
const isSent = (id) => (state.sync.shared?.[id] ?? 0) >= find(id).updated;

// Envia agora e devolve o que deu errado, ou nulo.
async function send(id) {
  await request("POST", "sync");
  await refresh();
  if (isSent(id)) return null;
  return state.sync.problem ?? state.sync.shareProblem ?? "O envio ainda não terminou. Tente de novo em instantes.";
}

export function openShare(id, flush) {
  const dialog = document.querySelector("dialog");
  const error = h("p.error", { role: "alert" });
  const body = h("div.share");
  const run = (work) => async (event) => {
    const button = event.target;
    const label = button.textContent;
    error.textContent = "";
    button.disabled = true;
    button.textContent = "Aguarde…";
    try {
      await work();
    } catch (problem) {
      error.textContent = problem.message;
    }
    button.disabled = false;
    button.textContent = label;
  };
  const close = h("button", { type: "button", onclick: () => dialog.close() }, "Fechar");
  const show = (...parts) => body.replaceChildren(...parts.filter(Boolean));
  const draw = () => {
    const { share } = find(id);
    if (!state.sync.connected) {
      return show(h("p", "Para compartilhar, conecte primeiro este aparelho em ", h("a", { href: "#sincronizar", onclick: () => dialog.close() }, "Sincronizar"), "."),
        h("div.actions", h("span.spacer"), close));
    }
    if (!share) {
      const owner = state.sync.repo.split("/")[0];
      return show(
        h("p", "Cria um link para ver esta página sem conta e sem poder editar. Quem tiver o link vê tudo o que está nela, inclusive os valores."),
        h("details", h("summary", "Preparar na primeira vez"),
          h("ol",
            h("li", h("a", { href: `https://github.com/new?name=${SHARE_REPO}&visibility=public`, target: "_blank", rel: "noopener" }, "Crie o repositório"), " ", h("strong", SHARE_REPO), " em ", h("strong", owner), ", marcado como ", h("strong", "Public"), "."),
            h("li", "Abra ", h("a", { href: "https://github.com/settings/personal-access-tokens", target: "_blank", rel: "noopener" }, "suas chaves"), ", edite a chave deste aparelho e, em ", h("strong", "Repository access"), ", acrescente ", h("strong", SHARE_REPO), ". A chave continua a mesma."),
            h("li", "Volte aqui e crie o link."))),
        error,
        h("div.actions", h("span.spacer"), close, h("button.primary", { type: "button", onclick: run(async () => {
          await flush();
          await change("POST", `projects/${id}/share`);
          const problem = await send(id);
          if (problem) {
            await change("DELETE", `projects/${id}/share`); // sem envio, não há link
            throw new Error(problem);
          }
          draw();
        }) }, "Criar link")));
    }
    const link = h("input", { value: shareUrl(state.sync.repo, share), readOnly: true, "aria-label": "Link da página", onfocus: () => link.select() });
    return show(
      h("p", "Quem tiver este link vê a página, sem poder editar. Suas mudanças aparecem para eles em alguns minutos."),
      link,
      !isSent(id) && h("p.muted", state.sync.shareProblem ?? "Há mudanças que ainda não foram enviadas."),
      error,
      h("div.actions",
        h("button.danger", { type: "button", onclick: run(async () => {
          await change("DELETE", `projects/${id}/share`);
          await request("POST", "sync");
          await refresh();
          draw();
          const problem = state.sync.problem ?? state.sync.shareProblem;
          toast(problem ? `O link será desligado no próximo envio. ${problem}` : "Link desligado. Ele para de abrir em alguns minutos.");
        }) }, "Desligar link"),
        h("span.spacer"),
        !isSent(id) && h("button", { type: "button", onclick: run(async () => {
          await flush();
          const problem = await send(id);
          if (problem) throw new Error(problem);
          draw();
        }) }, "Enviar agora"),
        close,
        h("button.primary", { type: "button", onclick: async () => {
          try {
            await navigator.clipboard.writeText(link.value);
            toast("Link copiado");
            dialog.close();
          } catch {
            link.focus();
            error.textContent = "Não consegui copiar sozinho. O link está selecionado: copie com Ctrl+C.";
          }
        } }, "Copiar link")));
  };
  draw();
  dialog.replaceChildren(h("h2", "Compartilhar projeto"), body);
  dialog.setAttribute("aria-label", "Compartilhar projeto");
  dialog.showModal();
}
