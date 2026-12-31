import {api, h} from "./lib.js";
import {bilingual} from "./i18n.js";

const endpoint = "api/redux/update";
const text = (es, en) => bilingual(es, en);
const request = (op, fields = {}) => api(endpoint, {method: "POST", body: {op, ...fields}});

export function updatePanel(root) {
  let busy = false, pollTimer;
  const native = window.chrome?.webview && window.reduxNativeUpdater === true;
  const message = h("p", {role: "status"});
  const content = h("div");
  root.append(content, message);

  async function load(force = false) {
    clearTimeout(pollTimer);
    if (busy) return;
    busy = true;
    try { render(await request("check", {force})); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }

  async function download() {
    if (busy) return;
    busy = true;
    try { render(await request("download")); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }

  async function poll() {
    if (!root.isConnected) return;
    try { render(await api(endpoint)); }
    catch (error) { message.textContent = error.message; }
  }

  function render(state) {
    clearTimeout(pollTimer);
    const items = [h("p", null, text("Redux instalado", "Installed Redux") + " · " + (state.current || "—"))];
    if (state.latest) items.push(h("p", null, text("Última release estable", "Latest stable release") + " · " + state.latest.version));
    if (!state.enabled) items.push(h("p", null, text("Actualizaciones desactivadas en esta sesión.", "Updates are disabled in this session.")));
    else if (state.phase === "downloading") items.push(h("p", null, text("Descargando y verificando el ZIP…", "Downloading and verifying the ZIP…")));
    else if (state.phase === "ready") items.push(h("p", null, text("Descarga verificada. Puedes instalarla cuando el equipo esté libre.",
      "Download verified. You can install it when the team is idle.")));
    else if (state.latest && !state.newer) items.push(h("p", null, text("Redux está al día.", "Redux is up to date.")));
    if (state.last?.phase === "restored") items.push(h("p", {class: "status-line bad"}, text("Se recuperó la versión anterior.",
      "The previous version was restored."), state.last.error ? " " + state.last.error : ""));
    if (state.last?.phase === "installed" && state.last.version === state.current)
      items.push(h("p", {class: "status-line good"}, text("Actualización instalada.", "Update installed.")));
    if (state.error) items.push(h("p", {class: "status-line bad"}, state.error));
    const pending = state.phase === "downloading" || state.phase === "installing";
    items.push(h("button", {type: "button", class: "btn small", disabled: !state.enabled || pending,
      onclick: () => load(true)}, text("Buscar actualizaciones de Redux", "Check for Redux updates")));
    if (state.enabled && state.newer && state.latest?.archive && !pending && state.phase !== "ready") {
      items.push(h("button", {type: "button", class: "btn", onclick: async event => {
        event.currentTarget.disabled = true;
        try { await download(); } finally { event.currentTarget.disabled = false; }
      }}, text("Descargar actualización", "Download update")));
    }
    if (state.phase === "ready") {
      if (native) items.push(h("button", {type: "button", class: "btn primary", onclick: event => {
        if (!event.isTrusted || !confirm(text("¿Instalar la actualización y reiniciar Tintero Redux?",
            "Install the update and restart Tintero Redux?"))) return;
        event.currentTarget.disabled = true;
        window.chrome.webview.postMessage("redux:start-update");
      }}, text("Instalar y reiniciar", "Install and restart")));
      else items.push(h("p", null, text("Abre Ajustes en la ventana de escritorio de Redux para instalar.",
        "Open Settings in the Redux desktop window to install.")));
    }
    content.replaceChildren(...items);
    if (state.phase === "downloading") pollTimer = setTimeout(poll, 1200);
  }

  window.addEventListener("redux-native-update", async event => {
    if (!native || !Number.isInteger(event.detail)) return;
    try {
      const state = await request("apply", {desktop: event.detail});
      if (!state.ok) throw new Error(text("La instalación no pudo comenzar.", "The installation could not start."));
      message.textContent = text("Reiniciando para instalar…", "Restarting to install…");
      window.chrome.webview.postMessage("redux:close-for-update");
    } catch (error) {
      window.chrome.webview.postMessage("redux:update-rejected");
      try { await poll(); } finally { message.textContent = error.message; }
    }
  });
  return load;
}
