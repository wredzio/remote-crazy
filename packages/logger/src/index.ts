import pino from 'pino';

export interface LoggerOptions {
  name: string;
  level?: string;
  pretty?: boolean;
}

const defaultLevel = process.env['LOG_LEVEL'] ?? 'info';
const isPretty = process.env['NODE_ENV'] !== 'production';

let rootLogger: pino.Logger | undefined;

function getRootLogger(): pino.Logger {
  if (!rootLogger) {
    rootLogger = pino({
      level: defaultLevel,
      ...(isPretty
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'SYS:HH:MM:ss.l',
                ignore: 'pid,hostname',
              },
            },
          }
        : {}),
    });
  }
  return rootLogger;
}

export function createLogger(options: LoggerOptions): pino.Logger {
  const root = getRootLogger();
  const child = root.child({ name: options.name });
  if (options.level) {
    child.level = options.level;
  }
  return child;
}

export type Logger = pino.Logger;
