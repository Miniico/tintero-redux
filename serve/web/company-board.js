import {h} from "./lib.js";

const labels = {running: "En curso", stopping: "Deteniendo", paused: "Recuperable", partial: "Con tareas pendientes",
  error: "Interrumpido", stopped: "Detenido", done: "Terminado"};

export function editAlertList(alerts, personFor) {
  return h("ul", {class: "company-edit-alerts"}, ...alerts.map(alert => h("li", null,
    h("strong", null, personFor(alert.employee).name), " · ", h("code", null, alert.path),
    h("span", null, "En uso por " + alert.owners.map(owner => personFor(owner.employee).name).join(", ")),
    h("span", null, alert.acknowledged ? "Solapamiento reconocido en su copia" : "Edición detenida antes de escribir"))));
}

export function createBoard({load, personFor, openRun, openApproval}) {
  const projectLabel = h("span", {class: "company-role"});
  const status = h("p", {class: "company-role", role: "status"});
  const goal = h("textarea", {id: "company-board-goal", rows: 2, maxlength: 400});
  const save = h("button", {type: "submit", class: "btn small"}, "Guardar objetivo");
  const form = h("form", {class: "company-board-goal", onsubmit: event => {
    event.preventDefault();
    request(goal.value);
  }}, h("label", {for: goal.id}, "Objetivo del proyecto"), goal, save);
  const data = h("div");
  const refresh = h("button", {type: "button", class: "btn small", onclick: () => request()}, "Actualizar tablero");
  const element = h("section", {class: "company-extra company-project-board"},
    h("div", {class: "company-extra-header"}, h("h2", null, "Tablero de proyecto"), projectLabel, refresh), form, status, data);
  let project = "", lastGoal = "", loading = false, rendered = "", sequence = 0, lastRequest = 0;

  function show(board) {
    if (goal.value === lastGoal) goal.value = board.goal;
    lastGoal = board.goal;
    const signature = JSON.stringify(board);
    if (rendered === signature) return;
    rendered = signature;
    const runCard = item => h("button", {type: "button", class: "company-inbox-entry", onclick: () => openRun(item)},
      h("strong", null, item.title), h("span", null, (item.meeting ? "Reunión · " : "") + labels[item.status]),
      item.agents.length && h("span", null, item.agents.map(id => personFor(id).name).join(", ")),
      item.tasks > 0 && h("span", null, `${item.completed} de ${item.tasks} entregas`));
    const lane = (name, cards) => h("section", {class: "company-board-lane"}, h("h3", null, name, " ", h("span", null, cards.length)),
      ...cards, !cards.length && h("p", {class: "company-role"}, "Sin elementos."));
    const approvalCards = board.approvals.map(item => h("button", {type: "button", class: "company-inbox-entry",
      onclick: () => openApproval(item.id)}, h("strong", null, item.title),
      h("span", null, personFor(item.employee).name + " · " + (item.state === "pending" ? "Pendiente de commit" : "Commit local")),
      h("code", null, item.branch)));
    const active = new Set(["running", "stopping"]);
    data.replaceChildren(h("div", {class: "company-board-lanes"},
      lane("En marcha", board.runs.filter(item => active.has(item.status)).map(runCard)),
      lane("Requieren atención", board.runs.filter(item => !active.has(item.status) && item.status !== "done").map(runCard)),
      lane("Entregados", board.runs.filter(item => item.status === "done").map(runCard)),
      lane("Aprobaciones", approvalCards)),
      ...(board.editAlerts.length ? [h("section", {class: "company-board-alerts"}, h("h3", null, "Avisos de archivos"),
        editAlertList(board.editAlerts, personFor))] : []));
  }

  async function request(value) {
    if (!project || loading) return;
    const version = sequence;
    loading = true;
    lastRequest = Date.now();
    save.disabled = refresh.disabled = true;
    try {
      const board = await load(project, value);
      if (version !== sequence) return;
      if (value !== undefined) goal.value = board.goal;
      show(board);
      status.textContent = value === undefined ? "" : "Objetivo guardado.";
    } catch (error) {
      if (version === sequence) status.textContent = error.message;
    } finally {
      if (version === sequence) {
        loading = false;
        save.disabled = refresh.disabled = false;
      }
    }
  }

  return {element, select(value) {
    if (project === value) return;
    sequence++;
    loading = false;
    project = value;
    projectLabel.textContent = value;
    goal.value = lastGoal = rendered = "";
    status.textContent = value ? "Cargando tablero…" : "Selecciona un proyecto.";
    form.hidden = refresh.hidden = !value;
    data.replaceChildren();
    request();
  }, refresh() {
    if (Date.now() - lastRequest > 3500) request();
  }};
}
