# herdr-agent-links

Mod para [Herdr](https://herdr.dev) que **enlaza agentes de Claude Code de forma gráfica** para que se consulten entre ellos, sin tener que explicarles cada vez cómo comunicarse.

```
┌ Enlaces entre agentes ───────────────────────────────┐
│   [web]  ◄──────────►  [api]                         │
│     │                    │                           │
│     └──────► [auth] ◄────┘                           │
└──────────────────────────────────────────────────────┘
```

## Qué hace

- Muestra tus agentes abiertos en un diagrama. Clic en uno y luego en otro: quedan enlazados.
- El diagrama es un **lienzo sin bordes, como en draw.io**: zoom con la rueda, fondo que se arrastra y ventana que ocupa casi toda la app.
- **Arrastra los agentes** para ordenarlos; las posiciones se recuerdan y **Reordenar** las restablece.
- Cada enlace puede ir en ambos sentidos o en uno solo (la flecha apunta al consultado).
- Cada recuadro muestra, en grande, el nombre que el agente tiene dentro de su espacio; debajo, su sesión de Claude y el nombre del espacio en Herdr.
- A cada agente le pones un **nombre corto** (para consultarse) y **de qué se encarga**.
- Cada agente se entera solo de sus enlaces mediante un hook de Claude Code.
- Consultas con tope por hora, una sola respuesta por consulta y botón de pausa.
- **Historial de conversaciones**: qué preguntó cada uno y qué le respondieron, durante 24 horas.
- **Flechas animadas** mientras hay una consulta en curso.

## Piezas

| Archivo | Qué es |
|---|---|
| `mods/agent-links/main.js` | La ventana con el diagrama |
| `mods/agent-links/link.cjs` | El hook y los comandos `consultar`, `responder` y `ver` |
| `test/test-links.js` | Pruebas del script, sin enviar nada: `node test/test-links.js` |
| `test/test-canvas.js` | Pruebas del zoom, el desplazamiento y el arrastre con eventos simulados: `node test/test-canvas.js` |
| `extras/links.svg` | Icono para un botón opcional |

## Requisitos

- Herdr app, con `hc` disponible en las terminales.
- Claude Code y Node.js en el PATH.
- Hecho y probado en Windows 11.

## Instalación

### 1. Copia el mod

Copia la **carpeta completa** `mods/agent-links/` dentro de `~/.config/herdr-app/mods/`. Cópiala de una vez: si Herdr ve el mod sin `mod.json`, lo añade como panel a tu layout.

```sh
herdr-app check ~/.config/herdr-app/mods/agent-links
```

### 2. Registra el hook

En `~/.claude/settings.json`, añade estas entradas dentro de `hooks`, **sin borrar las que ya tengas**. Cambia la ruta por la tuya, completa y con `/`:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "timeout": 10, "command": "node \"C:/Users/TU-USUARIO/.config/herdr-app/mods/agent-links/link.cjs\" hook" }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "timeout": 10, "command": "node \"C:/Users/TU-USUARIO/.config/herdr-app/mods/agent-links/link.cjs\" hook" }] }
    ]
  }
}
```

Si un agente que ya estaba abierto no se entera de sus enlaces, ciérralo y reanúdalo.

### 3. Añade un atajo

En `~/.config/herdr-app/keys.json`, dentro de `global`:

```json
"alt-a": "mod.open:agent-links"
```

### Botón (opcional)

Para abrirlo con un clic desde un clon tuyo del mod `agents` (por ejemplo `my-agents`), copia `extras/links.svg` a la carpeta del clon y añade este elemento en la cabecera del panel (importa `svg` y `run`):

```js
div()
  .id("ag-links")
  .cursor_pointer()
  .on_click(() => run("mod.open", { name: "agent-links" }))
  .tooltip("Enlaces entre agentes (Alt+A)")
  .child(svg("mods/my-agents/links.svg").size(14))
```

## Uso

1. Abre la ventana con `Alt+A`.
2. Selecciona un agente, escribe su nombre corto y función, y pulsa **Guardar**.
3. Haz clic en otro agente para enlazarlos. Arrastrar solo los mueve.
4. Habla con tus agentes como siempre, por ejemplo: *"consulta a auth qué devuelve el login"*.

El aviso de enlaces le llega a cada agente al iniciar o reanudar su sesión, tras `/clear` o una compactación, y en tu siguiente mensaje si algo cambió.

## El lienzo

| Para | Haz esto |
|---|---|
| Acercar o alejar (20 % a 250 %) | Rueda del ratón o pellizco, centrado en el puntero; también los botones **−** y **+** |
| Volver al 100 % | Clic en el porcentaje |
| Moverte | Arrastra el fondo |
| Ver todos los agentes | **Ajustar** |
| Volver a la posición inicial | **Reordenar** (aparece cuando has movido algún agente) |
| Dar más espacio al diagrama | **Ocultar panel** |
| Soltar la selección | Clic en el fondo |

Mientras no hagas zoom ni muevas la vista, el diagrama se ajusta solo al tamaño de la ventana. Posiciones, zoom y panel oculto se recuerdan. El tamaño de la ventana está en `mods/agent-links/mod.json`, como fracción de la app (`0.95` × `0.92`).

## Ver qué se dicen

En el panel lateral, **Conversaciones** lista las últimas 20 consultas. Un clic en una muestra la pregunta y la respuesta. Con un agente seleccionado, solo salen las suyas.

Mientras una consulta espera respuesta, la línea entre los dos agentes se ilumina con puntos que van del que preguntó al consultado. Cuando llega la respuesta, se ilumina unos segundos en el sentido contrario. Pasados 15 minutos sin respuesta, deja de mostrarse como en curso.

## Consumo y límites

- Cada consulta despierta al otro agente y **gasta tokens de los dos**.
- El tope (5 por hora entre cada par, ajustable) y la pausa solo controlan estos comandos: no impiden que un agente use `hc send` directamente.
- Los roles y la dirección de los enlaces no son permisos de seguridad.
- Solo agentes de Claude Code de este equipo; no los de máquinas remotas.
- No se envía nada a un agente que esté esperando un permiso tuyo, ni a una terminal sin Claude Code en primer plano.

## Seguridad

Una consulta llega al otro agente como texto escrito en su terminal. El mensaje indica que viene de otro agente y que no debe ejecutar acciones por él, pero es una indicación, no una garantía; tenlo en cuenta si trabajas en modo automático. Enlaza solo agentes que puedan compartir información.

## Datos

En `~/.config/herdr-app/data/`:

- `agent-links.json`: nombres, funciones y enlaces.
- `agent-links-log.json`: quién consultó a quién, cuándo, y **el texto de cada pregunta y respuesta**, para mostrar el historial. Cada consulta se borra pasadas 24 horas, al registrarse la siguiente. Puede contener información de tus proyectos: no compartas este archivo.
- `agent-links-seen/`: qué aviso recibió ya cada agente.

La función de cada agente queda ligada a su terminal.

## Desinstalar

Quita las dos entradas del hook en `~/.claude/settings.json`, el atajo de `keys.json` y la carpeta del mod.
