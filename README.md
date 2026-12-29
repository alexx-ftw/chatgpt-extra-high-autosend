# ChatGPT Instant Auto-send

Userscript para abrir ChatGPT con texto en la URL, seleccionar **Instant** y solicitar el envío una sola vez.

**Versión: 1.4.5.** Proyecto no oficial, no afiliado a OpenAI. El panel solo aparece ante errores, fallos o advertencias. Conserva las correcciones de URL, el ajuste de Instant, el envío único y las actualizaciones automáticas.

El nombre de instalación conserva «Extra High» para mantener las actualizaciones automáticas. Desde la versión 1.4.0 el objetivo es **Instant**. Si el nivel no está disponible, el script se detiene sin enviar.

## Instant con Astra (1.4.5)

Si Power muestra Light como mínimo de Astra, el script busca GPT-6.2 Sol en la lista de modelos. Solo selecciona una opción inequívoca y habilitada. Comprueba de nuevo Power y exige Instant antes de enviar. Si falla, puede quedar seleccionado el último modelo o nivel probado. El script nunca envía con Light.

## Sustitución del selector (1.4.4)

Si el botón desaparece tras cerrar Power, el script espera a que vuelva. Durante los tres segundos posteriores a la lectura de Instant en Power, un botón nuevo puede conservar esa confirmación si muestra Instant, mantiene el mismo atributo de esfuerzo y el mismo editor conserva la consulta. El script vuelve a comprobar la estabilidad del botón y las condiciones de envío. La sustitución no prolonga esos tres segundos. Si durante ese intervalo se sustituye también el editor y sigue mostrando la consulta original, el script puede volver a abrir Power una vez para obtener una confirmación nueva antes del único envío.

## Recuperación de arranque (1.4.2)

Si la página termina de cargar y durante 12 segundos solo queda el mismo textarea vacío del compositor sin selector ni envío, el script puede recargar una vez antes de escribir. Exige una navegación inicial, URL intacta, pestaña visible y conexión activa. Se inhibe ante interacción manual, actividad de conversación, borradores o controles de acceso visibles. En una recarga o al volver por el historial no vuelve a intentarlo. Cada carga conserva su propio límite de espera de 90 segundos.

## Instalación

1. Con tu gestor de userscripts instalado, abre [Instalar el userscript](https://raw.githubusercontent.com/alexx-ftw/chatgpt-extra-high-autosend/main/chatgpt-extra-high.user.js) y confirma la instalación.
2. Si vienes de la versión 1.3.1 o anterior, **elimina la copia anterior e instala esta una sola vez**. Ha cambiado el namespace; no dejes dos copias activas.
3. Recarga ChatGPT y usa una de las direcciones indicadas abajo.

También puedes copiar el archivo [chatgpt-extra-high.user.js](./chatgpt-extra-high.user.js) o la [copia TXT](./chatgpt-extra-high.txt) en el editor del gestor. Conserva la cabecera completa.

## Actualizaciones automáticas

La cabecera declara una URL pública de metadatos y otra de descarga:

- `@updateURL`: [chatgpt-extra-high.meta.js](https://raw.githubusercontent.com/alexx-ftw/chatgpt-extra-high-autosend/main/chatgpt-extra-high.meta.js)
- `@downloadURL`: [chatgpt-extra-high.user.js](https://raw.githubusercontent.com/alexx-ftw/chatgpt-extra-high-autosend/main/chatgpt-extra-high.user.js)

El gestor comprueba `@version` y descarga una versión posterior cuando corresponde. Mantén activada su opción de comprobar actualizaciones. El intervalo y las confirmaciones dependen del gestor y de tu configuración; publicar un cambio no implica instalarlo de inmediato.

No necesita iniciar sesión en GitHub ni incluir tokens. Las consultas de actualización las realiza el gestor, no el código de la página. El script no descarga ni ejecuta código remoto mediante `eval` o `@require`.

La versión 1.3.1 no incluía las URLs: necesita esa instalación manual inicial. Después, las versiones con el mismo nombre y namespace pueden usar el actualizador del gestor.

Referencia: [documentación de @updateURL y @downloadURL](https://www.tampermonkey.net/documentation.php?q=update_url).

## Uso

Para configurar una búsqueda personalizada del navegador:

```text
https://chatgpt.com/?q=%s
https://chatgpt.com/?prompt=%s
```

El navegador debe sustituir `%s` por la consulta codificada en la URL. Ejemplo:

```text
https://chatgpt.com/?q=Explica%20la%20diferencia%20entre%20QNH%20y%20QFE
```

Si ambos parámetros contienen texto válido, `q` tiene prioridad. Una consulta vacía o el marcador literal `%s` no inicia la automatización. Solo se activa en la ruta `/`, no en conversaciones `/c/...` ya abiertas.

## Compatibilidad de interfaces

La versión 1.3.11 admite tanto la interfaz nueva como la clásica. Mantiene los selectores explícitos de la interfaz nueva y los respaldos existentes con la misma prioridad. Solo si no encuentra ninguno, busca en el mismo `form[data-type="unified-composer"]` un único botón de menú situado en `data-composer-transition-slot="trailing"` cuya etiqueta visible sea exactamente un nivel de razonamiento.

Este respaldo reconoce el botón clásico aunque no tenga `aria-label` ni `data-selected-reasoning-effort`. No interpreta una lista de opciones como una selección, no elige entre varios candidatos y no busca en otros formularios ni en el menú de adjuntos. Detectar Medium, High, Max o Pro no confirma Instant: la validación final sigue siendo la misma.

No fuerza una interfaz u otra, no modifica el script Always Classic y no cambia la inserción de texto, la selección del nivel, la ventana final de envío, la cancelación manual ni la observación de respuestas largas. Las pruebas incluyen ambas variantes; la validación de navegador utiliza controles y menús de prueba aislados, no una sesión autenticada real.

## Funcionamiento

Espera al editor, comprueba o introduce el texto, selecciona Instant, verifica el estado y pulsa Enviar una sola vez. Reconoce `data-composer-markdown` y conserva compatibilidad con `prompt-textarea`.

La comprobación de la URL permite retirar o vaciar `q`/`prompt`, o pasar el mismo texto de un alias al otro. Sigue cancelando ante una consulta distinta, un cambio de conversación o una edición manual. La comparación solo normaliza saltos CRLF y espacios exteriores; no decodifica el texto dos veces.

Admite una opción de menú o el deslizador Power. Intenta eventos de teclado y dispone de un respaldo mediante el controlador React del deslizador. No asume que la primera posición sea siempre Instant: rechaza una etiqueta Pro como confirmación del objetivo.

## Rendimiento

Preparación acelerada mediante eventos y una comprobación final conjunta de 80 ms, sin encadenar pausas redundantes. Si cambia el editor, el selector o el botón, esa ventana vuelve a empezar. El control interno del deslizador se prueba primero; se conservan las rutas de respaldo. Consulta la [comparación reproducible y sus límites](./PERFORMANCE.md). Para ejecutar el benchmark: `node scripts/benchmark.cjs`.

## Protección y privacidad

- Abrir una URL `/?q=...` o `/?prompt=...` con el script activo puede enviar ese texto desde tu cuenta. No abras consultas de fuentes no fiables.
- Escape o editar manualmente el compositor cancela el autoenvío. No debe reemplazar un borrador distinto ni enviar cuando detecta conversación o actividad en curso.
- Si no confirma el texto y Instant, se detiene. Retira los parámetros justo antes del único clic; no reintenta el envío sin confirmación.
- No realiza peticiones de red propias ni necesita una API key. Envía mediante la interfaz de ChatGPT.
- El diagnóstico de controles, estados y pasos es local. No recopila deliberadamente el prompt, cookies ni tokens. Revísalo antes de compartirlo.

El texto forma parte de la URL y puede quedar en el historial u otros registros del navegador o del servicio. No uses este mecanismo para datos sensibles.

## Confirmación y errores de envío

La versión 1.3.10 separa **actividad de la interfaz**, **respuesta visible** y **error explícito**. Una burbuja del usuario, un control Stop visible o el paso a una conversación con el editor vacío son señales de inicio, no prueba de recepción o persistencia en el servidor.

Después del único clic, el script observa sin mostrar panel mientras haya señales de actividad. **No exige una respuesta en 30 segundos**: ese plazo solo muestra E31 si no se ha observado ninguna señal de inicio. La preparación y el clic no se retrasan por este seguimiento.

Una respuesta visible finaliza el seguimiento en silencio. Un error visible, como `Failed to fetch`, muestra E32 incluso cuando aparece después de los 30 segundos iniciales. El seguimiento se limita a 10 minutos: si hubo actividad pero no se reconoce una respuesta, termina silenciosamente y registra **sin confirmar**, sin inventar un éxito ni un fallo. Ese límite tampoco detiene ChatGPT. No supervisa toda la respuesta después de reconocer su primer contenido.

El respaldo de comprobación posterior al clic es de un segundo; los cambios DOM pueden despertar antes la espera. Los observadores y listeners se liberan al finalizar. Una navegación hacia otra conversación o una acción manual interrumpe el seguimiento. No modifica `fetch`, no intercepta peticiones, no recarga ni pulsa Retry automáticamente.

El diagnóstico añade las señales observadas (generación, mensaje visible, editor y categoría de ruta), sin incluir el prompt ni el identificador del chat. Esta comprobación no determina por sí sola la causa de un fallo de red ni garantiza reconocer todas las variantes de la interfaz.

## Arranque y detección del editor

La versión 1.3.12 conserva la prioridad de `data-composer-markdown` y `#prompt-textarea`. Solo cuando no encuentra un editor principal visible busca un único editor alternativo dentro de un formulario de compositor identificado. Reconoce el textarea con `name="prompt-textarea"`, el textarea con `data-mobile-composer-prompt` y determinados editores ProseMirror o textbox del compositor. No busca cualquier textarea de la página ni utiliza campos ocultos, de solo lectura, diálogos, buscadores o un conjunto ambiguo. La compatibilidad de un editor alternativo no implica que todos los selectores de modelo de esa interfaz estén soportados: sigue siendo obligatorio confirmar Instant.

Un editor principal que aparece después conserva su prioridad. La espera de arranque sigue limitada a 90 segundos; no se añaden recargas ni reintentos automáticos después del límite, ni se extiende el tiempo hasta el clic en una interfaz ya preparada.

Si no aparece un editor utilizable, E11 no atribuye el problema automáticamente al inicio de sesión. El diagnóstico añade estado del documento, visibilidad de pestaña, indicador de conexión del navegador, cantidades de compositores, campos principales, campos alternativos, editables visibles, marcos y controles de acceso visibles. El indicador online no demuestra conectividad con el servicio y un control de acceso visible no prueba el estado de autenticación. No inspecciona documentos internos de marcos.

Se conservan por separado el estado al detenerse y el estado actual al copiar el informe. Son categorías y cantidades, sin HTML, títulos, contenido de formularios, URLs de marcos ni identificadores de cuenta. El panel de diagnóstico se excluye del recuento de editables.

El registro que motivó esta revisión no demuestra por qué faltaban los controles: el HTML aportado contiene un `#prompt-textarea` ya reconocido por la versión anterior. Esta revisión corrige casos de detección de respaldo reproducidos y mejora el diagnóstico, pero no constituye una reparación verificada de aquella sesión.

## Confirmación del nivel tras cerrar Power

Desde la versión 1.3.13, la confirmación posterior al cierre del menú no vence por separado a los 8 segundos. Utiliza el tiempo que quede del límite global de 90 segundos iniciado al cargar el script. No se añade una espera fija ni se reinicia ese límite.

El botón se vuelve a localizar en cada comprobación: debe estar habilitado, confirmar Instant y tener el menú cerrado. Si se sustituye durante el renderizado, la estabilidad se comprueba de nuevo sobre el nodo actual. La lectura previa de Instant en el deslizador no sustituye a esta validación ni a la comprobación conjunta inmediatamente anterior al único clic en Enviar.

La desaparición o un estado intermedio del selector no provoca reaperturas ni clics adicionales. Escape, una consulta distinta, navegación o un borrador diferente cancelan la espera. Una ejecución que ya se haya detenido no se reactiva porque el selector reaparezca después. El diagnóstico conserva **Confirmación del selector** con el último estado categórico observado.

## Respaldo estructural de editores (1.3.14)

Los selectores de las interfaces clásica y nueva mantienen su prioridad. Solo cuando no reconocen ningún editor, el script busca un respaldo estructural. Admite, por ejemplo, un campo `name="prompt-textarea"` o `aria-label="Chat with ChatGPT"` en un formulario sin las marcas habituales, y campos dentro de contenedores conocidos del compositor que no sean un elemento `form`.

Este respaldo exige identidad de chat, un contenedor local, un único campo visible y un único botón Enviar identificado dentro de ese contenedor. No utiliza un editable por ser el único de la página. Descarta diálogos, buscadores, contenido de mensajes, campos de solo lectura, controles ocultos y casos ambiguos. La comprobación de Instant y el único clic siguen siendo obligatorios; la única recarga posible ocurre durante el arranque descrito arriba.

El diagnóstico de arranque añade `estructura editable`: tipo de elemento, rol categórico, modo de edición, tipo de contenedor y motivo de rechazo. No incluye el texto del campo, sus atributos libres, IDs, clases, HTML ni la dirección completa. El estado al detenerse conserva ese resumen, separado de la lectura actual. El resumen está limitado a tres elementos y el recuento adicional.

La coincidencia `editables visibles=1` con `compositores=0` no permite identificar por sí sola la estructura de una pestaña. Se ha probado el respaldo con páginas sintéticas, no con una reproducción autenticada de ese fallo. Si la interfaz carece de las marcas y controles necesarios, el script sigue deteniéndose sin escribir en un campo arbitrario.

## Diagnóstico

La versión 1.3.8 registra el estado de preparación (texto, nivel, menú y botón Enviar) cuando cambia, y conserva una captura categórica al detenerse. Así se distingue ese momento del estado de la página cuando se copia el informe después. No guarda la consulta ni la dirección completa.

Antes del primer envío, puede recuperar Instant como máximo dos veces si el nivel se restablece, o volver a cargar una vez el texto si el editor se vacía. Una edición distinta, navegación, cancelación manual o actividad de conversación impide esta recuperación. No hay reintentos después del clic de envío.

El selector descarta las etiquetas ocultas de medición y no equipara el nivel Max a Instant. Enviar se localiza en el mismo compositor mediante marcas semánticas o una etiqueta de envío, también cuando el botón es `type="button"`. Un control ambiguo no se pulsa.

El panel no se crea durante la carga del texto, la selección de Instant, la espera de confirmación ni el envío correcto. Solo aparece ante errores, fallos o advertencias, como otra copia activa o un envío sin confirmar, con el botón para copiar el diagnóstico. El progreso se conserva en el registro local y sigue disponible desde la consola sin mostrar ninguna interfaz.

El diagnóstico añade `URL actual` con estados como `vacío`, `ausente`, `mismo texto` o `texto distinto`, sin copiar la consulta ni la dirección completa.

El registro conserva los pasos Texto, Selector y Envío. Ante un bloqueo, pulsa **Copiar diagnóstico** y adjunta el resultado a una incidencia, indicando la versión. Desde la consola:

```js
window.__chatgptExtraHighDebug.diagnostic()
```

## Mantenimiento y verificación

El archivo fuente es `chatgpt-extra-high.user.js`. Para publicar una actualización, incrementa `@version` y `VERSION`, genera las dos distribuciones y ejecuta las comprobaciones antes de subir los archivos a `main`:

```sh
node scripts/sync-distribution.cjs
node --check chatgpt-extra-high.user.js
node --check scripts/sync-distribution.cjs
node scripts/sync-distribution.cjs --check
node --test
```

Las pruebas comprueban metadatos de actualización, identidad, permisos, distribución, transiciones de URL y privacidad del diagnóstico. También ejecutan el flujo de envío sobre un compositor simulado y verifican las protecciones de texto, esfuerzo y envío único, además de las esperas, rutas de respaldo y liberación de recursos. Ejecutan la función real de notificación sobre un DOM simulado y comprueban que el proceso normal no crea el panel ni momentáneamente, que las alertas siguen visibles y que el botón de diagnóstico funciona. No son pruebas de integración con una sesión real. El funcionamiento depende del HTML, de los controles de la cuenta y de detalles internos de React. No se incluyen capturas privadas ni conversaciones.

## Licencia

MIT. Consulta [LICENSE](./LICENSE).
