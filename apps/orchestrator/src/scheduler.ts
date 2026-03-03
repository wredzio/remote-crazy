import cron from 'node-cron';
import type { Logger } from '@rc/logger';

export class Scheduler {
  private tasks: cron.ScheduledTask[] = [];

  constructor(private logger: Logger) {}

  // Schedule a task with cron expression
  schedule(name: string, cronExpr: string, task: () => Promise<void>): void {
    const scheduled = cron.schedule(cronExpr, async () => {
      this.logger.info({ task: name }, 'Scheduled task starting');
      try {
        await task();
        this.logger.info({ task: name }, 'Scheduled task completed');
      } catch (err) {
        this.logger.error({ task: name, err }, 'Scheduled task failed');
      }
    }, { timezone: 'Europe/Warsaw' });

    this.tasks.push(scheduled);
    this.logger.info({ task: name, cron: cronExpr }, 'Task scheduled');
  }

  // Start all scheduled tasks
  start(): void {
    for (const task of this.tasks) {
      task.start();
    }
    this.logger.info('Scheduler started');
  }

  // Stop all scheduled tasks
  stop(): void {
    for (const task of this.tasks) {
      task.stop();
    }
    this.logger.info('Scheduler stopped');
  }
}
