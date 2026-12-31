import {api, h} from "./lib.js";
import {bilingual} from "./i18n.js";

export function contextSources(result) {
  if (result.error) return h("p", {role: "status"}, result.error);
  return h("div", null,
    h("p", {class: "company-role"}, bilingual(
      `${result.tokens} / ${result.budget} tokens de fuentes · ${result.filesIndexed} archivos indexados`,
      `${result.tokens} / ${result.budget} source tokens · ${result.filesIndexed} indexed files`)),
    result.sources.length ? result.sources.map(source => h("details", {class: "company-note"},
      h("summary", null, source.kind === "memory" ? bilingual("Acuerdo guardado #", "Saved agreement #") + source.id :
        `${source.path}:${source.start}–${source.end}`, source.match ? " · " + source.match : ""),
      h("pre", {class: "project-text"}, source.text))) : h("p", null, "No se encontraron fuentes relevantes."));
}

export function openContext(project, prompt) {
  const query = h("textarea", {required: true, maxlength: 3500, rows: 3, "aria-label": "Consulta del mapa"});
  query.value = prompt;
  const results = h("div", {role: "status"});
  const search = h("button", {type: "submit", class: "btn primary"}, "Buscar fuentes");
  const form = h("form", {class: "company-form", onsubmit: async event => {
    event.preventDefault();
    search.disabled = true;
    results.textContent = "Buscando en el proyecto…";
    try {
      const result = await api("api/company/run", {method: "POST",
        body: {op: "context_map", project, query: query.value.trim()}});
      results.replaceChildren(contextSources(result));
    } catch (error) {
      results.textContent = error.message;
    } finally { search.disabled = false; }
  }}, h("label", null, "Qué necesita saber el equipo", query), search, results);
  const dialog = h("dialog", {class: "company-git", "aria-labelledby": "context-title"},
    h("header", {class: "company-git-header"}, h("h2", {id: "context-title"}, "Mapa de contexto"),
      h("button", {type: "button", class: "btn small", onclick: () => dialog.close()}, "Cerrar")), form);
  dialog.addEventListener("close", () => dialog.remove(), {once: true});
  document.body.append(dialog);
  dialog.showModal();
  if (prompt.trim()) form.requestSubmit();
}
