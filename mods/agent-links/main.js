// Agent links: a diagram of the open Claude Code agents where you connect the ones that
// may consult each other. It writes data/agent-links.json; link.cjs, run by each agent
// (as a Claude Code hook and as a command), reads it.
import { View, div, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { agents, appHome, readTextFile, writeTextFile, theme, settings, props, closeOverlay } from "herdr";

const W = 660, H = 540, NW = 176, NH = 56, HOUR = 3600e3;
// Where nodes were dragged to, { <terminal>: { x, y } }, each a node's center. DRAG_MIN:
// the pointer travel that turns a click into a drag.
const POSITIONS = "positions", DRAG_MIN = 4;
const inside = (x, y) => ({
  x: Math.max(NW / 2 + 4, Math.min(W - NW / 2 - 4, x)),
  y: Math.max(NH / 2 + 4, Math.min(H - NH / 2 - 4, y)),
});
const STATUS = { working: "trabajando", blocked: "te espera", done: "terminado", idle: "libre" };

const configFile = () => `${appHome()}/data/agent-links.json`;
const logFile = () => `${appHome()}/data/agent-links-log.json`;
const empty = () => ({ paused: false, limit: 5, agents: {}, links: [] });
const slug = (text) => String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

// Remote agents can't run the script, which lives on this computer.
const local = () => agents().filter((a) => a.app === "claude-code" && !a.address.includes("/"));

export default class AgentLinks extends View {
  init(_props, cx) {
    this.config = empty(); this.raw = null; this.log = []; this.sel = null; this.note = ""; this.ready = false;
    this.saving = false; this.drag = null;
    try { this.moved = JSON.parse(localStorage.getItem(POSITIONS)) ?? {}; } catch { this.moved = {}; }
    this.nameInput = InputState.new({ placeholder: "nombre corto, p. ej. backend" });
    this.roleInput = InputState.new({ placeholder: "p. ej. la API de autenticación" });
    this.nameInput.on("submit", (_e, cx) => this.saveDetails(cx));
    this.roleInput.on("submit", (_e, cx) => this.saveDetails(cx));
    this.load(cx);
    cx.timer.every(3000, (cx) => this.load(cx));
  }

  load(cx) {
    cx.spawn(async (cx) => {
      if (this.saving) return;
      try {
        const raw = await readTextFile(configFile());
        const log = await readTextFile(logFile());
        if (this.saving) return;
        this.raw = raw;
        this.config = { ...empty(), ...(raw ? JSON.parse(raw) : {}) };
        this.log = log ? JSON.parse(log).items ?? [] : [];
        this.ready = true;
      } catch (e) { this.note = `No pude leer los enlaces: ${String(e?.message ?? e)}`; }
      cx.notify();
    });
  }

  // `change` edits a copy of the config, which replaces the file only if nothing else wrote it.
  save(change, cx) {
    if (!this.ready || this.saving) return;
    const next = JSON.parse(JSON.stringify(this.config));
    change(next);
    const text = JSON.stringify(next, null, 2);
    this.saving = true; this.config = next; this.note = "";
    cx.spawn(async (cx) => {
      try { await writeTextFile(configFile(), text, this.raw); this.raw = text; }
      catch (e) { this.note = `No se guardó: ${String(e?.message ?? e)}`; }
      this.saving = false;
      this.load(cx);
      cx.notify();
    });
    cx.notify();
  }

  // Every open agent's name: the saved one, or one made from its space.
  names(list, config = this.config) {
    const out = {}, used = new Set(Object.values(config.agents).map((a) => a.name));
    for (const a of list) {
      const saved = config.agents[a.address]?.name;
      if (saved) { out[a.address] = saved; continue; }
      const base = slug(a.space_name) || a.address;
      let name = base;
      for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
      used.add(name); out[a.address] = name;
    }
    return out;
  }

  remember(config, address, names) {
    config.agents[address] = { role: "", ...config.agents[address], name: config.agents[address]?.name ?? names[address] ?? address };
  }

  linkOf(x, y) {
    return this.config.links.find((l) => (l.a === x && l.b === y) || (l.a === y && l.b === x));
  }

  select(address, cx) {
    this.sel = address; this.note = "";
    if (address) {
      this.nameInput.set_value(this.names(local())[address] ?? address);
      this.roleInput.set_value(this.config.agents[address]?.role ?? "");
    }
    cx.notify();
  }

  press(address, origin, e, cx) {
    cx.stop_propagation();
    this.drag = { address, origin, start: { x: e.position.x, y: e.position.y }, moving: false };
  }

  dragTo(e, cx) {
    const d = this.drag;
    if (!d) return;
    // Released where no release was reported (outside the window): drop it here.
    if (e.pressed_button !== "left") return this.release(cx);
    const z = settings().zoom ?? 1, dx = (e.position.x - d.start.x) / z, dy = (e.position.y - d.start.y) / z;
    if (!d.moving && Math.hypot(dx, dy) < DRAG_MIN) return;
    d.moving = true;
    this.moved[d.address] = inside(d.origin.x + dx, d.origin.y + dy);
    cx.notify();
  }

  // The end of a press on a node: a drag keeps the new place, anything else was a click.
  release(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.moving) return this.pick(d.address, cx);
    this.store();
    cx.notify();
  }

  store() {
    try { localStorage.setItem(POSITIONS, JSON.stringify(this.moved)); } catch {}
  }

  arrange(cx) {
    this.moved = {}; this.drag = null;
    this.store();
    cx.notify();
  }

  // First click picks an agent, a click on another one links them.
  pick(address, cx) {
    if (!this.sel) return this.select(address, cx);
    if (this.sel === address) return this.select(null, cx);
    if (this.linkOf(this.sel, address)) return this.select(address, cx);
    const from = this.sel, names = this.names(local());
    this.save((c) => {
      this.remember(c, from, names); this.remember(c, address, names);
      c.links.push({ a: from, b: address, dir: "both" });
    }, cx);
  }

  saveDetails(cx) {
    const address = this.sel;
    if (!address) return;
    const name = slug(this.nameInput.value()), role = this.roleInput.value().trim().slice(0, 300);
    if (!name) { this.note = "Escribe un nombre."; cx.notify(); return; }
    const taken = Object.entries(this.config.agents).some(([t, a]) => t !== address && a.name === name);
    if (taken || /^t[0-9a-z]{1,3}$/.test(name)) { this.note = `El nombre "${name}" no está disponible.`; cx.notify(); return; }
    this.nameInput.set_value(name);
    this.save((c) => { c.agents[address] = { name, role }; }, cx);
    this.note = "Guardado.";
  }

  button(t, id, label, action, active) {
    return h_flex().id(id).h(26).px(10).flex_none().items_center().justify_center().rounded(6).border_1()
      .border_color(active ? t.accent : t.border).when(Boolean(active), (el) => el.bg(t.selected))
      .text_size(11.5).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => action(cx)).child(label);
  }

  positions(list) {
    const out = {}, n = list.length;
    list.forEach((a, i) => {
      const angle = (n === 2 ? Math.PI : -Math.PI / 2) + (i * 2 * Math.PI) / n;
      const own = this.moved[a.address];
      out[a.address] = own ? inside(own.x, own.y)
        : n === 1 ? { x: W / 2, y: H / 2 } : { x: W / 2 + 230 * Math.cos(angle), y: H / 2 + 215 * Math.sin(angle) };
    });
    return out;
  }

  // The lines between nodes; an arrowhead points at the agent that can be consulted.
  edges(t, at) {
    const z = settings().zoom ?? 1, out = [];
    for (const link of this.config.links) {
      const a = at[link.a], b = at[link.b];
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1, ux = dx / length, uy = dy / length;
      // Where the line leaves a node's box.
      const edge = Math.min((NW / 2 + 5) / Math.abs(ux || 1e-6), (NH / 2 + 5) / Math.abs(uy || 1e-6), length / 2.4);
      const from = { x: a.x + ux * edge, y: a.y + uy * edge }, to = { x: b.x - ux * edge, y: b.y - uy * edge };
      const mine = this.sel === link.a || this.sel === link.b;
      const color = this.config.paused ? t.dim : mine ? t.accent : t.muted;
      let line = PathBuilder.stroke((mine ? 2.5 : 1.5) * z);
      if (this.config.paused) line = line.dash_array([6 * z, 5 * z]);
      const paint = (path) => window.paint_path(path, color).absolute().top(0).left(0).size_full();
      out.push(paint(line.move_to(from.x * z, from.y * z).line_to(to.x * z, to.y * z).build()));
      const head = (p, sx, sy) => {
        const bx = p.x - sx * 11, by = p.y - sy * 11;
        out.push(paint(PathBuilder.fill().add_polygon([
          [p.x * z, p.y * z], [(bx - sy * 6) * z, (by + sx * 6) * z], [(bx + sy * 6) * z, (by - sx * 6) * z],
        ], true).build()));
      };
      if (link.dir !== "ba") head(to, ux, uy);
      if (link.dir !== "ab") head(from, -ux, -uy);
    }
    return out;
  }

  diagram(t, list, names) {
    const at = this.positions(list);
    const hint = !list.length ? "No hay agentes de Claude Code abiertos"
      : list.length === 1 ? "Abre otro agente para poder enlazarlos"
      : !this.sel ? "Haz clic en un agente para empezar"
      : `Clic en otro agente para enlazarlo con ${names[this.sel]} · clic de nuevo para soltar`;
    // The dragged node is drawn last, over the others.
    const front = (a) => Number(this.drag?.address === a.address);
    return div().id("al-canvas").relative().flex_none().w(W).h(H).rounded(8).border_1().border_color(t.border).bg(t.background).overflow_hidden()
      .on_window_mouse_move((e, cx) => this.dragTo(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.release(cx))
      .children(this.edges(t, at))
      .children([...list].sort((a, b) => front(a) - front(b)).map((a) => {
        const p = at[a.address], chosen = this.sel === a.address;
        const linked = this.sel && !chosen && this.linkOf(this.sel, a.address);
        return v_flex().id(`al-node-${a.address}`).absolute().left(Math.round(p.x - NW / 2)).top(Math.round(p.y - NH / 2)).w(NW).h(NH)
          .px(10).justify_center().gap(3).rounded(9).bg(t.popover).border_1()
          .border_color(chosen || linked ? t.accent : t.border).when(chosen, (el) => el.border_2().bg(t.selected))
          .cursor_pointer().hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (e, cx) => this.press(a.address, p, e, cx))
          .child(h_flex().gap(7).items_center()
            .child(div().size(8).flex_none().rounded(4).bg(t[a.status] ?? t.dim))
            .child(div().flex_1().min_w(0).truncate().font_semibold().child(names[a.address])))
          .child(div().truncate().text_size(10.5).text_color(t.dim).child(`${a.space_name} · ${STATUS[a.status] ?? a.status}`));
      }))
      .child(div().absolute().left(10).top(8).text_size(11).text_color(t.dim).child(hint))
      .child(div().absolute().left(10).top(H - 28).text_size(11).text_color(t.dim).child("Arrastra los agentes para ordenarlos"))
      .when(list.some((a) => this.moved[a.address]), (el) => el.child(div().absolute().left(W - 106).top(H - 38)
        .child(this.button(t, "al-arrange", "Reordenar", (cx) => this.arrange(cx)))));
  }

  used(x, y) {
    return this.log.filter((i) => Date.now() - i.ts < HOUR && ((i.from === x && i.to === y) || (i.from === y && i.to === x))).length;
  }

  linkRow(t, link, me, names) {
    const other = link.a === me ? link.b : link.a, name = names[other] ?? this.config.agents[other]?.name ?? other;
    const iAsk = link.dir === "both" || (link.a === me ? link.dir === "ab" : link.dir === "ba");
    const label = link.dir === "both" ? "⇄ se consultan" : iAsk ? "→ yo le consulto" : "← me consulta";
    // both → only this one asks → only the other asks → both.
    const mineOnly = link.a === me ? "ab" : "ba", theirsOnly = link.a === me ? "ba" : "ab";
    const next = link.dir === "both" ? mineOnly : link.dir === mineOnly ? theirsOnly : "both";
    return v_flex().flex_none().gap(5).p(8).rounded(7).border_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(name))
        .child(div().flex_none().text_size(10.5).text_color(t.dim)
          .child(names[other] ? `${this.used(me, other)}/${this.config.limit} esta hora` : "cerrado")))
      .child(h_flex().gap(6)
        .child(this.button(t, `al-dir-${other}`, label, (cx) => this.save((c) => {
          c.links.find((l) => l.a === link.a && l.b === link.b).dir = next;
        }, cx)))
        .child(this.button(t, `al-del-${other}`, "Quitar", (cx) => this.save((c) => {
          c.links = c.links.filter((l) => !(l.a === link.a && l.b === link.b));
        }, cx))));
  }

  details(t, names) {
    const box = v_flex().id("al-side").flex_1().min_w(0).h(H).gap(8).overflow_y_scrollbar();
    const me = this.sel;
    if (!me || !names[me]) {
      const recent = [...this.log].reverse().slice(0, 8);
      const name = (a) => names[a] ?? this.config.agents[a]?.name ?? a;
      return box
        .child(div().flex_none().text_size(12).text_color(t.muted).child("Enlaza los agentes que pueden consultarse. Cada uno se entera solo en tu siguiente mensaje o al iniciar su sesión."))
        .child(div().flex_none().pt(6).font_semibold().child("Consultas recientes"))
        .when(!recent.length, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Todavía no hay ninguna.")))
        .children(recent.map((i) => h_flex().flex_none().gap(6).text_size(11.5)
          .child(div().flex_1().min_w(0).truncate().child(`${name(i.from)} → ${name(i.to)}`))
          .child(div().flex_none().text_color(t.dim).child(`${Math.max(0, Math.round((Date.now() - i.ts) / 60000))} min`))
          .child(div().flex_none().text_color(i.answered ? t.done : t.dim).child(i.answered ? "respondida" : "pendiente"))));
    }
    const mine = this.config.links.filter((l) => l.a === me || l.b === me);
    const field = (label, state) => v_flex().flex_none().gap(4)
      .child(div().text_size(11).text_color(t.dim).child(label))
      .child(Input.new(state).h(32).px(9).rounded(7).border_1().border_color(t.border).bg(t.background).text_size(12.5).text_color(t.foreground));
    return box
      .child(field("Nombre", this.nameInput))
      .child(field("De qué se encarga", this.roleInput))
      .child(h_flex().flex_none().child(this.button(t, "al-save", "Guardar", (cx) => this.saveDetails(cx))))
      .child(div().flex_none().pt(6).font_semibold().child("Enlaces"))
      .when(!mine.length, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Sin enlaces. Haz clic en otro agente del diagrama.")))
      .children(mine.map((l) => this.linkRow(t, l, me, names)));
  }

  render(_cx) {
    const t = theme(), list = local(), names = this.names(list), c = this.config;
    const closed = c.links.filter((l) => !names[l.a] || !names[l.b]).length;
    const step = (by) => (cx) => this.save((n) => { n.limit = Math.max(1, Math.min(30, n.limit + by)); }, cx);
    return v_flex().id("agent-links").size_full().min_h(0).p(14).gap(10).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(h_flex().flex_none().gap(8).items_center()
        .child(div().text_size(15).font_bold().child("Enlaces entre agentes"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(this.note ? t.blocked : t.dim)
          .child(this.note || (closed ? `${closed} enlace(s) con agentes cerrados: elige al agente abierto para quitarlos.` : "")))
        .child(div().text_size(11.5).text_color(t.dim).child("Consultas por hora"))
        .child(this.button(t, "al-less", "−", step(-1)))
        .child(div().w(20).flex_none().text_center().child(String(c.limit)))
        .child(this.button(t, "al-more", "+", step(1)))
        .child(this.button(t, "al-pause", c.paused ? "▶ Reanudar" : "Pausar comunicación",
          (cx) => this.save((n) => { n.paused = !n.paused; }, cx), c.paused))
        .child(this.button(t, "al-close", "Cerrar", () => closeOverlay(props()?.overlay))))
      .child(h_flex().flex_none().gap(12).items_start().child(this.diagram(t, list, names)).child(this.details(t, names)));
  }
}
