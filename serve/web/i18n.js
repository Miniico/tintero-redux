const key = "tintero.redux.locale";
export const language = localStorage.getItem(key) === "en" ? "en" : "es";
export const locale = language === "en" ? "en-US" : "es-ES";
export function changeLanguage(value) {
  if ((value === "es" || value === "en") && value !== language) {
    localStorage.setItem(key, value);
    location.reload();
  }
}

const english = Object.fromEntries([
  ["Estudio", "Studio"], ["Ajustes", "Settings"], ["Monitor", "Monitor"], ["Resumen", "Overview"],
  ["Equipo", "Team"], ["Velocidad", "Speed"], ["Estadísticas", "Statistics"], ["Pruebas", "Tests"],
  ["Idioma", "Language"], ["Idioma de la interfaz", "Interface language"], ["Navegación principal", "Main navigation"],
  ["Ir a…", "Go to…"], ["Ir a una sección", "Go to a section"], ["Buscar sección…", "Find a section…"],
  ["Buscar sección", "Find a section"], ["Destinos", "Destinations"], ["No hay secciones que coincidan.", "No matching sections."],
  ["Abrir Estudio", "Open Studio"], ["Conversación", "Conversation"], ["Conversaciones", "Conversations"],
  ["Conversación de Estudio", "Studio conversation"], ["Conversación general", "General conversation"],
  ["Nueva conversación", "New conversation"], ["Hablar con", "Chat with"], ["Inés (coordina el equipo)", "Inés (team coordinator)"],
  ["Oficina", "Office"], ["Oficina virtual", "Virtual office"], ["Oficina y reuniones", "Office and meetings"],
  ["Encargos", "Assignments"], ["Encargos y actividad", "Assignments and activity"], ["Actividad del encargo abierto", "Current assignment activity"],
  ["Proyectos", "Projects"], ["Proyectos del estudio", "Studio projects"], ["Proyecto", "Project"],
  ["Añadir proyecto", "Add project"], ["Nombre del proyecto", "Project name"], ["Carpeta del proyecto", "Project folder"],
  ["Ruta absoluta de la carpeta", "Absolute folder path"], ["Autorizar carpeta", "Authorize folder"],
  ["Cambiar carpeta autorizada", "Change authorized folder"], ["Configurar carpeta", "Configure folder"],
  ["Archivos locales", "Local files"], ["Desautorizar carpeta", "Remove folder access"], ["Más archivos", "More files"],
  ["Añade una carpeta para empezar a trabajar en un proyecto.", "Add a folder to start working on a project."],
  ["Biblioteca", "Library"], ["Conversar con Inés", "Chat with Inés"], ["Tablero", "Board"], ["Biblioteca de proyectos", "Project library"],
  ["Instrucciones del proyecto", "Project instructions"], ["Sin instrucciones específicas.", "No project instructions."],
  ["Conversaciones importadas", "Imported conversations"], ["Este proyecto no tiene conversaciones importadas.", "No imported conversations."],
  ["Mapa de contexto", "Context map"], ["Consulta del mapa", "Context map query"], ["Buscar fuentes", "Find sources"],
  ["Qué necesita saber el equipo", "What the team needs to know"], ["Añadir fuentes del proyecto", "Include project sources"],
  ["Buscando en el proyecto…", "Searching the project…"], ["No se encontraron fuentes relevantes.", "No relevant sources found."],
  ["Selecciona un proyecto para consultar su mapa.", "Select a project to browse its context map."],
  ["Opciones del encargo", "Assignment options"], ["Preparar cambios en copias separadas", "Prepare changes in separate worktrees"],
  ["Enviar", "Send"], ["Adjuntar imagen", "Attach image"], ["Quitar imagen", "Remove image"], ["Detener", "Stop"],
  ["Reanudar", "Resume"], ["Reintentar", "Retry"], ["Exportar", "Export"], ["Descargar acta", "Download minutes"],
  ["Copiar respuesta", "Copy response"], ["Copiar", "Copy"], ["Copiado", "Copied"], ["Archivar", "Archive"],
  ["Archivo de chats", "Chat archive"], ["Reunión", "Meeting"], ["Sala de reuniones", "Meeting room"],
  ["Equipo y perfiles", "Team and profiles"], ["Tamaño", "Size"], ["Pequeña", "Small"], ["Mediana", "Medium"], ["Grande", "Large"],
  ["Memoria", "Memory"], ["Guardar recuerdo", "Save memory"], ["Guardar acuerdos", "Save agreements"],
  ["Editar", "Edit"], ["Borrar", "Delete"], ["Cancelar", "Cancel"], ["Cerrar", "Close"], ["Volver", "Back"],
  ["Guardar", "Save"], ["Actualizar", "Refresh"], ["Cargando…", "Loading…"], ["Conectando", "Connecting"],
  ["Guardar perfil", "Save profile"], ["Nombre", "Name"], ["Cargo", "Role"], ["Preferencias y proyectos", "Preferences and projects"],
  ["Tu perfil en Empresa", "Your Studio profile"], ["Nuevo recuerdo", "New memory"], ["Actualizar memoria", "Refresh memory"],
  ["Memoria del estudio", "Studio memory"], ["Propuestas de Inés", "Inés’s suggestions"], ["Conservar recuerdo", "Keep memory"],
  ["Tablero de proyecto", "Project board"], ["Objetivo del proyecto", "Project goal"], ["Guardar objetivo", "Save goal"],
  ["Actualizar tablero", "Refresh board"], ["Avisos de archivos", "File overlap alerts"], ["Ver propuestas y pruebas", "View proposals and tests"],
  ["Ver propuesta", "View proposal"], ["Actividad", "Activity"], ["Pensando", "Thinking"], ["Disponible", "Available"],
  ["En cola", "Queued"], ["Trabajando", "Working"], ["Entregado", "Delivered"], ["Parcial", "Partial"],
  ["Bloqueado", "Blocked"], ["Detenido", "Stopped"], ["Abriendo propuesta…", "Opening proposal…"],
  ["La revisión está en una propuesta nueva.", "The revision is available as a new proposal."],
  ["Buscando actualizaciones de Tintero", "Checking for Tintero updates"], ["Medir rendimiento", "Measure performance"],
  ["Preparando la comparación", "Preparing the comparison"], ["Midiendo Equipo", "Measuring Team"], ["Midiendo Velocidad", "Measuring Speed"],
  ["Listo", "Ready"], ["Generando", "Generating"], ["Leyendo el contexto", "Reading context"], ["Recargando modelo", "Reloading model"],
  ["Cargando modelo", "Loading model"], ["Modelo descargado de memoria", "Model unloaded"], ["Actualizando", "Updating"],
  ["Servicio desconectado", "Service disconnected"], ["Se necesita una clave API", "An API key is required"],
  ["Sin datos en directo", "No live data"], ["Conectando…", "Connecting…"], ["Sin datos", "No data"], ["Sin cambios", "No changes"],
  ["Inés Marín · Coordinación de proyectos", "Inés Marín · Project coordination"], ["Revisión conjunta de Inés", "Inés’s joint review"],
  ["Buzón", "Inbox"], ["Aprobaciones", "Approvals"], ["Propuestas", "Proposals"], ["Detalle de la propuesta", "Proposal details"],
  ["En preparación", "In progress"], ["Pendiente de commit", "Awaiting commit"], ["Commit local", "Local commit"], ["Enviado a GitHub", "Pushed to GitHub"],
  ["Pendientes de commit", "Awaiting commit"], ["Commits locales", "Local commits"], ["Archivadas", "Archived"],
  ["Todas", "All"], ["Estado de aprobación", "Approval status"], ["Rama del espacio", "Workspace branch"], ["Revisión base", "Base revision"],
  ["Destino del push", "Push destination"], ["Sin destino origin en GitHub", "No GitHub origin"], ["Archivar propuesta", "Archive proposal"],
  ["Restaurar propuesta", "Restore proposal"], ["Revisar commit local", "Review local commit"], ["Revisar push a GitHub", "Review push to GitHub"],
  ["Autorizar commit local", "Approve local commit"], ["Autorizar push a GitHub", "Approve push to GitHub"], ["Ejecutar pruebas aisladas", "Run isolated tests"],
  ["Repetir pruebas aisladas", "Re-run isolated tests"], ["Pruebas de esta propuesta", "Proposal tests"], ["Pruebas conjuntas", "Combined tests"],
  ["Correcta", "Passed"], ["Fallida", "Failed"], ["Sin ejecutar", "Not run"], ["Comentarios del diff", "Diff comments"],
  ["Guardar comentario", "Save comment"], ["Cerrar comentario", "Resolve comment"], ["Comentario de revisión", "Review comment"],
  ["Vista previa web", "Web preview"], ["Vista previa estática", "Static preview"], ["Cargando vista previa…", "Loading preview…"],
  ["Actividad y recursos de tu instalación local", "Activity and resources for your local installation"],
  ["Vistas de Monitor", "Monitor views"], ["Periodo", "Period"], ["Sesión actual", "Current session"],
  ["Últimos 15 min", "Last 15 minutes"], ["Última hora", "Last hour"], ["Diagnóstico técnico", "Technical diagnostics"],
  ["Equipo local", "Local machine"], ["Tarjeta gráfica", "GPU"], ["Uso de GPU", "GPU utilization"], ["Carga GPU", "GPU load"],
  ["Temperatura", "Temperature"], ["Potencia GPU", "GPU power"], ["Disco de instalación", "Installation disk"],
  ["Modelo", "Model"], ["Modelos", "Models"], ["Estado", "Status"], ["Peticiones", "Requests"], ["Generación", "Generation"],
  ["Última medición", "Latest measurement"], ["Tamaño del contexto", "Context size"], ["Tamaño del contexto en tokens", "Context size in tokens"],
  ["Modelo, acceso local e integraciones", "Model, local access and integrations"], ["Servicio local", "Local service"],
  ["Los cambios afectan a todos los clientes", "Changes affect all clients"], ["Rendimiento", "Performance"],
  ["Cambiar perfil", "Change profile"], ["Perfil de rendimiento", "Performance profile"], ["Activo", "Active"],
  ["Aplicar", "Apply"], ["Límite de razonamiento", "Reasoning limit"], ["Límite de razonamiento en tokens", "Reasoning limit in tokens"],
  ["Clave", "Key"], ["Clave de API", "API key"], ["Sin clave", "No key"], ["Motor de inferencia", "Inference engine"],
  ["Actualizaciones de Redux", "Redux updates"],
  ["Buscar actualizaciones de Tintero", "Check for Tintero updates"], ["Versión instalada", "Installed version"], ["Última versión", "Latest version"],
  ["Servidores MCP", "MCP servers"], ["Ver herramientas", "Show tools"], ["No hay servidores MCP configurados.", "No MCP servers configured."],
  ["Conectar herramientas", "Connect tools"], ["OpenAI y Anthropic comparten puerto", "OpenAI and Anthropic share one port"],
  ["Pruebas de perfiles", "Profile benchmarks"], ["Comparar Equipo y Velocidad", "Compare Team and Speed"],
  ["Primer token (mediana)", "First token (median)"], ["Duración total", "Total time"],
  ["Tok/s de la tanda", "Batch tok/s"], ["Pico VRAM (GPU)", "Peak GPU VRAM"], ["Aún no hay mediciones.", "No measurements yet."],
  ["Este modelo no tiene ambos perfiles configurados.", "This model does not have both profiles configured."],
  ["Dos encargos de Python en paralelo. Se mide el tiempo desde el envío, la VRAM observada y los casos de prueba correctos.",
    "Two parallel Python assignments measure elapsed time from submission, observed VRAM and passing test cases."],
  ["La comparación recargará el modelo y pausará nuevas peticiones. Al terminar restaurará tu perfil. ¿Empezar?",
    "The comparison reloads the model and pauses new requests. Your profile is restored when it ends. Start?"],
  ["Atiende varias peticiones a la vez. Úsalo cuando Inés y los empleados deban trabajar en paralelo.",
    "Handles concurrent requests. Use it when Inés and the agents need to work in parallel."],
  ["Dedica la GPU a una petición. Úsalo para programar o conversar cuando quieras que esa respuesta salga antes. Las demás esperan su turno.",
    "Dedicates the GPU to one request. Use it for coding or chatting when you want that answer sooner. Other requests wait in the queue."],
  ["La capacidad depende del perfil del motor y del hardware. Al cambiar de perfil, el servicio local recarga Qwen4.",
    "Capacity depends on the engine profile and hardware. Switching profiles reloads Qwen4."],
  ["Tintero Redux se basa en Tintero, el proyecto de Sergio (GodGMN) y sus colaboradores.",
    "Tintero Redux is based on Tintero, the project by Sergio (GodGMN) and its contributors."],
]);

export function t(text) {
  if (language !== "en" || typeof text !== "string") return text;
  return english[text] ?? text;
}

export function bilingual(es, en) {
  return language === "en" ? en : es;
}

export function localizeShell() {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll("[data-translate]")) element.textContent = t(element.textContent);
  for (const element of document.querySelectorAll("[aria-label]")) {
    element.setAttribute("aria-label", t(element.getAttribute("aria-label")));
  }
}
