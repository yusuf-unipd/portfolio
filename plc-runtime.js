/* A small PLC: it reads a program in Structured Text (IEC 61131-3) and runs it in cycles.
   Supported: VAR blocks, BOOL, INT, REAL, TIME, STRING, TON, R_TRIG, F_TRIG, IF, CASE, assignments
   and the usual operators. */
"use strict";

const PLC = (() => {
  const TYPES = { BOOL: "bool", INT: "number", DINT: "number", REAL: "number", TIME: "time", STRING: "text", TON: "TON", R_TRIG: "R_TRIG", F_TRIG: "F_TRIG" };
  const BLOCKS = {
    TON: { inputs: { IN: "bool", PT: "time" }, outputs: { Q: "bool", ET: "time" } },
    R_TRIG: { inputs: { CLK: "bool" }, outputs: { Q: "bool" } },
    F_TRIG: { inputs: { CLK: "bool" }, outputs: { Q: "bool" } },
  };

  class ProgramError extends Error {
    constructor(line, text) {
      super(`Line ${line}: ${text}`);
      this.line = line;
    }
  }

  // ------------------------------------------------------------------ text to words
  function tokenize(source) {
    const pattern = /(\s+)|(\(\*[\s\S]*?\*\)|\/\/[^\n]*)|(T(?:IME)?#[0-9_a-z.]+)|('[^'\n]*')|(\d+\.\d+|\d+)|([A-Za-z_]\w*)|(:=|<>|<=|>=|[-+*\/()=<>,;:.&])/gi;
    const tokens = [];
    let line = 1;
    let position = 0;
    while (position < source.length) {
      pattern.lastIndex = position;
      const match = pattern.exec(source);
      if (!match || match.index !== position) throw new ProgramError(line, `I do not understand "${source[position]}".`);
      const [text, space, comment, time, string, number, word] = match;
      if (!space && !comment) {
        const kind = time ? "time" : string ? "text" : number ? "number" : word ? "word" : "sign";
        tokens.push({ kind, text, key: text.toUpperCase(), line });
      }
      line += (text.match(/\n/g) || []).length;
      position += text.length;
    }
    tokens.push({ kind: "end", text: "end of the program", key: "", line });
    return tokens;
  }

  function milliseconds(token) {                       // T#1s500ms
    const body = token.text.slice(token.text.indexOf("#") + 1).toLowerCase().replace(/_/g, "");
    const units = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 };
    let total = 0;
    let used = "";
    for (const [part, value, unit] of body.matchAll(/([\d.]+)(ms|d|h|m|s)/g)) {
      total += Number(value) * units[unit];
      used += part;
    }
    if (used !== body || !used) throw new ProgramError(token.line, `"${token.text}" is not a time. Example: T#1s500ms.`);
    return total;
  }

  // ------------------------------------------------------------------ words to functions
  function compile(source) {
    const tokens = tokenize(source);
    let index = 0;
    const variables = new Map();
    const here = () => tokens[index];
    const is = (key) => here().key === key && here().kind !== "text";
    const fail = (text) => { throw new ProgramError(here().line, text); };
    const take = (key) => {
      if (!is(key)) fail(`expected "${key}" but found "${here().text}".`);
      return tokens[index++];
    };
    const accept = (key) => (is(key) ? tokens[index++] : null);

    function declarations(section) {
      const constant = Boolean(accept("CONSTANT"));
      while (!accept("END_VAR")) {
        const names = [];
        do {
          if (here().kind !== "word") fail(`expected a name but found "${here().text}".`);
          names.push(tokens[index++]);
        } while (accept(","));
        take(":");
        const typeToken = tokens[index++];
        const type = TYPES[typeToken.key];
        if (!type) throw new ProgramError(typeToken.line, `the type "${typeToken.text}" is not known here.`);
        let start = { bool: false, number: 0, time: 0, text: "" }[type];
        if (accept(":=")) {
          const value = expression();
          sameType(type, value, typeToken.line);
          start = value.run();
        }
        take(";");
        for (const name of names) {
          if (variables.has(name.key)) throw new ProgramError(name.line, `"${name.text}" exists twice.`);
          const block = BLOCKS[type];
          const value = block ? { IN: false, CLK: false, PT: 0, Q: false, ET: 0, before: false } : start;
          variables.set(name.key, { name: name.text, type, typeName: typeToken.key, section, constant, value, start });
        }
      }
    }

    function sameType(type, value, line) {
      if (type !== value.type) {
        const names = { bool: "BOOL", number: "a number", time: "TIME", text: "STRING" };
        throw new ProgramError(line, `needs ${names[type] || type}, but this is ${names[value.type] || value.type}.`);
      }
    }

    function reference() {                             // a variable or an output of a block
      const token = tokens[index++];
      const variable = variables.get(token.key);
      if (!variable) throw new ProgramError(token.line, `"${token.text}" is not declared.`);
      if (accept(".")) {
        const member = tokens[index++];
        const block = BLOCKS[variable.type];
        const type = block && (block.outputs[member.key] || block.inputs[member.key]);
        if (!type) throw new ProgramError(member.line, `"${token.text}" has no "${member.text}".`);
        return { type, variable, member: member.key, line: token.line, run: () => variable.value[member.key] };
      }
      return { type: variable.type, variable, line: token.line, run: () => variable.value };
    }

    const LEVELS = [["OR"], ["XOR"], ["AND", "&"], ["=", "<>", "<", ">", "<=", ">="], ["+", "-"], ["*", "/", "MOD"]];
    const OPERATIONS = {
      OR: (a, b) => a || b, XOR: (a, b) => a !== b, AND: (a, b) => a && b, "&": (a, b) => a && b,
      "=": (a, b) => a === b, "<>": (a, b) => a !== b, "<": (a, b) => a < b, ">": (a, b) => a > b,
      "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
      "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, MOD: (a, b) => a % b,
    };

    function expression(level = 0) {
      if (level === LEVELS.length) return unary();
      let left = expression(level + 1);
      while (LEVELS[level].includes(here().key) && here().kind !== "text") {
        const operator = tokens[index++];
        const right = expression(level + 1);
        if (level <= 2) {
          sameType("bool", left, operator.line);
          sameType("bool", right, operator.line);
        } else sameType(left.type, right, operator.line);
        const work = OPERATIONS[operator.key];
        const a = left.run;
        const b = right.run;
        left = { type: level <= 3 ? "bool" : left.type, run: () => work(a(), b()) };
      }
      return left;
    }

    function unary() {
      const token = here();
      if (accept("NOT")) {
        const value = unary();
        sameType("bool", value, token.line);
        return { type: "bool", run: () => !value.run() };
      }
      if (accept("-")) {
        const value = unary();
        sameType("number", value, token.line);
        return { type: "number", run: () => -value.run() };
      }
      if (accept("(")) {
        const value = expression();
        take(")");
        return value;
      }
      if (accept("TRUE")) return { type: "bool", run: () => true };
      if (accept("FALSE")) return { type: "bool", run: () => false };
      if (token.kind === "number") {
        index++;
        const value = Number(token.text);
        return { type: "number", run: () => value };
      }
      if (token.kind === "time") {
        index++;
        const value = milliseconds(token);
        return { type: "time", run: () => value };
      }
      if (token.kind === "text") {
        index++;
        const value = token.text.slice(1, -1);
        return { type: "text", run: () => value };
      }
      if (token.kind === "word") return reference();
      return fail(`a value is missing before "${token.text}".`);
    }

    // ---------------------------------------------------------------- statements
    const ENDINGS = ["END_IF", "ELSIF", "ELSE", "END_CASE", "END_PROGRAM", ""];

    function statements(stopAtLabel = false) {
      const list = [];
      while (!ENDINGS.includes(here().key) || here().kind === "text") {
        if (stopAtLabel && isLabel()) break;
        if (accept(";")) continue;
        list.push(statement());
      }
      return () => { for (const run of list) run(); };
    }

    function isLabel() {                               // "10:" or "IDLE, HELD:"
      let ahead = index;
      while (tokens[ahead].kind === "number" || tokens[ahead].kind === "word") {
        ahead++;
        if (tokens[ahead].key === ":") return true;
        if (tokens[ahead].key !== ",") return false;
        ahead++;
      }
      return false;
    }

    function statement() {
      if (accept("IF")) return ifStatement();
      if (accept("CASE")) return caseStatement();
      if (here().kind !== "word") fail(`a statement cannot start with "${here().text}".`);
      const target = reference();
      if (is("(")) return blockCall(target);
      const line = take(":=").line;
      const value = expression();
      take(";");
      sameType(target.type, value, line);
      const { variable, member } = target;
      if (variable.constant) throw new ProgramError(target.line, `"${variable.name}" is a constant.`);
      if (variable.section === "input") throw new ProgramError(target.line, `"${variable.name}" is an input. The program can only read it.`);
      if (member) return () => { variable.value[member] = value.run(); };
      return () => { variable.value = value.run(); };
    }

    function ifStatement() {
      const branches = [];
      let otherwise = () => {};
      const branch = () => {
        const line = here().line;
        const condition = expression();
        sameType("bool", condition, line);
        take("THEN");
        branches.push([condition.run, statements()]);
      };
      branch();
      while (accept("ELSIF")) branch();
      if (accept("ELSE")) otherwise = statements();
      take("END_IF");
      accept(";");
      return () => {
        for (const [condition, run] of branches) if (condition()) return run();
        return otherwise();
      };
    }

    function caseStatement() {
      const choice = expression();
      sameType("number", choice, here().line);
      take("OF");
      const branches = new Map();
      let otherwise = () => {};
      while (!is("END_CASE")) {
        if (accept("ELSE")) {
          otherwise = statements();
          break;
        }
        if (!isLabel()) fail(`expected a number or a state before "${here().text}".`);
        const labels = [];
        do {
          const line = here().line;
          const label = unary();
          if (label.variable && !label.variable.constant) throw new ProgramError(line, `"${label.variable.name}" must be a constant here.`);
          labels.push([label.run(), line]);
        } while (accept(","));
        take(":");
        const run = statements(true);
        for (const [label, line] of labels) {
          if (branches.has(label)) throw new ProgramError(line, `the case ${label} exists twice.`);
          branches.set(label, run);
        }
      }
      take("END_CASE");
      accept(";");
      return () => (branches.get(choice.run()) || otherwise)();
    }

    function blockCall(target) {
      const { variable } = target;
      const block = BLOCKS[variable.type];
      if (!block) fail(`"${variable.name}" is not a timer or an edge detector.`);
      take("(");
      const parameters = [];
      while (!accept(")")) {
        const name = tokens[index++];
        const type = block.inputs[name.key];
        if (!type) throw new ProgramError(name.line, `"${variable.typeName}" has no input "${name.text}".`);
        take(":=");
        const value = expression();
        sameType(type, value, name.line);
        parameters.push([name.key, value.run]);
        if (!accept(",") && !is(")")) fail(`expected ")" but found "${here().text}".`);
      }
      take(";");
      const data = () => variable.value;
      return () => {
        const values = data();
        for (const [key, run] of parameters) values[key] = run();
        if (variable.type === "TON") {
          values.ET = values.IN ? Math.min(values.PT, values.before ? values.ET + clock.cycle : 0) : 0;
          values.Q = values.IN && values.ET >= values.PT;
          values.before = values.IN;
        } else {
          values.Q = variable.type === "R_TRIG" ? values.CLK && !values.before : !values.CLK && values.before;
          values.before = values.CLK;
        }
      };
    }

    // ---------------------------------------------------------------- the whole program
    const clock = { cycle: 10 };
    if (accept("PROGRAM")) index++;
    for (;;) {
      if (accept("VAR_INPUT")) declarations("input");
      else if (accept("VAR_OUTPUT")) declarations("output");
      else if (accept("VAR")) declarations("local");
      else break;
    }
    const run = statements();
    accept("END_PROGRAM");
    if (here().kind !== "end") fail(`"${here().text}" does not fit here.`);

    const list = [...variables.values()];
    return {
      variables: list,
      inputs: list.filter((v) => v.section === "input").map((v) => v.name),
      outputs: list.filter((v) => v.section === "output").map((v) => v.name),
      get: (name) => (variables.has(name.toUpperCase()) ? variables.get(name.toUpperCase()).value : undefined),
      // One cycle: read the inputs, run the program, write the outputs
      scan(inputs, milliseconds_) {
        clock.cycle = milliseconds_;
        for (const variable of list) {
          if (variable.section === "input" && variable.name in inputs) variable.value = inputs[variable.name];
        }
        run();
        const outputs = {};
        for (const variable of list) if (variable.section === "output") outputs[variable.name] = variable.value;
        return outputs;
      },
    };
  }

  return { compile, ProgramError };
})();

if (typeof module !== "undefined") module.exports = PLC;
