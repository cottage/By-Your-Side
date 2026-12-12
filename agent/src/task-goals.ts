import { createHash } from 'node:crypto';
import { taskRequirementId, isTaskGoalPlan, type TaskGoalPlan } from '../../shared/task-goals.js';

function goalRevision(requirements: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(requirements)).digest('hex');
}

export class TaskGoalBook {
  private plan: TaskGoalPlan | undefined;

  clear(): void { this.plan = undefined; }

  snapshot(): TaskGoalPlan | undefined { return this.plan ? structuredClone(this.plan) : undefined; }

  require(requirements: readonly string[]): void {
    if (!requirements.length) return;
    const revision = goalRevision(requirements);

    if (this.plan?.revision === revision) return;
    this.plan = {
      revision, coverage: 'unplanned',
      goals: [{ id: 'user-request', description: (requirements.at(-1)!.length > 160 ? requirements.at(-1)!.slice(0,159)+'…' : requirements.at(-1)!) || '核对用户要求',
        criterion: '尚未核对全部用户要求及完成条件', requirements: requirements.map((_, i) => taskRequirementId(i)), kind: 'condition', status: 'pending' }],
    };
  }

  restore(plan: TaskGoalPlan | undefined, refresh = true): void {
    if (plan !== undefined && !isTaskGoalPlan(plan)) throw new Error('用户目标检查点无效');
    this.plan = plan ? structuredClone(plan) : undefined;

    for (const goal of this.plan?.goals ?? []) {
      if (refresh && goal.status === 'satisfied' && !['material','answer'].includes(goal.kind)) {
        goal.status = 'pending';
        goal.reason = '恢复后需要重新核对当前页面';
        delete goal.evidence;
      }
    }
  }

  recordAnswerDelivery(id: string, at: number): void {
    if (this.plan?.coverage !== 'verified') return;

    for (const goal of this.plan.goals) {
      if (goal.kind === 'answer' && goal.status !== 'satisfied') {
        const next = { ...goal, status: 'satisfied' as const, reason: '答复已正式交付', evidence: { observationId: id, tabId: null, verifiedAt: at } };
        if (!isTaskGoalPlan({ ...this.plan, goals: this.plan.goals.map(g => g.id === goal.id ? next : g) })) throw new Error('核验证据无效');
        Object.assign(goal, next);
      }
    }
  }

  invalidatePage(tabId: number | null): void {
    for (const goal of this.plan?.goals ?? []) {
      if (['material','answer'].includes(goal.kind) || goal.status !== 'satisfied' || (tabId !== null && goal.evidence?.tabId !== tabId)) continue;
      goal.status = 'pending';
      goal.reason = '页面发生后续操作，需要重新核对';
      delete goal.evidence;
    }
  }
}
