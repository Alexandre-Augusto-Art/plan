import { icon } from "./icons.js";
import { change, state, tryChange } from "./state.js";
import { cardTitle, h, pageHeader } from "./ui.js";

const NEW_TOKEN = "https://github.com/settings/personal-access-tokens/new?name=Plan&description=Sincronizar+o+Plan&expires_in=366&contents=write";

// `phone`: o celular só entra em dados que o computador já enviou.
export function syncForm({ phone, connect }) {
  const field = (name, label, props) => h("label", h("span", label),
    h("input", { name, required: true, "data-key": `sync-${name}`, autocomplete: "off", spellcheck: false, ...props }));
  const error = h("p.error", { role: "alert" });
  const button = h("button.primary", { type: "submit" }, "Conectar");
  return h("form", {
    onsubmit: async (event) => {
      event.preventDefault();
      const { again, ...values } = Object.fromEntries(new FormData(event.target));
      error.textContent = "";
      if (!phone && again !== values.passphrase) {
        error.textContent = "As duas senhas estão diferentes.";
        return;
      }
      button.disabled = true;
      button.textContent = "Conectando…";
      try {
        await connect(values);
      } catch (problem) {
        error.textContent = problem.message;
        button.disabled = false;
        button.textContent = "Conectar";
      }
    },
  },
  field("repo", "Repositório dos dados", { placeholder: "usuario/plan-dados", autocapitalize: "none" }),
  field("token", "Chave de acesso do GitHub", { type: "password", placeholder: "github_pat_…" }),
  field("passphrase", phone ? "Senha dos dados (a mesma do computador)" : "Senha dos dados (12 caracteres ou mais)", { type: "password", minLength: 12 }),
  !phone && field("again", "Repita a senha dos dados", { type: "password" }),
  !phone && h("p.muted", "Anote esta senha. Ela não pode ser recuperada, e o celular vai pedir a mesma."),
  error,
  h("div.actions", button, h("a.button", { href: NEW_TOKEN, target: "_blank", rel: "noopener" }, "Criar chave no GitHub")));
}

export const guideLink = () => h("p", h("a", { href: "guia-celular.html", target: "_blank" }, "Como preparar o GitHub e o celular, passo a passo"));

export function syncView() {
  const { connected, repo, last, problem } = state.sync;
  const phone = !state.google;
  return [
    pageHeader("sync", "Sincronizar", connected ? "Computador e celular com os mesmos dados." : "Use o Plan também no celular, mesmo sem internet."),
    connected
      ? h("section.card.narrow", cardTitle("sync", "Conectado ao GitHub"),
        problem ? h("p.late", { role: "alert" }, problem) : h("p", "Tudo certo com a última sincronização."),
        h("p.muted", last ? `Sincronizado em ${new Date(last).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.` : "Ainda não sincronizou."),
        h("p.muted", "Dados criptografados em ", h("a", { href: `https://github.com/${repo}`, target: "_blank", rel: "noopener" }, repo), "."),
        guideLink(),
        h("div.actions",
          h("button.primary", { type: "button", "data-key": "sync-now", onclick: async (event) => {
            event.target.disabled = true;
            await tryChange("POST", "sync");
          } }, icon("sync"), "Sincronizar agora"),
          h("button.danger", { type: "button", onclick: (event) => {
            if (event.target.dataset.sure) return tryChange("DELETE", "sync");
            event.target.dataset.sure = "1";
            event.target.textContent = "Desconectar mesmo?";
          } }, "Desconectar")),
        h("p.muted", "Desconectar apaga a chave deste aparelho. As tarefas e os eventos continuam nele e no GitHub."))
      : h("section.card.narrow", cardTitle("link", "Conectar ao GitHub"),
        h("p", "Os dados saem daqui criptografados: o GitHub guarda, mas não consegue ler."),
        guideLink(),
        syncForm({ phone, connect: (values) => change("PUT", "sync", values) })),
  ];
}
