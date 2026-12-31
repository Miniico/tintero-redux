import {api, gib, h, secs} from "./lib.js";
import {locale, t} from "./i18n.js";

export function benchmarkPanel() {
  const content = h("div", {role: "status"});
  const start = h("button", {type: "button", class: "btn primary", disabled: true, onclick: async () => {
    if (!confirm(t("La comparación recargará el modelo y pausará nuevas peticiones. Al terminar restaurará tu perfil. ¿Empezar?"))) return;
    start.disabled = true;
    await load("start");
  }}, "Comparar Equipo y Velocidad");
  let timer;
  const req = op => api("api/redux/benchmark", {method: "POST", body: {op}});
  const panel = h("section", {class: "dash-card redux-benchmark"},
    h("h2", null, "Pruebas de perfiles"),
    h("p", null, "Dos encargos de Python en paralelo. Se mide el tiempo desde el envío, la VRAM observada y los casos de prueba correctos."),
    start, content);

  async function load(op = "status") {
    clearTimeout(timer);
    try {
      const state = await req(op);
      start.disabled = !state.available || state.state === "running";
      const results = state.state === "running" ? state.results : state.last?.results || state.results;
      const headings = ["Perfil", "Primer token (mediana)", "Duración total", "Tok/s de la tanda", "Pico VRAM (GPU)", "Pruebas"];
      content.replaceChildren(
        h("p", null, state.phase || state.error || (!state.available ? "Este modelo no tiene ambos perfiles configurados." :
          state.last ? `${state.last.model} · ${state.last.context.toLocaleString(locale)} tokens · ${new Date(state.last.time * 1000).toLocaleString(locale)}` :
          "Aún no hay mediciones.")),
        results?.length ? h("div", {class: "dash-table-wrap"}, h("table", {class: "dash-table"},
          h("thead", null, h("tr", null, headings.map(label => h("th", {scope: "col"}, label)))),
          h("tbody", null, results.map(row => h("tr", null, h("th", {scope: "row"}, row.profile === "team" ? "Equipo" : "Velocidad"),
            h("td", null, secs(row.first)), h("td", null, secs(row.elapsed)), h("td", null, row.tokensPerSecond.toFixed(1)),
            h("td", null, row.peakVram === null ? "—" : gib(row.peakVram) + " GiB"),
            h("td", null, `${row.passed} / ${row.tests}`)))))) : null);
      if (state.state === "running") timer = setTimeout(load, 1800);
    } catch (error) {
      start.disabled = false;
      content.textContent = error.message;
    }
  }
  return {panel, load};
}
