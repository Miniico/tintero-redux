import {api} from "./lib.js";
import {t} from "./i18n.js";

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = t(text);
  if (cls) node.className = cls;
  return node;
}
const request = (op, args = {}) => api("api/local-projects", {method: "POST", body: {op, ...args}});

export async function renderWorkspacePanel(container, project, instructions) {
  const panel = el("section");
  panel.append(el("h2", "Archivos locales"));
  const status = el("p", "Cargando…");
  panel.append(status);
  container.append(panel);
  let entries;
  try { entries = await api("api/local-projects"); }
  catch { status.textContent = "Reinicia Tintero Redux para activar el panel local."; return; }
  const entry = entries.find(x => x.name === project);
  const path = el("input");
  path.type = "text";
  path.placeholder = "C:\\ruta\\del\\proyecto";
  path.setAttribute("aria-label", "Carpeta del proyecto");
  const bind = el("button", entry ? "Cambiar carpeta autorizada" : "Autorizar carpeta", "btn");
  const form = el("details");
  form.append(el("summary", "Configurar carpeta"), path, bind);
  panel.append(form);
  bind.onclick = async () => {
    try { await request("register", {name: project, path: path.value.trim()}); await refresh(); form.open = false; }
    catch (e) { status.textContent = e.message; }
  };
  const body = el("div");
  panel.append(body);
  async function refresh() {
    const all = await api("api/local-projects");
    const current = all.find(x => x.name === project);
    body.replaceChildren();
    if (!current?.available) { status.textContent = "Sin carpeta autorizada. Configúrala para consultar archivos."; return; }
    status.textContent = current.path + " · solo lectura";
    path.value = current.path;
    const chat = el("button", "Abrir chat con acceso a estos archivos", "btn primary");
    chat.onclick = async () => {
      const {useProject} = await import("./chat.js");
      useProject(project, "Proyecto local autorizado: " + project +
        ". Usa las herramientas workspace__list_files, workspace__read_file y workspace__search para consultar su código actual. " +
        "El acceso es de solo lectura.\n\nInstrucciones guardadas:\n" + (instructions || "").slice(0, 6000), true);
      location.hash = "chat";
    };
    const remove = el("button", "Desautorizar carpeta", "btn");
    remove.onclick = async () => { await request("remove", {name: project}); await refresh(); };
    const files = el("div"), preview = el("div");
    const more = el("button", "Más archivos", "btn");
    let offset = 0;
    async function page() {
      const data = await request("list_files", {name: project, offset, limit: 100});
      for (const file of data.files) {
        const b = el("button", file, "btn small");
        b.onclick = async () => {
          try {
            const result = await request("read_file", {name: project, path: file, limit: 6000});
            preview.replaceChildren(el("h3", file), el("pre", result.text, "project-text"));
            const attach = el("button", "Abrir chat con este fragmento", "btn");
            attach.onclick = async () => {
              const {useProject} = await import("./chat.js");
              useProject(project, "Proyecto local " + project + "\nArchivo " + file + "\n" + result.text +
                "\nUsa workspace__read_file para continuar leyendo.", true);
              location.hash = "chat";
            };
            preview.append(attach);
          } catch (e) { preview.replaceChildren(el("p", e.message)); }
        };
        files.append(b);
      }
      offset = data.next;
      more.hidden = offset === null;
    }
    more.onclick = () => page().catch(e => { status.textContent = e.message; });
    const tree = el("details");
    tree.append(el("summary", "Explorar archivos"), files, more, preview);
    body.append(chat, remove, tree);
    try { await page(); } catch (e) { status.textContent = e.message; }
  }
  try { await refresh(); } catch (e) { status.textContent = e.message; }
}
