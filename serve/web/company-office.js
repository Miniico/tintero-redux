import {h} from "./lib.js";
import {officeSprite, officeSeatOrder as seats} from "./company-office-sprites.js";
import {anchors, drawDesks, drawOffice, scene, withOfficeArtwork} from "./company-office-scene.js";

let selectedAgent = "alvaro";
const percent = ([x, y]) => [x * 100 / scene.width, y * 100 / scene.height];
const positions = anchors.map(anchor => percent(anchor.desk));
let artLayers;

function place(element, anchor) {
  const [x, y] = percent(anchor);
  element.style.left = x + "%";
  element.style.top = y + "%";
}

function officeArt() {
  if (!artLayers) {
    const background = h("canvas", {class: "office-art", width: scene.width, height: scene.height,
      role: "img", "aria-label": "Oficina pixel art CC0 con nueve puestos."});
    const furniture = h("canvas", {class: "office-furniture", width: scene.width, height: scene.height, "aria-hidden": true});
    artLayers = {background, furniture};
    withOfficeArtwork((image, monitor) => {
      const base = background.getContext("2d"), front = furniture.getContext("2d");
      if (base && front) {
        drawOffice(base, image);
        drawDesks(front, image, monitor);
      }
    });
  }
  return artLayers;
}
const handoffs = new Set();
const activityText = {reading: "Consultando archivos o servicios", retrying: "Recuperando la tarea", writing: "Preparando respuesta"};

function agentStatus(tasks, id) {
  const assignments = tasks.filter(task => task.agent === id);
  return assignments.find(task => task.state === "Trabajando") ||
    assignments.find(task => task.state === "En cola") || assignments.at(-1);
}

export function officePanel(staff, tasks, onSelect, runId, onChat, busy) {
  const active = tasks.filter(task => task.state === "Trabajando").length;
  const panel = h("section", {class: "office-panel", "aria-label": "Oficina virtual"});
  const {background, furniture} = officeArt();
  const room = h("div", {class: "office-room"}, background, furniture);
  const inspector = h("div", {class: "office-inspector"});
  const desks = [];
  function inspect(person) {
    selectedAgent = person.id;
    const task = agentStatus(tasks, person.id);
    const activity = task?.state === "Trabajando" ? activityText[task.activity] : "";
    const details =
      h("div", {class: "office-inspected-person"},
        h("strong", null, person.name), h("p", null, person.department + " · " + person.role),
        task && h("p", {class: "office-desk-task"}, task.task),
        activity && h("p", null, activity + (task.activityTool ? " · " + task.activityTool : "")),
        h("p", null, person.personality),
        h("dl", {class: "company-profile"},
          h("dt", null, "Meta"), h("dd", null, person.goal),
          h("dt", null, "Ambición"), h("dd", null, person.ambition)));
    inspector.replaceChildren(
      h("span", {class: "company-avatar", "aria-hidden": true}, person.initials),
      details, h("span", {class: "company-state", dataset: {state: task?.state || "Disponible"}}, task?.state || "Disponible"));
    if (task) inspector.append(h("button", {type: "button", class: "btn small", onclick: () => onSelect(person.id)}, "Ver actividad"));
    inspector.append(h("button", {type: "button", class: "btn small", disabled: busy, onclick: () => onChat(person.id)},
      "Hablar con " + person.name.split(" ")[0]));
    for (const desk of desks) desk.element.setAttribute("aria-pressed", String(desk.person.id === person.id));
  }
  for (const [index, id] of seats.entries()) {
    const person = staff.find(item => item.id === id);
    const task = agentStatus(tasks, person.id);
    const state = task?.state || "Disponible";
    const desk = h("button", {type: "button", class: "office-desk office-desk-" + (index + 1),
      dataset: {state}, title: person.name + " · " + state, "aria-label": person.name + ", " + state,
      onclick: () => inspect(person)},
      h("span", {class: "office-desk-halo", "aria-hidden": true}),
      h("span", {class: "office-desk-pin", "aria-hidden": true},
        h("span", {class: "office-desk-dot"}), person.initials));
    place(desk, anchors[index].desk);
    const {employee, controls} = officeSprite(index, state, task?.activity);
    place(employee, anchors[index].seat);
    place(controls, anchors[index].seat);
    room.append(employee, controls, desk);
    desks.push({element: desk, person});
  }
  const status = active ? active + (active === 1 ? " empleado trabajando" : " empleados trabajando") : "Sin tareas en curso en este chat";
  if (runId && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const receiver of tasks.filter(task => task.state === "Trabajando")) {
      for (const key of receiver.after) {
        const sender = tasks.find(task => task.id === key);
        const token = [runId, key, receiver.id].join("/");
        if (!sender || handoffs.has(token) || !["Entregado", "Parcial"].includes(sender.state)) continue;
        const [fromX, fromY] = positions[seats.indexOf(sender.agent)];
        const [toX, toY] = positions[seats.indexOf(receiver.agent)];
        handoffs.add(token);
        if (handoffs.size > 200) handoffs.delete(handoffs.values().next().value);
        const packet = h("span", {class: "office-transfer", "aria-hidden": true});
        room.append(packet);
        requestAnimationFrame(() => {
          if (!packet.isConnected) return;
          packet.animate([
            {left: fromX + "%", top: fromY + "%", opacity: 0.1},
            {left: (fromX + toX) / 2 + "%", top: Math.min(fromY, toY) - 6 + "%", opacity: 1},
            {left: toX + "%", top: toY + "%", opacity: 0},
          ], {duration: 1250, easing: "ease-in-out"}).finished.then(() => packet.remove(), () => {});
        });
      }
    }
  }
  panel.append(h("div", {class: "office-panel-heading"},
    h("h2", null, "Oficina"), h("span", {class: "office-count", dataset: {active: String(active > 0)}}, status)), room, inspector);
  panel.append(h("p", {class: "office-credits"}, "Arte CC0 · ",
    h("a", {href: "https://2dpig.itch.io/pixel-office", target: "_blank", rel: "noopener noreferrer"}, "Pixel Office de 2dPig"),
    " · ", h("a", {href: "https://jik-a-4.itch.io/metrocity-free-topdown-character-pack", target: "_blank",
      rel: "noopener noreferrer"}, "MetroCity de JIK-A-4"), " · ",
    h("a", {href: "https://pixor.art/library/office/computer/", target: "_blank",
      rel: "noopener noreferrer"}, "Ordenadores de Pixor")));
  inspect(staff.find(person => person.id === selectedAgent) || staff[0]);
  return panel;
}
