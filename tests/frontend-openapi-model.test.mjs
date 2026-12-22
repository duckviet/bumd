import assert from "node:assert/strict";
import test from "node:test";

import { parseOpenApiDocument } from "../apps/frontend/src/entities/openapi/model/model.ts";

test("path-level parameters merge into operations and operation parameters override them", () => {
  const document = parseOpenApiDocument({
    paths: {
      "/items/{itemId}": {
        parameters: [
          { name: "itemId", in: "path", required: true, schema: { type: "string" } },
          { name: "X-Tenant", in: "header", schema: { type: "string" } },
        ],
        get: { operationId: "getItem", parameters: [{ name: "X-Tenant", in: "header", required: true, description: "override" }] },
        delete: { operationId: "deleteItem" },
      },
    },
  });
  const get = document.operations.find((operation) => operation.id === "getItem");
  const remove = document.operations.find((operation) => operation.id === "deleteItem");
  assert.deepEqual(get.parameters.map((p) => `${p.location}:${p.name}:${p.required}`), ["path:itemId:true", "header:X-Tenant:true"]);
  assert.equal(get.parameters.find((p) => p.name === "X-Tenant").description, "override");
  assert.deepEqual(remove.parameters.map((p) => `${p.location}:${p.name}`), ["path:itemId", "header:X-Tenant"]);
});

test("named examples use the first example's value, not the examples wrapper", () => {
  const document = parseOpenApiDocument({
    paths: {
      "/items": {
        post: {
          operationId: "createItem",
          parameters: [{ name: "limit", in: "query", examples: { small: { value: 5 }, large: { value: 500 } } }],
          requestBody: {
            content: { "application/json": { examples: { basic: { summary: "Basic", value: { name: "widget" } } } } },
          },
        },
        put: {
          operationId: "replaceItem",
          requestBody: { content: { "text/plain": { examples: { line: { value: "hello" } } } } },
        },
      },
    },
  });
  const create = document.operations.find((operation) => operation.id === "createItem");
  assert.equal(create.parameters[0].example, 5);
  assert.deepEqual(JSON.parse(create.requestBody.exampleText), { name: "widget" });
  assert.doesNotMatch(create.requestBody.exampleText, /basic|summary/u);
  const replace = document.operations.find((operation) => operation.id === "replaceItem");
  assert.equal(replace.requestBody.exampleText, "hello");
});
