import {api, h} from "./lib.js";
import {render as markdown} from "./md.js";
import {bilingual, t} from "./i18n.js";

const request = (op, fields = {}) => api("api/company/approvals", {method: "POST", body: {op, ...fields}});
const states = {editing: "En preparación", empty: "Sin cambios", pending: "Pendiente de commit",
  committed: "Commit local", pushed: "Enviado a GitHub"};
const checks = {correcta: "Correcta", fallida: "Fallida", omitida: "Sin ejecutar"};
const verdicts = {compatibles: "Cambios compatibles", requiere_cambios: "Hay cambios que revisar", inconclusa: "Revisión inconclusa"};

function renderChecks(items) {
  return h("ul", {class: "company-approval-checks"}, ...items.map(check => {
    const [summary, ...log] = check.detail.split("\n");
    return h("li", null,
      h("span", {class: "company-approval-check", dataset: {state: check.state}}, checks[check.state]),
      h("div", null, h("strong", null, check.name), log.length
        ? h("details", {class: "company-note"}, h("summary", null, summary),
          h("pre", {class: "project-text company-test-log"}, log.join("\n")))
        : h("p", null, summary)));
  }));
}

function renderDiff(patch, comment) {
  let inHunk = false;
  return h("pre", {class: "project-text company-git-diff"},
    ...patch.split("\n").map((line, index) => {
      if (line.startsWith("diff --git ")) inHunk = false;
      if (line.startsWith("@@ ")) inHunk = true;
      const code = h("span", {dataset: {line: line[0] || ""}}, line + "\n");
      if (!comment || !inHunk || !["+", "-", " "].includes(line[0])) return code;
      return h("span", {class: "redux-diff-line"},
        h("button", {type: "button", class: "redux-comment-line", "aria-label": `Comentar fila ${index + 1} del diff`,
          onclick: () => comment(index, line)}, "+"), code);
    }));
}

export async function openApprovals(personFor, initialId = "") {
  const nav = h("div", {class: "company-approval-list", "aria-label": "Propuestas"});
  const detail = h("section", {class: "company-approval-detail", "aria-label": "Detalle de la propuesta"});
  const status = h("p", {class: "company-status", role: "status"});
  const close = h("button", {type: "button", class: "btn small", onclick: () => dialog.close()}, "Cerrar");
  const dialog = h("dialog", {class: "company-git company-approvals", "aria-labelledby": "company-approvals-title"},
    h("header", {class: "company-git-header"}, h("h2", {id: "company-approvals-title"}, "Aprobaciones"), close),
    h("div", {class: "company-approval-layout"}, nav, detail), status);
  dialog.addEventListener("close", () => dialog.remove(), {once: true});
  dialog.addEventListener("cancel", event => { if (close.disabled) event.preventDefault(); });
  document.body.append(dialog);
  dialog.showModal();
  let items = [], selected = initialId, generation = 0, busy = false;
  const filter = h("select", {"aria-label": "Estado de aprobación", onchange: renderList},
    h("option", {value: "all"}, "Todas"), h("option", {value: "pending"}, "Pendientes de commit"),
    h("option", {value: "committed"}, "Commits locales"), h("option", {value: "archived"}, "Archivadas"));
  const refresh = h("button", {type: "button", class: "btn small", onclick: refreshList}, "Actualizar");

  function renderList() {
    const shown = items.filter(item => filter.value === "archived" ? item.archived :
      !item.archived && (filter.value === "all" || item.state === filter.value));
    nav.replaceChildren(h("div", {class: "company-approval-filters"}, filter, refresh),
      ...(shown.length ? shown.map(item => h("button", {type: "button", class: "company-inbox-entry",
        "aria-pressed": String(item.id === selected), disabled: busy, onclick: () => openItem(item.id)},
      h("strong", null, item.title), h("span", null, personFor(item.employee).name + " · " + item.project),
      h("span", null, states[item.state] || item.state),
      item.joint && h("span", {class: "company-review-alert"}, item.overlap ? "Archivos compartidos" : "Revisión conjunta"))) :
        [h("p", {class: "company-role"}, "No hay propuestas en esta vista.")]));
  }

  function show(item, phase = "") {
    const target = item.github ? item.github + " · " + item.branch : "Sin destino origin en GitHub";
    const metadata = h("dl", {class: "company-profile company-approval-metadata"},
      h("dt", null, "Proyecto"), h("dd", null, item.project),
      h("dt", null, "Rama del espacio"), h("dd", null, h("code", null, item.branch)),
      h("dt", null, "Revisión base"), h("dd", null, h("code", null, item.base.slice(0, 12) + " · " + item.baseBranch)),
      h("dt", null, "Destino del push"), h("dd", null, target),
      item.commit && [h("dt", null, "Commit local"), h("dd", null, h("code", null, item.commit))]);
    const actions = h("div", {class: "company-actions"});
    const shared = item.jointReview;
    const combined = shared?.combined;
    const complete = !shared || (shared.state === "done" && combined?.state === "tested" && combined.passed);
    const canComment = !phase && !item.archived && item.state === "pending";
    let action = item.archived || item.comments?.length || !item.functional || !complete ? ""
      : item.state === "pending" ? "commit" : item.state === "committed" && item.github ? "push" : "";
    if (phase) action = phase;
    if (item.approval && phase) {
      const approve = h("button", {type: "button", class: "btn primary",
        onclick: event => { if (event.isTrusted) authorize(item, phase); }},
      phase === "commit" ? "Autorizar commit local" : "Autorizar push a GitHub");
      actions.append(approve, h("button", {type: "button", class: "btn", onclick: () => openItem(item.id)}, "Volver"));
    } else if (action) {
      actions.append(h("button", {type: "button", class: "btn", onclick: () => openItem(item.id, action)},
        action === "commit" ? "Revisar commit local" : "Revisar push a GitHub"));
    }
    if (!phase && item.state !== "editing") {
      if (!item.archived && ["pending", "committed"].includes(item.state)) {
        actions.append(h("button", {type: "button", class: "btn small",
          onclick: () => runCheck(item.id, "test")}, item.functional ? "Repetir pruebas aisladas" : "Ejecutar pruebas aisladas"));
        if (shared) {
          actions.append(h("button", {type: "button", class: "btn small",
            onclick: () => shared.state === "reviewing" ? openItem(item.id) : runCheck(item.id, "joint", shared.state === "done")},
          shared.state === "reviewing" ? "Consultar revisión de Inés" : shared.state === "done" ? "Repetir revisión conjunta" : "Revisar y probar con Inés"));
        }
      }
      actions.append(h("button", {type: "button", class: "btn small",
        onclick: async event => {
          if (!event.isTrusted) return;
          event.currentTarget.disabled = true;
          try {
            await request(item.archived ? "restore" : "archive", {id: item.id});
            filter.value = item.archived ? "all" : "archived";
            await refreshList();
          } catch (error) {
            status.textContent = error.message;
            show(item);
          }
        }}, item.archived ? "Restaurar propuesta" : "Archivar propuesta"));
    }
    detail.replaceChildren(
      h("header", null, h("p", {class: "company-dept"}, item.archived ? "Archivada · " + states[item.state] : states[item.state] || item.state),
        h("h3", null, item.title), h("p", {class: "company-role"}, personFor(item.employee).name)),
      metadata,
      item.message && h("p", null, h("strong", null, "Mensaje del commit"), " · ", item.message),
      item.workspace && h("details", {class: "company-note"}, h("summary", null, "Carpeta del espacio"), h("code", null, item.workspace)),
      shared && h("section", {class: "company-joint-review"},
        h("h4", null, "Revisión conjunta de Inés"),
        shared.files.length ? h("p", {class: "company-review-alert"}, "Varios empleados tocaron los mismos archivos.")
          : h("p", {class: "company-role"}, "Propuestas del mismo encargo."),
        shared.files.length > 0 && h("ul", null, ...shared.files.map(file => h("li", null, h("code", null, file.path), " · ",
          file.proposals.map(id => shared.proposals.find(proposal => proposal.id === id))
            .filter(Boolean).map(proposal => personFor(proposal.employee).name).join(", ")))),
        h("div", {class: "company-actions"}, ...shared.proposals.filter(proposal => proposal.id !== item.id)
          .map(proposal => h("button", {type: "button", class: "btn small", onclick: () => openItem(proposal.id)},
            "Ver diff de " + personFor(proposal.employee).name + " · " + proposal.branch))),
        shared.state === "done" && combined ? [
          h("p", null, h("strong", null, verdicts[shared.verdict] || shared.verdict), " · ", shared.narrator || "Inés"),
          combined.state === "tested" && h("div", null,
            h("p", {class: "company-role"}, "Sin conflictos de combinación · Árbol probado ", h("code", null, combined.tree.slice(0, 12))),
            h("details", {class: "company-note"}, h("summary", null,
              "Diff conjunto · " + combined.paths.length + (combined.paths.length === 1 ? " archivo" : " archivos")),
              combined.patch ? renderDiff(combined.patch) : h("p", null, "La combinación coincide con la base.")),
            h("h5", null, "Pruebas conjuntas"), renderChecks(combined.checks)),
          combined.state === "conflict" && h("div", null,
            h("p", {class: "company-review-alert"}, "Conflictos al combinar " + shared.proposals.find(proposal => proposal.id === combined.incoming)?.branch),
            h("ul", null, ...combined.conflicts.map(path => h("li", null, h("code", null, path))))),
          combined.detail && h("p", {class: "company-status"}, combined.detail),
          !complete && h("p", {class: "company-review-alert"}, "Autorización bloqueada hasta resolver la revisión conjunta."),
          h("div", {class: "md company-review-summary"}, markdown(shared.summary))
        ] : h("p", {class: "company-status"}, shared.reason ||
          (shared.state === "reviewing" ? "Inés está combinando y probando las propuestas." : "Pendiente de revisión antes de autorizar."))),
      item.checks?.length && h("section", null, h("h4", null, "Pruebas de esta propuesta"), renderChecks(item.checks)),
      item.patch && h("section", null, h("h4", null, "Diff · " + item.paths.length + (item.paths.length === 1 ? " archivo" : " archivos")),
        renderDiff(item.patch, canComment ? (index, line) => addComment(item, index, line) : null)),
      item.comments?.length && h("section", {class: "redux-diff-comments"}, h("h4", null, "Comentarios del diff"),
        ...item.comments.map(note => h("article", null, h("code", null, `${note.path}:${note.line}`),
          h("p", null, note.text), canComment && h("button", {type: "button", class: "btn small",
            onclick: () => saveComment(item, "dismiss_comment", {comment: note.id})}, "Cerrar comentario"))),
        canComment && h("button", {type: "button", class: "btn primary", onclick: () => sendReview(item)},
          bilingual("Devolver revisión a ", "Send feedback to ") + personFor(item.employee).name)),
      item.webPreview && !phase && h("section", null, h("button", {type: "button", class: "btn small",
        onclick: event => viewPage(item, event.currentTarget.parentElement)}, "Vista previa web")),
      item.pushError && h("p", {class: "company-status"}, item.pushError),
      actions);
    if (phase) status.textContent = phase === "commit"
      ? "La autorización creará el commit en la copia de la propuesta."
      : "La autorización enviará este commit a la rama indicada.";
  }

  function addComment(item, index, line) {
    detail.querySelector(".redux-comment-form")?.remove();
    const input = h("textarea", {required: true, maxlength: 280, rows: 3, "aria-label": "Comentario de revisión"});
    const form = h("form", {class: "company-form redux-comment-form", onsubmit: event => {
      event.preventDefault();
      saveComment(item, "comment", {line: index, text: input.value});
    }}, h("code", null, line.slice(0, 180)), input,
    h("button", {type: "submit", class: "btn primary"}, "Guardar comentario"),
    h("button", {type: "button", class: "btn small", onclick: () => form.remove()}, "Cancelar"));
    detail.append(form);
    input.focus();
  }

  async function saveComment(item, op, fields) {
    if (busy) return;
    busy = true;
    let failure;
    try { await request(op, {id: item.id, tree: item.tree, ...fields}); }
    catch (error) { failure = error.message; }
    finally { busy = false; }
    await openItem(item.id);
    if (failure) status.textContent = failure;
  }

  async function sendReview(item) {
    if (busy) return;
    busy = close.disabled = refresh.disabled = true;
    for (const button of detail.querySelectorAll("button")) button.disabled = true;
    const id = crypto.randomUUID();
    const review = (op, fields = {}) => api("api/company/run", {method: "POST", body: {op, id, ...fields}});
    let proposal, message;
    try {
      let response = await review("reply_review", {workspace: item.id});
      while (["running", "stopping"].includes(response.status)) {
        status.textContent = response.state || "Revisando el diff en una copia separada…";
        await new Promise(resolve => setTimeout(resolve, 1400));
        response = await review("status");
      }
      proposal = response.tasks?.find(task => task.proposal)?.proposal;
      message = proposal ? t("La revisión está en una propuesta nueva.") : response.state;
    } catch (error) { message = error.message; }
    finally { busy = close.disabled = refresh.disabled = false; }
    if (proposal) selected = proposal;
    await refreshList();
    status.textContent = message || "";
  }

  async function viewPage(item, section) {
    section.replaceChildren(h("p", null, "Cargando vista previa…"));
    try {
      const page = await request("web_preview", {id: item.id});
      section.replaceChildren(h("h4", null, bilingual("Vista previa estática · ", "Static preview · ") + page.path),
        h("iframe", {class: "redux-web-preview", title: "Vista previa estática", sandbox: "", referrerpolicy: "no-referrer",
          srcdoc: page.html}));
    } catch (error) { section.replaceChildren(h("p", {role: "status"}, error.message)); }
  }

  async function runCheck(id, kind, repeat = false) {
    if (busy) return;
    busy = close.disabled = refresh.disabled = true;
    for (const button of detail.querySelectorAll("button")) button.disabled = true;
    renderList();
    status.textContent = kind === "test" ? "Ejecutando en una copia confinada…" : "Inés está combinando y probando las propuestas en una copia temporal…";
    let failure;
    try {
      if (kind === "test") await request("test", {id});
      else await api("api/company/run", {method: "POST", body: {op: "review_proposal", workspace: id, repeat}});
    } catch (error) { failure = error.message; }
    finally { busy = close.disabled = refresh.disabled = false; }
    await refreshList();
    if (failure) status.textContent = failure;
  }

  async function openItem(id, phase = "") {
    if (busy) return;
    selected = id;
    const sequence = ++generation;
    status.textContent = "Abriendo propuesta…";
    detail.replaceChildren();
    renderList();
    try {
      const item = await request(phase ? "review" : "detail", {id, action: phase});
      if (sequence !== generation) return;
      status.textContent = "";
      show(item, phase);
    } catch (error) {
      if (sequence === generation) {
        status.textContent = error.message;
        if (phase) detail.append(h("button", {type: "button", class: "btn", onclick: () => openItem(id)}, "Volver al detalle"));
      }
    }
  }

  async function authorize(item, action) {
    if (busy) return;
    busy = close.disabled = refresh.disabled = true;
    renderList();
    for (const button of detail.querySelectorAll("button")) button.disabled = true;
    let result, failure;
    status.textContent = action === "commit" ? "Creando el commit local…" : "Enviando la rama…";
    try { result = await request("approve", {id: item.id, action, approval: item.approval}); }
    catch (error) { failure = error.message; }
    finally { busy = close.disabled = refresh.disabled = false; }
    await refreshList();
    status.textContent = failure || (result?.pushError ? "El push falló. El commit sigue en la copia local." :
      result?.state === "pushed" ? "Rama enviada a GitHub." : "Commit local creado.");
  }

  async function refreshList() {
    if (busy) return;
    try {
      items = await request("list");
      renderList();
      const first = items.find(item => item.id === selected) || items.find(item => !item.archived && item.state === "pending")
        || items.find(item => !item.archived);
      if (first) await openItem(first.id);
      else detail.replaceChildren(h("p", {class: "company-role"},
        "Activa «Preparar cambios en copias separadas» al enviar un encargo a Empresa."));
    } catch (error) { status.textContent = error.message; }
  }

  await refreshList();
}
