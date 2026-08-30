export class ProviderPool {
  constructor(providers = []) {
    this.providers = providers.filter((p) => p.enabled !== false).sort((a, b) => a.priority - b.priority);
    this.events = [];
  }

  async complete(request, call = defaultCall) {
    if (!this.providers.length) throw new Error('No enabled LLM providers');
    const failures = [];
    for (const provider of this.providers) {
      const started = Date.now();
      try {
        const result = await call(provider, request);
        this.events.push({ provider: provider.name, model: provider.model, ok: true, durationMs: Date.now() - started, at: new Date().toISOString() });
        return { ...result, provider: provider.name, model: provider.model, fallbackCount: failures.length };
      } catch (error) {
        const retryable = error?.retryable === true || error?.status >= 500 || error?.status === 429 || error?.code === 'ETIMEDOUT';
        failures.push({ provider: provider.name, message: error.message, retryable });
        this.events.push({ provider: provider.name, model: provider.model, ok: false, retryable, error: error.message, durationMs: Date.now() - started, at: new Date().toISOString() });
        if (!retryable) throw error;
      }
    }
    const error = new Error('All LLM providers unavailable');
    error.failures = failures;
    throw error;
  }

  health() {
    return { providers: this.providers.map(({ name, model, priority, baseUrl }) => ({ name, model, priority, baseUrl, enabled: true })), events: this.events.slice(-20) };
  }
}

async function defaultCall(provider, request) {
  const response = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
    signal: AbortSignal.timeout(provider.timeoutMs ?? 45_000),
    body: JSON.stringify({ model: provider.model, messages: request.messages, temperature: 0.2 })
  });
  if (!response.ok) { const error = new Error(`Provider ${response.status}`); error.status = response.status; throw error; }
  const data = await response.json();
  return { text: data.choices?.[0]?.message?.content ?? '' };
}
