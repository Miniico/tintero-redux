import {h} from "./lib.js";
import {render as markdown} from "./md.js";
import {meetingAvatar, officeSeatOrder} from "./company-office-sprites.js";

const width = 256, height = 134;
const seats = [[66,68], [96,68], [160,68], [190,68], [51,100], [205,100], [83,117], [128,117], [173,117]];

function roomArt() {
  const canvas = h("canvas", {class: "meeting-floor", width, height, "aria-hidden": true});
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const rect = (color, x, y, w, h) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  rect("#161e36", 0, 0, width, height);
  rect("#2b3d60", 7, 7, 242, 40);
  rect("#405478", 7, 11, 242, 2);
  rect("#778ba5", 7, 43, 242, 4);
  for (let y = 47; y < 130; y += 9) {
    rect(y % 2 ? "#33476a" : "#3a5074", 7, y, 242, 9);
    rect("#283958", 7, y + 8, 242, 1);
    for (let x = 7 + (y % 2 ? 0 : 11); x < 249; x += 22) rect("#2a3c5a", x, y, 1, 8);
  }
  rect("#182641", 93, 10, 70, 27);
  rect("#7f98b6", 96, 12, 64, 21);
  rect("#223451", 98, 14, 60, 17);
  for (let i = 0; i < 3; i++) {
    rect("#f1bc72", 103, 17 + 5 * i, 3, 2);
    rect("#79a8c6", 110, 17 + 5 * i, 30 - i * 5, 1);
  }
  for (const x of [25, 173]) {
    rect("#1b2b48", x, 14, 57, 22);
    rect("#5189ac", x + 3, 16, 51, 17);
    rect("#6eb6ce", x + 3, 16, 51, 6);
    rect("#283d5b", x + 28, 16, 2, 17);
    rect("#a8c1d6", x - 1, 35, 59, 2);
  }
  for (const x of [15, 232]) {
    rect("#24374a", x, 48, 10, 5);
    rect("#bd725e", x + 2, 46, 7, 6);
    rect("#388b72", x, 39, 10, 7);
    rect("#65b082", x + 3, 36, 5, 8);
  }
  rect("#273550", 40, 62, 176, 55);
  rect("#425571", 43, 64, 170, 51);
  for (const [x, y] of [...seats, [128, 65]]) {
    rect("#162840", x - 8, y - 9, 16, 12);
    rect("#526a89", x - 7, y - 8, 14, 9);
  }
  rect("#2e2836", 62, 75, 132, 28);
  rect("#7f5148", 65, 73, 126, 28);
  rect("#be8966", 68, 72, 120, 23);
  rect("#d9aa81", 70, 73, 116, 2);
  rect("#a97256", 69, 92, 118, 3);
  for (const x of [81, 106, 145, 172]) {
    rect("#e9d8b8", x, 79, 10, 7);
    rect("#8e7968", x + 2, 81, 6, 1);
    rect("#a99a83", x + 2, 83, 4, 1);
  }
  rect("#42536e", 124, 81, 8, 5);
  rect("#83cdf1", 127, 82, 2, 2);
  return canvas;
}

function saveMinutes(turn, project, personFor) {
  const lines = ["# Acta de reunión", "", "Proyecto · " + (project || "Conversación general"),
    "Fecha · " + new Date(turn.createdAt || Date.now()).toLocaleString("es-ES"),
    "Participantes · " + [personFor("").name, ...turn.meeting.map(id => personFor(id).name)].join(", "),
    "Estado · " + turn.state, "", "## Tema", turn.prompt, "", "## Intervenciones"];
  if (turn.opening) lines.push("", "### Inés Marín · Apertura", turn.opening);
  for (const task of turn.tasks || []) {
    lines.push("", "### " + personFor(task.agent).name + " · " + task.state, task.text || task.error || "Sin intervención guardada.");
  }
  if (turn.synthesisSaved) lines.push("", "## Cierre de Inés", turn.answer);
  const url = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], {type: "text/markdown;charset=utf-8"}));
  const link = h("a", {href: url, download: "acta-empresa-" + (project || "general") + ".md"});
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createMeeting(lead, staff, start, remember) {
  const personFor = id => staff.find(person => person.id === id) || lead;
  const subject = h("input", {id: "company-meeting-topic", type: "text", maxlength: 3500, required: true});
  const initial = new Set(["alvaro", "lucia", "paco"]);
  const choices = staff.map(person => [person, h("input", {type: "checkbox", checked: initial.has(person.id)})]);
  const submit = h("button", {type: "submit", class: "btn primary"}, "Convocar a Inés y al equipo");
  const feedback = h("p", {class: "company-role", role: "status"});
  const form = h("form", {class: "meeting-form", onsubmit: event => {
    event.preventDefault();
    const participants = choices.filter(([, input]) => input.checked).map(([person]) => person.id);
    const topic = subject.value.trim();
    if (!topic || !participants.length) {
      feedback.textContent = "Escribe el tema y elige al menos un empleado.";
      return;
    }
    feedback.textContent = "";
    start(topic, participants);
  }}, h("label", {for: subject.id}, "Tema de la reunión"), subject,
    h("fieldset", null, h("legend", null, "Participantes"),
      ...choices.map(([person, input]) => h("label", null, input, person.name))), submit, feedback);
  const floor = roomArt();
  const stage = h("div", {class: "meeting-stage", "aria-hidden": true}, floor);
  const status = h("p", {class: "meeting-status", role: "status"});
  const title = h("h2", null, "Sala de reuniones");
  const download = h("button", {type: "button", class: "btn small", hidden: true}, "Descargar acta");
  const saveAgreements = h("button", {type: "button", class: "btn small", hidden: true,
    onclick: () => { if (latest) remember(latest); }}, "Guardar acuerdos");
  const transcript = h("div", {class: "meeting-transcript"});
  const element = h("section", {class: "company-extra company-meeting"},
    h("div", {class: "company-extra-header"}, title, download, saveAgreements), stage, status,
    h("div", {class: "meeting-body"}, form, transcript));
  let seatKey, seatsById = new Map(), latest, projectName;
  download.addEventListener("click", () => { if (latest) saveMinutes(latest, projectName, personFor); });
  return {element, render(turn, project, busy) {
    latest = turn;
    projectName = project;
    const attendees = turn?.meeting || [];
    const key = attendees.join(",");
    if (key !== seatKey) {
      seatKey = key;
      seatsById = new Map(["", ...attendees].map((id, index) => {
        const [x, y] = index ? seats[index - 1] : [128, 65];
        const person = personFor(id);
        const chair = h("div", {class: "meeting-character", dataset: {lead: String(!id)},
          style: {left: x / width * 100 + "%", top: y / height * 100 + "%"}},
          meetingAvatar(id ? officeSeatOrder.indexOf(id) : officeSeatOrder.length, y >= 110),
          h("span", {class: "meeting-name"}, person.name.split(" ")[0]), h("span", {class: "meeting-speech"}, "···"));
        return [id, chair];
      }));
      stage.replaceChildren(floor, ...seatsById.values());
    }
    const speaker = turn?.tasks?.find(task => task.state === "Trabajando");
    const inSession = turn?.status === "running";
    for (const [id, chair] of seatsById) chair.dataset.speaking = String(inSession && (speaker?.agent || "") === id);
    status.textContent = inSession && speaker ? personFor(speaker.agent).name + " tiene el turno"
      : inSession ? "Inés tiene el turno" : turn?.state || "Inés está en la sala.";
    submit.disabled = subject.disabled = busy;
    for (const [, input] of choices) input.disabled = busy;
    download.hidden = !turn?.opening;
    saveAgreements.hidden = !turn?.synthesisSaved;
    download.textContent = turn?.status === "done" ? "Descargar acta" : "Descargar acta parcial";
    const turns = turn?.tasks?.filter(task => task.text || task.error) || [];
    const entry = (name, text) => h("article", {class: "meeting-entry"}, h("strong", null, name), h("div", {class: "md"}, markdown(text)));
    transcript.replaceChildren(...[turn && h("h3", null, turn.prompt),
      turn?.opening && entry("Inés Marín · Apertura", turn.opening),
      ...turns.map(task => entry(personFor(task.agent).name, task.text || task.error)),
      turn?.synthesisSaved && entry("Inés Marín · Cierre", turn.answer)].filter(Boolean));
  }};
}
