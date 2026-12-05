// lua50.js: Lua 5.0 chunks, built here as 5.0's compiler writes them, turned into source and run, each giving what
// Lua 5.0 gives. Each case shows the source 5.0 compiled it from.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
new Function('window', readFileSync(new URL('../public/vendor/fengari/fengari-web.js', import.meta.url), 'utf8'))(globalThis);
const { LuaVM } = await import('../public/js/lua.js');
const { isLua50Chunk, lua50ToSource } = await import('../public/js/lua50.js');

const OPS = ['MOVE', 'LOADK', 'LOADBOOL', 'LOADNIL', 'GETUPVAL', 'GETGLOBAL', 'GETTABLE', 'SETGLOBAL', 'SETUPVAL', 'SETTABLE'];
OPS.push('NEWTABLE', 'SELF', 'ADD', 'SUB', 'MUL', 'DIV', 'POW', 'UNM', 'NOT', 'CONCAT', 'JMP', 'EQ', 'LT', 'LE', 'TEST');
OPS.push('CALL', 'TAILCALL', 'RETURN', 'FORLOOP', 'TFORLOOP', 'TFORPREP', 'SETLIST', 'SETLISTO', 'CLOSE', 'CLOSURE');
const BX = new Set(['LOADK', 'GETGLOBAL', 'SETGLOBAL', 'SETLIST', 'SETLISTO', 'CLOSURE']),
  SBX = new Set(['JMP', 'FORLOOP', 'TFORPREP']);
const K = 250;

// One instruction: [name, A, B, C], or [name, A, Bx] where the instruction takes Bx or sBx.
function instruction([name, a, b, c]) {
  const o = OPS.indexOf(name);
  assert.notEqual(o, -1, name);
  if (SBX.has(name)) return (o | ((b + 131071) << 6) | (a << 24)) >>> 0;
  if (BX.has(name)) return (o | (b << 6) | (a << 24)) >>> 0;
  return (o | (c << 6) | (b << 15) | (a << 24)) >>> 0;
}

// A chunk as 32-bit Windows Lua 5.0 writes one, with no names or lines kept.
function chunk(main) {
  const out = [];
  const int = v => out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
  const number = v => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    out.push(...b);
  };
  const fn = f => {
    int(0);
    int(0);
    out.push(f.nups ?? 0, f.params ?? 0, f.vararg ?? 0, f.stack);
    int(0);
    int(0);
    int(0);
    int(f.k.length);
    for (const k of f.k) {
      if (typeof k === 'number') (out.push(3), number(k));
      else (out.push(4), int(k.length + 1), out.push(...Buffer.from(k, 'latin1'), 0));
    }
    int(f.p?.length ?? 0);
    for (const p of f.p ?? []) fn(p);
    int(f.code.length);
    for (const i of f.code) int(instruction(i));
  };
  out.push(0x1b, 0x4c, 0x75, 0x61, 0x50, 1, 4, 4, 4, 6, 8, 9, 9, 8);
  number(3.14159265358979323846e7);
  fn(main);
  return new Uint8Array(out);
}

// What a chunk returns, run on the reference's Lua.
function run(main) {
  const bytes = chunk(main);
  assert.ok(isLua50Chunk(bytes));
  const vm = new LuaVM(globalThis.fengari, { source: () => null });
  let values = null;
  const env = vm.environment({ done: (...v) => (values = v) });
  const error = vm.run(`return done((function(...)\n${lua50ToSource(bytes)}\nend)(...))`, 'story', env);
  assert.equal(error, null);
  return values;
}

// local s = "" for i = 1, 3 do s = s .. i end for i = 3, 1, -1 do s = s .. i end return s
// A step 5.0 loads once is read on each turn, so a value is kept wherever it is read twice.
assert.deepEqual(
  run({
    stack: 6,
    k: ['', 1, 3, -1],
    code: [
      ['LOADK', 0, 0],
      ['LOADK', 1, 1],
      ['LOADK', 2, 2],
      ['LOADK', 3, 1],
      ['SUB', 1, 1, 3],
      ['JMP', 0, 3],
      ['MOVE', 4, 0, 0],
      ['MOVE', 5, 1, 0],
      ['CONCAT', 0, 4, 5],
      ['FORLOOP', 1, -4],
      ['LOADK', 1, 2],
      ['LOADK', 2, 1],
      ['LOADK', 3, 3],
      ['SUB', 1, 1, 3],
      ['JMP', 0, 3],
      ['MOVE', 4, 0, 0],
      ['MOVE', 5, 1, 0],
      ['CONCAT', 0, 4, 5],
      ['FORLOOP', 1, -4],
      ['RETURN', 0, 2, 0],
      ['RETURN', 0, 1, 0]
    ]
  }),
  ['123321']
);

// local a, b = 1, "2" return a + b, b .. a
assert.deepEqual(
  run({
    stack: 5,
    k: [1, '2'],
    code: [
      ['LOADK', 0, 0],
      ['LOADK', 1, 1],
      ['ADD', 2, 0, 1],
      ['MOVE', 3, 1, 0],
      ['MOVE', 4, 0, 0],
      ['CONCAT', 3, 3, 4],
      ['RETURN', 2, 3, 0],
      ['RETURN', 0, 1, 0]
    ]
  }),
  [3, '21']
);

// local t = {} for i = 1, 3 do local j = i * 10 t[i] = function() j = j + 1 return j end end
// return t[1](), t[1](), t[2](), t[3]()
// Each turn's CLOSE gives the next turn its own j.
assert.deepEqual(
  run({
    stack: 6,
    k: [1, 3, 10, 2],
    p: [
      {
        stack: 2,
        nups: 1,
        k: [1],
        code: [
          ['GETUPVAL', 0, 0, 0],
          ['ADD', 0, 0, K],
          ['SETUPVAL', 0, 0, 0],
          ['GETUPVAL', 0, 0, 0],
          ['RETURN', 0, 2, 0],
          ['RETURN', 0, 1, 0]
        ]
      }
    ],
    code: [
      ['NEWTABLE', 0, 0, 0],
      ['LOADK', 1, 0],
      ['LOADK', 2, 1],
      ['LOADK', 3, 0],
      ['SUB', 1, 1, 3],
      ['JMP', 0, 5],
      ['MUL', 4, 1, K + 2],
      ['CLOSURE', 5, 0],
      ['MOVE', 0, 4, 0],
      ['SETTABLE', 0, 1, 5],
      ['CLOSE', 4, 0, 0],
      ['FORLOOP', 1, -6],
      ['GETTABLE', 1, 0, K],
      ['CALL', 1, 1, 2],
      ['GETTABLE', 2, 0, K],
      ['CALL', 2, 1, 2],
      ['GETTABLE', 3, 0, K + 3],
      ['CALL', 3, 1, 2],
      ['GETTABLE', 4, 0, K + 1],
      ['CALL', 4, 1, 0],
      ['RETURN', 1, 0, 0],
      ['RETURN', 0, 1, 0]
    ]
  }),
  [11, 12, 21, 31]
);

// local t = {} for i = 1, 3 do t[i] = function() return i end end return t[1](), t[3]()
// In 5.0 a numeric for's index is one variable, which the last turn leaves at 3.
assert.deepEqual(
  run({
    stack: 5,
    k: [1, 3],
    p: [
      {
        stack: 2,
        nups: 1,
        k: [],
        code: [
          ['GETUPVAL', 0, 0, 0],
          ['RETURN', 0, 2, 0],
          ['RETURN', 0, 1, 0]
        ]
      }
    ],
    code: [
      ['NEWTABLE', 0, 0, 0],
      ['LOADK', 1, 0],
      ['LOADK', 2, 1],
      ['LOADK', 3, 0],
      ['SUB', 1, 1, 3],
      ['JMP', 0, 3],
      ['CLOSURE', 4, 0],
      ['MOVE', 0, 1, 0],
      ['SETTABLE', 0, 1, 4],
      ['FORLOOP', 1, -4],
      ['CLOSE', 1, 0, 0],
      ['GETTABLE', 1, 0, K],
      ['CALL', 1, 1, 2],
      ['GETTABLE', 2, 0, K + 1],
      ['CALL', 2, 1, 0],
      ['RETURN', 1, 0, 0],
      ['RETURN', 0, 1, 0]
    ]
  }),
  [3, 3]
);

// local s = 0 for i = 1, "3", "1" do s = s + i end return s, pcall(function() for i = 1, "x" do end end)
const [sum, ok, message] = run({
  stack: 4,
  k: [0, 1, '3', '1', 'pcall'],
  p: [
    {
      stack: 3,
      k: [1, 'x'],
      code: [
        ['LOADK', 0, 0],
        ['LOADK', 1, 1],
        ['LOADK', 2, 0],
        ['SUB', 0, 0, 2],
        ['JMP', 0, 0],
        ['FORLOOP', 0, -1],
        ['RETURN', 0, 1, 0]
      ]
    }
  ],
  code: [
    ['LOADK', 0, 0],
    ['LOADK', 1, 1],
    ['LOADK', 2, 2],
    ['LOADK', 3, 3],
    ['SUB', 1, 1, 3],
    ['JMP', 0, 1],
    ['ADD', 0, 0, 1],
    ['FORLOOP', 1, -2],
    ['MOVE', 1, 0, 0],
    ['GETGLOBAL', 2, 4],
    ['CLOSURE', 3, 0],
    ['CALL', 2, 2, 0],
    ['RETURN', 1, 0, 0],
    ['RETURN', 0, 1, 0]
  ]
});
assert.deepEqual([sum, ok], [6, false]);
assert.match(message, /: `for' limit must be a number$/);

// local function three() return 1, 2, 3 end local t = { three(), (three()) } return t[2], t[3], (three())
assert.deepEqual(
  run({
    stack: 5,
    k: [2, 3],
    p: [
      {
        stack: 3,
        k: [1, 2, 3],
        code: [
          ['LOADK', 0, 0],
          ['LOADK', 1, 1],
          ['LOADK', 2, 2],
          ['RETURN', 0, 4, 0],
          ['RETURN', 0, 1, 0]
        ]
      }
    ],
    code: [
      ['CLOSURE', 0, 0],
      ['NEWTABLE', 1, 2, 0],
      ['MOVE', 2, 0, 0],
      ['CALL', 2, 1, 2],
      ['MOVE', 3, 0, 0],
      ['CALL', 3, 1, 2],
      ['SETLIST', 1, 1],
      ['GETTABLE', 2, 1, K],
      ['GETTABLE', 3, 1, K + 1],
      ['MOVE', 4, 0, 0],
      ['CALL', 4, 1, 2],
      ['RETURN', 2, 4, 0],
      ['RETURN', 0, 1, 0]
    ]
  }),
  [1, undefined, 1]
);

console.log('lua50 ok');
