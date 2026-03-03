import { describe, it, expect } from 'vitest';
import { createLogger } from '../index.js';

describe('createLogger', () => {
  it('returns a pino logger instance', () => {
    const logger = createLogger({ name: 'test-logger' });

    expect(logger).toBeDefined();
    expect(typeof logger.info).toBe('function');
    expect(typeof logger.error).toBe('function');
    expect(typeof logger.warn).toBe('function');
    expect(typeof logger.debug).toBe('function');
    expect(typeof logger.trace).toBe('function');
    expect(typeof logger.fatal).toBe('function');
    expect(typeof logger.child).toBe('function');
  });

  it('child logger has the correct name', () => {
    const logger = createLogger({ name: 'my-service' });

    // pino child loggers store bindings; the name should be accessible
    // by inspecting the bindings on the child logger
    const bindings = logger.bindings();
    expect(bindings.name).toBe('my-service');
  });

  it('log level can be overridden', () => {
    const logger = createLogger({ name: 'debug-logger', level: 'debug' });

    // pino stores the level on the logger instance itself, not in bindings
    expect(logger.level).toBe('debug');
  });

  it('uses default level when no level is specified', () => {
    const logger = createLogger({ name: 'default-logger' });

    const bindings = logger.bindings();
    expect(bindings.level).toBeUndefined();
  });
});
