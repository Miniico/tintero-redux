// Local server, API key, connections and updates.
import {S, api, copy, ctx, emit, getKey, h, int, setKey, setText, tokens} from "./lib.js";
import {changeLanguage, language} from "./i18n.js";

const el = {};
let loaded = false;
const performanceNames = {team: "Equipo", speed: "Velocidad"};
const performanceDetails = {
  team: {
    description: "Atiende varias peticiones a la vez. Úsalo cuando Inés y los empleados deban trabajar en paralelo.",
  },
  speed: {
    description: "Dedica la GPU a una petición. Úsalo para programar o conversar cuando quieras que esa respuesta salga antes. Las demás esperan su turno.",
  },
};

function setting(label, help, control, extra) {
  return h("div", {class: "setting"}, h("div", {class: "label"}, label), h("div", {class: "control"}, control),
    help ? h("div", {class: "help"}, help) : null, extra || null);
}
function status() {
  const s = h("div", {class: "status-line help"});
  s.say = (text, kind = "") => { s.className = `status-line help ${kind}`; s.textContent = text || ""; };
  return s;
}
function snippet(text) {
  const btn = h("button", {class: "btn small", type: "button", onclick: () => copy(btn.text, btn)}, "Copiar");
  const code = h("code");
  const box = h("div", {class: "snippet"}, h("pre", null, code), btn);
  box.set = (t) => { btn.text = t; setText(code, t); };
  box.set(text);
  return box;
}

export function mount(root) {
  const interfaceLanguage = h("select", {"aria-label": "Idioma de la interfaz",
    onchange: event => changeLanguage(event.currentTarget.value)},
  h("option", {value: "es"}, "Español"), h("option", {value: "en"}, "English"));
  interfaceLanguage.value = language;
  // --- server
  el.facts = h("dl", {class: "kv"});
  el.ctxIn = h("input", {type: "number", step: 1024, "aria-label": "Tamaño del contexto en tokens"});
  el.ctxBtn = h("button", {class: "btn", type: "button", onclick: applyContext}, "Aplicar");
  el.ctxHelp = h("span");
  el.ctxStatus = status();
  el.performance = h("select", {"aria-label": "Perfil de rendimiento"});
  el.performanceBtn = h("button", {class: "btn", type: "button", onclick: applyPerformance}, "Cambiar perfil");
  el.performanceCards = new Map(Object.entries(performanceDetails).map(([key, info]) => {
    const active = h("span", {class: "performance-active", hidden: true}, "Activo");
    const card = h("article", {class: "performance-card"}, h("h3", null, performanceNames[key], active),
      h("p", null, info.description));
    return [key, {card, active}];
  }));
  const performanceHelp = h("div", {class: "performance-help"},
    h("div", {class: "performance-grid"}, [...el.performanceCards.values()].map(({card}) => card)),
    h("p", null, "La capacidad depende del perfil del motor y del hardware. Al cambiar de perfil, el servicio local recarga Qwen4."));
  el.performanceSetting = setting("Rendimiento",
    performanceHelp,
    [el.performance, el.performanceBtn]);
  el.performanceSetting.hidden = true;
  el.budgetIn = h("input", {type: "number", min: 0, step: 256, "aria-label": "Límite de razonamiento en tokens"});
  el.budgetBtn = h("button", {class: "btn", type: "button", onclick: applyBudget}, "Aplicar");
  el.budgetStatus = status();
  el.budget = setting("Límite de razonamiento",
    "Máximo de tokens que el modelo puede dedicar a razonar. Usa 0 para quitar el límite. Afecta a todos los clientes.",
    [el.budgetIn, el.budgetBtn], el.budgetStatus);

  // --- API key
  el.key = h("input", {type: "password", autocomplete: "off", placeholder: "Sin clave", "aria-label": "Clave de API"});
  el.key.value = getKey();
  el.keyStatus = status();

  // --- connect
  el.urls = h("dl", {class: "kv"});
  el.snipOpenAI = snippet("");
  el.snipClaude = snippet("");
  el.snipCurl = snippet("");

  // --- MCP and updates
  el.mcp = h("div");
  el.update = h("div");

  root.append(h("header", {class: "dash-heading"}, h("div", null, h("h1", null, "Ajustes"),
    h("p", null, "Modelo, acceso local e integraciones"))),
    h("div", {class: "settings studio-settings"},
    h("section", {class: "wide"}, h("h2", {class: "section"}, "Idioma"),
      setting("Idioma de la interfaz", null, interfaceLanguage)),
    h("section", {class: "wide"},
      h("h2", {class: "section"}, "Servicio local", h("span", {class: "aside"}, "Los cambios afectan a todos los clientes")),
      el.facts,
      el.performanceSetting,
      setting("Tamaño del contexto", el.ctxHelp, [el.ctxIn, el.ctxBtn], el.ctxStatus),
      el.budget),
    h("section", null,
      h("h2", {class: "section"}, "Clave de API"),
      setting("Clave", "Solo se necesita si el servicio arrancó con --api-key o TINTERO_API_KEY.",
        [el.key, h("button", {class: "btn", type: "button", onclick: saveKey}, "Guardar")], el.keyStatus)),
    h("section", null, h("h2", {class: "section"}, "Motor de inferencia"),
      h("p", null, "Tintero Redux se basa en Tintero, el proyecto de Sergio (GodGMN) y sus colaboradores."),
      el.update),
    h("section", {class: "wide"}, h("h2", {class: "section"}, "Servidores MCP"), el.mcp),
    h("section", {class: "wide"},
      h("h2", {class: "section"}, "Conectar herramientas",
        h("span", {class: "aside"}, "OpenAI y Anthropic comparten puerto")),
      el.urls,
      h("p", {class: "kicker"}, "SDK de OpenAI"), el.snipOpenAI,
      h("p", {class: "kicker"}, "Claude Code y SDK de Anthropic"), el.snipClaude,
      h("p", {class: "kicker"}, "curl"), el.snipCurl)));
}

export function show() {
  refresh();
  update();
}

async function refresh() {
  try {
    const [c, b] = await Promise.all([api("api/context"), api("api/thinking-budget")]);
    S.context = c;
    S.budget = b;
    if (!loaded || document.activeElement !== el.ctxIn) el.ctxIn.value = c.context;
    if (document.activeElement !== el.budgetIn) el.budgetIn.value = b.budget;
    el.performance.replaceChildren(...(c.performance_profiles || []).map((key) =>
      h("option", {value: key}, performanceNames[key] || key)));
    el.performance.value = c.reload?.performance_profile && ["waiting", "running"].includes(c.reload.state)
      ? c.reload.performance_profile : c.performance_profile;
    loaded = true;
    if (c.reload && (c.reload.state === "waiting" || c.reload.state === "running")) watchReload();
  } catch (e) {
    el.ctxStatus.say(e.status === 401 ? "Añade la clave de API para cambiar los ajustes del servicio." : e.message, "bad");
  }
  api("mcp").then((m) => { S.mcp = m; drawMcp(); }).catch(() => {});
  loadUpdate(false);
  update();
}

export function update() {
  if (!el.facts) return;
  const hl = S.health || {};
  const c = S.context;
  const fact = (k, v) => [h("dt", null, k), h("dd", null, v)];
  el.facts.replaceChildren(
    ...fact("Modelo", hl.model_label || hl.model || "–"),
    ...fact("Versión", hl.version ? `v${hl.version}` : "–"),
    ...fact("Contexto", hl.max_context ? `${int(hl.max_context)} tokens` : "–"),
    ...fact("Conversaciones simultáneas", S.status?.concurrency?.serving || hl.active_slots || 1),
    ...fact("Imágenes", hl.images ? "Sí" : "No"),
    ...fact("Clave de API", hl.api_key ? "Obligatoria" : "Sin configurar"),
    ...(hl.ablate?.available ? fact("Ablación", S.metrics?.engine?.ablate_per_request !== 1 ? "Activa en todas las peticiones"
      : hl.ablate.default ? "Activa por defecto, configurable por petición"
        : "Desactivada por defecto, configurable por petición") : []));
  if (c) {
    el.ctxIn.min = c.min;
    el.ctxIn.max = c.max;
    const tested = c.tested && c.tested < c.max ? ` Comprobado hasta ${ctx(c.tested)}.` : "";
    const load = c.load_s ? ` La última carga tardó ${Math.round(c.load_s)} s.` : "";
    setText(el.ctxHelp, `De ${ctx(c.min)} a ${ctx(c.max)} tokens. Cambiarlo vuelve a cargar el modelo.${tested}${load}`);
  }
  el.performanceSetting.hidden = !c?.performance_profiles?.length;
  for (const [key, {card, active}] of el.performanceCards) {
    card.hidden = !c?.performance_profiles?.includes(key);
    active.hidden = c?.performance_profile !== key;
  }
  el.performanceBtn.disabled = el.performance.disabled = watching || !hl.ready;
  el.budget.hidden = !(S.budget && S.budget.supported);
  const base = new URL(".", location.href).href.replace(/\/$/, "");
  const model = hl.model || "modelo";
  // the key itself never goes on screen: the snippets name it, and a placeholder stands in for it
  const key = hl.api_key ? "TU_CLAVE" : "none";
  el.urls.replaceChildren(
    ...fact("URL base de OpenAI", `${base}/v1`),
    ...fact("URL base de Anthropic", base),
    ...fact("Modelo", model));
  const py = JSON.stringify;          // a JSON string is a Python string literal
  el.snipOpenAI.set(`from openai import OpenAI\n\nclient = OpenAI(base_url=${py(`${base}/v1`)}, api_key=${py(key)})\n` +
    `r = client.chat.completions.create(model=${py(model)}, messages=[{"role": "user", "content": "Hola"}])\n` +
    `print(r.choices[0].message.content)`);
  el.snipClaude.set(`ANTHROPIC_BASE_URL=${sh(base)} ANTHROPIC_AUTH_TOKEN=${sh(key)} ANTHROPIC_MODEL=${sh(model)} claude`);
  const req = JSON.stringify({model, messages: [{role: "user", content: "Hola"}]});
  el.snipCurl.set(`curl ${sh(`${base}/v1/chat/completions`)} \\\n  -H 'Content-Type: application/json'` +
    (hl.api_key ? ` \\\n  -H ${sh(`Authorization: Bearer ${key}`)}` : "") + ` \\\n  -d ${sh(req)}`);
}

// a POSIX shell word: as it is when plain, else in single quotes
function sh(text) {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
}

// ---------------------------------------------------------------- actions
async function applyContext() {
  const n = parseInt(el.ctxIn.value, 10);
  const c = S.context;
  if (!c) { el.ctxStatus.say("Todavía no se conoce el rango de contexto. Comprueba si el servicio pide una clave de API.", "bad"); return; }
  if (!n || n < c.min || n > c.max) { el.ctxStatus.say(`Elige un tamaño entre ${c.min} y ${c.max}.`, "bad"); return; }
  if (n === c.context) { el.ctxStatus.say("Ese es el tamaño actual."); return; }
  if (!confirm(`¿Recargar el modelo con un contexto de ${int(n)} tokens? Las peticiones esperarán hasta que termine.`)) return;
  el.ctxBtn.disabled = true;
  try {
    await api("api/context", {method: "POST", body: {max_context: n}});
    watchReload();
  } catch (e) {
    el.ctxStatus.say(e.message, "bad");
    el.ctxBtn.disabled = false;
  }
}

async function applyPerformance() {
  const c = S.context;
  const profile = el.performance.value;
  if (!c?.performance_profiles?.includes(profile) || watching) return;
  if (profile === c.performance_profile) {
    el.ctxStatus.say(`El perfil ${performanceNames[profile]} ya está activo.`);
    return;
  }
  if (!confirm(`¿Cambiar al perfil ${performanceNames[profile]}? El servicio local recargará Qwen4.`)) return;
  el.ctxBtn.disabled = el.performanceBtn.disabled = el.performance.disabled = true;
  try {
    await api("api/context", {method: "POST", body: {max_context: c.context, performance_profile: profile}});
    watchReload();
  } catch (e) {
    el.ctxStatus.say(e.message, "bad");
    el.ctxBtn.disabled = el.performanceBtn.disabled = el.performance.disabled = false;
  }
}

let watching = false;
async function watchReload() {
  if (watching) return;
  watching = true;
  el.ctxBtn.disabled = el.performanceBtn.disabled = el.performance.disabled = true;
  try {
    for (;;) {
      const c = await api("api/context");
      S.context = c;
      const r = c.reload || {};
      if (r.state === "waiting") el.ctxStatus.say("Esperando a que termine la petición en curso…");
      else if (r.state === "running") el.ctxStatus.say(r.performance_profile
        ? `Cargando el perfil ${performanceNames[r.performance_profile]}…`
        : `Recargando el modelo de ${tokens(r.from)} a ${tokens(r.to)} tokens…`);
      else {
        if (r.state === "failed") el.ctxStatus.say(r.error || "No se pudo recargar el modelo.", "bad");
        else if (r.state === "done") el.ctxStatus.say(r.performance_profile
          ? `Perfil ${performanceNames[c.performance_profile]} activo.`
          : `El modelo usa ahora ${int(c.context)} tokens de contexto.`, "good");
        el.ctxIn.value = c.context;
        if (c.performance_profile) el.performance.value = c.performance_profile;
        break;
      }
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  } catch (e) {
    el.ctxStatus.say(e.message, "bad");
  }
  watching = false;
  el.ctxBtn.disabled = el.performanceBtn.disabled = el.performance.disabled = false;
  emit();
}

async function applyBudget() {
  const n = parseInt(el.budgetIn.value, 10);
  try {
    const b = await api("api/thinking-budget", {method: "POST", body: {budget: Number.isFinite(n) ? n : 0}});
    S.budget = b;
    el.budgetStatus.say(b.budget ? `El razonamiento se detiene después de ${int(b.budget)} tokens.` : "Razonamiento sin límite.", "good");
  } catch (e) {
    el.budgetStatus.say(e.message, "bad");
  }
}

async function saveKey() {
  setKey(el.key.value.trim());
  try {
    await api("metrics");
    el.keyStatus.say(getKey() ? "Clave guardada y aceptada por el servicio." : "Configuración guardada sin clave.", "good");
    S.conn = "ok";
    refresh();
  } catch (e) {
    el.keyStatus.say(e.status === 401 ? "La clave se guardó, pero el servicio la rechazó." : e.message, "bad");
  }
  emit();
}

// ---------------------------------------------------------------- MCP
function drawMcp() {
  const m = S.mcp;
  if (!m || !m.servers?.length) {
    el.mcp.replaceChildren(h("p", {class: "muted"}, "No hay servidores MCP configurados."));
    return;
  }
  const states = {ready: "Listo", starting: "Iniciando", new: "Pendiente", error: "Error", stopped: "Detenido",
    disabled: "Desactivado", failed: "Error"};
  el.mcp.replaceChildren(...m.servers.map((s) => {
    const tools = s.tools || [];
    const help = tools.length ? h("details", {class: "settings-tools"}, h("summary", null, "Ver herramientas"),
      h("p", null, tools.map(t => t.name).join(", "))) : "Sin herramientas disponibles";
    return setting([s.name, " ", h("span", {class: "muted mono"}, `${s.transport} · ${states[s.status] || s.status}`)],
      s.error || help, h("span", {class: "num"}, `${tools.length} ${tools.length === 1 ? "herramienta" : "herramientas"}`));
  }));
}

// ---------------------------------------------------------------- updates
async function loadUpdate(force) {
  try {
    const u = await api(force ? "api/update?force=1" : "api/update");
    const rows = [setting("Versión instalada", null, h("span", {class: "num"}, `v${u.current}`))];
    if (!u.enabled) {
      rows.push(h("p", {class: "muted"}, "La búsqueda de actualizaciones está desactivada (TINTERO_UPDATE_CHECK=0)."));
    } else if (u.error) {
      rows.push(h("div", {class: "status-line bad"}, "No se pudieron comprobar las actualizaciones.",
        h("details", null, h("summary", null, "Detalle técnico"), h("p", null, u.error))));
    } else if (u.latest) {
      rows.push(setting("Última versión", null,
        /^https?:\/\//i.test(u.latest.url || "")
          ? h("a", {href: u.latest.url, target: "_blank", rel: "noopener noreferrer", class: "num"}, u.latest.tag)
          : h("span", {class: "num"}, u.latest.tag)));
      if (u.newer) rows.push(h("p", {class: "status-line"}, "Hay una versión nueva disponible. Consulta los detalles en su página de publicación."));
      if (!u.newer) rows.push(h("p", {class: "status-line good"}, "Tintero está al día."));
    }
    rows.push(h("button", {class: "btn small", type: "button", onclick: () => loadUpdate(true)}, "Buscar actualizaciones de Tintero"));
    el.update.replaceChildren(...rows);
  } catch (e) {
    el.update.replaceChildren(h("p", {class: "status-line bad"}, e.message));
  }
}
