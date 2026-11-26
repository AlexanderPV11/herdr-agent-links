// node test/test-drag.js
// Loads the mod's main.js with stand-in Herdr modules and replays pointer events on it.
const fs = require("fs"), path_ = require("path"), assert = require("assert");
const src = fs.readFileSync(path_.join(__dirname, "..", "mods", "agent-links", "main.js"), "utf8").replace(/^import .*$/gm, "").replace("export default class", "return class");
const handlers = {};
function element() {
  const own = {};
  const el = new Proxy(own, {
    get: (_t, k) => (...a) => {
      if (k === "id") own.id = a[0];
      if (k === "when") { if (a[0]) a[1](el); return el; }
      if (String(k).startsWith("on_")) (handlers[own.id] ??= {})[k] = a[a.length - 1];
      return el;
    },
  });
  return el;
}
const store = {};
const localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
let zoom = 1;
const agents = () => ["t1", "t2", "t3"].map((a) => ({ address: a, app: "claude-code", space_name: a, status: "idle" }));
const path = new Proxy({}, { get: () => () => path });
const input = () => ({ on() {}, set_value() {}, value: () => "" });
const stubs = {
  View: class {}, div: element, PathBuilder: { stroke: () => path, fill: () => path }, v_flex: element, h_flex: element,
  Input: { new: element }, InputState: { new: input }, agents, appHome: () => "/x", readTextFile: async () => null,
  writeTextFile: async () => null, theme: () => ({}), settings: () => ({ zoom }), props: () => ({}), closeOverlay: () => {},
  localStorage, window: { paint_path: element },
};
const Mod = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
const cx = { notify() {}, stop_propagation() {}, spawn() {}, timer: { every() {} } };
const view = new Mod();
view.init({}, cx);
const draw = () => view.render(cx);
const down = (a, e) => handlers[`al-node-${a}`].on_mouse_down(e, cx);
const move = (e) => handlers["al-canvas"].on_window_mouse_move(e, cx);
const up = (e) => handlers["al-canvas"].on_window_mouse_up(e, cx);
const at = (x, y, button = "left") => ({ position: { x, y }, pressed_button: button });
const place = (a) => view.positions(agents())[a];

draw();
const start = place("t1");
down("t1", at(100, 100)); move(at(102, 101)); up(at(102, 101));
assert.strictEqual(view.sel, "t1");
assert.strictEqual(store.positions, undefined);
console.log("ok - un clic con un pequeño temblor selecciona sin mover");

view.sel = null; draw();
down("t1", at(100, 100)); move(at(160, 190)); up(at(160, 190));
assert.deepStrictEqual(place("t1"), { x: start.x + 60, y: start.y + 90 });
assert.strictEqual(view.sel, null);
assert.deepStrictEqual(JSON.parse(store.positions).t1, place("t1"));
console.log("ok - arrastrar mueve y guarda, sin seleccionar");

view.sel = "t2"; draw();
down("t1", at(100, 100)); move(at(130, 100)); up(at(130, 100));
assert.strictEqual(view.sel, "t2");
assert.strictEqual(view.config.links.length, 0);
console.log("ok - arrastrar con otro agente seleccionado no crea un enlace");

view.sel = null; draw();
down("t1", at(0, 0)); move(at(-5000, 5000)); up(at(-5000, 5000));
assert.deepStrictEqual(place("t1"), { x: 92, y: 508 });
console.log("ok - no se sale del diagrama");

zoom = 2; draw();
const p = place("t2");
down("t2", at(200, 200)); move(at(240, 220)); move({ position: { x: 300, y: 300 } });
assert.deepStrictEqual(place("t2"), { x: p.x + 20, y: p.y + 10 });
assert.strictEqual(view.drag, null);
console.log("ok - respeta el zoom y suelta si el botón se liberó fuera");

const again = new Mod();
again.init({}, cx);
assert.deepStrictEqual(again.positions(agents()).t1, { x: 92, y: 508 });
again.arrange(cx);
assert.deepStrictEqual(again.positions(agents()).t1, start);
console.log("ok - recuerda las posiciones al reabrir y Reordenar las restablece");
