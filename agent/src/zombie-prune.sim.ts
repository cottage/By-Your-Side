import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserTools } from "./tools.js";
import { createTaskResultsTool } from "./task-results.js";
import { GOAL_CHECK_BOOKKEEPING_TOOLS } from "./goal-check.js";
import { TaskGoalBook } from "./task-goals.js";
import { ToolRpc } from "./rpc.js";
import { decideTaskNextStep, nextStepInstruction } from "../../shared/task-next-step.js";
import { goalsSatisfied, type TaskGoal, type TaskGoalPlan } from "../../shared/task-goals.js";

test("model tool descriptions and next-step guidance never reference removed task_goals, capture_page_material, or subagent workers", () => {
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

  for (const tool of [...browserTools, resultsTool]) {
    const desc = tool.description ?? "";
    assert.equal(
      /\btask_goals\b|\bcapture_page_material\b/.test(desc),
      false,
      `工具 ${tool.name} 的提示词不应再引用已下线的 task_goals 或 capture_page_material`,
    );
    assert.equal(
      /\bworkers\b/i.test(desc),
      false,
      `工具 ${tool.name} 的提示词不应再引用已下线的多成员 workers`,
    );
  }

  assert.equal(GOAL_CHECK_BOOKKEEPING_TOOLS.has("task_goals"), false);

  const legacyPendingPlan: TaskGoalPlan = {
    revision: "rev-legacy",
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
    runId: "run-legacy",
    active: [],
    lastAction: null,
    successVerified: false,
    conversationContext: { recentTurns: [], latestResult: null, latestDelivery: null },
    results: [],
    executionState: "satisfied",
    resultState: "satisfied",
    goalPlan: legacyPendingPlan,
  });
  assert.equal(next.reason, "remaining");
  assert.equal(
    nextStepInstruction(next).includes("task_goals"),
    false,
    "剩余目标提示不应再指引模型调用不存在的 task_goals 工具",
  );
});

test("TaskGoalBook prunes dead write methods while preserving legacy goalPlan restore, invalidation, and answer delivery invariants across 50 seeded trials", () => {
  const proto = TaskGoalBook.prototype as unknown as Record<string, unknown>;
  assert.equal(proto.install, undefined, "死分支 TaskGoalBook.install 应已移除");
  assert.equal(proto.amend, undefined, "死分支 TaskGoalBook.amend 应已移除");
  assert.equal(proto.bindPendingMaterial, undefined, "死分支 TaskGoalBook.bindPendingMaterial 应已移除");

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
