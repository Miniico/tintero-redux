import index from "./project-index.js";
import activityIndex from "./project-activity-index.js";
import {renderWorkspacePanel} from "./workspace-panel.js";
import {api, h} from "./lib.js";
import {t} from "./i18n.js";

function elem(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = t(text);
  if (cls) e.className = cls;
  return e;
}
function detail(title, text) {
  const d = elem("details");
  d.append(elem("summary", title), elem("pre", text, "project-text"));
  return d;
}
function activityViewer(chat) {
  const id = chat.id.slice("codex-".length);
  const meta = activityIndex[id];
  if (!meta?.pages) return null;
  const panel = elem("details");
  panel.append(elem("summary", "Actividad de Codex · " + meta.records + " registros"));
  const area = elem("div");
  const next = elem("button", "Cargar siguiente página", "btn");
  let page = 0;
  next.onclick = async () => {
    next.disabled = true;
    try {
      const records = (await import("./activity-" + id + "-" + page + ".js")).default;
      for (const record of records) {
        const row = elem("details");
        row.append(elem("summary", record.type + " · " + (record.tool || record.status || record.id || "")));
        row.addEventListener("toggle", () => {
          if (row.open && row.children.length === 1) row.append(elem("pre", JSON.stringify(record, null, 2), "project-text"));
        });
        area.append(row);
      }
      page++;
      next.hidden = page >= meta.pages;
    } catch (error) {
      area.append(elem("p", "No se pudo cargar: " + error.message));
    } finally { next.disabled = false; }
  };
  panel.append(area, next);
  return panel;
}
export function mount(root, {openConversation, openBoard, hasWorkspace, onProjectsChanged}) {
  root.classList.add("project-page");
  const nav = elem("nav", undefined, "project-library");
  nav.setAttribute("aria-label", "Biblioteca de proyectos");
  nav.append(elem("h2", "Biblioteca"));
  const selected = elem("div", undefined, "project-selection");
  const name = h("input", {required: true, maxlength: 60, pattern: "[A-Za-z0-9_\\-]+", "aria-label": "Nombre del proyecto"});
  const path = h("input", {required: true, "aria-label": "Carpeta del proyecto"});
  const message = h("p", {role: "status"});
  const submit = h("button", {type: "submit", class: "btn primary"}, "Autorizar carpeta");
  const register = h("details", {class: "company-note"}, h("summary", null, "Añadir proyecto"),
    h("form", {class: "company-form", onsubmit: async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const id = name.value.trim();
        await api("api/local-projects", {method: "POST", body: {op: "register", name: id, path: path.value.trim()}});
        addLocal(id);
        onProjectsChanged();
        await load(id);
        message.textContent = "";
        register.open = false;
      } catch (error) { message.textContent = error.message; }
      finally { submit.disabled = false; }
    }}, h("label", null, "Nombre del proyecto", name), h("label", null, "Ruta absoluta de la carpeta", path), submit, message));
  root.append(nav, selected);
  nav.append(register);
  let current, project;
  const imported = new Set(index.map(item => item.id));
  const buttons = new Map(index.map((item) => {
    const button = elem("button", item.id, "project-choice");
    button.type = "button";
    button.append(elem("small", `${item.chats} ${item.chats === 1 ? "chat" : "chats"} · ${item.memory} en memoria`));
    button.onclick = () => load(item.id);
    nav.append(button);
    return [item.id, button];
  }));
  function addLocal(id) {
    if (buttons.has(id)) return;
    const button = elem("button", id, "project-choice");
    button.type = "button";
    button.onclick = () => load(id);
    buttons.set(id, button);
    nav.append(button);
  }
  async function load(id) {
    current = id;
    for (const [key, button] of buttons) button.setAttribute("aria-pressed", String(key === id));
    selected.replaceChildren(elem("p", "Cargando proyecto…"));
    try {
      const loaded = imported.has(id) ? (await import("./project-" + id + ".js")).default :
        {id, instructions: "", memory: [], chats: []};
      if (current !== id) return;
      project = loaded;
      draw();
    } catch {
      if (current === id) selected.replaceChildren(elem("p", "No se pudo abrir el archivo de este proyecto."));
    }
  }
  function draw() {
    const heading = elem("header", undefined, "project-selection-heading");
    const start = elem("button", "Conversar con Inés", "btn primary");
    const board = elem("button", "Tablero", "btn");
    board.classList.add("project-board-link");
    board.hidden = !hasWorkspace(project.id);
    start.onclick = () => openConversation(project, null, contextFor(project, null));
    board.onclick = () => openBoard(project.id);
    heading.append(elem("h2", project.id), start, board);
    const info = elem("div", undefined, "project-selection-body");
    renderWorkspacePanel(info, project.id, project.instructions);
    info.append(detail("Instrucciones del proyecto", project.instructions || "Sin instrucciones específicas."));
    if (project.memory.length) {
      const memory = elem("details");
      memory.append(elem("summary", `Memoria importada · ${project.memory.length}`));
      for (const item of project.memory) memory.append(detail(item.title, item.content + "\n\nRuta: " + (item.path || "")));
      info.append(memory);
    }
    const conversations = elem("section", undefined, "project-conversations");
    conversations.append(elem("h3", "Conversaciones importadas"));
    for (const chat of project.chats) conversations.append(chatDetails(project, chat, openConversation));
    if (!project.chats.length) conversations.append(elem("p", "Este proyecto no tiene conversaciones importadas.", "muted"));
    selected.replaceChildren(heading, info, conversations);
  }
  if (index.length) load(index[0].id);
  else selected.append(elem("p", "Añade una carpeta para empezar a trabajar en un proyecto."));
  api("api/local-projects").then(entries => {
    for (const entry of entries.filter(item => item.available)) addLocal(entry.name);
    if (!current && buttons.size) load(buttons.keys().next().value);
  }).catch(error => { message.textContent = error.message; });
  return {
    refresh() {
      const board = selected.querySelector(".project-board-link");
      if (board && project) board.hidden = !hasWorkspace(project.id);
    },
    select(id) { if (buttons.has(id) && id !== current) load(id); },
  };
}
function chatDetails(project, chat, openConversation) {
    const d = elem("details", undefined, "project-chat");
    d.append(elem("summary", chat.source + " · " + chat.title));
    let built = false;
    d.addEventListener("toggle", () => {
      if (!d.open || built) return;
      built = true;
      const b = elem("button", "Continuar con Inés", "btn");
      b.onclick = () => openConversation(project, chat, contextFor(project, chat));
      d.append(b, elem("p", chat.workspace || ""));
      if (chat.metadata) d.append(detail("Datos de la conversación", JSON.stringify(chat.metadata, null, 2)));
      if (chat.source === "Codex") {
        const activity = activityViewer(chat);
        if (activity) d.append(activity);
      }
      for (const m of chat.messages) {
        d.append(elem("h4", (m.role === "user" ? "Usuario" : "Asistente") + (m.at ? " · " + m.at : "")));
        d.append(elem("pre", m.content, "project-text"));
        if (m.details) d.append(detail("Actividad registrada", JSON.stringify(m.details, null, 2)));
      }
    });
    return d;
}
function contextFor(project, source) {
  const info = [`Proyecto ${project.id}`, "Instrucciones guardadas\n" + project.instructions.slice(0, 2700),
    "Memoria importada\n" + project.memory.map(m => m.title + "\n" + m.content).join("\n\n").slice(0, source ? 1150 : 3150)];
  if (source) info.push("Conversación de origen · " + source.title + "\n" +
    source.messages.slice(-8).map(m => m.role + ": " + m.content).join("\n\n").slice(-2150));
  return info.join("\n\n").slice(0, 6200);
}
