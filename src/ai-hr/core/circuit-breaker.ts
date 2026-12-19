// src/ai-hr/core/circuit-breaker.ts
// Circuit breaker simples por fornecedor (1.3.1): abre após N falhas seguidas e deixa passar
// uma tentativa após o arrefecimento (half-open).
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly threshold: number,
    private readonly cooldownMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  canPass(): boolean {
    if (this.failures < this.threshold) return true;
    return this.now() - this.openedAt >= this.cooldownMs;
  }

  success(): void {
    this.failures = 0;
    this.openedAt = 0;
  }

  failure(): void {
    this.failures++;
    if (this.failures >= this.threshold) this.openedAt = this.now();
  }

  get isOpen(): boolean {
    return !this.canPass();
  }
}
