export const lead = {name: "Inés Marín", role: "Directora de proyecto"};
export const staff = [
  {id: "alvaro", initials: "AV", department: "Ingeniería", name: "Álvaro Vidal", role: "Desarrollador backend", brief: "Diseña lógica, APIs, integraciones y propuestas de cambios."},
  {id: "lucia", initials: "LR", department: "Ingeniería", name: "Lucía Romero", role: "Desarrolladora frontend", brief: "Revisa componentes, flujos de interfaz y accesibilidad."},
  {id: "elena", initials: "EC", department: "Arquitectura", name: "Elena Cruz", role: "Arquitecta de software", brief: "Evalúa estructuras, dependencias y decisiones técnicas."},
  {id: "paco", initials: "PF", department: "Calidad", name: "Paco Fiestas", role: "Beta tester", brief: "Diseña casos de prueba funcionales y revisa regresiones."},
  {id: "sofia", initials: "SM", department: "Calidad", name: "Sofía Martín", role: "Ingeniera de pruebas", brief: "Analiza cobertura, revisa pruebas existentes y propone automatización."},
  {id: "hugo", initials: "HS", department: "Operaciones", name: "Hugo Serrano", role: "Ingeniero DevOps", brief: "Revisa CI, despliegues y observabilidad; prepara recomendaciones."},
  {id: "nuria", initials: "NP", department: "Diseño", name: "Nuria Peña", role: "Diseñadora UX", brief: "Evalúa experiencia de usuario, capturas, requisitos y accesibilidad."},
  {id: "marcos", initials: "ML", department: "Datos", name: "Marcos León", role: "Analista de datos", brief: "Revisa métricas, esquemas, SQL y calidad de datos."},
  {id: "clara", initials: "CG", department: "Documentación", name: "Clara Gil", role: "Redactora técnica", brief: "Redacta guías, documentación técnica y notas de versión."},
];
const roster = new Map(staff.map(person => [person.id, person]));

export function validatePlan(value) {
  if (!value || !Array.isArray(value.tasks) || value.tasks.length > 12) {
    throw new Error("La directora devolvió un plan incompleto.");
  }
  const ids = new Set();
  const tasks = value.tasks.map(item => {
    if (!item || typeof item.id !== "string" || !/^[a-z0-9_-]{1,24}$/.test(item.id) ||
        ids.has(item.id) || !roster.has(item.agent) ||
        typeof item.task !== "string" || !item.task.trim() || !Array.isArray(item.after) ||
        item.after.some(id => typeof id !== "string")) {
      throw new Error("La directora devolvió una asignación inválida.");
    }
    ids.add(item.id);
    return {id: item.id, agent: item.agent, task: item.task.trim().slice(0, 1200),
      after: [...new Set(item.after)], state: "En cola"};
  });
  const remaining = new Set(ids);
  while (remaining.size) {
    const ready = tasks.filter(task => remaining.has(task.id) &&
      task.after.every(id => ids.has(id) && !remaining.has(id)));
    if (!ready.length) throw new Error("El plan contiene dependencias inválidas.");
    ready.forEach(task => remaining.delete(task.id));
  }
  const answer = typeof value.answer === "string" ? value.answer.trim() : "";
  if (!tasks.length && !answer) throw new Error("La directora no devolvió una respuesta.");
  return {answer, tasks};
}

export function personFor(id) { return roster.get(id); }

export async function executePlan(tasks, capacity, signal, worker, update) {
  const jobs = new Map(tasks.map(task => [task.id, task]));
  const active = new Map();
  while (!signal.aborted) {
    let blocked = false;
    for (const task of tasks) {
      if (task.state !== "En cola") continue;
      const dependencies = task.after.map(id => jobs.get(id));
      if (dependencies.some(dep => ["Error", "Bloqueado", "Detenido"].includes(dep.state))) {
        task.state = "Bloqueado";
        blocked = true;
        update();
        continue;
      }
      if (active.size >= capacity || [...active.keys()].some(id => jobs.get(id).agent === task.agent) ||
          !dependencies.every(dep => ["Entregado", "Parcial"].includes(dep.state))) continue;
      task.state = "Trabajando";
      update();
      active.set(task.id, Promise.resolve().then(() => worker(task, dependencies)).then(result => {
        Object.assign(task, result);
      }).catch(error => {
        task.state = signal.aborted ? "Detenido" : "Error";
        task.error = signal.aborted ? "" : error.message;
      }).finally(() => {
        active.delete(task.id);
        update();
      }));
    }
    if (!active.size && blocked) continue;
    if (!active.size) break;
    await Promise.race(active.values());
  }
  if (signal.aborted) {
    for (const task of tasks) if (task.state === "En cola") task.state = "Detenido";
    await Promise.allSettled(active.values());
    update();
  }
}
