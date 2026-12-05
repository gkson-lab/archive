// "Ask" permissions. When an agent wants to use something its permission says to ask about, the chat shows an
// approval card and the agent waits until the person answers. Stopping the chat answers "deny".
import { newId } from './util.ts';

export type Decision = 'allow' | 'always' | 'deny';
export interface ApprovalRequest {
  id: string;
  chatId: string;
  agent: string;
  tool: string;
  capability: string;
  summary: string;
  args: unknown;
}

export class Approvals {
  private readonly pending = new Map<string, { req: ApprovalRequest; done: (d: Decision) => void }>();

  ask(req: Omit<ApprovalRequest, 'id'>, signal: AbortSignal, onAsk: (r: ApprovalRequest) => void): Promise<Decision> {
    const full = { ...req, id: newId() };
    return new Promise<Decision>((resolve) => {
      const done = (d: Decision) => {
        this.pending.delete(full.id);
        signal.removeEventListener('abort', onAbort);
        resolve(d);
      };
      const onAbort = () => done('deny');
      if (signal.aborted) return resolve('deny');
      signal.addEventListener('abort', onAbort, { once: true });
      this.pending.set(full.id, { req: full, done });
      onAsk(full);
    });
  }

  /** The person's answer. False when there is no such question (already answered, or the chat stopped). */
  decide(id: string, decision: Decision): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    p.done(decision);
    return true;
  }

  waiting(chatId?: string): ApprovalRequest[] {
    return [...this.pending.values()].map((p) => p.req).filter((r) => !chatId || r.chatId === chatId);
  }
}
