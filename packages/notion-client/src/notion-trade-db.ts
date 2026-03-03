import { Client } from '@notionhq/client';
import type { TradeScenario, TradeAnalysis, ScenarioStatus } from '@rc/types';
import type { Logger } from '@rc/logger';
import {
  scenarioToNotionProperties,
  notionPageToScenario,
} from './mapper.js';

export interface NotionConfig {
  token: string;
  databaseId: string;
}

export class NotionTradeDB {
  private client: Client;

  constructor(
    private config: NotionConfig,
    private logger: Logger,
  ) {
    this.client = new Client({ auth: config.token });
  }

  /**
   * Create a new scenario page in Notion.
   * Returns the Notion page ID.
   */
  async createScenario(scenario: TradeScenario): Promise<string> {
    this.logger.info(
      { scenarioId: scenario.id, symbol: scenario.symbol },
      'Creating Notion page for scenario',
    );

    const response = await this.client.pages.create({
      parent: { database_id: this.config.databaseId },
      properties: scenarioToNotionProperties(scenario) as any,
    });

    const pageId = response.id;
    this.logger.info(
      { scenarioId: scenario.id, pageId },
      'Notion page created',
    );

    return pageId;
  }

  /**
   * Update the status of a scenario page.
   */
  async updateStatus(pageId: string, status: ScenarioStatus): Promise<void> {
    this.logger.info({ pageId, status }, 'Updating scenario status');

    await this.client.pages.update({
      page_id: pageId,
      properties: {
        Status: { select: { name: status } },
      } as any,
    });
  }

  /**
   * Query scenarios by status.
   */
  async getByStatus(status: ScenarioStatus): Promise<TradeScenario[]> {
    this.logger.debug({ status }, 'Querying scenarios by status');

    const response = await this.client.databases.query({
      database_id: this.config.databaseId,
      filter: {
        property: 'Status',
        select: { equals: status },
      },
    });

    return response.results.map((page) => notionPageToScenario(page));
  }

  /**
   * Retrieve all scenarios from the database.
   */
  async getAll(): Promise<TradeScenario[]> {
    this.logger.debug('Querying all scenarios');

    const response = await this.client.databases.query({
      database_id: this.config.databaseId,
    });

    return response.results.map((page) => notionPageToScenario(page));
  }

  /**
   * Append rich analysis content as blocks to a scenario page body.
   */
  async addAnalysisContent(
    pageId: string,
    analysis: TradeAnalysis,
  ): Promise<void> {
    this.logger.info({ pageId }, 'Adding analysis content to page');

    const blocks: any[] = [
      {
        object: 'block',
        type: 'heading_2',
        heading_2: {
          rich_text: [{ type: 'text', text: { content: 'Analysis' } }],
        },
      },
      {
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: {
          rich_text: [
            {
              type: 'text',
              text: { content: `Daily Bias: ${analysis.dailyBias}` },
            },
          ],
        },
      },
      {
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: {
          rich_text: [
            {
              type: 'text',
              text: {
                content: `HTF Zone Alignment: ${analysis.htfZoneAlignment ? 'Yes' : 'No'}`,
              },
            },
          ],
        },
      },
      {
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: {
          rich_text: [
            {
              type: 'text',
              text: {
                content: `Nested Zones: ${analysis.nestedZones ? 'Yes' : 'No'}`,
              },
            },
          ],
        },
      },
      {
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: {
          rich_text: [
            {
              type: 'text',
              text: {
                content: `Confluence Count: ${analysis.confluenceCount}`,
              },
            },
          ],
        },
      },
    ];

    if (analysis.notes) {
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [
            {
              type: 'text',
              text: { content: analysis.notes },
            },
          ],
        },
      });
    }

    await this.client.blocks.children.append({
      block_id: pageId,
      children: blocks,
    });
  }

  /**
   * Close a scenario with a result (win/loss) and P&L figure.
   */
  async closeScenario(
    pageId: string,
    result: 'closed-win' | 'closed-loss',
    pnl: number,
  ): Promise<void> {
    this.logger.info({ pageId, result, pnl }, 'Closing scenario');

    await this.client.pages.update({
      page_id: pageId,
      properties: {
        Status: { select: { name: result } },
        PnL: { number: pnl },
      } as any,
    });
  }
}
