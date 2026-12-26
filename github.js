// Sincroniza os registros por um arquivo criptografado em um repositório privado
// do GitHub. Usado pelo computador e pelo celular.
import { InputError, isNewer, sharesIn } from "./core.js";

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const FILE = "plan.json";
export const SHARE_REPO = "plan-compartilhado"; // público, só com páginas criptografadas
const SHARE_FILE = "pagina.json";
const VERSION = 1;
const ROUNDS = 600_000;

// Escrever em um projeto grava a toda hora: junta as mudanças em menos envios.
export const waitFor = (path) => (path.startsWith("projects/") ? 20_000 : undefined);

export class SyncError extends InputError {}

export const toBase64 = (bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
export const fromBase64 = (value) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

async function deriveKey(passphrase, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  return toBase64(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64(salt), iterations: ROUNDS }, base, 256)));
}
const importKey = (key) => crypto.subtle.importKey("raw", fromBase64(key), "AES-GCM", false, ["encrypt", "decrypt"]);

// Bytes soltos, com o vetor inicial na frente.
async function lock(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await importKey(key), bytes))]);
}
const unlock = async (key, bytes) =>
  new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await importKey(key), bytes.slice(12)));

// --- Páginas compartilhadas ---
const fromLink = (key) => key.replaceAll("-", "+").replaceAll("_", "/") + "=";
export const shareUrl = (repo, { id, key }) => `https://${repo.split("/")[0].toLowerCase()}.github.io/plan/ver.html#${id}.${key}`;

export async function readShare(owner, id, key) {
  const load = async (name) => {
    let response;
    try {
      response = await fetch(`${RAW}/${owner}/${SHARE_REPO}/HEAD/${id}/${name}`);
    } catch {
      throw new SyncError("Sem resposta do GitHub. Confira a internet e tente de novo.");
    }
    if (response.status === 404) throw new SyncError("Este link foi desligado ou ainda está sendo preparado.");
    if (!response.ok) throw new SyncError("O GitHub não respondeu como esperado. Tente de novo em alguns minutos.");
    return response;
  };
  const { updated, data } = await (await load(SHARE_FILE)).json();
  let packed;
  try {
    packed = await unlock(fromLink(key), fromBase64(data));
  } catch {
    throw new SyncError("O link está incompleto ou errado. Copie o endereço inteiro.");
  }
  return {
    updated,
    page: JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream("gzip")))),
    openFile: async (file) => unlock(fromLink(key), new Uint8Array(await (await load(file)).arrayBuffer())),
  };
}

async function seal(records, { key, salt }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(records)), new CompressionStream("gzip"));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await importKey(key), packed));
  return JSON.stringify({ plan: VERSION, salt, iv: toBase64(iv), data: toBase64(data) });
}
async function unseal(file, key) {
  let packed;
  try {
    packed = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(file.iv) }, await importKey(key), fromBase64(file.data));
  } catch {
    throw new SyncError("A senha não abre os dados deste repositório.");
  }
  return JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream("gzip"))));
}

// config: { get, set } guarda { repo, token, key, salt, last } neste aparelho.
// merge: recebe os registros remotos, junta com os locais e devolve todos.
// files: imagens deste aparelho { read, write, has, isSent, markSent, forgetSent }.
// create: só o computador pode criar o arquivo; o celular espera por ele.
export function createSync({ config, merge, files, create = false, delay = 2000, api: base = API }) {
  let seen = null; // { etag, sha, records } do último arquivo lido
  let problem = null;
  let shareProblem = null;
  let running = null;
  let again = false;
  let timer;

  async function api({ token }, method, path, { body, etag } = {}) {
    let response;
    try {
      response = await fetch(base + path, {
        method,
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          ...(etag && { "If-None-Match": etag }),
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new SyncError("Sem resposta do GitHub. As mudanças ficam guardadas neste aparelho até a internet voltar.");
    }
    const { status } = response;
    if (status === 401) throw new SyncError("O GitHub não aceitou a chave: ela expirou, foi cancelada ou está incompleta.");
    if (status === 429 || (status === 403 && (response.headers.get("retry-after") || response.headers.get("x-ratelimit-remaining") === "0"))) {
      throw new SyncError("O GitHub pediu para esperar. O Plan tenta de novo em alguns minutos.");
    }
    if (status === 403) throw new SyncError("A chave não tem permissão. Em “Contents”, escolha “Read and write”.");
    if (status >= 500) throw new SyncError("O GitHub está com problemas. O Plan tenta de novo em alguns minutos.");
    return { status, etag: response.headers.get("etag"), data: status === 304 ? null : await response.json().catch(() => ({})) };
  }

  const filePath = ({ repo }) => `/repos/${repo}/contents/${FILE}`;

  // Devolve o arquivo ainda fechado, ou nulo se ele não existe.
  async function readFile(settings, etag) {
    const { status, data, etag: tag } = await api(settings, "GET", filePath(settings), { etag });
    if (status === 304) return { same: true };
    if (status === 404) return null;
    let file;
    try {
      if (status === 200) file = JSON.parse(new TextDecoder().decode(fromBase64(data.content)));
    } catch { /* tratado abaixo */ }
    if (!file?.plan) throw new SyncError(`Não consegui ler o arquivo ${FILE} do repositório.`);
    if (file.plan > VERSION) throw new SyncError("Os dados são de uma versão mais nova. Atualize o Plan neste aparelho.");
    return { file, sha: data.sha, etag: tag };
  }

  // Cada imagem é um arquivo criptografado à parte, enviado uma vez só. O nome
  // leva um pedaço do sal: com outra senha, os arquivos são outros.
  const imagePath = ({ repo, salt }, id) => `/repos/${repo}/contents/imagens/${salt.replace(/\W/g, "").slice(0, 8)}-${id}`;
  const imagesIn = (records) => [...new Set(Object.entries(records).flatMap(([key, { v }]) =>
  (key.startsWith("block:") && v?.type === "image" ? [v.file] : key.startsWith("project:") && v?.cover ? [v.cover] : [])))];

  async function sendImages(settings, records) {
    for (const id of imagesIn(records)) {
      if (await files.isSent(id)) continue;
      const bytes = await files.read(id);
      if (!bytes) continue;
      const { status } = await api(settings, "PUT", imagePath(settings, id), {
        body: { message: "Sincroniza uma imagem", content: toBase64(await lock(settings.key, bytes)) },
      });
      // 422: o arquivo já existe, de um envio anterior.
      if (![200, 201, 422].includes(status)) throw new SyncError(`O GitHub recusou uma imagem (erro ${status}).`);
      await files.markSent(id);
    }
  }
  async function receiveImages(settings, records) {
    for (const id of imagesIn(records)) {
      if (await files.has(id)) continue;
      const { status, data } = await api(settings, "GET", imagePath(settings, id));
      if (status !== 200 || !data.content) continue; // ainda não chegou: tenta na próxima
      try {
        await files.write(id, await unlock(settings.key, fromBase64(data.content)));
        await files.markSent(id);
      } catch (error) {
        console.error("Imagem ilegível:", id, error);
      }
    }
  }

  // As imagens vão antes do texto que fala delas e são baixadas por último.
  async function exchange(settings) {
    const records = await exchangeRecords(settings);
    await receiveImages(settings, records);
    shareProblem = null;
    try {
      await sendShares(settings, records);
    } catch (error) {
      // Um link com problema não atrapalha a sincronização dos dados.
      shareProblem = error instanceof SyncError ? error.message : "Erro ao enviar a página compartilhada.";
      if (!(error instanceof SyncError)) console.error(error);
    }
  }

  // `settings.shared` guarda o que este aparelho já enviou, e `settings.removed`, os links já apagados.
  async function sendShares(settings, records) {
    const root = `/repos/${settings.repo.split("/")[0]}/${SHARE_REPO}`;
    const put = async (path, bytes, sha) => {
      const { status } = await api(settings, "PUT", path, { body: { message: "Atualiza", content: toBase64(bytes), sha } });
      if (status === 404) throw new SyncError(`A chave deste aparelho não tem acesso ao repositório ${SHARE_REPO}.`);
      if (status !== 200 && status !== 201) throw new SyncError(`O GitHub recusou a página compartilhada (erro ${status}).`);
    };
    const drop = async (path, sha) => {
      const { status } = await api(settings, "DELETE", path, { body: { message: "Remove", sha } });
      if (status !== 200 && status !== 404) throw new SyncError(`O GitHub não apagou a página compartilhada (erro ${status}).`);
    };
    const list = async (dir) => {
      const { status, data } = await api(settings, "GET", dir);
      return new Map(status === 200 ? data.map(({ name, sha }) => [name, sha]) : []);
    };
    const shares = sharesIn(records);

    for (const id of shares.flatMap(({ old }) => old)) {
      if (settings.removed?.includes(id)) continue;
      const dir = `${root}/contents/${id}`;
      for (const [name, sha] of await list(dir)) await drop(`${dir}/${name}`, sha);
      settings.removed = [...settings.removed ?? [], id];
    }

    for (const { project, id, key, updated, page } of shares) {
      if (!id || !page || (settings.shared?.[project]?.id === id && settings.shared[project].updated >= updated)) continue;
      const { status, data } = await api(settings, "GET", root);
      if (status !== 200) throw new SyncError(`Crie o repositório público ${SHARE_REPO} e dê acesso a ele na chave deste aparelho.`);
      if (data.private !== false) throw new SyncError(`O repositório ${SHARE_REPO} precisa ser público para o link abrir.`);
      const dir = `${root}/contents/${id}`;
      const found = await list(dir);
      const images = [...new Set(page.blocks.filter(({ type }) => type === "image").map(({ file }) => file))];
      let complete = true;
      for (const file of images) {
        if (found.has(file)) continue;
        const bytes = await files.read(file);
        if (bytes) await put(`${dir}/${file}`, await lock(fromLink(key), bytes));
        else complete = false; // a imagem ainda não chegou a este aparelho
      }
      let newer = false;
      if (found.has(SHARE_FILE)) {
        try {
          const old = await api(settings, "GET", `${dir}/${SHARE_FILE}`);
          newer = JSON.parse(new TextDecoder().decode(fromBase64(old.data.content))).updated >= updated;
        } catch (error) {
          if (error instanceof SyncError) throw error;
        }
      }
      if (!newer) {
        const packed = await pipe(new TextEncoder().encode(JSON.stringify(page)), new CompressionStream("gzip"));
        await put(`${dir}/${SHARE_FILE}`, new TextEncoder().encode(JSON.stringify({ updated, data: toBase64(await lock(fromLink(key), packed)) })), found.get(SHARE_FILE));
        for (const [name, sha] of found) if (name !== SHARE_FILE && !images.includes(name)) await drop(`${dir}/${name}`, sha);
      }
      if (complete) settings.shared = { ...settings.shared, [project]: { id, updated } };
    }
  }

  async function exchangeRecords(settings) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const found = await readFile(settings, seen?.etag);
      if (!found) seen = null;
      else if (!found.same) {
        if (found.file.salt !== settings.salt) throw new SyncError("A senha dos dados foi trocada em outro aparelho. Desconecte e conecte de novo.");
        seen = { etag: found.etag, sha: found.sha, records: await unseal(found.file, settings.key) };
      }
      if (!seen && !create) throw new SyncError("Os dados não estão mais no repositório. Abra o Plan no computador para enviá-los de novo.");
      const remote = seen?.records ?? {};
      const { records } = await merge(remote);
      if (!seen) await files.forgetSent(); // repositório vazio ou refeito
      await sendImages(settings, records);
      if (seen && !Object.entries(records).some(([key, record]) => isNewer(record, remote[key]))) return records;
      const { status, data } = await api(settings, "PUT", filePath(settings), {
        body: { message: "Sincroniza o Plan", content: toBase64(new TextEncoder().encode(await seal(records, settings))), sha: seen?.sha },
      });
      if (status === 200 || status === 201) {
        seen = { etag: null, sha: data.content.sha, records };
        return records;
      }
      // Outro aparelho gravou no meio do caminho: lê de novo e junta.
      if (status !== 409 && status !== 422) throw new SyncError(`O GitHub recusou a gravação (erro ${status}).`);
      seen = null;
    }
    throw new SyncError("Outro aparelho está sincronizando agora. O Plan tenta de novo em alguns minutos.");
  }

  function sync() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        const settings = await config.get();
        if (!settings) return;
        try {
          await exchange(settings);
          problem = null;
          // Não regrava uma conexão desfeita enquanto a troca acontecia.
          if ((await config.get())?.token === settings.token) await config.set({ ...settings, last: Date.now() });
        } catch (error) {
          problem = error instanceof SyncError ? error.message : "Erro ao sincronizar.";
          if (!(error instanceof SyncError)) console.error(error);
        }
      } while (again);
    })().finally(() => { running = null; });
    return running;
  }

  return {
    sync,
    soon(wait = delay) {
      clearTimeout(timer);
      timer = setTimeout(sync, wait);
      timer.unref?.();
    },
    async status() {
      const settings = await config.get();
      return settings ? { connected: true, repo: settings.repo, last: settings.last ?? null, problem, shareProblem,
        shared: Object.fromEntries(Object.entries(settings.shared ?? {}).map(([project, { updated }]) => [project, updated])) } : { connected: false };
    },

    async connect({ repo, token, passphrase } = {}) {
      repo = String(repo ?? "").trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, "");
      token = String(token ?? "").trim();
      passphrase = String(passphrase ?? "");
      if (!/^[\w-]+\/[\w.-]+$/.test(repo)) throw new SyncError("Escreva o repositório como usuário/plan-dados.");
      if (!/^\w{20,}$/.test(token)) throw new SyncError("Cole a chave inteira. Ela começa com github_pat_.");
      if (passphrase.length < 12) throw new SyncError("Use uma senha com pelo menos 12 caracteres.");
      const { status, data } = await api({ token }, "GET", `/repos/${repo}`);
      if (status !== 200) throw new SyncError("Repositório não encontrado. Confira o nome e se a chave tem acesso a ele.");
      if (data.private !== true) throw new SyncError("Este repositório é público. Use um repositório privado para os dados.");
      const settings = { repo, token };
      const found = await readFile(settings);
      if (!found && !create) throw new SyncError("Ainda não há dados aqui. Conecte primeiro o Plan do computador.");
      settings.salt = found?.file.salt ?? toBase64(crypto.getRandomValues(new Uint8Array(16)));
      settings.key = await deriveKey(passphrase, settings.salt);
      if (found) await unseal(found.file, settings.key);
      await running;
      seen = null;
      await files.forgetSent();
      await exchange(settings);
      problem = null;
      await config.set({ ...settings, last: Date.now() });
    },

    async disconnect() {
      clearTimeout(timer);
      await config.set(null);
      await running;
      seen = null;
      problem = null;
    },
  };
}
