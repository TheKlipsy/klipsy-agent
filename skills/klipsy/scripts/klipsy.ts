import { readFileSync } from 'node:fs';
import { weeklyReport } from './analyze-performance.ts';
import { parseCalendar } from './parse-calendar.ts';
import { planBatch } from './plan-batch.ts';
import { validatePost } from './validate-post.ts';

function run(command: string | undefined, end: string | undefined) {
  switch (command) {
    case 'calendar': return parseCalendar(readFileSync(0, 'utf8'));
    case 'batch': return planBatch(JSON.parse(readFileSync(0, 'utf8')));
    case 'check': return validatePost(JSON.parse(readFileSync(0, 'utf8')));
    case 'report': return weeklyReport(JSON.parse(readFileSync(0, 'utf8')), end ?? '');
    default: throw new Error('Usage: klipsy.ts calendar | batch | check | report YYYY-MM-DD (input on stdin)');
  }
}

try {
  console.log(JSON.stringify(run(process.argv[2], process.argv[3]), null, 2));
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON on stdin' : error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
