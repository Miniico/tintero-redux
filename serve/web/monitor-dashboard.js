import {S, bar, clock, ctx, gib, h, secs, setText, spark} from "./lib.js";
import {serverState, stateLabel} from "./app.js";
import {benchmarkPanel} from "./monitor-benchmark.js";
import {locale} from "./i18n.js";

const pages = [["resumen", "Resumen", "#monitor"], ["equipo", "Equipo", "#monitor/equipo"],
  ["estadisticas", "Estadísticas", "#monitor/estadisticas"], ["pruebas", "Pruebas", "#monitor/pruebas"]];
const quantities = new Intl.NumberFormat(locale, {maximumFractionDigits: 1});
const ends = {stop: "Completada", length: "Límite", error: "Error", disconnect: "Desconectada",
  cancel: "Cancelada", abort: "Cancelada", tool_calls: "Herramienta"};
const valid = Number.isFinite;
const number = (value) => valid(value) ? quantities.format(value) : "—";
const unit = (value, label) => valid(value) ? number(value) + (label === "%" ? "" : " ") + label : "—";
const memory = (used, total) => valid(used) && total > 0 ? `${gib(used)} / ${gib(total)} GiB` : "—";
const rate = (value) => unit(value, "tok/s");
const average = (rows, key) => {
  const values = rows.map((row) => row[key]).filter(valid);
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
};
const total = (rows, key) => rows.reduce((sum, row) => sum + (valid(row[key]) ? row[key] : 0), 0);

function datum(label, value, note) {
  return h("div", {class: "dash-datum"}, h("span", null, label), h("strong", null, value),
    note && h("small", null, note));
}

function card(title, subtitle, body, className = "") {
  return h("section", {class: `dash-card ${className}`},
    h("header", {class: "dash-card-heading"}, h("h2", null, title), subtitle && h("p", null, subtitle)), body);
}

function progress(label, value, limit, formatted, color = "") {
  const track = bar(color);
  const fraction = valid(value) && limit > 0 ? Math.max(0, Math.min(1, value / limit)) : null;
  track.set(fraction ?? 0);
  if (fraction !== null) {
    track.setAttribute("role", "meter");
    track.setAttribute("aria-label", label);
    track.setAttribute("aria-valuenow", Math.round(fraction * 100));
    track.setAttribute("aria-valuetext", formatted);
  }
  return h("div", {class: "dash-progress"}, h("div", null, h("span", null, label), h("b", null, formatted)), track);
}

function trace(values, max, cls) {
  const line = spark(cls);
  line.draw(values, max);
  return line;
}

function table(headings, rows) {
  return h("div", {class: "dash-table-scroll"}, h("table", {class: "dash-table"},
    h("thead", null, h("tr", null, headings.map((heading) => h("th", {scope: "col"}, heading)))),
    h("tbody", null, rows.map((row) => h("tr", null, row.map((cell, index) =>
      h(index ? "td" : "th", index ? null : {scope: "row"}, cell)))))));
}

function empty(text) {
  return h("p", {class: "dash-empty"}, text);
}

function modelName(engine = {}) {
  return S.health?.model_label || engine.model_label || (/^qwen4$/i.test(S.health?.model || engine.model || "")
    ? "Qwen4-35B-A3B" : engine.model || S.health?.model || "Modelo local");
}

function statusPill() {
  const state = serverState();
  return h("span", {class: "dash-status", dataset: {state}}, h("i", {"aria-hidden": "true"}), stateLabel(state));
}

function overview(m) {
  const {hardware: hw = {}, hardware_static: st = {}, history = {}, engine = {}, live = {}, totals = {}} = m;
  const recent = m.requests || [];
  const last = recent.find((row) => valid(row.decode_tok_s));
  const generating = serverState() === "generating";
  const reading = serverState() === "reading";
  const slots = S.health?.active_slots ?? engine.active_slots;
  const samples = (history.tok_s || []).filter(valid);
  const top = Math.ceil(Math.max(1, ...samples) / 10) * 10;
  const activity = card("Actividad del modelo", "Generación en los últimos 60 segundos", [
    h("div", {class: "dash-activity-title"}, h("div", null,
      h("strong", {class: "dash-live-number"}, number(generating ? live.tok_s : last?.decode_tok_s)),
      h("span", null, "tok/s"), h("p", null, generating ? "En directo" : last ? "Última generación registrada" : "Esperando la primera respuesta")),
    statusPill()),
    h("div", {class: "dash-chart"}, h("div", {class: "dash-chart-scale", "aria-hidden": "true"},
      h("span", null, samples.length ? top : "—"), h("span", null, "0")), trace(history.tok_s, top)),
    h("div", {class: "dash-chart-axis", "aria-hidden": "true"}, h("span", null, "−60 s"), h("span", null, "−30 s"), h("span", null, "Ahora")),
    h("footer", {class: "dash-activity-footer"},
      datum("Lectura de contexto", rate(reading ? live.prefill_tok_s_mean : recent.find((row) => valid(row.prefill_tok_s))?.prefill_tok_s)),
      datum("En ejecución", slots ? `${number(live.active)} / ${number(slots)}` : number(live.active)),
      datum("En cola", number(live.queued))),
  ], "dash-activity");
  const machine = card("Equipo local", st.gpu_name, [
    h("div", {class: "dash-hw-values"}, datum("Carga GPU", unit(hw.gpu_util, "%")),
      datum("Temperatura", unit(hw.gpu_temp, "°C"))),
    progress("VRAM", hw.gpu_mem_used, hw.gpu_mem_total, memory(hw.gpu_mem_used, hw.gpu_mem_total), "cobalt"),
    progress("RAM", hw.ram_used, hw.ram_total, memory(hw.ram_used, hw.ram_total), "mint"),
    progress("CPU", hw.cpu, 100, unit(hw.cpu, "%")),
  ], "dash-local");
  return [
    h("div", {class: "dash-overview-grid"}, activity, machine),
    card("Modelo y sesión", null, table(["Modelo", "Contexto", "Peticiones", "Tokens de salida", "Capacidades"], [[
      h("span", {class: "dash-model-label"}, h("i", {"aria-hidden": "true"}), modelName(engine)),
      ctx(engine.max_context ?? S.health?.max_context), number(totals.requests), number(totals.output_tokens),
      engine.images || S.health?.images ? "Texto e imágenes" : engine.model ? "Texto" : "—",
    ]])),
  ];
}

function hardware(m) {
  const {hardware: hw = {}, hardware_static: st = {}, history = {}, experts = {}} = m;
  const threads = Array.isArray(hw.cpu_per_thread) ? hw.cpu_per_thread : [];
  const expertTiers = [["VRAM", experts.vram], ["RAM", experts.ram], ["Disco", experts.disk]];
  return [
    h("div", {class: "dash-hardware-grid"},
      card("Procesador", st.cpu_name, [progress("Uso de CPU", hw.cpu, 100, unit(hw.cpu, "%")),
        threads.length ? h("div", {class: "dash-thread-grid", "aria-label": "Uso por hilo lógico"},
          threads.map((value, index) => h("div", {class: "dash-thread",
            style: {background: `color-mix(in srgb, var(--cobalt) ${valid(value) ? Math.min(60, Math.max(0, value * .6)) : 0}%, var(--paper-deep))`}},
          h("span", null, `H${index + 1}`), h("b", null, unit(value, "%"))))) : trace(history.cpu, 100),
        st.threads && h("p", {class: "dash-caption"}, `${number(st.threads)} hilos lógicos`)]),
      card("Memoria y disco", null, [
        progress("RAM del sistema", hw.ram_used, hw.ram_total, memory(hw.ram_used, hw.ram_total), "mint"),
        progress("Disco de instalación", hw.disk_used, hw.disk_total, memory(hw.disk_used, hw.disk_total)),
        h("div", {class: "dash-hw-values"}, datum("Lectura", unit(hw.disk_read_mb, "MiB/s")),
          datum("Escritura", unit(hw.disk_write_mb, "MiB/s"))),
      ]),
      card("Tarjeta gráfica", st.gpu_name, [
        progress("VRAM", hw.gpu_mem_used, hw.gpu_mem_total, memory(hw.gpu_mem_used, hw.gpu_mem_total), "cobalt"),
        progress("Uso de GPU", hw.gpu_util, 100, unit(hw.gpu_util, "%")),
        h("div", {class: "dash-hw-values"}, datum("Temperatura", unit(hw.gpu_temp, "°C")),
          datum("Potencia GPU", unit(hw.gpu_power, "W"))),
        trace(history.gpu_util, 100),
      ])),
    experts.total ? card("Distribución de expertos", modelName(m.engine), [
      h("div", {class: "dash-hw-values dash-tier-values"}, expertTiers.map(([label, count]) => datum(label, number(count)))),
      progress("Aciertos en caché", experts.hit_rate_session, 1, unit(
        valid(experts.hit_rate_session) ? 100 * experts.hit_rate_session : null, "%"), "mint"),
      experts.host_pool_mib && h("p", {class: "dash-caption"}, `Memoria de trabajo en RAM · ${number(experts.host_pool_mib)} MiB`),
    ]) : null,
  ];
}

function usageCharts(rows) {
  const times = rows.map((row) => row.time);
  const end = Math.floor(Math.max(...times) / 60) * 60;
  const start = Math.max(end - 11 * 60, Math.floor(Math.min(...times) / 60) * 60);
  const counts = Array.from({length: 1 + (end - start) / 60}, (_, i) => ({time: start + i * 60, count: 0}));
  for (const row of rows) {
    const bucket = Math.floor((row.time - start) / 60);
    if (counts[bucket]) counts[bucket].count += 1;
  }
  const peak = Math.max(1, ...counts.map(({count}) => count));
  const latencies = rows.filter((row) => valid(row.first_token_s)).slice(0, 30).reverse();
  const time = new Intl.DateTimeFormat("es", {hour: "2-digit", minute: "2-digit"});
  const stamp = (value) => time.format(value * 1000);
  return h("div", {class: "dash-overview-grid dash-trend-grid"},
    card("Peticiones por minuto", `${stamp(start)}${end === start ? "" : ` – ${stamp(end)}`}`,
      h("ol", {class: "dash-volume", "aria-label": "Número de peticiones por minuto"},
        counts.map(({time: value, count}) => h("li", {
          title: `${stamp(value)} · ${number(count)}`, "aria-label": `${stamp(value)} · ${number(count)} peticiones`,
        }, h("i", {style: {height: `${100 * count / peak}%`}}))))),
    card("Tiempo hasta el primer token", latencies.length ? `Últimas ${number(latencies.length)} peticiones con medición` : null, [
      latencies.length
        ? datum("Última medición", secs(latencies.at(-1).first_token_s))
        : empty("La latencia se mide cuando el modelo empieza a generar."),
      latencies.length > 1 && trace(latencies.map((row) => row.first_token_s), null, "dash-latency"),
    ]));
}

export function dashboard(root, mountDetails, updateDetails) {
  let view, range = 0, signature;
  const title = h("h1", null, "Monitor");
  const nav = h("nav", {class: "dash-tabs", "aria-label": "Vistas de Monitor"},
    pages.map(([key, label, href]) => h("a", {href, dataset: {view: key}}, label)));
  const updated = h("span", {class: "dash-updated"});
  const content = h("div", {class: "dash-content"});
  const benchmark = benchmarkPanel();
  const rangePicker = h("select", {onchange: (event) => {
    range = Number(event.target.value);
    update();
  }}, h("option", {value: "0"}, "Sesión actual"), h("option", {value: "15"}, "Últimos 15 min"),
  h("option", {value: "60"}, "Última hora"));
  const filter = h("label", {class: "dash-filter", hidden: true}, "Periodo", rangePicker);
  const detailsBody = h("div", {class: "dash-details-body"});
  const details = h("details", {class: "dash-details", hidden: true}, h("summary", null, "Diagnóstico técnico"), detailsBody);
  details.addEventListener("toggle", () => { if (details.open && view === "estadisticas") updateDetails(); });
  mountDetails(detailsBody);
  root.append(
    h("div", {class: "dash-heading"}, h("div", null, title, h("p", null, "Actividad y recursos de tu instalación local")),
      h("a", {class: "btn primary dash-chat", href: "#company"}, "Abrir Estudio", h("span", {"aria-hidden": "true"}, "↗"))),
    h("div", {class: "dash-toolbar"}, nav, h("div", {class: "dash-toolbar-end"}, updated, filter)),
    content, details, benchmark.panel,
  );

  function show() {
    const sub = location.hash.split("/")[1];
    view = pages.some(([key]) => key === sub) ? sub : "resumen";
    for (const link of nav.children) {
      if (link.dataset.view === view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    filter.hidden = details.hidden = view !== "estadisticas";
    benchmark.panel.hidden = view !== "pruebas";
    content.hidden = view === "pruebas";
    if (view === "pruebas") benchmark.load();
    signature = undefined;
    update();
  }

  function update() {
    const m = S.metrics;
    const disconnected = ["down", "key"].includes(S.conn);
    setText(updated, disconnected ? "Sin datos en directo" : m ? `Actualizado ${clock(m.time)}` : "Conectando…");
    if (!m || disconnected) {
      signature = undefined;
      content.replaceChildren(empty(disconnected ? "Las métricas aparecerán cuando el servicio local responda." : "Cargando métricas del servicio local…"));
      return;
    }
    if (view === "resumen") content.replaceChildren(...overview(m).filter(Boolean));
    if (view === "equipo") content.replaceChildren(...hardware(m).filter(Boolean));
    if (view === "estadisticas") {
      const recent = m.requests || [];
      const from = range > 0 ? (m.time || Date.now() / 1000) - 60 * range : 0;
      const rows = recent.filter((row) => row.time >= from);
      const key = [range, m.requests_kept, rows.length, rows[0]?.time, rows.at(-1)?.time, m.totals?.requests].join("/");
      if (key !== signature) {
        signature = key;
        const byModel = new Map();
        for (const row of rows) {
          const model = row.model || m.engine?.model || "Modelo local";
          if (!byModel.has(model)) byModel.set(model, []);
          byModel.get(model).push(row);
        }
        const trimmed = recent.length < (m.totals?.requests || 0);
        const latency = average(rows, "first_token_s");
        content.replaceChildren(...[
          h("div", {class: "dash-stat-grid"},
            datum("Peticiones registradas", number(rows.length)), datum("Tokens generados", number(total(rows, "output_tokens"))),
            datum("Primer token · media", valid(latency) ? secs(latency) : "—"), datum("Generación · media", rate(average(rows, "decode_tok_s")))),
          rows.length ? card("Por modelo", null, table(["Modelo", "Peticiones", "Entrada", "Salida", "Velocidad media"],
            [...byModel].map(([model, subset]) => [model === m.engine?.model ? modelName(m.engine) : model,
              number(subset.length), number(total(subset, "prompt_tokens")), number(total(subset, "output_tokens")),
              rate(average(subset, "decode_tok_s"))]))) : null,
          rows.length ? usageCharts(rows) : null,
          card("Peticiones recientes", trimmed ? "La tabla usa las últimas peticiones conservadas en esta sesión." : "Datos registrados desde el arranque del servicio.",
            rows.length ? table(["Hora", "API", "Entrada", "Salida", "Primer token", "Generación", "Resultado"],
              rows.slice(0, 30).map((row) => [clock(row.time), row.api || "—", number(row.prompt_tokens),
                number(row.output_tokens), valid(row.first_token_s) ? secs(row.first_token_s) : "—",
                rate(row.decode_tok_s), ends[row.finish] || row.finish || "—"]))
              : empty("Todavía no hay peticiones en este periodo. Envía un mensaje desde Estudio para empezar.")),
        ].filter(Boolean));
      }
      if (details.open) updateDetails();
    }
  }
  return {show, update, wantsHistory: () => view === "estadisticas"};
}
