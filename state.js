import { toast } from "./ui.js";

export let state = null;
let render = () => {};
export const onState = (fn) => { render = fn; };
export const rerender = () => render();

// No computador, os pedidos vão para o servidor do Plan. O celular troca esta
// função por outra que usa os dados guardados no próprio aparelho.
let backend = async (method, path, body) => {
  let response;
  try {
    response = await fetch("/api/" + path, { method, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("O Plan está desligado. Abra o “Abrir Plan” e tente de novo.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
};
export const setBackend = (fn) => { backend = fn; };
export const request = (...args) => backend(...args);

let shown;
export async function refresh({ onlyIfChanged = false } = {}) {
  const next = await request("GET", "state");
  const text = JSON.stringify(next);
  if (onlyIfChanged && text === shown) return;
  shown = text;
  state = next;
  state.items.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, "pt-BR"));
  render();
}

export async function change(method, path, body) {
  const result = await request(method, path, body);
  await refresh();
  return result;
}

// Para cliques simples: mostra o erro e volta a tela ao que está salvo.
export async function tryChange(...args) {
  try {
    return await change(...args);
  } catch (error) {
    toast(error.message);
    render();
    return null;
  }
}
