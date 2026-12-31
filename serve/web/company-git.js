import {api, h} from "./lib.js";

const request = (project, op, data = {}) => api("api/company/git", {method: "POST", body: {project, op, ...data}});

export async function openCommit(project, suggestedMessage = "") {
  const status = h("p", {role: "status", class: "company-status"}, "Consultando Git…");
  const content = h("div", {class: "company-git-content"});
  const close = h("button", {type: "button", class: "btn small", onclick: () => dialog.close()}, "Cerrar");
  const dialog = h("dialog", {class: "company-git", "aria-labelledby": "company-git-title"},
    h("header", {class: "company-git-header"}, h("h2", {id: "company-git-title"}, "Preparar commit"), close),
    content, status);
  dialog.addEventListener("close", () => dialog.remove(), {once: true});
  dialog.addEventListener("cancel", event => { if (close.disabled) event.preventDefault(); });
  document.body.append(dialog);
  dialog.showModal();
  const message = h("textarea", {id: "company-git-message", rows: 2, maxlength: 400,
    placeholder: "Describe los cambios del commit"});
  message.value = suggestedMessage;

  function showResult(result, pushOnly) {
    const text = result.pushed ? (pushOnly ? "Rama enviada a GitHub." : "Commit creado y enviado a GitHub.") :
      result.push_error ? "Commit local creado. El push falló." : "Commit local creado.";
    content.replaceChildren(h("p", null, text),
      h("p", null, h("code", null, result.commit), " · ", result.branch));
    if (result.push_error) content.append(h("pre", {class: "project-text"}, result.push_error));
    status.textContent = "";
  }

  function review(preview) {
    const destination = preview.github ? preview.github + " · " + preview.branch : "Sin destino origin en GitHub";
    const commit = h("button", {type: "button", class: "btn"}, "Autorizar commit");
    const send = h("button", {type: "button", class: "btn primary", disabled: !preview.github},
      preview.push_only ? "Autorizar push" : "Autorizar commit y push");
    const back = h("button", {type: "button", class: "btn small", onclick: load}, "Volver a la selección");
    async function approve(push) {
      commit.disabled = send.disabled = back.disabled = close.disabled = true;
      status.textContent = preview.push_only ? "Enviando la rama a GitHub…" :
        push ? "Creando el commit y enviándolo a GitHub…" : "Creando el commit local…";
      try { showResult(await request(project, "approve", {approval: preview.approval, push}), preview.push_only); }
      catch (error) {
        status.textContent = error.message;
        back.disabled = false;
      } finally { close.disabled = false; }
    }
    commit.onclick = () => approve(false);
    send.onclick = () => approve(true);
    const aheadText = preview.ahead === null
      ? "Se enviará la rama con su historial pendiente. No hay una referencia local de origin para calcular cuántos commits son."
      : (preview.push_only ? "" : "Además del nuevo commit, ") + preview.ahead +
        " commits por delante de la referencia local de origin.";
    content.replaceChildren(h("p", null, h("strong", null, preview.message || "Enviar commits existentes")),
      h("p", null, "Rama local " + preview.branch),
      h("p", null, "Destino del push · " + destination),
      preview.github && h("p", {class: "company-role"}, aheadText),
      h("p", null, preview.push_only ? "Hasta 20 commits recientes" : preview.paths.length + " archivos seleccionados"),
      h("pre", {class: "project-text company-git-diff"}, preview.push_only ? preview.commits : preview.patch),
      h("div", {class: "company-actions"}, back, preview.push_only ? null : commit, send));
    status.textContent = "Revisa el diff y autoriza la operación que quieras ejecutar.";
  }

  async function load() {
    status.textContent = "Consultando Git…";
    try {
      const repo = await request(project, "status");
      const pushExisting = repo.github ? h("button", {type: "button", class: "btn", onclick: async () => {
        pushExisting.disabled = true;
        try { review(await request(project, "preview_push")); }
        catch (error) { status.textContent = error.message; }
        finally { pushExisting.disabled = false; }
      }}, "Revisar push de la rama") : null;
      if (repo.staged || !repo.files.length) {
        content.replaceChildren(h("p", null, repo.staged
          ? "El repositorio ya tiene cambios en el área de preparación de Git."
          : "No se encontraron cambios de código o documentación listos para seleccionar."),
          h("div", {class: "company-actions"}, pushExisting));
        status.textContent = "";
        return;
      }
      const items = repo.files.map(file => {
        const check = h("input", {type: "checkbox", value: file.path});
        return {check, label: h("label", null, check, h("code", null, file.state + "  " + file.path))};
      });
      const next = h("button", {type: "button", class: "btn primary", onclick: async () => {
        next.disabled = true;
        try {
          const paths = items.filter(item => item.check.checked).map(item => item.check.value);
          review(await request(project, "preview", {paths, message: message.value}));
        } catch (error) { status.textContent = error.message; }
        finally { next.disabled = false; }
      }}, "Ver diff y destino");
      content.replaceChildren(h("p", null, "Rama " + repo.branch + (repo.github ? " · " + repo.github : "")),
        h("label", {for: "company-git-message"}, "Mensaje de commit"), message,
        h("fieldset", {class: "company-git-files"}, h("legend", null, "Archivos"),
          ...items.map(item => item.label)), h("div", {class: "company-actions"}, next, pushExisting));
      status.textContent = repo.omitted ? repo.omitted + " cambios fuera de la selección disponible." : "";
    } catch (error) {
      content.replaceChildren();
      status.textContent = error.message;
    }
  }
  await load();
}
