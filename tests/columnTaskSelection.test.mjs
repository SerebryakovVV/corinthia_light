import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/columnTaskSelection.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext }
}).outputText;
const { selectColumnTask, finalGroupDropPosition } =
  await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

const siblings = [10, 20, 30, 40, 50].map((id, position) => ({ id, parentId: 1, position }));
const modifiers = (values = {}) => ({ shiftKey: false, ctrlKey: false, metaKey: false, ...values });
const click = (current, id, keys = {}, tasks = siblings) =>
  selectColumnTask(current, tasks.find(task => task.id === id), tasks, modifiers(keys));

test("plain clicks keep a range anchor without bulk-selecting the task and clear an existing group", () => {
  const first = click(null, 20);
  assert.deepEqual(first, { parentId: 1, ids: [], anchorId: 20 });
  assert.deepEqual(click({ ...first, ids: [10, 20, 30] }, 40), {
    parentId: 1, ids: [], anchorId: 40
  });
});

for (const key of ["ctrlKey", "metaKey"]) {
  test(`${key} adds and removes tasks without disturbing sibling order`, () => {
    let selection = click(null, 40, { [key]: true });
    selection = click(selection, 10, { [key]: true });
    selection = click(selection, 30, { [key]: true });
    assert.deepEqual(selection, { parentId: 1, ids: [10, 30, 40], anchorId: 30 });
    selection = click(selection, 30, { [key]: true });
    assert.deepEqual(selection.ids, [10, 40]);
    selection = click(selection, 10, { [key]: true });
    selection = click(selection, 40, { [key]: true });
    assert.deepEqual(selection, { parentId: 1, ids: [], anchorId: 40 });
  });
}

test("Shift selects a contiguous range and keeps its original anchor when expanding backward", () => {
  let selection = click(null, 30);
  selection = click(selection, 50, { shiftKey: true });
  assert.deepEqual(selection, { parentId: 1, ids: [30, 40, 50], anchorId: 30 });
  selection = click(selection, 10, { shiftKey: true });
  assert.deepEqual(selection, { parentId: 1, ids: [10, 20, 30], anchorId: 30 });
  selection = click(selection, 20, { shiftKey: true });
  assert.deepEqual(selection, { parentId: 1, ids: [20, 30], anchorId: 30 });
});

test("an additive click after ordinary navigation selects only the explicitly clicked task", () => {
  const anchor = click(null, 20);
  assert.deepEqual(click(anchor, 40, { ctrlKey: true }), {
    parentId: 1, ids: [40], anchorId: 40
  });
});

test("Shift replaces discontiguous selection with the range from the most recent additive click", () => {
  let selection = click(null, 10, { ctrlKey: true });
  selection = click(selection, 40, { ctrlKey: true });
  assert.deepEqual(selection.ids, [10, 40]);
  assert.deepEqual(click(selection, 30, { shiftKey: true }), {
    parentId: 1, ids: [30, 40], anchorId: 40
  });
});

for (const key of ["ctrlKey", "metaKey"]) {
  test(`Shift with ${key} preserves previous selections and adds a range`, () => {
    const selection = { parentId: 1, ids: [10, 40], anchorId: 40 };
    assert.deepEqual(click(selection, 30, { shiftKey: true, [key]: true }), {
      parentId: 1, ids: [10, 30, 40], anchorId: 40
    });
    assert.deepEqual(selection, { parentId: 1, ids: [10, 40], anchorId: 40 });
  });
}

test("selection stays within one parent even with additive or range modifiers", () => {
  const selection = { parentId: 1, ids: [10, 20], anchorId: 10 };
  const otherSiblings = [{ id: 100, parentId: null, position: 0 }];
  for (const keys of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { shiftKey: true, ctrlKey: true }]) {
    assert.deepEqual(click(selection, 100, keys, otherSiblings), {
      parentId: null, ids: Object.keys(keys).length ? [100] : [], anchorId: 100
    });
  }
});

test("Shift without a selection or with a removed anchor starts a fresh selection", () => {
  assert.deepEqual(click(null, 30, { shiftKey: true }), {
    parentId: 1, ids: [30], anchorId: 30
  });
  const stale = { parentId: 1, ids: [10, 20], anchorId: 99 };
  assert.deepEqual(click(stale, 40, { shiftKey: true }), {
    parentId: 1, ids: [40], anchorId: 40
  });
  assert.deepEqual(click(stale, 40, { shiftKey: true, ctrlKey: true }), {
    parentId: 1, ids: [10, 20, 40], anchorId: 40
  });
});

test("Shift with a target missing from the sibling snapshot falls back to selecting that task", () => {
  const selection = { parentId: 1, ids: [10, 20], anchorId: 10 };
  assert.deepEqual(selectColumnTask(selection, { id: 99, parentId: 1 }, siblings, modifiers({ shiftKey: true })), {
    parentId: 1, ids: [99], anchorId: 99
  });
});

test("selection follows visible sibling order and discards IDs absent from the current snapshot", () => {
  const reordered = [siblings[4], siblings[1], siblings[3], siblings[0], siblings[2]];
  const selection = { parentId: 1, ids: [10, 50, 99], anchorId: 50 };
  assert.deepEqual(click(selection, 40, { ctrlKey: true }, reordered).ids, [50, 40, 10]);
  assert.deepEqual(click(selection, 10, { shiftKey: true, ctrlKey: true }, reordered).ids, [50, 20, 40, 10]);
});

test("group drop slots count only selected siblings before the insertion point", () => {
  const selected = [siblings[1], siblings[3]];
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(slot => finalGroupDropPosition(selected, 1, slot)), [0, 1, 1, 2, 2, 3]);
  assert.equal(finalGroupDropPosition([...selected].reverse(), 1, 5), 3);
});

test("group moves into another parent leave the target slot unchanged", () => {
  assert.equal(finalGroupDropPosition([siblings[1], siblings[3]], 2, 3), 3);
  assert.equal(finalGroupDropPosition([siblings[1], siblings[3]], null, 3), 3);
  assert.equal(finalGroupDropPosition([], 1, 4), 4);
});

test("root group reordering and contiguous same-parent drops resolve to final insertion indexes", () => {
  const roots = [{ parentId: null, position: 1 }, { parentId: null, position: 2 }];
  assert.deepEqual([1, 2, 3, 4].map(slot => finalGroupDropPosition(roots, null, slot)), [1, 1, 1, 2]);
  assert.equal(finalGroupDropPosition(roots, 1, 4), 4);
});
