// Creates the trade scenarios Notion database with the correct schema
//
// Usage: npx tsx scripts/setup-notion-db.ts

import { Client } from '@notionhq/client';

async function main() {
  const token = process.env['NOTION_TOKEN'];
  const parentPageId = process.env['NOTION_PARENT_PAGE_ID'];

  if (!token || !parentPageId) {
    console.error('NOTION_TOKEN and NOTION_PARENT_PAGE_ID must be set');
    process.exit(1);
  }

  const notion = new Client({ auth: token });

  const db = await notion.databases.create({
    parent: { page_id: parentPageId },
    title: [{ text: { content: 'Trade Scenarios' } }],
    properties: {
      Ticker: { title: {} },
      Direction: {
        select: {
          options: [
            { name: 'long', color: 'green' },
            { name: 'short', color: 'red' },
          ],
        },
      },
      Entry: { number: { format: 'number' } },
      'Stop Loss': { number: { format: 'number' } },
      Target: { number: { format: 'number' } },
      'R:R': { number: { format: 'number' } },
      Confidence: { number: { format: 'number' } },
      Status: {
        select: {
          options: [
            { name: 'pending', color: 'yellow' },
            { name: 'approved', color: 'blue' },
            { name: 'active', color: 'green' },
            { name: 'closed-win', color: 'green' },
            { name: 'closed-loss', color: 'red' },
            { name: 'expired', color: 'gray' },
            { name: 'cancelled', color: 'gray' },
          ],
        },
      },
      UIC: { number: { format: 'number' } },
      'Scenario ID': { rich_text: {} },
      Created: { date: {} },
      Expires: { date: {} },
      PnL: { number: { format: 'number' } },
    },
  });

  console.log('Database created!');
  console.log('Database ID:', db.id);
  console.log('\nAdd this to your .env:');
  console.log(`NOTION_DATABASE_ID=${db.id}`);
}

main().catch(console.error);
