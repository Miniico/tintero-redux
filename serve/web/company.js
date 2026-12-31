import {S, api, copy, h} from "./lib.js";
import {render as markdown} from "./md.js";
import roster from "./company-roster.js";
import {openCommit} from "./company-git.js";
import {openApprovals} from "./company-approvals.js";
import {editProfile} from "./company-profile.js";
import {officePanel} from "./company-office.js";
import {createMeeting} from "./company-meeting.js";
import {createBoard, editAlertList} from "./company-board.js";
import {agreementsFromMinutes, openMemory} from "./company-memory.js";
import {mount as mountProjects} from "./projects.js";
import {contextSources, openContext} from "./company-context.js";

const {lead, staff} = roster;
const people = new Map(staff.map(person => [person.id, person]));
const personFor = id => people.get(id) || lead;
const firstName = person => person.name.split(" ")[0];

const storage = "tintero.company.conversations";
const textLimit = 3500;
let ui, run = null, project = "", chats = {}, image = null, conversationId = "", view = "conversacion";
let owner = {name: "Dirección", role: "Responsable del estudio", preferences: ""}, profileReady = false;
let roomOpen = false, boardOpen = false;
let inbox = [], inboxError = "", activeAgent = "", recipient = "", inboxFilter = "all";
let lastConnection, projectsReady = false, projectsLoading = false;
const views = [["conversacion", "Conversación", "#company"], ["oficina", "Oficina", "#company/oficina"],
  ["encargos", "Encargos", "#company/encargos"], ["proyectos", "Proyectos", "#company/proyectos"]];
try { ({project, conversationId, recipient = ""} = JSON.parse(localStorage.getItem("tintero.company.selection")) || {project, conversationId}); } catch {}
try { chats = JSON.parse(localStorage.getItem(storage)) || {}; } catch {}
for (const group of Object.values(chats)) {
  for (const saved of group) {
    for (const turn of saved.turns) {
      if (!turn.runId && turn.state === "Inés está preparando la respuesta.") {
        turn.state = "Conversación interrumpida al cerrar o recargar.";
        for (const job of turn.tasks || []) {
          if (job.state === "Trabajando" || job.state === "En cola") job.state = "Detenido";
        }
      }
    }
  }
}

function conversations() { return chats[project] ||= []; }
function conversation() { return conversations().find(item => item.id === conversationId); }
function history() { return conversation()?.turns || []; }
function go(next) {
  view = next;
  const hash = views.find(([key]) => key === next)[2];
  if (location.hash !== hash) location.hash = hash;
}

function hasWorkspace(id) {
  return [...ui.select.options].some(option => option.value === id);
}

function fromProject(item, source, context) {
  if (run) { ui.projectStatus.textContent = "Espera a que termine el encargo actual."; return; }
  project = hasWorkspace(item.id) ? item.id : "";
  ui.select.value = project;
  const id = crypto.randomUUID();
  conversations().unshift({id, title: item.id + (source ? " · " + source.title : ""), recipient: "", turns: [],
    importedContext: context, importedProject: item.id});
  ui.prepareChanges.checked = false;
  go("conversacion");
  selectConversation(id);
}

function selectConversation(id) {
  conversationId = id || "";
  recipient = conversation()?.recipient || "";
  clearImage();
  updateStatus(history().at(-1)?.status === "partial" ? history().at(-1).state : "");
  persist();
  render();
  watchLast();
}
function openEmployee(id) {
  if (run) return;
  conversationId = conversations().find(item => (item.recipient || "") === id)?.id || "";
  recipient = id;
  clearImage();
  updateStatus(history().at(-1)?.status === "partial" ? history().at(-1).state : "");
  go("conversacion");
  persist();
  render();
  watchLast();
  ui.input.focus();
}
function persist() {
  try {
    localStorage.setItem(storage, JSON.stringify(chats));
    localStorage.setItem("tintero.company.selection", JSON.stringify({project, conversationId, recipient}));
  } catch {}
}
function updateStatus(status) { ui.status.textContent = status; }
function appendReport(parent, text) {
  const content = h("div", {class: "md company-report"});
  content.append(markdown(text));
  parent.append(content);
}
function note(label, text) {
  const details = h("details", {class: "company-note"}, h("summary", null, label));
  if (text) appendReport(details, text);
  return details;
}

function showMemory(draft) {
  openMemory({project, draft, request: (op, fields) => callRun(op, undefined, fields), openSource: run ? null : openSaved});
}

function rememberTurn(turn) {
  const isActa = turn.meeting?.length && turn.synthesisSaved;
  const social = turn.tasks?.length && turn.tasks.every(task => task.social);
  const text = isActa ? agreementsFromMinutes(turn.answer)
    : social ? `${turn.prompt}\n\n${turn.answer || ""}` : turn.answer || turn.prompt;
  showMemory({text: text.slice(0, 1000), sourceRun: turn.runId, project: social ? "" : project});
}

function recoveryCard(turn) {
  const saved = turn.recovery;
  const box = h("section", {class: "company-joint-review"}, h("h4", null, "Inés · Recuperación del encargo"));
  if (saved) {
    box.append(h("p", null, saved.message),
      h("p", {class: "company-role"}, "Última fase · " + saved.phase + " · Entregas conservadas · " + saved.retained));
    const activity = {reading: "Consulta en curso", writing: "Respuesta en curso", workspace: "Preparación de la copia",
      checks: "Comprobaciones de los cambios", retrying: "Reintento en curso"};
    const affected = saved.tasks.filter(task => ["Trabajando", "Interrumpido", "Error", "Bloqueado"].includes(task.state));
    if (affected.length) box.append(h("ul", null, ...affected.map(task => h("li", null,
      personFor(task.agent).name + " · " + (task.error || activity[task.activity] || task.state),
      task.activityTool && " · " + task.activityTool))));
  }
  if (turn.needsImage) box.append(h("p", {class: "company-role"}, "Adjunta la imagen original para continuar este encargo."));
  if (turn !== history().at(-1) && canResume(turn)) {
    box.append(h("button", {type: "button", class: "btn small", disabled: Boolean(run), onclick: () => resume(turn)},
      "Reanudar este encargo"));
  }
  return box;
}

function render() {
  const speaker = personFor(recipient);
  const first = firstName(speaker);
  const ownerName = owner.role + " " + owner.name;
  ui.ownerButton.textContent = ownerName;
  ui.ownerButton.disabled = !profileReady;
  for (const link of ui.navigation.children) {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const [name, panel] of Object.entries(ui.views)) panel.hidden = name !== view;
  ui.contextBar.hidden = view !== "conversacion" && !(view === "oficina" && roomOpen);
  ui.chatTitle.textContent = "Conversación con " + speaker.name;
  const imported = conversation()?.importedProject;
  ui.chatContext.textContent = imported ? "Contexto importado · " + imported : "";
  ui.chatContext.hidden = !imported;
  ui.input.placeholder = "Escribe un mensaje para " + first + "…";
  ui.input.setAttribute("aria-label", "Mensaje para " + first);
  ui.recipient.value = recipient;
  ui.recipient.disabled = Boolean(run);
  const isAtBottom = ui.thread.scrollHeight - ui.thread.scrollTop - ui.thread.clientHeight < 60;
  ui.thread.replaceChildren();
  if (!history().length) {
    const starter = h("div", {class: "company-empty"},
      h("span", {class: "company-avatar", "aria-hidden": true}, speaker.initials || "IM"),
      h("h2", null, speaker.name),
      h("p", null, recipient ? speaker.role + " · " + speaker.personality :
        "Pídele un análisis, una propuesta o una revisión del equipo."));
    const prompts = recipient ? ["¿Qué revisarías primero en mi proyecto?", "¿Qué te gustaría conseguir en este equipo?"] : project ? [
      "Revisa este proyecto y dime qué priorizarías para la próxima versión.",
      "Pide a Ingeniería y Calidad que revisen el proyecto en paralelo.",
    ] : [
      "Explícame quién forma el equipo y cuándo delegarías.",
      "Pide a Diseño y a Calidad enfoques distintos para revisar una nueva interfaz.",
    ];
    for (const prompt of prompts) {
      starter.append(h("button", {type: "button", class: "btn small", onclick: () => {
        ui.input.value = prompt;
        ui.input.focus();
      }}, prompt));
    }
    ui.thread.append(starter);
  }
  for (const turn of history()) {
    const user = h("article", {class: "company-message company-user"}, h("h3", null, ownerName));
    appendReport(user, turn.prompt);
    if (turn.imageName) user.append(h("p", {class: "company-role"}, "Imagen · " + turn.imageName));
    const reply = h("article", {class: "company-message"}, h("h3", null, personFor(turn.recipient || recipient).name));
    if (turn.answer) {
      appendReport(reply, turn.answer);
      reply.append(h("button", {type: "button", class: "btn small",
        onclick: event => copy(turn.answer, event.currentTarget)}, "Copiar respuesta"));
    }
    else reply.append(h("p", {class: "company-role"}, turn.state));
    if (turn.contextMap) reply.append(h("details", {class: "company-note"},
      h("summary", null, "Fuentes usadas · " + turn.contextMap.tokens + " tokens"), contextSources(turn.contextMap)));
    if (turn.runId && ["done", "partial"].includes(turn.status)) {
      reply.append(h("button", {type: "button", class: "btn small", onclick: () => rememberTurn(turn)},
        turn.meeting?.length ? "Guardar acuerdos" : "Guardar recuerdo"));
    }
    if (turn.recovery || turn.needsImage || (turn !== history().at(-1) && canResume(turn))) reply.append(recoveryCard(turn));
    for (const group of turn.jointReviews || []) {
      const notice = h("section", {class: "company-joint-review"},
        h("h4", null, "Revisión conjunta de Inés"),
        group.files.length > 0 && h("p", null, group.files.map(file => file.path).join(", ")),
        h("div", {class: "md company-review-summary"},
          markdown(group.summary || group.reason || "La revisión conjunta está pendiente.")),
        h("button", {type: "button", class: "btn small",
          onclick: () => openApprovals(personFor, group.proposals[0]?.id)}, "Ver propuestas y pruebas"));
      reply.append(notice);
    }
    if (turn.tasks?.length) {
      const label = turn.tasks.every(task => task.social) ? "Recados de la oficina" : "Delegaciones y conversaciones";
      const log = h("details", {class: "company-note", open: turn === run?.turn},
        h("summary", null, label + " · " + turn.tasks.length));
      for (const item of turn.tasks) {
        const person = personFor(item.agent);
        const details = note(person.name + " · " + item.state, item.text || item.error);
        details.insertBefore(h("p", {class: "company-assignment"}, item.task), details.children[1] || null);
        if (item.tools?.length) details.append(h("p", {class: "company-role"}, "Herramientas · " + [...new Set(item.tools)].join(", ")));
        if (item.proposal) details.append(h("button", {type: "button", class: "btn small",
          onclick: () => openApprovals(personFor, item.proposal)}, "Ver propuesta"));
        for (const id of item.after) {
          const sender = turn.tasks.find(task => task.id === id);
          if (sender?.text) details.append(note(personFor(sender.agent).name + " → " + person.name, sender.text));
        }
        log.append(details);
      }
      reply.append(log);
    }
    ui.thread.append(user, reply);
  }
  const latest = history().at(-1)?.tasks || [];
  const fileAlerts = history().at(-1)?.editAlerts || [];
  ui.editWarnings.hidden = !fileAlerts.length || !["conversacion", "encargos"].includes(view);
  ui.editWarnings.replaceChildren(...(fileAlerts.length ? [h("h3", null, "Inés · Aviso de archivos"),
    editAlertList(fileAlerts, personFor)] : []));
  ui.room.element.hidden = !roomOpen;
  ui.roomToggle.setAttribute("aria-expanded", String(roomOpen));
  ui.roomToggle.textContent = roomOpen ? "Cerrar sala" : "Sala de reuniones";
  if (view === "oficina" && roomOpen) ui.room.render([...history()].reverse().find(turn => turn.meeting?.length), project, Boolean(run));
  ui.board.element.hidden = !boardOpen;
  ui.libraryRoot.hidden = boardOpen;
  ui.boardToggle.setAttribute("aria-expanded", String(boardOpen));
  ui.boardToggle.hidden = !boardOpen;
  if (view === "proyectos" && boardOpen) ui.board.select(project);
  const activityTurn = [...history()].reverse().find(turn => turn.tasks?.length);
  ui.office.hidden = roomOpen;
  ui.roster.hidden = roomOpen;
  ui.officeSize.hidden = roomOpen;
  ui.views.oficina.dataset.layout = roomOpen ? "meeting" : "office";
  if (view === "oficina" && !roomOpen) ui.office.replaceChildren(officePanel(staff, latest, id => {
    activeAgent = id;
    go("encargos");
    loadInbox();
    render();
    ui.activity.querySelector("[data-agent='" + id + "']")?.scrollIntoView({block: "nearest"});
  }, history().at(-1)?.runId, openEmployee, Boolean(run)));
  ui.liveStatus.hidden = !run;
  ui.activity.replaceChildren();
  if (!activityTurn) ui.activity.append(h("p", {class: "company-role"}, "Las asignaciones aparecerán aquí."));
  for (const item of activityTurn?.tasks || []) {
    const person = personFor(item.agent);
    const placement = h("article", {class: "company-card company-activity-item", dataset: {agent: item.agent},
      "data-selected": activeAgent === item.agent ? "true" : null},
      h("p", {class: "company-dept"}, person.department),
      h("h3", null, person.name),
      h("span", {class: "company-state", dataset: {state: item.state}}, item.state),
      h("p", null, item.task));
    for (const id of item.after) {
      const sender = activityTurn.tasks.find(task => task.id === id);
      if (sender) placement.append(note(personFor(sender.agent).name + " → " + person.name,
        sender.text || "Pendiente de entrega."));
    }
    if (item.state === "Trabajando" && item.activity === "reading" && item.activityTool) {
      placement.append(h("p", {class: "company-role"}, "Consultando · " + item.activityTool));
    }
    if (item.state === "Trabajando" && item.activity === "retrying") {
      placement.append(h("p", {class: "company-role"}, "Reintento automático en curso"));
    }
    if (item.state === "Trabajando" && ["workspace", "checks"].includes(item.activity)) {
      placement.append(h("p", {class: "company-role"}, item.activity === "workspace" ? "Creando copia separada" : "Verificando el diff"));
    }
    if (item.proposal) placement.append(h("button", {type: "button", class: "btn small",
      onclick: () => openApprovals(personFor, item.proposal)}, "Ver propuesta"));
    if (item.text || item.error) placement.append(note("Ver entrega", item.text || item.error));
    if (item.toolEvidence?.length) {
      placement.append(h("ul", {class: "company-evidence", "aria-label": "Consultas verificadas"},
        ...item.toolEvidence.map(tool => h("li", null, tool.name,
          h("span", {dataset: {ok: String(tool.ok)}}, tool.ok ? "Correcta" : "Sin confirmar")))));
    } else if (item.tools?.length) {
      placement.append(h("p", {class: "company-role"}, "Herramientas · " + [...new Set(item.tools)].join(", ")));
    }
    ui.activity.append(placement);
  }
  ui.cards.replaceChildren(...staff.map(person => {
    const assignments = latest.filter(item => item.agent === person.id);
    const status = assignments.find(item => item.state === "Trabajando")?.state ||
      assignments.at(-1)?.state || "Disponible";
    return h("article", {class: "company-card"},
      h("div", {class: "company-person"},
        h("span", {class: "company-avatar", "aria-hidden": true}, person.initials),
        h("div", null, h("p", {class: "company-dept"}, person.department),
          h("h2", null, person.name), h("p", {class: "company-role"}, person.role)),
        h("span", {class: "company-state", dataset: {state: status}}, status)),
      h("details", {class: "company-note"},
        h("summary", null, "Perfil"),
        h("p", {class: "company-role"}, person.personality),
        h("dl", {class: "company-profile"},
          h("dt", null, "Meta"), h("dd", null, person.goal),
          h("dt", null, "Ambición"), h("dd", null, person.ambition))),
      h("button", {type: "button", class: "btn small", disabled: Boolean(run), onclick: () => openEmployee(person.id)},
        "Hablar con " + firstName(person)));
  }));
  const last = history().at(-1);
  ui.resume.hidden = Boolean(run) || !canResume(last);
  ui.resume.textContent = retryable(last) ? "Reintentar tareas fallidas" : "Reanudar encargo";
  ui.send.disabled = Boolean(run);
  ui.stop.hidden = !run;
  ui.select.disabled = Boolean(run);
  ui.conversations.disabled = Boolean(run);
  ui.conversations.replaceChildren(h("option", {value: ""}, "Nueva conversación"),
    ...conversations().map(item => h("option", {value: item.id}, item.title)));
  ui.conversations.value = conversationId;
  ui.input.disabled = Boolean(run);
  ui.attach.disabled = Boolean(run);
  ui.remote.disabled = Boolean(run);
  ui.prepareChanges.disabled = Boolean(run) || !project;
  ui.git.disabled = Boolean(run) || !project;
  ui.exportReport.disabled = Boolean(run) || !last?.answer;
  if (view === "encargos") renderInbox();
  if (isAtBottom) ui.thread.scrollTop = ui.thread.scrollHeight;
}

async function loadProjects() {
  if (projectsLoading) return;
  projectsLoading = true;
  try {
    const entries = await api("api/local-projects");
    ui.select.replaceChildren(h("option", {value: ""}, "Conversación general"),
      ...entries.filter(p => p.available).map(p => h("option", {value: p.name}, p.name)));
    if ([...ui.select.options].some(option => option.value === project)) ui.select.value = project;
    else { project = ""; conversationId = ""; recipient = ""; }
    ui.library?.refresh();
    projectsReady = true;
    render();
    watchLast();
  } catch {
    updateStatus("El panel de archivos locales no está disponible.");
  } finally { projectsLoading = false; }
}

function attachment(file) {
  if (!file?.type.startsWith("image/")) return;
  if (!S.health?.images) { updateStatus("Abre Tintero Redux con el perfil de visión para adjuntar imágenes."); return; }
  if (file.size > 8 * 1024 * 1024) { updateStatus("Selecciona una imagen de hasta 8 MB."); return; }
  const reader = new FileReader();
  reader.onload = () => {
    if (run) return;
    image = {name: file.name || "Imagen pegada", url: reader.result};
    ui.attachment.replaceChildren(h("img", {src: image.url, alt: "", class: "company-image-preview"}),
      h("span", null, image.name),
      h("button", {type: "button", class: "btn small", onclick: clearImage}, "Quitar"));
  };
  reader.onerror = () => updateStatus("No se pudo leer la imagen.");
  reader.readAsDataURL(file);
}

function clearImage() {
  image = null;
  ui.attachment.replaceChildren();
}

const callRun = (op, id, fields = {}) => api("api/company/run", {method: "POST", body: {op, id, ...fields}});
const ACTIVE = new Set(["running", "stopping"]);
const STATE_NAMES = {running: "En curso", stopping: "Deteniendo", paused: "Interrumpido · Recuperable", done: "Terminado",
  partial: "Con tareas pendientes", error: "Interrumpido", stopped: "Detenido"};
const retryable = turn => ["done", "partial"].includes(turn?.status) &&
  turn.tasks?.some(item => ["Error", "Bloqueado"].includes(item.state));
const canResume = turn => Boolean(turn?.runId && (retryable(turn) || ["paused", "error", "disconnected"].includes(turn.status)));

function renderInbox() {
  const attention = entry => ["partial", "paused", "error"].includes(entry.status) || entry.completed < entry.tasks && entry.status === "done";
  const shown = inboxFilter === "attention" ? inbox.filter(attention) : inbox;
  const rows = shown.map(entry => h("button", {type: "button", class: "company-inbox-entry", disabled: Boolean(run),
    onclick: () => openSaved(entry)}, h("strong", null, entry.title),
    h("span", null, (entry.project || "General") + " · " + (STATE_NAMES[entry.status] || entry.status)),
    entry.status === "paused" && entry.recoveryPhase && h("span", null, entry.recoveryPhase),
    entry.tasks > 0 && h("span", null, entry.completed + " de " + entry.tasks + " entregas")));
  const refresh = h("button", {type: "button", class: "btn small", onclick: () => loadInbox()}, "Actualizar");
  const filter = h("select", {"aria-label": "Filtrar encargos", onchange: () => { inboxFilter = filter.value; renderInbox(); }},
    h("option", {value: "all"}, "Todos"), h("option", {value: "attention"}, "Requieren atención"));
  filter.value = inboxFilter;
  ui.inbox.replaceChildren(h("div", {class: "company-inbox-heading"}, h("h2", null, "Encargos recientes"), refresh),
    filter, ...(rows.length ? rows : [h("p", {class: "company-role"}, inboxError ||
      (inboxFilter === "attention" ? "No hay encargos que requieran atención." : "Todavía no hay encargos guardados."))]));
}

function oldChats() {
  try {
    const records = JSON.parse(localStorage.getItem("tintero.chats"));
    return Array.isArray(records) ? records.filter(item => Array.isArray(item?.messages)) : [];
  } catch { return []; }
}

function openArchive(records) {
  const dialog = h("dialog", {class: "company-git", "aria-label": "Archivo de conversaciones"});
  const headline = h("header", {class: "company-git-header"}, h("h2", null, "Archivo de conversaciones"),
    h("button", {type: "button", class: "btn small", onclick: () => dialog.close()}, "Cerrar"));
  dialog.append(headline, ...records.map(record => {
    const section = h("details", {class: "company-note"}, h("summary", null, record.title || "Conversación"));
    section.addEventListener("toggle", () => {
      if (!section.open || section.childElementCount > 1) return;
      for (const message of record.messages) {
        const row = h("article", {class: "company-message"}, h("h3", null, message.role === "user" ? owner.name : "Qwen"));
        if (typeof message.content === "string") appendReport(row, message.content);
        section.append(row);
      }
    });
    return section;
  }));
  dialog.addEventListener("close", () => dialog.remove(), {once: true});
  document.body.append(dialog);
  dialog.showModal();
}

async function loadInbox() {
  try { inbox = await callRun("list"); inboxError = ""; }
  catch (error) { inboxError = error.message; }
  if (view === "encargos") renderInbox();
}

async function openSaved(entry) {
  if (run) return;
  try {
    const current = await callRun("status", entry.id);
    if (run) return;
    project = entry.project;
    recipient = current.recipient || "";
    if ([...ui.select.options].some(option => option.value === project)) ui.select.value = project;
    const saved = conversations().find(item => item.turns.some(turn => turn.runId === entry.id));
    if (saved) {
      conversationId = saved.id;
    } else {
      conversations().unshift({id: entry.id, title: entry.title, recipient, turns: [
        {runId: entry.id, prompt: current.prompt || entry.title, tasks: [], answer: ""},
      ]});
      conversationId = entry.id;
    }
    const turn = history().find(item => item.runId === entry.id);
    if (current.meeting?.length) { roomOpen = true; go("oficina"); }
    else go("conversacion");
    showRun(turn, current);
    if (ACTIVE.has(current.status) || current.status === "paused") await watch(turn, current, true);
  } catch (error) { updateStatus(error.message); }
}

function exportLatest() {
  const turn = history().at(-1);
  if (!turn?.answer) return;
  const tasks = (turn.tasks || []).map(item => {
    const person = personFor(item.agent);
    const evidence = item.toolEvidence?.map(tool => "- " + tool.name + " · " + (tool.ok ? "Correcta" : "Sin confirmar")) || [];
    return ["### " + person.name + " · " + item.state, item.task, item.text || item.error, ...evidence].filter(Boolean).join("\n\n");
  });
  const content = ["# " + (project || "Empresa"), "## Encargo", turn.prompt,
    "## Respuesta de " + personFor(turn.recipient || recipient).name, turn.answer,
    ...(tasks.length ? ["## Entregas", ...tasks] : [])].join("\n\n");
  const url = URL.createObjectURL(new Blob([content], {type: "text/markdown;charset=utf-8"}));
  const link = h("a", {href: url, download: "empresa-" + (project || "general") + ".md"});
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showRun(turn, state) {
  Object.assign(turn, state);
  updateStatus(state.status === "done" ? "" : state.state);
  persist();
  render();
}

async function watch(turn, initial, recoverInterrupted = true) {
  if (run) return;
  run = {turn};
  render();
  let latest = initial;
  let failures = 0;
  try {
    while (true) {
      try {
        let state = latest || await callRun("status", turn.runId);
        latest = null;
        failures = 0;
        if (recoverInterrupted && state.status === "paused" && !state.needsImage) {
          recoverInterrupted = false;
          showRun(turn, state);
          try { state = await callRun("recover", turn.runId); }
          catch (error) { updateStatus(error.message); break; }
        }
        if (JSON.stringify(state) !== run.last) {
          run.last = JSON.stringify(state);
          showRun(turn, state);
        }
        if (!ACTIVE.has(state.status)) break;
      } catch (error) {
        if (++failures >= 3) {
          turn.status = "disconnected";
          updateStatus("Se perdió la conexión con el servicio local. " + error.message);
          break;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 750));
    }
  } finally {
    run = null;
    persist();
    render();
    if (view === "encargos") loadInbox();
    if (boardOpen) ui.board.refresh();
  }
}

function watchLast() {
  const turn = history().at(-1);
  if (turn?.runId && (ACTIVE.has(turn.status) || ["paused", "disconnected"].includes(turn.status))) watch(turn, null, true);
}

async function resume(turn = history().at(-1)) {
  if (!turn?.runId || run) return;
  if (turn.needsImage && !image) {
    updateStatus("Adjunta la imagen original y vuelve a pulsar Reanudar encargo.");
    ui.attach.click();
    return;
  }
  ui.resume.disabled = true;
  try {
    const action = retryable(turn) ? "retry" : turn.status === "disconnected" ? "status" : "resume";
    const state = await callRun(action, turn.runId, turn.needsImage ? {picture: image.url} : {});
    if (turn.needsImage && ACTIVE.has(state.status)) clearImage();
    await watch(turn, state, action === "status");
  } catch (error) { updateStatus(error.message); }
  finally { ui.resume.disabled = false; }
}

async function stop() {
  if (!run?.turn.runId) return;
  ui.stop.disabled = true;
  try { showRun(run.turn, await callRun("stop", run.turn.runId)); }
  catch (error) { updateStatus(error.message); }
  finally { ui.stop.disabled = false; }
}

function send(event) {
  event.preventDefault();
  const prompt = ui.input.value.trim() || (image ? "Analiza esta imagen." : "");
  const memory = !image && /^(?:in[eé]s\s*,\s*)?recuerda\s+que\s+([\s\S]+)$/iu.exec(prompt);
  if (!run && memory) {
    showMemory({text: memory[1].slice(0, 1000), onSaved: () => { if (ui.input.value.trim() === prompt) ui.input.value = ""; }});
    return;
  }
  return submitRun(prompt);
}

async function submitRun(prompt, meeting = []) {
  if (run || !prompt) return;
  const picture = meeting.length ? null : image;
  const source = project, remote = ui.remote.checked;
  const prepareChanges = Boolean(!meeting.length && source && ui.prepareChanges.checked);
  const speaker = personFor(recipient);
  const prior = meeting.length ? "" : history().slice(-5).map(turn =>
    "Usuario: " + turn.prompt.slice(0, 1000) + "\n" + speaker.name + ": " + (turn.answer || "").slice(0, 1700)).join("\n\n");
  const imported = meeting.length ? "" : conversation()?.importedContext || "";
  const transcript = [imported, prior.slice(-(8100 - imported.length))].filter(Boolean).join("\n\n");
  if (meeting.length) { conversationId = ""; recipient = ""; roomOpen = true; go("oficina"); }
  const turn = {runId: crypto.randomUUID(), prompt, recipient, meeting, imageName: picture?.name, answer: "", tasks: [],
    status: "running", state: meeting.length ? "Inés está preparando la reunión." : firstName(speaker) + " está leyendo tu mensaje."};
  run = {turn};
  if (!conversation()) {
    const item = {id: crypto.randomUUID(), title: meeting.length ? "Reunión · " + prompt.slice(0, 52)
      : recipient ? firstName(speaker) + " · " + prompt.slice(0, 48) : prompt.slice(0, 60),
      recipient, turns: []};
    conversations().unshift(item);
    conversationId = item.id;
  }
  history().push(turn);
  ui.input.value = "";
  clearImage();
  updateStatus(turn.state);
  persist();
  render();
  try {
    const state = await callRun("start", turn.runId, {prompt, project: source, remote, transcript, prepareChanges,
      useContext: Boolean(source && ui.useContext.checked),
      recipient, meeting, conversation: conversationId, picture: picture?.url});
    run = null;
    await watch(turn, state);
  } catch (error) {
    run = null;
    turn.status = error.status ? "error" : "disconnected";
    turn.state = error.message;
    if (error.status) delete turn.runId;
    updateStatus(error.message);
    if (!meeting.length && !history().some(item => item.runId === turn.runId && item.status === "running")) ui.input.value = prompt;
    persist();
    render();
  }
  if (!meeting.length) ui.input.focus();
}

export function mount(root) {
  root.classList.add("company-page");
  if (!conversation() && !recipient) conversationId = conversations()[0]?.id || "";
  recipient = conversation()?.recipient || recipient;
  const select = h("select", {id: "company-project", onchange: () => {
    project = select.value;
    ui.prepareChanges.checked = false;
    selectConversation(conversations()[0]?.id);
  }});
  const saved = h("select", {"aria-label": "Conversaciones", onchange: () => selectConversation(saved.value)});
  const recipientSelect = h("select", {"aria-label": "Hablar con", onchange: () => openEmployee(recipientSelect.value)},
    h("option", {value: ""}, lead.name), ...staff.map(person => h("option", {value: person.id}, person.name)));
  const input = h("textarea", {id: "company-task", rows: 3, maxlength: textLimit,
    "aria-label": "Mensaje para Inés", placeholder: "Escribe un mensaje para Inés…", onkeydown: event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.currentTarget.form.requestSubmit();
      }
    }, onpaste: event => {
      const file = [...(event.clipboardData?.files || [])].find(item => item.type.startsWith("image/"));
      if (file) { event.preventDefault(); attachment(file); }
    }});
  const picker = h("input", {type: "file", accept: "image/*", hidden: true, onchange: () => {
    attachment(picker.files[0]);
    picker.value = "";
  }});
  const attach = h("button", {type: "button", class: "btn", onclick: () => picker.click()}, "Adjuntar imagen");
  const remote = h("input", {type: "checkbox", checked: localStorage.getItem("tintero.company.remote") === "1",
    onchange: event => localStorage.setItem("tintero.company.remote", event.currentTarget.checked ? "1" : "0")});
  const prepareChanges = h("input", {type: "checkbox"});
  const sendButton = h("button", {type: "submit", class: "btn primary"}, "Enviar");
  const stopButton = h("button", {type: "button", class: "btn", hidden: true, onclick: stop}, "Detener");
  const resumeButton = h("button", {type: "button", class: "btn", hidden: true, onclick: () => resume()}, "Reanudar encargo");
  const status = h("p", {role: "status", class: "company-status"});
  const attachmentRow = h("div", {class: "company-actions"});
  const thread = h("div", {class: "company-thread", "aria-label": "Conversación"});
  const cards = h("div", {class: "company-staff"});
  const activity = h("div", {class: "company-staff"});
  const inboxPanel = h("section", {class: "company-inbox"});
  const office = h("div", {class: "company-office"});
  const editWarnings = h("section", {class: "company-extra company-warnings", "aria-live": "polite", hidden: true});
  const room = createMeeting(lead, staff, submitRun, rememberTurn);
  const roomToggle = h("button", {type: "button", class: "btn", onclick: () => {
    roomOpen = !roomOpen;
    if (roomOpen) boardOpen = false;
    render();
  }}, "Sala de reuniones");
  const board = createBoard({load: (name, goal) => callRun(goal === undefined ? "board" : "project_goal", undefined,
    {project: name, goal}), personFor, openRun: openSaved, openApproval: id => openApprovals(personFor, id)});
  const boardToggle = h("button", {type: "button", class: "btn", onclick: () => {
    boardOpen = false;
    render();
  }}, "Volver a la biblioteca");
  const memoryButton = h("button", {type: "button", class: "btn small", onclick: () => showMemory()}, "Memoria");
  const liveStatus = h("span", {class: "company-local-status", hidden: true}, "Encargo en curso");
  const ownerButton = h("button", {type: "button", class: "btn small quiet", title: "Editar tu perfil de Estudio", onclick: () => {
    editProfile(owner, async profile => {
      owner = await callRun("save_profile", undefined, profile);
      render();
    });
  }});
  const exportReport = h("button", {type: "button", class: "btn small", onclick: exportLatest}, "Exportar entrega");
  const chatTitle = h("h2");
  const chatContext = h("p", {class: "company-role", hidden: true});
  const git = h("button", {type: "button", class: "btn", onclick: () => openCommit(project,
    [...history()].reverse().find(turn => turn.commitMessage)?.commitMessage)}, "Preparar commit");
  const navigation = h("nav", {class: "dash-tabs studio-company-tabs", "aria-label": "Vistas de Estudio"},
    views.map(([key, label, href]) => h("a", {href, dataset: {view: key}}, label)));
  const contextBar = h("div", {class: "studio-context"},
    h("label", {for: select.id}, "Proyecto activo"), select);
  const officeSize = h("select", {id: "studio-office-size", onchange: (event) => {
    const size = event.currentTarget.value;
    ui.views.oficina.dataset.size = size;
    localStorage.setItem("tintero.studio.office-size", size);
  }}, h("option", {value: "compact"}, "Compacta"), h("option", {value: "medium"}, "Mediana"),
  h("option", {value: "wide"}, "Amplia"));
  const savedSize = localStorage.getItem("tintero.studio.office-size");
  officeSize.value = ["compact", "medium", "wide"].includes(savedSize) ? savedSize : "medium";
  const officeSizeField = h("label", {class: "studio-office-size", for: officeSize.id}, "Tamaño", officeSize);
  const roster = h("details", {class: "studio-roster"}, h("summary", null, "Equipo y perfiles"), cards);
  const libraryRoot = h("div");
  const projectStatus = h("p", {class: "company-role", role: "status"});
  const archived = oldChats();
  const useContext = h("input", {type: "checkbox", checked: true});
  const contextButton = h("button", {type: "button", class: "btn small", onclick: () => {
    if (project) openContext(project, input.value);
    else updateStatus("Selecciona un proyecto para consultar su mapa.");
  }}, "Mapa de contexto");
  const workOptions = h("details", {class: "studio-work-options"}, h("summary", null, "Opciones del encargo"),
    h("div", {class: "company-actions"},
      h("label", {class: "company-remote", title: "Permite consultas de solo lectura en las cuentas conectadas"},
        remote, "GitHub y Cloudflare"),
      h("label", {class: "company-remote"}, prepareChanges, "Preparar cambios en copias separadas"),
      h("label", {class: "company-remote"}, useContext, "Añadir fuentes del proyecto"), git));
  const composer = h("form", {class: "company-form", onsubmit: send}, input, picker, attachmentRow,
    h("div", {class: "studio-composer-actions"},
      h("div", {class: "company-actions"}, attach, contextButton, workOptions),
      h("div", {class: "company-actions"}, resumeButton, stopButton, sendButton)), status);
  const conversationView = h("section", {class: "studio-conversation company-conversation", "aria-label": "Conversación de Estudio"},
    h("div", {class: "studio-chat-tools"}, h("label", null, "Conversaciones", saved), h("label", null, "Hablar con", recipientSelect),
      archived.length ? h("button", {type: "button", class: "btn small quiet", onclick: () => openArchive(archived)}, "Archivo de chats") : null),
    h("div", {class: "studio-chat-card"}, h("header", {class: "company-thread-heading"},
      h("div", {class: "studio-chat-subject"}, chatTitle, chatContext), exportReport), thread, composer));
  const officeView = h("section", {class: "studio-office-view", "aria-label": "Oficina y reuniones", dataset: {size: officeSize.value}},
    h("div", {class: "studio-section-head"}, h("h2", null, "Oficina virtual"),
      h("div", {class: "studio-office-actions"}, officeSizeField, roomToggle)), office, room.element, roster);
  const tasksView = h("section", {class: "studio-tasks-view", "aria-label": "Encargos y actividad"},
    inboxPanel, h("section", {class: "studio-task-activity"}, h("h2", null, "Actividad del encargo abierto"), activity));
  const projectsView = h("section", {class: "studio-projects-view", "aria-label": "Proyectos del estudio"},
    projectStatus, boardToggle, board.element, libraryRoot);
  ui = {select, conversations: saved, input, send: sendButton, stop: stopButton, resume: resumeButton, status, attachment: attachmentRow,
    thread, cards, attach, activity, remote, git, office, roster, liveStatus, officeSize: officeSizeField,
    inbox: inboxPanel, exportReport, chatTitle, chatContext, recipient: recipientSelect, prepareChanges, ownerButton,
    room, roomToggle, board, boardToggle, editWarnings, navigation, contextBar, libraryRoot, projectStatus, useContext,
    views: {conversacion: conversationView, oficina: officeView, encargos: tasksView, proyectos: projectsView}};
  root.append(h("header", {class: "dash-heading studio-company-heading"},
    h("div", null, h("h1", null, "Estudio"), h("p", null, "Inés Marín · Coordinación de proyectos")),
    h("div", {class: "company-hero-actions"}, liveStatus, memoryButton,
      h("button", {type: "button", class: "btn small", onclick: () => openApprovals(personFor)}, "Aprobaciones"), ownerButton)),
    h("div", {class: "dash-toolbar"}, navigation), contextBar, editWarnings,
    conversationView, officeView, tasksView, projectsView);
  render();
  callRun("profile").then(profile => {
    owner = profile;
    profileReady = true;
    render();
  }).catch(() => {});
}

export function show() {
  const route = location.hash.split("/")[1];
  view = views.some(([key]) => key === route) ? route : "conversacion";
  if (view === "proyectos" && !ui.library) {
    ui.library = mountProjects(ui.libraryRoot, {openConversation: fromProject, hasWorkspace, onProjectsChanged: loadProjects, openBoard: id => {
      if (run) { ui.projectStatus.textContent = "Espera a que termine el encargo actual."; return; }
      if (project !== id) {
        project = ui.select.value = id;
        selectConversation(conversations()[0]?.id);
      }
      ui.projectStatus.textContent = "";
      boardOpen = true;
      render();
      ui.board.refresh();
    }});
  }
  if (view === "encargos") loadInbox();
  if (!projectsReady && !run) loadProjects();
  render();
}

export function update() {
  if (view === "proyectos" && boardOpen && S.conn === "ok") ui.board.refresh();
  if (lastConnection === S.conn) return;
  lastConnection = S.conn;
  if (S.conn === "ok" && history().at(-1)?.status === "disconnected") watchLast();
}
