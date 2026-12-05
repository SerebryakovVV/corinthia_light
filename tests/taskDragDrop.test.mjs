import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/taskDragDrop.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext }
}).outputText;
const { finalDropPosition, canDropInColumn, taskDropZone, edgeScrollSpeed } =
  await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

test("moving down in a column adjusts its insertion slot to the final index", () => {
  const source = { parentId: 1, position: 1 };
  assert.equal(finalDropPosition(source, 1, 4), 3);
  assert.equal(finalDropPosition(source, 1, 2), 1);
  assert.equal(finalDropPosition(source, 1, 1), 1);
  assert.equal(finalDropPosition(source, 1, 0), 0);
});

test("root reordering and moves between parents use the right position semantics", () => {
  assert.equal(finalDropPosition({ parentId: null, position: 0 }, null, 3), 2);
  assert.equal(finalDropPosition({ parentId: 1, position: 0 }, null, 3), 3);
  assert.equal(finalDropPosition({ parentId: null, position: 1 }, 10, 0), 0);
});

test("self and descendant columns are blocked but ancestors and siblings are allowed", () => {
  const path = [null, 1, 10, 20];
  assert.equal(canDropInColumn(10, path, 0), true);
  assert.equal(canDropInColumn(10, path, 1), true);
  assert.equal(canDropInColumn(10, path, 2), false);
  assert.equal(canDropInColumn(10, path, 3), false);
  assert.equal(canDropInColumn(11, path, 3), true);
});

test("row edges insert siblings; the middle moves into the task", () => {
  assert.equal(taskDropZone(101, 100, 30), "before");
  assert.equal(taskDropZone(115, 100, 30), "into");
  assert.equal(taskDropZone(129, 100, 30), "after");
});

test("edge scrolling stops outside the screen and accelerates near either edge", () => {
  assert.equal(edgeScrollSpeed(50, 0, 100), 0);
  assert.equal(edgeScrollSpeed(-1, 0, 100), 0);
  assert.equal(edgeScrollSpeed(101, 0, 100), 0);
  assert.equal(edgeScrollSpeed(0, 0, 100), -12);
  assert.equal(edgeScrollSpeed(100, 0, 100), 12);
  assert.ok(edgeScrollSpeed(90, 0, 100) < edgeScrollSpeed(100, 0, 100));
});
