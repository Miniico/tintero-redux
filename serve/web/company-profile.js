import {h} from "./lib.js";

export function editProfile(profile, save) {
  const displayName = h("input", {id: "company-owner-name", required: true, maxlength: 60, type: "text"});
  const role = h("input", {id: "company-owner-role", required: true, maxlength: 60, type: "text"});
  const notes = h("textarea", {id: "company-owner-notes", maxlength: 1600, rows: 8});
  displayName.value = profile.name;
  role.value = profile.role;
  notes.value = profile.preferences;
  const close = h("button", {type: "button", class: "btn small", onclick: () => dialog.close()}, "Cerrar");
  const submit = h("button", {type: "submit", class: "btn primary"}, "Guardar perfil");
  const status = h("p", {role: "status", class: "company-status"});
  const form = h("form", {class: "company-profile-form", onsubmit: async event => {
    event.preventDefault();
    close.disabled = submit.disabled = true;
    try {
      await save({name: displayName.value, role: role.value, preferences: notes.value});
      dialog.close();
    } catch (error) {
      status.textContent = error.message;
    } finally { close.disabled = submit.disabled = false; }
  }},
  h("p", {class: "company-role"}, "Inés y los empleados usan este perfil al hablar contigo y al preparar tus encargos."),
  h("div", {class: "company-profile-fields"},
    h("label", {for: "company-owner-name"}, "Nombre", displayName),
    h("label", {for: "company-owner-role"}, "Cargo", role)),
  h("label", {for: "company-owner-notes"}, "Preferencias y proyectos", notes),
  h("div", {class: "company-actions"}, submit), status);
  const dialog = h("dialog", {class: "company-git", "aria-labelledby": "company-profile-title"},
    h("header", {class: "company-git-header"}, h("h2", {id: "company-profile-title"}, "Tu perfil en Empresa"), close), form);
  dialog.addEventListener("close", () => dialog.remove(), {once: true});
  dialog.addEventListener("cancel", event => { if (close.disabled) event.preventDefault(); });
  document.body.append(dialog);
  dialog.showModal();
}
