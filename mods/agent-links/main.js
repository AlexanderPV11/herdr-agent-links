// Agent links: a diagram of the open Claude Code agents where you connect the ones that
// may consult each other. It writes data/agent-links.json; link.cjs, run by each agent
// (as a Claude Code hook and as a command), reads it.
import { View, div, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { agents, spaces, appHome, readTextFile, writeTextFile, theme, settings, props, closeOverlay } from "herdr";

const NW = 230, NH = 72, HOUR = 3600e3, SIDE = 320, GRID = 40;
// An unanswered question counts as "in progress" for this long; an answer lights its arrow back for a few seconds.
const PENDING = 15 * 60e3, REPLY_FLASH = 6e3, SHOWN = 20, SHOWN_TEXT = 700;
// Zoom limits, the most "fit" enlarges, and the pointer travel that turns a click into a drag.
const ZOOM_MIN = 0.2, ZOOM_MAX = 2.5, FIT_MAX = 1.4, DRAG_MIN = 4;
// localStorage keys. POSITIONS: where nodes were dragged to, { <terminal>: { x, y } }, each a
// node's center on a plane without edges. VIEW: the zoom and pan someone chose, { k, x, y }
// (null: fit everything). NO_PANEL: the side panel is hidden.
const POSITIONS = "positions", VIEW = "view", NO_PANEL = "panel-hidden";
const clampZoom = (k) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, k));
const recall = (key, other) => { try { return JSON.parse(localStorage.getItem(key)) ?? other; } catch { return other; } };
const keep = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
const STATUS = { working: "trabajando", blocked: "te espera", done: "terminado", idle: "libre" };

const configFile = () => `${appHome()}/data/agent-links.json`;
const logFile = () => `${appHome()}/data/agent-links-log.json`;
const empty = () => ({ paused: false, limit: 5, agents: {}, links: [] });
const slug = (text) => String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

const UNNAMED = "sesión sin nombre";

// An agent's session name: the title it gives its terminal, minus the status glyph in front.
function sessionName(a) {
  const title = (a.title ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}]+/u, "").trim();
  return title && title !== a.program?.name ? title : UNNAMED;
}

// Remote agents can't run the script, which lives on this computer.
const local = () => agents().filter((a) => a.app === "claude-code" && !a.address.includes("/"));

export default class AgentLinks extends View {
  init(_props, cx) {
    this.config = empty(); this.raw = null; this.log = []; this.sel = null; this.note = ""; this.ready = false;
    this.saving = false; this.drag = null; this.openQuery = null;
    this.moved = recall(POSITIONS, {}); this.view = recall(VIEW, null); this.hidden = recall(NO_PANEL, false);
    this.size = { width: 660, height: 540 }; this.at = {};
    this.nameInput = InputState.new({ placeholder: "nombre corto, p. ej. backend" });
    this.roleInput = InputState.new({ placeholder: "p. ej. la API de autenticación" });
    this.nameInput.on("submit", (_e, cx) => this.saveDetails(cx));
    this.roleInput.on("submit", (_e, cx) => this.saveDetails(cx));
    this.load(cx);
    cx.timer.every(1500, (cx) => this.load(cx));
    // Moves the dots on the arrows of questions in progress; idle when there are none.
    cx.timer.every(100, (cx) => { if (this.flows().length) cx.notify(); });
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

  // Every open agent as the person knows it: the name given in Herdr (the pane's, else the
  // tab's, else the space's). Two that would read the same also say their tab or space.
  labels(list) {
    const tabs = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
    const plain = list.map((a) => a.pane_name || (tabs.get(a.tab)?.named ? a.tab_name : a.space_name) || a.address);
    const count = (all, text) => all.filter((other) => other === text).length;
    const told = list.map((a, i) => count(plain, plain[i]) < 2 ? plain[i]
      : `${plain[i]} · ${plain[i] === a.space_name ? a.tab_name : a.space_name}`);
    return Object.fromEntries(list.map((a, i) => [a.address, count(told, told[i]) < 2 ? told[i] : `${told[i]} · ${a.address}`]));
  }

  // What a node says, per open agent. name: what it is called inside its space, as the Herdr
  // panels show it (the pane's name, else the tab's, else its session's, else the space's).
  // session: the session's name, null when `name` already says it. space: the space's name.
  cards(list) {
    const tabs = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
    return Object.fromEntries(list.map((a) => {
      const session = sessionName(a), given = a.pane_name || (tabs.get(a.tab)?.named ? a.tab_name : "");
      const name = given || (session === UNNAMED ? a.space_name : session);
      return [a.address, { name, session: session === name ? null : session, space: a.space_name }];
    }));
  }

  // Questions that are moving: asked and unanswered (from the asker to the one asked), and answers
  // that just arrived (back from the one that answered).
  flows() {
    const now = Date.now(), out = [];
    for (const i of this.log) {
      if (!i.answered && now - i.ts < PENDING) out.push({ from: i.from, to: i.to, reply: false });
      else if (i.answered && i.answeredAt && now - i.answeredAt < REPLY_FLASH) out.push({ from: i.to, to: i.from, reply: true });
    }
    return out;
  }

  // An agent's label, or its saved short name when it isn't open.
  label(labels, address) {
    return labels[address] ?? this.config.agents[address]?.name ?? address;
  }

  // Every open agent's short name, the one agents use to consult each other: the saved one, or one made from its space.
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

  // A press on a node (to click or drag it) or, without an address, on the background.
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
    if (!d.moving) {
      if (Math.hypot(dx, dy) < DRAG_MIN) return;
      // The view stays put while something is dragged, even if it was fitting everything.
      d.moving = true; d.view = this.view = this.camera(this.at);
    }
    if (d.address) this.moved[d.address] = { x: d.origin.x + dx / d.view.k, y: d.origin.y + dy / d.view.k };
    else this.view = { ...d.view, x: d.view.x + dx, y: d.view.y + dy };
    cx.notify();
  }

  // The end of a press: a drag keeps the new place, anything else was a click.
  release(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.moving) return d.address ? this.pick(d.address, cx) : this.select(null, cx);
    if (d.address) keep(POSITIONS, this.moved);
    keep(VIEW, this.view);
    cx.notify();
  }

  // The zoom and pan in use: a point of the plane shows at point * k + (x, y).
  camera(at) {
    return this.view ?? this.fit(at);
  }

  // Everything centered in the canvas, with room for the hints above and the buttons below.
  fit(at) {
    const points = Object.values(at), { width, height } = this.size;
    if (!points.length) return { k: 1, x: 0, y: 0 };
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    const left = Math.min(...xs) - NW / 2, right = Math.max(...xs) + NW / 2;
    const top = Math.min(...ys) - NH / 2, bottom = Math.max(...ys) + NH / 2;
    const k = Math.max(ZOOM_MIN, Math.min(FIT_MAX, (width - 60) / (right - left), (height - 120) / (bottom - top)));
    return { k, x: width / 2 - ((left + right) / 2) * k, y: height / 2 - ((top + bottom) / 2) * k };
  }

  setView(view, cx) {
    this.view = view;
    keep(VIEW, view);
    cx.notify();
  }

  // Zooms keeping what is under `point` (the canvas center without one) where it is.
  zoom(factor, point, cx) {
    const v = this.camera(this.at), p = point ?? { x: this.size.width / 2, y: this.size.height / 2 };
    const k = clampZoom(v.k * factor), grow = k / v.k;
    this.setView({ k, x: p.x - (p.x - v.x) * grow, y: p.y - (p.y - v.y) * grow }, cx);
  }

  // An event's pointer in canvas units.
  pointer(e) {
    const z = settings().zoom ?? 1, p = e.local_position;
    return p ? { x: p.x / z, y: p.y / z } : null;
  }

  wheel(e, cx) {
    cx.stop_propagation();
    if (e.delta.y) this.zoom(Math.max(0.8, Math.min(1.25, Math.pow(1.002, e.delta.y))), this.pointer(e), cx);
  }

  arrange(cx) {
    this.moved = {}; this.drag = null;
    keep(POSITIONS, this.moved);
    this.setView(null, cx);
  }

  togglePanel(cx) {
    this.hidden = !this.hidden;
    keep(NO_PANEL, this.hidden);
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
    // A circle that widens past five agents.
    const out = {}, n = list.length, spread = Math.max(1, n / 5.5);
    list.forEach((a, i) => {
      const angle = (n === 2 ? Math.PI : -Math.PI / 2) + (i * 2 * Math.PI) / n;
      out[a.address] = this.moved[a.address]
        ?? (n === 1 ? { x: 330, y: 270 } : { x: 330 + 230 * spread * Math.cos(angle), y: 270 + 215 * spread * Math.sin(angle) });
    });
    return out;
  }

  paint(path, color) {
    return window.paint_path(path, color).absolute().top(0).left(0).size_full();
  }

  // Background lines that move and scale with the view.
  grid(t, v) {
    const z = settings().zoom ?? 1, { width, height } = this.size;
    let step = GRID * v.k;
    while (step < 24) step *= 2;
    const first = (offset) => ((offset % step) + step) % step;
    let lines = PathBuilder.stroke(z);
    for (let x = first(v.x); x < width; x += step) lines = lines.move_to(x * z, 0).line_to(x * z, height * z);
    for (let y = first(v.y); y < height; y += step) lines = lines.move_to(0, y * z).line_to(width * z, y * z);
    return this.paint(lines.build(), `${String(t.border).slice(0, 7)}55`);
  }

  // The lines between nodes; an arrowhead points at the agent that can be consulted.
  edges(t, at, v) {
    const z = settings().zoom ?? 1, s = v.k * z, out = [];
    const px = (x) => (x * v.k + v.x) * z, py = (y) => (y * v.k + v.y) * z, flows = this.flows();
    for (const link of this.config.links) {
      const a = at[link.a], b = at[link.b];
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1, ux = dx / length, uy = dy / length;
      // Where the line leaves a node's box.
      const edge = Math.min((NW / 2 + 5) / Math.abs(ux || 1e-6), (NH / 2 + 5) / Math.abs(uy || 1e-6), length / 2.4);
      const from = { x: a.x + ux * edge, y: a.y + uy * edge }, to = { x: b.x - ux * edge, y: b.y - uy * edge };
      const mine = this.sel === link.a || this.sel === link.b;
      const color = this.config.paused ? t.dim : mine ? t.accent : t.muted;
      let line = PathBuilder.stroke(Math.max(1, (mine ? 2.5 : 1.5) * v.k) * z);
      if (this.config.paused) line = line.dash_array([6 * s, 5 * s]);
      out.push(this.paint(line.move_to(px(from.x), py(from.y)).line_to(px(to.x), py(to.y)).build(), color));
      const head = (p, sx, sy) => {
        const bx = p.x - sx * 11, by = p.y - sy * 11;
        out.push(this.paint(PathBuilder.fill().add_polygon([
          [px(p.x), py(p.y)], [px(bx - sy * 6), py(by + sx * 6)], [px(bx + sy * 6), py(by - sx * 6)],
        ], true).build(), color));
      };
      if (link.dir !== "ba") head(to, ux, uy);
      if (link.dir !== "ab") head(from, -ux, -uy);
      // A question in progress: the line glows and dots run from the asker to the one asked.
      const flow = flows.find((f) => (f.from === link.a && f.to === link.b) || (f.from === link.b && f.to === link.a));
      if (flow) {
        const [p0, p1] = flow.from === link.a ? [from, to] : [to, from], glow = flow.reply ? t.done : t.accent;
        out.push(this.paint(PathBuilder.stroke(Math.max(1.5, 3.5 * v.k) * z)
          .move_to(px(p0.x), py(p0.y)).line_to(px(p1.x), py(p1.y)).build(), glow));
        const phase = (Date.now() % 1600) / 1600;
        for (let i = 0; i < 3; i++) {
          const f = (phase + i / 3) % 1, x = p0.x + (p1.x - p0.x) * f, y = p0.y + (p1.y - p0.y) * f, r = 7;
          out.push(this.paint(PathBuilder.fill().add_polygon([
            [px(x), py(y - r)], [px(x + r), py(y)], [px(x), py(y + r)], [px(x - r), py(y)],
          ], true).build(), t.foreground));
        }
      }
    }
    return out;
  }

  diagram(t, list, labels) {
    const at = this.at = this.positions(list), v = this.camera(at), k = v.k, cards = this.cards(list);
    const going = this.flows().filter((f) => !f.reply).map((f) => `${this.label(labels, f.from)} → ${this.label(labels, f.to)}`);
    const hint = !list.length ? "No hay agentes de Claude Code abiertos"
      : list.length === 1 ? "Abre otro agente para poder enlazarlos"
      : going.length && !this.sel ? `Consulta en curso: ${going.slice(0, 3).join(" · ")}${going.length > 3 ? ` y ${going.length - 3} más` : ""}`
      : !this.sel ? "Haz clic en un agente para empezar"
      : `Clic en otro agente para enlazarlo con ${this.label(labels, this.sel)} · clic de nuevo para soltar`;
    // The dragged node is drawn last, over the others.
    const front = (a) => Number(this.drag?.address === a.address);
    return div().id("al-canvas").relative().flex_1().min_w(0).h_full().rounded(8).border_1().border_color(t.border).bg(t.background).overflow_hidden()
      .on_size_change((size, cx) => {
        const z = settings().zoom ?? 1;
        this.size = { width: size.width / z, height: size.height / z };
        cx.notify();
      })
      .on_scroll_wheel((e, cx) => this.wheel(e, cx))
      .on_pinch((e, cx) => this.zoom(1 + e.delta, this.pointer(e), cx))
      .on_mouse_down("left", (e, cx) => this.press(null, null, e, cx))
      .on_window_mouse_move((e, cx) => this.dragTo(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.release(cx))
      .child(this.grid(t, v))
      .children(this.edges(t, at, v))
      .children([...list].sort((a, b) => front(a) - front(b)).map((a) => {
        const p = at[a.address], card = cards[a.address], chosen = this.sel === a.address;
        const linked = this.sel && !chosen && this.linkOf(this.sel, a.address);
        return v_flex().id(`al-node-${a.address}`).absolute()
          .left(Math.round((p.x - NW / 2) * k + v.x)).top(Math.round((p.y - NH / 2) * k + v.y)).w(NW * k).h(NH * k)
          .px(10 * k).justify_center().gap(2 * k).rounded(9 * k).overflow_hidden().bg(t.popover).border_1()
          .border_color(chosen || linked ? t.accent : t.border).when(chosen, (el) => el.border_2().bg(t.selected))
          .cursor_pointer().hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (e, cx) => this.press(a.address, p, e, cx))
          .child(h_flex().gap(7 * k).items_center()
            .child(div().size(8 * k).flex_none().rounded(4 * k).bg(t[a.status] ?? t.dim))
            .child(div().flex_1().min_w(0).truncate().text_size(12.8 * k).font_semibold().child(card.name)))
          .when(Boolean(card.session), (el) => el.child(div().truncate().text_size(11 * k).text_color(t.muted).child(card.session)))
          .child(h_flex().gap(7 * k).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(10 * k).text_color(t.dim).child(card.space))
            .child(div().flex_none().text_size(10 * k).text_color(t.dim).child(STATUS[a.status] ?? a.status)));
      }))
      .child(v_flex().absolute().left(10).top(8).right(10).gap(2).text_size(11).text_color(t.dim)
        .child(div().truncate().child(hint))
        .child(div().truncate().child("Rueda: zoom · arrastra el fondo para moverte · arrastra los agentes para ordenarlos")))
      .child(h_flex().id("al-tools").absolute().right(8).bottom(8).gap(4).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(this.button(t, "al-zoom-out", "−", (cx) => this.zoom(1 / 1.2, null, cx)))
        .child(this.button(t, "al-zoom-reset", `${Math.round(k * 100)}%`, (cx) => this.zoom(1 / this.camera(this.at).k, null, cx)))
        .child(this.button(t, "al-zoom-in", "+", (cx) => this.zoom(1.2, null, cx)))
        .child(this.button(t, "al-fit", "Ajustar", (cx) => this.setView(null, cx), !this.view))
        .when(list.some((a) => this.moved[a.address]), (el) => el.child(this.button(t, "al-arrange", "Reordenar", (cx) => this.arrange(cx))))
        .child(this.button(t, "al-panel", this.hidden ? "Mostrar panel" : "Ocultar panel", (cx) => this.togglePanel(cx))));
  }

  used(x, y) {
    return this.log.filter((i) => Date.now() - i.ts < HOUR && ((i.from === x && i.to === y) || (i.from === y && i.to === x))).length;
  }

  // How long ago, in a few words.
  ago(ts) {
    const min = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    return min < 1 ? "ahora" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`;
  }

  // One line per question; a click opens what was asked and answered.
  queryRows(t, items, labels) {
    const said = (label, text, empty) => {
      const body = String(text ?? "").trim();
      return v_flex().flex_none().gap(2)
        .child(div().text_size(10.5).text_color(t.dim).child(label))
        .child(div().p(6).rounded(6).border_1().border_color(t.border).bg(t.background).text_size(11.5)
          .text_color(body ? t.foreground : t.dim)
          .child(body ? (body.length > SHOWN_TEXT ? `${body.slice(0, SHOWN_TEXT)}…` : body) : empty));
    };
    return items.slice(-SHOWN).reverse().map((i) => {
      const open = this.openQuery === i.id, waiting = !i.answered && Date.now() - i.ts < PENDING;
      return v_flex().flex_none().gap(4)
        .child(h_flex().id(`al-q-${i.id}`).gap(6).py(2).rounded(4).text_size(11.5).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.openQuery = open ? null : i.id; cx.notify(); })
          .child(div().flex_none().w(10).text_color(t.dim).child(open ? "▾" : "▸"))
          .child(div().flex_1().min_w(0).truncate().child(`${this.label(labels, i.from)} → ${this.label(labels, i.to)}`))
          .child(div().flex_none().text_color(t.dim).child(this.ago(i.ts)))
          .child(div().flex_none().text_color(i.answered ? t.done : waiting ? t.accent : t.dim)
            .child(i.answered ? "respondida" : waiting ? "esperando" : "sin respuesta")))
        .when(open, (el) => el.child(v_flex().gap(6).pl(14)
          .child(said("Pregunta", i.question, "(no se guardó el texto: es anterior a esta versión)"))
          .child(said("Respuesta", i.answer, i.answered ? "(no se guardó el texto)" : "Todavía sin respuesta"))));
    });
  }

  linkRow(t, link, me, labels) {
    const other = link.a === me ? link.b : link.a;
    const iAsk = link.dir === "both" || (link.a === me ? link.dir === "ab" : link.dir === "ba");
    const label = link.dir === "both" ? "⇄ se consultan" : iAsk ? "→ yo le consulto" : "← me consulta";
    // both → only this one asks → only the other asks → both.
    const mineOnly = link.a === me ? "ab" : "ba", theirsOnly = link.a === me ? "ba" : "ab";
    const next = link.dir === "both" ? mineOnly : link.dir === mineOnly ? theirsOnly : "both";
    return v_flex().flex_none().gap(5).p(8).rounded(7).border_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(this.label(labels, other)))
        .child(div().flex_none().text_size(10.5).text_color(t.dim)
          .child(labels[other] ? `${this.used(me, other)}/${this.config.limit} esta hora` : "cerrado")))
      .child(h_flex().gap(6)
        .child(this.button(t, `al-dir-${other}`, label, (cx) => this.save((c) => {
          c.links.find((l) => l.a === link.a && l.b === link.b).dir = next;
        }, cx)))
        .child(this.button(t, `al-del-${other}`, "Quitar", (cx) => this.save((c) => {
          c.links = c.links.filter((l) => !(l.a === link.a && l.b === link.b));
        }, cx))));
  }

  details(t, list, labels) {
    const box = v_flex().id("al-side").w(SIDE).flex_none().h_full().gap(8).overflow_y_scrollbar();
    const me = this.sel;
    if (!me || !labels[me]) {
      return box
        .child(div().flex_none().text_size(12).text_color(t.muted).child("Enlaza los agentes que pueden consultarse. Cada uno se entera solo en tu siguiente mensaje o al iniciar su sesión."))
        .child(div().flex_none().pt(6).font_semibold().child("Conversaciones"))
        .child(div().flex_none().text_size(11).text_color(t.dim).child("Clic en una para ver qué se preguntaron. Se guardan 24 horas."))
        .when(!this.log.length, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Todavía no hay ninguna.")))
        .children(this.queryRows(t, this.log, labels));
    }
    const mine = this.config.links.filter((l) => l.a === me || l.b === me), card = this.cards(list)[me];
    const talks = this.log.filter((i) => i.from === me || i.to === me);
    const field = (label, state) => v_flex().flex_none().gap(4)
      .child(div().text_size(11).text_color(t.dim).child(label))
      .child(Input.new(state).h(32).px(9).rounded(7).border_1().border_color(t.border).bg(t.background).text_size(12.5).text_color(t.foreground));
    return box
      .child(v_flex().flex_none().gap(2)
        .child(div().truncate().text_size(14).font_bold().child(card.name))
        .when(Boolean(card.session), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(card.session)))
        .child(div().truncate().text_size(11).text_color(t.dim).child(card.space)))
      .child(field("Nombre corto (para consultarse)", this.nameInput))
      .child(field("De qué se encarga", this.roleInput))
      .child(h_flex().flex_none().child(this.button(t, "al-save", "Guardar", (cx) => this.saveDetails(cx))))
      .child(div().flex_none().pt(6).font_semibold().child("Enlaces"))
      .when(!mine.length, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Sin enlaces. Haz clic en otro agente del diagrama.")))
      .children(mine.map((l) => this.linkRow(t, l, me, labels)))
      .child(div().flex_none().pt(6).font_semibold().child("Conversaciones"))
      .when(!talks.length, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Sin consultas con este agente.")))
      .children(this.queryRows(t, talks, labels));
  }

  render(_cx) {
    const t = theme(), list = local(), labels = this.labels(list), c = this.config;
    const closed = c.links.filter((l) => !labels[l.a] || !labels[l.b]).length;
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
      .child(h_flex().flex_1().min_h(0).gap(12).child(this.diagram(t, list, labels))
        .when(!this.hidden, (el) => el.child(this.details(t, list, labels))));
  }
}
