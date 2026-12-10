// node test/test-canvas.js
// Loads the mod's main.js with stand-in Herdr modules and replays pointer and wheel events on it.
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
let zoom = 1, paints = 0;
let open = ["t1", "t2", "t3"];
const agents = () => open.map((a) => ({ address: a, app: "claude-code", space_name: a, status: "idle" }));
const path = new Proxy({}, { get: () => () => path });
const input = () => ({ on() {}, set_value() {}, value: () => "" });
let tabs = [];
const stubs = {
  spaces: () => [{ tabs }],
  View: class {}, div: element, PathBuilder: { stroke: () => path, fill: () => path }, v_flex: element, h_flex: element,
  Input: { new: element }, InputState: { new: input }, agents, appHome: () => "/x", readTextFile: async () => null,
  writeTextFile: async () => null, theme: () => ({ border: "#112233" }), settings: () => ({ zoom }), props: () => ({}), closeOverlay: () => {},
  localStorage, window: { paint_path: (...a) => { paints++; return element(); } },
};
const Mod = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
const cx = { notify() {}, stop_propagation() {}, spawn() {}, timer: { every() {} } };
let view = new Mod();
view.init({}, cx);
const draw = () => view.render(cx);
const canvas = () => handlers["al-canvas"];
const down = (a, e) => handlers[`al-node-${a}`].on_mouse_down(e, cx);
const move = (e) => canvas().on_window_mouse_move(e, cx);
const up = (e) => canvas().on_window_mouse_up(e, cx);
const at = (x, y, button = "left") => ({ position: { x, y }, pressed_button: button });
const place = (a) => view.positions(agents())[a];
const camera = () => view.camera(view.at);
const screen = (a) => { const v = camera(), p = place(a); return { x: p.x * v.k + v.x, y: p.y * v.k + v.y }; };
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} != ${b}`);
let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

draw();
test("al abrir, todos los agentes caben en el lienzo y se adapta al tamaño", () => {
  for (const size of [{ width: 1400, height: 800 }, { width: 500, height: 400 }]) {
    canvas().on_size_change(size, cx); draw();
    const k = camera().k;
    for (const a of open) {
      const p = screen(a);
      assert.ok(p.x - 115 * k >= 0 && p.x + 115 * k <= size.width && p.y - 36 * k >= 0 && p.y + 36 * k <= size.height, `${a} fuera`);
    }
  }
  assert.strictEqual(view.view, null);
});
canvas().on_size_change({ width: 1000, height: 700 }, cx); draw();

test("un clic con un pequeño temblor selecciona sin mover ni fijar la vista", () => {
  down("t1", at(100, 100)); move(at(102, 101)); up(at(102, 101));
  assert.strictEqual(view.sel, "t1");
  assert.strictEqual(store.positions, undefined);
  assert.strictEqual(view.view, null);
});
test("clic en el fondo suelta la selección", () => {
  canvas().on_mouse_down(at(5, 5), cx); up(at(5, 5));
  assert.strictEqual(view.sel, null);
});
test("la rueda acerca y aleja sin mover lo que está bajo el puntero", () => {
  const point = { x: 300, y: 200 };
  const under = () => { const v = camera(); return [(point.x - v.x) / v.k, (point.y - v.y) / v.k]; };
  const before = camera().k, world = under();
  canvas().on_scroll_wheel({ delta: { x: 0, y: 60 }, local_position: point }, cx);
  assert.ok(camera().k > before);
  near(under()[0], world[0], "x"); near(under()[1], world[1], "y");
  canvas().on_scroll_wheel({ delta: { x: 0, y: -60 }, local_position: point }, cx);
  near(camera().k, before, "k");
  assert.ok(JSON.parse(store.view).k);
});
test("el zoom tiene límites y los botones funcionan", () => {
  for (let i = 0; i < 40; i++) handlers["al-zoom-in"].on_click(null, cx);
  assert.strictEqual(camera().k, 2.5);
  for (let i = 0; i < 40; i++) handlers["al-zoom-out"].on_click(null, cx);
  assert.strictEqual(camera().k, 0.2);
  draw(); handlers["al-zoom-reset"].on_click(null, cx);
  near(camera().k, 1, "100%");
  canvas().on_pinch({ delta: 0.5, local_position: { x: 0, y: 0 } }, cx);
  near(camera().k, 1.5, "pellizco");
});
test("arrastrar el fondo desplaza la vista, no los agentes", () => {
  const v = camera(), p = place("t1");
  canvas().on_mouse_down(at(10, 10), cx); move(at(60, -30)); up(at(60, -30));
  near(camera().x, v.x + 50, "x"); near(camera().y, v.y - 40, "y");
  assert.deepStrictEqual(place("t1"), p);
});
test("arrastrar un agente sigue al puntero con cualquier zoom, sin bordes", () => {
  zoom = 2; view.sel = "t2"; draw();
  const before = screen("t1");
  down("t1", at(100, 100)); move(at(4100, 100)); up(at(4100, 100));
  near(screen("t1").x, before.x + 2000, "x"); near(screen("t1").y, before.y, "y");
  assert.strictEqual(view.sel, "t2");
  assert.strictEqual(view.config.links.length, 0);
  assert.deepStrictEqual(JSON.parse(store.positions).t1, place("t1"));
});
test("suelta si el botón se liberó fuera de la ventana", () => {
  down("t2", at(200, 200)); move(at(240, 220)); move({ position: { x: 300, y: 300 } });
  assert.strictEqual(view.drag, null);
});
test("Ajustar vuelve a mostrar todo, incluso un agente muy alejado", () => {
  zoom = 1; draw(); handlers["al-fit"].on_click(null, cx);
  const p = screen("t1"), k = camera().k;
  assert.ok(p.x - 115 * k >= -1e-6 && p.x + 115 * k <= 1000 + 1e-6);
});
test("recuerda posiciones, zoom y panel al reabrir; Reordenar restablece", () => {
  draw(); handlers["al-zoom-in"].on_click(null, cx); draw(); handlers["al-panel"].on_click(null, cx);
  const saved = { pos: place("t1"), cam: camera() };
  view = new Mod(); view.init({}, cx); draw();
  assert.deepStrictEqual(place("t1"), saved.pos);
  assert.deepStrictEqual(camera(), saved.cam);
  assert.strictEqual(view.hidden, true);
  view.arrange(cx);
  assert.deepStrictEqual(view.moved, {});
  assert.strictEqual(view.view, null);
});
test("sin agentes o con muchos no falla", () => {
  open = []; draw();
  for (let count = 2; count <= 40; count++) {
  open = Array.from({ length: count }, (_, i) => `t${i}`); draw();
  const pts = Object.values(view.at);
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++)
    assert.ok(Math.abs(pts[i].x - pts[j].x) >= 230 || Math.abs(pts[i].y - pts[j].y) >= 72, "se superponen");
  }
});
test("cada agente lleva el nombre puesto en Herdr, y distingue los repetidos", () => {
  tabs = [{ id: "n", named: true }, { id: "u1", named: false }, { id: "u2", named: false }];
  const agent = (address, tab, tab_name, space_name, pane_name = null) => ({ address, tab, tab_name, space_name, pane_name });
  assert.deepStrictEqual(view.labels([
    agent("t1", "u1", "1", "Mi Espacio"),
    agent("t2", "n", "api", "Backend"),
    agent("t3", "u1", "1", "Web", "portada"),
    agent("t4", "u1", "1", "Doble"), agent("t5", "u2", "2", "Doble"),
    agent("t6", "u2", "2", "Junto"), agent("t7", "u2", "2", "Junto"),
  ]), {
    t1: "Mi Espacio", t2: "api", t3: "portada", t4: "Doble · 1", t5: "Doble · 2",
    t6: "Junto · 2 · t6", t7: "Junto · 2 · t7",
  });
  assert.strictEqual(view.label({}, "t9"), "t9");
});
test("cada recuadro: nombre dentro del espacio, sesión sin repetir y espacio", () => {
  tabs = [{ id: "n", named: true }, { id: "u", named: false }];
  const agent = (address, tab, title, pane_name = null) =>
    ({ address, tab, title, pane_name, tab_name: tab === "n" ? "Interno" : "1", space_name: "Espacio", program: { name: "Claude Code" } });
  const card = (name, session) => ({ name, session, space: "Espacio" });
  assert.deepStrictEqual(view.cards([
    agent("t1", "n", "✳ api-core"), agent("t2", "u", "Random"), agent("t3", "u", "Random", "portada"),
    agent("t4", "u", "Claude Code"), agent("t5", "n", "Claude Code"), agent("t6", "n", "Interno"),
  ]), {
    t1: card("Interno", "api-core"), t2: card("Random", null), t3: card("portada", "Random"),
    t4: card("Espacio", "sesión sin nombre"), t5: card("Interno", "sesión sin nombre"), t6: card("Interno", null),
  });
});
test("el panel dibuja un agente con enlaces abiertos y cerrados, y las consultas recientes", () => {
  open = ["t1", "t2"]; view.hidden = false;
  view.config.links = [{ a: "t1", b: "t2", dir: "both" }, { a: "t1", b: "t9", dir: "ab" }];
  view.log = [{ id: "c1", from: "t1", to: "t9", ts: Date.now(), answered: false }];
  view.sel = "t1"; draw();
  view.sel = null; draw();
});
test("una consulta en curso viaja del que pregunta al consultado, y la respuesta vuelve", () => {
  const now = Date.now(), item = (over) => ({ id: "c1", from: "t1", to: "t2", ts: now - 1000, answered: false, ...over });
  const flows = (items) => { view.log = items; return view.flows(); };
  assert.deepStrictEqual(flows([item({})]), [{ from: "t1", to: "t2", reply: false }]);
  assert.deepStrictEqual(flows([item({ answered: true, answeredAt: now - 1000 })]), [{ from: "t2", to: "t1", reply: true }]);
  assert.deepStrictEqual(flows([item({ answered: true, answeredAt: now - 60000 })]), []);
  assert.deepStrictEqual(flows([item({ answered: true })]), []);
  assert.deepStrictEqual(flows([item({ ts: now - 16 * 60000 })]), []);
  assert.deepStrictEqual(flows([]), []);
});
test("el enlace con una consulta en curso se ilumina con puntos que avanzan", () => {
  open = ["t1", "t2"]; view.hidden = false; view.sel = null;
  view.config.links = [{ a: "t1", b: "t2", dir: "both" }];
  const strokes = (items) => { view.log = items; paints = 0; draw(); return paints; };
  const calm = strokes([]);
  const busy = strokes([{ id: "c1", from: "t1", to: "t2", ts: Date.now(), answered: false }]);
  assert.strictEqual(busy - calm, 4, "una línea brillante y tres puntos");
  assert.strictEqual(strokes([{ id: "c1", from: "t2", to: "t1", ts: Date.now() - 5000, answered: true, answeredAt: Date.now() - 100 }]) - calm, 4);
});
test("las conversaciones se abren con un clic, en el panel general y en el de un agente", () => {
  const items = [
    { id: "c1", from: "t1", to: "t2", ts: Date.now() - 600000, answered: true, answeredAt: Date.now() - 500000, question: "¿qué devuelve el login?", answer: "un token" },
    { id: "c2", from: "t2", to: "t1", ts: Date.now() - 4000000, answered: false },
    { id: "c3", from: "t9", to: "t8", ts: Date.now(), answered: false, question: "x".repeat(2000) },
  ];
  view.log = items; view.sel = null; view.openQuery = null; draw();
  assert.ok(handlers["al-q-c1"] && handlers["al-q-c2"] && handlers["al-q-c3"]);
  handlers["al-q-c1"].on_click(null, cx); assert.strictEqual(view.openQuery, "c1"); draw();
  handlers["al-q-c2"].on_click(null, cx); assert.strictEqual(view.openQuery, "c2"); draw();
  handlers["al-q-c2"].on_click(null, cx); assert.strictEqual(view.openQuery, null);
  view.sel = "t1"; draw();
  for (const id of ["c1", "c2", "c3"]) handlers[`al-q-${id}`].on_click(null, cx), draw();
  assert.strictEqual(view.ago(Date.now() - 30000), "ahora");
  assert.strictEqual(view.ago(Date.now() - 5 * 60000), "5 min");
  assert.strictEqual(view.ago(Date.now() - 125 * 60000), "2 h");
});
console.log(`${n} pruebas pasaron`);
