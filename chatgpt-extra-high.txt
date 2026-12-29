// ==UserScript==
// @name         ChatGPT - ?q= + Extra High + autoenviar
// @namespace    chatgpt.extra-high-autosend
// @version      1.4.5
// @description  ?q= y ?prompt=: detecta el editor data-composer-markdown, selecciona Instant y envía una vez.
// @homepageURL  https://github.com/alexx-ftw/chatgpt-extra-high-autosend
// @supportURL   https://github.com/alexx-ftw/chatgpt-extra-high-autosend/issues
// @updateURL    https://raw.githubusercontent.com/alexx-ftw/chatgpt-extra-high-autosend/main/chatgpt-extra-high.meta.js
// @downloadURL  https://raw.githubusercontent.com/alexx-ftw/chatgpt-extra-high-autosend/main/chatgpt-extra-high.user.js
// @match        https://chatgpt.com/*
// @run-at       document-start
// @grant        none
// @sandbox      raw
// @inject-into  page
// @noframes
// @license      MIT
// ==/UserScript==

(() => {
  'use strict';

  const url = new URL(location.href);
  // q tiene prioridad cuando ambos parámetros contienen texto.
  const QUERY_KEYS = ['q', 'prompt'];
  const prompt = QUERY_KEYS.map(key => url.searchParams.get(key))
    .find(value => value?.trim() && value.trim() !== '%s');
  if (window.top !== window.self || url.pathname !== '/' ||
      !prompt?.trim() || prompt.trim() === '%s') return;

  const VERSION = '1.4.5';
  const RUN_KEY = '__chatgptQExtraHighV1__';
  const previousRun = window[RUN_KEY];
  if (!previousRun) window[RUN_KEY] = VERSION;

  // No borrar estos parámetros al cargar: la aplicación puede necesitarlos
  // para rellenar su editor. Se eliminan únicamente al solicitar el envío.

  const TIMEOUT_MS = 90_000;
  const MENU_TIMEOUT_MS = 8_000;
  const POLL_MS = 100; // Respaldo para cambios sin eventos DOM.
  const READY_STABLE_MS = 60;
  const SEND_STABLE_MS = 80;
  const TARGET_EFFORT = 'instant';
  const STATUS_ID = 'cgpt-q-extra-high-v131-status';
  const startedAt = Date.now();
  const deadline = startedAt + TIMEOUT_MS;
  // Conservar las marcas originales de ambas interfaces. Los respaldos solo
  // se consultan si no hay editor principal visible y dentro de un compositor.
  const EDITOR = '[data-composer-markdown][contenteditable="true"], ' +
    '#prompt-textarea[contenteditable="true"], textarea#prompt-textarea';
  const COMPOSER = 'form[data-type="unified-composer"], form[data-chatgpt-composer], form[data-mobile-composer]';
  const FALLBACK_EDITOR = COMPOSER.split(', ').flatMap(form => [
    'textarea[name="prompt-textarea"]', 'textarea[data-mobile-composer-prompt]',
    '.ProseMirror[contenteditable="true"]',
    '[data-composer-body] [role="textbox"][contenteditable="true"]',
    '[data-composer-editor-host] [role="textbox"][contenteditable="true"]',
    '[data-composer-editor-host] [role="textbox"][contenteditable="plaintext-only"]'
  ].map(selector => form + ' ' + selector)).join(', ');
  const EDITABLE_FIELDS = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"]';
  const COMPOSER_CONTAINERS = '[data-type="unified-composer"], [data-chatgpt-composer], ' +
    '[data-mobile-composer], [data-composer-surface], [data-composer-body]';
  const EXCLUDED_EDITOR_CONTEXT = 'dialog, [role="dialog"], [role="search"], [role="searchbox"], ' +
    '[data-message-author-role], [data-message-role], [data-user-message-bubble], ' +
    '[data-composer-transition-slot="leading"], [data-composer-transition-slot="trailing"], #' + STATUS_ID;
  const EFFORT = 'button[data-composer-navigation-target="reasoning"], ' +
    'button[data-codex-intelligence-trigger="true"][data-selected-reasoning-effort]';
  const SEND = 'button[data-testid="send-button"], button[data-testid="composer-send-button"], ' +
    'button[data-composer-submit], button[data-composer-navigation-target="send"], ' +
    'button[aria-label^="Send" i], button[aria-label^="Enviar" i]';
  // Marcas de mensaje/actividad observadas en las capturas del usuario,
  // más las antiguas. La misma detección protege y confirma el único envío.
  const ACTIVITY = '[data-user-message-bubble="true"], [data-message-author-role="user"], ' +
    '[data-message-role="user"], [data-chatgpt-search-message-ids], ' +
    '[data-stop-generating], ' +
    '[data-testid="stop-button"], button[aria-label="Stop generating"], ' +
    'form[data-chatgpt-composer] button[aria-label="Stop"], ' +
    'form[data-chatgpt-composer] button[aria-label="Detener"]';
  const INTERACTIONS = ['keydown', 'pointerdown', 'beforeinput', 'paste', 'drop'];
  let startupTouched = false;
  let cancelled = '';
  let writing = false;
  let finished = false;
  let phase = 'Inicio';
  let lastReadiness = '';
  let stoppedSnapshot = '';
  let readinessResets = 0;
  let sendOutcome = 'sin iniciar';
  let lastSendSignals = '';
  let lastEffortConfirmation = '';
  let lastStartup = '';
  let stoppedStartup = '';
  const trace = [];
  const record = message => {
    trace.push(new Date().toISOString().slice(11, 19) + ' ' + String(message).slice(0, 700));
    if (trace.length > 60) trace.shift();
  };

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const normalize = text => String(text ?? '').replace(/\r\n?/g, '\n').trim();
  const textOf = node => node instanceof HTMLTextAreaElement
    ? node.value : (node?.innerText ?? node?.textContent ?? '');

  // Un párrafo de ProseMirror representa una línea. innerText puede incluir
  // saltos adicionales entre párrafos, así que aceptamos ambas lecturas.
  function matchesPrompt(node) {
    if (!node) return false;
    if (normalize(textOf(node)) === normalize(prompt)) return true;
    if (!node.matches('.ProseMirror')) return false;
    const blocks = [...node.childNodes];
    if (!blocks.length || !blocks.every(child => child.nodeType === 1 &&
        /^(P|DIV|PRE|BLOCKQUOTE|H[1-6])$/.test(child.tagName))) return false;
    const plain = child => {
      if (child.nodeType === 3) return child.textContent;
      if (child.nodeType !== 1) return '';
      if (child.tagName === 'BR') return child.classList.contains('ProseMirror-trailingBreak') ? '' : '\n';
      return [...child.childNodes].map(plain).join('');
    };
    return normalize(blocks.map(plain).join('\n')) === normalize(prompt);
  }
  // Leer el estado de fondo no equivale a interactuar con él. Radix puede
  // ocultarlo a accesibilidad o volverlo inert mientras el menú está abierto.
  const painted = node => !!node?.isConnected && !!node.getClientRects().length &&
    !node.closest('[hidden]') &&
    !['hidden', 'collapse'].includes(getComputedStyle(node).visibility);
  const rendered = node => painted(node) && !node.closest('[inert]');
  const visible = node => rendered(node) && !node.closest('[aria-hidden="true"]');
  const enabled = node => visible(node) && !node.matches(':disabled') &&
    node.getAttribute('aria-disabled') !== 'true' && !node.hasAttribute('data-disabled');
  const first = (selector, root = document) => [...root.querySelectorAll(selector)].find(visible);
  function editorCandidates(predicate = visible) {
    const exact = [...document.querySelectorAll(EDITOR)].filter(predicate);
    if (exact.length) return exact;
    const fallback = [...document.querySelectorAll(FALLBACK_EDITOR)].filter(node =>
      predicate(node) && !node.readOnly && !node.hasAttribute('readonly') &&
      node.getAttribute('aria-readonly') !== 'true' && !node.matches(':disabled') &&
      !node.closest('dialog, [role="dialog"], [role="search"], [data-composer-transition-slot="leading"], [data-composer-transition-slot="trailing"]'));
    if (fallback.length) return fallback.length === 1 ? fallback : [];
    return structuralEditorCandidates(predicate);
  }
  function composerScope(input) {
    return input?.closest('form') || input?.closest('[data-composer-body]') ||
      input?.closest(COMPOSER_CONTAINERS);
  }

  function structuralEditorState(input, predicate = visible) {
    // Último respaldo: no aceptar un editable solo porque sea el único de la página.
    if (!predicate(input)) return 'no visible';
    if (input.closest(EXCLUDED_EDITOR_CONTEXT)) return 'contexto excluido';
    if (input.readOnly || input.hasAttribute('readonly') || input.getAttribute('aria-readonly') === 'true') return 'solo lectura';
    if (input.matches(':disabled') || input.getAttribute('aria-disabled') === 'true') return 'deshabilitado';
    const root = composerScope(input);
    if (!root || root.matches?.('body, main, [role="main"]')) return 'sin contenedor local';
    const chatLabel = /^(?:chat with chatgpt|message chatgpt|chat con chatgpt)$/i.test(normalize(input.getAttribute('aria-label')));
    const identified = input.getAttribute('name') === 'prompt-textarea' ||
      input.hasAttribute('data-mobile-composer-prompt') || chatLabel || root.matches?.(COMPOSER_CONTAINERS);
    if (!identified) return 'sin marca de chat';
    const fields = [...root.querySelectorAll(EDITABLE_FIELDS)].filter(predicate);
    if (fields.length !== 1 || fields[0] !== input) return 'editables ambiguos';
    const sends = sendCandidates(input, true).filter(button =>
      button.closest('form') === input.closest('form'));
    if (sends.length !== 1) return sends.length ? 'envío ambiguo' : 'sin envío asociado';
    return 'aceptado';
  }

  function structuralEditorCandidates(predicate = visible) {
    const candidates = [...document.querySelectorAll(EDITABLE_FIELDS)].filter(input =>
      structuralEditorState(input, predicate) === 'aceptado');
    return candidates.length === 1 ? candidates : [];
  }

  function editableStructure() {
    // Resumen acotado y categórico. Nunca copiar valores, IDs, clases o etiquetas libres.
    const fields = [...document.querySelectorAll(EDITABLE_FIELDS)].filter(input =>
      visible(input) && !input.closest('#' + STATUS_ID));
    return fields.slice(0, 3).map(input => {
      const tag = ['TEXTAREA', 'DIV'].includes(input.tagName) ? input.tagName.toLowerCase() : 'otro';
      const role = input.getAttribute('role');
      const mode = input.getAttribute('contenteditable');
      const root = composerScope(input);
      const scope = !root ? 'ninguno' : root.matches?.(COMPOSER_CONTAINERS) ? 'compositor' : 'formulario';
      return tag + '[rol=' + (['textbox', 'searchbox'].includes(role) ? role : role ? 'otro' : 'ausente') +
        '; edición=' + (['true', 'plaintext-only'].includes(mode) ? mode : 'nativa/otra') +
        '; contenedor=' + scope + '; motivo=' + structuralEditorState(input) + ']';
    }).join(' | ') + (fields.length > 3 ? ' | adicionales=' + (fields.length - 3) : '') || '(ninguna)';
  }

  const editor = () => editorCandidates()[0];
  const effort = () => {
    const exact = [...document.querySelectorAll(EFFORT)].find(painted);
    if (exact) return exact;
    const input = editorCandidates(painted)[0];
    const form = input?.closest('form');
    const fallback = 'button[aria-haspopup="menu"][aria-label="Select ChatGPT model"], ' +
      'button[data-testid="model-switcher-dropdown-button"]';
    return (form && [...form.querySelectorAll(fallback)].find(painted)) ||
      [...document.querySelectorAll(fallback)].find(painted) || legacyEffortTrigger(form);
  };
  // Un trigger puede contener etiquetas de medición para TODOS los niveles.
  // Leer solo sus descendientes visibles, sin heredar aria-hidden del fondo modal.
  function selectedLabelText(root) {
    const read = (node, isRoot = false) => {
      if (node.nodeType === 3) return node.textContent || '';
      if (!node.childNodes) return textOf(node); // También admite dobles DOM en pruebas.
      if (node.nodeType != null && node.nodeType !== 1) return ''; // Ignorar comentarios de React.
      if (!isRoot) {
        if (node.matches?.('[hidden], [inert], [aria-hidden="true"], [role="menu"], [role="listbox"], select, option, svg, script, style') ||
            node.classList?.contains('sr-only')) return '';
        const style = getComputedStyle(node);
        if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || style.opacity === '0') return '';
      }
      return [...node.childNodes].map(child => read(child)).join(' ');
    };
    return root ? normalize(read(root, true)).replace(/\s+/g, ' ') : '';
  }
  const levelNames = text => (normalize(text).match(/\b(?:extra[\s-]+(?:high|alto)|instant|none|minimal|light|low|medium|standard|extended|heavy|high|alto|bajo|max|ultra|persistent|pro)\b/gi) || [])
    .map(value => value.toLowerCase().replace(/[-\s]+/g, ' '));
  const targetLabel = text => {
    const levels = levelNames(text);
    return levels.length > 0 && levels.every(level => level === TARGET_EFFORT);
  };
  const effortLabel = trigger => {
    const preferred = trigger?.querySelector('[class*="ModelPickerTriggerLabel-"], [data-testid="model-switcher-label"]');
    return selectedLabelText(preferred || trigger);
  };

  function legacyEffortTrigger(form) {
    // Compatibilidad adicional con la interfaz clásica. Los selectores de la
    // interfaz nueva y los respaldos existentes conservan toda su prioridad.
    if (!form?.matches?.('form[data-type="unified-composer"]')) return null;
    const candidates = [...form.querySelectorAll(
      '[data-composer-transition-slot="trailing"] button[aria-haspopup="menu"]'
    )].filter(node => {
      if (!painted(node) || node.closest('form') !== form) return false;
      // Solo un nombre de nivel completo. No buscar una coincidencia parcial
      // entre adjuntos, modelos o listas ocultas de opciones de medición.
      const label = selectedLabelText(node).toLowerCase().replace(/[-\s]+/g, ' ');
      const levels = levelNames(label);
      return levels.length === 1 && levels[0] === label;
    });
    return candidates.length === 1 ? candidates[0] : null;
  }

  const effortValue = node => normalize(node?.getAttribute('data-selected-reasoning-effort')).toLowerCase();
  // Power solo acredita esta selección durante tres segundos, incluso si React sustituye el botón.
  let powerProof = null;
  function isInstant() {
    const trigger = effort();
    const value = effortValue(trigger);
    const label = effortLabel(trigger);
    const explicit = targetLabel(label);
    if (powerProof && Date.now() > powerProof.until) powerProof = null;
    // Un intervalo sin botón reinicia la estabilidad, pero no contradice Power.
    if (!trigger) return false;
    if (powerProof && !explicit) powerProof = null;
    if (powerProof && trigger !== powerProof.trigger) {
      const input = editor();
      if (!input || input !== powerProof.input || !matchesPrompt(input) ||
          trigger.getAttribute('aria-expanded') === 'true' || value !== powerProof.value) {
        powerProof = null;
      } else {
        powerProof.trigger = trigger;
        record('Selector sustituido. Instant sigue visible en el mismo editor. Verificando estabilidad.');
      }
    }
    if (powerProof && trigger.getAttribute('aria-expanded') !== 'true') {
      // Al cerrar, algunas variantes sustituyen el atributo por un código propio.
      if (powerProof.closed && value !== powerProof.value) powerProof = null;
      else if (value !== powerProof.value && levelNames(value).length) powerProof = null;
      else { powerProof.closed = true; powerProof.value = value; }
    }
    if (trigger.matches(':disabled') || trigger.getAttribute('aria-disabled') === 'true') return false;
    // «none» por sí solo también puede significar otro modo.
    if (levelNames(label).length) return explicit && (!value || [TARGET_EFFORT, 'none'].includes(value) || !!powerProof);
    return value === TARGET_EFFORT;
  }

  function sendCandidates(input, namedOnly = false) {
    const root = composerScope(input);
    if (!root) return [];
    const negative = node => node.hasAttribute('data-stop-generating') ||
      /\b(?:stop|detener|parar|dictate|dictar|voice|voz|record|grabar|upload|adjuntar)\b/i.test(node.getAttribute('aria-label') || '');
    const named = [...root.querySelectorAll(SEND)].filter(node => {
      if (!visible(node) || negative(node)) return false;
      return ['send-button', 'composer-send-button'].includes(node.getAttribute('data-testid')) ||
        node.hasAttribute('data-composer-submit') || node.getAttribute('data-composer-navigation-target') === 'send' ||
        /^(?:send(?: message| prompt)?|enviar(?: mensaje)?)(?:\s*\((?:ctrl|control|cmd|command|shift|alt|⌘|enter|return|intro)[^)]*\))?$/i.test(normalize(node.getAttribute('aria-label')));
    });
    if (named.length || namedOnly) return named;
    // Respaldo conservador: solo submit SIN etiqueta en el compositor identificado.
    // Nunca pulsar el primer submit global ni usar Enter en un editor desconocido.
    if (!root.hasAttribute?.('data-chatgpt-composer')) return [];
    return [...root.querySelectorAll('button[type="submit"]')].filter(node => visible(node) && !negative(node) &&
      !normalize(node.getAttribute('aria-label')) && !normalize(node.getAttribute('title')) &&
      /^(?:↑|➤|➜|➔)?$/.test(selectedLabelText(node)));
  }

  function readinessState() {
    const input = editor(), trigger = effort();
    const candidates = sendCandidates(input);
    const text = !input ? 'ausente' : matchesPrompt(input) ? 'coincide' : normalize(textOf(input)) ? 'distinto' : 'vacío';
    const target = isInstant();
    const open = trigger?.getAttribute('aria-expanded') === 'true';
    const button = candidates.length === 1 && enabled(candidates[0]) ? candidates[0] : null;
    const sendState = candidates.length > 1 ? 'ambiguo' : !candidates.length ? 'ausente' : button ? 'listo' : 'deshabilitado';
    const summary = 'texto=' + text + '; editor=' + (enabled(input) ? 'listo' : 'no disponible') +
      '; nivel=' + (effortLabel(trigger).slice(0, 100) || 'desconocido') + '; Instant=' + target +
      '; menú=' + (open ? 'abierto' : 'cerrado') + '; envío=' + sendState;
    return { input, trigger, text, target, open, button, summary };
  }

  function editorKind(input) {
    if (!input) return '(ninguno)';
    const tag = input.tagName.toLowerCase();
    if (input.hasAttribute('data-composer-markdown')) return tag + '[data-composer-markdown]';
    if (input.id === 'prompt-textarea') return tag + '#prompt-textarea';
    if (input.getAttribute('name') === 'prompt-textarea') return tag + '[name="prompt-textarea"]';
    if (input.hasAttribute('data-mobile-composer-prompt')) return tag + '[data-mobile-composer-prompt]';
    return tag + '[editor del compositor]';
  }

  const ACCESS = '[data-testid="login-button"], [data-login-button], a[href^="/auth/login"], a[href^="https://chatgpt.com/auth/login"]';
  function startupState() {
    // Solo categorías y cantidades. No registrar HTML, títulos, URLs de marcos,
    // valores del editor, etiquetas libres ni contenidos de otros formularios.
    const known = [...document.querySelectorAll(EDITOR)];
    const alternatives = known.some(painted) ? null : [...document.querySelectorAll(FALLBACK_EDITOR)];
    const countVisible = selector => [...document.querySelectorAll(selector)]
      .filter(node => visible(node) && !node.closest('#' + STATUS_ID)).length;
    const summary = 'documento=' + document.readyState +
      '; recarga=' + (window.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'reload' ? 'sí' : 'no') +
      '; pestaña=' + (document.visibilityState || 'desconocida') +
      '; conexión=' + (typeof globalThis.navigator?.onLine === 'boolean' ? (navigator.onLine ? 'online' : 'offline') : 'desconocida') +
      '; compositores=' + document.querySelectorAll(COMPOSER).length +
      '; editores principales=' + known.length +
      '; principales visibles=' + known.filter(visible).length +
      '; alternativos visibles=' + (alternatives ? alternatives.filter(visible).length : 'no evaluados') +
      '; editables visibles=' + countVisible('textarea, [contenteditable="true"], [contenteditable="plaintext-only"]') +
      '; estructura editable=' + (known.some(painted) ? 'principal reconocido' : editableStructure()) +
      '; marcos=' + document.querySelectorAll('iframe').length +
      '; controles de acceso visibles=' + countVisible(ACCESS);
    return summary;
  }

  // Un textarea provisional también aparece durante una carga normal.
  // Solo recuperar una navegación inicial estancada, nunca una recarga.
  function stalledShell() {
    if (startupTouched || document.readyState !== 'complete' || document.visibilityState !== 'visible' ||
        navigator.onLine !== true || location.href !== url.href ||
        window.performance?.getEntriesByType?.('navigation')?.[0]?.type !== 'navigate') return null;
    const fields = [...document.querySelectorAll(EDITABLE_FIELDS)].filter(visible);
    const field = fields[0];
    if (fields.length !== 1 || field.tagName !== 'TEXTAREA' || field.value !== '' ||
        !composerScope(field)?.matches?.(COMPOSER_CONTAINERS) ||
        structuralEditorState(field) !== 'sin envío asociado') return null;
    if (document.querySelector(COMPOSER + ', ' + EDITOR + ', ' + EFFORT + ', ' + SEND) ||
        effort() || first(ACCESS + ', iframe, dialog, [role="dialog"], [role="menu"]') ||
        [...document.querySelectorAll('input[type="file"]')].some(node => node.files?.length)) return null;
    return field;
  }

  async function waitForComposer() {
    let shell = null, since = 0;
    const reload = Symbol('startup reload');
    const ready = await waitForValue(() => {
      const input = editor();
      const available = (enabled(input) && input) ||
        (effort()?.getAttribute('aria-expanded') === 'true' && menuScopes()[0]);
      if (document.readyState !== 'loading' && available) return available;
      const current = stalledShell();
      if (current !== shell) { shell = current; since = Date.now(); }
      if (shell && Date.now() - since >= 12000) return reload;
      const snapshot = startupState();
      if (snapshot !== lastStartup) { lastStartup = snapshot; record('Arranque: ' + snapshot); }
      return null;
    }, TIMEOUT_MS);
    if (ready === reload) {
      guard();
      record('Arranque incompleto durante 12 s. Recarga única antes de escribir.');
      location.reload();
      finished = true;
      cleanup();
      return null;
    }
    if (ready) return ready;
    lastStartup = startupState();
    throw new Error('E11: No apareció un editor utilizable antes del límite de espera. ' +
      'Puede faltar el compositor, seguir cargando o usar marcas no reconocidas. ' +
      'No se ha enviado nada ni se ha recargado la página. Estado: ' + lastStartup);
  }

  function captureStop() {
    if (stoppedSnapshot) return;
    if (phase === '1/3 Texto') {
      try { stoppedStartup = startupState(); } catch { /* Conservar el error original. */ }
    }
    let summary = lastReadiness || 'estado no disponible';
    try { summary = readinessState().summary; } catch { /* No ocultar el error original. */ }
    stoppedSnapshot = new Date().toISOString().slice(11, 19) + ' ' + phase + '; ' + summary;
  }

  function diagnostic() {
    const input = editorCandidates(painted)[0];
    const trigger = effort();
    const power = readPower();
    // No incluye el prompt, mensajes, cookies, tokens ni HTML de la página.
    return [
      'ChatGPT Instant v' + VERSION,
      'Paso: ' + phase,
      'Otra ejecución previa: ' + Boolean(previousRun),
      'Parámetro: ' + QUERY_KEYS.filter(key => url.searchParams.has(key)).join(', '),
      'URL actual: ' + queryStatus().summary,
      'Ruta actual: ' + routeKind(),
      'Resultado del envío: ' + sendOutcome,
      'Señales después del clic: ' + (lastSendSignals || '(sin observar)'),
      'Último estado de preparación: ' + (lastReadiness || '(sin evaluar)'),
      'Estado al detenerse: ' + (stoppedSnapshot || '(no detenido)'),
      'Reinicios de estabilidad: ' + readinessResets,
      'Confirmación del selector: ' + (lastEffortConfirmation || '(sin evaluar)'),
      'Arranque actual: ' + startupState(),
      'Arranque al detenerse: ' + (stoppedStartup || '(no detenido en arranque)'),
      'Editor detectado: ' + Boolean(input),
      'Coincidencias del editor en DOM: ' + document.querySelectorAll(EDITOR).length,
      'Tipo de editor: ' + editorKind(input),
      'Editor interactuable: ' + Boolean(input && enabled(input)),
      'Caracteres en editor: ' + (input ? textOf(input).length : 0),
      'Texto esperado coincide: ' + Boolean(input && matchesPrompt(input)),
      'Selector detectado: ' + Boolean(trigger),
      'Etiqueta selector: ' + effortLabel(trigger).slice(0, 180),
      'Esfuerzo: ' + (trigger?.getAttribute('data-selected-reasoning-effort') || '(sin atributo)'),
      'Menú expandido: ' + trigger?.getAttribute('aria-expanded'),
      'Power: ' + (power ? power.key : '(no detectado)'),
      'Botones Enviar detectados: ' + sendCandidates(input).length,
      'Botones Enviar habilitados: ' + sendCandidates(input).filter(enabled).length,
      'Menús visibles: ' + menuScopes().length,
      'Mensaje o actividad detectado: ' + Boolean(document.querySelector(ACTIVITY)),
      '--- Registro ---', ...trace
    ].join('\n');
  }

  function notify(message, error = false, removeAfter = 0) {
    record(message);
    // Solo alertas (errores, fallos o advertencias); el progreso queda en el registro.
    if (!error || !document.body) return;
    let box = document.getElementById(STATUS_ID);
    if (!box) {
      box = document.createElement('div');
      box.id = STATUS_ID;
      box.setAttribute('data-version', VERSION);
      box.style.cssText = 'all:initial;position:fixed;right:16px;top:16px;' +
        'z-index:2147483647;max-width:min(440px,calc(100vw - 32px));padding:12px 16px;border-radius:12px;' +
        'background:#202124;color:#fff;font:13px/1.5 system-ui,sans-serif;' +
        'box-shadow:0 4px 20px #0004;pointer-events:auto;white-space:pre-wrap;';
      const title = document.createElement('strong');
      title.textContent = 'Instant · v' + VERSION;
      title.style.cssText = 'display:block;margin-bottom:6px;font:600 13px system-ui;color:#fff;';
      const status = document.createElement('div');
      status.setAttribute('role', 'status');
      status.setAttribute('data-autosend-message', '');
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copiar diagnóstico';
      copy.style.cssText = 'all:initial;display:inline-block;margin-top:10px;padding:5px 9px;' +
        'border:1px solid #888;border-radius:6px;color:#fff;background:#34363a;' +
        'font:12px system-ui;cursor:pointer;';
      copy.addEventListener('click', async () => {
        const report = diagnostic();
        try {
          await navigator.clipboard.writeText(report);
          copy.textContent = 'Diagnóstico copiado';
        } catch {
          let area = box.querySelector('textarea');
          if (!area) {
            area = document.createElement('textarea');
            area.readOnly = true;
            area.style.cssText = 'display:block;width:100%;height:150px;margin-top:8px;color:#111;background:#fff;';
            box.append(area);
          }
          area.value = report;
          area.focus();
          area.select();
          copy.textContent = 'Copia el texto seleccionado';
        }
      });
      box.append(title, status, copy);
      document.body.append(box);
    }
    box.style.border = error ? '1px solid #ef8585' : '1px solid #888';
    box.querySelector('[data-autosend-message]').textContent = message;
    // Los errores se mantienen hasta recargar: no desaparecen a los 20 s.
    if (removeAfter && !error) setTimeout(() => box.remove(), removeAfter);
  }

  function onInteraction(event) {
    if (finished || writing || !event.isTrusted ||
        event.target?.closest?.('#' + STATUS_ID)) return;
    startupTouched = true;
    // No bloquear el texto. Escape cancela en cualquier sitio; las acciones
    // de edición cancelan únicamente si ocurren dentro del compositor.
    const editing = event.target?.closest?.(EDITOR + ', ' + FALLBACK_EDITOR) ||
      structuralEditorCandidates().find(input => input === event.target || input.contains?.(event.target));
    if (event.type === 'keydown' && event.key === 'Escape') {
      cancelled = 'Cancelado con Escape.';
    } else if (editing && event.type !== 'pointerdown' &&
        !(event.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(event.key))) {
      cancelled = 'Cancelado por edición manual (' + event.type + ').';
    } else if (event.type === 'pointerdown' &&
        event.target?.closest?.('button, [role="menuitem"], [role="menuitemradio"], [role="slider"]')) {
      cancelled = 'Cancelado por interacción manual con los controles.';
    }
    if (cancelled) { captureStop(); record(cancelled); }
  }
  function onNavigate() { cancelled = 'Has cambiado de página.'; }
  for (const type of INTERACTIONS) document.addEventListener(type, onInteraction, true);
  window.addEventListener('pagehide', onNavigate);
  window.addEventListener('popstate', onNavigate);

  function cleanup() {
    for (const type of INTERACTIONS) document.removeEventListener(type, onInteraction, true);
    window.removeEventListener('pagehide', onNavigate);
    window.removeEventListener('popstate', onNavigate);
  }

  // La URL puede consumirse dejando q vacío o pasando el mismo texto a prompt.
  // Comparar el contenido, no la presencia de cada alias. Nunca volver a
  // decodificar: un '+' o un '%20' literal puede formar parte del mensaje.
  function queryStatus() {
    const currentUrl = new URL(location.href);
    const expected = normalize(prompt);
    const entries = QUERY_KEYS.map(key => ({
      key,
      values: currentUrl.searchParams.getAll(key).map(normalize),
      initial: url.searchParams.getAll(key).map(normalize)
    }));
    // Misma prioridad q > prompt que al iniciar. Un alias secundario antiguo
    // no puede convertirse ahora en la consulta principal de este autoenvío.
    const active = entries.map(entry => entry.values[0])
      .find(value => value && value !== '%s');
    const conflict = Boolean(active && active !== expected) || entries.some(entry =>
      entry.values.some((value, index) => value && value !== expected &&
        value !== entry.initial[index]));
    // Solo estados categóricos. No incluir el texto ni la URL en el registro.
    const summary = entries.map(entry => {
      const states = entry.values.map((value, index) => {
        if (!value) return 'vacío';
        if (value === expected) return 'mismo texto';
        if (value === entry.initial[index]) return 'valor inicial secundario';
        return 'texto distinto';
      });
      return entry.key + '=' + (states.length ? states.join(', ') : 'ausente');
    }).join('; ');
    return { conflict, summary };
  }

  function guard() {
    if (cancelled) throw new Error(cancelled);
    if (location.pathname !== '/') throw new Error('La dirección ha cambiado.');
    const query = queryStatus();
    if (query.conflict) {
      record('Consulta diferente: ' + query.summary);
      throw new Error('La consulta de la dirección ha cambiado.');
    }
    if (document.querySelector(ACTIVITY)) {
      throw new Error('Ya hay una conversación o un envío en curso.');
    }
  }

  // Despertar al cambiar la interfaz, sin aumentar la frecuencia del sondeo.
  // El observador, el temporizador y los listeners viven solo durante esta espera.
  function waitForChange(ms) {
    if (typeof MutationObserver !== 'function') return sleep(ms);
    return new Promise(resolve => {
      let observer = null, timer = null, settled = false;
      const documentEvents = ['input', 'change', 'readystatechange', 'keydown', 'beforeinput'];
      const windowEvents = ['popstate', 'pagehide'];
      const wake = () => {
        if (settled) return;
        settled = true;
        observer?.disconnect();
        clearTimeout(timer);
        for (const type of documentEvents) document.removeEventListener(type, wake, true);
        for (const type of windowEvents) window.removeEventListener(type, wake, true);
        resolve();
      };
      try {
        observer = new MutationObserver(wake);
        observer.observe(document, {
          childList: true, subtree: true, characterData: true, attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'inert', 'disabled',
            'contenteditable', 'aria-disabled', 'aria-hidden', 'aria-expanded',
            'aria-valuenow', 'aria-valuetext', 'data-state', 'data-disabled',
            'aria-label', 'type', 'name', 'id', 'role', 'data-testid', 'data-composer-submit',
            'data-selected-reasoning-effort']
        });
      } catch {
        observer?.disconnect();
        observer = null;
      }
      for (const type of documentEvents) document.addEventListener(type, wake, true);
      for (const type of windowEvents) window.addEventListener(type, wake, true);
      timer = setTimeout(wake, ms);
    });
  }

  // Devuelve null si vence el plazo. Conserva los timeouts para conexiones lentas.
  async function waitForValue(read, timeout = TIMEOUT_MS, stableMs = 0, checkGuard = true) {
    const until = Math.min(checkGuard ? deadline : Infinity, Date.now() + timeout);
    let previous = null, since = 0;
    while (Date.now() <= until) {
      if (checkGuard) guard();
      const value = read();
      const now = Date.now();
      if (value) {
        if (value !== previous) { previous = value; since = now; }
        if (now - since >= stableMs) return value;
      } else {
        previous = null;
      }
      const remaining = until - now;
      if (remaining <= 0) break;
      const settleIn = previous ? Math.max(1, stableMs - (now - since)) : POLL_MS;
      await waitForChange(Math.min(POLL_MS, remaining, settleIn));
    }
    return null;
  }

  async function waitFor(read, message, timeout = TIMEOUT_MS, stableMs = 0) {
    const value = await waitForValue(read, timeout, stableMs);
    if (value) return value;
    throw new Error(message);
  }

  function menuScopes() {
    const trigger = effort();
    const controlledId = trigger?.getAttribute('aria-controls');
    const controlled = controlledId ? document.getElementById(controlledId) : null;
    if (visible(controlled)) return [controlled];
    const menus = [...document.querySelectorAll('[role="menu"], [role="listbox"], ' +
      '[role="dialog"][data-state="open"]')]
      .filter(node => visible(node) && node.getAttribute('data-state') !== 'closed');
    const owned = menus.filter(node => trigger?.id &&
      (node.getAttribute('aria-labelledby') || '').split(/\s+/).includes(trigger.id));
    return owned.length ? owned : menus;
  }

  function findInstantOption() {
    const labelMatches = text => /^instant$/i.test(normalize(text));
    const candidates = new Set();
    for (const scope of menuScopes()) {
      for (const node of scope.querySelectorAll('[role="menuitemradio"], [role="menuitem"], ' +
          '[role="radio"], [role="option"], button')) {
        if (!enabled(node) || node.matches('[data-model-picker-view-toggle], [data-reasoning-slider]')) continue;
        const byValue = node.getAttribute('data-reasoning-effort') === TARGET_EFFORT ||
          node.getAttribute('data-value') === TARGET_EFFORT;
        const label = selectedLabelText(node);
        const aria = node.getAttribute('aria-label');
        if ((byValue || labelMatches(aria) || labelMatches(label) ||
            [...node.querySelectorAll('span, div, p')].some(child => visible(child) && labelMatches(selectedLabelText(child)))) &&
            (!levelNames(label).length || targetLabel(label)) &&
            (!levelNames(aria).length || targetLabel(aria))) candidates.add(node);
      }
    }
    return [...candidates].sort((a, b) => a.textContent.length - b.textContent.length)[0];
  }

  function pointerClick(node) {
    for (const type of ['pointerdown', 'pointerup']) {
      node.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
        isPrimary: true, button: 0, buttons: type === 'pointerdown' ? 1 : 0
      }));
    }
  }

  function pressKey(node, key) {
    node.focus({ preventScroll: true });
    const keyCode = { ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27 }[key] || 0;
    for (const type of ['keydown', 'keyup']) {
      node.dispatchEvent(new KeyboardEvent(type, {
        key, code: key, keyCode, which: keyCode,
        bubbles: true, composed: true, cancelable: true, view: window
      }));
    }
  }

  function findPowerSlider() {
    for (const scope of menuScopes()) {
      // La fila es accesible, pero el thumb interno también puede procesar
      // eventos aunque lleve aria-hidden=true. Se conserva para el fallback.
      const row = first('[data-reasoning-slider="true"]', scope);
      if (row) return row;
      const standard = first('[role="slider"]', scope);
      if (standard) return standard;
    }
    return null;
  }

  function readPower() {
    const control = findPowerSlider();
    if (!control) return null;
    // En el selector combinado, la fila de teclado y la pista son hermanas.
    const picker = control.closest('[data-model-picker-view]');
    const tracks = picker ? [...picker.querySelectorAll('[data-model-picker-power-slider]')].filter(visible) : [];
    const container = control.querySelector('[data-model-picker-power-slider]') ||
      (tracks.length === 1 ? tracks[0] : null);
    const thumb = control.matches('[role="slider"]') ? control :
      control.querySelector('[role="slider"]') || container?.querySelector('[role="slider"]');
    const descriptions = (control.getAttribute('aria-describedby') || '').split(/\s+/)
      .map(id => document.getElementById(id)).filter(Boolean);
    const announcement = descriptions.find(node => node.getAttribute('role') === 'status') || descriptions[0];
    const label = normalize(thumb?.getAttribute('aria-valuetext') || announcement?.textContent || '');
    const number = attr => {
      const value = thumb?.getAttribute(attr);
      return value === null || value === undefined || value === '' ? null :
        (Number.isFinite(Number(value)) ? Number(value) : null);
    };
    const value = number('aria-valuenow');
    const min = number('aria-valuemin');
    const max = number('aria-valuemax');

    const root = thumb?.closest('[data-orientation][aria-disabled], [data-orientation][data-disabled]') ||
      container?.firstElementChild || control;
    const disabled = !enabled(control) || !!control.closest('[aria-disabled="true"], [data-disabled]') ||
      root?.getAttribute('aria-disabled') === 'true' || root?.hasAttribute('data-disabled') ||
      !!root?.querySelector('[aria-disabled="true"], [data-disabled]');

    return { control, root, thumb, label, value, min, max, disabled, key: String(value) + '|' + label };
  }

  function powerIsTarget(state) {
    if (!state) return false;
    // La etiqueta asociada al control tiene prioridad sobre una cifra de posición.
    return state.label ? targetLabel(state.label) && !/\bpro\b/i.test(state.label) : isInstant();
  }

  async function waitForPowerChange(previous) {
    const until = Math.min(deadline, Date.now() + 1_300);
    let last = '', since = 0;
    while (Date.now() < until) {
      guard();
      const state = readPower();
      if (state && state.key !== previous.key) {
        if (last !== state.key) { last = state.key; since = Date.now(); }
        // Si posición y anuncio ya avanzaron juntos no hay que esperar otro ciclo.
        if (state.value !== previous.value && state.label && state.label !== previous.label &&
            !powerIsTarget(state)) return state;
        if (Date.now() - since >= READY_STABLE_MS) return state;
      } else {
        last = '';
      }
      await waitForChange(Math.min(POLL_MS, Math.max(1, until - Date.now()),
        last ? Math.max(1, READY_STABLE_MS - (Date.now() - since)) : POLL_MS));
    }
    return null;
  }

  function sliderReactProps(state) {
    // Respaldo opcional: llamar al callback del MISMO Slider controlado.
    // No editar atributos DOM, hooks, stores globales ni opciones de cuenta.
    // Las propiedades __reactFiber$ son internas: pueden no estar disponibles.
    const node = state.root || state.thumb;
    if (!node) return null;
    const accepts = props => props && Array.isArray(props.value) && props.value.length === 1 &&
      props.value[0] === state.value && typeof props.onValueChange === 'function' &&
      !props.disabled && (props.min == null || props.min === state.min) &&
      (props.max == null || props.max === state.max);
    try {
      const keys = Object.getOwnPropertyNames(node);
      const direct = keys.find(key => key.startsWith('__reactProps$'));
      if (direct && accepts(node[direct])) return node[direct];
      const key = keys.find(key => key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'));
      let fiber = key && node[key];
      const seen = new Set();
      for (let depth = 0; fiber && depth < 24 && !seen.has(fiber); depth++, fiber = fiber.return) {
        seen.add(fiber);
        const host = fiber.stateNode;
        if (host?.nodeType === 1 && !state.control.contains(host)) break;
        for (const current of [fiber, fiber.alternate]) {
          if (accepts(current?.memoizedProps)) return current.memoizedProps;
        }
        if (host === state.control) break;
      }
    } catch (error) {
      record('Respaldo React no accesible: ' + error.message);
    }
    return null;
  }

  async function movePower(state, direction) {
    const key = direction < 0 ? 'ArrowLeft' : 'ArrowRight';
    // El evento nace en el thumb y puede ascender hasta la fila. Empezar allí
    // evita agotar 1.300 ms en una fila que no gestione directamente las teclas.
    // Conservar fila y root como respaldo si ese control no responde.
    const targets = ['thumb', 'control', 'root'];
    const tried = new Set();
    for (const name of targets) {
      guard();
      const current = readPower();
      if (!current || current.disabled) throw new Error('Power dejó de estar disponible.');
      if (current.key !== state.key) return current;
      const node = current[name];
      if (!node?.isConnected || tried.has(node)) continue;
      tried.add(node);
      record('Power: ' + key + ' en ' + name + '; antes=' + current.key);
      pressKey(node, key);
      const changed = await waitForPowerChange(current);
      if (changed) return changed;
    }
    guard();
    const current = readPower();
    if (!current || current.disabled) throw new Error('Power dejó de estar disponible.');
    if (current.key !== state.key) return current;
    if (current.value === null || current.min === null || current.max === null) return null;
    const props = sliderReactProps(current);
    if (!props) { record('No se encontró callback de Slider controlado.'); return null; }
    const step = Number.isFinite(props.step) && props.step > 0 ? props.step : 1;
    const next = Math.min(current.max, Math.max(current.min, current.value + direction * step));
    if (next === current.value) return null;
    record('Power: callback del Slider [' + current.value + '] → [' + next + ']');
    // Mismo contrato público que Slider.Root.onValueChange/onValueCommit.
    props.onValueChange([next]);
    if (typeof props.onValueCommit === 'function') props.onValueCommit([next]);
    return await waitForPowerChange(current);
  }

  const atMinimum = state => state.value !== null && state.min !== null
    ? state.value === state.min : /,\s*1\s+(?:of|de)\s+\d+/i.test(state.label);
  const astraLight = state => state && atMinimum(state) && /\bLight\b/i.test(state.label) &&
    (/\bAstra\b/i.test(state.label) ||
      (/^Light\b/i.test(state.label) && /\bAstra\b/i.test(effortLabel(effort()))));
  let triedSol = false;
  async function switchAstraToSol() {
    const failure = 'E23: Astra llega hasta Light. No se pudo confirmar GPT-6.2 Sol para buscar Instant. No envío.';
    const unique = (selector, accept) => {
      const nodes = menuScopes().flatMap(scope => [...scope.querySelectorAll(selector)])
        .filter(node => enabled(node) && accept(node));
      return nodes.length === 1 ? nodes[0] : null;
    };
    const toggle = unique('[data-model-picker-view-toggle="true"]',
      node => node.getAttribute('data-interactive') !== 'false');
    if (!toggle || triedSol) throw new Error(failure);
    triedSol = true;
    guard();
    record('Astra tiene Light como mínimo. Buscando GPT-6.2 Sol para seleccionar Instant.');
    toggle.click();
    const sol = await waitFor(() => unique('[role="menuitemradio"]', node =>
      /^GPT-6\.2 Sol$/i.test(selectedLabelText(node)) &&
      node.getAttribute('aria-checked') !== 'true' && node.getAttribute('data-locked') !== 'true' &&
      !node.closest('[data-disabled], [aria-disabled="true"]')), failure, 2000, READY_STABLE_MS);
    guard();
    sol.click();
    // El selector puede cerrarse, volver a la pista o mantener la lista visible.
    const hasSol = () => {
      const header = unique('[data-model-picker-view-toggle="true"]', () => true);
      return [effortLabel(effort()), selectedLabelText(header), readPower()?.label]
        .some(text => /\b6\.2\s+Sol\b/i.test(text || ''));
    };
    await waitFor(() => {
      const button = effort();
      if (!button || (!enabled(button) && !menuScopes().length)) return null;
      if (sol.isConnected && sol.getAttribute('aria-checked') === 'true') return button;
      return hasSol() || (!menuScopes().length && button.getAttribute('aria-expanded') !== 'true') ? button : null;
    }, failure, 3500, READY_STABLE_MS);
    if (!readPower()) {
      if (menuScopes().length) await closeEffortMenu(effort());
      await openEffortMenu();
    }
    await waitFor(() => {
      const power = readPower();
      return power && !power.disabled && !/\bAstra\b/i.test(power.label) && hasSol() && power.control;
    }, failure, 3500, READY_STABLE_MS);
  }

  async function adjustPower() {
    powerProof = null;
    let state = readPower();
    if (!state) throw new Error('No aparece el control Power.');
    const direction = -1;
    const visited = new Set();
    for (let step = 0; step < 20; step++) {
      guard();
      state = readPower();
      if (!state) throw new Error('El control Power ha desaparecido.');
      if (state.disabled) throw new Error('El control Power está deshabilitado.');
      if (powerIsTarget(state)) {
        const trigger = effort();
        const value = effortValue(trigger);
        // Power debe anunciar Instant explícitamente. Una posición numérica no basta.
        if (trigger && targetLabel(state.label)) {
          powerProof = { trigger, value, input: editorCandidates(painted)[0], until: Date.now() + 3000 };
        }
        record('Instant leído en Power: ' + state.key);
        return;
      }
      if (atMinimum(state)) {
        // El anuncio puede ir un render por detrás de la posición del deslizador.
        const settled = await waitForValue(() => {
          const current = readPower();
          return current && !current.disabled && (powerIsTarget(current) || astraLight(current)) && current.key;
        }, 400, READY_STABLE_MS);
        if (!settled) break;
        const current = readPower();
        if (powerIsTarget(current)) continue;
        if (!astraLight(current)) break;
        await switchAstraToSol();
        visited.clear();
        continue;
      }
      const visit = state.key + '|' + direction;
      if (visited.has(visit)) break;
      visited.add(visit);
      notify('Paso 2/3 · Seleccionando Instant\nNivel detectado: ' + (state.label || effortLabel(effort())));
      const changed = await movePower(state, direction);
      if (!changed) {
        throw new Error('E22: Power no respondió al teclado ni al control interno. ' +
          'Nivel: ' + (state.label || 'desconocido') + '. Usa «Copiar diagnóstico».');
      }
    }
    throw new Error('E23: No encontré Instant entre los niveles de Power. No envío con otro nivel.');
  }

  async function openEffortMenu() {
    const opened = () => effort()?.getAttribute('aria-expanded') === 'true' && menuScopes().length > 0;
    if (opened()) return;
    // ArrowDown abre Radix explícitamente, sin alternar abierto/cerrado.
    for (const method of ['ArrowDown', 'pointer', 'click']) {
      guard();
      const trigger = effort();
      if (!trigger || trigger.matches(':disabled') || trigger.getAttribute('aria-disabled') === 'true') continue;
      record('Abrir selector: ' + method + '; etiqueta=' + effortLabel(trigger));
      if (method === 'ArrowDown') pressKey(trigger, 'ArrowDown');
      else if (method === 'pointer') pointerClick(trigger);
      else trigger.click();
      const until = Math.min(deadline, Date.now() + 1_200);
      while (Date.now() < until) {
        guard();
        if (opened() || findPowerSlider() || findInstantOption()) return;
        await waitForChange(Math.min(POLL_MS, Math.max(1, until - Date.now())));
      }
    }
    throw new Error('E21: Detecto el selector, pero no se abre. Usa «Copiar diagnóstico».');
  }

  async function closeEffortMenu(trigger) {
    trigger = effort() || trigger;
    if (!trigger?.isConnected || trigger.getAttribute('aria-expanded') !== 'true') return;
    const scope = menuScopes()[0];
    const focused = scope?.contains(document.activeElement) ? document.activeElement : scope || trigger;
    pressKey(focused, 'Escape');
    await waitForValue(() => effort()?.getAttribute('aria-expanded') !== 'true', 150, 0, false);
    trigger = effort() || trigger;
    if (trigger.getAttribute('aria-expanded') === 'true') {
      trigger.click();
      await waitForValue(() => effort()?.getAttribute('aria-expanded') !== 'true', 150, 0, false);
      if (trigger.getAttribute('aria-expanded') === 'true') {
        pointerClick(trigger);
        await waitForValue(() => effort()?.getAttribute('aria-expanded') !== 'true', 150, 0, false);
      }
    }
    if (trigger.getAttribute('aria-expanded') === 'true') {
      throw new Error('No se pudo cerrar el selector. Pulsa Escape para cerrarlo.');
    }
  }

  let recheckedPower = false;
  async function waitForEffortConfirmation() {
    const initialProof = powerProof;
    const recheck = Symbol('recheck Power');
    let pendingTrigger = null, pendingInput = null, pendingSince = 0;
    // Power y el botón cerrado no siempre se actualizan juntos. Releer el nodo
    // actual, sin conservar el anterior ni tomar su ausencia como confirmación.
    // Usar el plazo GLOBAL restante, no un corte adicional a los ocho segundos.
    const confirmed = await waitForValue(() => {
      const trigger = effort();
      const input = editor();
      if (enabled(input) && normalize(textOf(input)) && !matchesPrompt(input)) {
        throw new Error('Hay un borrador distinto. Lo he conservado.');
      }
      const label = effortLabel(trigger);
      const value = effortValue(trigger);
      const open = trigger?.getAttribute('aria-expanded') === 'true' || menuScopes().length > 0;
      const target = isInstant();
      const usable = Boolean(trigger && enabled(trigger));
      // Diagnóstico categórico: no guardar HTML, IDs ni etiquetas arbitrarias.
      const labelState = !label ? 'ausente' : targetLabel(label) ? 'Instant' :
        levelNames(label).length ? 'otro nivel' : 'no reconocida';
      const valueState = !value ? 'ausente' :
        ['instant', 'none'].includes(value) ? value : 'otro';
      const summary = 'selector=' + (trigger ? 'presente' : 'ausente') +
        '; control=' + (usable ? 'habilitado' : 'no interactuable') +
        '; etiqueta=' + labelState + '; atributo=' + valueState + (powerProof && valueState === 'otro' ? '; Power=Instant' : '') +
        '; menú=' + (open ? 'abierto' : 'cerrado') + '; Instant=' + target;
      if (summary !== lastEffortConfirmation) {
        lastEffortConfirmation = summary;
        record('Confirmación del selector: ' + summary);
      }
      // Si React reconstruye el compositor, leer Power de nuevo en el control
      // actual. El texto y la etiqueta por sí solos nunca autorizan el clic.
      if (!recheckedPower && initialProof && !target && usable && !open &&
          targetLabel(label) && enabled(input) && matchesPrompt(input) &&
          (trigger !== initialProof.trigger || input !== initialProof.input) &&
          (value === initialProof.value || !levelNames(value).length) &&
          Date.now() <= initialProof.until) {
        if (trigger !== pendingTrigger || input !== pendingInput) {
          pendingTrigger = trigger;
          pendingInput = input;
          pendingSince = Date.now();
        }
        if (Date.now() - pendingSince >= 200) return recheck;
      } else {
        pendingTrigger = pendingInput = null;
      }
      // La identidad del botón reinicia la ventana cuando React lo reemplaza.
      // La comprobación conjunta de texto/nivel/Enviar sigue haciéndose después.
      return usable && target && !open ? trigger : null;
    }, TIMEOUT_MS, READY_STABLE_MS);
    if (confirmed === recheck) {
      guard();
      recheckedPower = true;
      powerProof = null;
      record('Compositor sustituido. Volviendo a comprobar Instant en Power una vez.');
      return selectInstant();
    }
    if (confirmed) return confirmed;
    throw new Error('El botón no confirma Instant después de cerrar Power. ' +
      'Agotado el plazo global; no se ha enviado. Último estado: ' + lastEffortConfirmation);
  }

  async function selectInstant() {
    // No abrir de nuevo un selector ya confirmado y cerrado.
    if (isInstant() && effort()?.getAttribute('aria-expanded') !== 'true') return;
    let trigger = await waitFor(() => {
      const node = effort();
      return node && !node.matches(':disabled') && node.getAttribute('aria-disabled') !== 'true' && node;
    }, 'No aparece el selector de Thinking effort.', TIMEOUT_MS, READY_STABLE_MS);
    try {
      const openState = readPower();
      if (isInstant() && (!openState || powerIsTarget(openState))) return;
      await openEffortMenu();
      const control = await waitFor(() => findPowerSlider() || findInstantOption(),
        'No aparece Power ni una opción Instant habilitada.', MENU_TIMEOUT_MS);
      if (control.matches('[data-reasoning-slider], [role="slider"]')) {
        await adjustPower();
      } else {
        control.focus({ preventScroll: true });
        control.click();
        await waitForValue(isInstant, 500, READY_STABLE_MS);
        if (!isInstant() && control.isConnected) {
          record('Opción clásica: respaldo Enter.');
          pressKey(control, 'Enter');
          await waitForValue(isInstant, 300, READY_STABLE_MS);
        }
      }
    } finally {
      // Cerrar también un menú que ya estuviera abierto. Después se verifica
      // el estado definitivo del botón, fuera del menú modal de Radix.
      await closeEffortMenu(effort() || trigger);
    }
    await waitForEffortConfirmation();
  }

  async function fillPrompt(node) {
    if (matchesPrompt(node)) return;
    if (normalize(textOf(node))) throw new Error('Hay un borrador distinto. Lo he conservado.');
    guard();
    writing = true;
    try {
      node.focus({ preventScroll: true });
      if (node instanceof HTMLTextAreaElement) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (!setter) throw new Error('No se puede escribir en este editor.');
        setter.call(node, prompt);
        node.dispatchEvent(new InputEvent('input', {
          bubbles: true, composed: true, inputType: 'insertText', data: prompt
        }));
        return;
      }
      // Una aplicación puede atender este evento y actualizar su editor.
      // preventDefault NO demuestra que haya insertado el texto.
      if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
        try {
          const clipboard = new DataTransfer();
          clipboard.setData('text/plain', prompt);
          node.dispatchEvent(new ClipboardEvent('paste', {
            bubbles: true, composed: true, cancelable: true, clipboardData: clipboard
          }));
        } catch {
          // Un navegador sin este constructor pasa a la edición nativa.
        }
      }
    } finally {
      writing = false;
    }

    // El pegado suele actualizarse sincrónicamente. Solo esperar si sigue vacío.
    if (matchesPrompt(node)) return;
    await waitForValue(() => node !== editor() || matchesPrompt(node), 350);
    guard();
    if (node !== editor()) return; // React ha sustituido el editor: releerlo.
    if (matchesPrompt(node)) return;
    if (normalize(textOf(node))) throw new Error('El editor contiene otro texto. Lo he conservado.');

    writing = true;
    try {
      node.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      if (!selection) throw new Error('No se puede seleccionar el editor.');
      selection.removeAllRanges();
      selection.addRange(range);
      if (typeof document.execCommand !== 'function') {
        throw new Error('Este navegador no permite la inserción automática. Puedes pegar el texto manualmente.');
      }
      // Fallback nativo para contenteditable. No asigna innerHTML ni crea
      // un texto visual desconectado mediante una falsa pulsación de tecla.
      document.execCommand('insertText', false, prompt);
    } finally {
      writing = false;
    }
    // El resultado se comprueba en ensurePrompt, nunca por el valor devuelto
    // por execCommand ni por defaultPrevented del evento de pegado.
  }

  async function ensurePrompt(stableMs = READY_STABLE_MS) {
    const until = Math.min(deadline, Date.now() + 12_000);
    const nativeUntil = Date.now() + 250;
    let attempts = 0;
    let nextAttempt = nativeUntil;
    let stableNode = null;
    let stableSince = 0;
    while (Date.now() < until) {
      guard();
      const node = editor();
      if (enabled(node)) {
        if (matchesPrompt(node)) {
          if (node !== stableNode) { stableNode = node; stableSince = Date.now(); }
          if (Date.now() - stableSince >= stableMs) return node;
        } else {
          stableNode = null;
          if (normalize(textOf(node))) throw new Error('Hay un borrador distinto. Lo he conservado.');
          if (Date.now() >= nextAttempt && attempts < 3) {
            attempts++;
            await fillPrompt(node);
            nextAttempt = Date.now() + 250;
            continue; // Releer el resultado sin dormir tras un pegado correcto.
          }
        }
      } else {
        stableNode = null;
      }
      const now = Date.now();
      const settleIn = stableNode ? Math.max(1, stableMs - (now - stableSince)) :
        (enabled(node) && attempts < 3 && nextAttempt > now ? nextAttempt - now : POLL_MS);
      await waitForChange(Math.min(POLL_MS, Math.max(1, until - now), settleIn));
    }
    throw new Error('El texto no quedó cargado. El editor sigue libre para que escribas o pegues manualmente.');
  }

  function consumeQuery() {
    const currentUrl = new URL(location.href);
    for (const key of QUERY_KEYS) currentUrl.searchParams.delete(key);
    history.replaceState(history.state, '', currentUrl.pathname + currentUrl.search + currentUrl.hash);
  }

  async function waitForReadyToSend() {
    const message = 'El texto, Instant o el botón Enviar no quedaron listos. No se ha enviado.';
    let candidate = null, since = 0, badSince = null, blankSince = null;
    let repairs = 0, refills = 0;
    while (Date.now() <= deadline) {
      guard();
      const state = readinessState();
      if (state.summary !== lastReadiness) {
        lastReadiness = state.summary;
        record('Preparación envío: ' + state.summary);
      }
      if (state.text === 'distinto') throw new Error(message + ' El borrador cambió; lo he conservado.');
      const now = Date.now();
      const valid = enabled(state.input) && state.text === 'coincide' && state.target && !state.open && state.button;
      if (valid) {
        if (!candidate || candidate.input !== state.input || candidate.trigger !== state.trigger || candidate.button !== state.button) {
          if (candidate) readinessResets++;
          candidate = { input: state.input, trigger: state.trigger, button: state.button };
          since = now;
        }
        if (now - since >= SEND_STABLE_MS) return candidate;
      } else {
        if (candidate) readinessResets++;
        candidate = null;
      }
      // Recuperación limitada ANTES del único clic. No tocar borradores distintos,
      // ni reintentar tras envío, navegación, actividad o intervención manual.
      if (enabled(state.input) && state.text === 'vacío' && !state.open) {
        blankSince ??= now;
        if (now - blankSince >= 250) {
          if (refills++ >= 1) throw new Error(message + ' El editor se vacía repetidamente.');
          record('Editor vaciado durante la preparación: restaurando el texto original una vez.');
          await ensurePrompt(0);
          blankSince = null;
          continue;
        }
      } else blankSince = null;
      if (enabled(state.input) && state.text === 'coincide' && state.trigger && !state.target && !state.open) {
        badSince ??= now;
        if (now - badSince >= 250) {
          if (repairs++ >= 2) throw new Error(message + ' El nivel no se mantiene en Instant.');
          record('Nivel cambiado durante la preparación: recuperando Instant (' + repairs + '/2).');
          try { await selectInstant(); } catch (error) { throw new Error(message + ' ' + error.message); }
          badSince = null;
          continue;
        }
      } else badSince = null;
      if (now >= deadline) break;
      await waitForChange(Math.min(POLL_MS, deadline - now,
        candidate ? Math.max(1, SEND_STABLE_MS - (now - since)) : POLL_MS));
    }
    throw new Error(message + ' Último estado: ' + lastReadiness);
  }

  function routeKind() {
    if (/^\/c\/local-chatgpt(?:%3a|:)/i.test(location.pathname)) return 'conversación local';
    if (/^\/c\/[^/]+\/?$/.test(location.pathname)) return 'conversación';
    return location.pathname === '/' ? 'raíz' : 'otra ruta';
  }

  function readSendError() {
    // Solo avisos de la interfaz. Nunca buscar «Failed to fetch» en el prompt,
    // respuestas Markdown, bloques de código ni en nuestro propio diagnóstico.
    const excluded = '#' + STATUS_ID + ', pre, code, .markdown, .prose, ' +
      '[data-message-author-role="user"], [data-message-role="user"], [data-user-message-bubble]';
    const inspect = node => {
      if (!visible(node) || node.closest(excluded)) return '';
      const text = normalize(textOf(node)).replace(/(?:retry|try again|reintentar|volver a intentar)\s*$/i, '').trim();
      if (text.length > 500) return '';
      if (/\bfailed to fetch\b/i.test(text)) return 'Failed to fetch';
      if (/\bnetworkerror when attempting to fetch resource\b/i.test(text)) return 'NetworkError';
      if (/\b(?:a network error occurred|unable to connect|error de red)\b/i.test(text)) return 'Error de conexión';
      return '';
    };
    const alerts = document.querySelectorAll('[role="alert"], [data-testid="conversation-error"], ' +
      '[data-conversation-recovery-status="failed"], [data-composer-submission-status]');
    for (const node of alerts) {
      const error = inspect(node);
      if (error) return error;
    }
    // Algunas versiones muestran un recuadro sin role=alert y con botón Retry.
    for (const button of document.querySelectorAll('button')) {
      if (!visible(button) || button.closest(excluded) ||
          !/^(?:retry|try again|reintentar|volver a intentar)$/i.test(normalize(textOf(button)))) continue;
      let node = button.parentElement;
      for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
        if (node === document.body || node.matches('main, form, [data-message-author-role="assistant"], [data-message-role="assistant"]')) break;
        const error = inspect(node);
        if (error) return error;
      }
    }
    return '';
  }

  function visibleResponse() {
    const content = '.markdown, .prose, [data-message-content], [data-message-text], p';
    const selector = ['[data-message-author-role="assistant"]', '[data-message-role="assistant"]']
      .flatMap(root => content.split(', ').map(child => root + ' ' + child)).join(', ');
    return [...document.querySelectorAll(selector)].find(node => {
      if (!visible(node) || node.closest('[role="status"], [role="alert"], [data-conversation-recovery-status]')) return false;
      const text = normalize(textOf(node));
      return text && !/^(?:thinking|pensando|working|loading|cargando|failed to fetch|chatgpt said:)[.…\s]*$/i.test(text);
    }) || null;
  }

  function readSendProgress() {
    // Señales de actividad de la interfaz, NO confirmación del servidor.
    // No usar ACTIVITY a secas: también contiene burbujas históricas y nodos ocultos.
    const anyVisible = selector => [...document.querySelectorAll(selector)].some(node =>
      visible(node) && node.getAttribute('data-stop-generating') !== 'false');
    const generating = anyVisible('button[data-testid="stop-button"], button[data-stop-generating], ' +
      'button[aria-label="Stop generating"], button[aria-label="Detener generación"], ' +
      'form[data-chatgpt-composer] button[aria-label="Stop"], form[data-chatgpt-composer] button[aria-label="Detener"]');
    const message = anyVisible('[data-user-message-bubble="true"], [data-message-author-role="user"], [data-message-role="user"]');
    const input = editor();
    const cleared = Boolean(input && !normalize(textOf(input)));
    const route = routeKind();
    const conversation = route === 'conversación' || route === 'conversación local';
    const active = generating || message || (conversation && cleared);
    const summary = 'generación=' + (generating ? 'activa en interfaz' : 'no observada') +
      '; mensaje=' + (message ? 'visible' : 'no observado') +
      '; editor=' + (cleared ? 'vacío' : 'no vacío o ausente') + '; ruta=' + route;
    return { active, generating, summary };
  }

  async function observeSendOutcome() {
    // No modificar fetch, peticiones, tokens ni el historial. Solo observar el DOM.
    // Una burbuja local o un botón Stop NO demuestran que el servidor respondió.
    let interrupted = false;
    const stop = () => { interrupted = true; };
    const onManualAction = event => {
      if (!event.isTrusted || event.target?.closest?.('#' + STATUS_ID)) return;
      if (event.type === 'beforeinput' || event.target?.closest?.('button, a, [role="button"]')) stop();
    };
    window.addEventListener('pagehide', stop);
    window.addEventListener('popstate', stop);
    document.addEventListener('pointerdown', onManualAction, true);
    document.addEventListener('beforeinput', onManualAction, true);
    sendOutcome = 'pendiente';
    const observationStarted = Date.now();
    const noActivityDeadline = observationStarted + 30_000;
    const observationDeadline = observationStarted + 10 * 60_000;
    let outcome, sawActivity = false, observedPath = location.pathname;
    try {
      while (true) {
        // Permitir la transición inicial raíz -> local -> conversación, pero no
        // atribuir a este envío la respuesta de otra conversación abierta después.
        const path = location.pathname;
        if (path !== observedPath) {
          const nextIsConversation = /^\/c\/[^/]+\/?$/.test(path);
          const wasLocal = /^\/c\/local-chatgpt(?:%3a|:)/i.test(observedPath);
          const nowLocal = /^\/c\/local-chatgpt(?:%3a|:)/i.test(path);
          if (!(observedPath === '/' && nextIsConversation) &&
              !(wasLocal && nextIsConversation && !nowLocal)) interrupted = true;
          observedPath = path;
        }
        if (interrupted) { outcome = { kind: 'interrupted' }; break; }
        const error = readSendError();
        if (error) { outcome = { kind: 'error', error }; break; }
        if (visibleResponse()) { outcome = { kind: 'response' }; break; }
        const progress = readSendProgress();
        if (progress.summary !== lastSendSignals) {
          lastSendSignals = progress.summary;
          record('Seguimiento envío: ' + lastSendSignals);
        }
        sawActivity ||= progress.active;
        sendOutcome = progress.generating ? 'generación en curso en la interfaz; respuesta pendiente' :
          progress.active ? 'actividad en interfaz; respuesta pendiente' :
          sawActivity ? 'actividad previa; respuesta no observada' : 'pendiente, sin actividad observada';
        const now = Date.now();
        // 30 s es un límite para la ausencia de CUALQUIER señal de inicio,
        // no un plazo para terminar un razonamiento ni una respuesta larga.
        if (!sawActivity && now >= noActivityDeadline) { outcome = { kind: 'no-activity' }; break; }
        if (sawActivity && now >= noActivityDeadline) phase = 'Respuesta pendiente';
        if (now >= observationDeadline) { outcome = { kind: 'pending' }; break; }
        // Respaldo de 1 s tras el clic; cambios DOM despiertan antes. No altera
        // las ventanas rápidas de preparación ni mantiene observadores indefinidos.
        await waitForChange(Math.max(1, Math.min(1_000, observationDeadline - now,
          sawActivity ? Infinity : noActivityDeadline - now)));
      }
    } finally {
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('popstate', stop);
      document.removeEventListener('pointerdown', onManualAction, true);
      document.removeEventListener('beforeinput', onManualAction, true);
    }
    if (outcome?.kind === 'interrupted') {
      sendOutcome = 'seguimiento interrumpido por navegación o acción manual';
      record(sendOutcome);
      return;
    }
    if (outcome?.kind === 'error') {
      sendOutcome = 'error: ' + outcome.error;
      phase = 'Error tras el envío';
      captureStop();
      notify('E32: ChatGPT muestra «' + outcome.error + '» después de pulsar Enviar.\n' +
        'No reintento ni recargo para evitar duplicados. Conserva el texto y usa Retry manualmente.\n' +
        'Este aviso no identifica la causa de red. Usa «Copiar diagnóstico».', true);
      return;
    }
    if (outcome?.kind === 'response') {
      sendOutcome = 'respuesta visible';
      phase = 'Envío observado';
      record('La interfaz ha iniciado el mensaje y muestra contenido de respuesta.');
      document.getElementById(STATUS_ID)?.remove();
      return;
    }
    if (outcome?.kind === 'pending') {
      sendOutcome = 'sin confirmar: hubo actividad, pero no se observó respuesta durante 10 min';
      phase = 'Seguimiento finalizado sin confirmar';
      record('Fin del seguimiento limitado, sin aviso ni reenvío. La interfaz puede seguir trabajando.');
      return;
    }
    sendOutcome = 'sin confirmar: no se observaron señales de inicio en 30 s';
    phase = 'Envío sin confirmar';
    captureStop();
    notify('E31: Se pulsó Enviar, pero no observo señales de inicio tras 30 s.\n' +
      'No se ha confirmado el envío; no reintento para evitar duplicados.\n' +
      'Usa «Copiar diagnóstico».', true);
  }

  async function main() {
    phase = '1/3 Texto';
    await waitFor(() => document.body, 'La página no terminó de cargar.');
    notify('Paso 1/3 · Cargando texto\nEscape cancela el autoenvío.');
    if (!await waitForComposer()) return;
    // Un menú previamente abierto puede ocultar el editor con aria-hidden.
    await closeEffortMenu(effort());

    // Primero el texto, sin ningún menú que pueda retener el foco. La estabilidad
    // del compositor completo se comprueba una sola vez, justo antes de enviar.
    await ensurePrompt(0);
    record('Texto confirmado en editor ' + editor()?.tagName +
      '; data-composer-markdown=' + Boolean(editor()?.hasAttribute('data-composer-markdown')));
    phase = '2/3 Selector';
    notify('Paso 2/3 · Texto cargado. Abriendo selector…\nEscape cancela el autoenvío.');
    await selectInstant();
    guard();
    phase = '3/3 Envío';
    notify('Paso 3/3 · Instant confirmado. Preparando envío…');
    // El cambio de esfuerzo puede reconstruir el editor. No enviar vacío.
    await ensurePrompt(0);

    const ready = await waitForReadyToSend();
    const button = ready.button;
    const stillReady = () => {
      const state = readinessState();
      return enabled(state.input) && state.text === 'coincide' && state.target && !state.open &&
        state.input === ready.input && state.trigger === ready.trigger && state.button === ready.button;
    };

    guard();
    if (!stillReady()) {
      throw new Error('El estado del editor cambió antes del envío.');
    }
    // Consumir solo ahora: conservar parámetros ajenos y evitar el reenvío
    // al recargar. No hay esperas entre esta comprobación y el único click.
    consumeQuery();
    if (!stillReady()) {
      throw new Error('La página cambió justo antes del envío. El texto se conserva.');
    }
    finished = true;
    cleanup();
    record('Único clic en Enviar; selector=' + effortLabel(effort()) +
      '; preparación=' + (Date.now() - startedAt) + ' ms');
    button.click();
    notify('Paso 3/3 · Se ha pulsado Enviar. Comprobando respuesta de la página…');
    await observeSendOutcome();
  }

  // Expuesto localmente para depuración. No se transmite ningún dato.
  window.__chatgptExtraHighDebug = { version: VERSION, diagnostic };
  if (previousRun) {
    finished = true;
    cleanup();
    const showConflict = () => notify('E00: Ya se está ejecutando otra copia del script.\n' +
      'Desactiva las versiones anteriores, deja solo la v' + VERSION + ' y recarga.', true);
    if (document.body) showConflict();
    else document.addEventListener('DOMContentLoaded', showConflict, { once: true });
    return;
  }

  main().catch(error => {
    captureStop();
    finished = true;
    cleanup();
    console.warn('[ChatGPT q → Instant]', error.message);
    notify('Detenido en ' + phase + '\n' + error.message + '\nUsa «Copiar diagnóstico».', true);
  });
})();
