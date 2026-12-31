// The page shell: polls /health and /metrics, keeps the masthead's state current and switches pages by the URL hash.
import {ApiError, S, api, emit, h, onChange, setText} from "./lib.js";
import * as monitor from "./monitor.js";
import * as settings from "./settings.js";
import * as company from "./company.js";
import {localizeShell, t} from "./i18n.js";

localizeShell();

const pages = {monitor, settings, company};
const pageNames = {monitor: "Monitor", settings: "Ajustes", company: "Estudio"};
const $ = (id) => document.getElementById(id);
let current = null;
const mounted = new Set();

function route() {
  let name = (location.hash.slice(1) || "monitor").split("/")[0];
  if (name === "chat" || name === "projects") {
    history.replaceState(null, "", name === "projects" ? "#company/proyectos" : "#company");
    name = "company";
  }
  const page = pages[name] ? name : "monitor";
  for (const [n, mod] of Object.entries(pages)) {
    const el = $(`page-${n}`);
    if (n === page && !mounted.has(n)) { mod.mount(el); mounted.add(n); }
    el.hidden = n !== page;
  }
  document.querySelectorAll(".tabs a").forEach((a) => {
    if (a.dataset.page === page) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  current = page;
  pages[page].show?.();
  document.title = `${t(pageNames[page])} · Tintero Redux`;
}

// ---------------------------------------------------------------- polling
let healthFails = 0;
async function pollHealth() {
  try {
    S.health = await api("health");
    healthFails = 0;
    if (S.conn === "down" || S.conn === "connecting") S.conn = "ok";
  } catch {
    if (++healthFails >= 2) S.conn = "down";
  }
  emit();
  const busy = S.health && S.health.status !== "ok";
  setTimeout(pollHealth, busy || S.conn === "down" ? 1500 : 5000);
}

let metricFails = 0, tick = 0;
async function pollMetrics() {
  if (document.visibilityState === "visible" && S.conn !== "down") {
    try {
      S.metrics = await api(monitor.showAll() ? "metrics?requests=all" : "metrics");
      metricFails = 0;
      if (S.conn === "key") S.conn = "ok";
      const state = S.metrics.live && S.metrics.live.state;
      // what a running request is writing (any client's: an agent's tool call too) - only while one runs
      S.live = state === "generating" || state === "reading" ? await api("status").catch(() => null) : null;
      // capacity and queue, and the models a request can name (LoRA aliases): they change rarely
      if (tick % 5 === 0) S.status = await api("v1/status").catch(() => S.status);
      if (tick % 30 === 0) S.models = await api("v1/models").then((r) => r.data || []).catch(() => S.models);
      tick++;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) S.conn = "key";
      else if (++metricFails >= 3) S.conn = "down";
    }
    emit();
  }
  setTimeout(pollMetrics, 1000);
}

// ---------------------------------------------------------------- masthead
const STATES = {
  idle: "Listo", generating: "Generando", reading: "Leyendo el contexto", unloaded: "Modelo descargado de memoria",
  reloading: "Recargando modelo", updating: "Actualizando", loading: "Cargando modelo",
  down: "Servicio desconectado", key: "Se necesita una clave API", connecting: "Conectando",
};
export function serverState() {
  if (S.conn === "down" || S.conn === "key" || S.conn === "connecting") return S.conn;
  const h = S.health;
  if (h && h.status === "reloading") return "reloading";
  if (h && h.status === "updating") return "updating";
  if (h && h.unloaded) return "unloaded";
  if (h && !h.ready) return "loading";
  return (S.metrics && S.metrics.live && S.metrics.live.state) || "idle";
}
export const stateLabel = (s) => STATES[s] || s;

function masthead() {
  const h = S.health;
  const s = serverState();
  const st = $("state");
  st.dataset.s = s;
  let label = stateLabel(s);
  const live = S.metrics && S.metrics.live;
  if (s === "generating" && live && live.tok_s) label = `Generando · ${live.tok_s.toFixed(1)} tok/s`;
  setText(st.querySelector(".state-text"), label);
  if (h) {
    const v = $("version");
    setText(v, `v${h.version}`);
    v.hidden = !h.version;
    setText($("model"), h.model_label || h.model || "");
  }
  const notice = $("notice");
  if (s === "key") {
    notice.className = "notice bad";
    notice.replaceChildren("El servicio requiere una clave API. ", Object.assign(document.createElement("a"),
      {href: "#settings", textContent: "Añádela en Ajustes"}), ".");
    notice.hidden = false;
  } else if (s === "down") {
    notice.className = "notice bad";
    notice.textContent = "El servicio local no responde. Tintero Redux volverá a conectarse cuando esté disponible.";
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }
}

function commands() {
  const search = h("input", {type: "text", placeholder: "Buscar sección…", "aria-label": "Buscar sección"});
  const links = h("nav", {"aria-label": "Destinos"});
  const dialog = h("dialog", {class: "studio-palette", "aria-label": "Ir a una sección"}, search, links);
  const destinations = [
    ["Monitor · Resumen", "#monitor"], ["Monitor · Equipo", "#monitor/equipo"],
    ["Monitor · Estadísticas", "#monitor/estadisticas"], ["Estudio · Conversación", "#company"],
    ["Estudio · Oficina", "#company/oficina"], ["Estudio · Encargos", "#company/encargos"],
    ["Estudio · Proyectos", "#company/proyectos"], ["Ajustes", "#settings"],
  ];
  const normalize = (text) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const filter = () => {
    const query = normalize(search.value.trim());
    const matches = destinations.filter(([label]) => normalize(label).includes(query));
    links.replaceChildren(...(matches.length
      ? matches.map(([label, hash]) => h("a", {href: hash, onclick: () => dialog.close()}, label))
      : [h("p", {class: "muted"}, "No hay secciones que coincidan.")]));
  };
  const open = () => {
    if (dialog.open) { dialog.close(); return; }
    search.value = "";
    filter();
    dialog.showModal();
    search.focus();
  };
  document.body.append(dialog);
  $("command-open").addEventListener("click", open);
  search.addEventListener("input", filter);
  search.addEventListener("keydown", (event) => {
    const first = links.querySelector("a");
    if (!first) return;
    if (event.key === "ArrowDown" || event.key === "Enter") {
      event.preventDefault();
      if (event.key === "Enter") first.click();
      else first.focus();
    }
  });
  window.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
    if (document.querySelector("dialog[open]:not(.studio-palette)")) return;
    event.preventDefault();
    open();
  });
}

onChange(masthead);
onChange(() => { if (current && mounted.has(current)) pages[current].update?.(); });
window.addEventListener("hashchange", route);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") emit(); });
commands();
route();
pollHealth();
pollMetrics();
