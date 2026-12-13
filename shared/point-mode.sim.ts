import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_POINT_SHORTCUT,
  formatPointShortcut,
  isDefaultPointShortcut,
  matchesPointShortcut,
  parsePointShortcut,
  POINT_MAX_TARGETS,
  PointSessionMachine,
  recordPointShortcut,
  type AimCandidate,
} from "./point-mode.js";

test("custom point shortcut records, parses, formats and matches without blocking plain typing", () => {
  assert.equal(formatPointShortcut(DEFAULT_POINT_SHORTCUT, "MacIntel"), "⌘J");
  assert.equal(formatPointShortcut(DEFAULT_POINT_SHORTCUT, "Win32"), "Ctrl+J");
  assert.equal(isDefaultPointShortcut(parsePointShortcut(null)), true);

  const plainKey = recordPointShortcut({ code: "KeyJ", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, "MacIntel");
  assert.ok(plainKey && !plainKey.ok, "bare letter key must be rejected");

  const modifierOnly = recordPointShortcut({ code: "MetaLeft", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, "MacIntel");
  assert.equal(modifierOnly, null, "modifier press alone waits for companion key");

  const combos = [
    { ev: { code: "Slash", metaKey: false, ctrlKey: false, altKey: true, shiftKey: false }, macLabel: "⌥/", winLabel: "Alt+/" },
    { ev: { code: "Space", metaKey: false, ctrlKey: false, altKey: true, shiftKey: false }, macLabel: "⌥空格", winLabel: "Alt+空格" },
    { ev: { code: "KeyK", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }, macLabel: "⌘⇧K", winLabel: "Ctrl+Shift+K" },
    { ev: { code: "F8", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, macLabel: "F8", winLabel: "F8" },
  ];

  for (const item of combos) {
    const rec = recordPointShortcut(item.ev, "MacIntel");
    assert.ok(rec && rec.ok);
    const roundTripped = parsePointShortcut(JSON.parse(JSON.stringify(rec.shortcut)));
    assert.deepEqual(roundTripped, rec.shortcut);
    assert.equal(formatPointShortcut(roundTripped, "MacIntel"), item.macLabel);
    assert.equal(matchesPointShortcut(item.ev, roundTripped, "MacIntel"), true);
    assert.equal(matchesPointShortcut({ ...item.ev, repeat: true }, roundTripped, "MacIntel"), false);
    assert.equal(matchesPointShortcut({ ...item.ev, isComposing: true }, roundTripped, "MacIntel"), false);
  }
});

test("PointSessionMachine unifies wheel expand, drag lasso and multi-target 1 & 2", () => {
  const m = new PointSessionMachine();
  m.enter();
  m.hover([
    { id: "r1", label: "单行 · 抖音直播", text: "抖音直播\t18,900", rect: { x: 10, y: 40, width: 400, height: 48 } },
    { id: "t1", label: "整张表格（3 行）", text: "渠道\t单量\n抖音直播\t18,900\n美团外卖\t8,800", rect: { x: 10, y: 10, width: 400, height: 180 }, isTable: true },
  ]);
  assert.equal(m.snapshot().aimed?.id, "r1");

  m.wheel(-80);
  assert.equal(m.snapshot().aimed?.id, "t1");

  m.pointerDown(50, 50);
  const s1 = m.pointerUp(52, 51, false);
  assert.equal(s1.phase, "ready");
  assert.equal(s1.targets.length, 1);
  assert.equal(s1.targets[0]?.label, "整张表格（3 行）");

  m.startAddTarget();
  m.pointerDown(500, 200);
  m.pointerMove(660, 340);
  assert.equal(m.snapshot().dragging, true);
  const s2 = m.pointerUp(660, 340, false);
  assert.equal(s2.phase, "ready");
  assert.equal(s2.targets.length, 2);
  assert.equal(s2.targets[0]?.index, 1);
  assert.equal(s2.targets[1]?.index, 2);
  assert.equal(s2.targets[1]?.kind, "region");
});

test("PointSessionMachine preserves contiguous indices and bounds across 200 seeded action sequences", () => {
  const stacks: AimCandidate[][] = [
    [
      { id: "c1", label: "单元格 · 18,900", text: "18,900", rect: { x: 100, y: 200, width: 120, height: 48 } },
      { id: "r2", label: "单行 · 抖音直播", text: "抖音直播\t18,900", rect: { x: 80, y: 200, width: 640, height: 52 } },
      { id: "tbl1", label: "整张表格（3 行）", text: "渠道\t单量\n抖音\t18900\n美团\t8800", rect: { x: 80, y: 140, width: 640, height: 220 }, isTable: true },
    ],
    [{ id: "m1", label: "顾客留言", text: "周六晚 7 点，6 人", rect: { x: 60, y: 120, width: 420, height: 180 } }],
    [{ id: "f1", label: "表单区（3 项）", text: "到店时间 用餐人数", rect: { x: 520, y: 120, width: 460, height: 260 }, hasInputs: true }],
  ];
  let seed = 0x20261213;
  const nextInt = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };

  for (let run = 0; run < 200; run++) {
    const m = new PointSessionMachine();
    for (let step = 0; step < 16; step++) {
      switch (nextInt(8)) {
        case 0: m.enter(); break;
        case 1: m.hover(stacks[nextInt(stacks.length)]!); break;
        case 2: m.wheel(nextInt(2) === 0 ? -100 : 100); break;
        case 3: m.pointerDown(120, 210); m.pointerMove(122, 211); m.pointerUp(122, 211, nextInt(2) === 1); break;
        case 4: m.pointerDown(200, 200); m.pointerMove(290, 270); m.pointerUp(290, 270, nextInt(2) === 1); break;
        case 5: m.startAddTarget(); break;
        case 6: m.cancel(); break;
        default: m.reset(); break;
      }
      const s = m.snapshot();
      assert.ok(s.targets.length <= POINT_MAX_TARGETS);
      for (let i = 0; i < s.targets.length; i++) assert.equal(s.targets[i]!.index, i + 1);
      const ids = s.targets.filter((t) => t.kind === "block" && t.candidateId).map((t) => t.candidateId!);
      assert.equal(new Set(ids).size, ids.length);
      if (s.stack.length === 0) assert.equal(s.level, 0);
      else assert.ok(s.level >= 0 && s.level < s.stack.length);
      if (s.phase === "ready") assert.ok(s.targets.length >= 1 && !s.dragging);
      if (s.phase === "idle") assert.ok(s.targets.length === 0 && !s.dragging);
    }
  }
});
