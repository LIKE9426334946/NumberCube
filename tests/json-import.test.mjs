import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const compiled = ts.transpileModule(readFileSync(new URL("../app/cube.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
});
const module = { exports: {} };
runInNewContext(compiled.outputText, {
  module, exports: module.exports, require: createRequire(import.meta.url), TextEncoder,
});
const { appendJsonArrays, createArrayItem, createJsonArrayFromText, CubeStage, defaultCubeState,
  formatIndexLabel, getProductSum, generateSymbolicSum, maxArrays, normalizeCubeState,
  parseJsonArrayData, parseJsonArrayText, parseSliceExpression } = module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

for (const [text, shape, values] of [
  ["[0, -2, 3.25, 4e-2]", [4], [0, -2, 3.25, 0.04]],
  ["[[0,1,2],[3,4,5]]", [2,3], [0,1,2,3,4,5]],
  ["[[[0,1],[2,3]],[[4,5],[6,7]]]", [2,2,2], [0,1,2,3,4,5,6,7]],
  ["[[[[0,1],[2,3]]],[[[4,5],[6,7]]]]", [2,1,2,2], [0,1,2,3,4,5,6,7]],
]) {
  test(`pasted ${shape.length}D JSON matches file parsing and row-major indices`, () => {
    const parsed = parseJsonArrayText(text);
    assert.deepEqual(plain(parsed), {shape, values});
    assert.deepEqual(plain(parsed), plain(parseJsonArrayData(JSON.parse(text))));
    const item = createJsonArrayFromText(text, "input");
    assert.deepEqual(plain(item.shape), shape);
    assert.deepEqual(plain(item.values), values);
    assert.equal(formatIndexLabel(values.length - 1, shape), `x${shape.map(size => size - 1).join("")}`);
  });
}

for (const [text, message] of [
  [" \n\t", /请先输入/],
  ["[1,2,]", /不是有效的 JSON/],
  ["data = [1,2]", /不是有效的 JSON/],
  ["[1,2] [3,4]", /不是有效的 JSON/],
  ['{"data":[1,2]}', /顶层必须/],
  ["null", /顶层必须/],
  ["3", /顶层必须/],
  ["[]", /至少包含/],
  ["[[1,2],[3]]", /矩形数组/],
  ['[1,"2"]', /数字或嵌套数组/],
  ["[true,null]", /数字或嵌套数组/],
  ["[1e999]", /有限数字/],
  ["[[[[[1]]]]]", /1—4 维/],
  ["[0,1,2,3,4,5,6]", /1—6/],
]) {
  test(`invalid input is rejected without creating an array: ${text}`, () => {
    const original = plain(defaultCubeState);
    assert.match(createJsonArrayFromText(text, "invalid").error, message);
    assert.deepEqual(plain(defaultCubeState), original);
  });
}

test("text byte and cell limits match file import, including boundary and whitespace", () => {
  assert.deepEqual(plain(parseJsonArrayText("\ufeff \n[1,2]\n")), {shape:[2], values:[1,2]});
  assert.equal(parseJsonArrayText("[1]" + " ".repeat(999_997)).values[0], 1);
  assert.match(parseJsonArrayText("[1]" + " ".repeat(999_998)).error, /1 MB/);
  assert.match(parseJsonArrayText("[1]" + "　".repeat(400_000)).error, /1 MB/);
  const cube = Array.from({length:6},()=>Array.from({length:6},()=>Array(6).fill(0)));
  assert.equal(parseJsonArrayText(JSON.stringify(cube)).values.length, 216);
  assert.match(parseJsonArrayText(JSON.stringify([cube, cube])).error, /216/);
});

test("names are optional, trimmed, bounded and separate from variable prefixes", () => {
  assert.equal(createJsonArrayFromText("[1]", " \n ").sourceName, "输入数组");
  const item = createJsonArrayFromText("[1]", " conv1.json ");
  assert.equal(item.sourceName, "conv1.json");
  assert.equal(item.indexPrefix, "x");
  assert.equal(createJsonArrayFromText("[1]", "a".repeat(200)).sourceName.length, 120);
  assert.notEqual(createJsonArrayFromText("[1]", "same").id, createJsonArrayFromText("[1]", "same").id);
});

test("the first text import replaces only the random placeholder and can be appended again", () => {
  const first = createJsonArrayFromText("[[0,1],[2,3]]", "input");
  const initial = appendJsonArrays(defaultCubeState, [first]);
  assert.equal(initial.added.length, 1);
  assert.equal(initial.state.arrays.length, 1);
  assert.equal(initial.state.activeArrayId, first.id);
  const next = createJsonArrayFromText("[4,5]", "second");
  const result = appendJsonArrays(initial.state, [next]);
  assert.equal(result.state.arrays.length, 2);
  assert.equal(result.state.activeArrayId, next.id);
  assert.deepEqual(plain(result.state.arrays[0].values), [0,1,2,3]);
  assert.notEqual(result.state.arrays[0].position.x, result.state.arrays[1].position.x);
});

test("appending keeps previous data, prefixes, slices, hidden faces and scene settings", () => {
  const item = createJsonArrayFromText("[[0,1],[2,3]]", "existing");
  item.indexPrefix = "w";
  item.hiddenLayers = [0];
  const slice = parseSliceExpression(":,0", item.shape);
  item.sliceExpression = slice.expression;
  item.highlightedIndices = slice.indices;
  const state = {...defaultCubeState, arrays:[item], activeArrayId:item.id, cellLabelMode:"index",
    interactionMode:"move", frontNumbersOnly:true, rotation:{x:-12,y:24}, spacing:70};
  const before = plain(state);
  const result = appendJsonArrays(state, [createJsonArrayFromText("[7,8]", "new")]);
  assert.deepEqual(plain(state), before);
  const {position, ...unchanged} = plain(result.state.arrays[0]);
  const {position: oldPosition, ...old} = before.arrays[0];
  assert.deepEqual(unchanged, old);
  for (const field of ["cellLabelMode", "interactionMode", "frontNumbersOnly", "rotation", "spacing", "symbolicSum"]) {
    assert.deepEqual(plain(result.state[field]), before[field]);
  }
  const restored = normalizeCubeState(plain(result.state));
  assert.deepEqual(plain(restored), plain(result.state));
  const html = renderToStaticMarkup(createElement(CubeStage, {state:restored, setState(){}}));
  assert.match(html, /data-value="3"[^>]*data-index-label="w11"/);
  assert.match(html, /data-value="8"[^>]*data-index-label="x1"/);
});

test("at the array limit no state is changed and partial file batches activate an accepted item", () => {
  const arrays = Array.from({length:maxArrays}, (_, i)=>createJsonArrayFromText(`[${i}]`, `array-${i}`));
  const state = {...defaultCubeState, arrays, activeArrayId:arrays[0].id};
  const additions = [createJsonArrayFromText("[99]", "new"),createJsonArrayFromText("[100]", "newer")];
  const full = appendJsonArrays(state, additions);
  assert.equal(full.state, state);
  assert.equal(full.added.length, 0);
  assert.equal(full.skipped, 2);
  const partial = appendJsonArrays({...state, arrays:arrays.slice(0,-1)}, additions);
  assert.equal(partial.state.arrays.length, maxArrays);
  assert.equal(partial.added.length, 1);
  assert.equal(partial.skipped, 1);
  assert.equal(partial.state.activeArrayId, additions[0].id);
  assert.equal(appendJsonArrays(defaultCubeState, []).state, defaultCubeState);
});

test("manually entered arrays can produce the same symbolic sum and persist its snapshot", () => {
  const x = createJsonArrayFromText("[[0,1],[2,3]]", "input");
  const w = createJsonArrayFromText("[[4,5],[6,7]]", "weights");
  w.indexPrefix = "w";
  for (const item of [x,w]) {
    const slice = parseSliceExpression(":", item.shape);
    item.sliceExpression = slice.expression;
    item.highlightedIndices = slice.indices;
  }
  const state = appendJsonArrays(defaultCubeState, [x,w]).state;
  const result = generateSymbolicSum(state, x.id, w.id);
  const restored = normalizeCubeState(plain(result));
  assert.equal(getProductSum(restored.symbolicSum), "x00 × w00 + x01 × w01 + x10 × w10 + x11 × w11");
  assert.deepEqual(plain(restored.arrays.map(item=>item.values)), [[0,1,2,3],[4,5,6,7]]);
});
