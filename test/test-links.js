// node test/test-links.js
// Tests link.cjs with a temporary data folder and a fake `hc`: nothing is sent anywhere.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "agent-links-"));
fs.rmSync(home, { recursive: true, force: true });
fs.mkdirSync(path.join(home, "data"), { recursive: true });
process.env.HERDR_APP_HOME = home;
const { run } = require("../mods/agent-links/link.cjs");

const cfgFile = path.join(home, "data", "agent-links.json");
const setConfig = (over = {}) => fs.writeFileSync(cfgFile, JSON.stringify({
  paused: false, limit: 3,
  agents: { t1: { name: "api", role: "API" }, t2: { name: "auth", role: "autenticacion" }, t3: { name: "web", role: "" } },
  links: [{ a: "t1", b: "t2", dir: "both" }, { a: "t1", b: "t3", dir: "ab" }], ...over,
}));

let target = { state: "live", status: { app: "claude-code", state: "idle" }, foreground: { name: "claude.exe", argv: [] } };
const sent = [];
const hc = (args) => {
  if (args[0] === "get") return { status: 0, stdout: JSON.stringify(target), stderr: "" };
  sent.push(args);
  return { status: 0, stdout: "", stderr: "" };
};
const cmd = (me, ...argv) => run(argv, me, () => "desde stdin", hc);
const hookRun = (me, name, session = "s1") => run(["hook"], me, () => JSON.stringify({ hook_event_name: name, session_id: session }), hc);
const refuses = (fn, pattern) => assert.throws(fn, pattern);
let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

test("sin configuracion el hook no dice nada", () => assert.strictEqual(hookRun("t1", "SessionStart"), ""));
setConfig();
test("el hook avisa al iniciar y no repite en cada mensaje", () => {
  assert.match(hookRun("t1", "SessionStart"), /Puedes consultar a:\n- auth: autenticacion\n- web/);
  assert.strictEqual(hookRun("t1", "UserPromptSubmit"), "");
  assert.match(hookRun("t1", "SessionStart"), /auth/);
});
test("avisa de nuevo si cambia la sesion o los enlaces", () => {
  assert.match(hookRun("t1", "UserPromptSubmit", "s2"), /auth/);
  setConfig({ paused: true });
  assert.match(hookRun("t1", "UserPromptSubmit", "s2"), /en pausa/);
  setConfig({ links: [] });
  assert.match(hookRun("t1", "UserPromptSubmit", "s2"), /Ya no tienes agentes enlazados/);
  assert.strictEqual(hookRun("t1", "UserPromptSubmit", "s2"), "");
  setConfig();
});
test("la direccion del enlace se respeta", () => {
  assert.match(hookRun("t3", "SessionStart"), /Pueden consultarte: api/);
  refuses(() => cmd("t3", "consultar", "api", "hola"), /No tienes a quién consultar/);
  refuses(() => cmd("t2", "consultar", "web", "hola"), /Puedes consultar a: api/);
});
test("consulta: envia solo al enlazado, sin caracteres de control", () => {
  assert.match(cmd("t1", "consultar", "auth", "que devuelve\u001b[201~ el login?"), /Consulta c1 enviada/);
  assert.deepStrictEqual(sent[0].slice(0, 3), ["send", "t2", "--"]);
  assert.ok(!sent[0][3].includes("\u001b"));
  assert.match(sent[0][3], /^\[Consulta c1 del agente "api"[\s\S]*responder c1/);
});
test("se responde una sola vez y solo por el consultado", () => {
  refuses(() => cmd("t3", "responder", "c1", "x"), /No tienes ninguna consulta/);
  assert.match(cmd("t2", "responder", "c1", "-"), /enviada a api/);
  assert.deepStrictEqual(sent[1].slice(0, 2), ["send", "t1"]);
  assert.match(sent[1][3], /desde stdin/);
  refuses(() => cmd("t2", "responder", "c1", "otra"), /ya fue respondida/);
});
test("el registro guarda la pregunta y la respuesta para mostrarlas", () => {
  const first = JSON.parse(fs.readFileSync(path.join(home, "data", "agent-links-log.json"), "utf8")).items[0];
  assert.strictEqual(first.id, "c1");
  assert.strictEqual(first.question, "que devuelve[201~ el login?");
  assert.strictEqual(first.answer, "desde stdin");
  assert.ok(first.answeredAt >= first.ts);
});
test("nunca escribe en una shell, en un permiso pendiente o en una terminal cerrada", () => {
  const before = sent.length, good = target;
  for (const [bad, why] of [
    [{ ...good, foreground: { name: "powershell.exe", argv: ["powershell.exe"] } }, /primer plano/],
    [{ ...good, status: null }, /primer plano/],
    [{ ...good, status: { app: "claude-code", state: "blocked" } }, /esperando/],
    [{ ...good, state: "finished" }, /no está abierto/],
  ]) { target = bad; refuses(() => cmd("t1", "consultar", "auth", "x"), why); }
  target = good;
  assert.strictEqual(sent.length, before);
});
test("limite por hora y pausa", () => {
  cmd("t1", "consultar", "auth", "dos");
  cmd("t2", "consultar", "api", "tres");
  refuses(() => cmd("t1", "consultar", "auth", "cuatro"), /Límite alcanzado/);
  cmd("t1", "consultar", "web", "otro enlace");
  setConfig({ paused: true });
  refuses(() => cmd("t1", "consultar", "auth", "x"), /pausa/);
  refuses(() => cmd("t2", "responder", "c2", "x"), /pausa/);
});
test("texto vacio o demasiado largo", () => {
  setConfig({ limit: 30 });
  refuses(() => cmd("t1", "consultar", "auth"), /vacío/);
  refuses(() => cmd("t1", "consultar", "auth", "a".repeat(4001)), /supera/);
});
fs.rmSync(home, { recursive: true, force: true });
console.log(`${n} pruebas pasaron`);
