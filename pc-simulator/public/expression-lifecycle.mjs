export const DEFAULT_REACTION_MS = 3800;
export const SPEECH_SETTLE_MS = 1500;

export class ExpressionLifecycle {
  constructor(onClear, { now = () => performance.now(), schedule = (callback, delay) => setTimeout(callback, delay), cancel = (id) => clearTimeout(id) } = {}) {
    Object.assign(this, { onClear, now, schedule, cancel });
    this.lease = null;
    this.busy = false;
    this.timeout = null;
  }

  show({ duration = DEFAULT_REACTION_MS, speechAware = false } = {}) {
    const ms = Number.isFinite(duration) ? Math.max(80, Math.min(10000, duration)) : DEFAULT_REACTION_MS;
    this.lease = { speechAware, held: speechAware && this.busy, due: this.now() + ms };
    this.arm();
  }

  setBusy(busy) {
    if (this.busy === busy) return;
    this.busy = busy;
    const lease = this.lease;
    if (!lease?.speechAware) return;
    if (busy) lease.held = true;
    else if (lease.held) lease.due = this.now() + SPEECH_SETTLE_MS;
    this.arm();
  }

  arm() {
    this.cancel(this.timeout);
    this.timeout = null;
    const lease = this.lease;
    if (!lease || (lease.speechAware && this.busy)) return;
    this.timeout = this.schedule(() => {
      if (this.lease === lease) this.clear(true);
    }, Math.max(0, lease.due - this.now()));
  }

  clear(repaint = false) {
    this.cancel(this.timeout);
    this.timeout = null;
    this.lease = null;
    if (repaint) this.onClear();
  }
}
