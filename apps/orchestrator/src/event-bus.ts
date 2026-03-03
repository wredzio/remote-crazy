import type { EventMap, EventName, EventPayload, TypedEventBus } from '@rc/types';
import type { Logger } from '@rc/logger';

export class InMemoryEventBus implements TypedEventBus {
  private handlers = new Map<EventName, Set<(...args: any[]) => void>>();

  constructor(private logger: Logger) {}

  emit<E extends EventName>(event: E, payload: EventPayload<E>): void {
    this.logger.debug({ event, payload }, 'Event emitted');
    const handlers = this.handlers.get(event);
    if (!handlers) return;
    for (const handler of handlers) {
      // Execute handlers asynchronously, catch errors
      Promise.resolve(handler(payload)).catch((err) => {
        this.logger.error({ event, err }, 'Event handler error');
      });
    }
  }

  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void | Promise<void>): void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    this.handlers.get(event)!.add(handler);
    this.logger.debug({ event }, 'Handler registered');
  }

  off<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void | Promise<void>): void {
    this.handlers.get(event)?.delete(handler);
  }
}
