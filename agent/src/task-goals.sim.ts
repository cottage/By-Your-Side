import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBrowserTools } from "./tools.js";
import { REALTIME_BROWSER_TOOL_NAMES, REALTIME_BROWSER_TOOLS } from "./realtime-browser-tool-defs.js";
import { createTaskResultsTool } from "./task-results.js";
import { createSendUserMessageTool } from "./user-delivery.js";
import { GOAL_CHECK_BOOKKEEPING_TOOLS } from "./goal-check.js";
import { TaskGoalBook } from "./task-goals.js";
import { ToolRpc } from "./rpc.js";
import { decideTaskNextStep, nextStepInstruction } from "../../shared/task-next-step.js";
import { goalsSatisfied, type TaskGoal, type TaskGoalPlan } from "../../shared/task-goals.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("registered session tools, bookkeeping tool whitelist, and next-step guidance stay consistent", () => {
  const browserTools = createBrowserTools(new ToolRpc());
  const resultsTool = createTaskResultsTool({
    getSnapshot: () => ({
      conversationId: "default",
      observedAt: 1,
      state: "idle",
      goal: null,
      startedAt: null,
      runId: null,
      active: [],
      lastAction: null,
      successVerified: false,
      conversationContext: { recentTurns: [], latestResult: null, latestDelivery: null },
      results: [],
      executionState: "satisfied",
      resultState: "satisfied",
    }),
    register() {},
  });
  const deliveryTool = createSendUserMessageTool({
    conversationId: "default",
    getRunId: () => null,
    emit: () => {},
  });

  const activeToolNames = new Set<string>([
    ...browserTools.map((t) => t.name),
    resultsTool.name,
    deliveryTool.name,
    "user_memory",
    "hand_to_user",
    "wait_for_condition",
    "take_tab",
  ]);

  for (const name of GOAL_CHECK_BOOKKEEPING_TOOLS) {
    assert.equal(activeToolNames.has(name), true, `记账工具 ${name} 必须存在于会话工具集合中`);
  }

  const realtimeSpec = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "extension/src/inproc/voice/realtime-tools.generated.json"), "utf8"),
  ) as unknown;
  assert.deepEqual(
    realtimeSpec,
    { names: REALTIME_BROWSER_TOOL_NAMES, tools: REALTIME_BROWSER_TOOLS },
    "实时语音生成工具清单需与浏览器工具定义保持一致",
  );

  const pendingPlan: TaskGoalPlan = {
    revision: "rev-1",
    coverage: "verified",
    goals: [
      {
        id: "submit-form",
        description: "提交表单",
        criterion: "页面出现提交成功提示",
        requirements: ["requirement-1"],
        kind: "condition",
        status: "pending",
      },
    ],
  };
  const next = decideTaskNextStep({
    conversationId: "default",
    observedAt: 10,
    state: "running",
    goal: "提交表单",
    startedAt: 1,
    runId: "run-1",
    active: [],
    lastAction: null,
    successVerified: false,
    conversationContext: { recentTurns: [], latestResult: null, latestDelivery: null },
    results: [],
    executionState: "satisfied",
    resultState: "satisfied",
    goalPlan: pendingPlan,
  });
  assert.equal(next.reason, "remaining");
  const referencedTools = [...nextStepInstruction(next).matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((m) => m[0]);
  for (const refName of referencedTools) {
    assert.equal(activeToolNames.has(refName), true, `下一步指引中提及的工具 ${refName} 必须为现役工具`);
  }
});

test("TaskGoalBook restores persisted goalPlan snapshots, invalidates tab evidence, and records answer delivery across 50 seeded trials", () => {
  let seed = 0x5eed1234;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const kinds = ["condition", "material", "field", "answer"] as const;

  for (let trial = 0; trial < 50; trial++) {
    const count = 1 + (rand() % 5);
    const coverage = rand() % 2 === 0 ? "verified" : "unplanned";
    const refresh = rand() % 2 === 0;
    const goals: TaskGoal[] = [];

    for (let i = 0; i < count; i++) {
      const kind = kinds[rand() % kinds.length]!;
      const satisfied = rand() % 2 === 0;
      const tabId = kind === "answer" ? null : 10 + (rand() % 3);
      const materialId = kind === "material" || kind === "field" ? `mat-${i}` : undefined;
      goals.push({
        id: `goal-${i}`,
        description: `目标 ${i}`,
        criterion: `判定标准 ${i}`,
        requirements: ["requirement-1"],
        kind,
        ...(materialId ? { materialId } : {}),
        status: satisfied ? "satisfied" : "pending",
        ...(satisfied
          ? {
              evidence: {
                observationId: `obs-${i}`,
                tabId,
                verifiedAt: 100 + i,
                ...(materialId ? { materialId } : {}),
              },
            }
          : {}),
      });
    }

    const plan: TaskGoalPlan = { revision: `rev-${trial}`, coverage, goals };
    const book = new TaskGoalBook();
    book.restore(plan, refresh);
    const afterRestore = book.snapshot()!;

    for (let i = 0; i < count; i++) {
      const orig = goals[i]!;
      const restored = afterRestore.goals[i]!;
      if (refresh && orig.status === "satisfied" && orig.kind !== "material" && orig.kind !== "answer") {
        assert.equal(restored.status, "pending");
        assert.equal(restored.evidence, undefined);
      } else {
        assert.equal(restored.status, orig.status);
      }
    }

    book.recordAnswerDelivery(`deliv-${trial}`, 500 + trial);
    const afterAnswer = book.snapshot()!;
    for (const g of afterAnswer.goals) {
      if (coverage === "verified" && g.kind === "answer") {
        assert.equal(g.status, "satisfied");
      }
    }

    const targetTab = 11;
    book.invalidatePage(targetTab);
    const afterInvalidate = book.snapshot()!;
    for (let i = 0; i < count; i++) {
      const before = afterAnswer.goals[i]!;
      const now = afterInvalidate.goals[i]!;
      if (before.status === "satisfied" && before.kind !== "material" && before.kind !== "answer" && before.evidence?.tabId === targetTab) {
        assert.equal(now.status, "pending");
        assert.equal(now.evidence, undefined);
      } else {
        assert.equal(now.status, before.status);
      }
    }

    if (coverage === "verified" && afterInvalidate.goals.every((g) => g.status === "satisfied")) {
      assert.equal(goalsSatisfied(afterInvalidate), true);
    }
  }
});
