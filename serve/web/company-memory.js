import {h} from "./lib.js";

const MAX_TEXT = 1000;

export function agreementsFromMinutes(text) {
  const lines = text.split("\n");
  const heading = line => line.trim().replace(/^#{1,6}\s+/, "").replace(/\*\*/g, "").replace(/:$/, "").trim();
  const start = lines.findIndex(line => /^(acuerdos|decisiones tomadas)$/i.test(heading(line)));
  if (start < 0) return "";
  const remainder = lines.slice(start + 1);
  const end = remainder.findIndex(line => /^#{1,6}\s/.test(line.trim()) ||
    /^(tareas(?: propuestas)?|próximos pasos|decisiones pendientes|pendientes)$/i.test(heading(line)));
  return (end < 0 ? remainder : remainder.slice(0, end)).join("\n").trim().slice(0, MAX_TEXT);
}

export function openMemory({project, request, draft, openSource}) {
  let scope = draft?.project ?? (project || ""), records = [], editing = null, deleting = null, busy = false, loading = true;
  let sourceRun = draft?.sourceRun;
  let suggestion = null, reviewTimer, reviewRequest = 0;
  const dismiss = h("button", {type: "button", class: "btn small", onclick: () => dialog.close()}, "Cerrar");
  const team = h("button", {type: "button", class: "btn small", onclick: () => select("")}, "Equipo");
  const projectTab = h("button", {type: "button", class: "btn small", onclick: () => select(project)}, project || "Proyecto");
  const title = h("h3");
  const description = h("p", {class: "company-role"});
  const list = h("div", {class: "memory-list"});
  const status = h("p", {class: "company-status", role: "status"});
  const text = h("textarea", {id: "company-memory-text", rows: 4, maxlength: MAX_TEXT, required: true});
  const save = h("button", {type: "submit", class: "btn primary"}, "Guardar recuerdo");
  const cancel = h("button", {type: "button", class: "btn small", onclick: () => {
    resetForm();
    render();
    text.focus();
  }}, "Cancelar edición");
  const formTitle = h("label", {for: text.id}, "Nuevo recuerdo");
  const sourceNotice = h("p", {class: "company-role", hidden: true});
  const form = h("form", {class: "memory-form", onsubmit: saveForm}, formTitle, text, sourceNotice,
    h("div", {class: "company-actions"}, save, cancel));
  const refresh = h("button", {type: "button", class: "btn small", onclick: () => load()}, "Actualizar memoria");
  const review = h("button", {type: "button", class: "btn small", onclick: () => loadReview("memory_review")},
    "Revisar historial con Inés");
  const reviewStatus = h("p", {class: "company-role", role: "status"});
  const proposals = h("div", {class: "memory-list"});
  const reviewPanel = h("details", {class: "memory-review"},
    h("summary", null, "Propuestas de Inés"), h("p", {class: "company-role"},
      "Inés busca bromas y acuerdos en los chats terminados. Puedes revisar el texto y su cita antes de guardarlo."),
    review, reviewStatus, proposals);
  const dialog = h("dialog", {class: "company-git company-memory", "aria-labelledby": "company-memory-title"},
    h("header", {class: "company-git-header"}, h("h2", {id: "company-memory-title"}, "Memoria del estudio"), dismiss),
    h("div", {class: "memory-scopes"}, team, project && projectTab, refresh),
    h("div", {class: "memory-content"}, h("section", {class: "memory-saved"}, title, description, list), form), reviewPanel, status);
  dialog.addEventListener("close", () => { clearTimeout(reviewTimer); dialog.remove(); }, {once: true});
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  text.value = draft?.text || "";

  function resetForm() {
    text.value = "";
    editing = null;
    suggestion = null;
    sourceRun = undefined;
  }

  function select(next) {
    if (busy || next === scope) return;
    if (editing || suggestion) resetForm();
    deleting = null;
    scope = next;
    status.textContent = "";
    render();
    loadReview();
  }

  function render() {
    team.setAttribute("aria-pressed", String(!scope));
    projectTab.setAttribute("aria-pressed", String(Boolean(scope)));
    title.textContent = scope ? "Memoria del proyecto" : "Memoria del equipo";
    description.textContent = scope ? "Disponible en los encargos de " + scope + "." : "Compartida por Inés y los empleados en todos los chats.";
    formTitle.textContent = editing ? "Corregir recuerdo" : suggestion ? "Revisar propuesta" : "Nuevo recuerdo";
    save.textContent = editing ? "Guardar corrección" : "Guardar recuerdo";
    cancel.hidden = !editing && !suggestion;
    cancel.textContent = suggestion ? "Cerrar borrador" : "Cancelar edición";
    sourceNotice.hidden = !sourceRun;
    sourceNotice.textContent = sourceRun ? "Vinculado a la conversación o al acta de origen." : "";
    dismiss.disabled = text.disabled = team.disabled = projectTab.disabled = busy;
    save.disabled = refresh.disabled = loading || busy;
    const visible = records.filter(record => record.project === scope);
    list.replaceChildren(...(visible.length ? visible.map(record => {
      const confirm = record.id === deleting;
      return h("article", {class: "memory-entry"}, h("p", {class: "memory-note-text"}, record.text),
        confirm && h("p", {class: "company-review-alert"}, "¿Borrar este recuerdo?"),
        h("div", {class: "company-actions"},
          confirm ? [h("button", {type: "button", class: "btn small", disabled: busy,
            onclick: () => mutate("memory_delete", record)}, "Confirmar borrado"),
          h("button", {type: "button", class: "btn small", disabled: busy, onclick: () => { deleting = null; render(); }}, "Conservar recuerdo")]
          : [h("button", {type: "button", class: "btn small", disabled: busy, onclick: () => {
              editing = record;
              suggestion = null;
              deleting = null;
              sourceRun = undefined;
              text.value = record.text;
              render();
              text.focus();
            }}, "Corregir"),
            h("button", {type: "button", class: "btn small", disabled: busy, onclick: () => { deleting = record.id; render(); }}, "Borrar"),
            record.source && openSource && h("button", {type: "button", class: "btn small", disabled: busy,
              title: record.source.title, onclick: () => { dialog.close(); openSource(record.source); }},
              record.source.kind === "acta" ? "Ver acta de origen" : "Ver conversación de origen")]));
    }) : [h("p", {class: "company-role"}, loading ? "Cargando recuerdos…" : "Aún no hay recuerdos en este ámbito.")]));
  }

  async function load() {
    loading = true;
    render();
    try { records = await request("memory_list", {project}); }
    catch (error) { status.textContent = error.message; }
    finally { loading = false; render(); }
  }

  async function loadReview(op = "memory_suggestions", fields = {}) {
    clearTimeout(reviewTimer);
    const requestId = ++reviewRequest;
    if (op === "memory_review") review.disabled = true;
    try {
      const state = await request(op, {project: scope, ...fields});
      if (!dialog.open || requestId !== reviewRequest) return;
      review.disabled = state.active || !state.pending;
      if (state.active) reviewTimer = setTimeout(() => loadReview(), 2000);
      if (op === "memory_review") reviewPanel.open = true;
      const other = Object.entries(state.counts).filter(([name]) => name !== scope)
        .map(([name, count]) => `${name || "Equipo"} (${count})`).join(", ");
      const progress = state.active ? `Inés está revisando el historial. Quedan ${state.pending} turnos.`
        : state.pending ? `${state.pending} turnos pendientes de revisión.` : "Historial revisado.";
      reviewStatus.textContent = [state.error, progress, other && `Otros ámbitos con propuestas · ${other}.`].filter(Boolean).join(" ");
      proposals.replaceChildren(...(state.drafts.length ? state.drafts.map(item =>
        h("article", {class: "memory-entry"}, h("strong", null, item.kind === "broma" ? "Broma de la oficina" : "Acuerdo"),
          h("p", {class: "memory-note-text"}, item.text),
          h("blockquote", {class: "company-role"}, item.quote),
          h("div", {class: "company-actions"},
            h("button", {type: "button", class: "btn small", onclick: () => {
              if (busy) return;
              resetForm();
              text.value = item.text;
              sourceRun = item.source.id;
              suggestion = item.id;
              render();
              text.focus();
            }}, "Revisar borrador"),
            openSource && h("button", {type: "button", class: "btn small", title: item.source.title, onclick: () => {
              if (busy) return;
              dialog.close();
              openSource(item.source);
            }}, item.source.kind === "acta" ? "Ver acta original" : "Ver chat original"),
            h("button", {type: "button", class: "btn small", onclick: () => {
              if (busy) return;
              if (suggestion === item.id) { resetForm(); render(); }
              loadReview("memory_dismiss", {suggestion: item.id});
            }}, "Descartar propuesta"))))
        : [h("p", {class: "company-role"}, "Aún no hay propuestas en este ámbito.")]));
    } catch (error) {
      if (requestId === reviewRequest) {
        reviewStatus.textContent = error.message;
        review.disabled = false;
      }
    }
  }

  function saveForm(event) {
    event.preventDefault();
    if (busy || loading || !text.value.trim()) return;
    mutate("memory_save", editing, text.value.trim());
  }

  async function mutate(op, record, value) {
    if (busy) return;
    busy = true;
    render();
    try {
      await request(op, {project: record?.project ?? scope, id: record?.id, version: record?.version,
        text: value, sourceRun: op === "memory_save" && !record ? sourceRun : undefined,
        suggestion: op === "memory_save" && !record ? suggestion || undefined : undefined});
      status.textContent = op === "memory_delete" ? "Recuerdo borrado." : "Recuerdo guardado.";
      if (op === "memory_save") draft?.onSaved?.();
      if (op === "memory_save" || editing?.id === record?.id) resetForm();
      deleting = null;
      await load();
      loadReview();
    } catch (error) { status.textContent = error.message; }
    finally { busy = false; render(); }
  }

  document.body.append(dialog);
  dialog.showModal();
  if (draft) text.focus();
  load();
  loadReview();
}
