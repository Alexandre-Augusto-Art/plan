// Imagens dos projetos: reduz antes de guardar e mostra a partir dos dados.
import { FILE_MAX } from "./core.js";
import { fromBase64, toBase64 } from "./github.js";
import { request } from "./state.js";
import { h } from "./ui.js";

const SIDE_MAX = 1600;
const urls = new Map();

export function imageUrl(id) {
  if (!urls.has(id)) {
    urls.set(id, request("GET", `files/${id}`).then(({ data }) => {
      if (!data) throw new Error("ausente");
      const bytes = fromBase64(data);
      return URL.createObjectURL(new Blob([bytes], { type: bytes[0] === 0xff ? "image/jpeg" : "image/webp" }));
    }).catch(() => {
      urls.delete(id); // pode chegar na próxima sincronização
      return null;
    }));
  }
  return urls.get(id);
}

// Enquanto a imagem não chega de outro aparelho, tenta de novo.
export function image(id, alt = "") {
  const holder = h("span.picture");
  const show = async () => {
    const url = await imageUrl(id);
    if (url) return holder.replaceChildren(h("img", { src: url, alt }));
    holder.replaceChildren(h("span.muted", "Esta imagem ainda não chegou a este aparelho."));
    setTimeout(() => { if (holder.isConnected) show(); }, 5000);
  };
  show();
  return holder;
}

const toBlob = (canvas, type, quality) => new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });

export async function saveImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Não consegui abrir esta imagem. Use JPG, PNG ou WebP.");
  }
  let scale = Math.min(1, SIDE_MAX / Math.max(bitmap.width, bitmap.height));
  let blob;
  for (let quality = 0.85; ; quality -= 0.1) {
    const canvas = h("canvas", { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await toBlob(canvas, "image/webp", quality);
    if (blob?.type !== "image/webp") { // o Safari não grava WebP
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      blob = await toBlob(canvas, "image/jpeg", quality);
    }
    if (blob && blob.size <= FILE_MAX) break;
    if (quality < 0.5) throw new Error("Esta imagem é grande demais.");
    scale *= 0.8;
  }
  bitmap.close();
  const id = crypto.randomUUID();
  await request("PUT", `files/${id}`, { data: toBase64(new Uint8Array(await blob.arrayBuffer())) });
  return id;
}
